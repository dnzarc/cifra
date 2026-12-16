use cifra_core::store;
use serde::{Deserialize, Serialize};
use std::{
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::Command,
};
use zeroize::{Zeroize, Zeroizing};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    origin: String,
    #[serde(default)]
    password: String,
    #[serde(default)]
    hello: bool,
    #[serde(default)]
    keep: bool,
}
impl Drop for Request {
    fn drop(&mut self) {
        self.password.zeroize();
    }
}

fn origin(input: &str) -> Option<String> {
    let u = url::Url::parse(input).ok()?;
    (u.scheme() == "https"
        && u.username().is_empty()
        && u.password().is_none()
        && u.host().is_some())
    .then(|| u.origin().ascii_serialization())
}

fn read<T: serde::de::DeserializeOwned>(r: &mut impl Read) -> Option<T> {
    let mut header = [0; 4];
    r.read_exact(&mut header).ok()?;
    let n = u32::from_le_bytes(header) as usize;
    if !(1..=65536).contains(&n) {
        return None;
    }
    let mut bytes = Zeroizing::new(vec![0; n]);
    r.read_exact(&mut bytes).ok()?;
    serde_json::from_slice(&bytes).ok()
}
fn send(w: &mut impl Write, value: impl Serialize) -> Option<()> {
    let bytes = Zeroizing::new(serde_json::to_vec(&value).ok()?);
    if bytes.len() > 1024 * 1024 {
        return None;
    }
    w.write_all(&(bytes.len() as u32).to_le_bytes()).ok()?;
    w.write_all(&bytes).ok()?;
    w.flush().ok()
}

fn send_error(w: &mut impl Write, code: &str) {
    let _ = send(w, serde_json::json!({ "error": code }));
}

fn hello_error_code(err: &cifra_core::error::Error) -> &'static str {
    match err {
        cifra_core::error::Error::VaultNotFound(_) => "vault_not_found",
        cifra_core::error::Error::Io(e) if e.kind() == io::ErrorKind::NotFound => "vault_not_found",
        cifra_core::error::Error::Invalid(msg)
            if msg.contains("not enabled")
                || msg.contains("not present")
                || msg.contains("not configured")
                || msg.contains("disabled by system policy")
                || msg.contains("only supported on Windows")
                || msg.contains("config directory is unavailable") =>
        {
            "hello_unavailable"
        }
        _ => "hello_failed",
    }
}

