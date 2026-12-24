"""Strict desktop category routing, Settings routing table, and route badges."""
from __future__ import annotations

import asyncio
import io
import json
from pathlib import Path

from pptx import Presentation

import local_ai
import orchestrator
import providers
import server
from conftest import DESKTOP, wait_for_job


def _enable(client, provider_id, key="test-key-1234567890", **extra):
    payload = {"enabled": True, "auth": "api_key", "api_key": key, **extra}
    response = client.put(f"/api/providers/{provider_id}", json=payload, headers=DESKTOP)
    assert response.status_code == 200, response.text
    return response.json()["provider"]


def _mock_complete(monkeypatch, handler):
    calls = []

    async def fake(provider_id, *, system="", user, expect_json=False):
        calls.append({"provider": provider_id, "system": system, "user": user, "expect_json": expect_json})
        value = handler(provider_id, user, expect_json)
        if isinstance(value, Exception):
            raise value
        return providers.ProviderResult(text=value, provider=provider_id, model="test-model")

    monkeypatch.setattr(providers, "complete", fake)
    return calls


def _mock_qa(monkeypatch, final_text="Polished answer."):
    calls = []

    async def fake_ask_ollama(
        prompt, config, *, expect_json=False, system=None, model=None, temperature=0.3, timeout=None
    ):
        calls.append({"prompt": prompt, "system": system or "", "expect_json": expect_json, "timeout": timeout})
        if "You are Ollama QA" not in (system or ""):
            raise AssertionError("unexpected non-QA Ollama prompt in this test")
        return json.dumps({"final": final_text, "qa_notes": "Checked.", "changed": True})

    monkeypatch.setattr(local_ai, "_ask_ollama", fake_ask_ollama)
    return calls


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


def _deck_payload(content_slides=5):
    return {
        "title": "The Water Cycle",
        "subtitle": "A grade 7 overview",
        "slides": [
            {"title": f"Step {i}", "bullets": ["First point here", "Second point here"], "notes": ""}
            for i in range(1, content_slides + 1)
        ],
    }


def test_strict_categories_and_instant_keyword_rules():
    cases = {
        "cad": [
            "Design a 3D printable phone stand.",
            "Create an OpenSCAD bracket with 4 mm screw holes.",
            "Generate an STL for a wall hook.",
            "Make a printable enclosure for a sensor.",
        ],
        "code": [
            "Debug this Python function with a stack trace.",
            "Refactor this React component to use hooks.",
            "Fix this terminal error: command not found.",
            "Write a bash script to rename files.",
            "```python\nprint(1)\n```",
        ],
        "research": [
            "Compare sodium-ion and LFP batteries for home storage.",
            "Fact-check this claim about heat pumps.",
            "Look up the latest news on solar tariffs.",
            "Research the latest trade-offs of React vs Vue.",
        ],
        "study": [
            "Make 5 flashcards and a quiz on photosynthesis.",
            "Create a study guide for biology.",
            "Quiz me on fractions.",
            "Help me revise for my exam.",
        ],
        "pptx": [
            "Make a 6-slide PowerPoint deck on the water cycle.",
            "Create a presentation about heat pumps.",
            "Build a slide deck for the quarterly review.",
        ],
        "general": [
            "Write a short poem about rain.",
            "Brainstorm names for a coffee shop.",
            "Explain how tides work.",
            "Draft a friendly email to a client.",
        ],
    }
    for expected, prompts in cases.items():
        for prompt in prompts:
            assert orchestrator.classify_rules(prompt) == expected, prompt
    # Keyword precedence: slide deck wins over comparisons, CAD wins over code words.
    assert orchestrator.classify_rules("Make a 6-slide deck comparing solar and wind.") == "pptx"
    assert orchestrator.classify_rules("Design a 3D printable bracket and a study guide plan.") == "cad"
    assert orchestrator.classify_rules("Create an OpenSCAD model with a Python script.") == "cad"
    # More specific study cues win over code words; strong research stays research.
    assert orchestrator.classify_rules("Make a study guide for Python functions.") == "study"
    assert orchestrator.classify_rules("Research the latest trade-offs of React vs Vue.") == "research"
    assert orchestrator.classify_rules("Write a Python script to compare two CSV files.") == "code"
    # Route overrides map to strict categories.
    assert orchestrator.classify_rules("anything", route="model") == "cad"
    assert orchestrator.classify_rules("anything", route="pptx") == "pptx"
    assert orchestrator.classify_rules("anything", route="study") == "study"
    assert orchestrator.classify_rules("anything", route="research") == "research"
    # Ambiguous prompts return None so the local Ollama classifier decides.
    assert orchestrator.classify_rules("Moonlit tides and currents") is None
    assert orchestrator.classify_rules("Tides", category="research") == "research"


