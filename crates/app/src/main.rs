#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod idle;
mod navigation;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use cifra_core::analyze;
use cifra_core::breach;
use cifra_core::config;
use cifra_core::generate;
use cifra_core::import;
use cifra_core::model::Item;
use cifra_core::store::{self, Unlocked};
use serde::Serialize;
use tauri::State;

struct AppState {
    path: Mutex<PathBuf>,
    unlocked: idle::IdleVault<Unlocked>,
}

impl AppState {
    fn new() -> Self {
        Self {
            path: Mutex::new(default_vault_path()),
            unlocked: idle::IdleVault::new(),
        }
    }
}

fn default_vault_path() -> PathBuf {
    config::resolve_vault_path(None)
}

fn chosen_path(state: &State<AppState>, path: Option<String>) -> Result<PathBuf, String> {
    match path {
        Some(value) => {
            let trimmed = value.trim();
            if trimmed.is_empty() {
                return Err("vault path is empty".to_string());
            }
            Ok(PathBuf::from(trimmed))
        }
        None => state.path.lock().map(|p| p.clone()).map_err(|_| busy()),
    }
}

fn busy() -> String {
    "the vault is busy, try again".to_string()
}

fn with_vault<T>(
    state: &State<AppState>,
    f: impl FnOnce(&Unlocked) -> Result<T, String>,
) -> Result<T, String> {
    let guard = state.unlocked.lock()?;
    let unlocked = guard
        .value
        .as_ref()
        .ok_or_else(|| "the vault is locked".to_string())?;
    f(unlocked)
}

#[derive(Serialize)]
struct VaultInfo {
    path: String,
    exists: bool,
    unlocked: bool,
}

fn info_for(state: &AppState) -> VaultInfo {
    let path = state.path.lock().map(|p| p.clone()).unwrap_or_default();
    let unlocked = state
        .unlocked
        .lock()
        .map(|guard| guard.value.is_some())
        .unwrap_or(false);
    VaultInfo {
        exists: path.exists(),
        path: path.display().to_string(),
        unlocked,
    }
}

#[derive(Serialize)]
struct ItemView {
    change_page: Option<navigation::Destination>,
    pending: bool,
    favorite: bool,
    history_dates: Vec<u64>,
    id: String,
    short_id: String,
    title: String,
    username: String,
    url: String,
    note: String,
}

impl ItemView {
    fn from_item(item: &Item) -> Self {
        Self {
            id: item.id.clone(),
            change_page: navigation::resolve(&item.url),
            pending: item.pending_password().is_some(),
            favorite: item.favorite,
            history_dates: item.history_dates(),
            short_id: item.short_id().to_string(),
            title: item.title.clone(),
            username: item.username.clone(),
            url: item.url.clone(),
            note: item.note.clone(),
        }
    }
}

#[derive(Serialize)]
struct WeakView {
    id: String,
    title: String,
    reason: String,
}

#[derive(Serialize)]
struct ReusedItemView {
    id: String,
    title: String,
}

#[derive(Serialize)]
struct ReusedView {
    items: Vec<ReusedItemView>,
}

#[derive(Serialize)]
struct RecentChangeView {
    id: String,
    title: String,
    changed_at: u64,
}

#[derive(Serialize)]
struct AuditView {
    total: usize,
    total_items: usize,
    distinct_passwords: usize,
    weak: Vec<WeakView>,
    reused: Vec<ReusedView>,
    recent_changes: Vec<RecentChangeView>,
}

#[derive(Serialize)]
struct BackupInfoView {
    exists: bool,
    path: String,
    version: Option<u32>,
    size_bytes: Option<u64>,
    modified_unix: Option<u64>,
}

#[derive(Serialize)]
struct BreachView {
    id: String,
    title: String,
    count: u64,
}

#[tauri::command]
fn vault_info(state: State<AppState>) -> VaultInfo {
    info_for(&state)
}

#[tauri::command]
fn unlock(
    state: State<AppState>,
    password: String,
    path: Option<String>,
) -> Result<VaultInfo, String> {
    let path = chosen_path(&state, path)?;
    let unlocked = store::open(&path, &password).map_err(|error| error.to_string())?;
    state.unlocked.lock()?.begin(unlocked);
    *state.path.lock().map_err(|_| busy())? = path.clone();
    let _ = config::save_vault_path(&path);
    Ok(info_for(&state))
}

#[tauri::command]
fn create_vault(
    state: State<AppState>,
    password: String,
    path: Option<String>,
) -> Result<VaultInfo, String> {
    if password.chars().count() < 12 {
        return Err("master password must be at least 12 characters".to_string());
    }
    let path = chosen_path(&state, path)?;
    store::init(&path, &password).map_err(|error| error.to_string())?;
    let unlocked = store::open(&path, &password).map_err(|error| error.to_string())?;
    state.unlocked.lock()?.begin(unlocked);
    *state.path.lock().map_err(|_| busy())? = path.clone();
    let _ = config::save_vault_path(&path);
    Ok(info_for(&state))
}

