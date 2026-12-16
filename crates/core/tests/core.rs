use cifra_core::analyze;
use cifra_core::import;
use cifra_core::model::{CardDetails, Item, ItemKind, Vault};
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

#[test]
fn generated_password_has_requested_length_and_classes() {
    let password = cifra_core::generate::password(24, true);
    assert_eq!(password.chars().count(), 24);
    assert!(password.chars().any(|c| c.is_ascii_lowercase()));
    assert!(password.chars().any(|c| c.is_ascii_uppercase()));
    assert!(password.chars().any(|c| c.is_ascii_digit()));
    assert!(password.chars().any(|c| !c.is_ascii_alphanumeric()));
}

#[test]
fn generated_password_can_skip_symbols_and_ambiguous_glyphs() {
    for _ in 0..50 {
        let password = cifra_core::generate::password(32, false);
        assert_eq!(password.chars().count(), 32);
        assert!(password.chars().all(|c| c.is_ascii_alphanumeric()));
        for ambiguous in ['l', 'I', 'O', '0', '1'] {
            assert!(!password.contains(ambiguous), "found {ambiguous}");
        }
    }
}

#[test]
fn generated_password_never_panics_on_short_lengths() {
    for length in 0..8 {
        let password = cifra_core::generate::password(length, true);
        assert_eq!(password.chars().count(), length);
    }
}

#[test]
fn update_persists_changes() {
    let (_dir, path) = temp_vault();
    store::init(&path, "correct horse battery").unwrap();

    let mut unlocked = store::open(&path, "correct horse battery").unwrap();
    let item = Item::new("GitHub", "deniz", "old-secret", "", "");
    let id = item.short_id().to_string();
    unlocked.vault.items.push(item);
    unlocked.save(&path).unwrap();
    drop(unlocked);

    let mut unlocked = store::open(&path, "correct horse battery").unwrap();
    let item = unlocked.vault.find_mut(&id).unwrap();
    item.title = "GitHub Work".to_string();
    item.set_password("new-secret");
    unlocked.save(&path).unwrap();
    drop(unlocked);

    let reopened = store::open(&path, "correct horse battery").unwrap();
    let item = reopened.vault.find(&id).unwrap();
    assert_eq!(item.title, "GitHub Work");
    assert_eq!(item.password, "new-secret");
}

#[test]
fn bounded_history_and_legacy_restore() {
    let mut item = Item::new("test", "", "0", "", "");
    let legacy = serde_json::to_value(&item).unwrap();
    assert!(legacy.get("history").is_none());
    item = serde_json::from_value(legacy).unwrap();
    for n in 1..=7 {
        item.set_password(n.to_string());
    }
    item.set_password("7");
    assert_eq!(item.history_dates().len(), 5);
    assert!(item.restore_password(5).is_err());
    item.restore_password(4).unwrap();
    assert!(item.password == "2");
    item.restore_password(0).unwrap();
    assert!(item.password == "7");
}

#[test]
fn history_persists_and_failed_edits_roll_back() {
    let (dir, path) = temp_vault();
    let key = cifra_core::generate::password(24, true);
    store::init(&path, &key).unwrap();
    let mut v = store::open(&path, &key).unwrap();
    let first = cifra_core::generate::password(24, true);
    let second = cifra_core::generate::password(24, true);
    let item = Item::new("test", "", &first, "", "");
    let id = item.id.clone();
    v.vault.items.push(item);
    v.edit_item(&path, &id, |i| {
        i.set_password(&second);
        Ok(())
    })
    .unwrap();
    let raw = std::fs::read_to_string(&path).unwrap();
    assert!(!raw.contains(&first) && !raw.contains(&second));
    let mut v = store::open(&path, &key).unwrap();
    assert!(v
        .edit_item(&dir.path().join("missing/test.vault"), &id, |i| i
            .restore_password(0))
        .is_err());
    assert!(v.vault.find(&id).unwrap().password == second);
    v.edit_item(&path, &id, |i| i.restore_password(0)).unwrap();
    assert!(
        store::open(&path, &key)
            .unwrap()
            .vault
            .find(&id)
            .unwrap()
            .password
            == first
    );
}

