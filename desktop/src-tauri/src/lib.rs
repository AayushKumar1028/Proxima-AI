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
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, Wry,
};
#[cfg(desktop)]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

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
    context_buffer_enabled: AtomicBool,
}

impl Default for DesktopShellState {
    fn default() -> Self {
        Self {
            minimize_to_tray: AtomicBool::new(true),
            quitting: AtomicBool::new(false),
            context_buffer_enabled: AtomicBool::new(false),
        }
    }
}

struct TrayMenuState {
    connection_status: MenuItem<Wry>,
    context_buffer_status: MenuItem<Wry>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ContextBufferIndicator {
    enabled: bool,
}

const QUICK_LAUNCH_WINDOW_LABEL: &str = "quick-launch";
const QUICK_LAUNCH_DEFAULT_SHORTCUT: &str = "Alt+Space";
const QUICK_LAUNCH_WIDTH: f64 = 720.0;
const QUICK_LAUNCH_MIN_HEIGHT: f64 = 96.0;
const QUICK_LAUNCH_MAX_HEIGHT: f64 = 460.0;
const QUICK_LAUNCH_FOCUS_GRACE_MS: u64 = 280;
const QUICK_LAUNCH_DEBOUNCE_MS: u64 = 180;

#[derive(Debug, Serialize, Deserialize)]
struct QuickLaunchConfig {
    shortcut: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct QuickLaunchStatus {
    shortcut: String,
    default_shortcut: String,
    registered: bool,
    error: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct QuickLaunchExpandPayload {
    #[serde(default)]
    draft: String,
    #[serde(default)]
    prompt: Option<String>,
    #[serde(default)]
    answer: Option<String>,
    #[serde(default)]
    job_id: Option<String>,
    #[serde(default)]
    badge: Option<String>,
    #[serde(default)]
    provider: Option<String>,
}

struct QuickLaunchState {
    shortcut: Mutex<String>,
    registration_error: Mutex<Option<String>>,
    last_trigger: Mutex<Option<Instant>>,
    focus_grace_until: Mutex<Option<Instant>>,
    registration_lock: Mutex<()>,
}

impl Default for QuickLaunchState {
    fn default() -> Self {
        Self {
            shortcut: Mutex::new(QUICK_LAUNCH_DEFAULT_SHORTCUT.to_string()),
            registration_error: Mutex::new(None),
            last_trigger: Mutex::new(None),
            focus_grace_until: Mutex::new(None),
            registration_lock: Mutex::new(()),
        }
    }
}

fn tray_status_label(online: bool) -> &'static str {
    if online {
        "Connection: Connected"
    } else {
        "Connection: Offline"
    }
}

fn tray_context_buffer_label(enabled: bool) -> &'static str {
    if enabled {
        "Mic buffer: ON · 90s RAM"
    } else {
        "Mic buffer: OFF"
    }
}

fn tray_tooltip_label(enabled: bool) -> &'static str {
    if enabled {
        "Proxima · Mic buffer ON (last 90s in RAM only)"
    } else {
        "Proxima"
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

fn quick_launch_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not find the local AppData directory: {error}"))?;
    Ok(base.join("proxima").join("quick-launch.json"))
}

fn normalize_quick_launch_shortcut(raw: &str) -> Result<String, String> {
    let cleaned = raw.trim();
    if cleaned.is_empty() || cleaned.len() > 64 {
        return Err("Enter a shortcut between 1 and 64 characters, for example Alt+Space.".into());
    }
    let parts: Vec<&str> = cleaned
        .split('+')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect();
    if parts.len() < 2 {
        return Err(
            "Use at least one modifier and a key, for example Alt+Space or Ctrl+Shift+Space."
                .into(),
        );
    }
    let modifiers = [
        "alt",
        "ctrl",
        "control",
        "shift",
        "super",
        "meta",
        "cmd",
        "command",
        "option",
        "commandorcontrol",
        "cmdorctrl",
    ];
    let has_modifier = parts[..parts.len() - 1]
        .iter()
        .any(|part| modifiers.contains(&part.to_ascii_lowercase().as_str()));
    if !has_modifier {
        return Err(
            "Use a modifier such as Alt, Ctrl, Shift, or Super, for example Alt+Space.".into(),
        );
    }
    let normalized = parts.join("+");
    #[cfg(desktop)]
    {
        let _: Shortcut = normalized.parse().map_err(|_| {
            format!("Could not understand \"{cleaned}\". Try Alt+Space or Ctrl+Shift+Space.")
        })?;
    }
    Ok(normalized)
}

fn read_quick_launch_shortcut(app: &AppHandle) -> (String, Option<String>) {
    let default = QUICK_LAUNCH_DEFAULT_SHORTCUT.to_string();
    let path = match quick_launch_config_path(app) {
        Ok(path) => path,
        Err(error) => return (default, Some(error)),
    };
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return (default, None),
        Err(error) => {
            return (
                default,
                Some(format!("Could not read the saved shortcut: {error}")),
            )
        }
    };
    match serde_json::from_str::<QuickLaunchConfig>(&raw) {
        Ok(config) => match normalize_quick_launch_shortcut(&config.shortcut) {
            Ok(shortcut) => (shortcut, None),
            Err(error) => (
                default,
                Some(format!(
                    "Saved shortcut was invalid ({error}). Using Alt+Space."
                )),
            ),
        },
        Err(error) => (
            default,
            Some(format!(
                "Saved shortcut file was invalid ({error}). Using Alt+Space."
            )),
        ),
    }
}

