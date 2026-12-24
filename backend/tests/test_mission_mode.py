from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DESKTOP = ROOT / "desktop"
WEB = ROOT / "web"


def test_mission_mode_shared_module_contract():
    source = (WEB / "js" / "mission-mode.js").read_text(encoding="utf-8")
    for token in (
        "ProximaMissionMode",
        "Autonomous Mission Mode",
        "MISSION_STAGES",
        "Break down spec",
        "Draft & build artifacts",
        "Self-test/compile",
        "Fix errors",
        "Pause at Review Gate",
        "STOP_RATIO = 0.9",
        "time_budget_90_percent",
        "completed_early",
        "Review Gate",
        "proxima-mission-package",
        "PERSONA_STORAGE_KEYS",
        "proxima.desktop.persona",
        "proxima-persona",
        "Professional",
        "Concise",
        "FRIDAY-Style",
        "Yes, boss.",
        "On it—I'll notify you when it's ready for review.",
        "Working on it.",
        "Done—take a look.",
        "I'm finished, boss—ready for your review.",
        "CAD / OpenSCAD",
        "Code / Repo",
        "Slides / PPTX",
        "Docs",
        "Web",
        "buildMissionPrompt",
        "runMissionSelfTest",
        "packageMissionOutputs",
        "finalizeMissionAtReview",
        "initMissionPanel",
        "speechSynthesis",
    ):
        assert token in source, token
    # The mission controller renders user and backend text through textContent.
    assert "innerHTML" not in source
    assert "eval(" not in source


def test_desktop_mission_and_persona_ui_contract():
    html = (DESKTOP / "index.html").read_text(encoding="utf-8")
    js = (DESKTOP / "src" / "main.js").read_text(encoding="utf-8")
    css = (DESKTOP / "src" / "styles.css").read_text(encoding="utf-8")

    for token in (
        'id="settings-tab-persona"',
        'data-settings-tab="persona"',
        'aria-controls="settings-pane-persona"',
        'id="settings-pane-persona"',
        "Settings → Voice &amp; Persona",
        "Voice &amp; Persona",
        'name="persona-style"',
        'id="persona-style-professional"',
        'id="persona-style-concise"',
        'id="persona-style-friday"',
        'id="persona-voice-enabled"',
        'id="persona-preview-button"',
        'id="mission-panel"',
        'id="mission-button"',
        'id="mission-brief"',
        'placeholder="Hey Prox, you have 30 minutes—build it and let me know when you\'re done."',
        'id="mission-budget"',
        '<option value="15">15 minutes</option>',
        '<option value="30" selected>30 minutes</option>',
        '<option value="60">60 minutes</option>',
        'name="mission-tool" value="cad"',
        'name="mission-tool" value="code"',
        'name="mission-tool" value="pptx"',
        'name="mission-tool" value="docs"',
        'name="mission-tool" value="web"',
        'id="mission-voice-button"',
        'id="mission-start-button"',
        'id="mission-stages"',
        'id="mission-review-gate"',
        'id="mission-approve-button"',
        'id="mission-download-button"',
        'id="mission-stop-button"',
    ):
        assert token in html, token

    for token in (
        'import "../../web/js/mission-mode.js";',
        "const MissionLib = globalThis.ProximaMissionMode;",
        'settingsPanePersona: "settings-pane-persona"',
        'targets.add("persona");',
        'if (dom.settingsPanePersona) dom.settingsPanePersona.hidden = target !== "persona";',
        "function initPersonaSettings()",
        "function initMissionMode()",
        "function notifyMissionFinished(payload)",
        "function prepareMissionNotifications()",
        "function speakPersonaText(text)",
        "function getRecentMissionTranscript()",
        "sendNotification({ title, body })",
        "isPermissionGranted()",
        "requestPermission()",
        "MissionLib.isMissionTrigger(message)",
        "missionController.launchFromTrigger(message)",
        "initPersonaSettings();",
        "initMissionMode();",
        "getTranscript: getRecentMissionTranscript",
        "notify: notifyMissionFinished",
        "speak: speakPersonaText",
        "onStatus: (message, tone) => chatComposerStatus",
    ):
        assert token in js, token

    for token in (".mission-panel {", ".mission-review-gate {", ".persona-options {", ".mission-stage.is-active"):
        assert token in css, token