#[test]
fn pending_change_survives_reopen_and_resolves_atomically() {
    let (dir, path) = temp_vault();
    let key = cifra_core::generate::password(24, true);
    let first = cifra_core::generate::password(24, true);
    store::init(&path, &key).unwrap();
    let mut v = store::open(&path, &key).unwrap();
    let item = Item::new("site", "", &first, "", "");
    let id = item.id.clone();
    v.vault.items.push(item);
    v.edit_item(&path, &id, |item| item.prepare_change(24, true))
        .unwrap();
    let next = v.vault.items[0].pending_password().unwrap().to_owned();
    assert!(!std::fs::read_to_string(&path).unwrap().contains(&next));
    drop(v);
    let mut v = store::open(&path, &key).unwrap();
    assert!(v.vault.items[0].prepare_change(24, true).is_err());
    assert!(v
        .edit_item(&dir.path().join("missing/f.vault"), &id, |i| i
            .resolve_change(true))
        .is_err());
    assert!(
        v.vault.items[0].password == first
            && v.vault.items[0].pending_password() == Some(next.as_str())
    );
    v.edit_item(&path, &id, |i| i.resolve_change(true)).unwrap();
    let mut v = store::open(&path, &key).unwrap();
    let item = &mut v.vault.items[0];
    assert!(item.password == next && item.pending_password().is_none());
    assert!(item.resolve_change(true).is_err());
    item.restore_password(0).unwrap();
    assert!(item.password == first);
    item.prepare_change(16, false).unwrap();
    item.resolve_change(false).unwrap();
    assert!(item.password == first && item.pending_password().is_none());
}

#[test]
fn encrypted_backup_restores_previous_revision_and_rekeys() {
    let (_dir, path) = temp_vault();
    let bak = path.with_extension("vault.bak");
    let key = cifra_core::generate::password(24, true);
    let next = cifra_core::generate::password(24, true);
    store::init(&path, &key).unwrap();
    assert!(!bak.exists());
    let mut v = store::open(&path, &key).unwrap();
    v.vault.items.push(Item::new(
        "private title",
        "",
        cifra_core::generate::password(24, true),
        "",
        "",
    ));
    v.save(&path).unwrap();
    assert!(store::open(&bak, &key).unwrap().vault.items.is_empty());
    v.vault.items[0].title = "latest".into();
    v.save(&path).unwrap();
    assert!(!std::fs::read_to_string(&bak)
        .unwrap()
        .contains("private title"));
    assert_eq!(
        store::open(&bak, &key).unwrap().vault.items[0].title,
        "private title"
    );
    store::change_password(&path, &key, &next).unwrap();
    assert!(store::open(&bak, &key).is_err());
    assert_eq!(
        store::open(&bak, &next).unwrap().vault.items[0].title,
        "latest"
    );
}

#[test]
fn backup_collision_and_stale_writes_fail_closed() {
    let (_dir, path) = temp_vault();
    let key = cifra_core::generate::password(24, true);
    store::init(&path, &key).unwrap();
    let mut first = store::open(&path, &key).unwrap();
    let mut second = store::open(&path, &key).unwrap();
    first.save(&path).unwrap();
    assert!(second.save(&path).is_err());
    let bak = path.with_extension("vault.bak");
    let existing = std::fs::read(&path).unwrap();
    std::fs::write(&bak, b"unrelated").unwrap();
    assert!(first.save(&path).is_err());
    assert!(std::fs::read(&path).unwrap() == existing);
    assert_eq!(std::fs::read(&bak).unwrap(), b"unrelated");
}

#[test]
fn short_id_handles_short_and_utf8_ids() {
    let mut item = Item::new("Test", "", "secret", "", "");
    item.id = "abc".to_string();
    assert_eq!(item.short_id(), "abc");

    item.id = "äöüßäöüßxyz".to_string();
    assert_eq!(item.short_id(), "äöüßäöüß");
}

#[test]
fn parses_semicolon_csv_with_quoted_comma_in_header() {
    let csv = b"\"name, display\";url;username;password;note\nGitHub;https://github.com;deniz;hunter2;work\n";
    let rows = import::parse_csv(csv).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].url, "https://github.com");
    assert_eq!(rows[0].username, "deniz");
    assert_eq!(rows[0].password, "hunter2");
    assert_eq!(rows[0].note, "work");
}

#[test]
fn export_csv_roundtrip_with_special_characters() {
    let items = vec![
        Item::new(
            "Work, \"Main\"",
            "user@example.com",
            "p@ss,word\"123",
            "https://example.com?a=1&b=2",
            "line1\nline2",
        ),
        Item::new("Simple", "alice", "s3cret", "https://alice.dev", ""),
    ];

    let exported = import::export_csv(&items).unwrap();
    let parsed = import::parse_csv(exported.as_bytes()).unwrap();
    assert_eq!(parsed.len(), 2);
    assert_eq!(parsed[0].title, "Work, \"Main\"");
    assert_eq!(parsed[0].username, "user@example.com");
    assert_eq!(parsed[0].password, "p@ss,word\"123");
    assert_eq!(parsed[0].url, "https://example.com?a=1&b=2");
    assert_eq!(parsed[0].note, "line1\nline2");
    assert_eq!(parsed[1].title, "Simple");
}

