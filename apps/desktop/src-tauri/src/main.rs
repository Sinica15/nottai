#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod components;
mod imagegen;
mod video;
mod transcribe;
mod worker;

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

/// Ids with a download in flight; removing an id from the set cancels it.
#[derive(Default)] struct Active(Mutex<HashSet<String>>);

fn config_file(app: &AppHandle) -> Result<PathBuf, String> { app.path().app_config_dir().map(|d| d.join("components-dir.txt")).map_err(|e| e.to_string()) }

/// The user's chosen folder, or `<app data>/components`.
fn root(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(s) = std::fs::read_to_string(config_file(app)?) { let s = s.trim(); if !s.is_empty() { return Ok(PathBuf::from(s)); } }
    app.path().app_data_dir().map(|d| d.join("components")).map_err(|e| e.to_string())
}

#[tauri::command] fn components_overview(app: AppHandle) -> Result<components::Overview, String> { Ok(components::overview(&root(&app)?, &components::manifest())) }

#[tauri::command]
async fn component_install(app: AppHandle, active: State<'_, Active>, id: String) -> Result<(), String> {
    let entry = components::manifest().into_iter().find(|e| e.id == id).ok_or("неизвестный компонент")?;
    let art = components::artifact_for(&entry).ok_or_else(|| if entry.note.is_empty() { "нет сборки для этой платформы".to_string() } else { entry.note.clone() })?.clone();
    if !active.0.lock().unwrap().insert(id.clone()) { return Err("уже скачивается".into()); }
    let dir = root(&app)?;
    let (a2, id2) = (app.clone(), id.clone());
    let last = Mutex::new(0u64);
    let r = components::install(&dir, &id, &art,
        move |got, total| { // at most ~10 events per second per component
            let mut l = last.lock().unwrap();
            if got == total || got.saturating_sub(*l) > total / 200 + 1 { *l = got; let _ = a2.emit("component-progress", serde_json::json!({ "id": id2, "downloaded": got, "total": total })); }
        },
        { let (app, id) = (app.clone(), id.clone()); move || !app.state::<Active>().0.lock().unwrap().contains(&id) }).await;
    active.0.lock().unwrap().remove(&id);
    r
}

#[tauri::command] fn component_cancel(active: State<Active>, id: String) { active.0.lock().unwrap().remove(&id); }

#[tauri::command]
fn component_remove(app: AppHandle, id: String) -> Result<(), String> {
    if !components::manifest().iter().any(|e| e.id == id) { return Err("неизвестный компонент".into()); }
    components::remove(&root(&app)?, &id)
}

