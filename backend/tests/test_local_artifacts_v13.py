"""v1.3 local artifacts: OpenSCAD WASM STL, PptxGenJS decks, standalone polish."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from conftest import install_ai

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
DESKTOP_DIR = ROOT / "desktop"


def _deck_json() -> str:
    return json.dumps(
        {
            "title": "Local Deck",
            "subtitle": "Zero install export",
            "slides": [
                {"title": "Section One", "layout": "section"},
                {"title": "Core Ideas", "bullets": ["First point", "Second point"], "notes": "Pause here."},
                {
                    "title": "Trade-offs",
                    "headers": ["Option", "Speed", "Cost"],
                    "rows": [["Local", "Fast", "Free"], ["Host", "Shared", "Hosted"]],
                    "notes": "Compare the options.",
                },
                {"title": "Summary", "takeaways": ["Works offline", "No Python needed"]},
            ],
        }
    )


# ---- Static asset routes -----------------------------------------------------


def test_local_artifact_static_routes(client):
    for path, markers in (
        ("/js/local-pptx.js", ("export async function exportPptxFile", "deckBuilder", "PPTX_THEMES")),
        ("/js/local-stl.js", ("export function compileLocalStl", "validateScadSource", "generateStandScad")),
        ("/js/openscad-worker.js", ("../vendor/openscad/openscad.mjs", 'backend: "manifold"', "wasmUrl: WASM_URL")),
    ):
        response = client.get(path)
        assert response.status_code == 200, path
        assert response.headers["content-type"].startswith("application/javascript"), path
        for marker in markers:
            assert marker in response.text, (path, marker)
    bundle = client.get("/vendor/pptxgen/pptxgen.bundle.js")
    assert bundle.status_code == 200
    assert bundle.headers["content-type"].startswith("application/javascript")
    assert "PptxGenJS" in bundle.text[:2000] or "PptxGenJS" in bundle.text[-4000:]
    assert "max-age=604800" in bundle.headers.get("cache-control", "")

    wasm_wrapper = client.get("/vendor/openscad/openscad.mjs")
    assert wasm_wrapper.status_code == 200
    assert wasm_wrapper.headers["content-type"].startswith("application/javascript")
    assert "loadWasmBinary" in wasm_wrapper.text
    wasm = client.get("/vendor/openscad/openscad-core.wasm")
    assert wasm.status_code == 200
    assert wasm.headers["content-type"] == "application/wasm"
    assert wasm.content[:4] == b"\x00asm"
    assert len(wasm.content) > 20_000_000


def test_local_artifact_static_routes_reject_traversal_and_unknown_files(client):
    for path in (
        "/js/..%2Fserver.py",
        "/js/%2e%2e%2fserver.py",
        "/js/not-a-real-module.js",
        "/vendor/openscad/..%2F..%2Fserver.py",
        "/vendor/openscad/server.py",
        "/vendor/openscad/evil.exe",
        "/vendor/pptxgen/other.js",
    ):
        response = client.get(path)
        assert response.status_code == 404, path


# ---- /api/pptx/outline structured JSON ---------------------------------------


def test_pptx_outline_endpoint_returns_structured_deck_without_binary(client, monkeypatch):
    import server

    assert "/api/pptx/outline" in server._HEAVY_PATHS
    calls = install_ai(monkeypatch, (_deck_json(), "gemini"))
    response = client.post(
        "/api/pptx/outline",
        json={"topic": "Local Deck", "slide_count": 4, "theme": "editorial_light"},
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/json")
    data = response.json()
    assert data["filename"].endswith(".pptx")
    deck = data["deck"]
    assert deck["title"] == "Local Deck"
    assert isinstance(deck["slides"], list) and len(deck["slides"]) >= 3
    assert data["slides"] == 4
    assert any(slide.get("layout") == "comparison" or "rows" in slide for slide in deck["slides"])
    assert calls and calls[0]["skill"]


def test_pptx_outline_endpoint_validates_theme_and_count(client):
    bad_theme = client.post(
        "/api/pptx/outline",
        json={"topic": "Local Deck", "slide_count": 4, "theme": "neon_vaporwave"},
    )
    assert bad_theme.status_code == 422
    bad_count = client.post("/api/pptx/outline", json={"topic": "Local Deck", "slide_count": 99})
    assert bad_count.status_code == 422


# ---- Shared local modules ----------------------------------------------------


def test_local_pptx_deck_builder_contract():
    source = (WEB / "js" / "local-pptx.js").read_text(encoding="utf-8")
    for marker in (
        "export const PPTX_THEMES",
        "proxima:",
        "editorial_light:",
        "midnight_tech:",
        "warm_academic:",
        "minimal_bold:",
        "parseMarkdownDeck",
        "tryParseDeckJson",
        "localDeckOutline",
        "parseDeckInput",
        "normalizeDeckSpec",
        "renderTitleSlide",
        "renderSectionSlide",
        "renderBulletsSlide",
        "renderTwoColumnSlide",
        "renderTableSlide",
        "slide.addNotes(",
        "export function buildPptxPresentation",
        "export async function buildPptxBlob",
        "export async function exportPptxFile",
        "await pptx.writeFile({ fileName });",
        "export const deckBuilder",
        "#090909",
        "#D97757",
    ):
        assert marker in source, marker
    assert "fetch(" not in source
    assert "localhost" not in source


def test_local_stl_module_contract():
    source = (WEB / "js" / "local-stl.js").read_text(encoding="utf-8")
    for marker in (
        "export const MAX_SCAD_CHARS = 16000;",
        "export const DEFAULT_STL_TIMEOUT_MS = 60000;",
        "export function validateScadSource",
        "export function generateStandScad",
        "export function generateLocalPromptScad",
        "export function parseStlBytes",
        "export function compileLocalStl",
        "export function createWorkerStub",
        "workerFactory()",
        "worker.terminate();",
        'signal.addEventListener("abort"',
        "Local STL compile timed out",
        "Local STL compile cancelled",
        "include|use|import|surface",
        "export const localStl",
    ):
        assert marker in source, marker


def test_dedicated_openscad_worker_files_use_fresh_manifold_render():
    web_worker = (WEB / "js" / "openscad-worker.js").read_text(encoding="utf-8")
    desktop_worker = (DESKTOP_DIR / "src" / "workers" / "openscad-worker.js").read_text(encoding="utf-8")
    for source, marker in (
        (web_worker, "../vendor/openscad/openscad.mjs"),
        (web_worker, 'new URL("../vendor/openscad/openscad-core.wasm", import.meta.url)'),
        (desktop_worker, "@loumalouomega/openscad-wasm"),
        (desktop_worker, "openscad-core.wasm?url"),
    ):
        assert marker in source, marker
    for source in (web_worker, desktop_worker):
        assert 'format: "stl"' in source
        assert 'backend: "manifold"' in source
        assert "wasmUrl" in source
        assert "self.postMessage" in source
        assert "[stl]" in source
        assert 'type !== "compile"' in source


def test_desktop_dependencies_and_build_config():
    package = json.loads((DESKTOP_DIR / "package.json").read_text(encoding="utf-8"))
    deps = package["dependencies"]
    assert deps["pptxgenjs"].startswith("^4.0.1") or deps["pptxgenjs"] == "4.0.1"
    assert deps["@loumalouomega/openscad-wasm"].startswith("^0.3")
    assert deps["three"].startswith("^0.180")
    vite = (DESKTOP_DIR / "vite.config.js").read_text(encoding="utf-8")
    assert 'allow: [".."]' in vite
    assert "worker:" in vite and 'format: "es"' in vite
    assert (DESKTOP_DIR / "src" / "workers" / "openscad-worker.js").is_file()


# ---- Desktop v1.3 UI, standalone mode, and Rust commands ---------------------


def test_desktop_local_ui_and_mode_wiring():
    html = (DESKTOP_DIR / "index.html").read_text(encoding="utf-8")
    js = (DESKTOP_DIR / "src" / "main.js").read_text(encoding="utf-8")
    css = (DESKTOP_DIR / "src" / "styles.css").read_text(encoding="utf-8")
    for marker in (
        'id="pptx-theme"',
        'id="pptx-slides"',
        'id="pptx-outline"',
        'id="model-scad"',
        'id="model-preview-btn"',
        'id="model-compile-btn"',
        'id="model-cancel-btn"',
        'id="model-viewer-stage"',
        'id="model-host-btn"',
        'id="local-toast"',
        "LOCAL · OpenSCAD WASM",
        "LOCAL · PptxGenJS",
    ):
        assert marker in html, marker
    for marker in (
        "../../web/js/local-pptx.js",
        "../../web/js/local-stl.js",
        "./workers/openscad-worker.js?worker",
        'import("pptxgenjs")',
        'import("three")',
        "compileLocalStl(source",
        "new OpenScadWorker()",
        "generateStandScad(payload)",
        "generateLocalPromptScad(prompt)",
        "createStlViewer",
        "Compile & Download .stl",
        "Preview 3D",
        "Save to Downloads",
        "Saved to Downloads · Open File",
        'invoke("desktop_save_download"',
        'invoke("desktop_open_download"',
        "backendModeLabel",
        '"LOCAL ONLY"',
        "defaultOnly",
        "startup: true",
        "isHostConnected()",
        "fetchHostPptxOutline",
        "buildLocalPptxDeck",
        "renderPptxLocalResult",
        "buildChatScadCard",
        "buildChatPptxCard",
        "clientInfo: { name: \"proxima-desktop\", version: APP_VERSION_FALLBACK }",
        "Slide count",
        "Theme",
        "LOCAL ONLY · Host Library is optional",
    ):
        assert marker in js, marker
    for marker in (
        '.backend-chip[data-mode="local"]',
        ".local-toast",
        ".stl-viewer-stage",
        ".model-scad",
        ".chat-local-card",
        ".local-result-actions",
        "@media (max-width: 400px)",
    ):
        assert marker in css, marker


def test_desktop_rust_download_commands_and_csp():
    rust = (DESKTOP_DIR / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
    for marker in (
        "fn safe_download_filename",
        'base.contains("..")',
        '".pptx"',
        '".stl"',
        "fn desktop_save_download",
        "app\n        .path()\n        .download_dir()",
        "std::fs::write(&target, bytes)",
        "64 * 1024 * 1024",
        "fn desktop_open_download",
        "desktop_save_download,",
        "desktop_open_download",
    ):
        assert marker in rust, marker
    assert "fn desktop_save_download" in rust and "#[tauri::command]" in rust
    conf = json.loads((DESKTOP_DIR / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
    csp = conf["app"]["security"]["csp"]
    assert "'wasm-unsafe-eval'" in csp
    assert "worker-src 'self' blob:" in csp
    assert conf["bundle"]["createUpdaterArtifacts"] is True
    assert conf["plugins"]["updater"]["pubkey"].strip()
    assert conf["version"] == "1.3.0"
    assert conf["plugins"]["updater"]["endpoints"] == [
        "https://github.com/AayushKumar1028/Proxima-AI/releases/latest/download/latest.json"
    ]


def test_desktop_capabilities_remain_least_privilege():
    capability = json.loads(
        (DESKTOP_DIR / "src-tauri" / "capabilities" / "default.json").read_text(encoding="utf-8")
    )
    assert capability["windows"] == ["main", "quick-launch"]
    permissions = capability["permissions"]
    assert "fs:default" not in permissions
    assert "http:allow-fetch" not in permissions
    for required in (
        "updater:default",
        "updater:allow-check",
        "updater:allow-download-and-install",
        "process:allow-restart",
        "notification:default",
        "dialog:allow-open",
        "dialog:allow-save",
    ):
        assert required in permissions, required
    for permission in permissions:
        if isinstance(permission, dict) and str(permission.get("identifier", "")).startswith("fs:"):
            paths = [item.get("path", "") for item in permission.get("allow", [])]
            assert paths and all(path.startswith("$APPDATA/proxima") for path in paths), paths
    description = capability["description"].lower()
    assert "quick-launch" in description
    assert "provider sign-in child windows are not listed" in description
    assert "never receive ipc" in description


def test_version_files_and_workflow_are_aligned_v13():
    conf = json.loads((DESKTOP_DIR / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
    package = json.loads((DESKTOP_DIR / "package.json").read_text(encoding="utf-8"))
    lock = json.loads((DESKTOP_DIR / "package-lock.json").read_text(encoding="utf-8"))
    cargo = (DESKTOP_DIR / "src-tauri" / "Cargo.toml").read_text(encoding="utf-8")
    cargo_lock = (DESKTOP_DIR / "src-tauri" / "Cargo.lock").read_text(encoding="utf-8")
    assert conf["version"] == package["version"] == lock["version"] == "1.3.0"
    assert lock["packages"][""]["version"] == "1.3.0"
    assert 'version = "1.3.0"' in cargo
    assert 'name = "proxima-desktop"\nversion = "1.3.0"' in cargo_lock
    workflow = (ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    for marker in (
        '"v*.*.*"',
        "TAURI_SIGNING_PRIVATE_KEY",
        "TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
        "uploadUpdaterJson: true",
        "updaterJsonPreferNsis: true",
    ):
        assert marker in workflow, marker
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for marker in (
        "OpenSCAD WASM",
        "PptxGenJS",
        "LOCAL ONLY",
        "Save to Downloads",
        "v1.3.0",
        "proxima-v9",
        "249",
    ):
        assert marker in readme, marker


# ---- Web v1.3 wiring ---------------------------------------------------------


def test_web_local_pptx_and_stl_wiring():
    html = (WEB / "index.html").read_text(encoding="utf-8")
    sw = (WEB / "sw.js").read_text(encoding="utf-8")
    for marker in (
        '<script src="/vendor/pptxgen/pptxgen.bundle.js"></script>',
        "function loadLocalPptxModule",
        "import('/js/local-pptx.js')",
        "function loadLocalStlModule",
        "import('/js/local-stl.js')",
        "function buildPptxLocalExport",
        "Slide count",
        "Theme",
        "exportPptxFile(window.PptxGenJS",
        "Compile & Download .stl",
        "Preview 3D",
        "compileLocalForCard",
        "new Worker('/js/openscad-worker.js'",
        "localState.controller.abort()",
        "Cancel compile",
        "buildCadFileCard",
    ):
        assert marker in html, marker
    for shell_asset in (
        "'/js/local-pptx.js'",
        "'/js/local-stl.js'",
        "'/js/openscad-worker.js'",
        "'/vendor/pptxgen/pptxgen.bundle.js'",
        "'/vendor/openscad/openscad.mjs'",
        "'/vendor/openscad/openscad-factory.mjs'",
        "'/vendor/openscad/core.mjs'",
        "'/vendor/openscad/openscad-core.wasm'",
    ):
        assert shell_asset in sw, shell_asset


# ---- Real Node artifact smoke tests (when desktop deps are installed) --------


def _node_ready() -> bool:
    return bool(shutil.which("node")) and (DESKTOP_DIR / "node_modules" / "pptxgenjs").is_dir()


@pytest.mark.skipif(not _node_ready(), reason="Node and desktop npm dependencies are needed for artifact smoke tests")
def test_node_pptxgenjs_builds_four_slide_deck_with_table_and_notes(tmp_path):
    script = r"""
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import PptxGenJS from "pptxgenjs";
const mod = await import(pathToFileURL(process.argv[1]).href);
const input = {
  title: "Local Deck Smoke",
  subtitle: "Four slides built without Python",
  slides: [
    { title: "Agenda", layout: "section", notes: "Welcome the audience." },
    { title: "Key points", bullets: ["OpenSCAD WASM builds STL", "PptxGenJS builds PPTX"], notes: "Speaker note for bullets." },
    {
      title: "Comparison",
      headers: ["Tool", "Role", "Offline"],
      rows: [["OpenSCAD WASM", "STL", "Yes"], ["PptxGenJS", "PPTX", "Yes"]],
      notes: "Speaker note for the table."
    },
  ],
};
const result = await mod.buildPptxBlob(PptxGenJS, input, { topic: "Local Deck Smoke", slideCount: 4, theme: "proxima" });
const bytes = new Uint8Array(await result.blob.arrayBuffer());
if (result.slideCount !== 4) throw new Error("expected 4 slides, got " + result.slideCount);
if (bytes.length < 20000) throw new Error("pptx too small: " + bytes.length);
if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("not a zip/pptx blob");
const layouts = result.deck.slides.map((slide) => slide.layout);
if (!layouts.includes("table")) throw new Error("table layout missing: " + layouts.join(","));
if (!result.deck.slides.some((slide) => slide.notes && slide.notes.includes("Speaker note"))) throw new Error("speaker notes missing");
writeFileSync(process.argv[2], bytes);
"""
    out = tmp_path / "smoke.pptx"
    source = WEB / "js" / "local-pptx.js"
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", script, str(source), str(out)],
        cwd=DESKTOP_DIR,
        capture_output=True,
        text=True,
        timeout=90,
    )
    assert proc.returncode == 0, proc.stderr or proc.stdout
    data = out.read_bytes()
    assert data[:2] == b"PK"
    assert len(data) >= 20000


@pytest.mark.skipif(not _node_ready(), reason="Node and desktop npm dependencies are needed for artifact smoke tests")
def test_node_openscad_wasm_compiles_binary_stl():
    script = r"""
