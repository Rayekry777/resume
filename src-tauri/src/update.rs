use std::{
    collections::HashSet,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_updater::UpdaterExt;

type Reply = (String, bool, Option<String>);
#[derive(Default)]
pub struct Gate {
    downloading: AtomicBool,
    waiting: Mutex<Option<(String, mpsc::Sender<Reply>)>>,
}
pub fn locked(app: &AppHandle) -> bool {
    app.state::<Gate>().waiting.lock().unwrap().is_some()
}

#[tauri::command]
pub fn saved(window: WebviewWindow, token: String, ok: bool, snapshot: Option<String>) {
    if let Some((id, sender)) = &*window.state::<Gate>().waiting.lock().unwrap() {
        if id == &token {
            let _ = sender.send((window.label().to_owned(), ok, snapshot));
        }
    }
}
fn save_all(app: &AppHandle) -> Result<(), String> {
    let token = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = mpsc::channel();
    *app.state::<Gate>().waiting.lock().unwrap() = Some((token.clone(), tx));
    let views = app.webview_windows();
    let mut pending: HashSet<_> = views.keys().cloned().collect();
    let deadline = Instant::now() + Duration::from_secs(25);
    for w in views.values() {
        w.eval(format!("window.__resumeSave('{}',false)", token))
            .map_err(|_| "窗口尚未就绪。")?;
    }
    while !pending.is_empty() {
        let (id, ok, _) = rx
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|_| "有窗口未响应，已暂停安装。")?;
        if !ok {
            return Err("请处理所有窗口中未保存的内容后重试。".into());
        }
        pending.remove(&id);
    }
    let view = views.values().next().ok_or("无可用窗口")?;
    view.eval(format!("window.__resumeSave('{}',true)", token))
        .map_err(|_| "无法创建恢复副本。")?;
    let (_, ok, snapshot) = rx
        .recv_timeout(Duration::from_secs(40))
        .map_err(|_| "备份未完成，已暂停安装。")?;
    if !ok {
        return Err("无法创建恢复副本。".into());
    }
    super::backup(app, &snapshot.ok_or("无法读取恢复副本")?)
}
async fn install(app: &AppHandle, version: String) -> Result<(), String> {
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|e| e.to_string())?;
    let update = updater
        .check()
        .await
        .map_err(|_| "暂时无法获取更新清单，请稍后重试。")?
        .ok_or("已是最新版本。")?;
    if update.version != version
        || update.download_url.scheme() != "https"
        || update.download_url.host_str() != Some("github.com")
        || !update
            .download_url
            .path()
            .starts_with(&format!("/Rayekry777/resume/releases/download/v{version}/"))
    {
        return Err("更新版本或来源不匹配，请重新检查更新。".into());
    }
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|_| "下载或签名验证失败，未安装更新。")?;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || save_all(&handle))
        .await
        .map_err(|_| "无法完成保存。")??;
    update
        .install(bytes)
        .map_err(|_| "安装未完成，请重试。".to_string())
}
#[tauri::command]
pub async fn install_update(app: AppHandle, version: String) -> Result<(), String> {
    let state = app.state::<Gate>();
    if state.downloading.swap(true, Ordering::SeqCst) {
        return Err("已有操作在进行。".into());
    }
    let result = install(&app, version).await;
    if state.waiting.lock().unwrap().take().is_some() {
        for w in app.webview_windows().values() {
            let _ = w.eval("window.__resumeUnlock?.()");
        }
    }
    state.downloading.store(false, Ordering::SeqCst);
    result
}