#[test]
fn kdf_params_validate_rejects_invalid_values() {
    let valid = cifra_core::crypto::KdfParams::new();
    valid.validate().unwrap();

    let mut bad_algo = valid.clone();
    bad_algo.algo = "pbkdf2".into();
    assert!(bad_algo.validate().is_err());

    let mut zero_m = valid.clone();
    zero_m.m_cost = 0;
    assert!(zero_m.validate().is_err());

    let mut huge_m = valid.clone();
    huge_m.m_cost = 2 * 1024 * 1024;
    assert!(huge_m.validate().is_err());

    let mut zero_t = valid.clone();
    zero_t.t_cost = 0;
    assert!(zero_t.validate().is_err());

    let mut huge_t = valid.clone();
    huge_t.t_cost = 11;
    assert!(huge_t.validate().is_err());

    let mut zero_p = valid.clone();
    zero_p.p_cost = 0;
    assert!(zero_p.validate().is_err());

    let mut huge_p = valid;
    huge_p.p_cost = 9;
    assert!(huge_p.validate().is_err());
}

#[test]
fn backup_info_and_restore_backup_verify_and_restore() {
    let (_dir, path) = temp_vault();
    let key = cifra_core::generate::password(24, true);
    store::init(&path, &key).unwrap();

    // Missing backup fails.
    assert!(store::backup_info(&path).is_err());
    assert!(store::restore_backup(&path, &key).is_err());

    // Save once to create `.bak` (containing the empty initial vault), then save a second edit.
    let mut v = store::open(&path, &key).unwrap();
    v.vault
        .items
        .push(Item::new("First", "u1", "p1", "", ""));
    v.save(&path).unwrap();
    v.vault
        .items
        .push(Item::new("Second", "u2", "p2", "", ""));
    v.save(&path).unwrap();
    drop(v);

    let info = store::backup_info(&path).unwrap();
    assert_eq!(info.version, 1);
    assert!(info.size_bytes > 0);
    assert!(info.path.ends_with("test.vault.bak"));

    // Wrong password cannot restore and leaves current vault intact.
    assert!(store::restore_backup(&path, "wrong-password-123").is_err());
    assert_eq!(store::open(&path, &key).unwrap().vault.items.len(), 2);

    // Correct password restores the backup (1 item) atomically over `path`.
    store::restore_backup(&path, &key).unwrap();
    let restored = store::open(&path, &key).unwrap();
    assert_eq!(restored.vault.items.len(), 1);
    assert_eq!(restored.vault.items[0].title, "First");

    // Restored vault is a normal vault (not marked as `cifra_backup`), and unrelated `.bak` is rejected.
    let bak = path.with_extension("vault.bak");
    std::fs::write(&bak, std::fs::read(&path).unwrap()).unwrap();
    assert!(store::backup_info(&path).is_err());
    assert!(store::restore_backup(&path, &key).is_err());
}

#[test]
fn favorite_roundtrip_and_legacy_deserialization() {
    let (_dir, path) = temp_vault();
    store::init(&path, "correct horse battery").unwrap();

    let mut unlocked = store::open(&path, "correct horse battery").unwrap();
    let mut fav = Item::new("GitHub", "deniz", "s3cret-password", "https://github.com", "");
    fav.favorite = true;
    let regular = Item::new("Example", "alice", "other-password", "https://example.com", "");
    assert!(!regular.favorite);
    unlocked.vault.items.push(fav);
    unlocked.vault.items.push(regular);
    unlocked.save(&path).unwrap();
    drop(unlocked);

    let reopened = store::open(&path, "correct horse battery").unwrap();
    assert_eq!(reopened.vault.items.len(), 2);
    assert!(reopened.vault.items[0].favorite);
    assert!(!reopened.vault.items[1].favorite);

    // Legacy JSON without a `favorite` field must deserialize with `favorite == false`.
    let legacy_json = r#"{
        "id": "12345678-1234-1234-1234-1234567890ab",
        "title": "Legacy Site",
        "username": "legacy_user",
        "password": "legacy_password",
        "url": "https://legacy.example",
        "note": "",
        "created_at": 1700000000
    }"#;
    let legacy_item: Item = serde_json::from_str(legacy_json).unwrap();
    assert_eq!(legacy_item.title, "Legacy Site");
    assert!(!legacy_item.favorite);
    assert!(legacy_item.totp_secret.is_none());
}

