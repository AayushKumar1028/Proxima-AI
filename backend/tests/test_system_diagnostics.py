import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
DESKTOP = ROOT / "desktop"
INDEX = DESKTOP / "index.html"
MAIN_JS = DESKTOP / "src" / "main.js"
DIAGNOSTICS_JS = DESKTOP / "src" / "diagnostics.js"
STYLES = DESKTOP / "src" / "styles.css"
LIB_RS = DESKTOP / "src-tauri" / "src" / "lib.rs"
README = ROOT / "README.md"


def test_desktop_system_tab_markup():
    html = INDEX.read_text(encoding="utf-8")
    assert 'id="settings-tab-about"' in html
    assert 'data-settings-tab="about"' in html
    assert 'id="settings-pane-about"' in html
    assert ">System</button>" in html
    assert "About / System" not in html
    assert "System Diagnostics &amp; Health Check" in html
    assert 'id="system-diagnostics"' in html
    assert 'id="system-diagnostics-refresh"' in html

    for marker in (
        "App version &amp; update check",
        "Local AppData disk usage",
        "OpenSCAD WASM engine readiness",
        "PptxGenJS readiness",
        "Active backend connection",
        "Local AI sessions per provider",
    ):
        assert marker in html, marker

    for marker in (
        'id="diag-version"',
        'id="diag-version-state"',
        'id="diag-version-value"',
        'id="diag-version-detail"',
        'id="diag-appdata"',
        'id="diag-appdata-state"',
        'id="diag-appdata-value"',
        'id="diag-appdata-detail"',
        'id="diag-openscad"',
        'id="diag-openscad-state"',
        'id="diag-openscad-value"',
        'id="diag-openscad-detail"',
        'id="diag-pptx"',
        'id="diag-pptx-state"',
        'id="diag-pptx-value"',
        'id="diag-pptx-detail"',
        'id="diag-backend"',
        'id="diag-backend-state"',
        'id="diag-backend-value"',
        'id="diag-backend-detail"',
        'id="diag-providers"',
        'id="diag-providers-state"',
        'id="diag-providers-value"',
        'id="diag-providers-detail"',
        'id="diag-providers-list"',
    ):
        assert marker in html, marker

    for button_id, label in (
        ("system-clear-cache", "Clear Cache"),
        ("system-reset-connection", "Reset Failed Connection"),
        ("system-open-appdata", "Open AppData Folder"),
        ("system-copy-report", "Copy Redacted Debug Report"),
    ):
        assert f'id="{button_id}"' in html
        assert f">{label}</button>" in html
    assert 'id="system-action-status"' in html
    assert 'aria-live="polite"' in html

    # Existing updater controls and IDs stay intact for older tests.
    assert 'id="about-current-version"' in html
    assert 'id="about-check-updates"' in html
    assert 'id="about-update-status"' in html


def test_desktop_diagnostics_js_wiring():
    js = MAIN_JS.read_text(encoding="utf-8")
    for marker in (
        'from "./diagnostics.js"',
        "buildDebugReport",
        "redactDiagnosticText",
        "desktop_appdata_usage",
        "desktop_open_appdata_folder",
        "desktop_clear_cache",
        "startSystemDiagnostics",
        "stopSystemDiagnostics",
        "renderSystemDiagnostics",
        "refreshSystemDiagnostics",
        "clearDiagnosticsCache",
        "resetFailedConnection",
        "openAppDataFolder",
        "copyDebugReport",
        "buildDiagnosticsSnapshot",
        "CHAT_CACHE_STORAGE_KEY",
        "compileLocalStl",
        "workerFactory: () => new OpenScadWorker()",
        "loadPptxGenJS",
        "addSlide",
        "provider_session_status",
        "LOCAL_LOGIN_PROVIDERS",
        "setInterval(diagnosticsTick, 5000)",
        'target === "about"',
        "Copied!",
        "HOME LAN",
        "LOCAL ONLY",
    ):
        assert marker in js, marker

    # The System tab timer must stop when settings closes or another tab opens.
    assert 'if (target === "about") startSystemDiagnostics();\n  else stopSystemDiagnostics();' in js
    assert js.count("stopSystemDiagnostics();") >= 4


