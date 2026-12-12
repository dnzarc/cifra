use std::path::PathBuf;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("vault not found: {0}")]
    VaultNotFound(PathBuf),

    #[error("vault already exists: {0}")]
    VaultExists(PathBuf),

    #[error("wrong master password or corrupted vault")]
    BadPassword,

    #[error("vault file is corrupted: {0}")]
    Corrupted(String),

    #[error("io error: {0}")]
    Io(#[from] std::io::Error),

    #[error("serialization error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("csv error: {0}")]
    Csv(#[from] csv::Error),

    #[error("network error: {0}")]
    Network(String),

    #[error("{0}")]
    Invalid(String),
}
