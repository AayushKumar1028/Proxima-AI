"""Desktop strict category routing, fallback, and mandatory Ollama QA pass."""
from __future__ import annotations

import json

import local_ai
import orchestrator
import providers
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


def _mock_qa(monkeypatch, handler):
    calls = []

    async def fake_ask_ollama(
        prompt, config, *, expect_json=False, system=None, model=None, temperature=0.3, timeout=None
    ):
        calls.append({"prompt": prompt, "system": system or "", "expect_json": expect_json, "timeout": timeout})
        value = handler(prompt, system or "")
        if isinstance(value, Exception):
            raise value
        return value if isinstance(value, str) else json.dumps(value)

    monkeypatch.setattr(local_ai, "_ask_ollama", fake_ask_ollama)
    return calls


def test_classify_task_and_routing_pools():
    assert orchestrator.classify_task("Compare solar and wind for home use.") == "research"
    assert orchestrator.classify_task("Debug this Python function with a stack trace.") == "code"
    assert orchestrator.classify_task("Write a short note about tea.") == "general"
    assert orchestrator.classify_task("anything", route="research") == "research"
    assert orchestrator.classify_task("anything", route="model") == "code"
    assert orchestrator.classify_task("anything", explicit="code") == "code"
    # Research intent outranks incidental code topic words.
    assert orchestrator.classify_task("Compare OpenAI API pricing vs Anthropic API pricing.") == "research"
    assert orchestrator.classify_task("Research the latest trade-offs of React vs Vue.") == "research"
    assert orchestrator.classify_task("What is the latest React version?") == "research"
    # Real coding intent still routes to the strict code category.
    assert orchestrator.classify_task("Write a Python script to compare two CSV files.") == "code"
    assert orchestrator.classify_task("Refactor this React component to use hooks.") == "code"
    assert orchestrator.classify_task("Fix this bug in my API handler.") == "code"
    pools = providers.ROUTING_POOLS
    assert pools["cad"]["preferred"] == ["open"]
    assert pools["cad"]["secondary"] == ["ollama"]
    assert not any(pid == "gemini" for pid in pools["cad"]["preferred"] + pools["cad"]["secondary"])
    assert pools["code"]["preferred"] == ["copilot"]
    assert pools["code"]["secondary"] == ["claude", "ollama"]
    assert pools["research"]["preferred"] == ["perplexity"]
    assert pools["research"]["secondary"] == ["openai", "gemini", "ollama"]
    assert pools["study"]["preferred"] == ["study"]
    assert pools["pptx"]["preferred"] == ["pptx"]
    assert pools["general"]["preferred"] == ["claude", "gemini", "openai"]


def test_pick_provider_routes_by_task_and_balances(monkeypatch, tmp_path):
    monkeypatch.setenv("PROXIMA_SETTINGS_FILE", str(tmp_path / "settings.json"))
    orchestrator.reset_usage()
    all_enabled = ["gemini", "openai", "claude", "perplexity", "grok", "copilot"]
    monkeypatch.setattr(providers, "enabled_provider_ids", lambda: list(all_enabled))
    assert orchestrator.pick_provider("research") == "perplexity"
    assert orchestrator.pick_provider("code") == "copilot"
    assert orchestrator.pick_provider("general") == "claude"

    picks = []
    for _ in range(4):
        choice = orchestrator.pick_provider("general")
        picks.append(choice)
        orchestrator._bump_usage(choice)
    assert picks == ["claude", "gemini", "openai", "claude"]

    orchestrator.reset_usage()
    orchestrator._bump_usage("claude")
    assert orchestrator.pick_provider("code") == "copilot"

    monkeypatch.setattr(providers, "enabled_provider_ids", lambda: ["openai", "grok"])
    assert orchestrator.pick_provider("research") == "openai"
    monkeypatch.setattr(providers, "enabled_provider_ids", lambda: [])
    assert orchestrator.pick_provider("general") is None
    orchestrator.reset_usage()