import { render } from "@loumalouomega/openscad-wasm";
import { pathToFileURL } from "node:url";
const mod = await import(pathToFileURL(process.argv[1]).href);
const scad = `difference() {
  cube([12, 12, 6], center = false);
  translate([3, 3, -1]) cylinder(h = 10, d = 6, $fn = 32);
}`;
const result = await render(scad, { format: "stl", backend: "manifold" });
const raw = result.output;
const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw || 0);
if (bytes.length <= 84) throw new Error("STL too small: " + bytes.length);
const info = mod.parseStlBytes(bytes);
if (info.format !== "binary") throw new Error("expected binary STL, got " + info.format);
if (!(info.triangles > 10)) throw new Error("unexpected triangle count: " + info.triangles);
const expected = 84 + info.triangles * 50;
if (bytes.length < expected) throw new Error("truncated binary STL");
if (info.extents.some((value) => !(value > 0))) throw new Error("bad extents: " + JSON.stringify(info.extents));
console.log(JSON.stringify({ bytes: bytes.length, triangles: info.triangles, extents: info.extents }));
"""
    source = WEB / "js" / "local-stl.js"
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", script, str(source)],
        cwd=DESKTOP_DIR,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert proc.returncode == 0, proc.stderr or proc.stdout
    data = json.loads(proc.stdout.strip().splitlines()[-1])
    assert data["bytes"] > 84
    assert data["triangles"] > 10
    assert all(value > 0 for value in data["extents"])
