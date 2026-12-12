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
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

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
}

/// An unlocked vault plus the material needed to save it back.
pub struct Unlocked {
    pub vault: Vault,
    kdf: KdfParams,
    key: Key,
}

impl Unlocked {
    /// Encrypt and persist the vault. The write is atomic: data goes to a
    /// sibling temp file, is flushed to disk, then renamed over the original.
    pub fn save(&self, path: &Path) -> Result<()> {
        let mut plaintext = serde_json::to_vec(&self.vault)?;
        let (cipher, ciphertext) = crypto::encrypt(&self.key, &plaintext)?;
        plaintext.zeroize();

        let file = VaultFile {
            version: FORMAT_VERSION,
            kdf: self.kdf.clone(),
            cipher,
            data: B64.encode(ciphertext),
        };
        let bytes = serde_json::to_vec_pretty(&file)?;
        atomic_write(path, &bytes)
    }
}

/// Create a new, empty vault. Refuses to overwrite an existing file.
pub fn init(path: &Path, password: &str) -> Result<()> {
    if path.exists() {
        return Err(Error::VaultExists(path.to_path_buf()));
    }
    let kdf = KdfParams::new();
    let key = crypto::derive_key(password, &kdf)?;
    Unlocked {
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
    unlocked.save(path)
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp: PathBuf = path.with_extension("tmp");
    {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    fs::rename(&tmp, path)?;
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