def test_ambiguous_prompt_uses_local_ollama_classifier(monkeypatch):
    calls = []

    async def fake_classifier(text):
        calls.append(text)
        if text == "Moonlit tides":
            return "research"
        if text == "Nonsense answer":
            return "not-a-category"
        if text == "Classifier crash":
            raise RuntimeError("ollama died")
        return "general"

    monkeypatch.setattr(local_ai, "classify_category", fake_classifier)
    assert asyncio.run(orchestrator.classify_category("Moonlit tides")) == "research"
    assert calls == ["Moonlit tides"]
    assert asyncio.run(orchestrator.classify_category("Nonsense answer")) == "general"
    assert asyncio.run(orchestrator.classify_category("Classifier crash")) == "general"
    # Clear keyword prompts never ask the classifier.
    assert asyncio.run(orchestrator.classify_category("Design an OpenSCAD phone stand.")) == "cad"
    assert asyncio.run(orchestrator.classify_category("Debug this Python function.")) == "code"
    assert asyncio.run(orchestrator.classify_category("Make a slide deck about rocks.")) == "pptx"
    assert calls == ["Moonlit tides", "Nonsense answer", "Classifier crash"]


def test_local_ai_classifier_wrapper_is_lightweight_and_safe(monkeypatch):
    seen = []

    async def fake_ask(prompt, config, **kwargs):
        seen.append({"prompt": prompt, **kwargs})
        return "  CODE\n"

    monkeypatch.setattr(local_ai, "_ask_ollama", fake_ask)
    assert asyncio.run(local_ai.classify_category("A vague request about components")) == "code"
    assert len(seen) == 1
    assert seen[0]["timeout"] == 4.0
    assert seen[0]["expect_json"] is False
    assert seen[0]["temperature"] == 0.0
    assert "cad: 3D models, OpenSCAD, STL, printable parts" in seen[0]["prompt"]
    assert "<request>" in seen[0]["prompt"]

    async def weird(prompt, config, **kwargs):
        return "I am not sure, maybe cooking."

    monkeypatch.setattr(local_ai, "_ask_ollama", weird)
    assert asyncio.run(local_ai.classify_category("A vague request")) is None

    async def down(prompt, config, **kwargs):
        raise local_ai.OllamaUnavailable("Ollama is not reachable")

    monkeypatch.setattr(local_ai, "_ask_ollama", down)
    assert asyncio.run(local_ai.classify_category("A vague request")) is None


def test_route_badge_examples():
    assert orchestrator.route_badge("code", "copilot") == "CODE · COPILOT"
    assert orchestrator.route_badge("cad", "open") == "CAD · OPENSCAD"
    assert orchestrator.route_badge("research", "perplexity") == "RESEARCH · PERPLEXITY"
    assert orchestrator.route_badge("study", "study") == "STUDY · LOCAL"
    assert orchestrator.route_badge("pptx", "pptx") == "PPTX · LOCAL"
    assert orchestrator.route_badge("general", "claude") == "GENERAL · CLAUDE"
    assert orchestrator.route_badge("general", "openai") == "GENERAL · CHATGPT"


