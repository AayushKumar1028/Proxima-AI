"""Desktop first-launch onboarding persistence and validation."""
from __future__ import annotations

import json

from conftest import DESKTOP


def test_onboarding_requires_desktop_mode(client):
    assert client.get("/api/onboarding").status_code == 403
    assert client.put("/api/onboarding", json={"name": "Aayush"}).status_code == 403
    assert client.get("/api/onboarding", headers={"X-Proxima-Mode": "web"}).status_code == 403


def test_onboarding_defaults_are_incomplete(client):
    response = client.get("/api/onboarding", headers=DESKTOP)
    assert response.status_code == 200
    assert response.json() == {
        "completed": False,
        "name": "",
        "tone": "",
        "role": "",
        "completed_at": None,
    }


def test_onboarding_saves_locally_and_persists(client, tmp_path):
    first = client.put(
        "/api/onboarding",
        json={"name": "  Aayush  ", "tone": "Warm and direct", "role": "Student"},
        headers=DESKTOP,
    )
    assert first.status_code == 200
    data = first.json()
    assert data["name"] == "Aayush"
    assert data["tone"] == "Warm and direct"
    assert data["role"] == "Student"
    assert data["completed"] is False
    assert data["completed_at"] is None

    settings_file = tmp_path / "settings.json"
    stored = json.loads(settings_file.read_text(encoding="utf-8"))
    assert stored["onboarding"]["name"] == "Aayush"
    assert stored["onboarding"]["completed"] is False

    done = client.put("/api/onboarding", json={"completed": True}, headers=DESKTOP)
    assert done.status_code == 200
    finished = done.json()
    assert finished["completed"] is True
    assert finished["completed_at"]
    assert finished["name"] == "Aayush"
    assert settings_file.stat().st_mode & 0o777 == 0o600

    again = client.get("/api/onboarding", headers=DESKTOP)
    assert again.json() == finished


def test_onboarding_complete_requires_a_name(client):
    response = client.put("/api/onboarding", json={"completed": True}, headers=DESKTOP)
    assert response.status_code == 422
    assert "name" in response.json()["detail"].lower()
    assert client.get("/api/onboarding", headers=DESKTOP).json()["completed"] is False


def test_onboarding_reopen_clears_completed_at(client):
    client.put("/api/onboarding", json={"name": "Mira", "completed": True}, headers=DESKTOP)
    reopened = client.put("/api/onboarding", json={"completed": False}, headers=DESKTOP)
    assert reopened.status_code == 200
    assert reopened.json()["completed"] is False
    assert reopened.json()["completed_at"] is None
    assert reopened.json()["name"] == "Mira"


def test_onboarding_rejects_bad_values(client):
    for payload in (
        {"unknown": True},
        {"name": "x" * 61},
        {"tone": "x" * 61},
        {"role": "x" * 81},
        {"name": "Bad\x00Name"},
        {"tone": "line\nbreak"},
        {"completed": "not-a-bool"},
    ):
        response = client.put("/api/onboarding", json=payload, headers=DESKTOP)
        assert response.status_code == 422, payload


def test_desktop_client_has_onboarding_wizard_markup_and_api():
    root = __import__("pathlib").Path(__file__).resolve().parents[2]
    html = (root / "desktop" / "index.html").read_text(encoding="utf-8")
    js = (root / "desktop" / "src" / "main.js").read_text(encoding="utf-8")
    for marker in (
        'id="onboarding"',
        'id="onboarding-name"',
        'id="onboarding-providers"',
        'id="onboarding-skills"',
        'id="onboarding-mcp"',
        'id="onboarding-finish"',
        'id="settings-onboarding"',
    ):
        assert marker in html, marker
    assert "/api/onboarding" in js
    assert "/api/skills" in js
    assert "/api/mcp" in js
    assert "/api/workers" in js
    assert "chat-artifact-row" in js
    assert "Skip for now" in js
    assert "chat-artifact-row" in (root / "desktop" / "src" / "styles.css").read_text(encoding="utf-8")