#[tauri::command]
fn desktop_activity(state: State<AppState>, minutes: u64) -> Result<bool, String> {
    Ok(state.unlocked.lock()?.activity(minutes))
}

#[tauri::command]
fn lock(state: State<AppState>) {
    if let Ok(mut guard) = state.unlocked.lock() {
        guard.value = None;
    }
}

#[tauri::command]
fn change_password(
    state: State<AppState>,
    current_password: String,
    new_password: String,
) -> Result<(), String> {
    if new_password.chars().count() < 12 {
        return Err("master password must be at least 12 characters".to_string());
    }
    let path = state.path.lock().map_err(|_| busy())?.clone();
    let mut guard = state.unlocked.lock()?;
    if guard.value.is_none() {
        return Err("the vault is locked".to_string());
    }
    store::change_password(&path, &current_password, &new_password)
        .map_err(|error| error.to_string())?;
    match store::open(&path, &new_password) {
        Ok(reopened) => {
            guard.begin(reopened);
            Ok(())
        }
        Err(error) => {
            guard.clear();
            Err(error.to_string())
        }
    }
}

#[tauri::command]
fn add_item(
    state: State<AppState>,
    title: String,
    username: String,
    password: String,
    url: String,
    note: String,
) -> Result<ItemView, String> {
    let trimmed_title = title.trim().to_string();
    if trimmed_title.is_empty() {
        return Err("title cannot be empty".to_string());
    }
    if password.is_empty() {
        return Err("password cannot be empty".to_string());
    }
    let path = state.path.lock().map_err(|_| busy())?.clone();
    let mut guard = state.unlocked.lock()?;
    let unlocked = guard
        .value
        .as_mut()
        .ok_or_else(|| "the vault is locked".to_string())?;
    let item = Item::new(
        trimmed_title,
        username.trim().to_string(),
        password,
        url.trim().to_string(),
        note,
    );
    let view = ItemView::from_item(&item);
    unlocked.vault.items.push(item);
    if let Err(error) = unlocked.save(&path) {
        unlocked.vault.items.pop();
        return Err(error.to_string());
    }
    Ok(view)
}

#[tauri::command]
fn list_items(state: State<AppState>) -> Result<Vec<ItemView>, String> {
    with_vault(&state, |unlocked| {
        Ok(unlocked
            .vault
            .items
            .iter()
            .map(ItemView::from_item)
            .collect())
    })
}

#[tauri::command]
fn reveal(state: State<AppState>, id: String) -> Result<String, String> {
    with_vault(&state, |unlocked| {
        let item = unlocked
            .vault
            .find(&id)
            .map_err(|error| error.to_string())?;
        Ok(item.password.clone())
    })
}