def test_orchestrate_routes_research_to_perplexity_with_ollama_qa(client, monkeypatch):
    _enable(client, "perplexity", key="pplx-test-secret-1234567890")
    _enable(client, "gemini", key="AIza-test-secret-1234567890")
    complete_calls = _mock_complete(monkeypatch, lambda pid, user, ej: f"CLOUD DRAFT from {pid}")
    qa_calls = _mock_qa(
        monkeypatch,
        lambda prompt, system: {
            "final": "Polished answer with fixes.",
            "qa_notes": "Fixed wording and weak claims.",
            "changed": True,
        },
    )
    response = client.post(
        "/api/orchestrate",
        json={"message": "Compare sodium-ion and LFP batteries for home storage.", "task_type": "research"},
        headers=DESKTOP,
    )
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["mode"] == "desktop"
    assert data["task_type"] == "research"
    assert data["category"] == "research"
    assert data["target"] == "perplexity"
    assert data["route_badge"] == "RESEARCH · PERPLEXITY"
    assert data["provider"] == "perplexity"
    assert data["badge"] == "PERPLEXITY + OLLAMA QA"
    assert data["draft"] == "CLOUD DRAFT from perplexity"
    assert data["final"] == "Polished answer with fixes."
    assert data["fallback"] is False
    assert data["attempted"] == [{"provider": "perplexity", "ok": True, "error": None}]
    assert data["qa"]["status"] == "ok"
    assert data["qa"]["changed"] is True
    assert data["qa"]["notes"] == "Fixed wording and weak claims."
    assert data["qa"]["provider"] == "ollama"
    assert "final" not in data["qa"]

    assert [call["provider"] for call in complete_calls] == ["perplexity"]
    cloud_system = complete_calls[0]["system"]
    assert "Project rules from AGENTS.md" in cloud_system
    assert 'skill name="research"' in cloud_system
    assert "<mcp>" in cloud_system and "playwright" in cloud_system

    assert len(qa_calls) == 1
    assert qa_calls[0]["expect_json"] is True
    assert qa_calls[0]["timeout"] is None
    assert "You are Ollama QA" in qa_calls[0]["system"]
    assert 'skill name="research"' in qa_calls[0]["system"]
    assert "<mcp>" in qa_calls[0]["system"]
    assert "<original_request>" in qa_calls[0]["prompt"]
    assert "<draft>\nCLOUD DRAFT from perplexity\n</draft>" in qa_calls[0]["prompt"]


def test_orchestrate_research_prompt_with_code_words_routes_to_perplexity(client, monkeypatch):
    _enable(client, "perplexity", key="pplx-test-secret-1234567890")
    _enable(client, "claude", key="sk-ant-test-secret-1234567890")
    complete_calls = _mock_complete(monkeypatch, lambda pid, user, ej: "draft")
    _mock_qa(
        monkeypatch,
        lambda prompt, system: {"final": "Polished comparison.", "qa_notes": "Checked claims.", "changed": True},
    )
    data = client.post(
        "/api/orchestrate",
        json={"message": "Compare OpenAI API pricing vs Anthropic API pricing."},
        headers=DESKTOP,
    ).json()
    assert data["task_type"] == "research"
    assert data["category"] == "research"
    assert data["provider"] == "perplexity"
    assert data["badge"] == "PERPLEXITY + OLLAMA QA"
    assert data["route_badge"] == "RESEARCH · PERPLEXITY"
    assert data["final"] == "Polished comparison."
    assert [call["provider"] for call in complete_calls] == ["perplexity"]


def test_orchestrate_code_uses_copilot_and_qa_can_report_no_change(client, monkeypatch):
    _enable(client, "claude", key="sk-ant-test-secret-1234567890")
    _enable(client, "copilot", key="github_pat_test_token_1234567890")
    complete_calls = _mock_complete(monkeypatch, lambda pid, user, ej: "draft code")
    _mock_qa(
        monkeypatch,
        lambda prompt, system: {"final": "draft code", "qa_notes": "No changes needed.", "changed": False},
    )
    data = client.post(
        "/api/orchestrate",
        json={"message": "Write a Python function to reverse a list."},
        headers=DESKTOP,
    ).json()
    assert data["provider"] == "copilot"
    assert data["target"] == "copilot"
    assert data["category"] == "code"
    assert data["task_type"] == "code"
    assert data["route_badge"] == "CODE · COPILOT"
    assert data["badge"] == "COPILOT + OLLAMA QA"
    assert data["final"] == "draft code"
    assert data["qa"]["status"] == "ok"
    assert data["qa"]["changed"] is False
    assert [call["provider"] for call in complete_calls] == ["copilot"]


