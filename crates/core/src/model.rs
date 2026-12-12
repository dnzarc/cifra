use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

use crate::error::{Error, Result};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    pub title: String,
    pub username: String,
    pub password: String,
    pub url: String,
    pub note: String,
    pub created_at: u64,
}

impl Item {
    pub fn new(
        title: impl Into<String>,
        username: impl Into<String>,
        password: impl Into<String>,
        url: impl Into<String>,
        note: impl Into<String>,
    ) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            title: title.into(),
            username: username.into(),
            password: password.into(),
            url: url.into(),
            note: note.into(),
            created_at: now_secs(),
        }
    }

    /// Stable, human friendly identifier used on the command line.
    pub fn short_id(&self) -> &str {
        &self.id[..8]
    }

    /// Replace the secret, scrubbing the previous value first.
    pub fn set_password(&mut self, password: impl Into<String>) {
        self.password.zeroize();
        self.password = password.into();
    }
}

// Secrets never leave memory in place: scrub them when the item is dropped.
impl Drop for Item {
    fn drop(&mut self) {
        self.password.zeroize();
        self.note.zeroize();
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Vault {
    pub items: Vec<Item>,
}

impl Vault {
    pub fn find(&self, prefix: &str) -> Result<&Item> {
        match_unique(self.items.iter().filter(|i| id_matches(i, prefix)), prefix)
    }

    pub fn find_mut(&mut self, prefix: &str) -> Result<&mut Item> {
        let id = self.find(prefix)?.id.clone();
        Ok(self
            .items
            .iter_mut()
            .find(|i| i.id == id)
            .expect("id resolved a moment ago"))
    }

    pub fn remove(&mut self, prefix: &str) -> Result<Item> {
        let id = self.find(prefix)?.id.clone();
        let index = self
            .items
            .iter()
            .position(|i| i.id == id)
            .expect("id resolved a moment ago");
        Ok(self.items.remove(index))
    }
}

fn id_matches(item: &Item, prefix: &str) -> bool {
    !prefix.is_empty() && item.id.starts_with(prefix)
}

fn match_unique<'a>(matches: impl Iterator<Item = &'a Item>, prefix: &str) -> Result<&'a Item> {
    let found: Vec<&Item> = matches.take(2).collect();
    match found.len() {
        0 => Err(Error::Invalid(format!("no item matching '{prefix}'"))),
        1 => Ok(found[0]),
        _ => Err(Error::Invalid(format!(
            "'{prefix}' matches more than one item; use a longer id"
        ))),
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}
