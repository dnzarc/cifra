//! User-triggered navigation only. Never pass a stored URL to a system shell.
use serde::Serialize;
use std::path::PathBuf;
use url::Url;

const ROUTES: &str = include_str!("../../../extension/routes.json");

#[derive(Serialize)]
pub(crate) struct Destination {
    url: String,
    kind: String,
}

pub(crate) fn resolve(raw: &str) -> Option<Destination> {
    let site = Url::parse(raw.trim()).ok()?;
    if !matches!(site.scheme(), "https" | "http")
        || !site.username().is_empty()
        || site.password().is_some()
        || site.port().is_some()
    {
        return None;
    }
    let host = site.domain()?;
    if !host.contains('.')
        || !host.split('.').all(|part| {
            !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    {
        return None;
    }
    let routes: Vec<(Vec<&str>, &str, &str)> = serde_json::from_str(ROUTES).ok()?;
    if let Some((_, url, kind)) = routes
        .into_iter()
        .find(|(hosts, _, _)| hosts.contains(&host))
    {
        return Some(Destination {
            url: url.into(),
            kind: kind.into(),
        });
    }
    Some(Destination {
        url: format!("https://{host}/.well-known/change-password"),
        kind: "standard".into(),
    })
}

fn browser() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join("AppData/Local"));
    let system = std::env::var_os("ProgramFiles").map(PathBuf::from);
    let other = std::env::var_os("ProgramFiles(x86)").map(PathBuf::from);
    [home, system, other]
        .into_iter()
        .flatten()
        .map(|dir| dir.join("BraveSoftware/Brave-Browser/Application/brave.exe"))
        .find(|path| path.is_absolute() && path.is_file())
}

#[tauri::command]
pub(crate) fn open_change_page(
    state: tauri::State<super::AppState>,
    id: String,
) -> Result<(), String> {
    let target = super::with_vault(&state, |unlocked| {
        let item = unlocked.vault.find(&id).map_err(|e| e.to_string())?;
        resolve(&item.url).ok_or_else(|| "Add a valid website URL first.".to_string())
    })?;
    let exe = browser().ok_or("Brave not found. Open the displayed address in your browser.")?;
    std::process::Command::new(exe)
        .arg("--new-tab")
        .arg(target.url)
        .env_remove("CIFRA_PASSWORD")
        .env_remove("CIFRA_VAULT")
        .spawn()
        .map_err(|_| "Could not open Brave. Open the displayed address manually.".to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_hosts_only() {
        assert_eq!(
            resolve("https://GitHub.com/login?secret=x#abc")
                .unwrap()
                .url,
            "https://github.com/settings/security"
        );
        assert_eq!(
            resolve("https://github.com.example.org/login?secret=x#abc")
                .unwrap()
                .url,
            "https://github.com.example.org/.well-known/change-password"
        );
        assert_eq!(
            resolve("http://example.org/a").unwrap().url,
            "https://example.org/.well-known/change-password"
        );
        for input in [
            "",
            "javascript:alert(1)",
            "file:///C:/file",
            "https://name:pass@example.org",
            "https://localhost",
            "https://127.0.0.1",
            "https://example.org:9111",
        ] {
            assert!(resolve(input).is_none());
        }
    }
    #[test]
    fn validate_directory() {
        let routes: Vec<(Vec<&str>, &str, &str)> = serde_json::from_str(ROUTES).unwrap();
        let mut seen = std::collections::HashSet::new();
        for (hosts, url, kind) in routes {
            let parsed = Url::parse(url).unwrap();
            assert!(hosts.contains(&parsed.domain().unwrap()));
            assert!(
                parsed.scheme() == "https"
                    && parsed.username().is_empty()
                    && parsed.password().is_none()
                    && parsed.query().is_none()
                    && parsed.fragment().is_none()
            );
            for host in hosts {
                assert!(seen.insert(host));
                let found = resolve(&format!("https://{host}/")).unwrap();
                assert_eq!((found.url.as_str(), found.kind.as_str()), (url, kind));
            }
        }
    }
}
