"""Backwards compatibility for /api/pptx, /api/study, /api/model, /api/research."""
from __future__ import annotations

import io
import json

from pptx import Presentation

import server
from conftest import install_ai


def _deck_json():
    return json.dumps(
        {
            "title": "Solar Basics",
            "subtitle": "How panels work",
            "slides": [
                {"title": f"Idea {i}", "bullets": ["One clear point", "Another clear point"], "notes": "Talk slowly."}
                for i in range(1, 4)
            ],
        }
    )


def test_pptx_endpoint_streams_valid_deck(client, monkeypatch):
    calls = install_ai(monkeypatch, (_deck_json(), "gemini"))
    response = client.post("/api/pptx", json={"topic": "solar basics", "slide_count": 4})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith(server.PPTX_MIME)
    assert "solar-basics.pptx" in response.headers["content-disposition"]
    assert response.headers["x-proxima-slides"] == "4"
    assert response.headers["x-proxima-provider"] == "gemini"
    deck = Presentation(io.BytesIO(response.content))
    assert len(deck.slides) == 4
    assert calls[0]["skill"] == server.PP_SKILL
    assert calls[0]["expect_json"] is True


def test_pptx_validation(client):
    assert client.post("/api/pptx", json={"topic": "", "slide_count": 6}).status_code == 422
    assert client.post("/api/pptx", json={"topic": "x", "slide_count": 99}).status_code == 422


def test_study_endpoint_notes_mode(client, monkeypatch):
    payload = {
        "topic": "Osmosis",
        "mode": "notes",
        "summary": "Water moves across a membrane.",
        "key_points": ["Water moves to higher solute."],
        "flashcards": [{"front": "What moves?", "back": "Water."}],
        "quiz": [{"question": "What moves?", "choices": ["Water", "Salt"], "answer_index": 0, "explanation": "Water moves."}],
    }
    calls = install_ai(monkeypatch, (json.dumps(payload), "gemini"))
    response = client.post("/api/study", json={"topic": "Osmosis", "notes": "Water moves across membranes.", "count": 5})
    assert response.status_code == 200
    data = response.json()
    assert data["mode"] == "notes"
    assert data["mode_label"] == "Built from your notes"
    assert data["filename"] == "osmosis-study.md"
    assert data["provider"] == "gemini"
    assert data["markdown"].startswith("# Osmosis - Study Guide")
    assert "Water moves across membranes." in calls[0]["prompt"]
    assert calls[0]["skill"] == server.STUDY_SKILL


def test_study_validation(client):
    assert client.post("/api/study", json={"topic": "x", "count": 99}).status_code == 422


def test_model_template_mode_backcompat(client, monkeypatch):
    def fake_compile(scad_path, stl_path, expected_width):
        stl_path.write_bytes(b"solid stand\nendsolid stand\n")
        return 24, (100.0, 120.0, 150.0), stl_path.stat().st_size

    monkeypatch.setattr(server, "_compile_scad", fake_compile)
    response = client.post("/api/model", json={})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("model/stl")
    assert "proxima-stand-100x120x150.stl" in response.headers["content-disposition"]
    assert response.headers["x-proxima-triangles"] == "24"
    assert response.content.startswith(b"solid stand")
    assert response.headers["x-proxima-provider"] == "template"


def test_model_prompt_mode_backcompat(client, monkeypatch):
    scad = "// hook\n$fn = 32;\nwidth = 30;\ncube([width, 20, 10]);\n"
    install_ai(monkeypatch, (json.dumps({"scad": scad}), "ollama"))

    def fake_compile(scad_path, stl_path, expected_width):
        assert scad_path.read_text(encoding="utf-8") == scad or scad in scad_path.read_text(encoding="utf-8")
        assert expected_width is None
        stl_path.write_bytes(b"solid hook\nendsolid hook\n")
        return 18, (30.0, 20.0, 10.0), stl_path.stat().st_size

    monkeypatch.setattr(server, "_compile_scad", fake_compile)
    response = client.post("/api/model", json={"prompt": "a wall hook for a broom"})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("model/stl")
    assert response.headers["x-proxima-provider"] == "ollama"
    assert response.headers["content-disposition"].endswith('.stl"')


def test_model_rejects_blocked_scad(client, monkeypatch):
    bad = "// bad\ninclude <other.scad>\nuse <thing.scad>\ncube([10, 10, 10]);\n"
    install_ai(monkeypatch, (json.dumps({"scad": bad}), "gemini"))
    response = client.post("/api/model", json={"prompt": "a wall hook for a broom"})
    assert response.status_code == 422
    assert "blocked OpenSCAD feature" in response.json()["detail"]


def test_research_job_endpoints(client, monkeypatch):
    install_ai(monkeypatch, ("## Brief\n\nSodium-ion is improving.", "gemini"))
    response = client.post("/api/research", json={"query": "Sodium-ion batteries"})
    assert response.status_code == 202
    job = response.json()
    assert job["id"]
    assert job["query"] == "Sodium-ion batteries"
    status = client.get(f"/api/research/{job['id']}")
    assert status.status_code == 200
    data = status.json()
    assert data["status"] == "done"
    assert data["result"] == "## Brief\n\nSodium-ion is improving."
    assert data["provider"] == "gemini"
    assert client.get("/api/research/unknown").status_code == 404
    assert client.post("/api/research", json={"query": "x"}).status_code == 422