def test_desktop_diagnostics_styles_and_accessibility():
    css = STYLES.read_text(encoding="utf-8")
    for marker in (
        ".diag-panel",
        ".diag-list",
        ".diag-row",
        '.diag-row[data-state="ok"] .diag-dot',
        '.diag-row[data-state="working"] .diag-dot',
        ".diag-provider",
        ".diag-actions",
        ".diag-copy-btn",
        "@media (max-width: 600px)",
        "@media (prefers-reduced-motion: reduce)",
        "diag-pulse",
    ):
        assert marker in css, marker


def test_desktop_rust_diagnostics_commands():
    rust = LIB_RS.read_text(encoding="utf-8")
    for marker in (
        "fn appdata_root(app: &AppHandle) -> Result<PathBuf, String>",
        "fn directory_usage(dir: &Path, depth: usize, state: &mut (u64, u64, u64))",
        "if file_type.is_symlink()",
        "if depth > 24",
        "struct AppDataUsage",
        "struct CacheClearResult",
        '#[serde(rename_all = "camelCase")]',
        "fn desktop_appdata_usage(app: AppHandle) -> Result<AppDataUsage, String>",
        "fn desktop_open_appdata_folder(app: AppHandle) -> Result<(), String>",
        "fn desktop_clear_cache(app: AppHandle) -> Result<CacheClearResult, String>",
        'sessions_bytes: path_usage(&root.join("sessions")).0',
        'skills_bytes: path_usage(&root.join("skills")).0',
        'cache_bytes: path_usage(&root.join("cache")).0',
        'let cache_dir = root.join("cache");',
        'Command::new("explorer").arg(&root).spawn()',
        'Command::new("open").arg(&root).spawn()',
        'Command::new("xdg-open").arg(&root).spawn()',
        "desktop_appdata_usage,\n            desktop_open_appdata_folder,\n            desktop_clear_cache",
    ):
        assert marker in rust, marker

    # Clear Cache must only remove the cache subfolder, never the AppData root.
    start = rust.index("fn desktop_clear_cache(")
    end = rust.index("#[tauri::command]", start)
    clear_body = rust[start:end]
    assert "remove_dir_all(&cache_dir)" in clear_body
    assert "remove_dir_all(&root)" not in clear_body


