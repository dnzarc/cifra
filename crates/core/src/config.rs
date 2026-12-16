//! Small user configuration stored outside the vault.
//!
//! Only the vault path is stored here; it is not a secret. The environment
//! variable `CIFRA_VAULT` still wins over the saved preference.

use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::{Error, Result};

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Config {
    #[serde(default)]
    pub vault_path: Option<PathBuf>,
}

pub fn config_file() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("CIFRA_CONFIG") {
        let path = PathBuf::from(path);
        if !path.as_os_str().is_empty() {
            return Some(path);
        }
    }
    dirs::config_dir().map(|dir| dir.join("Cifra").join("config.json"))
}

pub fn load() -> Config {
    config_file()
        .and_then(|path| load_from(&path).ok())
        .unwrap_or_default()
}

fn load_from(path: &Path) -> Result<Config> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(serde_json::from_str(&text).unwrap_or_default()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Config::default()),
        Err(error) => Err(error.into()),
    }
}

pub fn save(config: &Config) -> Result<()> {
    let path =
        config_file().ok_or_else(|| Error::Invalid("config directory is unavailable".into()))?;
    save_to(&path, config)
}

fn save_to(path: &Path, config: &Config) -> Result<()> {
    let dir = path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .ok_or_else(|| Error::Invalid("config path has no parent directory".into()))?;
    std::fs::create_dir_all(dir)?;
    let bytes = serde_json::to_vec_pretty(config)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(&bytes)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path).map_err(|error| Error::Io(error.error))?;
    Ok(())
}

/// Remember the last vault file opened by the desktop app.
pub fn save_vault_path(path: &Path) -> Result<()> {
    let mut config = load();
    config.vault_path = Some(path.to_path_buf());
    save(&config)
}

pub fn default_vault_path() -> PathBuf {
    let base = dirs::document_dir()
        .or_else(|| dirs::home_dir().map(|home| home.join("Documents")))
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("Cifra").join("cifra.vault")
}

/// Precedence: explicit argument, then `CIFRA_VAULT`, then saved config,
/// then `Documents\Cifra\cifra.vault`.
pub fn resolve_vault_path(explicit: Option<&Path>) -> PathBuf {
    let env = std::env::var("CIFRA_VAULT").ok();
    let saved = load().vault_path;
    pick_vault_path(explicit, env.as_deref(), saved.as_deref()).unwrap_or_else(default_vault_path)
}

fn pick_vault_path(
    explicit: Option<&Path>,
    env_value: Option<&str>,
    saved: Option<&Path>,
) -> Option<PathBuf> {
    if let Some(path) = explicit.filter(|path| !path.as_os_str().is_empty()) {
        return Some(path.to_path_buf());
    }
    if let Some(value) = env_value.map(str::trim).filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(value));
    }
    saved
        .filter(|path| !path.as_os_str().is_empty())
        .map(Path::to_path_buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn precedence_and_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("nested").join("config.json");
        assert_eq!(load_from(&file).unwrap(), Config::default());
        let config = Config {
            vault_path: Some(PathBuf::from(r"C:\Vaults\test.vault")),
        };
        save_to(&file, &config).unwrap();
        assert_eq!(load_from(&file).unwrap(), config);
        let explicit = Path::new(r"D:\Other\vault.vault");
        let saved = Path::new(r"C:\Vaults\test.vault");
        assert_eq!(
            pick_vault_path(Some(explicit), Some("E:/env.vault"), Some(saved)),
            Some(explicit.to_path_buf())
        );
        assert_eq!(
            pick_vault_path(None, Some("  E:/env.vault  "), Some(saved)),
            Some(PathBuf::from("E:/env.vault"))
        );
        assert_eq!(
            pick_vault_path(None, Some("   "), Some(saved)),
            Some(saved.to_path_buf())
        );
        assert_eq!(pick_vault_path(None, None, None), None);
        assert!(default_vault_path().ends_with("cifra.vault"));
    }
}
