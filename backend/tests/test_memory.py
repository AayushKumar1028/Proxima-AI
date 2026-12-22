"""Persistent MEMORY.md tests: read, write, validation, prompt injection."""
from __future__ import annotations

import json

import server
from conftest import install_ai, wait_for_job


def test_memory_get_when_missing(client):
    response = client.get("/api/memory")
    assert response.status_code == 200
    data = response.json()
    assert data["content"] == ""
    assert data["exists"] is False
    assert data["path"] == "backend/MEMORY.md"
    assert data["max_length"] == 20000


def test_memory_put_and_get_roundtrip(client):
    text = "# Preferences\n\n- Use metric units.\n- Keep answers short.\n"
    response = client.put("/api/memory", json={"content": text})
    assert response.status_code == 200
    saved = response.json()
    assert saved["content"] == text
    assert saved["exists"] is True
    assert saved["updated_at"]
    assert server.MEMORY_FILE.read_text(encoding="utf-8") == text
    fetched = client.get("/api/memory").json()
    assert fetched["content"] == text
    assert fetched["exists"] is True


def test_memory_can_be_cleared(client):
    client.put("/api/memory", json={"content": "Temporary rule."})
    cleared = client.put("/api/memory", json={"content": ""}).json()
    assert cleared["content"] == ""
    assert cleared["exists"] is True
    assert client.get("/api/memory").json()["content"] == ""


def test_memory_too_long_rejected(client):
    response = client.put("/api/memory", json={"content": "x" * 20001})
    assert response.status_code == 422


def test_memory_injected_into_chat_and_study_prompts(client, monkeypatch):
    client.put("/api/memory", json={"content": "Always answer with a short summary first."})
    calls = install_ai(monkeypatch, ("Short summary: done.", "gemini"))
    job = client.post("/api/chat", json={"message": "Explain rainbows."}).json()
    wait_for_job(client, job["job_id"])
    assert "Always answer with a short summary first." in (calls[0]["system"] or "")

    study = {
        "topic": "Rocks",
        "mode": "framework",
        "summary": "Rocks are minerals.",
        "key_points": ["Igneous rocks cool from magma."],
        "flashcards": [{"front": "Q", "back": "A"}],
        "quiz": [{"question": "Q?", "choices": ["A", "B"], "answer_index": 0, "explanation": "Because."}],
    }
    study_calls = install_ai(monkeypatch, (json.dumps(study), "gemini"))
    response = client.post("/api/study", json={"topic": "Rocks"})
    assert response.status_code == 200
    assert "Always answer with a short summary first." in (study_calls[0]["system"] or "")