def test_diagnostics_redaction_and_report_module():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node is needed to run the diagnostics.js smoke test")
    script = r"""
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const mod = await import(pathToFileURL(process.argv[1]).href);
const { formatDiagnosticBytes, redactDiagnosticText, buildDebugReport, diagnosticStatusLabel } = mod;

assert.equal(formatDiagnosticBytes(0), "0 B");
assert.equal(formatDiagnosticBytes(1536), "1.5 KB");
assert.equal(formatDiagnosticBytes(11 * 1024 * 1024), "11.0 MB");
assert.equal(diagnosticStatusLabel("ok"), "Ready");
assert.equal(diagnosticStatusLabel("update"), "Update available");

const sample = [
  "Authorization: Bearer sk-proj-1234567890abcdefghijklmnop",
  "Cookie: session=abc123; csrftoken=xyz987",
  "X-Api-Key: super-secret-header-value",
  "url=http://192.168.1.50:8000/api/health?token=topsecret",
  "token=ghp_abcdefghijklmnopqrstuvwxyz0123456789",
  "GITHUB_TOKEN=supersecrettokenvalue1234567890",
  "api_key=sk-ant-api03-1234567890abcdefghijklmnop",
  "user alice@example.com from 192.168.1.42 (aa:bb:cc:dd:ee:ff)",
  "C:\\Users\\Alice\\My Projects\\secret.txt · note",
  "folder /Users/alice/Library/Application Support/Proxima",
  "/home/alice/.proxima/providers.json",
  'quoted "C:\\Users\\Alice\\My Documents\\file.txt" done',
  'POST /api/chat body={"api_key":"secret-value","cookie":"sid=abc"}',
  "proxy failed header Authorization: Basic dXNlcjpwYXNz",
  "request failed Cookie: session=abc123; csrftoken=xyz987",
  "cookies session=def456; csrftoken=uvw789",
  'body {"key":"abc123secret","api_key":"othersecret"}',
  "open /mnt/c/Users/Alice/AppData/proxima/skills/x.md",
  "session=ghijk111; csrftoken=lmnop222",
  "Normal: PptxGenJS Ready · HOME LAN · Latency 14 ms",
].join("\n");

const redacted = redactDiagnosticText(sample);
for (const leak of [
  "sk-proj",
  "sk-ant",
  "ghp_",
  "supersecrettoken",
  "topsecret",
  "abc123",
  "xyz987",
  "super-secret",
  "alice",
  "Alice",
  "alice@example.com",
  "192.168.1.50",
  "192.168.1.42",
  "aa:bb:cc:dd:ee:ff",
  "secret.txt",
  "providers.json",
  "secret-value",
  "dXNlcjpwYXNz",
  "def456",
  "uvw789",
  "abc123secret",
  "othersecret",
  "ghijk111",
  "lmnop222",
]) {
  assert.equal(redacted.includes(leak), false, "leak: " + leak);
}
assert.ok(redacted.includes("Normal: PptxGenJS Ready · HOME LAN · Latency 14 ms"));
assert.ok(redacted.includes("<url>"));
assert.ok(redacted.includes("<email>"));
assert.ok(redacted.includes("<ip>"));
assert.ok(redacted.includes("<path>"));

const report = buildDebugReport({
  generatedAt: "2026-12-23T12:00:00.000Z",
  app: { version: "1.3.0", runtime: "Tauri desktop", platform: "linux" },
  update: { status: "ok", statusLabel: "Up to date", detail: "You are on the latest version." },
  appData: {
    available: true,
    totalBytes: 12345678,
    fileCount: 14,
    folderCount: 5,
    detail: "Cache 3.0 MB · Sessions 200.0 KB · Skills 64.0 KB",
  },
  engines: {
    openscad: { status: "ready", detail: "Compiled a test cube locally in 450 ms." },
    pptxgenjs: { status: "ready", detail: "Created a test slide in 40 ms." },
  },
  backend: { modeLabel: "HOME LAN", latencyMs: 12, version: "1.4.0" },
  providers: [
    { key: "gemini", label: "Gemini", status: "connected", statusLabel: "Connected" },
    { key: "copilot", label: "GitHub Copilot", status: "session_expired", statusLabel: "Session expired" },
  ],
});
assert.ok(report.startsWith("Proxima Desktop - Redacted Debug Report"));
for (const expected of [
  "App version: v1.3.0",
  "App version & update check: Up to date",
  "Local AppData disk usage: 11.8 MB · 14 files · 5 folders",
  "OpenSCAD WASM engine: Ready",
  "PptxGenJS: Ready",
  "Backend connection: HOME LAN · latency 12 ms · backend v1.4.0",
  "Local AI sessions:",
  "  - Gemini: Connected",
  "  - GitHub Copilot: Session expired",
]) {
  assert.ok(report.includes(expected), "missing: " + expected);
}

const hostile = buildDebugReport({
  app: { version: "1.3.0", runtime: "Tauri desktop", platform: "win32" },
  update: { status: "error", statusLabel: "Check failed", detail: "failed at C:\\Users\\Alice\\AppData\\proxima with Bearer abcdef1234567890secret and http://192.168.1.50:8000" },
  engines: { openscad: { status: "error", detail: "/home/alice/.proxima/openscad.wasm missing" } },
  backend: { modeLabel: "TAILSCALE", latencyMs: 30, version: "1.4.0" },
  providers: [{ key: "claude", label: "Claude", status: "not_connected", statusLabel: "Not connected" }],
});
for (const leak of ["Alice", "alice", "abcdef1234567890secret", "192.168.1.50", "http://"]) {
  assert.equal(hostile.includes(leak), false, "report leak: " + leak);
}
assert.ok(hostile.includes("<path>"));
console.log("DIAGNOSTICS NODE TEST OK");
"""
    proc = subprocess.run(
        [node, "--input-type=module", "-e", script, str(DIAGNOSTICS_JS)],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr or proc.stdout
    assert "DIAGNOSTICS NODE TEST OK" in proc.stdout


def test_readme_documents_desktop_system_diagnostics():
    readme = README.read_text(encoding="utf-8")
    assert "**Settings → About / System**" not in readme
    assert "Settings → System" in readme
    assert "System Diagnostics & Health Check" in readme
    for marker in (
        "Clear Cache",
        "Reset Failed Connection",
        "Open AppData Folder",
        "Copy Redacted Debug Report",
        "HOME LAN",
        "TAILSCALE",
        "LOCAL ONLY",
    ):
        assert marker in readme, marker
