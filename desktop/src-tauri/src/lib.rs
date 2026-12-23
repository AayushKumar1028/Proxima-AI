// Proxima desktop shell. Native file dialogs and scoped file access live in
// tauri-plugin-dialog and tauri-plugin-fs. Backend calls use tauri-plugin-http
// so requests reach the Proxima backend on your LAN without webview CORS limits.
// Signed in-app updates use tauri-plugin-updater (desktop only) against
// GitHub Releases latest.json; tauri-plugin-process relaunches after install.
//
// The system tray keeps Proxima available when the window is closed: close is
// intercepted and the window hides unless "Minimize to tray on close" is off.
// The tray menu restores the window, starts a new chat, shows live connection
// status, and quits. Native OS notifications report finished background jobs
// and bring Proxima back to the front when clicked.
//
// AI provider sign-in is strictly local to this computer. Each provider gets a
// dedicated child webview window with its own WebView data directory inside
// <AppData>/proxima/sessions/<provider>/webview. Cookies never leave this
// machine and are never sent to the LAN backend. Child login windows are not
// listed in the Tauri capability, so remote pages get no IPC, fs, or HTTP
// permissions from this app.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent, Wry,
};

#[derive(Clone, Serialize)]
struct ProviderSessionStatus {
    provider: String,
    status: String,
    connected: bool,
    message: String,
    expires_at: Option<String>,
}

struct DesktopShellState {
    minimize_to_tray: AtomicBool,
    quitting: AtomicBool,
}

impl Default for DesktopShellState {
    fn default() -> Self {
        Self {
            minimize_to_tray: AtomicBool::new(true),
            quitting: AtomicBool::new(false),
        }
    }
}

struct TrayMenuState {
    connection_status: MenuItem<Wry>,
}

fn tray_status_label(online: bool) -> &'static str {
    if online {
        "Connection: Connected"
    } else {
        "Connection: Offline"
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        // Windows can refuse foreground focus from a background process.
        // A short always-on-top toggle brings the window to the front reliably.
        #[cfg(windows)]
        {
            let _ = window.set_always_on_top(true);
            let _ = window.set_always_on_top(false);
            let _ = window.set_focus();
        }
    }
}

struct ProviderSpec {
    key: &'static str,
    label: &'static str,
    login_url: &'static str,
    cookie_url: &'static str,
}

static PROVIDERS: [ProviderSpec; 6] = [
    ProviderSpec {
        key: "gemini",
        label: "Gemini",
        login_url: "https://gemini.google.com/app",
        cookie_url: "https://gemini.google.com/",
    },
    ProviderSpec {
        key: "claude",
        label: "Claude",
        login_url: "https://claude.ai/login",
        cookie_url: "https://claude.ai/",
    },
    ProviderSpec {
        key: "chatgpt",
        label: "ChatGPT",
        login_url: "https://chatgpt.com/auth/login",
        cookie_url: "https://chatgpt.com/",
    },
    ProviderSpec {
        key: "copilot",
        label: "GitHub Copilot",
        login_url: "https://github.com/login?return_to=%2Fcopilot",
        cookie_url: "https://github.com/",
    },
    ProviderSpec {
        key: "perplexity",
        label: "Perplexity",
        login_url: "https://www.perplexity.ai/signin",
        cookie_url: "https://www.perplexity.ai/",
    },
    ProviderSpec {
        key: "grok",
        label: "Grok",
        login_url: "https://grok.com/",
        cookie_url: "https://grok.com/",
    },
];

#[derive(Debug, Serialize, Deserialize)]
struct SessionMarker {
    provider: String,
    status: String,
    saved_at: u64,
}

fn normalize_provider(raw: &str) -> Result<&'static ProviderSpec, String> {
    let lowered = raw.trim().to_ascii_lowercase();
    let key = if lowered == "openai" { "chatgpt" } else { lowered.as_str() };
    PROVIDERS
        .iter()
        .find(|spec| spec.key == key)
        .ok_or_else(|| {
            "Unsupported provider. Use gemini, claude, chatgpt, copilot, perplexity, or grok.".to_string()
        })
}

fn window_label(key: &str) -> String {
    format!("provider-login-{key}")
}

fn session_dir(app: &AppHandle, key: &str) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not find the local AppData directory: {error}"))?;
    Ok(base.join("proxima").join("sessions").join(key))
}