def test_routing_table_defaults_api_and_validation(client, monkeypatch):
    assert client.get("/api/routing").status_code == 403
    assert client.put("/api/routing/code", json={"primary": "claude"}).status_code == 403

    response = client.get("/api/routing", headers=DESKTOP)
    assert response.status_code == 200, response.text
    data = response.json()
    categories = {item["id"]: item for item in data["categories"]}
    assert list(categories) == ["cad", "code", "research", "study", "pptx", "general"]
    assert data["routing"] == orchestrator.default_routing()

    cad = categories["cad"]
    assert cad["primary"] == "open"
    assert cad["fallbacks"] == ["ollama"]
    assert cad["local"] is True
    assert cad["skill"] == "openscad-cad"
    assert cad["skill_path"] == ".agents/skills/openscad-cad/SKILL.md"
    assert cad["endpoint"] == "/api/model"
    cad_options = {item["id"] for item in cad["options"]}
    assert cad_options == {"open", "ollama"}
    assert "gemini" not in cad_options

    assert categories["code"]["primary"] == "copilot"
    assert categories["code"]["fallbacks"] == ["claude", "ollama"]
    assert categories["research"]["primary"] == "perplexity"
    assert categories["research"]["fallbacks"] == ["openai", "gemini", "ollama"]
    assert categories["study"]["primary"] == "study"
    assert categories["study"]["fallbacks"] == ["ollama"]
    assert categories["study"]["skill"] == "school-study-prep"
    assert categories["study"]["skill_path"] == ".agents/skills/school-study-prep/SKILL.md"
    assert categories["study"]["endpoint"] == "/api/study"
    assert categories["pptx"]["primary"] == "pptx"
    assert categories["pptx"]["fallbacks"] == ["ollama"]
    assert categories["pptx"]["skill"] == "powerpoint-designer"
    assert categories["pptx"]["skill_path"] == ".agents/skills/powerpoint-designer/SKILL.md"
    assert categories["pptx"]["endpoint"] == "/api/pptx"
    general = categories["general"]
    assert general["primary"] == "balanced"
    assert general["fallbacks"] == ["ollama"]
    general_options = {item["id"] for item in general["options"]}
    assert {"balanced", "claude", "gemini", "openai", "ollama"} <= general_options
    balanced = next(item for item in general["options"] if item["id"] == "balanced")
    assert "Claude" in balanced["label"] and "Gemini" in balanced["label"] and "ChatGPT" in balanced["label"]

    targets = {item["id"]: item for item in data["targets"]}
    assert targets["open"]["badge"] == "OPENSCAD" and targets["open"]["kind"] == "local"
    assert targets["openai"]["label"] == "ChatGPT"
    assert targets["copilot"]["label"] == "GitHub Copilot"

    # Valid swap persists with owner-only settings permissions and keeps other keys.
    local_ai.write_settings({"ollama_model": "qwen2.5-coder:7b"})
    updated = client.put(
        "/api/routing/code",
        json={"primary": "claude", "fallbacks": ["openai", "ollama"]},
        headers=DESKTOP,
    )
    assert updated.status_code == 200, updated.text
    body = updated.json()
    assert body["routing"]["code"] == {"primary": "claude", "fallbacks": ["openai", "ollama"]}
    code_entry = next(item for item in body["categories"] if item["id"] == "code")
    assert code_entry["primary"] == "claude" and code_entry["fallbacks"] == ["openai", "ollama"]
    settings = local_ai.read_settings()
    assert settings["ollama_model"] == "qwen2.5-coder:7b"
    assert settings["routing"]["code"] == {"primary": "claude", "fallbacks": ["openai", "ollama"]}
    assert (local_ai.settings_path().stat().st_mode & 0o777) == 0o600
    assert client.get("/api/routing", headers=DESKTOP).json()["routing"]["code"]["primary"] == "claude"

    # CAD cannot be pointed at a cloud provider, especially not Gemini.
    bad_cad = client.put("/api/routing/cad", json={"primary": "gemini"}, headers=DESKTOP)
    assert bad_cad.status_code == 422
    assert "CAD" in bad_cad.json()["detail"]
    bad_cad_fallback = client.put("/api/routing/cad", json={"fallbacks": ["gemini"]}, headers=DESKTOP)
    assert bad_cad_fallback.status_code == 422
    assert client.put("/api/routing/code", json={"primary": "open"}, headers=DESKTOP).status_code == 422
    assert client.put("/api/routing/banana", json={"primary": "claude"}, headers=DESKTOP).status_code == 404
    assert client.put("/api/routing/code", json={"primary": "claude", "bogus": 1}, headers=DESKTOP).status_code == 422

    # Duplicate/primary entries are cleaned out of fallbacks.
    cleaned = client.put(
        "/api/routing/code",
        json={"primary": "claude", "fallbacks": ["claude", "claude", "ollama"]},
        headers=DESKTOP,
    )
    assert cleaned.status_code == 200
    assert cleaned.json()["routing"]["code"]["fallbacks"] == ["ollama"]

    # Bulk update and reset.
    bulk = client.put(
        "/api/routing",
        json={
            "routing": {
                "research": {"primary": "openai", "fallbacks": ["gemini", "ollama"]},
                "code": {"primary": "copilot"},
            }
        },
        headers=DESKTOP,
    )
    assert bulk.status_code == 200, bulk.text
    bulk_data = bulk.json()["routing"]
    assert bulk_data["research"] == {"primary": "openai", "fallbacks": ["gemini", "ollama"]}
    assert bulk_data["code"]["primary"] == "copilot"
    reset_one = client.put("/api/routing/code", json={"reset": True}, headers=DESKTOP)
    assert reset_one.status_code == 200
    assert reset_one.json()["routing"]["code"] == orchestrator.default_routing()["code"]
    reset_all = client.post("/api/routing/reset", headers=DESKTOP)
    assert reset_all.status_code == 200
    assert reset_all.json()["routing"] == orchestrator.default_routing()
    assert local_ai.read_settings()["routing"] == orchestrator.default_routing()
    assert local_ai.read_settings()["ollama_model"] == "qwen2.5-coder:7b"


def _fake_compile(stl_path, triangles=12):
    def fake(scad_path, target_stl, expected_width):
        target_stl.write_bytes(b"solid fake\nendsolid fake\n")
        return triangles, (100.0, 120.0, 150.0), target_stl.stat().st_size

    return fake


