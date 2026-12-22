"""Deterministic intent router tests (plain language, slash commands, override)."""
from __future__ import annotations

import pytest
from fastapi import HTTPException

import server


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        ("Explain how solar panels turn light into electricity.", "chat"),
        ("What is 17 * 23?", "chat"),
        ("Help me brainstorm names for a coffee shop.", "chat"),
        ("Make a 6-slide deck on the water cycle for grade 7.", "pptx"),
        ("Create a presentation about renewable energy", "pptx"),
        ("Build me a PowerPoint on Roman aqueducts", "pptx"),
        ("Make 5 flashcards and a quiz on photosynthesis.", "study"),
        ("Quiz me on the French Revolution", "study"),
        ("I need exam prep for calculus limits", "study"),
        ("Design a printable wall hook for a 25 mm broom handle.", "model"),
        ("Design a 3D printable phone stand", "model"),
        ("Use OpenSCAD to make a cable clip", "model"),
        ("Compare sodium-ion and LFP batteries for home storage.", "research"),
        ("Give me a short brief on heat pump efficiency", "research"),
        ("Fact-check these claims about vitamin C", "research"),
    ],
)
def test_natural_language_routing(message, expected):
    assert server._detect_route(message) == expected
    assert server._plan_chat(message)["route"] == expected


@pytest.mark.parametrize(
    ("message", "route", "check"),
    [
        ("/pptx water cycle", "pptx", lambda p: p["topic"] == "water cycle" and p["slide_count"] == 6),
        ("/slides 8 slides on volcanoes", "pptx", lambda p: p["slide_count"] == 8),
        ("/study French Revolution", "study", lambda p: p["topic"] == "French Revolution" and p["count"] == 5),
        ("/quiz 6 flashcards on mitosis", "study", lambda p: p["count"] == 6),
        ("/flashcard rocks", "study", lambda p: p["topic"] == "rocks"),
        ("/cad a cable clip for 6 mm cable", "model", lambda p: p["prompt"] == "a cable clip for 6 mm cable"),
        ("/research Is lithium scarce?", "research", lambda p: p["query"] == "Is lithium scarce?"),
        ("/python print(6 * 7)", "python", lambda p: p["code"] == "print(6 * 7)"),
        ("/py ```python\nprint(1)\n```", "python", lambda p: p["code"] == "print(1)"),
        ("/chat Explain gravity", "chat", lambda p: p["message"] == "Explain gravity"),
    ],
)
def test_slash_commands(message, route, check):
    plan = server._plan_chat(message)
    assert plan["route"] == route
    assert check(plan["params"])


def test_slash_without_body_is_rejected():
    with pytest.raises(HTTPException) as info:
        server._plan_chat("/pptx")
    assert info.value.status_code == 422
    assert "after /pptx" in info.value.detail
    with pytest.raises(HTTPException) as info:
        server._plan_chat("/python")
    assert info.value.status_code == 422


def test_route_override_forces_worker():
    assert server._plan_chat("Is lithium scarce?", "research")["route"] == "research"
    assert server._plan_chat("print(2 + 2)", "python")["route"] == "python"
    assert server._plan_chat("Explain rainbows", "chat")["route"] == "chat"
    study = server._plan_chat("Make 5 flashcards on rocks", "study")
    assert study["route"] == "study" and study["params"]["count"] == 5


def test_notes_cue_splits_notes_from_topic():
    plan = server._plan_chat("Make flashcards from these notes: Water boils at 100 C.")
    assert plan["route"] == "study"
    assert plan["params"]["notes"] == "Water boils at 100 C."
    assert plan["params"]["topic"] == "Study notes"


def test_pptx_topic_cleanup_and_bounds():
    plan = server._plan_chat("Make a 99-slide deck on the water cycle for grade 7.")
    assert plan["route"] == "pptx"
    assert plan["params"]["slide_count"] == 12
    assert plan["params"]["topic"] == "water cycle for grade 7"


def test_chat_api_rejects_bad_slash(client):
    response = client.post("/api/chat", json={"message": "/pptx"})
    assert response.status_code == 422
    assert "after /pptx" in response.json()["detail"]


def test_unknown_slash_is_plain_chat(client):
    assert server._plan_chat("/bogus hello world")["route"] == "chat"
    install = client.post("/api/chat", json={"message": "/bogus hello world"})
    assert install.status_code == 202
    assert install.json()["route"] == "chat"