def test_qa_unavailable_returns_draft_with_warning_badge(client, monkeypatch):
    _enable(client, "openai", key="sk-test-secret-1234567890")
    _mock_complete(monkeypatch, lambda pid, user, ej: "OpenAI draft")
    _mock_qa(monkeypatch, lambda prompt, system: local_ai.OllamaUnavailable("Ollama is not reachable"))
    data = client.post("/api/orchestrate", json={"message": "Write a short poem about rain."}, headers=DESKTOP).json()
    assert data["provider"] == "openai"
    assert data["category"] == "general"
    assert data["route_badge"] == "GENERAL · CHATGPT"
    assert data["badge"] == "OPENAI + OLLAMA QA UNAVAILABLE"
    assert data["final"] == "OpenAI draft"
    assert data["draft"] == "OpenAI draft"
    assert data["qa"]["status"] == "unavailable"
    assert "not reachable" in data["qa"]["error"]


def test_provider_failure_falls_back_to_next_provider(client, monkeypatch):
    _enable(client, "copilot", key="github_pat_test_token_1234567890")
    _enable(client, "claude", key="sk-ant-test-secret-1234567890")

    def handler(pid, user, ej):
        if pid == "copilot":
            return providers.ProviderError("Copilot answered HTTP 401. Check the API key and its permissions.")
        return "Claude draft"

    _mock_complete(monkeypatch, handler)
    _mock_qa(
        monkeypatch,
        lambda prompt, system: {"final": "Polished fallback", "qa_notes": "Tightened text.", "changed": True},
    )
    data = client.post(
        "/api/orchestrate",
        json={"message": "Refactor this Python function.", "task_type": "code"},
        headers=DESKTOP,
    ).json()
    assert data["provider"] == "claude"
    assert data["route_badge"] == "CODE · CLAUDE"
    assert data["badge"] == "CLAUDE + OLLAMA QA"
    assert data["final"] == "Polished fallback"
    attempted = data["attempted"]
    assert [item["provider"] for item in attempted] == ["copilot", "claude"]
    assert attempted[0]["ok"] is False and "401" in attempted[0]["error"]
    assert attempted[1]["ok"] is True


def test_all_providers_fail_falls_back_to_local_ollama(client, monkeypatch):
    _enable(client, "gemini", key="AIza-test-secret-1234567890")
    _mock_complete(monkeypatch, lambda pid, user, ej: providers.ProviderError("Gemini answered HTTP 500."))

    async def fake_ask_detailed(prompt, skill=None, *, expect_json=False, system=None):
        return local_ai.AIResult(text="Local fallback answer.", provider="ollama", model="llama3.2:3b")

    monkeypatch.setattr(local_ai, "ask_detailed", fake_ask_detailed)
    data = client.post("/api/orchestrate", json={"message": "Summarize the plot of a book."}, headers=DESKTOP).json()
    assert data["provider"] == "ollama"
    assert data["category"] == "general"
    assert data["route_badge"] == "GENERAL · OLLAMA"
    assert data["badge"] == "OLLAMA FALLBACK"
    assert data["fallback"] is True
    assert data["final"] == data["draft"] == "Local fallback answer."
    assert data["qa"]["status"] == "skipped"
    assert data["attempted"][0]["provider"] == "gemini" and data["attempted"][0]["ok"] is False


