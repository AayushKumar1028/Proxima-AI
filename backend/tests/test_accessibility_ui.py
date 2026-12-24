"""Accessibility and keyboard-first UX regression tests for web and desktop."""

from __future__ import annotations

import re
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB_HTML = ROOT / "web" / "index.html"
DESKTOP_HTML = ROOT / "desktop" / "index.html"
DESKTOP_CSS = ROOT / "desktop" / "src" / "styles.css"
DESKTOP_JS = ROOT / "desktop" / "src" / "main.js"


class _ButtonScanner(HTMLParser):
    """Collect static button text and accessible names from markup."""

    def __init__(self) -> None:
        super().__init__()
        self.buttons: list[tuple[int, dict[str, str], str]] = []
        self._current: dict[str, object] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "button":
            self._current = {"line": self.getpos()[0], "attrs": dict(attrs), "text": ""}
            self.buttons.append(self._current)  # type: ignore[arg-type]

    def handle_endtag(self, tag: str) -> None:
        if tag == "button":
            self._current = None

    def handle_data(self, data: str) -> None:
        if self._current is not None:
            self._current["text"] = str(self._current["text"]) + data


def _unnamed_static_buttons(path: Path) -> list[tuple[int, dict[str, str], str]]:
    parser = _ButtonScanner()
    parser.feed(path.read_text(encoding="utf-8"))
    bad = []
    for line, attrs, text in parser.buttons:  # type: ignore[misc]
        if text.strip():
            continue
        if (attrs.get("aria-label") or "").strip():
            continue
        if (attrs.get("aria-labelledby") or "").strip():
            continue
        bad.append((line, attrs, text))
    return bad


def _hex_to_rgb(value: str) -> tuple[int, int, int]:
    value = value.strip().lstrip("#")
    if len(value) == 3:
        value = "".join(ch * 2 for ch in value)
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def _luminance(rgb: tuple[int, int, int]) -> float:
    parts = []
    for channel in rgb:
        channel = channel / 255.0
        parts.append(channel / 12.92 if channel <= 0.03928 else ((channel + 0.055) / 1.055) ** 2.4)
    return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]


def _contrast(fg: str, bg: str) -> float:
    a = _luminance(_hex_to_rgb(fg))
    b = _luminance(_hex_to_rgb(bg))
    hi, lo = max(a, b), min(a, b)
    return (hi + 0.05) / (lo + 0.05)


def _composite(base: str, overlay: str) -> str:
    if overlay.startswith("#"):
        return overlay
    match = re.match(r"rgba?\(([^)]+)\)", overlay)
    if not match:
        return base
    parts = [part.strip() for part in match.group(1).split(",")]
    r, g, b = (float(part) for part in parts[:3])
    alpha = float(parts[3]) if len(parts) > 3 else 1.0
    br, bg_, bb = _hex_to_rgb(base)
    mixed = tuple(
        int(round(channel * alpha + base_channel * (1 - alpha)))
        for channel, base_channel in ((r, br), (g, bg_), (b, bb))
    )
    return "#%02x%02x%02x" % mixed


def _block_vars(css: str, selector_pattern: str) -> dict[str, str]:
    match = re.search(selector_pattern + r"\s*\{([^}]*)\}", css, re.S)
    assert match, f"missing CSS token block {selector_pattern}"
    return {
        name.strip(): value.strip()
        for name, value in re.findall(r"(--[\w-]+)\s*:\s*([^;]+);", match.group(1))
    }


def _web_token_sets() -> dict[str, dict[str, str]]:
    html = WEB_HTML.read_text(encoding="utf-8")
    return {
        "dark": _block_vars(html, r':root,\[data-theme="dark"\]'),
        "light": _block_vars(html, r'\[data-theme="light"\]'),
        "high-contrast": _block_vars(html, r'\[data-theme="high-contrast"\]'),
    }


def _desktop_token_sets() -> dict[str, dict[str, str]]:
    css = DESKTOP_CSS.read_text(encoding="utf-8")
    dark = _block_vars(css, r":root")
    return {
        "dark": dark,
        "light": {**dark, **_block_vars(css, r':root\[data-theme="light"\]')},
        "high-contrast": {**dark, **_block_vars(css, r':root\[data-theme="high-contrast"\]')},
    }


