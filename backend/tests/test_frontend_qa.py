from __future__ import annotations

import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _markup_before_scripts(path: Path) -> str:
    text = path.read_text(encoding="utf-8")
    return text.split("<script", 1)[0]


def _duplicate_manifest_ids(path: Path) -> list[str]:
    ids = re.findall(r'\bid="([^"]+)"', _markup_before_scripts(path))
    return [name for name, count in Counter(ids).items() if count > 1]


def test_web_and_desktop_markup_have_no_duplicate_static_ids():
    assert _duplicate_manifest_ids(ROOT / "web" / "index.html") == []
    assert _duplicate_manifest_ids(ROOT / "desktop" / "index.html") == []


def test_web_focus_rings_are_visible_for_inputs_and_menus():
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    assert "input:focus-visible,textarea:focus-visible{outline:none}" not in html
    for rule in (
        "input:focus-visible,textarea:focus-visible,select:focus-visible{outline:2px solid var(--accent-text);outline-offset:2px}",
        ".chat-menu-item:focus-visible{background:var(--hover);outline:2px solid var(--accent-text);outline-offset:-2px}",
        ".mode-option:focus-visible{background:var(--surface-2);outline:2px solid var(--accent-text);outline-offset:-2px}",
        ".slash-item:focus-visible{background:var(--hover);outline:2px solid var(--accent-text);outline-offset:-2px}",
        ".history-search input:focus-visible{outline:2px solid var(--accent-text);outline-offset:1px}",
        ".recent-rename input:focus-visible{outline:2px solid var(--accent-text);outline-offset:1px}",
        ".flip-card:focus-visible .flip-inner{",
    ):
        assert rule in html, rule
    assert "settingsReturnFocus" in html
    assert "target.focus();" in html
    assert "$('sidebar-toggle')" in html


def test_web_and_desktop_no_horizontal_overflow_guards():
    web = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    desktop = (ROOT / "desktop" / "src" / "styles.css").read_text(encoding="utf-8")
    assert "overflow-x:hidden" in web or "overflow-x: hidden" in web or "overflow-x:clip" in web or "overflow-x: clip" in web
    assert "overflow-x: hidden" in desktop or "overflow-x:hidden" in desktop or "overflow-x: clip" in desktop or "overflow-x:clip" in desktop
    assert "box-sizing:border-box" in web or "box-sizing: border-box" in web
    assert "box-sizing: border-box" in desktop or "box-sizing:border-box" in desktop
    assert "min-width:0" in web
    assert "min-width: 0" in desktop


def test_service_worker_cache_invalidation_contract():
    sw = (ROOT / "web" / "sw.js").read_text(encoding="utf-8")
    assert "var CACHE = 'proxima-v9';" in sw
    assert "proxima-v8" not in sw
    assert "proxima-v7" not in sw
    assert "self.skipWaiting()" in sw
    assert "self.clients.claim()" in sw
    assert "caches.keys()" in sw
    assert "key !== CACHE" in sw
    assert "caches.delete(key)" in sw
    assert "url.pathname.indexOf('/api/') === 0" in sw
    assert "response.status === 200" in sw
    assert "'/'" in sw
    for shell_asset in (
        "/manifest.json",
        "/icon-192.png",
        "/icon-512.png",
        "/vendor/three.module.min.js",
        "/vendor/OrbitControls.js",
        "/vendor/STLLoader.js",
    ):
        assert shell_asset in sw


