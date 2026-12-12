use cifra_core::analyze;
use cifra_core::import;
use cifra_core::model::{Item, Vault};
use cifra_core::{store, Error};

fn temp_vault() -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.vault");
    (dir, path)
}

#[test]
fn roundtrip_and_persistence() {
    let (_dir, path) = temp_vault();
    store::init(&path, "correct horse battery").unwrap();

    let mut unlocked = store::open(&path, "correct horse battery").unwrap();
    assert_eq!(unlocked.vault.items.len(), 0);
    unlocked.vault.items.push(Item::new(
        "GitHub",
        "deniz",
        "s3cret-password",
        "https://github.com",
        "",
    ));
    unlocked.save(&path).unwrap();
    drop(unlocked);

    let reopened = store::open(&path, "correct horse battery").unwrap();
    assert_eq!(reopened.vault.items.len(), 1);
    assert_eq!(reopened.vault.items[0].password, "s3cret-password");
}

#[test]
fn wrong_password_is_rejected() {
    let (_dir, path) = temp_vault();
    store::init(&path, "right-password-123").unwrap();

    match store::open(&path, "wrong-password-123") {
        Err(Error::BadPassword) => {}
        Ok(_) => panic!("wrong password was accepted"),
        Err(other) => panic!("expected BadPassword, got {other}"),
    }
}

#[test]
fn tampered_ciphertext_is_rejected() {
    let (_dir, path) = temp_vault();
    store::init(&path, "right-password-123").unwrap();

    let raw = std::fs::read_to_string(&path).unwrap();
    let mut value: serde_json::Value = serde_json::from_str(&raw).unwrap();
    let mut data = value["data"].as_str().unwrap().as_bytes().to_vec();
    let middle = data.len() / 2;
    data[middle] = if data[middle] == b'A' { b'B' } else { b'A' };
    value["data"] = serde_json::Value::String(String::from_utf8(data).unwrap());
    std::fs::write(&path, serde_json::to_string_pretty(&value).unwrap()).unwrap();

    match store::open(&path, "right-password-123") {
        Err(Error::BadPassword) => {}
        Ok(_) => panic!("tampered vault was accepted"),
        Err(other) => panic!("expected BadPassword, got {other}"),
    }
}

#[test]
fn password_change_keeps_data() {
    let (_dir, path) = temp_vault();
    store::init(&path, "old-password-123").unwrap();

    let mut unlocked = store::open(&path, "old-password-123").unwrap();
    unlocked
        .vault
        .items
        .push(Item::new("GitHub", "deniz", "s3cret-password", "", ""));
    unlocked.save(&path).unwrap();
    drop(unlocked);

    store::change_password(&path, "old-password-123", "new-password-456").unwrap();

    match store::open(&path, "old-password-123") {
        Err(Error::BadPassword) => {}
        other => panic!("old password should no longer work: {}", other.is_ok()),
    }

    let reopened = store::open(&path, "new-password-456").unwrap();
    assert_eq!(reopened.vault.items[0].title, "GitHub");
}

#[test]
fn audit_flags_weak_and_reused() {
    let mut vault = Vault::default();
    vault.items.push(Item::new("a", "", "123456", "", ""));
    vault
        .items
        .push(Item::new("b", "", "shared-strong-password", "", ""));
    vault
        .items
        .push(Item::new("c", "", "shared-strong-password", "", ""));

    let report = analyze::audit(&vault);
    assert_eq!(report.total, 3);
    assert_eq!(report.weak.len(), 1);
    assert_eq!(report.reused.len(), 1);
    assert_eq!(report.reused[0].items.len(), 2);
}

#[test]
fn parses_chrome_csv() {
    let csv = b"name,url,username,password,note\nGitHub,https://github.com,deniz,hunter2,work\n";
    let rows = import::parse_csv(csv).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].title, "GitHub");
    assert_eq!(rows[0].username, "deniz");
    assert_eq!(rows[0].note, "work");
}

#[test]
fn parses_firefox_csv_with_bom() {
    let mut bytes = vec![0xEF, 0xBB, 0xBF];
    bytes.extend_from_slice(
        b"url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged\nhttps://example.com,deniz,hunter2,,,,1,2,3\n",
    );

    let rows = import::parse_csv(&bytes).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].title, "example.com");
    assert_eq!(rows[0].username, "deniz");
}

#[test]
fn skips_rows_without_password() {
    let csv = b"name,url,username,password,note\nEmpty,https://example.com,deniz,,nothing\n";
    let rows = import::parse_csv(csv).unwrap();
    assert!(rows.is_empty());
}
