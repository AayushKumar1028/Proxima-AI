"""Interactive study app payload metadata and UI wiring."""
from __future__ import annotations

import json
from pathlib import Path

import server
from conftest import install_ai


def web_html() -> str:
    return (Path(__file__).resolve().parents[2] / "web" / "index.html").read_text(encoding="utf-8")


def _study_payload(topic: str = "Photosynthesis & Cells!"):
    return {
        "topic": topic,
        "mode": "framework",
        "summary": "Plants turn light into chemical energy.",
        "key_points": ["Chlorophyll captures light.", "The Calvin cycle builds sugar."],
        "flashcards": [
            {"front": "Where does light capture happen?", "back": "In the thylakoid membrane."},
            {"front": "What does the Calvin cycle build?", "back": "Sugar."},
            {"front": "What pigment captures light?", "back": "Chlorophyll."},
        ],
        "quiz": [
            {"question": "What captures light?", "choices": ["Chlorophyll", "Water", "Oxygen"], "answer_index": 0, "explanation": "Chlorophyll is the pigment."},
            {"question": "Where does the Calvin cycle happen?", "choices": ["Thylakoid", "Stroma", "Roots"], "answer_index": 1, "explanation": "It runs in the stroma."},
            {"question": "What gas is released?", "choices": ["Nitrogen", "Methane", "Oxygen"], "answer_index": 2, "explanation": "Oxygen leaves the plant."},
        ],
    }


def test_study_endpoint_adds_progress_key_and_stable_item_ids(client, monkeypatch):
    install_ai(monkeypatch, (json.dumps(_study_payload("Cell Energy")), "gemini"))
    first = client.post("/api/study", json={"topic": "Photosynthesis & Cells!", "count": 3})
    assert first.status_code == 200, first.text
    data = first.json()
    expected_key = server._study_topic_key("Photosynthesis & Cells!")
    assert expected_key.startswith("photosynthesis-cells-")
    assert data["topic_key"] == expected_key
    assert data["topic_key"] != server._study_topic_key("Cell Energy")
    assert data["progress_key"] == f"proxima-study-progress-v1:{expected_key}"

    card_ids = [card["id"] for card in data["flashcards"]]
    quiz_ids = [item["id"] for item in data["quiz"]]
    assert len(card_ids) == 3 and len(set(card_ids)) == 3
    assert len(quiz_ids) == 3 and len(set(quiz_ids)) == 3
    assert all(item_id.startswith("card-") for item_id in card_ids)
    assert all(item_id.startswith("quiz-") for item_id in quiz_ids)

    install_ai(monkeypatch, (json.dumps(_study_payload("Cell Energy")), "gemini"))
    second = client.post("/api/study", json={"topic": "Photosynthesis & Cells!", "count": 3}).json()
    assert [card["id"] for card in second["flashcards"]] == card_ids
    assert [item["id"] for item in second["quiz"]] == quiz_ids
    assert second["progress_key"] == data["progress_key"]

    changed = _study_payload("Cell Energy")
    changed["flashcards"][0]["back"] = "Inside the chloroplast thylakoids."
    changed["quiz"][0]["choices"] = ["Chlorophyll", "Soil", "Oxygen"]
    install_ai(monkeypatch, (json.dumps(changed), "gemini"))
    third = client.post("/api/study", json={"topic": "Photosynthesis & Cells!", "count": 3}).json()
    assert third["flashcards"][0]["id"] != card_ids[0]
    assert third["quiz"][0]["id"] != quiz_ids[0]
    assert third["flashcards"][1]["id"] == card_ids[1]
    assert third["progress_key"] == data["progress_key"]


def test_study_topic_key_handles_non_latin_topics(client, monkeypatch):
    install_ai(monkeypatch, (json.dumps(_study_payload("生物学")), "gemini"))
    biology = client.post("/api/study", json={"topic": "生物学", "count": 3}).json()
    install_ai(monkeypatch, (json.dumps(_study_payload("化学")), "gemini"))
    chemistry = client.post("/api/study", json={"topic": "化学", "count": 3}).json()
    assert biology["topic_key"].startswith("study-")
    assert chemistry["topic_key"].startswith("study-")
    assert biology["topic_key"] != chemistry["topic_key"]
    assert biology["progress_key"] == f"proxima-study-progress-v1:{biology['topic_key']}"
    assert chemistry["progress_key"] == f"proxima-study-progress-v1:{chemistry['topic_key']}"
    install_ai(monkeypatch, (json.dumps(_study_payload("C++")), "gemini"))
    cpp = client.post("/api/study", json={"topic": "C++", "count": 3}).json()
    install_ai(monkeypatch, (json.dumps(_study_payload("C")), "gemini"))
    c_lang = client.post("/api/study", json={"topic": "C", "count": 3}).json()
    assert cpp["topic_key"].startswith("c-") and c_lang["topic_key"].startswith("c-")
    assert cpp["topic_key"] != c_lang["topic_key"]


def test_study_ui_has_flip_deck_quiz_mode_and_saved_progress():
    html = web_html()
    for token in (
        "var STUDY_PROGRESS_PREFIX = 'proxima-study-progress-v1:';",
        "function studyTopicSlug(value)",
        "function studyItemFallbackId(prefix, parts)",
        "function studyProgressKeyFor(data)",
        "function cleanStudyProgress(raw)",
        "function loadStudyProgress(key)",
        "function saveStudyProgress(key, progress)",
        "function mergeStudyAttempts(existing, incoming)",
        "localStorage.getItem(key)",
        "localStorage.setItem(key, JSON.stringify(progress))",
        "data.progress_key",
        "data.topic_key",
        "function buildStudyNode(data)",
        "study-deck study-interactive",
        "flip-card",
        "flip-back",
        "aria-keyshortcuts",
        "flipCard.setAttribute('aria-pressed',",
        "frontFace.setAttribute('aria-hidden',",
        "backFace.setAttribute('aria-hidden',",
        "frontFace.setAttribute('inert', '')",
        "backFace.setAttribute('inert', '')",
        "function updateFlipCardLabel()",
        "plainSpeechText(String(raw == null ? '' : raw))",
        "Object.assign({}, latest.flashMarks, flashMarks)",
        "event.code === 'Space'",
        "key === 'ArrowLeft'",
        "key === 'ArrowRight'",
        "deck-review",
        "'Review again'",
        "deck-got",
        "'Got it'",
        "function gradeFlash(mark)",
        "deck-dot",
        "quiz-retry-missed",
        "Retry missed questions",
        "Restart full quiz",
        "quiz-summary",
        "quiz-card",
        "quiz-next",
        "See score",
        "Next question",
        "function finishQuiz()",
        "function startQuiz(ids, retry)",
        "latest.quiz.attempts = mergeStudyAttempts(latest.quiz.attempts, [attempt]);",
        "Best full score:",
        "flash-print-item",
        "quiz-print-item",
        ".flip-card.is-flipped .flip-inner{transform:rotateY(180deg)}",
        ".flip-inner{display:grid;width:100%;transform-style:preserve-3d",
        ".flip-inner,.quiz-bar-fill{transition:none!important}",
        ".flash-print,.quiz-print{display:none}",
        ".flash-print,.quiz-print{display:grid !important",
        ".study-interactive,.study-progress-line",
        ".quiz-answer-print{display:none}",
        ".quiz-answer-print{display:block !important",
    ):
        assert token in html, token
