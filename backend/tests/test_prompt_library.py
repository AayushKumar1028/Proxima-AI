"""Prompt Library & Slash Command Manager: shared core, local persistence, and UI contracts."""
from __future__ import annotations

import asyncio
import re
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

import server

ROOT = Path(__file__).resolve().parents[2]
CORE = ROOT / "web" / "js" / "prompt-library.js"


def test_shared_core_helpers_extract_render_and_round_trip():
    script = r"""
const assert = require('assert');
const PL = require(process.argv[1]);
assert.strictEqual(PL.FORMAT, 'proxima-prompt-library');
assert.deepStrictEqual(
  PL.BUILTIN_COMMANDS.filter((item) => !item.secondary).map((item) => item.cmd),
  ['pptx', 'cad', 'study', 'web']
);
assert.strictEqual(PL.defaultPrompts().length, 6);
assert.deepStrictEqual(
  PL.extractVariables('Compare {{option_a}} vs {{ option_b }} and {{option_a}}'),
  ['option_a', 'option_b']
);
assert.strictEqual(
  PL.renderPrompt('Write {{topic}} for {{audience}} in {{language}}.', { topic: 'Calculus', audience: 'teens' }),
  'Write Calculus for teens in {{language}}.'
);
const custom = PL.normalizePrompt({ title: 'Lesson Plan', body: 'Teach {{topic}} to {{audience}}', category: 'Teaching' });
assert.ok(custom.id.startsWith('prompt-'));
assert.strictEqual(custom.builtIn, false);
assert.strictEqual(custom.category, 'Teaching');
assert.strictEqual(PL.normalizePrompt({ title: 'x'.repeat(81), body: 'ok' }), null);
assert.strictEqual(PL.normalizePrompt({ title: 'ok', body: 'x'.repeat(4001) }), null);
const store = JSON.parse(JSON.stringify(PL.buildPromptStore(PL.defaultPrompts())));
assert.strictEqual(store.format, 'proxima-prompt-library');
assert.strictEqual(store.version, 1);
const parsedStore = PL.parsePromptStore(JSON.stringify(store));
assert.strictEqual(parsedStore.ok, true);
assert.strictEqual(parsedStore.prompts.length, 6);
const exported = JSON.parse(PL.buildPromptExport(PL.defaultPrompts()));
assert.strictEqual(exported.format, 'proxima-prompt-library');
assert.ok(exported.prompts.every((item) => !('builtIn' in item)));
assert.deepStrictEqual(exported.prompts.find((item) => item.id === 'explain-simply').variables, ['topic']);
const pack = JSON.stringify({
  format: 'proxima-prompt-library',
  version: 1,
  prompts: [
    { id: 'explain-simply', title: 'Explain Simply', body: 'Explain {{topic}} clearly for a high-school student using one concrete analogy and a 3-bullet summary.', category: 'Learning', builtIn: true },
    { id: 'lesson-pack', title: 'Lesson Pack', body: 'Teach {{topic}} to {{audience}} in {{language}}', category: 'Teaching', builtIn: true },
  ],
});
const imported = PL.parsePromptImport(pack);
assert.strictEqual(imported.ok, true);
assert.ok(imported.prompts.every((item) => item.builtIn === false));
const merged = PL.mergeImportedPrompts(PL.defaultPrompts(), imported.prompts);
assert.strictEqual(merged.added, 1);
assert.strictEqual(merged.skipped, 1);
assert.strictEqual(merged.prompts.find((item) => item.id === 'lesson-pack').category, 'Teaching');
const again = PL.mergeImportedPrompts(merged.prompts, imported.prompts);
assert.strictEqual(again.added, 0);
assert.strictEqual(PL.filterPrompts(PL.defaultPrompts(), 'website', 'all').length, 1);
assert.strictEqual(PL.filterPrompts(PL.defaultPrompts(), '', 'CAD').length, 1);
assert.ok(PL.listCategories(PL.defaultPrompts()).includes('Website'));
assert.deepStrictEqual(PL.filterBuiltinCommands('we').map((item) => item.cmd), ['web']);
assert.deepStrictEqual(PL.filterBuiltinCommands('c').map((item) => item.cmd), ['cad', 'python', 'chat']);
assert.deepStrictEqual(PL.filterBuiltinCommands('a').map((item) => item.cmd), ['chat']);
assert.deepStrictEqual(PL.filterBuiltinCommands('ppt').map((item) => item.cmd), ['pptx']);
assert.deepStrictEqual(PL.filterBuiltinCommands('3d').map((item) => item.cmd), ['cad']);
assert.deepStrictEqual(PL.filterBuiltinCommands('sandbox').map((item) => item.cmd), ['python']);
assert.deepStrictEqual(PL.filterSlashPrompts(PL.defaultPrompts(), 'c').map((item) => item.title), ['Compare Options']);
assert.deepStrictEqual(PL.filterSlashPrompts(PL.defaultPrompts(), 'w').map((item) => item.title), ['Build Website']);
assert.deepStrictEqual(PL.filterSlashPrompts(PL.defaultPrompts(), 'a'), []);
assert.ok(PL.filterSlashPrompts(PL.defaultPrompts(), '').length === 6);
assert.strictEqual(PL.parsePromptImport('{bad json').ok, false);
assert.strictEqual(PL.parsePromptImport('{"prompts": "nope"}').ok, false);
console.log('ok');
"""
    result = subprocess.run(
        ["node", "-e", script, str(CORE)],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert "ok" in result.stdout


def test_shared_core_is_served_and_in_service_worker_shell(client):
    response = client.get("/js/prompt-library.js")
    assert response.status_code == 200
    assert "javascript" in response.headers.get("content-type", "")
    assert "ProximaPromptLibrary" in response.text
    sw = (ROOT / "web" / "sw.js").read_text(encoding="utf-8")
    assert "var CACHE = 'proxima-v9';" in sw
    assert "'/js/prompt-library.js'" in sw
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert "node --check web/js/prompt-library.js" in ci


def test_web_prompt_library_ui_contract():
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    for marker in (
        '<script src="/js/prompt-library.js"></script>',
        "proxima-prompt-library.v1",
        "proxima-templates",
        "proxima-prompt-recent",
        'id="template-category-filter"',
        'id="template-category-input"',
        'id="template-import"',
        'id="template-export"',
        'id="template-import-file"',
        'id="template-fill"',
        'id="template-fill-form"',
        'id="template-fill-fields"',
        'id="template-fill-insert"',
        "Import JSON",
        "Export JSON",
        "function importPromptsFromText(text)",
        "function exportPrompts()",
        "function openTemplateFill(item, vars)",
        "function submitTemplateFill()",
        "function saveTemplate()",
        "function loadCachedTemplates()",
        "function persistTemplateCache()",
        "item.builtIn === true",
        "DEFAULT_TEMPLATES.forEach",
        "function syncSlashMenu()",
        "function renderSlashMenu()",
        "slash-group-label",
        "Built-in commands",
        "Your prompts",
        "PromptLib.filterBuiltinCommands(prefix)",
        "PromptLib.filterSlashPrompts(templates, prefix)",
        "var rest = sorted.filter(function (item) { return !shown[item.id]; });",
        "label: 'All prompts'",
        "if (stored) {",
        "browser storage is full or blocked",
        "var postedTool = current.skill === 'web-design' ? 'web' : current.route;",
        "var doneTool = job.skill === 'web-design' ? 'web' : job.route;",
        "proxima-prompt-library.json",
        "Prompt Library",
    ):
        assert marker in html, marker
    assert html.index('<script src="/js/prompt-library.js"></script>') < html.index("var PromptLib = window.ProximaPromptLibrary;")


def test_web_slash_commands_include_web_and_template_items():
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    for cmd in ("pptx", "cad", "study", "web"):
        assert re.search(r"\{ cmd: '" + cmd + r"', desc: '", html), cmd
    assert "web: 'web', website: 'web', site: 'web', html: 'web'" in html
    assert "web: { label: 'Web design', badge: 'WEB'" in html
    assert "web: 'Web design'" in html
    assert "if (tool === 'web')" in html
    assert "function getSlashTemplateItems(query)" in html


def test_desktop_prompt_library_ui_and_appdata_contract():
    html = (ROOT / "desktop" / "index.html").read_text(encoding="utf-8")
    for marker in (
        'id="chat-prompts"',
        'id="desktop-slash-menu"',
        'id="prompt-library-modal"',
        'id="prompt-fill-modal"',
        'id="prompt-fill-form"',
        'id="prompt-fill-fields"',
        'id="prompt-fill-insert"',
        'id="settings-tab-prompts"',
        'id="settings-pane-prompts"',
        'id="settings-open-prompts"',
        'id="prompt-search"',
        'id="prompt-category-filter"',
        'id="prompt-title-input"',
        'id="prompt-category-input"',
        'id="prompt-body-input"',
        'id="prompt-import"',
        'id="prompt-export"',
        'id="prompt-import-file"',
        "Import JSON",
        "Export JSON",
        "/pptx, /cad, /study, /web",
        "AppData/proxima/prompt-library.json",
        "Prompt Library &amp; Slash Command Manager",
    ):
        assert marker in html, marker
    main = (ROOT / "desktop" / "src" / "main.js").read_text(encoding="utf-8")
    for marker in (
        'import "../../web/js/prompt-library.js";',
        'const LOCAL_PROMPT_LIBRARY_FILE = "proxima/prompt-library.json";',
        "appDataReadText(LOCAL_PROMPT_LIBRARY_FILE)",
        "appDataWriteText(LOCAL_PROMPT_LIBRARY_FILE, text)",
        "function initPromptLibrary()",
        "function loadPromptLibraryFromAppData()",
        "function persistPromptLibrary()",
        "function buildDesktopSlashItems(raw)",
        "PromptLib.filterSlashPrompts(promptLibraryState.prompts, prefix)",
        "function trapPromptModalFocus(event, modal)",
        "trapPromptModalFocus(event, dom.promptFillModal)",
        "trapPromptModalFocus(event, dom.promptLibraryModal)",
        "function openPromptFillModal(item, vars)",
        "function submitPromptFill()",
        "function importPromptLibraryText(text)",
        "async function exportPromptLibrary()",
        'const targets = new Set(["desktop", "providers", "routing", "onboarding", "skills", "prompts", "privacy", "about"]);',
        "initPromptLibrary();",
        "if (dom.promptFillModal && !dom.promptFillModal.hidden)",
        "if (dom.promptLibraryModal && !dom.promptLibraryModal.hidden)",
        "event.stopImmediatePropagation();",
    ):
        assert marker in main, marker
    css = (ROOT / "desktop" / "src" / "styles.css").read_text(encoding="utf-8")
    for marker in (".desktop-slash-menu", ".prompt-library-card", ".prompt-fill-card", ".pl-card"):
        assert marker in css, marker


def test_plan_chat_web_builtin_and_aliases():
    for text in ("/web Build a portfolio for {{brand}}", "/website Make a landing page", "/site Make a site", "/html Make a page"):
        plan = server._plan_chat(text, mode="web")
        assert plan["route"] == "chat"
        assert plan["category"] == "general"
        assert plan["skill"] == "web-design"
        assert plan["params"]["message"] == text.split(" ", 1)[1]
    desktop_plan = server._plan_chat("/web Build a dashboard", mode="desktop")
    assert desktop_plan["route"] == "chat"
    assert desktop_plan["category"] == "general"
    assert desktop_plan["skill"] == "web-design"
    assert desktop_plan["params"]["message"] == "Build a dashboard"
    with pytest.raises(server.HTTPException) as exc:
        server._plan_chat("/web   ", mode="web")
    assert exc.value.status_code == 422
    assert "/web" in str(exc.value.detail)
    assert server._plan_chat("/pptx Roadmap", mode="web")["route"] == "pptx"
    assert server._plan_chat("/cad A phone stand", mode="web")["route"] == "model"
    assert server._plan_chat("/study Photosynthesis", mode="web")["route"] == "study"


def test_execute_chat_web_mode_forwards_web_design_skill(monkeypatch):
    captured = {}

    async def fake_web_generate(prompt, **kwargs):
        captured["prompt"] = prompt
        captured.update(kwargs)
        return SimpleNamespace(text="Built the website.", provider="ollama")

    monkeypatch.setattr(server, "_web_generate", fake_web_generate)
    plan = server._plan_chat("/web Build a portfolio site for Ada", mode="web")
    outcome = asyncio.run(server._execute_chat_route(plan, mode="web"))
    assert captured["skill"] == "web-design"
    assert captured["route"] == "web"
    assert captured["message"] == "Build a portfolio site for Ada"
    assert "Build a portfolio site for Ada" in captured["prompt"]
    assert outcome.result["markdown"] == "Built the website."


def test_chat_job_exposes_skill_without_changing_chat_route():
    plan = server._plan_chat("/web Build a portfolio", mode="web")
    job = server._create_chat_job("/web Build a portfolio", plan, "web")
    try:
        assert job["route"] == "chat"
        assert job["skill"] == "web-design"
    finally:
        with server._CHAT_LOCK:
            server._CHAT_JOBS.pop(job["job_id"], None)


def test_execute_chat_desktop_mode_forwards_web_design_skill(monkeypatch):
    captured = {}

    async def fake_orchestrate(prompt, **kwargs):
        captured["prompt"] = prompt
        captured.update(kwargs)
        return SimpleNamespace(
            final="Desktop website reply.",
            draft="",
            qa=None,
            badge="LOCAL",
            route_badge="WEB",
            category="general",
            target="ollama",
            provider="ollama",
            model="test-model",
            task_type="chat",
        )

    async def fail_classify(*args, **kwargs):
        raise AssertionError("website skill route must not be reclassified")

    monkeypatch.setattr(server.orchestrator, "orchestrate", fake_orchestrate)
    monkeypatch.setattr(server.orchestrator, "classify_category", fail_classify)
    plan = server._plan_chat("/web Build a landing page for a cafe", mode="desktop")
    outcome = asyncio.run(server._execute_chat_route(plan, mode="desktop"))
    assert captured["skill"] == "web-design"
    assert captured["category"] == "general"
    assert captured["route"] == "chat"
    assert "Build a landing page for a cafe" in captured["prompt"]
    assert outcome.result["markdown"] == "Desktop website reply."


def test_readme_documents_prompt_library_and_local_storage():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "Prompt Library & Slash Command Manager" in readme
    assert "<AppData>/proxima/prompt-library.json" in readme
    assert "proxima-prompt-library.v1" in readme
    assert "Import JSON" in readme and "Export JSON" in readme
    assert "/web" in readme
