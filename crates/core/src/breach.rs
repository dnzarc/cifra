//! Breach checking via Have I Been Pwned's k-anonymity range API.
//!
//! Only the first five hex characters of the SHA-1 hash leave the machine.
//! The server returns every suffix in that range; the match happens locally,
//! so the password and its full hash are never transmitted.

use std::collections::HashMap;
use std::time::Duration;

use sha1::{Digest, Sha1};

use crate::error::{Error, Result};
use crate::model::Vault;

const USER_AGENT: &str = concat!("Cifra/", env!("CARGO_PKG_VERSION"));

pub struct Breach {
    pub id: String,
    pub title: String,
    pub count: u64,
}

pub fn check(vault: &Vault) -> Result<Vec<Breach>> {
    let mut cache: HashMap<&str, u64> = HashMap::new();
    let mut breaches = Vec::new();

    for item in &vault.items {
        if item.password.is_empty() {
            continue;
        }

        let count = match cache.get(item.password.as_str()) {
            Some(&count) => count,
            None => {
                let count = pwned_count(&item.password)?;
                cache.insert(item.password.as_str(), count);
                count
            }
        };

        if count > 0 {
            breaches.push(Breach {
                id: item.short_id().to_string(),
                title: item.title.clone(),
                count,
            });
        }
    }

    breaches.sort_by_key(|breach| std::cmp::Reverse(breach.count));
    Ok(breaches)
}

fn pwned_count(password: &str) -> Result<u64> {
    let hash = hex::encode_upper(Sha1::digest(password.as_bytes()));
    let (prefix, suffix) = hash.split_at(5);
    let url = format!("https://api.pwnedpasswords.com/range/{prefix}");

    let body = ureq::get(&url)
        .set("User-Agent", USER_AGENT)
        .timeout(Duration::from_secs(20))
        .call()
        .map_err(|e| Error::Network(e.to_string()))?
        .into_string()
        .map_err(|e| Error::Network(e.to_string()))?;

    for line in body.lines() {
        if let Some((candidate, count)) = line.split_once(':') {
            if candidate.eq_ignore_ascii_case(suffix) {
                return Ok(count.trim().parse().unwrap_or(0));
            }
        }
    }
    Ok(0)
}
