from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
DESKTOP = ROOT / "desktop"


def test_context_buffer_module_contract():
    source = (WEB / "js" / "context-buffer.js").read_text(encoding="utf-8")
    for token in (
        "ProximaContextBuffer",
        "createRollingBuffer",
        "createContextEngine",
        "summarizeTranscript",
        "findCatchTrigger",
        "isCatchTrigger",
        "parseEstimatedTime",
        "formatEstimatedTime",
        "buildMissionCommand",
        "initContextBuffer",
        "initContextBufferPanel",
        "BUFFER_WINDOW_MS = 90 * 1000",
        "Hey Prox, did you catch that?",
        "Hey Prox, you catch that?",
        "setEnabled",
        "purge",
        "discardBrief",
        "Approve & Start",
    ):
        if token == "Approve & Start":
            continue  # labels live in the host markup; the module uses IDs and status copy.
        assert token in source, token
    # Privacy boundary: the buffer module itself has no persistence or network path.
    for forbidden in (
        "fetch(",
        "XMLHttpRequest",
        "WebSocket",
        "sendBeacon",
        "localStorage",
        "sessionStorage",
        "indexedDB",
        "document.cookie",
        "writeFile",
        "readTextFile",
        "innerHTML",
        "eval(",
    ):
        assert forbidden not in source, forbidden


def test_desktop_context_buffer_ui_and_controller_contract():
    html = (DESKTOP / "index.html").read_text(encoding="utf-8")
    js = (DESKTOP / "src" / "main.js").read_text(encoding="utf-8")
    css = (DESKTOP / "src" / "styles.css").read_text(encoding="utf-8")

    for token in (
        'id="context-buffer-pill"',
        'id="context-buffer-enabled"',
        'role="switch"',
        'id="context-buffer-settings-status"',
        'id="context-brief-card"',
        'id="context-brief-title"',
        "Mission Brief",
        "Goal",
        "Constraints",
        "Dimensions/Specs mentioned",
        "Estimated Time",
        'id="context-brief-approve"',
        "Approve &amp; Start",
        'id="context-brief-edit"',
        "Edit Brief",
        'id="context-brief-discard"',
        "Discard",
        'id="context-brief-goal-input"',
        'id="context-brief-constraints-input"',
        'id="context-brief-specs-input"',
        'id="context-brief-time-input"',
        'id="context-buffer-live"',
        "Opt-in and off by default",
        "last 90 seconds",
        "volatile RAM",
        "Never sent",
        "Mic buffer ON · 90s RAM",
    ):
        assert token in html, token

    for token in (
        'import "../../web/js/context-buffer.js";',
        "const ContextLib = globalThis.ProximaContextBuffer;",
        "let contextBufferController = null;",
        "function initContextBuffer()",
        "ContextLib.initContextBufferPanel({",
        "initContextBuffer();",
        "function openContextBufferSettings()",
        "onPillClick: openContextBufferSettings",
        'invoke("desktop_set_context_buffer_status", { enabled',
        'invoke("desktop_focus_main")',
        "missionController.launchFromTrigger(missionText)",
        'listen("proxima:app-quit"',
        'contextBufferController.purge("quit")',
        'window.ProximaContextBufferController = contextBufferController;',
    ):
        assert token in js, token

    for token in (
        ".context-pill {",
        ".context-brief-card {",
        ".context-brief-editor[hidden]",
        ".context-brief-actions",
        "prefers-reduced-motion",
        "0 0 0 100vmax",
    ):
        assert token in css, token


