//! Offline RFC 6238 TOTP (6-digit, 30-second, HMAC-SHA1) with RFC 4648 Base32 decoding.

use sha1::{Digest, Sha1};
use zeroize::Zeroizing;

use crate::error::{Error, Result};

const TOTP_STEP_SECS: u64 = 30;
const TOTP_DIGITS: u32 = 1_000_000;
const SHA1_BLOCK_SIZE: usize = 64;

/// Decode an RFC 4648 Base32 secret (case-insensitive, ignoring spaces and hyphens,
/// with optional `=` padding).
pub fn decode_base32(input: &str) -> Result<Zeroizing<Vec<u8>>> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|&b| b != b' ' && b != b'-')
        .collect();

    if cleaned.is_empty() {
        return Err(Error::Invalid("TOTP secret is empty".into()));
    }

    let pad_count = cleaned.iter().rev().take_while(|&&b| b == b'=').count();
    let data_len = cleaned.len() - pad_count;
    if data_len == 0 {
        return Err(Error::Invalid("TOTP secret is empty".into()));
    }

    let data = &cleaned[..data_len];
    if data.contains(&b'=') {
        return Err(Error::Invalid(
            "invalid Base32 TOTP secret: unexpected '=' padding".into(),
        ));
    }

    let valid_rem = matches!(data_len % 8, 0 | 2 | 4 | 5 | 7);
    if !valid_rem {
        return Err(Error::Invalid("invalid Base32 TOTP secret length".into()));
    }

    if pad_count > 0 {
        let expected_pad = match data_len % 8 {
            0 => 0,
            2 => 6,
            4 => 4,
            5 => 3,
            7 => 1,
            _ => unreachable!(),
        };
        if pad_count != expected_pad {
            return Err(Error::Invalid(
                "invalid Base32 TOTP secret padding".into(),
            ));
        }
    }

    let mut out = Zeroizing::new(Vec::with_capacity((data_len * 5) / 8));
    let mut buffer: u32 = 0;
    let mut bits: u8 = 0;

    for &byte in data {
        let val = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a',
            b'2'..=b'7' => byte - b'2' + 26,
            _ => {
                return Err(Error::Invalid(format!(
                    "invalid Base32 character '{}' in TOTP secret",
                    byte as char
                )))
            }
        };

        buffer = (buffer << 5) | u32::from(val);
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }

    Ok(out)
}

/// Compute HMAC-SHA1(key, message) per RFC 2104.
fn hmac_sha1(key: &[u8], message: &[u8]) -> [u8; 20] {
    let mut key_block = Zeroizing::new([0u8; SHA1_BLOCK_SIZE]);
    if key.len() > SHA1_BLOCK_SIZE {
        let digest = Sha1::digest(key);
        key_block[..20].copy_from_slice(&digest);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }

    let mut ipad = Zeroizing::new([0x36u8; SHA1_BLOCK_SIZE]);
    let mut opad = Zeroizing::new([0x5cu8; SHA1_BLOCK_SIZE]);
    for i in 0..SHA1_BLOCK_SIZE {
        ipad[i] ^= key_block[i];
        opad[i] ^= key_block[i];
    }

    let mut inner = Sha1::new();
    inner.update(&*ipad);
    inner.update(message);
    let inner_hash = inner.finalize();

    let mut outer = Sha1::new();
    outer.update(&*opad);
    outer.update(inner_hash);
    outer.finalize().into()
}

/// Generate a 6-digit RFC 6238 TOTP code (30-second step, HMAC-SHA1) and the
/// number of seconds remaining in the current 30-second window.
pub fn generate_totp(secret_b32: &str, unix_secs: u64) -> Result<(String, u64)> {
    let key = decode_base32(secret_b32)?;
    let counter = unix_secs / TOTP_STEP_SECS;
    let remaining = TOTP_STEP_SECS - (unix_secs % TOTP_STEP_SECS);

    let hash = hmac_sha1(&key, &counter.to_be_bytes());
    let offset = (hash[19] & 0x0f) as usize;
    let bin_code = (u32::from(hash[offset] & 0x7f) << 24)
        | (u32::from(hash[offset + 1]) << 16)
        | (u32::from(hash[offset + 2]) << 8)
        | u32::from(hash[offset + 3]);

    let otp = bin_code % TOTP_DIGITS;
    Ok((format!("{otp:06}"), remaining))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc4648_base32_vectors_and_edge_cases() {
        assert_eq!(&*decode_base32("MY======").unwrap(), b"f");
        assert_eq!(&*decode_base32("MZXQ====").unwrap(), b"fo");
        assert_eq!(&*decode_base32("MZXW6===").unwrap(), b"foo");
        assert_eq!(&*decode_base32("MZXW6YQ=").unwrap(), b"foob");
        assert_eq!(&*decode_base32("MZXW6YTB").unwrap(), b"fooba");
        assert_eq!(&*decode_base32("MZXW6YTBOI======").unwrap(), b"foobar");

        // Case-insensitive, spaces, hyphens, and omitted padding.
        assert_eq!(&*decode_base32("mzxw 6ytb-oi").unwrap(), b"foobar");
        assert_eq!(&*decode_base32("mzxw 6ytb-oi======").unwrap(), b"foobar");

        // Error cases.
        assert!(decode_base32("").is_err());
        assert!(decode_base32("   -  ").is_err());
        assert!(decode_base32("====").is_err());
        assert!(decode_base32("MZXW6Y=B").is_err());
        assert!(decode_base32("MZXW0189").is_err());
        assert!(decode_base32("M").is_err());
        assert!(decode_base32("MY==").is_err());
    }

    #[test]
    fn rfc6238_sha1_test_vectors() {
        // RFC 6238 Appendix B seed: "12345678901234567890"
        let secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

        let cases = [
            (59_u64, "287082", 1_u64),
            (1_111_111_109, "081804", 1),
            (1_111_111_111, "050471", 29),
            (1_234_567_890, "005924", 30),
            (2_000_000_000, "279037", 10),
            (20_000_000_000, "353130", 10),
        ];

        for (ts, expected_code, expected_remaining) in cases {
            let (code, remaining) = generate_totp(secret, ts).unwrap();
            assert_eq!(code, expected_code, "timestamp {ts}");
            assert_eq!(remaining, expected_remaining, "timestamp {ts}");
        }
    }

    #[test]
    fn totp_accepts_lowercase_and_grouped_secret() {
        let (a, rem_a) = generate_totp("gezd gnbv-gy3t qojq-gezd gnbv-gy3t qojq", 59).unwrap();
        let (b, rem_b) = generate_totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59).unwrap();
        assert_eq!(a, b);
        assert_eq!(rem_a, rem_b);
    }
}
