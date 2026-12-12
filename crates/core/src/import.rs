//! Import browser password exports.
//!
//! Chrome family (Chrome, Edge, Brave, Opera) uses:
//!   name,url,username,password,note
//! Firefox uses:
//!   url,username,password,httpRealm,formActionOrigin,guid,...

use serde::Serialize;

use crate::error::{Error, Result};

#[derive(Debug, Clone, Serialize)]
pub struct Row {
    pub title: String,
    pub url: String,
    pub username: String,
    pub password: String,
    pub note: String,
}

pub fn parse_csv(bytes: &[u8]) -> Result<Vec<Row>> {
    // Excel and some browsers prepend a UTF-8 BOM.
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);

    let first_line = bytes.split(|&b| b == b'\n').next().unwrap_or_default();
    let delimiter = if first_line.contains(&b',') {
        b','
    } else if first_line.contains(&b';') {
        b';'
    } else {
        return Err(Error::Invalid(
            "unrecognised CSV: no comma or semicolon in the header".into(),
        ));
    };

    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .delimiter(delimiter)
        .from_reader(bytes);

    let headers = reader.headers()?.clone();
    let find = |name: &str| {
        headers
            .iter()
            .position(|h| h.trim().trim_matches('"').eq_ignore_ascii_case(name))
    };

    let username_col =
        find("username").ok_or_else(|| Error::Invalid("CSV has no 'username' column".into()))?;
    let password_col =
        find("password").ok_or_else(|| Error::Invalid("CSV has no 'password' column".into()))?;
    let url_col = find("url");
    let note_col = find("note");
    let name_col = find("name");

    let mut rows = Vec::new();
    for record in reader.records() {
        let record = record?;
        let cell = |index: Option<usize>| {
            index
                .and_then(|i| record.get(i))
                .unwrap_or_default()
                .trim()
                .to_string()
        };

        let password = record.get(password_col).unwrap_or_default().to_string();
        if password.is_empty() {
            continue;
        }

        let username = cell(Some(username_col));
        let url = cell(url_col);
        let note = cell(note_col);

        let mut title = cell(name_col);
        if title.is_empty() {
            title = if url.is_empty() {
                username.clone()
            } else {
                host_of(&url)
            };
        }
        if title.is_empty() {
            title = "Untitled".to_string();
        }

        rows.push(Row {
            title,
            url,
            username,
            password,
            note,
        });
    }

    Ok(rows)
}

fn host_of(url: &str) -> String {
    let rest = url
        .trim_start_matches("https://")
        .trim_start_matches("http://");
    rest.split(['/', '?', '#'])
        .next()
        .unwrap_or(rest)
        .to_string()
}
