//! Offline auditing: weak passwords and reused passwords.
//!
//! Breach checking lives in `crate::breach` because it talks to the network.

use std::collections::HashMap;

use crate::model::{Item, ItemKind, Vault};

/// A short list beats a huge one: these are the passwords that actually show
/// up in every dump. A local list keeps the check offline and instant.
const COMMON: &[&str] = &[
    "123456",
    "123456789",
    "12345678",
    "12345",
    "1234567",
    "password",
    "password1",
    "password123",
    "qwerty",
    "qwerty123",
    "abc123",
    "letmein",
    "welcome",
    "monkey",
    "dragon",
    "iloveyou",
    "admin",
    "login",
    "passw0rd",
    "p@ssw0rd",
    "111111",
    "000000",
    "654321",
    "1q2w3e4r",
    "qazwsx",
    "1234",
    "123123",
    "football",
    "baseball",
    "superman",
    "sunshine",
    "michael",
    "trustno1",
    "starwars",
    "freedom",
    "whatever",
    "zaq12wsx",
    "q1w2e3r4",
    "asdfghjkl",
    "şifre",
    "sifre",
    "parola",
    "1234567890",
    "1qaz2wsx",
    "shadow",
    "master",
    "hello",
    "charlie",
];

pub struct Weak {
    pub id: String,
    pub title: String,
    pub reason: &'static str,
}

pub struct Reused {
    pub items: Vec<(String, String)>,
}

pub struct Audit {
    pub total: usize,
    pub weak: Vec<Weak>,
    pub reused: Vec<Reused>,
}

/// Returns why a password is weak, or `None` when it clears the bar.
pub fn weakness(password: &str) -> Option<&'static str> {
    if COMMON.iter().any(|c| c.eq_ignore_ascii_case(password)) {
        return Some("common password");
    }

    let length = password.chars().count();
    if length < 8 {
        return Some("very short");
    }
    if length < 12 {
        return Some("short");
    }

    let mut classes = 0;
    let mut has_lower = false;
    let mut has_upper = false;
    let mut has_digit = false;
    let mut has_other = false;
    for ch in password.chars() {
        if ch.is_ascii_lowercase() {
            has_lower = true;
        } else if ch.is_ascii_uppercase() {
            has_upper = true;
        } else if ch.is_ascii_digit() {
            has_digit = true;
        } else {
            has_other = true;
        }
    }
    classes += has_lower as u8;
    classes += has_upper as u8;
    classes += has_digit as u8;
    classes += has_other as u8;

    if classes < 2 {
        return Some("single character class");
    }
    None
}

pub fn audit(vault: &Vault) -> Audit {
    let weak: Vec<Weak> = vault
        .items
        .iter()
        .filter(|item| item.kind == ItemKind::Login)
        .filter_map(|item| {
            weakness(&item.password).map(|reason| Weak {
                id: item.short_id().to_string(),
                title: item.title.clone(),
                reason,
            })
        })
        .collect();

    let reused = reused_groups(vault);

    Audit {
        total: vault.items.len(),
        weak,
        reused,
    }
}

fn reused_groups(vault: &Vault) -> Vec<Reused> {
    let mut by_password: HashMap<&str, Vec<&Item>> = HashMap::new();
    for item in &vault.items {
        if item.kind == ItemKind::Login && !item.password.is_empty() {
            by_password
                .entry(item.password.as_str())
                .or_default()
                .push(item);
        }
    }

    let mut groups: Vec<Reused> = by_password
        .into_values()
        .filter(|items| items.len() > 1)
        .map(|items| Reused {
            items: items
                .iter()
                .map(|i| (i.short_id().to_string(), i.title.clone()))
                .collect(),
        })
        .collect();

    groups.sort_by_key(|group| std::cmp::Reverse(group.items.len()));
    groups
}
