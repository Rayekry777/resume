#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod server;
mod update;

use std::{fs, sync::Mutex};
use tauri::{AppHandle, Manager, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use uuid::Uuid;

#[derive(Default)]
struct Focus(Mutex<String>);

fn focus(app: &AppHandle) {
    let last = app.state::<Focus>().0.lock().unwrap().clone();
    if let Some(w) = app
        .get_webview_window(&last)
        .or_else(|| app.webview_windows().into_values().next())
    {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
fn create(app: &AppHandle) -> Result<(), String> {
    let label = format!("resume-{}", Uuid::new_v4());
    let w = WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::default())
        .title("简历")
        .inner_size(1280., 820.)
        .min_inner_size(740., 520.)
        .center()
        .disable_drag_drop_handler()
        .on_navigation(|url| {
            matches!(url.host_str(), Some("tauri.localhost") | Some("localhost"))
                && matches!(url.scheme(), "http" | "tauri")
        })
        .on_new_window(|url, _| {
            if url.scheme() == "https"
                && url.host_str() == Some("github.com")
                && url.path().starts_with("/Rayekry777/resume/releases")
            {
                let _ = std::process::Command::new("explorer.exe")
                    .arg(url.as_str())
                    .spawn();
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .build()
        .map_err(|e| e.to_string())?;
    *app.state::<Focus>().0.lock().unwrap() = label;
    let _ = w.set_focus();
    Ok(())
}

#[tauri::command]
async fn new_window(app: AppHandle) -> Result<(), String> {
    if update::locked(&app) {
        return Err("正在更新，请稍后再试。".into());
    }
    create(&app)
}
#[tauri::command]
fn close_ready(window: WebviewWindow) -> Result<(), String> {
    if update::locked(window.app_handle()) {
        return Err("正在准备更新，请稍后再试。".into());
    }
    window.destroy().map_err(|e| e.to_string())
}
fn backup(app: &AppHandle, raw: &str) -> Result<(), String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("recovery");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("update-{}.resume.full.json", Uuid::new_v4()));
    fs::write(&path, raw).map_err(|_| "无法写入本机恢复副本，请检查剩余空间。")?;
    if fs::read(&path).map_err(|e| e.to_string())? != raw.as_bytes() {
        return Err("恢复副本校验失败。".into());
    }
    Ok(())
}

fn main() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| focus(app)))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Focus::default())
        .manage(update::Gate::default())
        .invoke_handler(tauri::generate_handler![
            new_window,
            close_ready,
            update::install_update,
            update::saved
        ])
        .on_window_event(|window, event| match event {
            WindowEvent::Focused(true) => {
                *window.state::<Focus>().0.lock().unwrap() = window.label().to_owned();
            }
            WindowEvent::CloseRequested { api, .. } => {
                // Keep the WebView alive until its IndexedDB write completes.
                api.prevent_close();
                if !update::locked(window.app_handle()) {
                    if let Some(view) = window.app_handle().get_webview_window(window.label()) {
                        let _ = view.eval(
                            "window.__resumeClose ? window.__resumeClose() : window.__TAURI_INTERNALS__.invoke('close_ready')"
                        );
                    }
                }
            }
            _ => {}
        })
        .setup(|app| {
            server::start(app.handle().clone())?;
            create(app.handle())?;
            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(e) = result {
        rfd::MessageDialog::new()
            .set_title("简历")
            .set_description(e.to_string())
            .show();
    }
}
