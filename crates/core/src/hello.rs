//! Windows Hello & DPAPI device-bound vault unlock.
//!
//! Stores a DPAPI-protected copy of the master password in
//! `<config_dir>/Cifra/hello.bin` (overridable via `CIFRA_HELLO_PATH`),
//! bound to the canonical vault path as DPAPI entropy and verified via
//! Windows Hello user consent before unprotecting.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::error::{Error, Result};
use crate::store::{self, Unlocked};

const HELLO_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HelloStatus {
    pub supported: bool,
    pub enabled: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct HelloBlob {
    version: u32,
    vault_path: String,
    protected_password: String,
}

pub fn hello_file_path() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("CIFRA_HELLO_PATH") {
        let path = PathBuf::from(path);
        if !path.as_os_str().is_empty() {
            return Some(path);
        }
    }
    dirs::config_dir().map(|dir| dir.join("Cifra").join("hello.bin"))
}

fn canonical_vault_string(vault_path: &Path) -> Result<String> {
    let canonical = fs::canonicalize(vault_path)?;
    Ok(canonical.to_string_lossy().into_owned())
}

fn canonical_vault_string_lossy(vault_path: &Path) -> String {
    fs::canonicalize(vault_path)
        .unwrap_or_else(|_| vault_path.to_path_buf())
        .to_string_lossy()
        .into_owned()
}

pub fn hello_status(vault_path: &Path) -> HelloStatus {
    let hello_path = hello_file_path();
    hello_status_at(vault_path, hello_path.as_deref())
}

fn hello_status_at(vault_path: &Path, hello_path: Option<&Path>) -> HelloStatus {
    let supported = is_hello_supported();
    let enabled = hello_path
        .map(|path| is_enabled_for_vault(vault_path, path))
        .unwrap_or(false);
    HelloStatus { supported, enabled }
}

fn is_enabled_for_vault(vault_path: &Path, hello_path: &Path) -> bool {
    let Ok(raw) = fs::read(hello_path) else {
        return false;
    };
    let Ok(blob) = serde_json::from_slice::<HelloBlob>(&raw) else {
        return false;
    };
    if blob.version != HELLO_VERSION || blob.protected_password.is_empty() {
        return false;
    }
    blob.vault_path == canonical_vault_string_lossy(vault_path)
}

pub fn enable_hello(vault_path: &Path, password: &str) -> Result<()> {
    let hello_path = hello_file_path()
        .ok_or_else(|| Error::Invalid("config directory is unavailable".into()))?;
    enable_hello_at(vault_path, password, &hello_path)
}

fn enable_hello_at(vault_path: &Path, password: &str, hello_path: &Path) -> Result<()> {
    // Confirm the password actually opens this vault before enrolling.
    let _ = store::open(vault_path, password)?;

    // Require interactive Windows Hello consent before protecting the secret.
    request_hello_consent("Enable Windows Hello unlock for Cifra")?;

    let vault_key = canonical_vault_string(vault_path)?;
    let protected = dpapi_protect(password.as_bytes(), vault_key.as_bytes())?;
    let blob = HelloBlob {
        version: HELLO_VERSION,
        vault_path: vault_key,
        protected_password: B64.encode(protected),
    };

    write_blob_atomically(hello_path, &blob)
}

pub fn unlock_with_hello(vault_path: &Path) -> Result<Unlocked> {
    let hello_path = hello_file_path()
        .ok_or_else(|| Error::Invalid("config directory is unavailable".into()))?;
    unlock_with_hello_at(vault_path, &hello_path)
}

fn unlock_with_hello_at(vault_path: &Path, hello_path: &Path) -> Result<Unlocked> {
    let vault_key = canonical_vault_string(vault_path)?;
    let raw = fs::read(hello_path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => {
            Error::Invalid("Windows Hello is not enabled for this vault".into())
        }
        _ => Error::Io(e),
    })?;
    let blob: HelloBlob = serde_json::from_slice(&raw)
        .map_err(|_| Error::Corrupted("Windows Hello enrollment data is corrupted".into()))?;
    if blob.version != HELLO_VERSION || blob.vault_path != vault_key {
        return Err(Error::Invalid(
            "Windows Hello is not enabled for this vault".into(),
        ));
    }

    request_hello_consent("Unlock Cifra vault")?;

    let ciphertext = B64
        .decode(&blob.protected_password)
        .map_err(|e| Error::Corrupted(format!("invalid Windows Hello blob: {e}")))?;
    let plaintext = dpapi_unprotect(&ciphertext, vault_key.as_bytes())?;
    let password = Zeroizing::new(
        String::from_utf8(plaintext.to_vec())
            .map_err(|_| Error::Corrupted("unprotected password is not valid UTF-8".into()))?,
    );
    store::open(vault_path, &password)
}

