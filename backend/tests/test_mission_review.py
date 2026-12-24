from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
DESKTOP = ROOT / "desktop"

REVIEW_IDS = (
    'id="mission-review-screen"',
    'id="mission-review-card"',
    'id="mission-review-heading"',
    'id="mission-review-goal"',
    'id="mission-review-outcome"',
    'id="mission-review-built"',
    'id="mission-review-timeline"',
    'id="mission-review-errors-fixed"',
    'id="mission-review-open-warnings"',
    'id="mission-review-time"',
    'id="mission-review-preview"',
    'id="mission-review-revision"',
    'id="mission-review-revision-notes"',
    'id="mission-review-revision-voice"',
    'id="mission-review-revision-send"',
    'id="mission-review-revision-cancel"',
    'id="mission-review-accept"',
    'id="mission-review-revise"',
    'id="mission-review-revert"',
    'id="mission-review-open-folder"',
    'id="mission-review-close"',
    'id="mission-pilot-status"',
    'id="mission-destructive-gate"',
    'id="mission-destructive-confirm"',
    'id="mission-destructive-cancel"',
    'id="mission-open-review-screen"',
)


def test_mission_review_module_contract():
    source = (WEB / "js" / "mission-review.js").read_text(encoding="utf-8")
    for token in (
        "ProximaMissionReview",
        "Mission Review & Diff Gate",
        "buildReviewModel",
        "extractOpenWarnings",
        "extractFixedErrors",
        "parseDeckSlides",
        "initMissionReviewPanel",
        "sandbox",
        "allow-scripts",
        "srcdoc",
        "OpenSCAD printability warning",
    ):
        assert token in source, token
    # The review screen renders backend and mission text with textContent.
    assert "innerHTML" not in source
    assert "eval(" not in source


def test_mission_review_ui_and_safety_contract_in_both_shells():
    desktop = (DESKTOP / "index.html").read_text(encoding="utf-8")
    web = (WEB / "index.html").read_text(encoding="utf-8")
    for html in (desktop, web):
        for token in REVIEW_IDS:
            assert token in html, token
        for label in (
            "Mission Review & Diff Gate",
            "What was built",
            "Action timeline",
            "Errors fixed / open warnings",
            "Time elapsed vs. time budget",
            "Accept & Keep",
            "Send Revision Notes",
            "Undo / Revert Changes",
            "Open Output Folder",
            "Pilot Mode · Kill switch: Ctrl+Shift+X or double Esc",
        ):
            assert label in html, label
    # The shared mission loop still loads after project-spaces; review loads before it.
    assert '<script src="/js/mission-review.js"></script>\n<script src="/js/prompt-library.js"></script>' in web
    assert '<script src="/js/project-spaces.js"></script>\n<script src="/js/mission-mode.js"></script>' in web
    assert '<script src="/js/mission-mode.js"></script>\n<script src="/js/context-buffer.js"></script>\n<script>' in web
    assert "'/js/mission-review.js'" in (WEB / "sw.js").read_text(encoding="utf-8")


def test_mission_review_css_and_js_wiring():
    css_desktop = (DESKTOP / "src" / "styles.css").read_text(encoding="utf-8")
    web = (WEB / "index.html").read_text(encoding="utf-8")
    main_js = (DESKTOP / "src" / "main.js").read_text(encoding="utf-8")
    for css in (css_desktop, web):
        for token in (
            ".mission-review-screen {",
            ".mission-review-card {",
            ".mission-review-grid {",
            ".mission-review-built-item",
            ".mission-review-timeline-item",
            ".mission-destructive-gate {",
            ".mission-destructive-card {",
            ".mission-pilot-status {",
            "@media (max-width: 820px)",
            "@media (prefers-reduced-motion: reduce)",
        ):
            assert token in css, token
    for token in (
        'import "../../web/js/mission-review.js";',
        "const MissionReviewLib = globalThis.ProximaMissionReview;",
        "function initMissionReview()",
        "initMissionReview();",
        "onMissionFinished: (mission, pkg) =>",
        "onOpenReview: (mission, pkg) =>",
        "revertOutputs: (mission) => revertMissionOutputs(mission)",
        "previewMissionStl",
        "desktop_prepare_mission_output_folder",
        "desktop_open_output_folder",
    ):
        assert token in main_js, token
    for token in (
        "var MissionReviewLib = window.ProximaMissionReview || null;",
        "function initMissionReview()",
        "onMissionFinished: function (mission, pkg)",
        "onOpenReview: function (mission, pkg)",
        "revertOutputs: function (mission) { return revertMissionOutputs(mission); }",
        "window.ProximaMissionReviewController = missionReviewController;",
        "initMissionReview();",
    ):
        assert token in web, token
    assert "initPersonaSettings();\n  initMissionMode();\n  initContextBuffer();\n  initMissionReview();" in web