fn status_for(provider: &str, status: &str, message: &str) -> ProviderSessionStatus {
    ProviderSessionStatus {
        provider: provider.to_string(),
        status: status.to_string(),
        connected: status == "connected",
        message: message.to_string(),
        expires_at: None,
    }
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn marker_path(dir: &Path) -> PathBuf {
    dir.join("session.json")
}

fn read_marker(dir: &Path, provider: &str) -> Option<SessionMarker> {
    let raw = fs::read_to_string(marker_path(dir)).ok()?;
    let marker: SessionMarker = serde_json::from_str(&raw).ok()?;
    if marker.provider == provider {
        Some(marker)
    } else {
        None
    }
}

fn write_marker(dir: &Path, provider: &str, status: &str) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|error| format!("Could not create the local session folder: {error}"))?;
    let marker = SessionMarker {
        provider: provider.to_string(),
        status: status.to_string(),
        saved_at: unix_now(),
    };
    let body = serde_json::to_string_pretty(&marker)
        .map_err(|error| format!("Could not encode local session state: {error}"))?;
    fs::write(marker_path(dir), format!("{body}\n"))
        .map_err(|error| format!("Could not save local session state: {error}"))
}

fn build_provider_window(
    app: &AppHandle,
    spec: &'static ProviderSpec,
    visible: bool,
) -> Result<WebviewWindow, String> {
    let dir = session_dir(app, spec.key)?;
    let webview_dir = dir.join("webview");
    fs::create_dir_all(&webview_dir)
        .map_err(|error| format!("Could not create the local login data folder: {error}"))?;
    let url = Url::parse(spec.login_url).map_err(|error| format!("Invalid login URL: {error}"))?;
    WebviewWindowBuilder::new(app, window_label(spec.key), WebviewUrl::External(url))
        .title(format!("Sign in to {} on this device", spec.label))
        .inner_size(540.0, 780.0)
        .min_inner_size(420.0, 560.0)
        .visible(visible)
        .data_directory(webview_dir)
        .build()
        .map_err(|error| format!("Could not open the local sign-in window for {}: {error}", spec.label))
}

async fn build_hidden_on_main(app: &AppHandle, spec: &'static ProviderSpec) -> Result<(), String> {
    let app_handle = app.clone();
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    app.run_on_main_thread(move || {
        let result = build_provider_window(&app_handle, spec, false).map(|_| ());
        let _ = tx.send(result);
    })
    .map_err(|error| format!("Could not start the local session check: {error}"))?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(Duration::from_secs(15))
            .map_err(|_| "The local session check timed out.".to_string())?
    })
    .await
    .map_err(|error| format!("The local session check stopped: {error}"))?
}

fn is_auth_cookie(provider: &str, name: &str, value: &str) -> bool {
    let lowered = name.to_ascii_lowercase();
    let session_token_prefixes = [
        "__secure-next-auth.session-token",
        "next-auth.session-token",
        "__secure-authjs.session-token",
        "authjs.session-token",
    ];
    let has_session_token = session_token_prefixes
        .iter()
        .any(|prefix| lowered.starts_with(prefix));
    match provider {
        // Google sign-in cookies for gemini.google.com. Do not match generic
        // consent or analytics cookies.
        "gemini" => matches!(
            lowered.as_str(),
            "__secure-1psid"
                | "__secure-3psid"
                | "sid"
                | "hsid"
                | "ssid"
                | "sapisid"
                | "apisid"
                | "__secure-1psidts"
                | "__secure-3psidts"
        ),
        // Claude uses sessionKey. activitySessionId is anonymous and is not auth.
        "claude" => lowered == "sessionkey",
        // ChatGPT / Auth.js session cookies, including chunked .0/.1 forms.
        // CSRF cookies such as *-csrf-token are not authentication.
        "chatgpt" => has_session_token,
        // GitHub login cookies for Copilot.
        "copilot" => {
            lowered == "user_session"
                || lowered == "dotcom_user"
                || (lowered == "logged_in" && value.eq_ignore_ascii_case("yes"))
        }
        // Perplexity / Auth.js session cookies.
        "perplexity" => has_session_token || lowered == "pplx_session",
        // Grok single sign-on cookies.
        "grok" => lowered == "sso" || lowered == "sso-rw" || has_session_token,
        _ => false,
    }
}

async fn cookie_summary(
    window: WebviewWindow,
    spec: &'static ProviderSpec,
) -> Result<(usize, bool), String> {
    let url = Url::parse(spec.cookie_url).map_err(|error| format!("Invalid provider URL: {error}"))?;
    let provider = spec.key;
    tauri::async_runtime::spawn_blocking(move || {
        let cookies = window
            .cookies_for_url(url)
            .map_err(|error| format!("Could not read the local session on this device: {error}"))?;
        let count = cookies.len();
        let has_auth = cookies
            .iter()
            .any(|cookie| is_auth_cookie(provider, cookie.name(), cookie.value()));
        Ok::<(usize, bool), String>((count, has_auth))
    })
    .await
    .map_err(|error| format!("The local session check stopped: {error}"))?
}