def test_web_appearance_settings_expose_theme_motion_and_font_size_controls():
    html = WEB_HTML.read_text(encoding="utf-8")
    for token in (
        'id="settings-tab-appearance"',
        'id="settings-panel-appearance"',
        'data-settings-tab="appearance"',
        'role="tabpanel" aria-labelledby="settings-tab-appearance"',
        'name="web-theme" value="dark"',
        'name="web-theme" value="light"',
        'name="web-theme" value="high-contrast"',
        'id="web-reduced-motion" type="checkbox" role="switch"',
        'id="web-font-size" type="range" min="0" max="3" step="1"',
        'id="web-font-size-value"',
        'id="web-font-size-ticks"',
        ">Small</span>",
        ">Default</span>",
        ">Large</span>",
        ">XL</span>",
        "localStorage.getItem('proxima-theme')",
        "localStorage.getItem('proxima-font-size')",
        "localStorage.getItem('proxima-reduced-motion')",
        "var THEMES = ['dark', 'light', 'high-contrast'];",
        "var THEME_NEXT = { dark: 'light', light: 'high-contrast', 'high-contrast': 'dark' };",
        "var FONT_SIZES = ['small', 'default', 'large', 'xl'];",
        "function applyReducedMotion(enabled, persist)",
        "function syncAppearanceUI()",
    ):
        assert token in html, token

    for token in (
        'html[data-font-size="small"]{--font-scale:.875}',
        'html[data-font-size="default"]{--font-scale:1}',
        'html[data-font-size="large"]{--font-scale:1.125}',
        'html[data-font-size="xl"]{--font-scale:1.25}',
        "calc(16px * var(--font-scale,1))",
        'html[data-reduced-motion="true"] *',
        "@media (prefers-reduced-motion:reduce)",
        "function motionReduced()",
        "var delay = motionReduced() ? 0 : PALETTE_ANIM_MS;",
        '.appearance-option:has(input:checked)',
        '[data-theme="high-contrast"] :focus-visible',
        "[data-theme=\"high-contrast\"] .composer-box:focus-within",
    ):
        assert token in html, token
    # Text must use --accent-text; raw --accent is for fills/borders only (2.8:1 in light mode).
    assert not re.search(r"(?<![-\w])color:\s*var\(--accent\)", html)


def test_modals_trap_focus_close_on_escape_and_live_updates_are_polite():
    web = WEB_HTML.read_text(encoding="utf-8")
    desktop_html = DESKTOP_HTML.read_text(encoding="utf-8")
    desktop_js = DESKTOP_JS.read_text(encoding="utf-8")

    for token in (
        'id="folder-dialog" aria-modal="true"',
        'id="settings-dialog" aria-modal="true"',
        'id="template-fill" aria-modal="true"',
        'id="palette-panel" role="dialog" aria-modal="true"',
        "function webDialogOpenList()",
        "function webDialogFocusable(root)",
        "if (key === 'Escape' || key === 'Esc')",
        "if (key !== 'Tab') return;",
        "event.shiftKey && active === first",
        "document.addEventListener('focusin'",
        "function closeSettings()",
        "function closeFolderDialog(restoreFocus)",
        "function cancelTemplateFill()",
        "paletteReturnFocus = active",
        "function onArtifactKeydown(event)",
        "data.type === 'proxima-artifact-tab'",
        'type:"proxima-artifact-tab"',
        "event.key === 'ArrowRight'",
        "if (mobileOpen) closeMobileSidebar(true)",
        "if (paletteOpen) return;",
        'id="thread" role="log" aria-label="Chat messages" aria-live="polite"',
        'aria-atomic="false" aria-relevant="additions text" aria-busy="false"',
        'id="chat-live-status" role="status" aria-live="polite" aria-atomic="true"',
        "function announceLiveStatus(message)",
        "status.setAttribute('aria-live', 'polite');",
        "threadEl.setAttribute('aria-busy', busy ? 'true' : 'false');",
        "if (msg.status === 'done') announceLiveStatus('Response ready.');",
        "else announceLiveStatus('Response could not finish. Check the message for details.');",
    ):
        assert token in web, token

    for token in (
        'id="chat-live-status" role="status" aria-live="polite" aria-atomic="true"',
        'id="chat-thread" role="log" aria-live="polite"',
        'id="settings-panel" hidden role="dialog" aria-modal="true"',
        'id="appearance-reduced-motion"',
        'id="appearance-font-size"',
        "const DESKTOP_THEMES = [\"dark\", \"light\", \"high-contrast\"];",
        "const DESKTOP_FONT_SIZES = [\"small\", \"default\", \"large\", \"xl\"];",
        "function initModalA11y()",
        "function initRovingListNav(container, primarySelector)",
        "function setChatLiveStatus(message)",
        "event.key === \"Escape\"",
    ):
        assert token in desktop_html or token in desktop_js, token

    assert not re.search(r'aria-live=["\']assertive["\']', web)
    assert not re.search(r'aria-live=["\']assertive["\']', desktop_html + desktop_js)


def test_static_icon_only_buttons_have_accessible_names():
    assert _unnamed_static_buttons(WEB_HTML) == []
    assert _unnamed_static_buttons(DESKTOP_HTML) == []