#[tauri::command]
fn update_item(
    state: State<AppState>,
    id: String,
    title: Option<String>,
    username: Option<String>,
    url: Option<String>,
    note: Option<String>,
    password: Option<String>,
) -> Result<ItemView, String> {
    let path = state.path.lock().map_err(|_| busy())?.clone();
    let mut guard = state.unlocked.lock()?;
    let unlocked = guard
        .value
        .as_mut()
        .ok_or_else(|| "the vault is locked".to_string())?;

    unlocked
        .edit_item(&path, &id, |item| {
            if item.pending_password().is_some() {
                return Err(cifra_core::Error::Invalid(
                    "Resolve the pending change first".into(),
                ));
            }
            if let Some(value) = title {
                item.title = value;
            }
            if let Some(value) = username {
                item.username = value;
            }
            if let Some(value) = url {
                item.url = value;
            }
            if let Some(value) = note {
                item.note = value;
            }
            if let Some(secret) = password {
                if secret.is_empty() {
                    return Err(cifra_core::Error::Invalid(
                        "password cannot be empty".into(),
                    ));
                }
                item.set_password(secret);
            }

            Ok(())
        })
        .map_err(|e| e.to_string())?;
    unlocked
        .vault
        .find(&id)
        .map(ItemView::from_item)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn password_change(
    state: State<AppState>,
    id: String,
    action: String,
    length: Option<usize>,
    symbols: Option<bool>,
) -> Result<ItemView, String> {
    let path = state.path.lock().map_err(|_| busy())?.clone();
    let mut guard = state.unlocked.lock()?;
    let unlocked = guard
        .value
        .as_mut()
        .ok_or_else(|| "the vault is locked".to_string())?;
    if action == "copy" {
        let item = unlocked.vault.find(&id).map_err(|e| e.to_string())?;
        let next = item.pending_password().ok_or("No pending change")?;
        copy_to_clipboard(next.to_owned(), 20)?;
    } else {
        unlocked
            .edit_item(&path, &id, |item| match action.as_str() {
                "prepare" => item.prepare_change(length.unwrap_or(24), symbols.unwrap_or(true)),
                "confirm" => item.resolve_change(true),
                "discard" => item.resolve_change(false),
                _ => Err(cifra_core::Error::Invalid("Unknown change action".into())),
            })
            .map_err(|e| e.to_string())?;
    }
    unlocked
        .vault
        .find(&id)
        .map(ItemView::from_item)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn restore_password(state: State<AppState>, id: String, index: usize) -> Result<ItemView, String> {
    let path = state.path.lock().map_err(|_| busy())?.clone();
    let mut guard = state.unlocked.lock()?;
    let unlocked = guard
        .value
        .as_mut()
        .ok_or_else(|| "the vault is locked".to_string())?;
    unlocked
        .edit_item(&path, &id, |item| item.restore_password(index))
        .map_err(|e| e.to_string())?;
    unlocked
        .vault
        .find(&id)
        .map(ItemView::from_item)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn toggle_favorite(state: State<AppState>, id: String) -> Result<ItemView, String> {
    let path = state.path.lock().map_err(|_| busy())?.clone();
    let mut guard = state.unlocked.lock()?;
    let unlocked = guard
        .value
        .as_mut()
        .ok_or_else(|| "the vault is locked".to_string())?;
    unlocked
        .edit_item(&path, &id, |item| {
            item.favorite = !item.favorite;
            Ok(())
        })
        .map_err(|e| e.to_string())?;
    unlocked
        .vault
        .find(&id)
        .map(ItemView::from_item)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_item(state: State<AppState>, id: String) -> Result<(), String> {
    let path = state.path.lock().map_err(|_| busy())?.clone();
    let mut guard = state.unlocked.lock()?;
    let unlocked = guard
        .value
        .as_mut()
        .ok_or_else(|| "the vault is locked".to_string())?;

    let index = unlocked
        .vault
        .items
        .iter()
        .position(|i| i.id == id)
        .ok_or("Entry not found")?;
    let removed = unlocked.vault.items.remove(index);
    if let Err(error) = unlocked.save(&path) {
        unlocked.vault.items.insert(index, removed);
        return Err(error.to_string());
    }
    Ok(())
}

#[tauri::command]
fn copy_password(state: State<AppState>, id: String, clear_after: u64) -> Result<(), String> {
    let password = with_vault(&state, |unlocked| {
        let item = unlocked
            .vault
            .find(&id)
            .map_err(|error| error.to_string())?;
        Ok(item.password.clone())
    })?;
    copy_to_clipboard(password, clear_after)
}

#[tauri::command]
fn copy_text(text: String, clear_after: u64) -> Result<(), String> {
    copy_to_clipboard(text, clear_after)
}

fn copy_to_clipboard(text: String, clear_after: u64) -> Result<(), String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|error| error.to_string())?;
    clipboard
        .set_text(text.clone())
        .map_err(|error| error.to_string())?;
    drop(clipboard);

    if clear_after > 0 {
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(clear_after));
            if let Ok(mut clipboard) = arboard::Clipboard::new() {
                if clipboard.get_text().ok().as_deref() == Some(text.as_str()) {
                    let _ = clipboard.set_text(String::new());
                }
            }
        });
    }
    Ok(())
}

#[tauri::command]
fn generate_password(length: usize, symbols: bool) -> String {
    generate::password(length.clamp(8, 128), symbols)
}