def test_cad_uses_local_openscad_worker_and_never_calls_gemini(client, monkeypatch):
    _enable(client, "gemini", key="AIza-test-secret-1234567890")
    _enable(client, "claude", key="sk-ant-test-secret-1234567890")
    cloud_calls = []

    async def forbidden_complete(*args, **kwargs):
        cloud_calls.append((args, kwargs))
        raise AssertionError("CAD must never call a cloud provider")

    monkeypatch.setattr(providers, "complete", forbidden_complete)
    scad = "// part\n$fn = 32;\nwidth = 40;\ncube([width, 20, 10]);\n"
    local_calls = []

    async def fake_local(prompt, skill=None, *, expect_json=False, system=None):
        local_calls.append({"prompt": prompt, "skill": skill, "expect_json": expect_json, "system": system or ""})
        return local_ai.AIResult(text=json.dumps({"scad": scad}), provider="ollama", model="llama3.2:3b")

    monkeypatch.setattr(local_ai, "ask_detailed", fake_local)
    monkeypatch.setattr(server, "_compile_scad", _fake_compile(None))

    # Direct /api/model desktop route.
    response = client.post(
        "/api/model",
        json={"prompt": "Design a printable wall hook for a broom."},
        headers=DESKTOP,
    )
    assert response.status_code == 200, response.text
    assert response.headers["x-proxima-provider"] == "open"
    assert response.headers["x-proxima-badge"] == "CAD - OPENSCAD"
    assert response.headers["content-type"].startswith("model/stl")
    assert cloud_calls == []
    assert len(local_calls) == 1
    assert local_calls[0]["expect_json"] is True
    assert 'skill name="openscad-cad"' in local_calls[0]["system"]
    assert "Project rules from AGENTS.md" in local_calls[0]["system"]

    # /api/orchestrate desktop category cad stays local.
    orchestrated = client.post(
        "/api/orchestrate",
        json={"message": "Design a 3D printable bracket for a workbench."},
        headers=DESKTOP,
    )
    assert orchestrated.status_code == 200, orchestrated.text
    data = orchestrated.json()
    assert data["category"] == "cad"
    assert data["task_type"] == "cad"
    assert data["provider"] == "open"
    assert data["target"] == "open"
    assert data["badge"] == "CAD · OPENSCAD"
    assert data["route_badge"] == "CAD · OPENSCAD"
    assert data["fallback"] is False
    assert data["qa"]["status"] == "skipped"
    assert data["attempted"] == []
    assert data["final"].startswith("Compiled ")
    assert data["filename"].endswith(".stl")
    assert data["scad"] == scad
    assert data["artifacts"][0]["name"].endswith(".stl")
    assert cloud_calls == []
    assert len(local_calls) == 2
    assert local_calls[1]["expect_json"] is True
    assert 'skill name="openscad-cad"' in local_calls[1]["system"]

    # /api/chat desktop keyword route model compiles locally and shows the CAD badge.
    job_response = client.post(
        "/api/chat",
        json={"message": "Design a 3D printable bracket for a workbench."},
        headers=DESKTOP,
    )
    assert job_response.status_code == 202
    job = job_response.json()
    assert job["route"] == "model"
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done", done
    assert done["provider"] == "open"
    assert done["badge"] == "CAD · OPENSCAD"
    assert done["route_badge"] == "CAD · OPENSCAD"
    assert done["result"]["provider"] == "open"
    assert done["result"]["category"] == "cad"
    assert done["result"]["route_badge"] == "CAD · OPENSCAD"
    assert done["result"]["qa"]["status"] == "skipped"
    assert done["result"]["scad"] == scad
    assert [item["name"].rsplit(".", 1)[-1] for item in done["artifacts"]] == ["stl", "scad"]
    assert cloud_calls == []
    assert len(local_calls) == 3
    assert local_calls[2]["expect_json"] is True
    assert 'skill name="openscad-cad"' in local_calls[2]["system"]

    # Choosing Ollama for CAD stays local and keeps provider/target/badge consistent.
    swapped = client.put("/api/routing/cad", json={"primary": "ollama"}, headers=DESKTOP)
    assert swapped.status_code == 200, swapped.text
    ollama_response = client.post(
        "/api/model",
        json={"prompt": "Design a printable wall hook for a broom."},
        headers=DESKTOP,
    )
    assert ollama_response.status_code == 200, ollama_response.text
    assert ollama_response.headers["x-proxima-provider"] == "ollama"
    assert ollama_response.headers["x-proxima-badge"] == "CAD - OLLAMA"
    assert cloud_calls == []
    assert len(local_calls) == 4