def test_mission_review_safety_loop_and_package_checks():
    source = (WEB / "js" / "mission-mode.js").read_text(encoding="utf-8")
    for token in (
        "pilot_kill_switch",
        "DESTRUCTIVE_COMMAND_PATTERNS",
        "findDestructiveCommands",
        "isDestructiveCommand",
        "addTimelineEvent",
        "confirmDestructive",
        "triggerKillSwitch",
        "sendRevisionNotes",
        "revertActiveMission",
        "onMissionFinished",
        "onOpenReview",
        "revertOutputs",
        "ESCAPE_KILL_WINDOW_MS",
        "double Esc",
        "Ctrl+Shift+X",
        "Pilot Mode",
        "buildRevisionRequest",
        "revertMission",
        "revertedJobIds",
    ):
        assert token in source, token
    assert "innerHTML" not in source
    package = json.loads((DESKTOP / "package.json").read_text(encoding="utf-8"))
    assert "node --check ../web/js/mission-review.js" in package["scripts"]["check:js"]


def test_desktop_rust_output_folder_commands_are_registered():
    rust = (DESKTOP / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
    for token in (
        "struct MissionOutputFile",
        "fn safe_mission_output_dir",
        "fn safe_mission_output_filename",
        "fn desktop_prepare_mission_output_folder",
        "fn desktop_open_output_folder",
        "fn desktop_revert_mission_output_folder",
        "desktop_prepare_mission_output_folder,",
        "desktop_open_output_folder,",
        "desktop_revert_mission_output_folder",
        "if !dir.starts_with(&root)",
        "fs::remove_dir_all(&dir)",
    ):
        assert token in rust, token
    assert "desktop_appdata_usage,\n            desktop_open_appdata_folder,\n            desktop_clear_cache" in rust


def test_chat_artifacts_delete_endpoint_removes_memory_and_404s_after(client):
    import server

    job_id = "review-delete-job"
    with server._CHAT_LOCK:
        server._CHAT_JOBS[job_id] = {
            "job_id": job_id,
            "status": "done",
            "artifacts": [{"name": "bracket.stl", "mime": "model/stl", "size": 3, "url": f"/api/chat/{job_id}/artifacts/0"}],
            "updated_at": "2026-01-01T00:00:00Z",
        }
        server._CHAT_ARTIFACTS[job_id] = [
            {"name": "bracket.stl", "mime": "model/stl", "data": b"abc"}
        ]

    before = client.get(f"/api/chat/{job_id}/artifacts/0")
    assert before.status_code == 200 and before.content == b"abc"
    removed = client.delete(f"/api/chat/{job_id}/artifacts")
    assert removed.status_code == 200, removed.text
    payload = removed.json()
    assert payload == {"ok": True, "job_id": job_id, "deleted": 1}
    after = client.get(f"/api/chat/{job_id}/artifacts/0")
    assert after.status_code == 404
    with server._CHAT_LOCK:
        assert server._CHAT_JOBS[job_id]["artifacts"] == []
    missing = client.delete("/api/chat/does-not-exist/artifacts")
    assert missing.status_code == 404
