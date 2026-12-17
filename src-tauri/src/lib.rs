mod vault;

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};
use vault::{MetaIn, MetaPatch, Res, ScanResult, TrashInfo};

#[derive(Default)]
struct AppState {
    root: Mutex<Option<PathBuf>>,
}

fn root_of(state: &State<AppState>) -> Res<PathBuf> {
    state.root.lock().unwrap().clone().ok_or_else(|| "No storage folder selected.".to_string())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

fn config_path(app: &AppHandle) -> Res<PathBuf> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| vault::io_msg(&e, "Could not create app config folder"))?;
    Ok(dir.join("config.json"))
}

fn activate_root(app: &AppHandle, state: &State<AppState>, root: &Path) -> Res<()> {
    app.asset_protocol_scope().allow_directory(root, true).map_err(|e| e.to_string())?;
    *state.root.lock().unwrap() = Some(root.to_path_buf());
    Ok(())
}

/// Returns the remembered storage root if it still exists.
#[tauri::command]
async fn get_root(app: AppHandle, state: State<'_, AppState>) -> Res<Option<String>> {
    let cfg = config_path(&app)?;
    let Ok(s) = std::fs::read_to_string(&cfg) else { return Ok(None) };
    let v: serde_json::Value = serde_json::from_str(&s).unwrap_or_default();
    let Some(r) = v.get("root").and_then(|x| x.as_str()) else { return Ok(None) };
    let p = PathBuf::from(r);
    if !p.is_dir() {
        return Ok(Some(format!("!missing:{r}")));
    }
    activate_root(&app, &state, &p)?;
    Ok(Some(r.to_string()))
}

/// Selects (and initialises) a storage root. Never moves or deletes existing data.
#[tauri::command]
async fn set_root(app: AppHandle, state: State<'_, AppState>, path: String) -> Res<String> {
    let p = PathBuf::from(&path);
    let p2 = p.clone();
    blocking(move || vault::init(&p2)).await?;
    activate_root(&app, &state, &p)?;
    let cfg = config_path(&app)?;
    vault::atomic_write(&cfg, serde_json::json!({ "root": path }).to_string().as_bytes())?;
    Ok(path)
}

#[tauri::command]
async fn scan(state: State<'_, AppState>) -> Res<ScanResult> {
    let r = root_of(&state)?;
    blocking(move || vault::scan(&r)).await
}

#[tauri::command]
async fn rebuild_index(state: State<'_, AppState>) -> Res<ScanResult> {
    let r = root_of(&state)?;
    blocking(move || vault::rebuild_index(&r)).await
}

#[tauri::command]
async fn create_folder(state: State<'_, AppState>, parent: String, name: String) -> Res<String> {
    let r = root_of(&state)?;
    blocking(move || vault::create_folder(&r, &parent, &name)).await
}

#[tauri::command]
async fn rename_path(state: State<'_, AppState>, rel: String, new_name: String) -> Res<String> {
    let r = root_of(&state)?;
    blocking(move || vault::rename_path(&r, &rel, &new_name)).await
}

#[tauri::command]
async fn move_path(state: State<'_, AppState>, rel: String, dest: String) -> Res<String> {
    let r = root_of(&state)?;
    blocking(move || vault::move_path(&r, &rel, &dest)).await
}

#[tauri::command]
async fn copy_path(state: State<'_, AppState>, rel: String, dest: String) -> Res<String> {
    let r = root_of(&state)?;
    blocking(move || vault::copy_path(&r, &rel, &dest)).await
}

#[tauri::command]
async fn trash_path(state: State<'_, AppState>, rel: String) -> Res<String> {
    let r = root_of(&state)?;
    blocking(move || vault::trash(&r, &rel)).await
}

#[tauri::command]
async fn list_trash(state: State<'_, AppState>) -> Res<Vec<TrashInfo>> {
    let r = root_of(&state)?;
    blocking(move || Ok(vault::list_trash(&r))).await
}

#[tauri::command]
async fn restore_trash(state: State<'_, AppState>, id: String) -> Res<String> {
    let r = root_of(&state)?;
    blocking(move || vault::restore_trash(&r, &id)).await
}

#[tauri::command]
async fn purge_trash(state: State<'_, AppState>, id: String) -> Res<()> {
    let r = root_of(&state)?;
    blocking(move || vault::purge_trash(&r, &id)).await
}

#[tauri::command]
async fn save_text(state: State<'_, AppState>, folder: String, filename: String, content: String, meta: MetaIn) -> Res<String> {
    let r = root_of(&state)?;
    blocking(move || vault::save_text(&r, &folder, &filename, &content, &meta)).await
}