def test_web_command_palette_contract():
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    for token in (
        'id="palette-trigger"',
        'id="palette-trigger-key">Ctrl+K</kbd>',
        'id="command-palette" hidden',
        'role="dialog" aria-modal="true" aria-labelledby="palette-title"',
        'role="combobox"',
        'aria-controls="palette-listbox"',
        'aria-activedescendant=""',
        'id="palette-listbox" role="listbox"',
        'No matching commands or chats',
        'id="palette-input"',
        'id="palette-backdrop"',
        'id="palette-empty"',
        'data-palette-action',
        'data-palette-command',
        'data-chat-id',
        "title: 'New chat'",
        "title: 'Toggle Dark / Light mode'",
        "title: 'Open Settings'",
        "title: 'Open Memory'",
        "title: 'Open System Telemetry'",
        "title: 'Export current chat (.md)'",
        "'/' + entry.cmd",
        'function fuzzyMatch(',
        'paletteIsBoundary',
        "markNode.className = 'palette-mark'",
        "option.setAttribute('role', 'option')",
        "option.setAttribute('aria-selected', 'false')",
        "paletteInput.setAttribute('aria-activedescendant', active.id)",
        "paletteInput.setAttribute('aria-expanded', 'false')",
        'palette-option-keyword',
        'keywordIndices',
        "window.addEventListener('keydown', onPaletteKeydown, true)",
        "if (key === 'Tab')",
        'function focusPaletteInput()',
        'function paletteCanFocus(node)',
        'function focusPaletteNode(node)',
        'function restorePaletteFocus()',
        'function openPalette()',
        'function closePalette(options)',
        'function paletteIsMac()',
        'function paletteShortcutMatches(event)',
        'reducedMotionQuery && reducedMotionQuery.matches ? 0 : PALETTE_ANIM_MS',
        'prefers-reduced-motion:reduce',
        '.palette-backdrop,.palette-panel{transition:none!important}',
        'transition:opacity 180ms cubic-bezier(.2,.6,.2,1),transform 180ms cubic-bezier(.2,.6,.2,1)',
        'transform:translate3d(0,-8px,0) scale(.985)',
        'height:100%;max-height:none;border:0;border-radius:0',
        '.palette-root{display:none !important}',
        'chatInput.value = prefix + rest',
        "chatInput.dispatchEvent(new Event('input', { bubbles: true }))",
        'openChat(item.id)',
        'sidebarWasOpen',
        'previousInSidebar',
        "if (!focusPaletteNode(previous))",
    ):
        assert token in html, token
    palette_css = html.split("/* Global command palette */", 1)[1].split("/* Print-ready chat transcript */", 1)[0]
    assert 'backdrop-filter' not in palette_css
    assert 'cubic-bezier(.2,.6,.2,1)' in palette_css
    assert '.palette-trigger{' in palette_css
    assert '⌘K' in html and 'Ctrl+K' in html


def test_desktop_escape_focus_and_rewrite_limits():
    js = (ROOT / "desktop" / "src" / "main.js").read_text(encoding="utf-8")
    css = (ROOT / "desktop" / "src" / "styles.css").read_text(encoding="utf-8")
    index = (ROOT / "desktop" / "index.html").read_text(encoding="utf-8")
    assert "outline: none;" not in css.split("input:focus-visible", 1)[1].split("}", 1)[0]
    assert "outline: 2px solid var(--accent);" in css
    assert "const MAX_REWRITE_CODE_CHARS = 60000;" in js
    assert "code.length > MAX_REWRITE_CODE_CHARS" in js
    assert "hideWizard();" in js
    assert "dom.settingsToggle.focus();" in js
    assert "dom.settingsPanel.hidden = true;" in js
    assert '\"/api/rewrite\"' in js
    assert "maxlength=\"2000\"" in index
    assert "192.168." not in index and "192.168." not in js
    assert "Rewrite with Proxima" in index
    assert "Back up original…" in index
    assert "Save rewritten…" in index


def test_readme_documents_security_rewriter_and_cache_v9():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "proxima-v8" not in readme
    assert "proxima-v9" in readme
    assert "Website rewriter" in readme
    assert "POST /api/rewrite" in readme
    assert "249" in readme
    for phrase in (
        "Rate limits and body caps",
        "Path containment and safe downloads",
        "Retry-After",
        "X-RateLimit",
        "15 MiB",
        "1 MiB",
        "429",
        "413",
        "Content-Disposition",
        "No committed secrets or fixed hosts",
    ):
        assert phrase in readme, phrase
