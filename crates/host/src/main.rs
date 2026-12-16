use cifra_core::store;
use serde::{Deserialize, Serialize};
use std::{
    io::{self, Read, Write},
    path::PathBuf,
};
use zeroize::{Zeroize, Zeroizing};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    origin: String,
    password: String,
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

fn session(path: &std::path::Path, r: &mut impl Read, w: &mut impl Write) -> Option<()> {
    let req: Request = read(r)?;
    let mut site = origin(&req.origin)?;
    if site != req.origin {
        return None;
    }
    let started = std::time::Instant::now();
    let keep = req.keep;
    let modified = path.metadata().ok()?.modified().ok()?;
    let unlocked = store::open(path, &req.password).ok()?;
    drop(req);
    let valid = || {
        started.elapsed().as_secs() < (if keep { 300 } else { 60 })
            && path.metadata().and_then(|m| m.modified()).ok() == Some(modified)
    };
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Action {
        Lookup(String),
        Pick(usize),
        Change { change: usize },
    }
    loop {
        if !valid() {
            return None;
        }
        let matches: Vec<_> = unlocked
            .vault
            .items
            .iter()
            .filter(|i| origin(&i.url).as_ref() == Some(&site))
            .collect();
        let labels: Vec<_> = matches
            .iter()
            .map(|i| {
                if i.pending_password().is_some() {
                    serde_json::json!([i.title, i.username, true])
                } else {
                    serde_json::json!([i.title, i.username])
                }
            })
            .collect();
        send(w, labels)?;
        if matches.is_empty() && !keep {
            return Some(());
        }
        let mut action: Action = read(r)?;
        if let Action::Pick(index) | Action::Change { change: index } = action {
            let selected = matches.get(index)?;
            if !valid() {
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
        let Action::Lookup(next) = action else {
            return None;
        };
        if !keep || origin(&next).as_deref() != Some(&next) {
            return None;
        }
        site = next;
    }
}
fn main() {
    let Some(path) = std::env::var_os("CIFRA_VAULT")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
    else {
        return;
    };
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
}