fn write_quick_launch_shortcut(app: &AppHandle, shortcut: &str) -> Result<(), String> {
    let path = quick_launch_config_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            format!("Could not create the Quick-Launch settings folder: {error}")
        })?;
    }
    let body = serde_json::to_string_pretty(&QuickLaunchConfig {
        shortcut: shortcut.to_string(),
    })
    .map_err(|error| format!("Could not encode the Quick-Launch shortcut: {error}"))?;
    fs::write(&path, format!("{body}\n"))
        .map_err(|error| format!("Could not save the Quick-Launch shortcut: {error}"))
}

#[cfg(desktop)]
fn register_quick_launch_shortcut(app: &AppHandle, shortcut_text: &str) -> Result<(), String> {
    let shortcut: Shortcut = shortcut_text
        .parse()
        .map_err(|_| format!("Could not understand the shortcut \"{shortcut_text}\". Try Alt+Space or Ctrl+Shift+Space."))?;
    let manager = app.global_shortcut();
    // Duplicate-safe: remove any registration owned by this plugin before registering
    // again, so startup, settings saves, and reloads never crash on a duplicate hotkey.
    if manager.is_registered(shortcut) {
        let _ = manager.unregister(shortcut);
    }
    let _ = manager.unregister_all();
    manager.register(shortcut).map_err(|error| {
        format!("Could not register {shortcut_text}. Another app may already use it. {error}")
    })
}

fn quick_launch_status_for(app: &AppHandle, state: &QuickLaunchState) -> QuickLaunchStatus {
    let shortcut = state
        .shortcut
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_else(|_| QUICK_LAUNCH_DEFAULT_SHORTCUT.to_string());
    let error = state
        .registration_error
        .lock()
        .ok()
        .and_then(|guard| guard.clone());
    #[cfg(desktop)]
    let registered = shortcut
        .parse::<Shortcut>()
        .map(|parsed| app.global_shortcut().is_registered(parsed))
        .unwrap_or(false);
    #[cfg(not(desktop))]
    let registered = {
        let _ = app;
        false
    };
    QuickLaunchStatus {
        shortcut,
        default_shortcut: QUICK_LAUNCH_DEFAULT_SHORTCUT.to_string(),
        registered,
        error,
    }
}

fn clamp_quick_launch_coordinates(
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: i32,
    monitor_height: i32,
    window_width: i32,
    window_height: i32,
) -> (i32, i32) {
    let usable_width = monitor_width.max(1);
    let usable_height = monitor_height.max(1);
    let width = window_width.max(1);
    let height = window_height.max(1);
    let max_x = monitor_x + (usable_width - width).max(0);
    let max_y = monitor_y + (usable_height - height).max(0);
    let centered_x = monitor_x + (usable_width - width) / 2;
    let centered_y = monitor_y + (usable_height - height) / 2;
    (
        centered_x.clamp(monitor_x, max_x),
        centered_y.clamp(monitor_y, max_y),
    )
}