def test_study_and_pptx_desktop_builders_stay_local(client, monkeypatch):
    _enable(client, "gemini", key="AIza-test-secret-1234567890")
    _enable(client, "claude", key="sk-ant-test-secret-1234567890")
    cloud_calls = []

    async def forbidden_complete(*args, **kwargs):
        cloud_calls.append((args, kwargs))
        raise AssertionError("study/pptx must never call cloud providers")

    monkeypatch.setattr(providers, "complete", forbidden_complete)
    local_calls = []

    async def fake_local(prompt, skill=None, *, expect_json=False, system=None):
        text = system or ""
        local_calls.append({"prompt": prompt, "skill": skill, "expect_json": expect_json, "system": text})
        if "powerpoint-designer" in text:
            return local_ai.AIResult(text=json.dumps(_deck_payload(5)), provider="ollama", model="llama3.2:3b")
        return local_ai.AIResult(text=json.dumps(_study_payload(5)), provider="ollama", model="llama3.2:3b")

    monkeypatch.setattr(local_ai, "ask_detailed", fake_local)

    study_job = client.post(
        "/api/chat",
        json={"message": "Make 5 flashcards and a quiz on photosynthesis."},
        headers=DESKTOP,
    )
    assert study_job.status_code == 202
    study_public = study_job.json()
    assert study_public["route"] == "study"
    study = wait_for_job(client, study_public["job_id"])
    assert study["status"] == "done", study
    assert study["provider"] == "study"
    assert study["badge"] == "STUDY · LOCAL"
    assert study["route_badge"] == "STUDY · LOCAL"
    assert study["result"]["provider"] == "study"
    assert study["result"]["category"] == "study"
    assert study["result"]["route_badge"] == "STUDY · LOCAL"
    assert study["result"]["qa"]["status"] == "skipped"
    assert len(study["result"]["flashcards"]) == 5
    assert study["result"]["filename"].endswith("-study.md")
    assert study["artifacts"][0]["name"] == study["result"]["filename"]
    assert 'skill name="school-study-prep"' in local_calls[0]["system"]
    assert "Project rules from AGENTS.md" in local_calls[0]["system"]

    pptx_job = client.post(
        "/api/chat",
        json={"message": "Make a 6-slide deck on the water cycle for grade 7."},
        headers=DESKTOP,
    )
    assert pptx_job.status_code == 202
    pptx_public = pptx_job.json()
    assert pptx_public["route"] == "pptx"
    pptx_done = wait_for_job(client, pptx_public["job_id"])
    assert pptx_done["status"] == "done", pptx_done
    assert pptx_done["provider"] == "pptx"
    assert pptx_done["badge"] == "PPTX · LOCAL"
    assert pptx_done["route_badge"] == "PPTX · LOCAL"
    assert pptx_done["result"]["slides"] == 6
    assert pptx_done["result"]["category"] == "pptx"
    assert pptx_done["result"]["route_badge"] == "PPTX · LOCAL"
    assert pptx_done["result"]["qa"]["status"] == "skipped"
    assert pptx_done["artifacts"][0]["name"].endswith(".pptx")
    assert 'skill name="powerpoint-designer"' in local_calls[1]["system"]

    direct = client.post("/api/pptx", json={"topic": "Rocks", "slide_count": 4}, headers=DESKTOP)
    assert direct.status_code == 200, direct.text
    assert direct.headers["x-proxima-provider"] == "pptx"
    assert direct.headers["x-proxima-badge"] == "PPTX - LOCAL"
    deck = Presentation(io.BytesIO(direct.content))
    assert len(deck.slides) == 4
    assert len(local_calls) == 3

    # /api/orchestrate also dispatches local categories to the real builders.
    study_orch = client.post(
        "/api/orchestrate",
        json={"message": "Make 5 flashcards and a quiz on photosynthesis."},
        headers=DESKTOP,
    )
    assert study_orch.status_code == 200, study_orch.text
    study_data = study_orch.json()
    assert study_data["category"] == "study"
    assert study_data["task_type"] == "study"
    assert study_data["provider"] == "study"
    assert study_data["target"] == "study"
    assert study_data["badge"] == "STUDY · LOCAL"
    assert study_data["route_badge"] == "STUDY · LOCAL"
    assert study_data["qa"]["status"] == "skipped"
    assert len(study_data["flashcards"]) == 5
    assert study_data["filename"].endswith("-study.md")
    assert study_data["artifacts"][0]["name"] == study_data["filename"]
    assert study_data["final"].startswith("# Photosynthesis - Study Guide")

    pptx_orch = client.post(
        "/api/orchestrate",
        json={"message": "Make a 6-slide deck on the water cycle for grade 7."},
        headers=DESKTOP,
    )
    assert pptx_orch.status_code == 200, pptx_orch.text
    pptx_data = pptx_orch.json()
    assert pptx_data["category"] == "pptx"
    assert pptx_data["task_type"] == "pptx"
    assert pptx_data["provider"] == "pptx"
    assert pptx_data["target"] == "pptx"
    assert pptx_data["badge"] == "PPTX · LOCAL"
    assert pptx_data["route_badge"] == "PPTX · LOCAL"
    assert pptx_data["qa"]["status"] == "skipped"
    assert pptx_data["slides"] == 6
    assert pptx_data["filename"].endswith(".pptx")
    assert pptx_data["artifacts"][0]["name"] == pptx_data["filename"]
    assert pptx_data["final"].startswith("Built a 6-slide deck")

    assert cloud_calls == []
    assert len(local_calls) == 5
    assert all(call["expect_json"] is True for call in local_calls)
    assert 'skill name="school-study-prep"' in local_calls[3]["system"]
    assert 'skill name="powerpoint-designer"' in local_calls[4]["system"]


