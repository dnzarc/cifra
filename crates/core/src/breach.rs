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
    check_with(vault, pwned_count)
}

fn check_with(vault: &Vault, mut lookup: impl FnMut(&str) -> Result<u64>) -> Result<Vec<Breach>> {
    let mut cache: HashMap<&str, u64> = HashMap::new();
    let mut breaches = Vec::new();

    for item in &vault.items {
        if item.password.is_empty() {
            continue;
        }

        let count = match cache.get(item.password.as_str()) {
            Some(&count) => count,
            None => {
                let count = lookup(&item.password)?;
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
        .set("Add-Padding", "true")
        .timeout(Duration::from_secs(20))
        .call()
        .map_err(|e| Error::Network(e.to_string()))?
        .into_string()
        .map_err(|e| Error::Network(e.to_string()))?;

    Ok(parse_range_response(&body, suffix))
}

pub fn parse_range_response(body: &str, suffix: &str) -> u64 {
    for line in body.lines() {
        if let Some((candidate, count)) = line.split_once(':') {
            if candidate.trim().eq_ignore_ascii_case(suffix) {
                return count.trim().parse().unwrap_or(0);
            }
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Item;
    use std::cell::Cell;

    #[test]
    fn parse_range_response_matches_case_insensitively_and_skips_padding() {
        let body = "\
0018A45C4D1DEF81644B54AB7F969B88D65:2\r\n\
00D4F6E8FA6EECAD2A3AA415EEC418D38EC:0\r\n\
malformed_line\r\n\
FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:42\r\n";

        assert_eq!(
            parse_range_response(body, "0018a45c4d1def81644b54ab7f969b88d65"),
            2
        );
        assert_eq!(
            parse_range_response(body, "00D4F6E8FA6EECAD2A3AA415EEC418D38EC"),
            0
        );
        assert_eq!(
            parse_range_response(body, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"),
            0
        );
    }

    #[test]
    fn check_with_deduplicates_and_sorts_breaches() {
        let mut vault = Vault::default();
        vault
            .items
            .push(Item::new("Empty", "", "", "", ""));
        vault
            .items
            .push(Item::new("First", "", "pw-a", "", ""));
        vault
            .items
            .push(Item::new("Second", "", "pw-a", "", ""));
        vault
            .items
            .push(Item::new("Third", "", "pw-b", "", ""));
        vault
            .items
            .push(Item::new("Clean", "", "pw-clean", "", ""));

        let calls = Cell::new(0usize);
        let breaches = check_with(&vault, |pw| {
            calls.set(calls.get() + 1);
            match pw {
                "pw-a" => Ok(5),
                "pw-b" => Ok(25),
                _ => Ok(0),
            }
        })
        .unwrap();

        assert_eq!(calls.get(), 3);
        assert_eq!(breaches.len(), 3);
        assert_eq!(breaches[0].title, "Third");
        assert_eq!(breaches[0].count, 25);
        assert_eq!(breaches[1].count, 5);
        assert_eq!(breaches[2].count, 5);
    }
}
