"""Unified /api/chat job lifecycle, routing, artifacts, and cancellation."""
from __future__ import annotations

import asyncio
import io
import time

import pytest
from pptx import Presentation

import local_ai
import server
from conftest import install_ai, wait_for_job


def test_chat_job_lifecycle_and_memory_injection(client, monkeypatch, tmp_path):
    server.MEMORY_FILE.write_text("# Preferences\n- Always use metric units.\n", encoding="utf-8")
    calls = install_ai(monkeypatch, ("## Answer\n\nRainbows bend light.", "ollama"))

    response = client.post("/api/chat", json={"message": "Explain how rainbows form."})
    assert response.status_code == 202
    job = response.json()
    for key in ("job_id", "route", "status", "elapsed_ms", "result", "artifacts", "error"):
        assert key in job
    assert job["route"] == "chat"
    assert job["status"] in {"queued", "running"}
    assert job["result"] is None
    assert job["artifacts"] == []

    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    assert done["route"] == "chat"
    assert done["result"]["markdown"] == "## Answer\n\nRainbows bend light."
    assert done["result"]["reply"] == "## Answer\n\nRainbows bend light."
    assert done["provider"] == "ollama"
    assert done["badge"] == "OLLAMA"
    assert done["mode"] == "web"
    assert done["error"] is None
    assert isinstance(done["elapsed_ms"], int) and done["elapsed_ms"] >= 0
    assert calls and "Always use metric units." in (calls[0]["system"] or "")


def test_chat_research_job_and_artifact(client, monkeypatch):
    install_ai(monkeypatch, ("## Short answer\n\nLFP is cheaper.", "gemini"))
    response = client.post("/api/chat", json={"message": "Compare sodium-ion and LFP batteries for home storage."})
    assert response.status_code == 202
    job = response.json()
    assert job["route"] == "research"
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    assert done["result"]["markdown"].startswith("## Short answer")
    assert len(done["artifacts"]) == 1
    artifact = done["artifacts"][0]
    assert artifact["name"].endswith(".md")
    assert artifact["url"] == f"/api/chat/{job['job_id']}/artifacts/0"
    download = client.get(artifact["url"])
    assert download.status_code == 200
    assert "attachment" in download.headers["content-disposition"]
    assert download.text.startswith("## Short answer")
    assert client.get(f"/api/chat/{job['job_id']}/artifacts/9").status_code == 404


def _study_payload(count=5):
    return {
        "topic": "Photosynthesis",
        "mode": "framework",
        "summary": "Plants turn light into sugar.",
        "key_points": ["Chlorophyll captures light."],
        "flashcards": [{"front": f"Q{i}", "back": f"A{i}"} for i in range(count)],
        "quiz": [
            {"question": f"Question {i}?", "choices": ["A", "B", "C"], "answer_index": i % 3, "explanation": "Because."}
            for i in range(count)
        ],
    }


def test_chat_study_job(client, monkeypatch):
    import json

    calls = install_ai(monkeypatch, (json.dumps(_study_payload()), "gemini"))
    response = client.post("/api/chat", json={"message": "Make 5 flashcards and a quiz on photosynthesis."})
    assert response.status_code == 202
    job = response.json()
    assert job["route"] == "study"
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    result = done["result"]
    assert len(result["flashcards"]) == 5
    assert len(result["quiz"]) == 5
    assert result["mode_label"] == "Study framework"
    assert result["filename"] == "photosynthesis-study.md"
    assert result["provider"] == "gemini"
    assert result["markdown"].startswith("# Photosynthesis - Study Guide")
    assert calls[0]["expect_json"] is True
    assert calls[0]["skill"] == "study" or calls[0]["skill"] == server.STUDY_SKILL
    artifact = done["artifacts"][0]
    assert artifact["name"] == "photosynthesis-study.md"


def _deck_payload():
    return {
        "title": "The Water Cycle",
        "subtitle": "A grade 7 overview",
        "slides": [
            {"title": f"Step {i}", "bullets": ["First point here", "Second point here"], "notes": ""}
            for i in range(1, 6)
        ],
    }


def test_chat_pptx_job_builds_downloadable_deck(client, monkeypatch):
    import json

    calls = install_ai(monkeypatch, (json.dumps(_deck_payload()), "gemini"))
    response = client.post("/api/chat", json={"message": "Make a 6-slide deck on the water cycle for grade 7."})
    assert response.status_code == 202
    job = response.json()
    assert job["route"] == "pptx"
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    assert done["result"]["slides"] == 6
    assert done["result"]["title"] == "The Water Cycle"
    assert calls[0]["expect_json"] is True
    artifact = done["artifacts"][0]
    assert artifact["name"].endswith(".pptx")
    assert artifact["size"] > 1000
    download = client.get(artifact["url"])
    assert download.status_code == 200
    assert download.headers["content-type"].startswith(server.PPTX_MIME)
    deck = Presentation(io.BytesIO(download.content))
    assert len(deck.slides) == 6


def _fake_compile(stl_path, triangles=12):
    def fake(scad_path, target_stl, expected_width):
        target_stl.write_bytes(b"solid fake\nendsolid fake\n")
        return triangles, (100.0, 120.0, 150.0), target_stl.stat().st_size

    return fake