def test_no_enabled_providers_uses_local_ollama_only(client, monkeypatch):
    async def fake_ask_detailed(prompt, skill=None, *, expect_json=False, system=None):
        return local_ai.AIResult(text="Local only.", provider="ollama", model="llama3.2:3b")

    monkeypatch.setattr(local_ai, "ask_detailed", fake_ask_detailed)
    data = client.post("/api/orchestrate", json={"message": "Explain gravity simply."}, headers=DESKTOP).json()
    assert data["provider"] == "ollama"
    assert data["category"] == "general"
    assert data["route_badge"] == "GENERAL · OLLAMA"
    assert data["badge"] == "OLLAMA"
    assert data["fallback"] is False
    assert data["qa"]["status"] == "skipped"
    assert data["final"] == "Local only."


def test_study_runs_on_local_builder_without_cloud(client, monkeypatch):
    _enable(client, "gemini", key="AIza-test-secret-1234567890")
    draft = {
        "topic": "Rocks",
        "mode": "framework",
        "summary": "Rocks are minerals.",
        "key_points": ["Igneous rocks cool from magma."],
        "flashcards": [{"front": "Q", "back": "A"}],
        "quiz": [{"question": "Q?", "choices": ["A", "B"], "answer_index": 0, "explanation": "Because."}],
    }
    cloud_calls = []

    async def forbidden_complete(*args, **kwargs):
        cloud_calls.append((args, kwargs))
        raise AssertionError("study must not call cloud providers")

    monkeypatch.setattr(providers, "complete", forbidden_complete)
    local_calls = []

    async def fake_local(prompt, skill=None, *, expect_json=False, system=None):
        local_calls.append({"prompt": prompt, "skill": skill, "expect_json": expect_json, "system": system or ""})
        return local_ai.AIResult(text=json.dumps(draft), provider="ollama", model="llama3.2:3b")

    monkeypatch.setattr(local_ai, "ask_detailed", fake_local)
    response = client.post("/api/study", json={"topic": "Rocks"}, headers=DESKTOP)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["mode"] == "framework"
    assert data["provider"] == "study"
    assert data["category"] == "study"
    assert data["route_badge"] == "STUDY · LOCAL"
    assert data["badge"] == "STUDY · LOCAL"
    assert data["qa"]["status"] == "skipped"
    assert "local study builder" in data["qa"]["notes"].lower()
    assert len(data["flashcards"]) == 1 and len(data["quiz"]) == 1
    assert isinstance(data["draft"], str) and "Rocks are minerals." in data["draft"]
    assert cloud_calls == []
    assert len(local_calls) == 1
    assert local_calls[0]["expect_json"] is True
    assert 'skill name="school-study-prep"' in local_calls[0]["system"]
    assert "Project rules from AGENTS.md" in local_calls[0]["system"]


def test_desktop_chat_job_returns_polished_final_with_draft_and_qa(client, monkeypatch):
    _enable(client, "grok", key="xai-test-secret-1234567890")
    _mock_complete(monkeypatch, lambda pid, user, ej: "Rough Grok draft.")
    _mock_qa(
        monkeypatch,
        lambda prompt, system: {"final": "Polished Grok answer.", "qa_notes": "Cleaned formatting.", "changed": True},
    )
    response = client.post("/api/chat", json={"message": "Explain how tides work."}, headers=DESKTOP)
    assert response.status_code == 202
    job = response.json()
    assert job["mode"] == "desktop"
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    assert done["provider"] == "grok"
    assert done["badge"] == "GROK + OLLAMA QA"
    assert done["route_badge"] == "GENERAL · GROK"
    result = done["result"]
    assert result["markdown"] == "Polished Grok answer."
    assert result["reply"] == "Polished Grok answer."
    assert result["draft"] == "Rough Grok draft."
    assert result["route_badge"] == "GENERAL · GROK"
    assert result["category"] == "general"
    assert result["qa"]["status"] == "ok"
    assert result["qa"]["notes"] == "Cleaned formatting."
    assert "final" not in result["qa"]


def test_orchestrate_rejects_unknown_skill_and_python_route(client):
    bad_skill = client.post("/api/orchestrate", json={"message": "hi", "skill": "does-not-exist"}, headers=DESKTOP)
    assert bad_skill.status_code == 422
    py = client.post("/api/orchestrate", json={"message": "/python print(1)"}, headers=DESKTOP)
    assert py.status_code == 422