def test_code_routing_chain_and_settings_swap(client, monkeypatch):
    _enable(client, "copilot", key="github_pat_test_token_1234567890")
    _enable(client, "claude", key="sk-ant-test-secret-1234567890")
    _enable(client, "openai", key="sk-test-secret-1234567890")

    complete_calls = _mock_complete(monkeypatch, lambda pid, user, ej: providers.ProviderError("down"))
    local_calls = []

    async def fake_local(prompt, skill=None, *, expect_json=False, system=None):
        local_calls.append({"prompt": prompt, "system": system or "", "expect_json": expect_json})
        return local_ai.AIResult(text="Local code fallback.", provider="ollama", model="llama3.2:3b")

    monkeypatch.setattr(local_ai, "ask_detailed", fake_local)
    data = client.post(
        "/api/orchestrate",
        json={"message": "Refactor this Python function."},
        headers=DESKTOP,
    ).json()
    assert data["category"] == "code"
    assert data["provider"] == "ollama"
    assert data["route_badge"] == "CODE · OLLAMA"
    assert data["badge"] == "OLLAMA FALLBACK"
    assert data["fallback"] is True
    assert [call["provider"] for call in complete_calls] == ["copilot", "claude"]
    assert [item["provider"] for item in data["attempted"]] == ["copilot", "claude"]
    assert all(item["ok"] is False for item in data["attempted"])
    assert data["final"] == "Local code fallback."
    assert data["qa"]["status"] == "skipped"
    assert len(local_calls) == 1

    # Swapping the code route in Settings changes the next request immediately.
    calls = []

    async def fake_complete(provider_id, *, system="", user, expect_json=False):
        calls.append(provider_id)
        return providers.ProviderResult(text=f"{provider_id} draft", provider=provider_id, model="test-model")

    monkeypatch.setattr(providers, "complete", fake_complete)
    qa_calls = _mock_qa(monkeypatch, "Polished code.")
    swapped = client.put(
        "/api/routing/code",
        json={"primary": "claude", "fallbacks": ["ollama"]},
        headers=DESKTOP,
    )
    assert swapped.status_code == 200, swapped.text
    result = client.post(
        "/api/orchestrate",
        json={"message": "Debug this Python function with a stack trace."},
        headers=DESKTOP,
    ).json()
    assert result["provider"] == "claude"
    assert result["category"] == "code"
    assert result["route_badge"] == "CODE · CLAUDE"
    assert result["badge"] == "CLAUDE + OLLAMA QA"
    assert calls == ["claude"]
    assert len(qa_calls) == 1


def test_research_fallback_order_to_chatgpt_and_gemini(client, monkeypatch):
    _enable(client, "perplexity", key="pplx-test-secret-1234567890")
    _enable(client, "openai", key="sk-test-secret-1234567890")
    _enable(client, "gemini", key="AIza-test-secret-1234567890")

    calls = []

    def handler(pid, user, ej):
        if pid in ("perplexity", "openai"):
            return providers.ProviderError(f"{pid} down")
        return "Gemini research draft"

    async def fake_complete(provider_id, *, system="", user, expect_json=False):
        calls.append(provider_id)
        value = handler(provider_id, user, expect_json)
        if isinstance(value, Exception):
            raise value
        return providers.ProviderResult(text=value, provider=provider_id, model="test-model")

    monkeypatch.setattr(providers, "complete", fake_complete)
    qa_calls = _mock_qa(monkeypatch, "Polished research.")
    data = client.post(
        "/api/orchestrate",
        json={"message": "Look up the latest news on heat pumps."},
        headers=DESKTOP,
    ).json()
    assert data["category"] == "research"
    assert data["provider"] == "gemini"
    assert data["route_badge"] == "RESEARCH · GEMINI"
    assert data["badge"] == "GEMINI + OLLAMA QA"
    assert data["final"] == "Polished research."
    assert calls == ["perplexity", "openai", "gemini"]
    assert [item["provider"] for item in data["attempted"]] == ["perplexity", "openai", "gemini"]
    assert [item["ok"] for item in data["attempted"]] == [False, False, True]
    assert len(qa_calls) == 1
    assert qa_calls[0]["expect_json"] is True

    # Perplexity fails, ChatGPT (OpenAI target) answers next.
    calls.clear()

    async def fake_complete_openai(provider_id, *, system="", user, expect_json=False):
        calls.append(provider_id)
        if provider_id == "perplexity":
            raise providers.ProviderError("Perplexity down")
        return providers.ProviderResult(text="ChatGPT draft", provider=provider_id, model="test-model")

    monkeypatch.setattr(providers, "complete", fake_complete_openai)
    data2 = client.post(
        "/api/orchestrate",
        json={"message": "Compare sodium-ion and LFP batteries for home storage."},
        headers=DESKTOP,
    ).json()
    assert data2["provider"] == "openai"
    assert data2["route_badge"] == "RESEARCH · CHATGPT"
    assert data2["badge"] == "OPENAI + OLLAMA QA"
    assert calls == ["perplexity", "openai"]