async fn wait_ms(milliseconds: u64) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(Duration::from_millis(milliseconds));
    })
    .await;
}

#[tauri::command]
fn provider_open_login(app: AppHandle, provider: String) -> Result<ProviderSessionStatus, String> {
    let spec = normalize_provider(&provider)?;
    let label = window_label(spec.key);
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(status_for(
            spec.key,
            "signing_in",
            &format!("Sign in to {} in the local window, then press Done.", spec.label),
        ));
    }
    let dir = session_dir(&app, spec.key)?;
    // Keep an existing connected session marker while the user signs in again.
    // For a fresh sign-in, try to remove stale webview data first; the marker
    // stays not_connected/session_expired until fresh auth cookies are seen, so
    // leftover locked files never restore an old session.
    let has_connected_marker = read_marker(&dir, spec.key)
        .map(|marker| marker.status == "connected")
        .unwrap_or(false);
    if !has_connected_marker {
        let _ = fs::remove_dir_all(dir.join("webview"));
    }
    build_provider_window(&app, spec, true)?;
    Ok(status_for(
        spec.key,
        "signing_in",
        &format!("Sign in to {} in the window on this device, then press Done.", spec.label),
    ))
}

#[tauri::command]
async fn provider_finish_login(app: AppHandle, provider: String) -> Result<ProviderSessionStatus, String> {
    let spec = normalize_provider(&provider)?;
    let dir = session_dir(&app, spec.key)?;
    if let Some(window) = app.get_webview_window(&window_label(spec.key)) {
        let (count, has_auth) = cookie_summary(window.clone(), spec).await?;
        if has_auth {
            write_marker(&dir, spec.key, "connected")?;
            let _ = window.close();
            return Ok(status_for(
                spec.key,
                "connected",
                "Signed in locally. The session stays in AppData on this device.",
            ));
        }
        let message = if count == 0 {
            "Sign-in is not complete yet. Sign in in the local window, then press Done."
        } else {
            "Sign-in is not complete yet. Finish signing in, then press Done."
        };
        return Ok(status_for(spec.key, "signing_in", message));
    }
    if let Some(marker) = read_marker(&dir, spec.key) {
        if marker.status == "connected" {
            return Ok(status_for(spec.key, "connected", "Local session saved on this device."));
        }
        if marker.status == "session_expired" {
            return Ok(status_for(
                spec.key,
                "session_expired",
                "Session expired. Sign in again on this device.",
            ));
        }
    }
    Ok(status_for(
        spec.key,
        "not_connected",
        "Open Sign In on This Device first.",
    ))
}

#[tauri::command]
fn provider_close_login(app: AppHandle, provider: String) -> Result<ProviderSessionStatus, String> {
    let spec = normalize_provider(&provider)?;
    let dir = session_dir(&app, spec.key)?;
    if let Some(window) = app.get_webview_window(&window_label(spec.key)) {
        let _ = window.close();
    }
    if let Some(marker) = read_marker(&dir, spec.key) {
        if marker.status == "connected" {
            return Ok(status_for(spec.key, "connected", "Local session kept on this device."));
        }
        if marker.status == "session_expired" {
            return Ok(status_for(
                spec.key,
                "session_expired",
                "Session expired. Sign in again on this device.",
            ));
        }
    }
    // No saved session: close cancels sign-in and clears this provider's local
    // webview data. Keep the not_connected marker even if a file is briefly
    // locked so stale cookies cannot count as a session.
    let _ = fs::create_dir_all(&dir);
    let _ = write_marker(&dir, spec.key, "not_connected");
    let _ = fs::remove_dir_all(dir.join("webview"));
    Ok(status_for(
        spec.key,
        "not_connected",
        "Sign-in window closed. No local session was saved.",
    ))
}

