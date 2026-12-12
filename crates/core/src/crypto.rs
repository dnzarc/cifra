//! Low level primitives: Argon2id key derivation and AES-256-GCM encryption.
//!
//! The vault file stores the KDF parameters and the nonce in plaintext, because
//! both are required to decrypt it. Everything else (the item list) is sealed.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::error::{Error, Result};

pub const SALT_LEN: usize = 16;
pub const NONCE_LEN: usize = 12;
pub const KEY_LEN: usize = 32;

/// Argon2id cost, in KiB of memory. 64 MiB is a deliberate, noticeable delay
/// for an attacker and barely noticeable for the user once per unlock.
const DEFAULT_M_COST: u32 = 64 * 1024;
const DEFAULT_T_COST: u32 = 3;
const DEFAULT_P_COST: u32 = 1;

/// Guards against a malicious vault file asking for absurd KDF work (DoS).
const MAX_M_COST: u32 = 1024 * 1024; // 1 GiB
const MAX_T_COST: u32 = 10;
const MAX_P_COST: u32 = 8;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct KdfParams {
    pub algo: String,
    pub m_cost: u32,
    pub t_cost: u32,
    pub p_cost: u32,
    pub salt: String,
}

impl Default for KdfParams {
    fn default() -> Self {
        Self::new()
    }
}

impl KdfParams {
    pub fn new() -> Self {
        Self::with_salt(random_bytes::<SALT_LEN>())
    }

    fn with_salt(salt: [u8; SALT_LEN]) -> Self {
        Self {
            algo: "argon2id".to_string(),
            m_cost: DEFAULT_M_COST,
            t_cost: DEFAULT_T_COST,
            p_cost: DEFAULT_P_COST,
            salt: B64.encode(salt),
        }
    }

    pub fn validate(&self) -> Result<()> {
        if !self.algo.eq_ignore_ascii_case("argon2id") {
            return Err(Error::Corrupted(format!("unsupported kdf: {}", self.algo)));
        }
        if self.m_cost == 0 || self.m_cost > MAX_M_COST {
            return Err(Error::Corrupted("kdf memory cost out of range".into()));
        }
        if self.t_cost == 0 || self.t_cost > MAX_T_COST {
            return Err(Error::Corrupted("kdf time cost out of range".into()));
        }
        if self.p_cost == 0 || self.p_cost > MAX_P_COST {
            return Err(Error::Corrupted("kdf parallelism out of range".into()));
        }
        Ok(())
    }

    fn salt_bytes(&self) -> Result<Vec<u8>> {
        B64.decode(&self.salt)
            .map_err(|e| Error::Corrupted(format!("invalid salt: {e}")))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CipherParams {
    pub algo: String,
    pub nonce: String,
}

impl CipherParams {
    fn check(&self) -> Result<()> {
        if !self.algo.eq_ignore_ascii_case("aes-256-gcm") {
            return Err(Error::Corrupted(format!(
                "unsupported cipher: {}",
                self.algo
            )));
        }
        Ok(())
    }
}

pub type Key = Zeroizing<[u8; KEY_LEN]>;

/// Derive a 256-bit key from the master password. The result is zeroed on drop.
pub fn derive_key(password: &str, kdf: &KdfParams) -> Result<Key> {
    kdf.validate()?;
    let salt = kdf.salt_bytes()?;
    if salt.len() != SALT_LEN {
        return Err(Error::Corrupted("invalid salt length".into()));
    }

    let params = Params::new(kdf.m_cost, kdf.t_cost, kdf.p_cost, Some(KEY_LEN))
        .map_err(|e| Error::Corrupted(format!("invalid kdf params: {e}")))?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);

    let mut key = Zeroizing::new([0u8; KEY_LEN]);
    argon
        .hash_password_into(password.as_bytes(), &salt, &mut key[..])
        .map_err(|e| Error::Corrupted(format!("key derivation failed: {e}")))?;
    Ok(key)
}

/// Encrypt plaintext with a fresh random nonce.
pub fn encrypt(key: &[u8; KEY_LEN], plaintext: &[u8]) -> Result<(CipherParams, Vec<u8>)> {
    let cipher = Aes256Gcm::new_from_slice(&key[..])
        .map_err(|_| Error::Corrupted("invalid key length".into()))?;

    let nonce = random_bytes::<NONCE_LEN>();
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce), plaintext)
        .map_err(|_| Error::Corrupted("encryption failed".into()))?;

    Ok((
        CipherParams {
            algo: "aes-256-gcm".to_string(),
            nonce: B64.encode(nonce),
        },
        ciphertext,
    ))
}

/// Decrypt ciphertext. A wrong key or modified bytes surface as `BadPassword`,
/// which is the only honest thing we can tell the user.
pub fn decrypt(key: &[u8; KEY_LEN], params: &CipherParams, ciphertext: &[u8]) -> Result<Vec<u8>> {
    params.check()?;
    let nonce = B64
        .decode(&params.nonce)
        .map_err(|e| Error::Corrupted(format!("invalid nonce: {e}")))?;
    if nonce.len() != NONCE_LEN {
        return Err(Error::Corrupted("invalid nonce length".into()));
    }

    let cipher = Aes256Gcm::new_from_slice(&key[..])
        .map_err(|_| Error::Corrupted("invalid key length".into()))?;

    cipher
        .decrypt(Nonce::from_slice(&nonce), ciphertext)
        .map_err(|_| Error::BadPassword)
}

pub(crate) fn random_bytes<const N: usize>() -> [u8; N] {
    let mut buf = [0u8; N];
    OsRng.fill_bytes(&mut buf);
    buf
}
