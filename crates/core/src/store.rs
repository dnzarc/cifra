//! On-disk vault format: a small JSON envelope with the ciphertext inside.
//!
//! ```json
//! {
//!   "version": 1,
//!   "kdf":    { "algo": "argon2id", "m_cost": 65536, "t_cost": 3, "p_cost": 1, "salt": "..." },
//!   "cipher": { "algo": "aes-256-gcm", "nonce": "..." },
//!   "data":   "..."
//! }
//! ```

use std::fs;
use std::io::{Seek, SeekFrom, Write};
use std::path::Path;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

use crate::crypto::{self, CipherParams, KdfParams, Key};
use crate::error::{Error, Result};
use crate::model::Vault;

const FORMAT_VERSION: u32 = 1;

#[derive(Debug, Serialize, Deserialize)]
struct VaultFile {
    version: u32,
    kdf: KdfParams,
    cipher: CipherParams,
    data: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    cifra_backup: Option<bool>,
}

/// An unlocked vault plus the material needed to save it back.
pub struct Unlocked {
    pub vault: Vault,
    kdf: KdfParams,
    key: Key,
    saved: Option<Vec<u8>>,
}

impl Unlocked {
    /// Stage one edit and restore the original entry on persistence failure.
    pub fn edit_item(
        &mut self,
        path: &Path,
        id: &str,
        edit: impl FnOnce(&mut crate::model::Item) -> Result<()>,
    ) -> Result<()> {
        let slot = self.vault.find_mut(id)?;
        let mut candidate = slot.clone();
        edit(&mut candidate)?;
        if candidate.id != slot.id {
            return Err(Error::Invalid("Cannot change an entry ID".into()));
        }
        let original = std::mem::replace(slot, candidate);
        if let Err(error) = self.save(path) {
            *self.vault.find_mut(id)? = original;
            return Err(error);
        }
        Ok(())
    }

    fn seal(&self) -> Result<Vec<u8>> {
        let plaintext = Zeroizing::new(serde_json::to_vec(&self.vault)?);
        let (cipher, ciphertext) = crypto::encrypt(&self.key, &plaintext)?;
        Ok(serde_json::to_vec_pretty(&VaultFile {
            version: FORMAT_VERSION,
            kdf: self.kdf.clone(),
            cipher,
            data: B64.encode(ciphertext),
            cifra_backup: None,
        })?)
    }

    /// Keep the previous encrypted revision. Never snapshot plaintext or a stale writer.
    pub fn save(&mut self, path: &Path) -> Result<()> {
        self.persist(path, false)
    }

    fn persist(&mut self, path: &Path, rekey: bool) -> Result<()> {
        let bytes = self.seal()?;
        let Some(previous) = self.saved.as_ref() else {
            atomic_write(path, &bytes, false)?;
            self.saved = Some(bytes);
            return Ok(());
        };
        let check = || -> Result<()> {
            if fs::read(path)? != *previous {
                return Err(Error::Invalid(
                    "Vault changed on disk. Lock and reopen it before saving.".into(),
                ));
            }
            Ok(())
        };
        check()?;
        let mut name = path.as_os_str().to_os_string();
        name.push(".bak");
        let backup = Path::new(&name);
        let exists = backup.try_exists()?;
        if exists {
            let existing: VaultFile = serde_json::from_slice(&fs::read(backup)?)
                .map_err(|_| Error::Invalid("Backup path contains an unrelated file.".into()))?;
            if existing.cifra_backup != Some(true) || existing.version != FORMAT_VERSION {
                return Err(Error::Invalid(
                    "Refusing to replace an unrecognized backup.".into(),
                ));
            }
        }
        let mut snapshot: VaultFile = if rekey {
            serde_json::from_slice(&self.seal()?)?
        } else {
            serde_json::from_slice(previous)?
        };
        snapshot.cifra_backup = Some(true);
        atomic_write(backup, &serde_json::to_vec_pretty(&snapshot)?, exists)?;
        check()?;
        atomic_write(path, &bytes, true)?;
        self.saved = Some(bytes);
        Ok(())
    }
}

/// Create a new, empty vault. Refuses to overwrite an existing file.
pub fn init(path: &Path, password: &str) -> Result<()> {
    if path.exists() {
        return Err(Error::VaultExists(path.to_path_buf()));
    }
    if let Some(parent) = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        fs::create_dir_all(parent)?;
    }
    let kdf = KdfParams::new();
    let key = crypto::derive_key(password, &kdf)?;
    Unlocked {
        saved: None,
        vault: Vault::default(),
        kdf,
        key,
    }
    .save(path)
}

/// Decrypt a vault. A wrong password and a modified file both report
/// `BadPassword`; that is all the GCM tag lets us distinguish.
pub fn open(path: &Path, password: &str) -> Result<Unlocked> {
    let raw = fs::read(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => Error::VaultNotFound(path.to_path_buf()),
        _ => Error::Io(e),
    })?;

    let file: VaultFile = serde_json::from_slice(&raw)
        .map_err(|e| Error::Corrupted(format!("not a vault file: {e}")))?;

    if file.version != FORMAT_VERSION {
        return Err(Error::Corrupted(format!(
            "unsupported vault version {}",
            file.version
        )));
    }

    let key = crypto::derive_key(password, &file.kdf)?;
    let ciphertext = B64
        .decode(&file.data)
        .map_err(|e| Error::Corrupted(format!("invalid ciphertext: {e}")))?;

    let mut plaintext = crypto::decrypt(&key, &file.cipher, &ciphertext)?;
    let vault: Vault = serde_json::from_slice(&plaintext)
        .map_err(|e| Error::Corrupted(format!("vault payload is unreadable: {e}")))?;
    plaintext.zeroize();

    Ok(Unlocked {
        saved: Some(raw),
        vault,
        kdf: file.kdf,
        key,
    })
}

/// Re-encrypt the vault under a new master password, with a fresh salt.
pub fn change_password(path: &Path, old_password: &str, new_password: &str) -> Result<()> {
    let mut unlocked = open(path, old_password)?;
    unlocked.kdf = KdfParams::new();
    unlocked.key = crypto::derive_key(new_password, &unlocked.kdf)?;
    unlocked.persist(path, true)
}

fn atomic_write(path: &Path, bytes: &[u8], replace: bool) -> Result<()> {
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    if replace {
        tmp.persist(path)
    } else {
        tmp.persist_noclobber(path)
    }
    .map_err(|e| Error::Io(e.error))?;
    Ok(())
}

/// Best effort shredding of a plaintext export file: overwrite with random
/// bytes, flush, then delete. On SSDs and copy-on-write filesystems the old
/// blocks may survive; this is not a guarantee, only a meaningful first step.
pub fn shred_file(path: &Path) -> Result<()> {
    let mut file = fs::OpenOptions::new().read(true).write(true).open(path)?;
    let len = file.metadata()?.len();
    file.seek(SeekFrom::Start(0))?;

    let mut buf = vec![0u8; 8192];
    let mut written = 0u64;
    while written < len {
        let chunk = std::cmp::min(buf.len() as u64, len - written) as usize;
        OsRng.fill_bytes(&mut buf[..chunk]);
        file.write_all(&buf[..chunk])?;
        written += chunk as u64;
    }
    file.sync_all()?;
    drop(file);

    buf.zeroize();
    fs::remove_file(path)?;
    Ok(())
}