fn position_quick_launch(
    app: &AppHandle,
    window: &WebviewWindow,
    height: Option<f64>,
    use_cursor_monitor: bool,
) -> Result<(), String> {
    let logical_height = height.map(|value| {
        if value.is_finite() {
            value.clamp(QUICK_LAUNCH_MIN_HEIGHT, QUICK_LAUNCH_MAX_HEIGHT)
        } else {
            QUICK_LAUNCH_MIN_HEIGHT
        }
    });
    if let Some(target_height) = logical_height {
        window
            .set_size(LogicalSize::new(QUICK_LAUNCH_WIDTH, target_height))
            .map_err(|error| format!("Could not resize Quick-Launch: {error}"))?;
    }
    // Opening the bar follows the monitor under the cursor (the user's active
    // monitor). Resizing an already-open bar stays on its current monitor so
    // moving the mouse while an answer streams never teleports the bar.
    let monitor = if use_cursor_monitor {
        app.cursor_position()
            .ok()
            .and_then(|position| {
                app.monitor_from_point(position.x, position.y)
                    .ok()
                    .flatten()
            })
            .or_else(|| app.primary_monitor().ok().flatten())
            .or_else(|| {
                app.available_monitors()
                    .ok()
                    .and_then(|monitors| monitors.into_iter().next())
            })
    } else {
        window
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| app.primary_monitor().ok().flatten())
            .or_else(|| {
                app.available_monitors()
                    .ok()
                    .and_then(|monitors| monitors.into_iter().next())
            })
    };
    let Some(monitor) = monitor else {
        return Ok(());
    };
    let scale = monitor.scale_factor();
    let (width, height) = match logical_height {
        Some(target_height) => (
            (QUICK_LAUNCH_WIDTH * scale).round().max(1.0) as u32,
            (target_height * scale).round().max(1.0) as u32,
        ),
        None => {
            let size = window
                .outer_size()
                .map_err(|error| format!("Could not measure Quick-Launch: {error}"))?;
            (size.width, size.height)
        }
    };
    let monitor_position = monitor.position();
    let monitor_size = monitor.size();
    let (x, y) = clamp_quick_launch_coordinates(
        monitor_position.x,
        monitor_position.y,
        monitor_size.width as i32,
        monitor_size.height as i32,
        width as i32,
        height as i32,
    );
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|error| format!("Could not position Quick-Launch: {error}"))?;
    Ok(())
}

fn show_quick_launch_window(app: &AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(QUICK_LAUNCH_WINDOW_LABEL)
        .ok_or_else(|| "The Quick-Launch window is not available.".to_string())?;
    position_quick_launch(app, &window, None, true)?;
    window
        .show()
        .map_err(|error| format!("Could not show Quick-Launch: {error}"))?;
    let _ = window.set_always_on_top(true);
    let _ = window.set_focus();
    #[cfg(windows)]
    {
        // Windows may refuse foreground focus from a background process; a short
        // always-on-top toggle brings the floating bar forward reliably.
        let _ = window.set_always_on_top(false);
        let _ = window.set_always_on_top(true);
        let _ = window.set_focus();
    }
    let state = app.state::<QuickLaunchState>();
    if let Ok(mut grace) = state.focus_grace_until.lock() {
        *grace = Some(Instant::now() + Duration::from_millis(QUICK_LAUNCH_FOCUS_GRACE_MS));
    }
    let _ = window.emit("proxima:quick-launch-open", ());
    Ok(())
}

fn hide_quick_launch_window(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(QUICK_LAUNCH_WINDOW_LABEL) {
        window
            .hide()
            .map_err(|error| format!("Could not hide Quick-Launch: {error}"))?;
    }
    Ok(())
}

fn quick_launch_should_hide_on_blur(app: &AppHandle) -> bool {
    let state = app.state::<QuickLaunchState>();
    let in_grace = state
        .focus_grace_until
        .lock()
        .ok()
        .and_then(|grace| *grace)
        .map(|until| Instant::now() < until)
        .unwrap_or(false);
    !in_grace
}