#[tauri::command]
async fn provider_session_status(app: AppHandle, provider: String) -> Result<ProviderSessionStatus, String> {
    let spec = normalize_provider(&provider)?;
    let dir = session_dir(&app, spec.key)?;
    if let Some(window) = app.get_webview_window(&window_label(spec.key)) {
        let (_, has_auth) = cookie_summary(window, spec).await?;
        if has_auth {
            let _ = write_marker(&dir, spec.key, "connected");
            return Ok(status_for(spec.key, "connected", "Signed in locally on this device."));
        }
        return Ok(status_for(
            spec.key,
            "signing_in",
            &format!("Sign in to {} in the local window, then press Done.", spec.label),
        ));
    }
    if let Some(marker) = read_marker(&dir, spec.key) {
        return Ok(match marker.status.as_str() {
            "connected" => status_for(spec.key, "connected", "Local session saved on this device."),
            "session_expired" => status_for(
                spec.key,
                "session_expired",
                "Session expired. Sign in again on this device.",
            ),
            _ => status_for(spec.key, "not_connected", "Not connected. Sign in on this device."),
        });
    }
    Ok(status_for(spec.key, "not_connected", "Not connected. Sign in on this device."))
}

#[tauri::command]
async fn provider_test_session(app: AppHandle, provider: String) -> Result<ProviderSessionStatus, String> {
    let spec = normalize_provider(&provider)?;
    let dir = session_dir(&app, spec.key)?;
    let label = window_label(spec.key);
    if let Some(window) = app.get_webview_window(&label) {
        let (_, has_auth) = cookie_summary(window.clone(), spec).await?;
        if has_auth {
            write_marker(&dir, spec.key, "connected")?;
            let _ = window.close();
            return Ok(status_for(spec.key, "connected", "Local session is active on this device."));
        }
        return Ok(status_for(
            spec.key,
            "signing_in",
            "Sign-in is not complete yet in the local window.",
        ));
    }
    if let Some(marker) = read_marker(&dir, spec.key) {
        if marker.status == "session_expired" {
            return Ok(status_for(
                spec.key,
                "session_expired",
                "Session expired. Sign in again on this device.",
            ));
        }
        if marker.status == "not_connected" {
            return Ok(status_for(
                spec.key,
                "not_connected",
                "No local session on this device. Sign in first.",
            ));
        }
    }
    if !dir.join("webview").exists() {
        return Ok(status_for(
            spec.key,
            "not_connected",
            "No local session on this device. Sign in first.",
        ));
    }
    match build_hidden_on_main(&app, spec).await {
        Ok(()) => {
            wait_ms(1200).await;
            let Some(window) = app.get_webview_window(&label) else {
                return Err("The local session check window closed early.".to_string());
            };
            let summary = cookie_summary(window.clone(), spec).await;
            let _ = window.close();
            match summary {
                Ok((_, true)) => {
                    write_marker(&dir, spec.key, "connected")?;
                    Ok(status_for(spec.key, "connected", "Local session is ready on this device."))
                }
                Ok((_, false)) => {
                    write_marker(&dir, spec.key, "session_expired")?;
                    Ok(status_for(
                        spec.key,
                        "session_expired",
                        "Session expired. Sign in again on this device.",
                    ))
                }
                Err(error) => Err(error),
            }
        }
        Err(error) => {
            let had_connected_marker = read_marker(&dir, spec.key)
                .map(|marker| marker.status == "connected")
                .unwrap_or(false);
            if had_connected_marker {
                return Ok(status_for(
                    spec.key,
                    "connected",
                    "Saved local session found on this device. Live check was not available.",
                ));
            }
            Err(error)
        }
    }
}

#[tauri::command]
async fn provider_sign_out(app: AppHandle, provider: String) -> Result<ProviderSessionStatus, String> {
    let spec = normalize_provider(&provider)?;
    let dir = session_dir(&app, spec.key)?;
    let label = window_label(spec.key);
    // Keep a not_connected marker so cookies that stay locked until the webview
    // process exits can never count as a session. Only this provider's webview
    // data is removed.
    let _ = write_marker(&dir, spec.key, "not_connected");
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.close();
    }
    let cleanup_dir = dir.join("webview");
    let _ = tauri::async_runtime::spawn_blocking(move || {
        for _ in 0..8 {
            match fs::remove_dir_all(&cleanup_dir) {
                Ok(()) => return,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return,
                Err(_) => std::thread::sleep(Duration::from_millis(200)),
            }
        }
    })
    .await;
    Ok(status_for(
        spec.key,
        "not_connected",
        "Signed out on this device. Only this local session was removed.",
    ))
}