#[tauri::command]
fn backup_info(state: State<AppState>, path: Option<String>) -> Result<BackupInfoView, String> {
    let path = chosen_path(&state, path)?;
    match store::backup_info(&path) {
        Ok(info) => {
            let modified_unix = std::fs::metadata(&info.path)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs());
            Ok(BackupInfoView {
                exists: true,
                path: info.path.display().to_string(),
                version: Some(info.version),
                size_bytes: Some(info.size_bytes),
                modified_unix,
            })
        }
        Err(cifra_core::Error::VaultNotFound(missing)) => Ok(BackupInfoView {
            exists: false,
            path: missing.display().to_string(),
            version: None,
            size_bytes: None,
            modified_unix: None,
        }),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn restore_backup(
    state: State<AppState>,
    password: String,
    path: Option<String>,
) -> Result<VaultInfo, String> {
    let path = chosen_path(&state, path)?;
    store::restore_backup(&path, &password).map_err(|error| error.to_string())?;
    let mut guard = state.unlocked.lock()?;
    if guard.value.is_some() {
        match store::open(&path, &password) {
            Ok(reopened) => guard.begin(reopened),
            Err(error) => {
                guard.clear();
                return Err(error.to_string());
            }
        }
    }
    drop(guard);
    *state.path.lock().map_err(|_| busy())? = path;
    Ok(info_for(&state))
}

#[tauri::command]
fn audit_report(state: State<AppState>) -> Result<AuditView, String> {
    with_vault(&state, |unlocked| {
        let report = analyze::audit(&unlocked.vault);
        let distinct_passwords = unlocked
            .vault
            .items
            .iter()
            .map(|item| item.password.as_str())
            .collect::<HashSet<&str>>()
            .len();
        let mut recent_changes: Vec<RecentChangeView> = unlocked
            .vault
            .items
            .iter()
            .filter_map(|item| {
                let changed_at = item.history_dates().into_iter().max()?;
                Some(RecentChangeView {
                    id: item.short_id().to_string(),
                    title: item.title.clone(),
                    changed_at,
                })
            })
            .collect();
        recent_changes.sort_by(|a, b| b.changed_at.cmp(&a.changed_at));
        Ok(AuditView {
            total: report.total,
            total_items: unlocked.vault.items.len(),
            distinct_passwords,
            weak: report
                .weak
                .into_iter()
                .map(|finding| WeakView {
                    id: finding.id,
                    title: finding.title,
                    reason: finding.reason.to_string(),
                })
                .collect(),
            reused: report
                .reused
                .into_iter()
                .map(|group| ReusedView {
                    items: group
                        .items
                        .into_iter()
                        .map(|(id, title)| ReusedItemView { id, title })
                        .collect(),
                })
                .collect(),
            recent_changes,
        })
    })
}

#[derive(Serialize)]
struct ImportView {
    added: usize,
    skipped: usize,
    total: usize,
}

#[tauri::command]
fn import_csv(state: State<AppState>, csv_path: String) -> Result<ImportView, String> {
    let path = state.path.lock().map_err(|_| busy())?.clone();
    let mut guard = state.unlocked.lock()?;
    let unlocked = guard
        .value
        .as_mut()
        .ok_or_else(|| "the vault is locked".to_string())?;
    let bytes = std::fs::read(&csv_path).map_err(|error| error.to_string())?;
    let rows = import::parse_csv(&bytes).map_err(|error| error.to_string())?;
    if rows.is_empty() {
        return Err("the CSV contained no entries".to_string());
    }
    let mut seen: HashSet<(String, String)> = unlocked
        .vault
        .items
        .iter()
        .map(|item| (item.username.to_lowercase(), item.url.to_lowercase()))
        .collect();
    let original_len = unlocked.vault.items.len();
    let mut added = 0;
    let mut skipped = 0;
    for row in rows {
        let key = (row.username.to_lowercase(), row.url.to_lowercase());
        if !seen.insert(key) {
            skipped += 1;
            continue;
        }
        unlocked.vault.items.push(Item::new(
            row.title,
            row.username,
            row.password,
            row.url,
            row.note,
        ));
        added += 1;
    }
    if added > 0 {
        if let Err(error) = unlocked.save(&path) {
            unlocked.vault.items.truncate(original_len);
            return Err(error.to_string());
        }
    }
    Ok(ImportView {
        added,
        skipped,
        total: unlocked.vault.items.len(),
    })
}

#[tauri::command]
fn export_csv(state: State<AppState>, csv_path: String) -> Result<usize, String> {
    let trimmed = csv_path.trim();
    if trimmed.is_empty() {
        return Err("export path is empty".to_string());
    }
    with_vault(&state, |unlocked| {
        let csv = import::export_csv(&unlocked.vault.items).map_err(|error| error.to_string())?;
        std::fs::write(trimmed, csv).map_err(|error| error.to_string())?;
        Ok(unlocked.vault.items.len())
    })
}

#[tauri::command]
async fn check_breaches(state: State<'_, AppState>) -> Result<Vec<BreachView>, String> {
    let vault = with_vault(&state, |unlocked| Ok(unlocked.vault.clone()))?;
    let breaches = tauri::async_runtime::spawn_blocking(move || breach::check(&vault))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())?;
    Ok(breaches
        .into_iter()
        .map(|entry| BreachView {
            id: entry.id,
            title: entry.title,
            count: entry.count,
        })
        .collect())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            vault_info,
            desktop_activity,
            unlock,
            create_vault,
            lock,
            change_password,
            list_items,
            reveal,
            add_item,
            update_item,
            navigation::open_change_page,
            password_change,
            restore_password,
            toggle_favorite,
            delete_item,
            copy_password,
            copy_text,
            generate_password,
            audit_report,
            backup_info,
            restore_backup,
            import_csv,
            export_csv,
            check_breaches
        ])
        .run(tauri::generate_context!())
        .expect("error while running Cifra");
}
