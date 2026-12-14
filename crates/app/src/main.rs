#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use cifra_core::analyze;
use cifra_core::breach;
use cifra_core::generate;
use cifra_core::model::Item;
use cifra_core::store::{self, Unlocked};
use serde::Serialize;
use tauri::State;

struct AppState {
    path: Mutex<PathBuf>,
    unlocked: Mutex<Option<Unlocked>>,
}

impl AppState {
    fn new() -> Self {
        Self {
            path: Mutex::new(default_vault_path()),
            unlocked: Mutex::new(None),
        }
    }
}

fn default_vault_path() -> PathBuf {
    match std::env::var("CIFRA_VAULT") {
        Ok(value) if !value.trim().is_empty() => PathBuf::from(value),
        _ => PathBuf::from("cifra.vault"),
    }
}

fn busy() -> String {
    "the vault is busy, try again".to_string()
}

fn with_vault<T>(
    state: &State<AppState>,
    f: impl FnOnce(&Unlocked) -> Result<T, String>,
) -> Result<T, String> {
    let guard = state.unlocked.lock().map_err(|_| busy())?;
    let unlocked = guard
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
        .map(|guard| guard.is_some())
        .unwrap_or(false);
    VaultInfo {
        exists: path.exists(),
        path: path.display().to_string(),
        unlocked,
    }
}

#[derive(Serialize)]
struct ItemView {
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
struct AuditView {
    total: usize,
    weak: Vec<WeakView>,
    reused: Vec<ReusedView>,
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
fn unlock(state: State<AppState>, password: String, path: Option<String>) -> Result<VaultInfo, String> {
    if let Some(path) = path {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return Err("vault path is empty".to_string());
        }
        *state.path.lock().map_err(|_| busy())? = PathBuf::from(trimmed);
    }
    let path = state.path.lock().map_err(|_| busy())?.clone();
    let unlocked = store::open(&path, &password).map_err(|error| error.to_string())?;
    *state.unlocked.lock().map_err(|_| busy())? = Some(unlocked);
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
    if let Some(path) = path {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return Err("vault path is empty".to_string());
        }
        *state.path.lock().map_err(|_| busy())? = PathBuf::from(trimmed);
    }
    let path = state.path.lock().map_err(|_| busy())?.clone();
    store::init(&path, &password).map_err(|error| error.to_string())?;
    let unlocked = store::open(&path, &password).map_err(|error| error.to_string())?;
    *state.unlocked.lock().map_err(|_| busy())? = Some(unlocked);
    Ok(info_for(&state))
}

#[tauri::command]
fn lock(state: State<AppState>) {
    if let Ok(mut guard) = state.unlocked.lock() {
        *guard = None;
    }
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
        let item = unlocked.vault.find(&id).map_err(|error| error.to_string())?;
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
    let mut guard = state.unlocked.lock().map_err(|_| busy())?;
    let unlocked = guard
        .as_mut()
        .ok_or_else(|| "the vault is locked".to_string())?;

    let item = unlocked
        .vault
        .find_mut(&id)
        .map_err(|error| error.to_string())?;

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
            return Err("password cannot be empty".to_string());
        }
        item.set_password(secret);
    }

    let view = ItemView::from_item(item);
    unlocked.save(&path).map_err(|error| error.to_string())?;
    Ok(view)
}

#[tauri::command]
fn delete_item(state: State<AppState>, id: String) -> Result<(), String> {
    let path = state.path.lock().map_err(|_| busy())?.clone();
    let mut guard = state.unlocked.lock().map_err(|_| busy())?;
    let unlocked = guard
        .as_mut()
        .ok_or_else(|| "the vault is locked".to_string())?;

    unlocked.vault.remove(&id).map_err(|error| error.to_string())?;
    unlocked.save(&path).map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn copy_password(state: State<AppState>, id: String, clear_after: u64) -> Result<(), String> {
    let password = with_vault(&state, |unlocked| {
        let item = unlocked.vault.find(&id).map_err(|error| error.to_string())?;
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
fn audit_report(state: State<AppState>) -> Result<AuditView, String> {
    with_vault(&state, |unlocked| {
        let report = analyze::audit(&unlocked.vault);
        Ok(AuditView {
            total: report.total,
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
        })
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
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            vault_info,
            unlock,
            create_vault,
            lock,
            list_items,
            reveal,
            update_item,
            delete_item,
            copy_password,
            copy_text,
            generate_password,
            audit_report,
            check_breaches
        ])
        .run(tauri::generate_context!())
        .expect("error while running Cifra");
}
