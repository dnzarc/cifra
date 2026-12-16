//! Cifra core: a local-first, encrypted password vault.
//!
//! The crate is GUI agnostic on purpose. The CLI is a thin shell around it,
//! and a desktop app can be added later without touching the vault format.

pub mod analyze;
pub mod breach;
pub mod config;
pub mod crypto;
pub mod error;
pub mod generate;
pub mod hello;
pub mod import;
pub mod model;
pub mod store;
pub mod totp;

pub use error::{Error, Result};
pub use zeroize::Zeroizing;