fn session(path: &std::path::Path, r: &mut impl Read, w: &mut impl Write) -> Option<()> {
    let req: Request = read(r)?;
    let Some(mut site) = origin(&req.origin).filter(|s| s == &req.origin) else {
        send_error(w, "invalid_origin");
        return None;
    };
    let started = std::time::Instant::now();
    let keep = req.keep;
    let mut modified = match path.metadata().and_then(|m| m.modified()) {
        Ok(m) => m,
        Err(_) => {
            send_error(w, "vault_not_found");
            return None;
        }
    };
    let mut unlocked = if req.hello {
        match cifra_core::hello::unlock_with_hello(path) {
            Ok(u) => u,
            Err(err) => {
                send_error(w, hello_error_code(&err));
                return None;
            }
        }
    } else {
        match store::open(path, &req.password) {
            Ok(u) => u,
            Err(cifra_core::error::Error::VaultNotFound(_)) => {
                send_error(w, "vault_not_found");
                return None;
            }
            Err(cifra_core::error::Error::Io(e)) if e.kind() == io::ErrorKind::NotFound => {
                send_error(w, "vault_not_found");
                return None;
            }
            Err(_) => {
                send_error(w, "bad_password");
                return None;
            }
        }
    };
    drop(req);
    let check_valid = |modified: std::time::SystemTime| -> Result<(), &'static str> {
        if started.elapsed().as_secs() >= (if keep { 300 } else { 60 }) {
            return Err("session_expired");
        }
        if path.metadata().and_then(|m| m.modified()).ok() != Some(modified) {
            return Err("vault_changed");
        }
        Ok(())
    };
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct SavePayload {
        title: String,
        username: String,
        password: String,
    }
    impl Drop for SavePayload {
        fn drop(&mut self) {
            self.password.zeroize();
        }
    }
    #[derive(Deserialize)]
    #[serde(untagged, deny_unknown_fields)]
    enum Action {
        Lookup(String),
        Pick(usize),
        Change { change: usize },
        Save { save: SavePayload },
    }
    loop {
        if let Err(code) = check_valid(modified) {
            send_error(w, code);
            return None;
        }
        let match_indices: Vec<usize> = unlocked
            .vault
            .items
            .iter()
            .enumerate()
            .filter(|(_, i)| origin(&i.url).as_ref() == Some(&site))
            .map(|(idx, _)| idx)
            .collect();
        let labels: Vec<_> = match_indices
            .iter()
            .map(|&idx| {
                let i = &unlocked.vault.items[idx];
                if i.pending_password().is_some() {
                    serde_json::json!([i.title, i.username, true])
                } else {
                    serde_json::json!([i.title, i.username])
                }
            })
            .collect();
        send(w, labels)?;
        if match_indices.is_empty() && !keep {
            return Some(());
        }
        let mut action: Action = read(r)?;
        let next = loop {
            match action {
                Action::Lookup(next) => break next,
                Action::Pick(index) | Action::Change { change: index } => {
                    let &item_idx = match_indices.get(index)?;
                    let selected = unlocked.vault.items.get(item_idx)?;
                    if let Err(code) = check_valid(modified) {
                        send_error(w, code);
                        return None;
                    }
                    if matches!(action, Action::Change { .. }) {
                        send(w, (&selected.password, selected.pending_password()?))?;
                    } else {
                        send(w, (&selected.username, &selected.password))?;
                    }
                    if !keep {
                        return Some(());
                    }
                    action = read(r)?;
                }
                Action::Save { mut save } => {
                    if let Err(code) = check_valid(modified) {
                        send_error(w, code);
                        return None;
                    }
                    if save.password.is_empty() {
                        send_error(w, "invalid_password");
                        return None;
                    }
                    let status = if let Some(existing) =
                        unlocked.vault.items.iter_mut().find(|i| {
                            origin(&i.url).as_ref() == Some(&site)
                                && i.username.eq_ignore_ascii_case(&save.username)
                        }) {
                        existing.set_password(std::mem::take(&mut save.password));
                        "updated"
                    } else {
                        unlocked.vault.items.push(cifra_core::model::Item::new(
                            std::mem::take(&mut save.title),
                            std::mem::take(&mut save.username),
                            std::mem::take(&mut save.password),
                            site.clone(),
                            "",
                        ));
                        "created"
                    };
                    if unlocked.save(path).is_err() {
                        send_error(w, "save_failed");
                        return None;
                    }
                    modified = match path.metadata().and_then(|m| m.modified()) {
                        Ok(m) => m,
                        Err(_) => {
                            send_error(w, "vault_not_found");
                            return None;
                        }
                    };
                    send(w, serde_json::json!({ "saved": status }))?;
                    if !keep {
                        return Some(());
                    }
                    action = read(r)?;
                }
            }
        };
        if !keep {
            return None;
        }
        if origin(&next).as_deref() != Some(&next) {
            send_error(w, "invalid_origin");
            return None;
        }
        site = next;
    }
}
const HOST_NAME: &str = "dev.cifra.host";
const EXTENSION_ID: &str = "bojdpckdddmlpgbfinpakdmcpfpeodcm";
const REG_KEY: &str = r"HKCU\Software\Google\Chrome\NativeMessagingHosts\dev.cifra.host";

fn manifest_for(exe: &Path) -> serde_json::Value {
    serde_json::json!({
        "name": HOST_NAME,
        "description": "Cifra local vault",
        "path": exe.to_string_lossy(),
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{EXTENSION_ID}/")],
    })
}

fn manifest_file(exe: &Path) -> PathBuf {
    exe.parent()
        .map(|dir| dir.join(format!("{HOST_NAME}.json")))
        .unwrap_or_else(|| PathBuf::from(format!("{HOST_NAME}.json")))
}

fn current_exe() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let exe = exe.canonicalize().unwrap_or(exe);
    let text = exe.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return Ok(PathBuf::from(format!(r"\\{rest}")));
    }
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        return Ok(PathBuf::from(rest));
    }
    Ok(exe)
}