def test_general_category_balances_claude_gemini_chatgpt(client, monkeypatch):
    _enable(client, "claude", key="sk-ant-test-secret-1234567890")
    _enable(client, "gemini", key="AIza-test-secret-1234567890")
    _enable(client, "openai", key="sk-test-secret-1234567890")
    calls = []

    async def fake_complete(provider_id, *, system="", user, expect_json=False):
        calls.append(provider_id)
        return providers.ProviderResult(text=f"{provider_id} draft", provider=provider_id, model="test-model")

    monkeypatch.setattr(providers, "complete", fake_complete)
    qa_calls = _mock_qa(monkeypatch, "Polished general answer.")
    badges = []
    for _ in range(3):
        data = client.post(
            "/api/orchestrate",
            json={"message": "Write a short note about tea."},
            headers=DESKTOP,
        ).json()
        assert data["category"] == "general"
        badges.append(data["route_badge"])
    assert calls == ["claude", "gemini", "openai"]
    assert badges == ["GENERAL · CLAUDE", "GENERAL · GEMINI", "GENERAL · CHATGPT"]
    assert len(qa_calls) == 3
    assert all(call["expect_json"] is True for call in qa_calls)

    # A Settings swap to ChatGPT wins over the balanced default.
    swapped = client.put("/api/routing/general", json={"primary": "openai", "fallbacks": ["ollama"]}, headers=DESKTOP)
    assert swapped.status_code == 200
    calls.clear()
    data = client.post(
        "/api/orchestrate",
        json={"message": "Write a short note about tea."},
        headers=DESKTOP,
    ).json()
    assert calls == ["openai"]
    assert data["route_badge"] == "GENERAL · CHATGPT"


def test_desktop_plan_uses_strict_classifier_precedence():
    code_compare = server._plan_chat("Write a Python script to compare two CSV files.", mode="desktop")
    assert code_compare["route"] == "chat"
    assert code_compare["category"] == "code"
    refactor_compare = server._plan_chat("Refactor this code and compare performance.", mode="desktop")
    assert refactor_compare["route"] == "chat"
    assert refactor_compare["category"] == "code"
    assert server._plan_chat("Design a 3D printable bracket and a study guide plan.", mode="desktop")["route"] == "model"
    assert server._plan_chat("Make a 6-slide deck comparing solar and wind.", mode="desktop")["route"] == "pptx"
    assert server._plan_chat("Make a study guide for Python functions.", mode="desktop")["route"] == "study"
    assert server._plan_chat("/chat Write a Python script.", mode="desktop")["category"] == "general"
    # Web mode keeps the legacy keyword order.
    assert server._plan_chat("Write a Python script to compare two CSV files.")["route"] == "research"


def test_desktop_chat_and_orchestrate_code_compare_stay_code(client, monkeypatch):
    _enable(client, "copilot", key="github_pat_test_token_1234567890")
    _enable(client, "perplexity", key="pplx-test-secret-1234567890")
    complete_calls = _mock_complete(monkeypatch, lambda pid, user, ej: f"{pid} draft")
    qa_calls = _mock_qa(monkeypatch, "Polished code answer.")

    for message in (
        "Write a Python script to compare two CSV files.",
        "Refactor this code and compare performance.",
    ):
        response = client.post("/api/chat", json={"message": message}, headers=DESKTOP)
        assert response.status_code == 202
        job = response.json()
        assert job["route"] == "chat"
        done = wait_for_job(client, job["job_id"])
        assert done["status"] == "done", done
        assert done["provider"] == "copilot"
        assert done["route_badge"] == "CODE · COPILOT"
        assert done["result"]["category"] == "code"
        assert done["result"]["route_badge"] == "CODE · COPILOT"
    assert [call["provider"] for call in complete_calls] == ["copilot", "copilot"]
    assert len(qa_calls) == 2

    data = client.post(
        "/api/orchestrate",
        json={"message": "Write a Python script to compare two CSV files."},
        headers=DESKTOP,
    ).json()
    assert data["category"] == "code"
    assert data["provider"] == "copilot"
    assert data["route_badge"] == "CODE · COPILOT"
    assert data["final"] == "Polished code answer."
    assert [call["provider"] for call in complete_calls] == ["copilot", "copilot", "copilot"]