def test_web_mission_mode_and_persona_ui_contract():
    html = (WEB / "index.html").read_text(encoding="utf-8")
    sw = (WEB / "sw.js").read_text(encoding="utf-8")

    assert '<script src="/js/prompt-library.js"></script>' in html
    assert '<script src="/js/project-spaces.js"></script>\n<script src="/js/mission-mode.js"></script>' in html
    for token in (
        'id="settings-tab-persona"',
        'data-settings-tab="persona"',
        'aria-controls="settings-panel-persona"',
        'id="settings-panel-persona"',
        "Settings → Voice &amp; Persona",
        'name="persona-style"',
        'id="persona-style-professional"',
        'id="persona-style-concise"',
        'id="persona-style-friday"',
        'id="persona-voice-enabled"',
        'id="persona-preview-button"',
        'id="mission-panel"',
        'id="mission-button"',
        'id="mission-brief"',
        'id="mission-budget"',
        'name="mission-tool" value="cad"',
        'name="mission-tool" value="code"',
        'name="mission-tool" value="pptx"',
        'name="mission-tool" value="docs"',
        'name="mission-tool" value="web"',
        'id="mission-voice-button"',
        'id="mission-start-button"',
        'id="mission-review-gate"',
        'id="mission-approve-button"',
        'id="mission-download-button"',
        'var MissionLib = window.ProximaMissionMode || null;',
        "var settingsPanels = ['general', 'appearance', 'persona', 'templates', 'memory', 'local', 'system'];",
        "if (tab === 'persona' && typeof syncPersonaSettings === 'function') syncPersonaSettings();",
        "function initPersonaSettings()",
        "function syncPersonaSettings()",
        "function initMissionMode()",
        "function notifyMissionReady(payload)",
        "function prepareMissionNotifications()",
        "function speakMissionText(text)",
        "function getRecentMissionTranscript()",
        "missionController.launchFromTrigger(text)",
        "MissionLib.isMissionTrigger(text)",
        "initPersonaSettings();\n  initMissionMode();",
        "notify: notifyMissionReady",
        "speak: speakMissionText",
        "personaStorageKey: MissionLib.PERSONA_STORAGE_KEYS.web",
    ):
        assert token in html, token
    for token in (".mission-panel{", ".mission-review-gate{", ".persona-options{", ".mission-tool", ".mission-stage.is-active"):
        assert token in html, token
    assert "'/js/mission-mode.js'" in sw
    assert "var CACHE = 'proxima-v9';" in sw


def test_mission_persona_storage_and_desktop_check_scripts():
    package = json.loads((DESKTOP / "package.json").read_text(encoding="utf-8"))
    check_js = package["scripts"]["check:js"]
    assert "node --check ../web/js/mission-mode.js" in check_js
    assert package["scripts"].get("test:mission") == "node --test tests/mission-mode.test.mjs"
    assert (DESKTOP / "tests" / "mission-mode.test.mjs").is_file()


def test_mission_large_type_paths_are_keyboard_reachable():
    # Both settings panes keep accessible radio groups and native controls.
    desktop = (DESKTOP / "index.html").read_text(encoding="utf-8")
    web = (WEB / "index.html").read_text(encoding="utf-8")
    for html in (desktop, web):
        assert 'role="radiogroup"' in html or 'name="persona-style"' in html
        assert 'role="progressbar"' in html
        assert 'aria-live="polite"' in html
        assert 'id="mission-live"' in html
        assert 'id="mission-budget"' in html