/// Raw binary body (pasted images etc). Parameters travel in headers (URI-encoded).
#[tauri::command]
async fn save_bytes(state: State<'_, AppState>, request: Request<'_>) -> Res<String> {
    let r = root_of(&state)?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err("Expected binary data.".into()) };
    let bytes = bytes.clone();
    let h = |k: &str| -> String {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .map(|s| decode_uri(s))
            .unwrap_or_default()
    };
    let folder = h("x-folder");
    let filename = h("x-filename");
    let meta: MetaIn = serde_json::from_str(&h("x-meta")).unwrap_or_default();
    blocking(move || vault::save_bytes(&r, &folder, &filename, &bytes, &meta)).await
}

fn decode_uri(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

#[tauri::command]
async fn import_file(state: State<'_, AppState>, src: String, folder: String, meta: MetaIn) -> Res<String> {
    let r = root_of(&state)?;
    blocking(move || vault::import_file(&r, Path::new(&src), &folder, &meta)).await
}

#[tauri::command]
async fn read_text(state: State<'_, AppState>, rel: String) -> Res<String> {
    let r = root_of(&state)?;
    blocking(move || vault::read_text(&r, &rel)).await
}

#[tauri::command]
async fn write_text(state: State<'_, AppState>, rel: String, content: String) -> Res<()> {
    let r = root_of(&state)?;
    blocking(move || vault::write_text(&r, &rel, &content)).await
}

#[tauri::command]
async fn set_meta(state: State<'_, AppState>, rel: String, patch: MetaPatch) -> Res<()> {
    let r = root_of(&state)?;
    blocking(move || vault::set_meta(&r, &rel, &patch)).await
}

#[tauri::command]
async fn touch_opened(state: State<'_, AppState>, rel: String) -> Res<()> {
    let r = root_of(&state)?;
    blocking(move || vault::touch_opened(&r, &rel)).await
}

#[tauri::command]
async fn get_settings(state: State<'_, AppState>) -> Res<serde_json::Value> {
    let r = root_of(&state)?;
    blocking(move || Ok(vault::public_settings(&r))).await
}

#[tauri::command]
async fn save_settings(state: State<'_, AppState>, patch: serde_json::Value) -> Res<serde_json::Value> {
    let r = root_of(&state)?;
    blocking(move || vault::merge_settings(&r, &patch)).await
}

#[tauri::command]
async fn set_password(state: State<'_, AppState>, new: String, old: String) -> Res<()> {
    let r = root_of(&state)?;
    blocking(move || vault::set_password(&r, &new, &old)).await
}

#[tauri::command]
async fn verify_password(state: State<'_, AppState>, password: String) -> Res<bool> {
    let r = root_of(&state)?;
    blocking(move || Ok(vault::verify_password(&r, &password))).await
}

#[tauri::command]
async fn export_metadata(state: State<'_, AppState>, dest: String) -> Res<()> {
    let r = root_of(&state)?;
    blocking(move || vault::export_metadata(&r, Path::new(&dest))).await
}

fn spawn_open(rel: &str, state: &State<AppState>, reveal: bool) -> Res<()> {
    let root = root_of(state)?;
    let p = vault::safe_join(&root, rel)?;
    if !p.exists() {
        return Err("That item no longer exists.".into());
    }
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = Command::new("open");
        if reveal { c.arg("-R"); }
        c.arg(&p);
        c
    };
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("explorer");
        if reveal { c.arg(format!("/select,{}", p.display())); } else { c.arg(&p); }
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = Command::new("xdg-open");
        if reveal { c.arg(p.parent().unwrap_or(&p)); } else { c.arg(&p); }
        c
    };
    cmd.spawn().map_err(|e| format!("Could not open: {e}"))?;
    Ok(())
}

#[tauri::command]
fn open_path(state: State<'_, AppState>, rel: String) -> Res<()> {
    spawn_open(&rel, &state, false)
}

#[tauri::command]
fn reveal_path(state: State<'_, AppState>, rel: String) -> Res<()> {
    spawn_open(&rel, &state, true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            get_root, set_root, scan, rebuild_index, create_folder, rename_path, move_path, copy_path,
            trash_path, list_trash, restore_trash, purge_trash, save_text, save_bytes, import_file,
            read_text, write_text, set_meta, touch_opened, get_settings, save_settings, set_password,
            verify_password, export_metadata, open_path, reveal_path
        ])
        .run(tauri::generate_context!())
        .expect("error while running Personal Vault");
}