/// Moves what is installed to `path` (empty = back to the default folder) and remembers the choice.
#[tauri::command]
fn components_set_dir(app: AppHandle, active: State<Active>, path: String) -> Result<(), String> {
    if !active.0.lock().unwrap().is_empty() { return Err("дождись окончания загрузки".into()); }
    let old = root(&app)?;
    let new = if path.trim().is_empty() { app.path().app_data_dir().map_err(|e| e.to_string())?.join("components") } else { PathBuf::from(path.trim()) };
    if !new.is_absolute() { return Err("нужен абсолютный путь".into()); }
    components::move_root(&old, &new)?;
    let cfg = config_file(&app)?;
    std::fs::create_dir_all(cfg.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(cfg, if path.trim().is_empty() { String::new() } else { new.to_string_lossy().into_owned() }).map_err(|e| e.to_string())
}

#[tauri::command]
fn components_reveal(app: AppHandle) -> Result<(), String> {
    let dir = root(&app)?; std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let opener = if cfg!(target_os = "macos") { "open" } else if cfg!(target_os = "windows") { "explorer" } else { "xdg-open" };
    std::process::Command::new(opener).arg(&dir).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Transcribes an audio/video file with the installed ffmpeg and the largest installed Whisper model.
#[tauri::command]
async fn transcribe_file(app: AppHandle, path: String, language: Option<String>) -> Result<String, String> {
    let (dir, entries) = (root(&app)?, components::manifest());
    let ffmpeg = components::installed_path(&dir, &entries, "ffmpeg").ok_or("ffmpeg не установлен (Настройки → Компоненты)")?;
    let model = ["whisper-model-medium", "whisper-model-small", "whisper-model-base", "whisper-model-tiny"].iter()
        .find_map(|id| components::installed_path(&dir, &entries, id)).ok_or("модель Whisper не установлена (Настройки → Компоненты)")?;
    tokio::task::spawn_blocking(move || transcribe::transcribe(&ffmpeg, &model, std::path::Path::new(&path), language.as_deref())).await.map_err(|e| e.to_string())?
}

// ---- image generation (workspace covers) ----
#[derive(Default)] struct ImageGen { busy: AtomicBool, cancel: AtomicBool }

/// Generates one 512×512 picture from `prompt` with the installed sd-cli and image model; returns the PNG bytes.
/// `model`: "sdxs" | "turbo" (None = the lightest installed one).
#[tauri::command]
async fn generate_image(app: AppHandle, g: State<'_, ImageGen>, prompt: String, seed: Option<u64>, model: Option<String>) -> Result<tauri::ipc::Response, String> {
    let (dir, entries) = (root(&app)?, components::manifest());
    let engine = components::installed_path(&dir, &entries, "sd-engine").ok_or("движок картинок не установлен (Настройки → Компоненты)")?;
    let (variant, model_path) = imagegen::MODELS.iter().filter(|(_, v)| model.as_deref().map_or(true, |m| m == *v))
        .find_map(|(id, v)| components::installed_path(&dir, &entries, id).map(|p| (v.to_string(), p)))
        .ok_or("модель картинок не установлена (Настройки → Компоненты)")?;
    if g.busy.swap(true, Ordering::SeqCst) { return Err("картинка уже генерируется".into()); }
    g.cancel.store(false, Ordering::SeqCst);
    let seed = seed.unwrap_or_else(|| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64 & 0xffff_ffff).unwrap_or(1));
    let work = std::env::temp_dir().join("personal-os-images");
    let app2 = app.clone();
    let res = tokio::task::spawn_blocking(move || {
        let g = app2.state::<ImageGen>();
        imagegen::generate(&engine, &variant, &model_path, &prompt, seed, &work, &g.cancel, std::time::Duration::from_secs(600))
    }).await.map_err(|e| e.to_string());
    g.busy.store(false, Ordering::SeqCst);
    res?.map(tauri::ipc::Response::new)
}

#[tauri::command]
fn image_cancel(g: State<ImageGen>) { g.cancel.store(true, Ordering::SeqCst); }

// ---- video download by link (yt-dlp) ----
/// Downloads a public short video (Reels, TikTok, Shorts…) with the installed yt-dlp into a temp folder; returns its name, title and size.
#[tauri::command]
async fn video_download(app: AppHandle, url: String) -> Result<video::Downloaded, String> {
    let (dir, entries) = (root(&app)?, components::manifest());
    let tool = components::installed_path(&dir, &entries, "yt-dlp").ok_or("yt-dlp не установлен (Настройки → Компоненты)")?;
    let ffmpeg = components::installed_path(&dir, &entries, "ffmpeg");
    let work = std::env::temp_dir().join("personal-os-video");
    tokio::task::spawn_blocking(move || video::download(&tool, ffmpeg.as_deref(), &url, &work, std::time::Duration::from_secs(300))).await.map_err(|e| e.to_string())?
}

/// Hands over the downloaded file's bytes and deletes it from the temp folder.
#[tauri::command]
fn video_take(name: String) -> Result<tauri::ipc::Response, String> {
    video::take(&std::env::temp_dir().join("personal-os-video"), &name).map(tauri::ipc::Response::new)
}

// ---- job worker (transcription of inbox attachments) ----
#[derive(Default)] struct Worker { status: worker::Shared, stop: Mutex<Option<Arc<AtomicBool>>> }

fn worker_file(app: &AppHandle) -> Result<PathBuf, String> { app.path().app_config_dir().map(|d| d.join("worker.json")).map_err(|e| e.to_string()) }
fn load_worker(app: &AppHandle) -> Option<worker::Config> { std::fs::read_to_string(worker_file(app).ok()?).ok().and_then(|s| serde_json::from_str(&s).ok()) }
fn save_worker(app: &AppHandle, c: &worker::Config) -> Result<(), String> {
    let f = worker_file(app)?; std::fs::create_dir_all(f.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(&f, serde_json::to_string_pretty(c).unwrap()).map_err(|e| e.to_string())?;
    #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; let _ = std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o600)); } // holds the worker token
    Ok(())
}

fn start_worker(app: &AppHandle, cfg: worker::Config) {
    let w = app.state::<Worker>();
    if let Some(old) = w.stop.lock().unwrap().take() { old.store(true, Ordering::Relaxed); }
    let stop = Arc::new(AtomicBool::new(false)); *w.stop.lock().unwrap() = Some(stop.clone());
    let (status, app2) = (w.status.clone(), app.clone());
    tauri::async_runtime::spawn(worker::run(cfg, status, stop, move || {
        let (dir, entries) = (root(&app2).ok()?, components::manifest());
        let ffmpeg = components::installed_path(&dir, &entries, "ffmpeg")?;
        let model = ["whisper-model-medium", "whisper-model-small", "whisper-model-base", "whisper-model-tiny"].iter().find_map(|id| components::installed_path(&dir, &entries, id))?;
        Some((ffmpeg, model))
    }));
}

#[derive(serde::Serialize)] struct WorkerView { configured: bool, enabled: bool, #[serde(flatten)] status: worker::Status }

#[tauri::command]
fn worker_status(app: AppHandle, w: State<Worker>) -> WorkerView {
    let cfg = load_worker(&app); let mut status = w.status.lock().unwrap().clone();
    if !status.running { status.state = if cfg.as_ref().is_some_and(|c| c.enabled) { "starting".into() } else { "off".into() }; }
    WorkerView { configured: cfg.is_some(), enabled: cfg.as_ref().is_some_and(|c| c.enabled), status }
}

/// The frontend mints a per-app worker token (`POST /api/runner-tokens`) and hands it over once.
#[tauri::command]
fn worker_enable(app: AppHandle, server: String, token: String, token_id: String) -> Result<(), String> {
    let cfg = worker::Config { server, token, token_id, enabled: true };
    save_worker(&app, &cfg)?; start_worker(&app, cfg); Ok(())
}

/// Stops the worker and forgets the token; returns its id so the frontend can revoke it on the server.
#[tauri::command]
fn worker_disable(app: AppHandle, w: State<Worker>) -> Result<Option<String>, String> {
    if let Some(s) = w.stop.lock().unwrap().take() { s.store(true, Ordering::Relaxed); }
    let id = load_worker(&app).map(|c| c.token_id);
    if let Ok(f) = worker_file(&app) { let _ = std::fs::remove_file(f); }
    Ok(id)
}

fn main() {
    tauri::Builder::default()
        .manage(Active::default())
        .manage(Worker::default())
        .manage(ImageGen::default())
        .setup(|app| { if let Some(c) = load_worker(app.handle()).filter(|c| c.enabled) { start_worker(app.handle(), c); } Ok(()) })
        .invoke_handler(tauri::generate_handler![components_overview, component_install, component_cancel, component_remove, components_set_dir, components_reveal, transcribe_file, generate_image, image_cancel, video_download, video_take, worker_status, worker_enable, worker_disable])
        .run(tauri::generate_context!())
        .expect("error while running Personal OS");
}
