from __future__ import annotations

import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DESKTOP = ROOT / "desktop"
WEB = ROOT / "web"


def _run_node_pilot_test(pattern: str) -> None:
    proc = subprocess.run(
        ["node", "--test", "--test-name-pattern", pattern, "tests/pilot-mode.test.mjs"],
        cwd=DESKTOP,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_pilot_mode_safety_levels_and_voice_wake_contract():
    voice = (WEB / "js" / "voice-wake.js").read_text(encoding="utf-8")
    for token in (
        "ProximaVoiceWake",
        'DEFAULT_WAKE_PHRASE = \'hey prox\'',
        "detectWakePhrase",
        "createVadGate",
        "computeRms",
        "classifyBargeIn",
        "shouldAcceptTranscript",
        "VAD_TRANSCRIPT_GRACE_MS",
        "processLocally",
        "initVoiceWakePanel",
        "VOICE_STORAGE_KEYS",
        "voice-wake-enabled",
        "voice-hud-waveform",
        "voice-hud-state",
        "voice-hud-vad",
        "voice-hud-close",
        "Barge-in",
        "Noise filtered",
    ):
        assert token in voice, token
    assert "innerHTML" not in voice
    assert "eval(" not in voice

    mission = (WEB / "js" / "mission-mode.js").read_text(encoding="utf-8")
    for token in (
        "PILOT_SAFETY_LEVELS",
        "Observe Only",
        "Assist",
        "Auto-Pilot",
        "PILOT_SAFETY_STORAGE_KEYS",
        "proxima.desktop.pilotSafety",
        "classifyCommandRisk",
        "extractShellCommands",
        "analyzeMissionCommands",
        "sandboxed",
        "safetyLevel: normalizeSafetyLevel(mission.safetyLevel)",
        "KILL_SWITCH_LATENCY_BUDGET_MS",
        "killSwitchLatencyMs",
        "pilot-screen-border",
        "mission-safety-level",
        "Pilot Mode · ' + safety.label",
        "observe_only",
    ):
        assert token in mission, token
    assert "innerHTML" not in mission
    assert "eval(" not in mission


def test_voice_wake_and_pilot_ui_wiring_in_both_shells():
    web = (WEB / "index.html").read_text(encoding="utf-8")
    desktop = (DESKTOP / "index.html").read_text(encoding="utf-8")
    css_desktop = (DESKTOP / "src" / "styles.css").read_text(encoding="utf-8")
    main_js = (DESKTOP / "src" / "main.js").read_text(encoding="utf-8")
    sw = (WEB / "sw.js").read_text(encoding="utf-8")
    package = (DESKTOP / "package.json").read_text(encoding="utf-8")
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")

    for html in (web, desktop):
        for token in (
            'id="voice-wake-button"',
            'id="voice-hud"',
            'id="voice-hud-waveform"',
            'id="voice-hud-state"',
            'id="voice-hud-vad"',
            'id="voice-hud-close"',
            'id="voice-hud-live"',
            'id="voice-wake-enabled"',
            'id="voice-vad-sensitivity"',
            'id="mission-safety-level"',
            "Observe Only",
            "Assist",
            "Auto-Pilot",
            "Pilot Mode safety",
            'id="pilot-screen-border"',
            "Pilot Mode · Kill switch: Ctrl+Shift+X or double Esc",
        ):
            assert token in html, token

    for css in (css_desktop, web):
        for token in (
            ".voice-hud {",
            ".voice-hud-card {",
            ".voice-hud-waveform {",
            ".voice-wake-setting .voice-vad-row {",
            ".pilot-screen-border {",
            ".pilot-screen-border[data-level=\"observe\"]",
            ".pilot-screen-border[data-level=\"auto-pilot\"]",
            ".mission-safety-row {",
            "@media (prefers-reduced-motion: reduce)",
        ):
            assert token in css, token

    for token in (
        'import "../../web/js/voice-wake.js";',
        "const VoiceWakeLib = globalThis.ProximaVoiceWake;",
        "function initVoiceWake()",
        "initVoiceWake();",
        "pilotStorageKey: MissionLib.PILOT_SAFETY_STORAGE_KEYS.desktop",
        'window.addEventListener("pagehide", () => voiceWakeController.stop("quit"))',
    ):
        assert token in main_js, token

    for token in (
        '<script src="/js/voice-wake.js"></script>',
        "var VoiceWakeLib = window.ProximaVoiceWake || null;",
        "function initVoiceWake()",
        "initVoiceWake();",
        "pilotStorageKey: MissionLib.PILOT_SAFETY_STORAGE_KEYS.web",
        "window.ProximaVoiceWakeController = voiceWakeController;",
    ):
        assert token in web, token
    assert "'/js/voice-wake.js'" in sw
    assert "node --check ../web/js/voice-wake.js" in package
    assert "node --check web/js/voice-wake.js" in ci


def test_pilot_mode_kill_switch_latency():
    _run_node_pilot_test("kill-switch within the latency budget")


def test_pilot_mode_blocks_destructive_commands():
    _run_node_pilot_test("Assist blocks a destructive command")


def test_pilot_mode_coordinate_clamping_contract():
    rust = (DESKTOP / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
    for token in (
        "fn clamp_quick_launch_coordinates(",
        "centered_x.clamp(monitor_x, max_x)",
        "centered_y.clamp(monitor_y, max_y)",
        "clamp_quick_launch_coordinates(",
        "fn quick_launch_coordinates_center_inside_the_monitor()",
        "fn quick_launch_coordinates_clamp_when_the_window_is_too_large()",
    ):
        assert token in rust, token
    # Mirror the Rust clamp for the documented monitor cases to guard the contract test itself.
    def clamp(monitor_x, monitor_y, monitor_w, monitor_h, window_w, window_h):
        usable_w = max(1, monitor_w)
        usable_h = max(1, monitor_h)
        width = max(1, window_w)
        height = max(1, window_h)
        max_x = monitor_x + max(0, usable_w - width)
        max_y = monitor_y + max(0, usable_h - height)
        centered_x = monitor_x + (usable_w - width) // 2
        centered_y = monitor_y + (usable_h - height) // 2
        return max(monitor_x, min(centered_x, max_x)), max(monitor_y, min(centered_y, max_y))

    assert clamp(0, 0, 1920, 1080, 720, 108) == (600, 486)
    assert clamp(-1920, 0, 1920, 1080, 720, 108) == (-1320, 486)
    assert clamp(100, 50, 480, 90, 720, 108) == (100, 50)
    assert clamp(-1280, 0, 640, 60, 720, 108) == (-1280, 0)


def test_context_buffer_and_mission_review_features_remain_wired():
    context = (WEB / "js" / "context-buffer.js").read_text(encoding="utf-8")
    review = (WEB / "js" / "mission-review.js").read_text(encoding="utf-8")
    for token in ("BUFFER_WINDOW_MS = 90 * 1000", "did you catch that", "context-buffer-pill", "context-brief-card"):
        assert token in context, token
    review_html = (WEB / "index.html").read_text(encoding="utf-8")
    for token in (
        "Mission Review & Diff Gate",
        "Send Revision Notes",
        "Changes reverted",
        "Open Output Folder is not available in this window",
    ):
        assert token in review, token
    for token in (
        "Mission Review & Diff Gate",
        "What was built",
        "Action timeline",
        "Errors fixed / open warnings",
        "Time elapsed vs. time budget",
        "Accept & Keep",
        "Send Revision Notes",
        "Undo / Revert Changes",
        "Open Output Folder",
    ):
        assert token in review_html, token