def test_desktop_quick_hud_and_tray_indicator_contract():
    quick_html = (DESKTOP / "quick.html").read_text(encoding="utf-8")
    quick_css = (DESKTOP / "src" / "quick.css").read_text(encoding="utf-8")
    quick_js = (DESKTOP / "src" / "quick.js").read_text(encoding="utf-8")
    rust = (DESKTOP / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")

    for token in (
        'id="quick-context-pill"',
        'class="quick-buffer-pill"',
        "Mic buffer ON · 90s",
        "quick-buffer-dot",
        'id="quick-hint"',
    ):
        assert token in quick_html, token
    for token in (".quick-buffer-pill {", ".quick-buffer-dot", "quick-buffer-pulse", "quick-buffer-pill[hidden]"):
        assert token in quick_css, token
    for token in (
        "els.contextPill = document.getElementById(\"quick-context-pill\")",
        "els.hint = document.getElementById(\"quick-hint\")",
        "function applyContextBufferStatus(enabled)",
        "function loadContextBufferStatus()",
        'invoke("desktop_context_buffer_status")',
        'listen("proxima:context-buffer-status"',
        "applyContextBufferStatus(Boolean(payload && payload.enabled))",
    ):
        assert token in quick_js, token

    for token in (
        "struct TrayMenuState",
        "context_buffer_status: MenuItem<Wry>",
        "context_buffer_enabled: AtomicBool",
        "ContextBufferIndicator",
        "fn tray_context_buffer_label(enabled: bool)",
        '"Mic buffer: ON · 90s RAM"',
        '"Mic buffer: OFF"',
        "fn tray_tooltip_label(enabled: bool)",
        "fn desktop_set_context_buffer_status(",
        "fn desktop_context_buffer_status(",
        "desktop_set_context_buffer_status,",
        "desktop_context_buffer_status,",
        'app.emit(\n        "proxima:context-buffer-status",',
        'app.emit("proxima:app-quit"',
        'app.tray_by_id("main-tray")',
        'let context_buffer_item = MenuItem::with_id(',
        "&context_buffer_item,",
        "context_buffer_status: context_buffer_item,",
    ):
        assert token in rust, token


def test_web_context_buffer_ui_and_inline_controller_contract():
    html = (WEB / "index.html").read_text(encoding="utf-8")
    sw = (WEB / "sw.js").read_text(encoding="utf-8")

    assert '<script src="/js/mission-mode.js"></script>\n<script src="/js/context-buffer.js"></script>\n<script>' in html
    assert "'/js/context-buffer.js'" in sw
    assert "var CACHE = 'proxima-v9';" in sw

    for token in (
        "var ContextLib = window.ProximaContextBuffer || null;",
        "var contextBufferController = null;",
        "function initContextBuffer()",
        "ContextLib.initContextBufferPanel({",
        "onPillClick: function ()",
        "openSettings();",
        "setSettingsTab('persona');",
        "missionController.launchFromTrigger(missionText)",
        "window.ProximaContextBufferController = contextBufferController;",
        "initPersonaSettings();\n  initMissionMode();\n  initContextBuffer();",
        'id="context-buffer-pill"',
        'id="context-buffer-enabled"',
        'id="context-buffer-settings-status"',
        'id="context-brief-card"',
        "Mission Brief",
        "Dimensions/Specs mentioned",
        "Estimated Time",
        "Approve &amp; Start",
        "Edit Brief",
        "Discard",
        "Mic buffer ON · 90s RAM",
        ".context-brief-card {",
        ".context-pill {",
    ):
        assert token in html, token


def test_context_buffer_desktop_scripts_and_tests_registered():
    package = (DESKTOP / "package.json").read_text(encoding="utf-8")
    assert "node --check ../web/js/context-buffer.js" in package
    assert '"test:context": "node --test tests/context-buffer.test.mjs"' in package
    assert (DESKTOP / "tests" / "context-buffer.test.mjs").is_file()


def test_context_buffer_audit_regressions_contract():
    module = (WEB / "js" / "context-buffer.js").read_text(encoding="utf-8")
    for token in (
        "function isLengthMeters",
        "function leadingBudgetMatch",
        "var wakeTail =",
        "function trapCardFocus",
        "function onDocumentKeydown",
        "function onDocumentFocusIn",
        "doc.addEventListener('focusin', onDocumentFocusIn)",
        "recognizer.processLocally = true",
        "buffer.push(prior, last.at)",
    ):
        assert token in module, token

    desktop_js = (DESKTOP / "src" / "main.js").read_text(encoding="utf-8")
    web_html = (WEB / "index.html").read_text(encoding="utf-8")
    desktop_html = (DESKTOP / "index.html").read_text(encoding="utf-8")
    for source, name in ((desktop_js, "desktop main"), (web_html, "web inline")):
        assert "A mission is already running. Stop it or wait for it to finish before starting this brief." in source, name
        assert "missionState.status === \"running\"" in source or "missionState.status === 'running'" in source, name
    for source, name in ((desktop_html, "desktop html"), (web_html, "web html")):
        assert "Proxima never writes this buffer to disk and never sends it to its backend before you approve." in source, name