#[test]
fn totp_secret_roundtrip_and_legacy_vault() {
    let (_dir, path) = temp_vault();
    store::init(&path, "correct horse battery").unwrap();

    let mut unlocked = store::open(&path, "correct horse battery").unwrap();
    let mut with_totp = Item::new("GitHub", "deniz", "s3cret-password", "https://github.com", "");
    with_totp.totp_secret = Some("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ".to_string());
    let without_totp = Item::new("Example", "alice", "other-password", "https://example.com", "");
    assert!(without_totp.totp_secret.is_none());
    unlocked.vault.items.push(with_totp);
    unlocked.vault.items.push(without_totp);
    unlocked.save(&path).unwrap();
    drop(unlocked);

    let reopened = store::open(&path, "correct horse battery").unwrap();
    assert_eq!(
        reopened.vault.items[0].totp_secret.as_deref(),
        Some("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ")
    );
    assert!(reopened.vault.items[1].totp_secret.is_none());

    let (code, remaining) = cifra_core::totp::generate_totp(
        reopened.vault.items[0].totp_secret.as_deref().unwrap(),
        59,
    )
    .unwrap();
    assert_eq!(code, "287082");
    assert_eq!(remaining, 1);
}

#[test]
fn note_and_card_roundtrip_and_legacy_deserialization() {
    let (_dir, path) = temp_vault();
    store::init(&path, "correct horse battery").unwrap();

    let mut unlocked = store::open(&path, "correct horse battery").unwrap();
    let note = Item::new_note("Recovery Codes", "1234-5678\nabcd-efgh");
    let card = Item::new_card(
        "Corporate Visa",
        CardDetails {
            cardholder: "Deniz".into(),
            number: "4111111111111111".into(),
            exp_month: "09".into(),
            exp_year: "28".into(),
            cvv: "123".into(),
        },
        "Travel card",
    );
    unlocked.vault.items.push(note);
    unlocked.vault.items.push(card);
    unlocked.save(&path).unwrap();
    drop(unlocked);

    let reopened = store::open(&path, "correct horse battery").unwrap();
    assert_eq!(reopened.vault.items.len(), 2);

    assert_eq!(reopened.vault.items[0].kind, ItemKind::Note);
    assert_eq!(reopened.vault.items[0].title, "Recovery Codes");
    assert_eq!(reopened.vault.items[0].note, "1234-5678\nabcd-efgh");
    assert!(reopened.vault.items[0].card.is_none());

    assert_eq!(reopened.vault.items[1].kind, ItemKind::Card);
    let reopened_card = reopened.vault.items[1].card.as_ref().unwrap();
    assert_eq!(reopened_card.cardholder, "Deniz");
    assert_eq!(reopened_card.number, "4111111111111111");
    assert_eq!(reopened_card.exp_month, "09");
    assert_eq!(reopened_card.exp_year, "28");
    assert_eq!(reopened_card.cvv, "123");

    // Legacy JSON without `kind` or `card` must deserialize as `ItemKind::Login` with `card: None`.
    let legacy_json = r#"{
        "id": "12345678-1234-1234-1234-1234567890ab",
        "title": "Legacy Site",
        "username": "legacy_user",
        "password": "legacy_password",
        "url": "https://legacy.example",
        "note": "",
        "created_at": 1700000000
    }"#;
    let legacy_item: Item = serde_json::from_str(legacy_json).unwrap();
    assert_eq!(legacy_item.kind, ItemKind::Login);
    assert!(legacy_item.card.is_none());
}

#[test]
fn audit_skips_notes_and_cards() {
    let mut vault = Vault::default();
    vault
        .items
        .push(Item::new("Strong Login", "alice", "X9!kL2#mP7@qR4$z", "", ""));
    vault.items.push(Item::new_note("Empty Password Note", ""));
    let mut note_with_pw_field = Item::new_note("Note", "secret");
    note_with_pw_field.password = "123456".into();
    vault.items.push(note_with_pw_field);

    let mut card = Item::new_card(
        "Card",
        CardDetails {
            cardholder: "Alice".into(),
            number: "4111".into(),
            exp_month: "01".into(),
            exp_year: "30".into(),
            cvv: "999".into(),
        },
        "",
    );
    card.password = "123456".into();
    vault.items.push(card);

    let report = analyze::audit(&vault);
    assert_eq!(report.total, 4);
    assert!(report.weak.is_empty());
    assert!(report.reused.is_empty());
}