def test_chat_model_job_returns_stl_and_scad(client, monkeypatch, tmp_path):
    import json

    scad = "// part\n$fn = 32;\nwidth = 40;\ncube([width, 20, 10]);\n"
    install_ai(monkeypatch, (json.dumps({"scad": scad}), "gemini"))
    monkeypatch.setattr(server, "_compile_scad", _fake_compile(None))

    response = client.post("/api/chat", json={"message": "Design a printable wall hook for a broom."})
    assert response.status_code == 202
    job = response.json()
    assert job["route"] == "model"
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    assert done["result"]["triangles"] == 12
    assert done["result"]["scad"] == scad
    names = [item["name"] for item in done["artifacts"]]
    assert names[0].endswith(".stl") and names[1].endswith(".scad")
    stl = client.get(done["artifacts"][0]["url"])
    assert stl.status_code == 200
    assert stl.headers["content-type"].startswith("model/stl")
    scad_file = client.get(done["artifacts"][1]["url"])
    assert scad_file.text == scad


def test_chat_python_job_runs_snippet(client):
    response = client.post("/api/chat", json={"message": "/python print(6 * 7)"})
    assert response.status_code == 202
    job = response.json()
    assert job["route"] == "python"
    done = wait_for_job(client, job["job_id"], timeout=15)
    assert done["status"] == "done"
    assert done["result"]["stdout"] == "42\n"
    assert done["result"]["exit_code"] == 0
    assert done["result"]["timed_out"] is False
    assert done["provider"] == "sandbox"
    assert done["artifacts"][0]["name"] == "snippet.py"
    assert "print(6 * 7)" in client.get(done["artifacts"][0]["url"]).text


def test_route_override_on_api(client):
    response = client.post("/api/chat", json={"message": "print(40 + 2)", "route": "python"})
    assert response.status_code == 202
    job = response.json()
    assert job["route"] == "python"
    done = wait_for_job(client, job["job_id"], timeout=15)
    assert done["result"]["stdout"] == "42\n"


def test_chat_job_error_state(client, monkeypatch):
    install_ai(monkeypatch, local_ai.AIUnavailable("AI is unavailable. Ollama: not reachable."))
    response = client.post("/api/chat", json={"message": "Explain rainbows briefly."})
    assert response.status_code == 202
    job = response.json()
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "error"
    assert "AI is unavailable" in done["error"]
    assert done["result"] is None


def test_chat_job_cancel_running_job(client, monkeypatch):
    async def slow(prompt, skill=None, *, expect_json=False, system=None):
        await asyncio.sleep(5)
        return local_ai.AIResult(text="too late", provider="ollama")

    install_ai(monkeypatch, slow)
    response = client.post("/api/chat", json={"message": "Explain how rainbows form."})
    job = response.json()
    assert response.status_code == 202
    cancel = client.post(f"/api/chat/{job['job_id']}/cancel")
    assert cancel.status_code == 200
    cancelled = cancel.json()
    assert cancelled["status"] == "cancelled"
    assert cancelled["error"] is None
    again = client.get(f"/api/chat/{job['job_id']}").json()
    assert again["status"] == "cancelled"
    assert client.post("/api/chat/doesnotexist/cancel").status_code == 404
    assert client.get("/api/chat/doesnotexist").status_code == 404


def test_cancel_finished_job_keeps_result(client, monkeypatch):
    install_ai(monkeypatch, ("Done text", "gemini"))
    job = client.post("/api/chat", json={"message": "Say hi."}).json()
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    after = client.post(f"/api/chat/{job['job_id']}/cancel").json()
    assert after["status"] == "done"
    assert after["result"]["markdown"] == "Done text"


def test_task_handles_are_cleared_after_done_and_cancel(client, monkeypatch):
    install_ai(monkeypatch, ("Done text", "gemini"))
    done_job = client.post("/api/chat", json={"message": "Say hello."}).json()
    assert wait_for_job(client, done_job["job_id"])["status"] == "done"
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline:
        with server._CHAT_LOCK:
            if done_job["job_id"] not in server._CHAT_TASKS:
                break
        time.sleep(0.02)
    with server._CHAT_LOCK:
        assert done_job["job_id"] not in server._CHAT_TASKS

    async def slow(prompt, skill=None, *, expect_json=False, system=None):
        await asyncio.sleep(20)
        return local_ai.AIResult(text="too late", provider="ollama")

    install_ai(monkeypatch, slow)
    job = client.post("/api/chat", json={"message": "Explain gravity."}).json()
    assert client.post(f"/api/chat/{job['job_id']}/cancel").json()["status"] == "cancelled"
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline:
        with server._CHAT_LOCK:
            if job["job_id"] not in server._CHAT_TASKS:
                break
        time.sleep(0.02)
    with server._CHAT_LOCK:
        assert job["job_id"] not in server._CHAT_TASKS
        assert server._CHAT_JOBS[job["job_id"]]["status"] == "cancelled"


def test_chat_python_accepts_long_snippet(client):
    code = "x = 6 * 7\n" + "# padding line\n" * 400 + "print(x)\n"
    assert 6000 < len(code) < 20000
    response = client.post("/api/chat", json={"message": "/python " + code})
    assert response.status_code == 202
    job = response.json()
    assert job["route"] == "python"
    done = wait_for_job(client, job["job_id"], timeout=15)
    assert done["status"] == "done"
    assert done["result"]["stdout"] == "42\n"
    assert done["result"]["exit_code"] == 0