def test_ambiguous_chat_uses_local_classifier_and_category_override(client, monkeypatch):
    _enable(client, "copilot", key="github_pat_test_token_1234567890")
    _enable(client, "perplexity", key="pplx-test-secret-1234567890")
    complete_calls = _mock_complete(monkeypatch, lambda pid, user, ej: f"{pid} draft")
    _mock_qa(monkeypatch, "Polished ambiguous answer.")
    classifier_calls = []

    async def fake_classifier(text):
        classifier_calls.append(text)
        return "code"

    monkeypatch.setattr(local_ai, "classify_category", fake_classifier)
    response = client.post(
        "/api/chat",
        json={"message": "Moonlit tides and currents"},
        headers=DESKTOP,
    )
    assert response.status_code == 202
    job = response.json()
    assert job["route"] == "chat"
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done", done
    assert classifier_calls == ["Moonlit tides and currents"]
    assert done["provider"] == "copilot"
    assert done["route_badge"] == "CODE · COPILOT"
    assert done["result"]["category"] == "code"
    assert done["result"]["route_badge"] == "CODE · COPILOT"
    assert [call["provider"] for call in complete_calls] == ["copilot"]

    # Explicit category overrides skip the classifier.
    classifier_calls.clear()
    complete_calls.clear()
    data = client.post(
        "/api/orchestrate",
        json={"message": "Moonlit tides and currents", "category": "research"},
        headers=DESKTOP,
    ).json()
    assert classifier_calls == []
    assert data["category"] == "research"
    assert data["provider"] == "perplexity"
    assert data["route_badge"] == "RESEARCH · PERPLEXITY"
    assert [call["provider"] for call in complete_calls] == ["perplexity"]


def test_ambiguous_chat_classified_as_cad_dispatches_to_openscad_worker(client, monkeypatch):
    _enable(client, "gemini", key="AIza-test-secret-1234567890")
    cloud_calls = []

    async def forbidden_complete(*args, **kwargs):
        cloud_calls.append((args, kwargs))
        raise AssertionError("CAD must never call a cloud provider")

    monkeypatch.setattr(providers, "complete", forbidden_complete)
    scad = "// stand\n$fn = 32;\nwidth = 40;\ncube([width, 20, 10]);\n"
    local_calls = []

    async def fake_local(prompt, skill=None, *, expect_json=False, system=None):
        local_calls.append({"prompt": prompt, "system": system or "", "expect_json": expect_json})
        return local_ai.AIResult(text=json.dumps({"scad": scad}), provider="ollama", model="llama3.2:3b")

    monkeypatch.setattr(local_ai, "ask_detailed", fake_local)
    monkeypatch.setattr(server, "_compile_scad", _fake_compile(None))
    classifier_calls = []

    async def fake_classifier(text):
        classifier_calls.append(text)
        return "cad"

    monkeypatch.setattr(local_ai, "classify_category", fake_classifier)
    response = client.post(
        "/api/chat",
        json={"message": "Something that holds my phone on a desk"},
        headers=DESKTOP,
    )
    assert response.status_code == 202
    job = response.json()
    assert job["route"] == "chat"
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done", done
    assert classifier_calls == ["Something that holds my phone on a desk"]
    assert done["provider"] == "open"
    assert done["badge"] == "CAD · OPENSCAD"
    assert done["route_badge"] == "CAD · OPENSCAD"
    assert done["result"]["category"] == "cad"
    assert done["result"]["route_badge"] == "CAD · OPENSCAD"
    assert done["result"]["qa"]["status"] == "skipped"
    assert [item["name"].rsplit(".", 1)[-1] for item in done["artifacts"]] == ["stl", "scad"]
    assert cloud_calls == []
    assert len(local_calls) == 1
    assert local_calls[0]["expect_json"] is True
    assert 'skill name="openscad-cad"' in local_calls[0]["system"]


def test_desktop_has_routing_settings_and_monospace_route_badge():
    root = Path(__file__).resolve().parents[2]
    html = (root / "desktop" / "index.html").read_text(encoding="utf-8")
    js = (root / "desktop" / "src" / "main.js").read_text(encoding="utf-8")
    css = (root / "desktop" / "src" / "styles.css").read_text(encoding="utf-8")
    for marker in (
        'id="settings-tab-routing"',
        'data-settings-tab="routing"',
        'id="settings-pane-routing"',
        'id="routing-table"',
        'id="routing-status"',
        'id="routing-reset"',
        "Settings → Smart Routing",
        'id="intent-rules"',
        'id="routing-stats"',
    ):
        assert marker in html, marker
    for marker in (
        "/api/routing",
        "loadRouting",
        "renderRoutingTable",
        "buildRoutingRow",
        "routePreviewBadge",
        "persistRoute",
        "resetAllRoutes",
        "done.route_badge",
        "route-badge",
        "chat-badge",
        "keepStatus",
    ):
        assert marker in js, marker
    assert "route_badge" in js
    assert "·" in js
    assert ".route-badge" in css and ".route-row-card" in css and ".chat-badge" in css and ".route-chip" in css
    chat_badge_block = css.split(".chat-badge", 1)[1].split("}", 1)[0]
    assert "font-family: var(--mono)" in chat_badge_block