fn register() -> Result<(), String> {
    let exe = current_exe()?;
    let manifest = manifest_file(&exe);
    let bytes =
        serde_json::to_vec_pretty(&manifest_for(&exe)).map_err(|error| error.to_string())?;
    std::fs::write(&manifest, bytes)
        .map_err(|error| format!("cannot write {}: {error}", manifest.display()))?;
    let output = Command::new("reg")
        .args([
            "add",
            REG_KEY,
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            &manifest.to_string_lossy(),
            "/f",
        ])
        .output()
        .map_err(|error| format!("cannot run reg.exe: {error}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(())
}

fn unregister() -> Result<(), String> {
    let exe = current_exe()?;
    let manifest = manifest_file(&exe);
    let query = Command::new("reg")
        .args(["query", REG_KEY, "/ve"])
        .output()
        .ok();
    let registered = query
        .map(|output| {
            String::from_utf8_lossy(&output.stdout)
                .to_lowercase()
                .contains("dev.cifra.host.json")
        })
        .unwrap_or(false);
    if registered {
        let output = Command::new("reg")
            .args(["delete", REG_KEY, "/f"])
            .output()
            .map_err(|error| error.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
    }
    let _ = std::fs::remove_file(&manifest);
    Ok(())
}

fn main() {
    match std::env::args().nth(1).as_deref() {
        Some("--register") => {
            if let Err(error) = register() {
                eprintln!("register failed: {error}");
                std::process::exit(1);
            }
            return;
        }
        Some("--unregister") => {
            if let Err(error) = unregister() {
                eprintln!("unregister failed: {error}");
                std::process::exit(1);
            }
            return;
        }
        _ => {}
    }
    let path = cifra_core::config::resolve_vault_path(None);
    if !path.is_absolute() {
        send_error(&mut io::stdout().lock(), "vault_not_found");
        return;
    }
    session(&path, &mut io::stdin().lock(), &mut io::stdout().lock());
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scope() {
        assert_eq!(
            origin("https://EXAMPLE.org:443/login").as_deref(),
            Some("https://example.org")
        );
        for s in [
            "http://example.org",
            "https://example.org.evil.org",
            "https://example.org:8443",
            "https://user@example.org",
            "https://sub.example.org",
            "invalid",
        ] {
            assert_ne!(origin(s), origin("https://example.org"));
        }
        assert!(read::<usize>(&mut &u32::MAX.to_le_bytes()[..]).is_none());
    }
    #[test]
    fn scoped_session() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.vault");
        let key = cifra_core::generate::password(24, true);
        store::init(&path, &key).unwrap();
        let mut v = store::open(&path, &key).unwrap();
        v.vault.items.push(cifra_core::model::Item::new(
            "test",
            "u",
            cifra_core::generate::password(24, true),
            "https://a.test",
            "",
        ));
        v.save(&path).unwrap();
        let mut input = vec![];
        send(
            &mut input,
            serde_json::json!({"origin":"https://a.test","password":key,"keep":true}),
        )
        .unwrap();
        send(&mut input, 0).unwrap();
        send(&mut input, "https://b.test").unwrap();
        send(&mut input, 0).unwrap();
        let mut output = vec![];
        session(&path, &mut input.as_slice(), &mut output);
        let mut data = output.as_slice();
        assert_eq!(read::<Vec<(String, String)>>(&mut data).unwrap().len(), 1);
        assert!(read::<(String, String)>(&mut data).unwrap().1 == v.vault.items[0].password);
        assert!(read::<Vec<(String, String)>>(&mut data).unwrap().is_empty());
        assert!(data.is_empty());
    }
    #[test]
    fn manifest_shape() {
        let exe = PathBuf::from(r"C:\Program Files\Cifra\cifra-host.exe");
        let value = manifest_for(&exe);
        assert_eq!(value["name"], HOST_NAME);
        assert_eq!(value["type"], "stdio");
        assert_eq!(value["path"], r"C:\Program Files\Cifra\cifra-host.exe");
        assert_eq!(
            value["allowed_origins"][0],
            format!("chrome-extension://{EXTENSION_ID}/")
        );
        assert!(manifest_file(&exe).ends_with("dev.cifra.host.json"));
    }

    #[test]
    fn selection() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.vault");
        let key = cifra_core::generate::password(24, true);
        store::init(&path, &key).unwrap();
        let mut v = store::open(&path, &key).unwrap();
        for site in ["https://other.test", "https://example.test/login"] {
            v.vault.items.push(cifra_core::model::Item::new(
                site,
                "user",
                cifra_core::generate::password(24, true),
                site,
                "",
            ));
        }
        v.save(&path).unwrap();
        for index in [0, 1] {
            let mut input = vec![];
            send(
                &mut input,
                serde_json::json!({"origin":"https://example.test","password":key}),
            )
            .unwrap();
            send(&mut input, index).unwrap();
            let mut output = vec![];
            let result = session(&path, &mut input.as_slice(), &mut output);
            let mut data = output.as_slice();
            let rows: Vec<(String, String)> = read(&mut data).unwrap();
            assert_eq!(
                rows,
                vec![("https://example.test/login".into(), "user".into())]
            );
            if index == 0 {
                let (_, secret): (String, String) = read(&mut data).unwrap();
                assert!(secret == v.vault.items[1].password);
                assert!(result.is_some());
            } else {
                assert!(result.is_none());
            }
            assert!(data.is_empty());
        }
    }

    #[test]
    fn structured_errors() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("missing.vault");
        let mut input = vec![];
        send(
            &mut input,
            serde_json::json!({"origin":"https://example.test","password":"wrong"}),
        )
        .unwrap();
        let mut output = vec![];
        assert!(session(&missing, &mut input.as_slice(), &mut output).is_none());
        let err: serde_json::Value = read(&mut output.as_slice()).unwrap();
        assert_eq!(err["error"], "vault_not_found");

        let path = dir.path().join("real.vault");
        let key = cifra_core::generate::password(24, true);
        store::init(&path, &key).unwrap();

        let mut input = vec![];
        send(
            &mut input,
            serde_json::json!({"origin":"https://example.test","password":"wrong"}),
        )
        .unwrap();
        let mut output = vec![];
        assert!(session(&path, &mut input.as_slice(), &mut output).is_none());
        let err: serde_json::Value = read(&mut output.as_slice()).unwrap();
        assert_eq!(err["error"], "bad_password");

        let mut input = vec![];
        send(
            &mut input,
            serde_json::json!({"origin":"http://example.test","password":key}),
        )
        .unwrap();
        let mut output = vec![];
        assert!(session(&path, &mut input.as_slice(), &mut output).is_none());
        let err: serde_json::Value = read(&mut output.as_slice()).unwrap();
        assert_eq!(err["error"], "invalid_origin");
    }

    #[test]
    fn save_creates_and_updates_with_history() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("save.vault");
        let key = cifra_core::generate::password(24, true);
        store::init(&path, &key).unwrap();

        let pw1 = cifra_core::generate::password(24, true);
        let pw2 = cifra_core::generate::password(24, true);

        let mut input = vec![];
        send(
            &mut input,
            serde_json::json!({"origin":"https://a.test","password":key,"keep":true}),
        )
        .unwrap();
        send(
            &mut input,
            serde_json::json!({"save":{"title":"A Site","username":"Alice","password":pw1}}),
        )
        .unwrap();
        // Lookup same site after save to verify mtime was refreshed and session stays valid
        send(&mut input, "https://a.test").unwrap();
        // Update existing item with case-insensitive username match
        send(
            &mut input,
            serde_json::json!({"save":{"title":"Ignored","username":"alice","password":pw2}}),
        )
        .unwrap();
        // Empty password is rejected
        send(
            &mut input,
            serde_json::json!({"save":{"title":"A Site","username":"alice","password":""}}),
        )
        .unwrap();

        let mut output = vec![];
        session(&path, &mut input.as_slice(), &mut output);
        let mut data = output.as_slice();
        assert_eq!(read::<Vec<(String, String)>>(&mut data).unwrap(), vec![]);
        let created: serde_json::Value = read(&mut data).unwrap();
        assert_eq!(created, serde_json::json!({"saved": "created"}));
        let listed: Vec<(String, String)> = read(&mut data).unwrap();
        assert_eq!(listed, vec![("A Site".into(), "Alice".into())]);
        let updated: serde_json::Value = read(&mut data).unwrap();
        assert_eq!(updated, serde_json::json!({"saved": "updated"}));
        let err: serde_json::Value = read(&mut data).unwrap();
        assert_eq!(err["error"], "invalid_password");
        assert!(data.is_empty());

        let mut reopened = store::open(&path, &key).unwrap();
        assert_eq!(reopened.vault.items.len(), 1);
        let item = &mut reopened.vault.items[0];
        assert_eq!(item.title, "A Site");
        assert_eq!(item.username, "Alice");
        assert_eq!(item.password, pw2);
        assert_eq!(item.url, "https://a.test");
        assert_eq!(item.history_dates().len(), 1);
        item.restore_password(0).unwrap();
        assert_eq!(item.password, pw1);
    }

    #[test]
    fn hello_request_deserialization_and_unavailable_error() {
        let req: Request = serde_json::from_str(
            r#"{"origin":"https://example.test","hello":true,"keep":true}"#,
        )
        .unwrap();
        assert_eq!(req.origin, "https://example.test");
        assert!(req.hello);
        assert!(req.keep);
        assert!(req.password.is_empty());

        let legacy: Request =
            serde_json::from_str(r#"{"origin":"https://example.test","password":"pw"}"#).unwrap();
        assert!(!legacy.hello);
        assert!(!legacy.keep);
        assert_eq!(legacy.password, "pw");

        assert_eq!(
            hello_error_code(&cifra_core::error::Error::Invalid(
                "Windows Hello is not enabled for this vault".into()
            )),
            "hello_unavailable"
        );
        assert_eq!(
            hello_error_code(&cifra_core::error::Error::Invalid(
                "Windows Hello verification was canceled".into()
            )),
            "hello_failed"
        );

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("hello.vault");
        let key = cifra_core::generate::password(24, true);
        store::init(&path, &key).unwrap();

        let mut input = vec![];
        send(
            &mut input,
            serde_json::json!({"origin":"https://example.test","hello":true,"keep":true}),
        )
        .unwrap();
        let mut output = vec![];
        assert!(session(&path, &mut input.as_slice(), &mut output).is_none());
        let err: serde_json::Value = read(&mut output.as_slice()).unwrap();
        assert_eq!(err["error"], "hello_unavailable");
    }
}
