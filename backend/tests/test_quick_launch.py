"""Desktop shell UX: Quick-Launch, tray, native notifications, and clipboard Quick-Ask."""
from __future__ import annotations

import json
import re
from pathlib import Path

import server
from conftest import install_ai

ROOT = Path(__file__).resolve().parents[2]
DESKTOP = ROOT / "desktop"


def _parse_sse(text: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in text.replace("\r\n", "\n").strip().split("\n\n"):
        event = "message"
        data_lines: list[str] = []
        for line in block.split("\n"):
            if not line or line.startswith(":"):
                continue
            field, _, value = line.partition(":")
            value = value[1:] if value.startswith(" ") else value
            if field == "event":
                event = value.strip()
            elif field == "data":
                data_lines.append(value)
        if data_lines:
            events.append((event, json.loads("\n".join(data_lines))))
    return events


def test_quick_launch_cargo_conf_window_and_vite_entries():
    cargo = (DESKTOP / "src-tauri" / "Cargo.toml").read_text(encoding="utf-8")
    assert 'tauri-plugin-global-shortcut = "2"' in cargo
    cargo_lock = (DESKTOP / "src-tauri" / "Cargo.lock").read_text(encoding="utf-8")
    assert 'name = "tauri-plugin-global-shortcut"' in cargo_lock

    conf = json.loads((DESKTOP / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
    windows = {window["label"]: window for window in conf["app"]["windows"]}
    assert set(windows) == {"main", "quick-launch"}
    quick = windows["quick-launch"]
    assert quick["url"] == "quick.html"
    assert quick["width"] == 720 and quick["height"] == 108
    assert quick["resizable"] is False
    assert quick["decorations"] is False
    assert quick["transparent"] is True
    assert quick["alwaysOnTop"] is True
    assert quick["skipTaskbar"] is True
    assert quick["visible"] is False
    assert quick["center"] is False
    assert quick["shadow"] is False
    assert conf["bundle"]["createUpdaterArtifacts"] is True

    vite = (DESKTOP / "vite.config.js").read_text(encoding="utf-8")
    assert 'main: resolve(rootDir, "index.html")' in vite
    assert 'quick: resolve(rootDir, "quick.html")' in vite
    assert (DESKTOP / "quick.html").is_file()


def test_quick_launch_capability_permissions_are_complete_and_least_privilege():
    capability = json.loads(
        (DESKTOP / "src-tauri" / "capabilities" / "default.json").read_text(encoding="utf-8")
    )
    assert capability["windows"] == ["main", "quick-launch"]
    permissions = capability["permissions"]
    identifiers = {
        permission if isinstance(permission, str) else str(permission.get("identifier", ""))
        for permission in permissions
    }
    for required in (
        "core:default",
        "core:window:allow-show",
        "core:window:allow-hide",
        "core:window:allow-set-focus",
        "core:window:allow-center",
        "core:window:allow-set-position",
        "core:window:allow-set-size",
        "core:window:allow-start-dragging",
        "core:window:allow-outer-size",
        "core:window:allow-is-visible",
        "global-shortcut:default",
        "global-shortcut:allow-register",
        "global-shortcut:allow-unregister",
        "global-shortcut:allow-unregister-all",
        "global-shortcut:allow-is-registered",
        "http:default",
        "updater:default",
        "notification:default",
    ):
        assert required in identifiers, required
    assert "fs:default" not in identifiers
    assert "http:allow-fetch" not in identifiers
    for permission in permissions:
        if isinstance(permission, dict) and str(permission.get("identifier", "")).startswith("fs:"):
            paths = [item.get("path", "") for item in permission.get("allow", [])]
            assert paths and all(path.startswith("$APPDATA/proxima") for path in paths), paths
    description = capability["description"].lower()
    assert "quick-launch" in description
    assert "provider sign-in child windows are not listed" in description
    assert "never receive ipc" in description


def test_rust_quick_launch_shortcut_registration_and_window_commands():
    rust = (DESKTOP / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
    for marker in (
        "use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};",
        "tauri_plugin_global_shortcut::Builder::new()",
        ".with_handler(|app, _shortcut, event|",
        "event.state == ShortcutState::Pressed",
        'const QUICK_LAUNCH_WINDOW_LABEL: &str = "quick-launch";',
        'const QUICK_LAUNCH_DEFAULT_SHORTCUT: &str = "Alt+Space";',
        "fn register_quick_launch_shortcut",
        "manager.is_registered(shortcut)",
        "manager.unregister(shortcut)",
        "manager.unregister_all()",
        "manager.register(shortcut)",
        "quick-launch.json",
        "fn normalize_quick_launch_shortcut",
        "Use a modifier such as Alt, Ctrl, Shift, or Super",
        "fn position_quick_launch",
        "app.cursor_position()",
        "app.monitor_from_point(",
        ".current_monitor()",
        "app.primary_monitor()",
        "position_quick_launch(app, &window, None, true)?;",
        "position_quick_launch(&app, &window, Some(height), false)",
        "PhysicalPosition::new(x, y)",
        "api.prevent_close()",
        "fn show_quick_launch_window",
        "fn quick_launch_should_hide_on_blur",
        "WindowEvent::Focused(false)",
        "window.hide()",
        'window.emit("proxima:quick-launch-open", ())',
        "fn desktop_quick_launch_show",
        "fn desktop_quick_launch_hide",
        "fn desktop_quick_launch_resize",
        "fn desktop_quick_launch_expand",
        "fn desktop_quick_launch_status",
        "fn desktop_set_quick_launch_shortcut",
        'main.emit("proxima:quick-launch-expand", clean)',
        "desktop_quick_launch_show,",
        "desktop_quick_launch_hide,",
        "desktop_quick_launch_resize,",
        "desktop_quick_launch_expand,",
        "desktop_quick_launch_status,",
        "desktop_set_quick_launch_shortcut,",
        "Kept {previous} active.",
        "Could not restore {previous} either",
    ):
        assert marker in rust, marker
    # Registration is duplicate-safe: existing plugin registrations are cleared before register.
    register_fn = rust.split("fn register_quick_launch_shortcut", 1)[1].split("\nfn ", 1)[0]
    assert register_fn.index("is_registered") < register_fn.index("unregister_all") < register_fn.index(".register(shortcut)")
    # Blur dismissal preserves the window (hide, never close/destroy).
    blur_block = rust.split("if window.label() == QUICK_LAUNCH_WINDOW_LABEL", 1)[1].split('if window.label() != "main"', 1)[0]
    assert "Focused(false)" in blur_block
    assert "window.hide()" in blur_block
    assert "window.close()" not in blur_block
    assert "window.destroy()" not in blur_block
    assert "CloseRequested" in blur_block


def test_quick_launch_window_ui_and_streaming_client_contract():
    html = (DESKTOP / "quick.html").read_text(encoding="utf-8")
    for marker in (
        'id="quick-shell"',
        'id="quick-form"',
        'id="quick-input"',
        "maxlength=\"2000\"",
        'placeholder="Ask Proxima anything…"',
        'id="quick-send"',
        'id="quick-answer"',
        'id="quick-route"',
        'id="quick-status"',
        'id="quick-expand"',
        'id="quick-answer-body"',
        "data-tauri-drag-region",
        'src="/src/quick.js"',
        'href="/src/quick.css"',
        "<kbd>Enter</kbd>",
        "<kbd>Tab</kbd>",
        "<kbd>Esc</kbd>",
        'aria-live="polite"',
    ):
        assert marker in html, marker
    ids = re.findall(r'\bid="([^"]+)"', html)
    assert len(ids) == len(set(ids))

    css = (DESKTOP / "src" / "quick.css").read_text(encoding="utf-8")
    for marker in (
        "rgba(13, 16, 21, 0.88)",
        "backdrop-filter: blur(24px) saturate(135%)",
        "--accent: #ff6a3d",
        "border-radius: 18px",
        "background: transparent",
        "@media (prefers-reduced-motion: reduce)",
        "animation: none !important",
        "transition: none !important",
        "max-height: 230px",
        "white-space: pre-wrap",
        ":focus-visible",
    ):
        assert marker in css, marker

    js = (DESKTOP / "src" / "quick.js").read_text(encoding="utf-8")
    for marker in (
        'from "@tauri-apps/api/core"',
        'from "@tauri-apps/api/event"',
        'import { fetch as httpFetch } from "@tauri-apps/plugin-http"',
        'const DRAFT_STORAGE_KEY = "proxima.desktop.quickDraft";',
        '/api/chat',
        '/stream',
        'Accept: "text/event-stream"',
        'headers["X-Proxima-Mode"] = "desktop"',
        'event.key === "Escape"',
        'event.key === "Tab"',
        'event.key === "Enter"',
        'invoke("desktop_quick_launch_hide")',
        'invoke("desktop_quick_launch_resize", { height: target })',
        'invoke("desktop_quick_launch_expand", { payload })',
        'listen("proxima:quick-launch-open"',
        "prefers-reduced-motion: reduce",
        "const STREAM_IDLE_TIMEOUT_MS = 16000;",
        "function readWithTimeout",
        "function consumeSse",
        "function pollJob",
        "function schedulePump",
        "function failAnswer",
        "function expandToMain",
        "localStorage.getItem(DRAFT_STORAGE_KEY)",
        "localStorage.setItem(DRAFT_STORAGE_KEY",
        "setBusyUi(true)",
        "setBusyUi(false)",
    ):
        assert marker in js, marker
    assert "window.close" not in js
    assert "desktop_quick_launch_destroy" not in js


def test_desktop_settings_shortcut_ui_and_main_expand_contract():
    html = (DESKTOP / "index.html").read_text(encoding="utf-8")
    for marker in (
        "Quick-Launch Floating Input Bar",
        'id="desktop-quick-shortcut"',
        'id="desktop-quick-shortcut-save"',
        'id="desktop-quick-shortcut-reset"',
        'id="desktop-quick-shortcut-status"',
        'id="desktop-quick-open"',
        'value="Alt+Space"',
        "Open now",
        '<kbd>Tab</kbd>',
        '<kbd>Esc</kbd>',
        'aria-describedby="desktop-quick-shortcut-hint"',
    ):
        assert marker in html, marker

    js = (DESKTOP / "src" / "main.js").read_text(encoding="utf-8")
    for marker in (
        "desktopQuickShortcut",
        "desktopQuickShortcutSave",
        "desktopQuickShortcutReset",
        "desktopQuickShortcutStatus",
        "desktopQuickOpen",
        "QUICK_LAUNCH_DEFAULT_SHORTCUT",
        'quickShortcut: "Alt+Space"',
        "function quickShortcutLooksValid",
        "function applyQuickLaunchStatus",
        "function loadQuickLaunchStatus",
        "function saveQuickLaunchShortcut",
        "function initQuickLaunchSettings",
        'invoke("desktop_quick_launch_status")',
        'invoke("desktop_set_quick_launch_shortcut", { shortcut: cleaned })',
        'invoke("desktop_quick_launch_show")',
        'listen("proxima:quick-launch-expand"',
        "function handleQuickLaunchExpand",
        "function appendChatAssistantResult",
        "pollChatJob(jobId)",
        "dom.chatInput.focus()",
        "initQuickLaunchSettings();",
    ):
        assert marker in js, marker

    css = (DESKTOP / "src" / "styles.css").read_text(encoding="utf-8")
    for marker in (".quick-launch-card", ".quick-shortcut-row", ".quick-launch-copy", "flex-wrap: wrap"):
        assert marker in css, marker


def test_quick_launch_docs_and_production_scan_surface():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for marker in (
        "Quick-Launch Floating Input Bar",
        "Alt+Space",
        "tauri-plugin-global-shortcut",
        "/api/chat/{job_id}/stream",
        "text/event-stream",
        "proxima.desktop.quickDraft",
        "Open now",
    ):
        assert marker in readme, marker
    security = (ROOT / "backend" / "tests" / "test_security.py").read_text(encoding="utf-8")
    assert 'ROOT / "desktop" / "quick.html"' in security
    assert 'ROOT / "desktop" / "src" / "quick.js"' in security
    assert 'ROOT / "desktop" / "src" / "quick.css"' in security


def test_chat_stream_endpoint_streams_status_meta_deltas_and_done(client, monkeypatch):
    monkeypatch.setattr(server, "CHAT_SSE_CHUNK_DELAY", 0)
    reply = "## Short answer\n\nAlt+Space opens the quick bar cleanly."
    install_ai(monkeypatch, (reply, "ollama"))
    job = client.post("/api/chat", json={"message": "Explain the quick bar."}).json()

    with client.stream("GET", f"/api/chat/{job['job_id']}/stream") as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        assert "no-cache" in response.headers["cache-control"]
        assert response.headers["x-accel-buffering"] == "no"
        assert response.headers["x-content-type-options"] == "nosniff"
        body = "".join(response.iter_text())

    events = _parse_sse(body)
    names = [name for name, _ in events]
    assert "status" in names
    assert "meta" in names
    assert "delta" in names
    assert "done" in names
    assert names.index("status") < names.index("meta") < names.index("delta") < names.index("done")
    statuses = [data["status"] for name, data in events if name == "status"]
    assert statuses and statuses[-1] == "done"
    assert set(statuses) <= {"queued", "running", "done", "error", "cancelled"}
    deltas = "".join(data["text"] for name, data in events if name == "delta")
    assert deltas == reply
    assert len([name for name, _ in events if name == "delta"]) >= 2
    meta = next(data for name, data in events if name == "meta")
    assert meta["badge"] == "OLLAMA"
    assert meta["provider"] == "ollama"
    assert meta["route"] == "chat"
    assert meta["characters"] == len(reply)
    done = next(data for name, data in events if name == "done")
    assert done == {"job_id": job["job_id"], "characters": len(reply)}


def test_chat_stream_emits_keepalive_while_job_runs(client, monkeypatch):
    import asyncio

    import local_ai

    async def slow(prompt, skill=None, *, expect_json=False, system=None):
        await asyncio.sleep(0.35)
        return local_ai.AIResult(text="Slow but steady answer.", provider="ollama")

    monkeypatch.setattr(server, "CHAT_SSE_CHUNK_DELAY", 0)
    monkeypatch.setattr(server, "CHAT_SSE_POLL_INTERVAL", 0.02)
    monkeypatch.setattr(server, "CHAT_SSE_KEEPALIVE_SECONDS", 0.05)
    install_ai(monkeypatch, slow)
    job = client.post("/api/chat", json={"message": "Take your time."}).json()
    with client.stream("GET", f"/api/chat/{job['job_id']}/stream") as response:
        assert response.status_code == 200
        body = "".join(response.iter_text())
    assert ": keepalive" in body
    events = _parse_sse(body)
    assert "done" in [name for name, _ in events]
    reply = "".join(data["text"] for name, data in events if name == "delta")
    assert reply == "Slow but steady answer."


def test_chat_stream_endpoint_unknown_job_and_error_events(client, monkeypatch):
    assert client.get("/api/chat/doesnotexist/stream").status_code == 404

    import local_ai

    monkeypatch.setattr(server, "CHAT_SSE_CHUNK_DELAY", 0)
    install_ai(monkeypatch, local_ai.AIUnavailable("AI is unavailable. Ollama: not reachable."))
    job = client.post("/api/chat", json={"message": "Explain rainbows briefly."}).json()
    with client.stream("GET", f"/api/chat/{job['job_id']}/stream") as response:
        assert response.status_code == 200
        body = "".join(response.iter_text())
    events = _parse_sse(body)
    names = [name for name, _ in events]
    assert "error" in names
    assert "delta" not in names
    assert "done" not in names
    error = next(data for name, data in events if name == "error")
    assert "AI is unavailable" in error["message"]


def test_desktop_tray_notifications_and_clipboard_quick_ask_contract():
    """Tray mode, native notifications, and clipboard/screenshot Quick-Ask stay wired."""
    rust = (DESKTOP / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
    js = (DESKTOP / "src" / "main.js").read_text(encoding="utf-8")
    html = (DESKTOP / "index.html").read_text(encoding="utf-8")
    for marker in (
        "tauri_plugin_notification::init()",
        'TrayIconBuilder::with_id("main-tray")',
        "Open Proxima",
        "New Chat",
        "Quit Proxima",
        "Connection: Connected",
        "Connection: Offline",
        "desktop_set_minimize_to_tray",
        "desktop_set_tray_status",
        "proxima:new-chat",
    ):
        assert marker in rust, marker
    for marker in (
        "@tauri-apps/plugin-notification",
        "isPermissionGranted",
        "requestPermission",
        "sendNotification",
        "onNotificationAction",
        "MINIMIZE_TRAY_STORAGE_KEY",
        "proxima.desktop.minimizeToTray",
        "desktop_set_minimize_to_tray",
        "desktop_set_tray_status",
        "function quickAskClipboard()",
        "navigator.clipboard",
        "screenshot-${stamp}",
        "quickAskClipboard();",
        'dom.chatPaste.addEventListener("click", quickAskClipboard)',
    ):
        assert marker in js, marker
    for marker in (
        "Tray, notifications &amp; Quick-Launch",
        'id="desktop-minimize-tray"',
        'id="desktop-tray-status"',
        'id="chat-paste"',
        'id="chat-paste-status"',
        "Paste an image or text from the clipboard (Ctrl+Shift+V)",
    ):
        assert marker in html, marker