#[cfg(desktop)]
fn handle_quick_launch_hotkey(app: &AppHandle) {
    let state = app.state::<QuickLaunchState>();
    if let Ok(mut last) = state.last_trigger.lock() {
        if let Some(previous) = *last {
            if previous.elapsed() < Duration::from_millis(QUICK_LAUNCH_DEBOUNCE_MS) {
                return;
            }
        }
        *last = Some(Instant::now());
    }
    if let Err(error) = show_quick_launch_window(app) {
        eprintln!("Quick-Launch shortcut could not show the floating bar: {error}");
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
    let key = if lowered == "openai" {
        "chatgpt"
    } else {
        lowered.as_str()
    };
    PROVIDERS
        .iter()
        .find(|spec| spec.key == key)
        .ok_or_else(|| {
            "Unsupported provider. Use gemini, claude, chatgpt, copilot, perplexity, or grok."
                .to_string()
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
    fs::create_dir_all(dir)
        .map_err(|error| format!("Could not create the local session folder: {error}"))?;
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
        .map_err(|error| {
            format!(
                "Could not open the local sign-in window for {}: {error}",
                spec.label
            )
        })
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
    let url =
        Url::parse(spec.cookie_url).map_err(|error| format!("Invalid provider URL: {error}"))?;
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
            &format!(
                "Sign in to {} in the local window, then press Done.",
                spec.label
            ),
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
        &format!(
            "Sign in to {} in the window on this device, then press Done.",
            spec.label
        ),
    ))
}

#[tauri::command]
async fn provider_finish_login(
    app: AppHandle,
    provider: String,
) -> Result<ProviderSessionStatus, String> {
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
            return Ok(status_for(
                spec.key,
                "connected",
                "Local session saved on this device.",
            ));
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
            return Ok(status_for(
                spec.key,
                "connected",
                "Local session kept on this device.",
            ));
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
async fn provider_session_status(
    app: AppHandle,
    provider: String,
) -> Result<ProviderSessionStatus, String> {
    let spec = normalize_provider(&provider)?;
    let dir = session_dir(&app, spec.key)?;
    if let Some(window) = app.get_webview_window(&window_label(spec.key)) {
        let (_, has_auth) = cookie_summary(window, spec).await?;
        if has_auth {
            let _ = write_marker(&dir, spec.key, "connected");
            return Ok(status_for(
                spec.key,
                "connected",
                "Signed in locally on this device.",
            ));
        }
        return Ok(status_for(
            spec.key,
            "signing_in",
            &format!(
                "Sign in to {} in the local window, then press Done.",
                spec.label
            ),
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
            _ => status_for(
                spec.key,
                "not_connected",
                "Not connected. Sign in on this device.",
            ),
        });
    }
    Ok(status_for(
        spec.key,
        "not_connected",
        "Not connected. Sign in on this device.",
    ))
}

#[tauri::command]
async fn provider_test_session(
    app: AppHandle,
    provider: String,
) -> Result<ProviderSessionStatus, String> {
    let spec = normalize_provider(&provider)?;
    let dir = session_dir(&app, spec.key)?;
    let label = window_label(spec.key);
    if let Some(window) = app.get_webview_window(&label) {
        let (_, has_auth) = cookie_summary(window.clone(), spec).await?;
        if has_auth {
            write_marker(&dir, spec.key, "connected")?;
            let _ = window.close();
            return Ok(status_for(
                spec.key,
                "connected",
                "Local session is active on this device.",
            ));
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
                    Ok(status_for(
                        spec.key,
                        "connected",
                        "Local session is ready on this device.",
                    ))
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
async fn provider_sign_out(
    app: AppHandle,
    provider: String,
) -> Result<ProviderSessionStatus, String> {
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

#[tauri::command]
fn desktop_quick_launch_show(app: AppHandle) -> Result<(), String> {
    show_quick_launch_window(&app)
}

#[tauri::command]
fn desktop_quick_launch_hide(app: AppHandle) -> Result<(), String> {
    hide_quick_launch_window(&app)
}

#[tauri::command]
fn desktop_quick_launch_resize(app: AppHandle, height: f64) -> Result<(), String> {
    if !height.is_finite() {
        return Err("Quick-Launch height must be a number.".into());
    }
    let Some(window) = app.get_webview_window(QUICK_LAUNCH_WINDOW_LABEL) else {
        return Ok(());
    };
    if !window.is_visible().unwrap_or(false) {
        let clamped = height.clamp(QUICK_LAUNCH_MIN_HEIGHT, QUICK_LAUNCH_MAX_HEIGHT);
        window
            .set_size(LogicalSize::new(QUICK_LAUNCH_WIDTH, clamped))
            .map_err(|error| format!("Could not resize Quick-Launch: {error}"))?;
        return Ok(());
    }
    position_quick_launch(&app, &window, Some(height), false)
}

#[tauri::command]
fn desktop_quick_launch_expand(
    app: AppHandle,
    payload: QuickLaunchExpandPayload,
) -> Result<(), String> {
    let clean = QuickLaunchExpandPayload {
        draft: payload.draft.chars().take(20000).collect(),
        prompt: payload
            .prompt
            .map(|value| value.chars().take(20000).collect()),
        answer: payload
            .answer
            .map(|value| value.chars().take(200000).collect()),
        job_id: payload.job_id.map(|value| value.chars().take(64).collect()),
        badge: payload.badge.map(|value| value.chars().take(120).collect()),
        provider: payload
            .provider
            .map(|value| value.chars().take(80).collect()),
    };
    hide_quick_launch_window(&app)?;
    show_main_window(&app);
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "The main Proxima window is not available.".to_string())?;
    main.emit("proxima:quick-launch-expand", clean)
        .map_err(|error| format!("Could not expand into the chat window: {error}"))?;
    let _ = main.set_focus();
    Ok(())
}

#[tauri::command]
fn desktop_quick_launch_status(
    app: AppHandle,
    state: tauri::State<'_, QuickLaunchState>,
) -> QuickLaunchStatus {
    quick_launch_status_for(&app, &state)
}

#[tauri::command]
fn desktop_set_quick_launch_shortcut(
    app: AppHandle,
    shortcut: String,
    state: tauri::State<'_, QuickLaunchState>,
) -> Result<QuickLaunchStatus, String> {
    let normalized = normalize_quick_launch_shortcut(&shortcut)?;
    let _guard = state
        .registration_lock
        .lock()
        .map_err(|_| "The Quick-Launch shortcut lock was busy.".to_string())?;
    let previous = state
        .shortcut
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_else(|_| QUICK_LAUNCH_DEFAULT_SHORTCUT.to_string());
    #[cfg(desktop)]
    {
        if let Err(error) = register_quick_launch_shortcut(&app, &normalized) {
            let message = match register_quick_launch_shortcut(&app, &previous) {
                Ok(()) => format!("{error} Kept {previous} active."),
                Err(restore) => format!(
                    "{error} Could not restore {previous} either ({restore}). Enter the shortcut again."
                ),
            };
            if let Ok(mut state_error) = state.registration_error.lock() {
                *state_error = Some(message.clone());
            }
            return Err(message);
        }
        if let Err(error) = write_quick_launch_shortcut(&app, &normalized) {
            let message = match register_quick_launch_shortcut(&app, &previous) {
                Ok(()) => format!("{error} Kept {previous} active."),
                Err(restore) => format!(
                    "{error} Could not restore {previous} either ({restore}). Enter the shortcut again."
                ),
            };
            if let Ok(mut state_error) = state.registration_error.lock() {
                *state_error = Some(message.clone());
            }
            return Err(message);
        }
        if let Ok(mut active) = state.shortcut.lock() {
            *active = normalized;
        }
        if let Ok(mut state_error) = state.registration_error.lock() {
            *state_error = None;
        }
        return Ok(quick_launch_status_for(&app, &state));
    }
    #[cfg(not(desktop))]
    {
        let _ = (&app, normalized, previous);
        Err("Quick-Launch is available in the desktop app.".to_string())
    }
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
    let allowed = [
        ".pptx", ".stl", ".scad", ".md", ".txt", ".png", ".svg", ".json",
    ];
    if !allowed.iter().any(|ext| lower.ends_with(ext)) {
        return Err("That file type cannot be saved to Downloads.".into());
    }
    Ok(base.to_string())
}

#[tauri::command]
fn desktop_save_download(
    app: AppHandle,
    filename: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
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
    spawned
        .map(|_| ())
        .map_err(|error| format!("Could not open {name}: {error}"))
}

fn appdata_root(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not find the local AppData directory: {error}"))?;
    Ok(base.join("proxima"))
}

fn directory_usage(dir: &Path, depth: usize, state: &mut (u64, u64, u64)) {
    if depth > 24 {
        return;
    }
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(_) => continue,
        };
        // Never follow symlinks or junctions while measuring disk usage.
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        if file_type.is_dir() {
            state.2 += 1;
            directory_usage(&path, depth + 1, state);
        } else if file_type.is_file() {
            state.1 += 1;
            if let Ok(meta) = entry.metadata() {
                state.0 = state.0.saturating_add(meta.len());
            }
        }
    }
}

fn path_usage(dir: &Path) -> (u64, u64, u64) {
    let mut state = (0u64, 0u64, 0u64);
    if dir.is_dir() {
        directory_usage(dir, 0, &mut state);
    }
    state
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppDataUsage {
    total_bytes: u64,
    file_count: u64,
    folder_count: u64,
    sessions_bytes: u64,
    skills_bytes: u64,
    cache_bytes: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CacheClearResult {
    removed_bytes: u64,
    removed_files: u64,
    existed: bool,
}

#[tauri::command]
async fn desktop_appdata_usage(app: AppHandle) -> Result<AppDataUsage, String> {
    let root = appdata_root(&app)?;
    let (total_bytes, file_count, folder_count) = path_usage(&root);
    Ok(AppDataUsage {
        total_bytes,
        file_count,
        folder_count,
        sessions_bytes: path_usage(&root.join("sessions")).0,
        skills_bytes: path_usage(&root.join("skills")).0,
        cache_bytes: path_usage(&root.join("cache")).0,
    })
}

#[tauri::command]
async fn desktop_open_appdata_folder(app: AppHandle) -> Result<(), String> {
    let root = appdata_root(&app)?;
    fs::create_dir_all(&root)
        .map_err(|error| format!("Could not prepare the local AppData folder: {error}"))?;
    #[cfg(target_os = "windows")]
    let spawned = Command::new("explorer").arg(&root).spawn();
    #[cfg(target_os = "macos")]
    let spawned = Command::new("open").arg(&root).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawned = Command::new("xdg-open").arg(&root).spawn();
    spawned
        .map(|_| ())
        .map_err(|error| format!("Could not open the local AppData folder: {error}"))
}

#[derive(Debug, Deserialize)]
struct MissionOutputFile {
    name: String,
    bytes: Vec<u8>,
}

fn safe_mission_output_dir(app: &AppHandle, mission_id: &str) -> Result<PathBuf, String> {
    let cleaned = mission_id.trim();
    if cleaned.is_empty()
        || cleaned.len() > 80
        || !cleaned
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
    {
        return Err("That mission folder name is not allowed.".into());
    }
    let root = appdata_root(app)?.join("outputs");
    Ok(root.join(cleaned))
}

fn safe_mission_output_filename(raw: &str) -> Result<String, String> {
    let base = raw.replace('\\', "/");
    let base = base.rsplit('/').next().unwrap_or("").trim();
    if base.is_empty()
        || base.len() > 160
        || base.contains("..")
        || base.starts_with('.')
        || base.ends_with('.')
        || base
            .chars()
            .any(|ch| ch.is_control() || !(ch.is_ascii_alphanumeric() || " ._-()+&=,".contains(ch)))
    {
        return Err("That output file name is not allowed.".into());
    }
    let lower = base.to_ascii_lowercase();
    let allowed = [
        ".pptx",
        ".stl",
        ".scad",
        ".md",
        ".txt",
        ".html",
        ".htm",
        ".css",
        ".js",
        ".mjs",
        ".json",
        ".py",
        ".ts",
        ".tsx",
        ".jsx",
        ".rs",
        ".go",
        ".java",
        ".c",
        ".cpp",
        ".h",
        ".cs",
        ".rb",
        ".php",
        ".sql",
        ".yaml",
        ".yml",
        ".sh",
        ".svg",
        ".png",
        ".csv",
        ".pdf",
        ".docx",
        ".rtf",
        ".zip",
        ".webmanifest",
        ".xml",
    ];
    if !allowed.iter().any(|ext| lower.ends_with(ext)) {
        return Err("That output file type is not allowed.".into());
    }
    Ok(base.to_string())
}

#[tauri::command]
fn desktop_prepare_mission_output_folder(
    app: AppHandle,
    mission_id: String,
    files: Vec<MissionOutputFile>,
) -> Result<String, String> {
    let dir = safe_mission_output_dir(&app, &mission_id)?;
    fs::create_dir_all(&dir)
        .map_err(|error| format!("Could not prepare the mission output folder: {error}"))?;
    let mut total_bytes: usize = 0;
    for file in files {
        let name = safe_mission_output_filename(&file.name)?;
        if file.bytes.len() > 64 * 1024 * 1024 {
            return Err(format!(
                "{name} is too large for the mission output folder."
            ));
        }
        total_bytes = total_bytes.saturating_add(file.bytes.len());
        if total_bytes > 128 * 1024 * 1024 {
            return Err("The mission outputs are too large for one folder.".into());
        }
        fs::write(dir.join(&name), file.bytes)
            .map_err(|error| format!("Could not write {name}: {error}"))?;
    }
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
fn desktop_open_output_folder(app: AppHandle, mission_id: String) -> Result<(), String> {
    let dir = safe_mission_output_dir(&app, &mission_id)?;
    fs::create_dir_all(&dir)
        .map_err(|error| format!("Could not prepare the mission output folder: {error}"))?;
    #[cfg(target_os = "windows")]
    let spawned = Command::new("explorer").arg(&dir).spawn();
    #[cfg(target_os = "macos")]
    let spawned = Command::new("open").arg(&dir).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawned = Command::new("xdg-open").arg(&dir).spawn();
    spawned
        .map(|_| ())
        .map_err(|error| format!("Could not open the mission output folder: {error}"))
}

#[tauri::command]
fn desktop_revert_mission_output_folder(app: AppHandle, mission_id: String) -> Result<(), String> {
    let dir = safe_mission_output_dir(&app, &mission_id)?;
    if !dir.exists() {
        return Ok(());
    }
    let root = appdata_root(&app)?.join("outputs");
    if !dir.starts_with(&root) {
        return Err("That mission folder is outside the outputs folder.".into());
    }
    fs::remove_dir_all(&dir)
        .map_err(|error| format!("Could not remove the mission output folder: {error}"))
}

#[tauri::command]
async fn desktop_clear_cache(app: AppHandle) -> Result<CacheClearResult, String> {
    let root = appdata_root(&app)?;
    let cache_dir = root.join("cache");
    if !cache_dir.is_dir() {
        return Ok(CacheClearResult {
            removed_bytes: 0,
            removed_files: 0,
            existed: false,
        });
    }
    let (removed_bytes, removed_files, _) = path_usage(&cache_dir);
    fs::remove_dir_all(&cache_dir)
        .map_err(|error| format!("Could not clear the local cache folder: {error}"))?;
    Ok(CacheClearResult {
        removed_bytes,
        removed_files,
        existed: true,
    })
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

#[tauri::command]
fn desktop_set_context_buffer_status(
    enabled: bool,
    state: tauri::State<'_, DesktopShellState>,
    tray: tauri::State<'_, TrayMenuState>,
    app: AppHandle,
) -> Result<(), String> {
    state
        .context_buffer_enabled
        .store(enabled, Ordering::Relaxed);
    tray.context_buffer_status
        .set_text(tray_context_buffer_label(enabled))
        .map_err(|error| error.to_string())?;
    if let Some(tray_icon) = app.tray_by_id("main-tray") {
        let _ = tray_icon.set_tooltip(Some(tray_tooltip_label(enabled)));
    }
    let _ = app.emit(
        "proxima:context-buffer-status",
        ContextBufferIndicator { enabled },
    );
    Ok(())
}

#[tauri::command]
fn desktop_context_buffer_status(state: tauri::State<'_, DesktopShellState>) -> bool {
    state.context_buffer_enabled.load(Ordering::Relaxed)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DesktopShellState::default())
        .manage(QuickLaunchState::default())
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
                app.handle().plugin(
                    tauri_plugin_global_shortcut::Builder::new()
                        .with_handler(|app, _shortcut, event| {
                            if event.state == ShortcutState::Pressed {
                                handle_quick_launch_hotkey(app);
                            }
                        })
                        .build(),
                )?;
                let (initial_shortcut, config_error) = read_quick_launch_shortcut(app.handle());
                let combined_error = match (
                    config_error,
                    register_quick_launch_shortcut(app.handle(), &initial_shortcut).err(),
                ) {
                    (Some(config), Some(register)) => Some(format!("{config} {register}")),
                    (Some(config), None) => Some(config),
                    (None, Some(register)) => Some(register),
                    (None, None) => None,
                };
                {
                    let state = app.state::<QuickLaunchState>();
                    if let Ok(mut shortcut) = state.shortcut.lock() {
                        *shortcut = initial_shortcut;
                    }
                    if let Ok(mut error) = state.registration_error.lock() {
                        *error = combined_error.clone();
                    }
                    if let Some(message) = combined_error {
                        eprintln!("Quick-Launch shortcut notice: {message}");
                    }
                }
                let open_item = MenuItem::with_id(app, "open", "Open Proxima", true, None::<&str>)?;
                let new_chat_item =
                    MenuItem::with_id(app, "new_chat", "New Chat", true, None::<&str>)?;
                let quick_launch_item =
                    MenuItem::with_id(app, "quick_launch", "Quick-Launch", true, None::<&str>)?;
                let connection_item = MenuItem::with_id(
                    app,
                    "connection_status",
                    tray_status_label(false),
                    false,
                    None::<&str>,
                )?;
                let context_buffer_item = MenuItem::with_id(
                    app,
                    "context_buffer_status",
                    tray_context_buffer_label(false),
                    false,
                    None::<&str>,
                )?;
                let separator = PredefinedMenuItem::separator(app)?;
                let quit_item = MenuItem::with_id(app, "quit", "Quit Proxima", true, None::<&str>)?;
                let tray_menu = Menu::with_items(
                    app,
                    &[
                        &open_item,
                        &new_chat_item,
                        &quick_launch_item,
                        &connection_item,
                        &context_buffer_item,
                        &separator,
                        &quit_item,
                    ],
                )?;
                app.manage(TrayMenuState {
                    connection_status: connection_item,
                    context_buffer_status: context_buffer_item,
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
                        "quick_launch" => {
                            let _ = show_quick_launch_window(app);
                        }
                        "quit" => {
                            let _ = app.emit("proxima:app-quit", ());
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
            if window.label() == QUICK_LAUNCH_WINDOW_LABEL {
                // Alt+F4 or a platform close request must hide the reusable bar,
                // never destroy it: the next shortcut still needs the window.
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                    return;
                }
                if let WindowEvent::Focused(false) = event {
                    if quick_launch_should_hide_on_blur(window.app_handle()) {
                        let _ = window.hide();
                    }
                }
                return;
            }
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
            desktop_quick_launch_show,
            desktop_quick_launch_hide,
            desktop_quick_launch_resize,
            desktop_quick_launch_expand,
            desktop_quick_launch_status,
            desktop_set_quick_launch_shortcut,
            desktop_set_tray_status,
            desktop_set_context_buffer_status,
            desktop_context_buffer_status,
            desktop_save_download,
            desktop_open_download,
            desktop_appdata_usage,
            desktop_open_appdata_folder,
            desktop_clear_cache,
            desktop_prepare_mission_output_folder,
            desktop_open_output_folder,
            desktop_revert_mission_output_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running Proxima");
}

#[cfg(test)]
mod tests {
    use super::clamp_quick_launch_coordinates;

    #[test]
    fn quick_launch_coordinates_center_inside_the_monitor() {
        assert_eq!(
            clamp_quick_launch_coordinates(0, 0, 1920, 1080, 720, 108),
            (600, 486)
        );
        assert_eq!(
            clamp_quick_launch_coordinates(-1920, 0, 1920, 1080, 720, 108),
            (-1320, 486)
        );
    }

    #[test]
    fn quick_launch_coordinates_clamp_when_the_window_is_too_large() {
        assert_eq!(
            clamp_quick_launch_coordinates(100, 50, 480, 90, 720, 108),
            (100, 50)
        );
        assert_eq!(
            clamp_quick_launch_coordinates(-1280, 0, 640, 60, 720, 108),
            (-1280, 0)
        );
    }
}
