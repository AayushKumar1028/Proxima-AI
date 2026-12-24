"""Regression contracts for the first-run interactive checklist (web + desktop)."""

from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB_HTML = ROOT / "web" / "index.html"
DESKTOP_HTML = ROOT / "desktop" / "index.html"
DESKTOP_CSS = ROOT / "desktop" / "src" / "styles.css"
DESKTOP_JS = ROOT / "desktop" / "src" / "main.js"

DEMO_PROMPTS = (
    "/cad Make a simple 3D cube with a 40 mm edge and compile it to STL.",
    "/pptx Make a 6-slide deck on the water cycle for grade 7.",
    "/web Build an animated one-page site for a neighborhood coffee shop.",
)


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_web_first_run_checklist_markup_actions_and_persistence() -> None:
    html = _read(WEB_HTML)
    for token in (
        'id="first-run-card"',
        'aria-labelledby="first-run-title"',
        'id="first-run-progress"',
        'id="first-run-dismiss"',
        'aria-label="Dismiss first-run checklist"',
        'data-first-run-step="provider"',
        'data-first-run-step="skill"',
        'data-first-run-step="artifact"',
        'data-first-run-step="shortcuts"',
        'data-first-run-done="provider" hidden>Done</span>',
        'data-first-run-done="skill" hidden>Done</span>',
        'data-first-run-done="artifact" hidden>Done</span>',
        'data-first-run-done="shortcuts" hidden>Done</span>',
        'data-first-run-action="provider"',
        'data-first-run-action="skill"',
        'data-first-run-action="shortcuts"',
        "Sign in to one AI account locally",
        "Try a built-in prompt",
        "Generate your first artifact",
        "Learn keyboard shortcuts (<kbd>Ctrl+K</kbd>, <kbd>Alt+Space</kbd>)",
        'id="shortcuts-dialog" aria-modal="true" aria-labelledby="shortcuts-title"',
        'id="shortcuts-close"',
        "proxima-first-run-v1",
    ):
        assert token in html, token
    for prompt in DEMO_PROMPTS:
        assert f'data-first-run-demo="{prompt}"' in html, prompt
    for token in (
        "firstRunState.dismissed = true",
        "FIRST_RUN_STORAGE_KEY = 'proxima-first-run-v1'",
        "function markFirstRunChecklistStep",
        "function syncFirstRunChecklist",
        "markFirstRunChecklistStep('provider')",
        "markFirstRunChecklistStep('skill')",
        "syncFirstRunChecklist();",
        "chatsHaveFirstRunArtifact",
        "initFirstRunChecklist();",
        "document.documentElement.dataset.firstRunDismissed",
    ):
        assert token in html, token
    assert html.count("data-first-run-step=") >= 4


def test_desktop_first_run_checklist_markup_actions_and_hooks() -> None:
    html = _read(DESKTOP_HTML)
    js = _read(DESKTOP_JS)
    css = _read(DESKTOP_CSS)
    for token in (
        'id="first-run-card"',
        'aria-labelledby="first-run-title"',
        'id="first-run-dismiss"',
        'aria-label="Dismiss first-run checklist"',
        'data-first-run-step="provider"',
        'data-first-run-step="skill"',
        'data-first-run-step="artifact"',
        'data-first-run-step="shortcuts"',
        'data-first-run-done="provider" hidden>Done</span>',
        'data-first-run-done="shortcuts" hidden>Done</span>',
        'data-first-run-action="provider"',
        'data-first-run-action="skill"',
        'data-first-run-action="builtin-prompt"',
        'data-first-run-action="shortcuts"',
        "Sign in to one AI account locally",
        "Install a starter Skill or try a built-in one",
        "Try built-in prompt",
        "Open Prompt Library",
        "Generate your first artifact",
        "Learn keyboard shortcuts (<kbd>Ctrl+K</kbd>, <kbd>Alt+Space</kbd>)",
        'id="shortcuts-modal" hidden',
        'id="shortcuts-modal-close"',
        "proxima.desktop.firstRunChecklist",
    ):
        assert token in html, token
    for prompt in DEMO_PROMPTS:
        assert f'data-first-run-demo="{prompt}"' in html, prompt
    for token in (
        "FIRST_RUN_STORAGE_KEY = \"proxima.desktop.firstRunChecklist\"",
        "function markFirstRunChecklistStep",
        "function syncFirstRunChecklist",
        "function chatHasFirstRunArtifact",
        "session && session.connected === true",
        "entry.enabled === true && entry.has_key === true",
        "state.localSkills.length > 0",
        "if (builtIn) markFirstRunChecklistStep(\"skill\")",
        "markFirstRunChecklistStep(\"skill\");",
        "syncFirstRunChecklist();",
        "openSkillModal(\"add\")",
        "openFirstRunSettings(\"providers\")",
        "openFirstRunShortcuts()",
        "dom.shortcutsModal,",
        "initFirstRunChecklist();",
        "firstRunState.dismissed = true",
    ):
        assert token in js, token
    for token in (".first-run-card", ".first-run-step", ".first-run-done", ".shortcuts-card", ".shortcuts-list"):
        assert token in css, token


def test_first_run_checklist_accessibility_and_theme_tokens() -> None:
    web = _read(WEB_HTML)
    desktop_html = _read(DESKTOP_HTML)
    desktop_css = _read(DESKTOP_CSS)
    for text in (web, desktop_html):
        assert text.count('id="first-run-card"') == 1
        assert text.count('aria-label="Dismiss first-run checklist"') == 1
        assert text.count('id="first-run-title"') == 1
        for step in ("provider", "skill", "artifact", "shortcuts"):
            assert text.count(f'data-first-run-step="{step}"') >= 1
    for text in (web, desktop_html):
        assert 'role="status" aria-live="polite" aria-atomic="true">0 of 4 done</span>' in text
    for css in (web, desktop_css):
        assert "first-run-action:focus-visible" in css or ".first-run-action:focus-visible" in css
        assert 'html[data-first-run-dismissed="true"] .first-run-card' in css
        assert "var(--ok)" in css
        assert "var(--accent" in css