#[tauri::command]
fn desktop_set_minimize_to_tray(enabled: bool, state: tauri::State<'_, DesktopShellState>) {
    state.minimize_to_tray.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
fn desktop_focus_main(app: AppHandle) {
    show_main_window(&app);
}

fn safe_download_filename(raw: &str) -> Result<String, String> {
    let base = raw.replace('\\', "/");
    let base = base.rsplit('/').next().unwrap_or("").trim();
    if base.is_empty()
        || base.len() > 160
        || base.contains("..")
        || !base
            .chars()
            .all(|ch| ch.is_ascii_graphic() && ch != '"' && ch != '\\')
    {
        return Err("That file name is not allowed.".into());
    }
    let lower = base.to_ascii_lowercase();
    let allowed = [".pptx", ".stl", ".scad", ".md", ".txt", ".png", ".svg", ".json"];
    if !allowed.iter().any(|ext| lower.ends_with(ext)) {
        return Err("That file type cannot be saved to Downloads.".into());
    }
    Ok(base.to_string())
}

#[tauri::command]
fn desktop_save_download(app: AppHandle, filename: String, bytes: Vec<u8>) -> Result<String, String> {
    let name = safe_download_filename(&filename)?;
    if bytes.is_empty() {
        return Err("The file is empty.".into());
    }
    if bytes.len() > 64 * 1024 * 1024 {
        return Err("The file is too large to save to Downloads.".into());
    }
    let dir = app
        .path()
        .download_dir()
        .map_err(|error| format!("Could not find the Downloads folder: {error}"))?;
    std::fs::create_dir_all(&dir)
        .map_err(|error| format!("Could not prepare the Downloads folder: {error}"))?;
    let target = dir.join(&name);
    std::fs::write(&target, bytes).map_err(|error| format!("Could not write {name}: {error}"))?;
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
fn desktop_open_download(app: AppHandle, filename: String) -> Result<(), String> {
    let name = safe_download_filename(&filename)?;
    let dir = app
        .path()
        .download_dir()
        .map_err(|error| format!("Could not find the Downloads folder: {error}"))?;
    let target = dir.join(&name);
    if !target.is_file() {
        return Err(format!("{name} is not in Downloads anymore."));
    }
    #[cfg(target_os = "windows")]
    let spawned = Command::new("cmd")
        .args(["/C", "start", ""])
        .arg(&target)
        .spawn();
    #[cfg(target_os = "macos")]
    let spawned = Command::new("open").arg(&target).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawned = Command::new("xdg-open").arg(&target).spawn();
    spawned.map(|_| ()).map_err(|error| format!("Could not open {name}: {error}"))
}

#[tauri::command]
fn desktop_set_tray_status(
    status: String,
    tray: tauri::State<'_, TrayMenuState>,
) -> Result<(), String> {
    let online = matches!(
        status.trim().to_ascii_lowercase().as_str(),
        "connected" | "online" | "ok"
    );
    tray.connection_status
        .set_text(tray_status_label(online))
        .map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DesktopShellState::default())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            // The updater and system tray are desktop-only; mobile builds skip them.
            #[cfg(desktop)]
            {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
                let open_item =
                    MenuItem::with_id(app, "open", "Open Proxima", true, None::<&str>)?;
                let new_chat_item =
                    MenuItem::with_id(app, "new_chat", "New Chat", true, None::<&str>)?;
                let connection_item = MenuItem::with_id(
                    app,
                    "connection_status",
                    tray_status_label(false),
                    false,
                    None::<&str>,
                )?;
                let separator = PredefinedMenuItem::separator(app)?;
                let quit_item =
                    MenuItem::with_id(app, "quit", "Quit Proxima", true, None::<&str>)?;
                let tray_menu = Menu::with_items(
                    app,
                    &[
                        &open_item,
                        &new_chat_item,
                        &connection_item,
                        &separator,
                        &quit_item,
                    ],
                )?;
                app.manage(TrayMenuState {
                    connection_status: connection_item,
                });
                let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                    .tooltip("Proxima")
                    .menu(&tray_menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id().as_ref() {
                        "open" => show_main_window(app),
                        "new_chat" => {
                            show_main_window(app);
                            let _ = app.emit("proxima:new-chat", ());
                        }
                        "quit" => {
                            app.state::<DesktopShellState>()
                                .quitting
                                .store(true, Ordering::Relaxed);
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            show_main_window(tray.app_handle());
                        }
                    });
                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }
                tray_builder.build(app)?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let shell = window.app_handle().state::<DesktopShellState>();
                if shell.minimize_to_tray.load(Ordering::Relaxed)
                    && !shell.quitting.load(Ordering::Relaxed)
                {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            provider_open_login,
            provider_finish_login,
            provider_close_login,
            provider_session_status,
            provider_test_session,
            provider_sign_out,
            desktop_set_minimize_to_tray,
            desktop_focus_main,
            desktop_set_tray_status,
            desktop_save_download,
            desktop_open_download
        ])
        .run(tauri::generate_context!())
        .expect("error while running Proxima");
}
