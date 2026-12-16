use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

use crate::error::{Error, Result};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Previous {
    password: String,
    replaced_at: u64,
}

impl Drop for Previous {
    fn drop(&mut self) {
        self.password.zeroize();
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    #[default]
    Login,
    Note,
    Card,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CardDetails {
    pub cardholder: String,
    pub number: String,
    pub exp_month: String,
    pub exp_year: String,
    pub cvv: String,
}

impl Drop for CardDetails {
    fn drop(&mut self) {
        self.number.zeroize();
        self.cvv.zeroize();
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Item {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    history: Vec<Previous>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pending: Option<String>,
    pub id: String,
    #[serde(default)]
    pub kind: ItemKind,
    pub title: String,
    pub username: String,
    pub password: String,
    pub url: String,
    pub note: String,
    pub created_at: u64,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub totp_secret: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card: Option<CardDetails>,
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
            history: Vec::new(),
            pending: None,
            id: uuid::Uuid::new_v4().to_string(),
            kind: ItemKind::Login,
            title: title.into(),
            username: username.into(),
            password: password.into(),
            url: url.into(),
            note: note.into(),
            created_at: now_secs(),
            favorite: false,
            totp_secret: None,
            card: None,
        }
    }

    pub fn new_note(title: impl Into<String>, note: impl Into<String>) -> Self {
        Self {
            history: Vec::new(),
            pending: None,
            id: uuid::Uuid::new_v4().to_string(),
            kind: ItemKind::Note,
            title: title.into(),
            username: String::new(),
            password: String::new(),
            url: String::new(),
            note: note.into(),
            created_at: now_secs(),
            favorite: false,
            totp_secret: None,
            card: None,
        }
    }

    pub fn new_card(
        title: impl Into<String>,
        card: CardDetails,
        note: impl Into<String>,
    ) -> Self {
        Self {
            history: Vec::new(),
            pending: None,
            id: uuid::Uuid::new_v4().to_string(),
            kind: ItemKind::Card,
            title: title.into(),
            username: String::new(),
            password: String::new(),
            url: String::new(),
            note: note.into(),
            created_at: now_secs(),
            favorite: false,
            totp_secret: None,
            card: Some(card),
        }
    }

    /// Stable, human friendly identifier used on the command line.
    pub fn short_id(&self) -> &str {
        match self.id.char_indices().nth(8) {
            Some((idx, _)) => &self.id[..idx],
            None => &self.id,
        }
    }

    /// Keep five recoverable versions, newest first, within the encrypted vault.
    pub fn set_password(&mut self, password: impl Into<String>) {
        let mut next = password.into();
        if next == self.password {
            next.zeroize();
            return;
        }
        let previous = std::mem::replace(&mut self.password, next);
        self.history.insert(
            0,
            Previous {
                password: previous,
                replaced_at: now_secs(),
            },
        );
        self.history.truncate(5);
    }

    pub fn pending_password(&self) -> Option<&str> {
        self.pending.as_deref()
    }

    pub fn prepare_change(&mut self, length: usize, symbols: bool) -> Result<()> {
        if self.pending.is_some() {
            return Err(Error::Invalid("Resolve the pending change first".into()));
        }
        if !(16..=128).contains(&length) {
            return Err(Error::Invalid("Choose 16 to 128 characters".into()));
        }
        self.pending = Some(crate::generate::password(length, symbols));
        Ok(())
    }

    pub fn resolve_change(&mut self, accepted: bool) -> Result<()> {
        let mut pending = self
            .pending
            .take()
            .ok_or_else(|| Error::Invalid("No pending change".into()))?;
        if accepted {
            self.set_password(pending);
        } else {
            pending.zeroize();
        }
        Ok(())
    }

    pub fn history_dates(&self) -> Vec<u64> {
        self.history.iter().map(|v| v.replaced_at).collect()
    }

    pub fn restore_password(&mut self, index: usize) -> Result<()> {
        if self.pending.is_some() {
            return Err(Error::Invalid("Resolve the pending change first".into()));
        }
        if index >= self.history.len() {
            return Err(Error::Invalid("Unknown password version".into()));
        }
        let mut previous = self.history.remove(index);
        self.set_password(std::mem::take(&mut previous.password));
        Ok(())
    }
}

// Secrets never leave memory in place: scrub them when the item is dropped.
impl Drop for Item {
    fn drop(&mut self) {
        self.password.zeroize();
        self.pending.zeroize();
        self.history.clear();
        self.note.zeroize();
        self.totp_secret.zeroize();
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