def test_contrast_audit_meets_wcag_aa_in_dark_light_and_high_contrast():
    failures: list[str] = []

    def check(app: str, theme: str, tokens: dict[str, str], pairs: list[tuple[str, str, str, str, float]]) -> None:
        for fg_role, fg, bg_role, bg, minimum in pairs:
            fg_value, bg_value = tokens.get(fg), tokens.get(bg)
            if not fg_value or not bg_value:
                failures.append(f"{app} {theme}: missing {fg} or {bg}")
                continue
            if not (re.fullmatch(r"#[0-9a-fA-F]{3,6}", fg_value) and re.fullmatch(r"#[0-9a-fA-F]{3,6}", bg_value)):
                continue
            ratio = _contrast(fg_value, bg_value)
            if ratio < minimum:
                failures.append(
                    f"{app} {theme}: {fg_role} on {bg_role} is {ratio:.2f}:1, needs {minimum}:1"
                )

    web_themes = _web_token_sets()
    web_bgs = ["--bg", "--sidebar", "--surface", "--surface-2", "--surface-3"]
    for theme, tokens in web_themes.items():
        pairs = []
        for fg in ("--ink", "--ink-2", "--muted", "--faint", "--accent-text"):
            pairs.extend((fg, fg, bg, bg, 4.5) for bg in web_bgs)
        for fg in ("--ok", "--danger"):
            pairs.extend((fg, fg, bg, bg, 4.5) for bg in web_bgs[:4])
        pairs.append(("--on-accent", "--on-accent", "--accent-solid", "--accent-solid", 4.5))
        pairs.append(("--code-ink", "--code-ink", "--code-bg", "--code-bg", 4.5))
        pairs.extend(("focus ring", "--accent-text", bg, bg, 3.0) for bg in web_bgs)
        pairs.extend(("accent UI", "--accent-solid", bg, bg, 3.0) for bg in web_bgs[:4])
        check("web", theme, tokens, pairs)

        tinted = dict(tokens)
        for bg in web_bgs:
            tinted[f"--accent-soft-on-{bg}"] = _composite(tokens[bg], tokens["--accent-soft"])
            tinted[f"--ok-soft-on-{bg}"] = _composite(tokens[bg], tokens["--ok-soft"])
            tinted[f"--danger-soft-on-{bg}"] = _composite(tokens[bg], tokens["--danger-soft"])
        soft_pairs = []
        for bg in web_bgs:
            soft_pairs.extend(
                (
                    ("ink", "--ink", f"accent-soft over {bg}", f"--accent-soft-on-{bg}", 4.5),
                    ("ink", "--ink", f"ok-soft over {bg}", f"--ok-soft-on-{bg}", 4.5),
                    ("ink", "--ink", f"danger-soft over {bg}", f"--danger-soft-on-{bg}", 4.5),
                    ("accent-text", "--accent-text", f"accent-soft over {bg}", f"--accent-soft-on-{bg}", 4.5),
                    ("ok", "--ok", f"ok-soft over {bg}", f"--ok-soft-on-{bg}", 4.5),
                    ("danger", "--danger", f"danger-soft over {bg}", f"--danger-soft-on-{bg}", 4.5),
                )
            )
        check("web", theme, tinted, soft_pairs)

    desktop_themes = _desktop_token_sets()
    desktop_bgs = ["--bg", "--bg-2", "--panel", "--panel-2", "--input"]
    for theme, tokens in desktop_themes.items():
        pairs = []
        for fg in ("--ink", "--muted", "--faint", "--accent"):
            pairs.extend((fg, fg, bg, bg, 4.5) for bg in desktop_bgs)
        for fg in ("--ok", "--danger", "--warn"):
            pairs.extend((fg, fg, bg, bg, 4.5) for bg in desktop_bgs[:4])
        pairs.append(("--accent-ink", "--accent-ink", "--accent", "--accent", 4.5))
        pairs.extend(("focus ring", "--accent", bg, bg, 3.0) for bg in desktop_bgs)
        check("desktop", theme, tokens, pairs)

        tinted = dict(tokens)
        for bg in desktop_bgs:
            tinted[f"--accent-soft-on-{bg}"] = _composite(tokens[bg], tokens["--accent-soft"])
            tinted[f"--ok-soft-on-{bg}"] = _composite(tokens[bg], tokens["--ok-soft"])
            tinted[f"--danger-soft-on-{bg}"] = _composite(tokens[bg], tokens["--danger-soft"])
        check(
            "desktop",
            theme,
            tinted,
            [
                (fg, fg, f"accent-soft over {bg}", f"--accent-soft-on-{bg}", 4.5)
                for fg in ("--ink", "--accent")
                for bg in desktop_bgs
            ]
            + [
                (fg, fg, f"soft over {bg}", f"--{fg[2:]}-soft-on-{bg}", 4.5)
                for fg in ("--ok", "--danger")
                for bg in desktop_bgs
            ],
        )

    assert failures == [], "\n".join(failures)


def test_theme_tokens_lock_audited_light_accent_values():
    web_light = _web_token_sets()["light"]
    assert web_light["--accent-text"] == "#984024"
    assert web_light["--accent-solid"] == "#c05a38"
    assert web_light["--on-accent"] == "#000000"
    desktop_light = _desktop_token_sets()["light"]
    assert desktop_light["--accent"] == "#a63712"
    assert desktop_light["--accent-ink"] == "#ffffff"
    for theme, tokens in _web_token_sets().items():
        assert tokens["--bg"].startswith("#")
        assert tokens["--ink"].startswith("#")
    for theme, tokens in _desktop_token_sets().items():
        assert tokens["--bg"].startswith("#")
        assert tokens["--ink"].startswith("#")