pub fn disable_hello(vault_path: &Path) -> Result<()> {
    let Some(hello_path) = hello_file_path() else {
        return Ok(());
    };
    disable_hello_at(vault_path, &hello_path)
}

fn disable_hello_at(vault_path: &Path, hello_path: &Path) -> Result<()> {
    if !hello_path.exists() {
        return Ok(());
    }
    if let Ok(raw) = fs::read(hello_path) {
        if let Ok(blob) = serde_json::from_slice::<HelloBlob>(&raw) {
            if blob.vault_path != canonical_vault_string_lossy(vault_path) {
                return Ok(());
            }
        }
    }
    store::shred_file(hello_path)
}

fn write_blob_atomically(path: &Path, blob: &HelloBlob) -> Result<()> {
    let dir = path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .ok_or_else(|| Error::Invalid("hello path has no parent directory".into()))?;
    fs::create_dir_all(dir)?;
    let bytes = serde_json::to_vec_pretty(blob)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(&bytes)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path).map_err(|e| Error::Io(e.error))?;
    Ok(())
}

#[cfg(windows)]
mod win {
    use std::ffi::c_void;
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    use zeroize::Zeroizing;

    use crate::error::{Error, Result};

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    unsafe extern "system" {
        fn CryptProtectData(
            data_in: *const DataBlob,
            data_descr: *const u16,
            optional_entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt_struct: *mut c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;

        fn CryptUnprotectData(
            data_in: *const DataBlob,
            data_descr: *mut *mut u16,
            optional_entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt_struct: *mut c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LocalFree(mem: *mut c_void) -> *mut c_void;
    }

    fn to_blob(bytes: &[u8]) -> Result<DataBlob> {
        let len = u32::try_from(bytes.len())
            .map_err(|_| Error::Invalid("DPAPI input exceeds 4 GiB".into()))?;
        Ok(DataBlob {
            cb_data: len,
            pb_data: if bytes.is_empty() {
                std::ptr::null_mut()
            } else {
                bytes.as_ptr() as *mut u8
            },
        })
    }

    pub fn dpapi_protect(plaintext: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        let in_blob = to_blob(plaintext)?;
        let entropy_blob = to_blob(entropy)?;
        let entropy_ptr = if entropy.is_empty() {
            std::ptr::null()
        } else {
            &entropy_blob as *const DataBlob
        };
        let mut out_blob = DataBlob {
            cb_data: 0,
            pb_data: std::ptr::null_mut(),
        };

        let ok = unsafe {
            CryptProtectData(
                &in_blob,
                std::ptr::null(),
                entropy_ptr,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok == 0 {
            return Err(Error::Io(std::io::Error::last_os_error()));
        }

        let protected = if out_blob.pb_data.is_null() || out_blob.cb_data == 0 {
            Vec::new()
        } else {
            let slice =
                unsafe { std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize) };
            slice.to_vec()
        };

        if !out_blob.pb_data.is_null() {
            unsafe { LocalFree(out_blob.pb_data.cast()) };
        }
        Ok(protected)
    }

    pub fn dpapi_unprotect(ciphertext: &[u8], entropy: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        let in_blob = to_blob(ciphertext)?;
        let entropy_blob = to_blob(entropy)?;
        let entropy_ptr = if entropy.is_empty() {
            std::ptr::null()
        } else {
            &entropy_blob as *const DataBlob
        };
        let mut out_blob = DataBlob {
            cb_data: 0,
            pb_data: std::ptr::null_mut(),
        };

        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                std::ptr::null_mut(),
                entropy_ptr,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok == 0 {
            return Err(Error::Io(std::io::Error::last_os_error()));
        }

        let mut plaintext = Zeroizing::new(Vec::new());
        if !out_blob.pb_data.is_null() && out_blob.cb_data > 0 {
            let len = out_blob.cb_data as usize;
            let slice = unsafe { std::slice::from_raw_parts(out_blob.pb_data, len) };
            plaintext.extend_from_slice(slice);
            unsafe { std::ptr::write_bytes(out_blob.pb_data, 0, len) };
        }
        if !out_blob.pb_data.is_null() {
            unsafe { LocalFree(out_blob.pb_data.cast()) };
        }
        Ok(plaintext)
    }

    fn run_winrt_hello(script: &str, prompt: Option<&str>) -> Result<String> {
        let mut cmd = Command::new("powershell");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW);
        if let Some(prompt) = prompt {
            cmd.env("CIFRA_HELLO_PROMPT", prompt);
        }
        let output = cmd.output()?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(Error::Invalid(format!(
                "Windows Hello check failed: {}",
                stderr.trim()
            )));
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }

    pub fn is_hello_supported() -> bool {
        let script = r#"
$ProgressPreference = 'SilentlyContinue'
[Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType=WindowsRuntime] | Out-Null
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$op = [Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()
$netTask = $asTaskGeneric.MakeGenericMethod([Windows.Security.Credentials.UI.UserConsentVerifierAvailability]).Invoke($null, @($op))
$netTask.Wait(-1) | Out-Null
$netTask.Result.ToString()
"#;
        matches!(run_winrt_hello(script, None).as_deref(), Ok("Available"))
    }

    pub fn request_hello_consent(message: &str) -> Result<()> {
        let script = r#"
$ProgressPreference = 'SilentlyContinue'
[Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType=WindowsRuntime] | Out-Null
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$op = [Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync($env:CIFRA_HELLO_PROMPT)
$netTask = $asTaskGeneric.MakeGenericMethod([Windows.Security.Credentials.UI.UserConsentVerificationResult]).Invoke($null, @($op))
$netTask.Wait(-1) | Out-Null
$netTask.Result.ToString()
"#;
        let result = run_winrt_hello(script, Some(message))?;
        match result.as_str() {
            "Verified" => Ok(()),
            "Canceled" => Err(Error::Invalid(
                "Windows Hello verification was canceled".into(),
            )),
            "DeviceNotPresent" => Err(Error::Invalid(
                "Windows Hello biometric or PIN device is not present".into(),
            )),
            "NotConfiguredForUser" => Err(Error::Invalid(
                "Windows Hello is not configured for this Windows account".into(),
            )),
            "DisabledByPolicy" => Err(Error::Invalid(
                "Windows Hello is disabled by system policy".into(),
            )),
            "DeviceBusy" => Err(Error::Invalid(
                "Windows Hello device is currently busy".into(),
            )),
            "RetriesExhausted" => Err(Error::Invalid(
                "Windows Hello verification failed: too many retries".into(),
            )),
            other => Err(Error::Invalid(format!(
                "Windows Hello verification failed: {other}"
            ))),
        }
    }
}

#[cfg(not(windows))]
mod win {
    use zeroize::Zeroizing;

    use crate::error::{Error, Result};

    pub fn dpapi_protect(_plaintext: &[u8], _entropy: &[u8]) -> Result<Vec<u8>> {
        Err(Error::Invalid(
            "DPAPI is only supported on Windows".into(),
        ))
    }

    pub fn dpapi_unprotect(_ciphertext: &[u8], _entropy: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        Err(Error::Invalid(
            "DPAPI is only supported on Windows".into(),
        ))
    }

    pub fn is_hello_supported() -> bool {
        false
    }

    pub fn request_hello_consent(_message: &str) -> Result<()> {
        Err(Error::Invalid(
            "Windows Hello is only supported on Windows".into(),
        ))
    }
}

pub use win::{dpapi_protect, dpapi_unprotect};
use win::{is_hello_supported, request_hello_consent};

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn dpapi_roundtrip_and_wrong_entropy_rejection() {
        let secret = b"correct-horse-battery-staple";
        let entropy = br"C:\Vaults\cifra.vault";
        let protected = dpapi_protect(secret, entropy).unwrap();
        assert_ne!(protected.as_slice(), secret);

        let unprotected = dpapi_unprotect(&protected, entropy).unwrap();
        assert_eq!(unprotected.as_slice(), secret);

        let wrong_entropy = br"D:\Other\cifra.vault";
        assert!(dpapi_unprotect(&protected, wrong_entropy).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn hello_status_and_disable_hello_bind_to_vault_path() {
        let dir = tempfile::tempdir().unwrap();
        let vault_a = dir.path().join("a.vault");
        let vault_b = dir.path().join("b.vault");
        store::init(&vault_a, "master-password-123").unwrap();
        store::init(&vault_b, "master-password-123").unwrap();

        let hello_path = dir.path().join("hello.bin");

        let initial = hello_status_at(&vault_a, Some(&hello_path));
        assert!(!initial.enabled);

        let canonical_a = canonical_vault_string(&vault_a).unwrap();
        let protected = dpapi_protect(b"master-password-123", canonical_a.as_bytes()).unwrap();
        write_blob_atomically(
            &hello_path,
            &HelloBlob {
                version: HELLO_VERSION,
                vault_path: canonical_a,
                protected_password: B64.encode(protected),
            },
        )
        .unwrap();

        assert!(hello_status_at(&vault_a, Some(&hello_path)).enabled);
        assert!(!hello_status_at(&vault_b, Some(&hello_path)).enabled);

        // Disabling for a different vault leaves vault_a's enrollment intact.
        disable_hello_at(&vault_b, &hello_path).unwrap();
        assert!(hello_path.exists());
        assert!(hello_status_at(&vault_a, Some(&hello_path)).enabled);

        // Disabling for the enrolled vault shreds and removes hello.bin.
        disable_hello_at(&vault_a, &hello_path).unwrap();
        assert!(!hello_path.exists());
        assert!(!hello_status_at(&vault_a, Some(&hello_path)).enabled);

        // Idempotent when already absent.
        disable_hello_at(&vault_a, &hello_path).unwrap();
    }
}
