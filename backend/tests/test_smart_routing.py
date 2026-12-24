"""Smart Routing: intent classifier, editable rules, reply pill, retry, local stats."""
from __future__ import annotations

import json
import socket
from pathlib import Path

import local_ai
import orchestrator
import providers
import server  # noqa: F401 - imported so the FastAPI app and fixtures share modules
from conftest import DESKTOP, wait_for_job

ROOT = Path(__file__).resolve().parents[2]


def _enable(client, provider_id, key="test-key-1234567890", **extra):
    payload = {"enabled": True, "auth": "api_key", "api_key": key, **extra}
    response = client.put(f"/api/providers/{provider_id}", json=payload, headers=DESKTOP)
    assert response.status_code == 200, response.text
    return response.json()["provider"]


def _mock_complete(monkeypatch):
    calls = []

    async def fake(provider_id, *, system="", user, expect_json=False):
        calls.append(provider_id)
        return providers.ProviderResult(
            text=f"Answer from {provider_id}.",
            provider=provider_id,
            model="test-model",
        )

    monkeypatch.setattr(providers, "complete", fake)
    return calls


def _mock_qa(monkeypatch, final_text="Polished answer."):
    calls = []

    async def fake_ask_ollama(
        prompt, config, *, expect_json=False, system=None, model=None, temperature=0.3, timeout=None
    ):
        calls.append(prompt)
        return json.dumps({"final": final_text, "qa_notes": "Checked.", "changed": True})

    monkeypatch.setattr(local_ai, "_ask_ollama", fake_ask_ollama)
    return calls


def test_intent_classifier_labels_six_intents():
    cases = {
        "coding": [
            "Debug this Python function with a stack trace.",
            "Refactor this React component to use hooks.",
        ],
        "cad": [
            "Design an OpenSCAD phone stand.",
            "Make a 3D printable bracket.",
        ],
        "slides_docs": [
            "Make a 6-slide deck on the water cycle.",
            "Draft a project proposal for a new clinic.",
        ],
        "deep_research": [
            "Research the latest trade-offs of React vs Vue.",
            "Fact-check this claim about heat pumps.",
        ],
        "quick_qa": [
            "Explain how tides work.",
            "What is a watershed?",
        ],
        "creative_writing": [
            "Write a short poem about rain.",
            "Brainstorm names for a coffee shop.",
        ],
    }
    for expected_intent, prompts in cases.items():
        for prompt in prompts:
            category = orchestrator.classify_rules(prompt)
            info = orchestrator.classify_intent(prompt, category=category)
            assert info["intent"] == expected_intent, (prompt, category, info)
            assert info["label"] == orchestrator.INTENT_META[expected_intent]["label"]
            assert info["best_for"] == orchestrator.INTENT_META[expected_intent]["best_for"]
            assert info["best_for"].startswith("Best for ")

    # Labels and best-for strings match the brief.
    assert orchestrator.INTENT_META["coding"]["best_for"] == "Best for coding"
    assert [orchestrator.INTENT_META[item]["label"] for item in orchestrator.INTENTS] == [
        "Coding",
        "3D / CAD",
        "Slides / Docs",
        "Deep research",
        "Quick Q&A",
        "Creative writing",
    ]
    poem = orchestrator.classify_intent("Write a short poem about rain.", category="general")
    assert poem["matched"] == 'Keyword: "poem"'
    assert poem["source"] == "keyword"

    # Strict category prompts map to their intent, including study -> quick Q&A.
    study = orchestrator.classify_intent("Make 5 flashcards and a quiz.", category="study")
    assert study["intent"] == "quick_qa"
    assert study["category"] == "study"

    # Ambiguous general prompts default to Quick Q&A without any network call.
    fallback = orchestrator.classify_intent("Moonlit tides and currents", category="general")
    assert fallback["intent"] == "quick_qa"
    assert fallback["source"] == "default"
    assert fallback["matched"] == "Default quick answer"


def test_public_routing_exposes_intents_and_local_stats_contract(client):
    response = client.get("/api/routing", headers=DESKTOP)
    assert response.status_code == 200, response.text
    data = response.json()
    intents = data["intents"]
    assert [item["id"] for item in intents] == list(orchestrator.INTENTS)
    by_id = {item["id"]: item for item in intents}
    for intent_id, item in by_id.items():
        meta = orchestrator.INTENT_META[intent_id]
        assert item["label"] == meta["label"]
        assert item["best_for"] == meta["best_for"]
        assert item["description"] == meta["description"]
        assert item["keywords"] == list(orchestrator.INTENT_DEFAULT_KEYWORDS[intent_id])
        assert item["default_keywords"] == item["keywords"]
        assert item["keywords_customized"] is False
        assert item["target"] == "auto"
        assert item["default_target"] == "auto"
        assert item["target_customized"] is False
        assert item["target_options"][0]["id"] == "auto"
        assert item["route_note"]

    cad = by_id["cad"]
    assert cad["local"] is True and cad["local_only"] is True
    assert [option["id"] for option in cad["target_options"]] == ["auto"]
    coding = by_id["coding"]
    coding_targets = [option["id"] for option in coding["target_options"]]
    assert coding_targets[0] == "auto"
    assert {"copilot", "claude", "openai", "ollama"} <= set(coding_targets)
    assert "gemini" not in by_id["cad"]["target_options"]
    slides = by_id["slides_docs"]
    assert "Claude" in slides["route_note"] or "local deck builder" in slides["route_note"]
    assert slides["best_for"] == "Best for slides & docs"

    # Existing category routing table remains intact.
    assert list(by_id) == list(orchestrator.INTENTS)
    assert [item["id"] for item in data["categories"]] == list(orchestrator.CATEGORIES)

    smart = data["smart_routing"]
    assert smart["telemetry"] is False
    assert "local" in smart["privacy"].lower()
    assert smart["rules"] == orchestrator.default_intent_rules()
    stats = data["stats"]
    assert stats["total_requests"] == 0
    assert stats["models"] == []
    assert stats["average_ms"] == 0
    assert stats["telemetry"] is False
    assert stats["storage"] == "local_settings"

    # Desktop-only auth on all Smart Routing endpoints.
    assert client.put("/api/routing/intents/coding", json={"target": "claude"}).status_code == 403
    assert client.post("/api/routing/intents/reset").status_code == 403
    assert client.post("/api/routing/stats/reset").status_code == 403


def test_editable_intent_rules_persist_validate_and_reset(client):
    # Edit cue words and preferred provider; duplicate and blank words are cleaned.
    response = client.put(
        "/api/routing/intents/creative_writing",
        json={"keywords": ["haiku", " Sonnet ", "haiku", "", "spoken-word"], "target": "openai"},
        headers=DESKTOP,
    )
    assert response.status_code == 200, response.text
    data = response.json()
    intent = next(item for item in data["intents"] if item["id"] == "creative_writing")
    assert intent["keywords"] == ["haiku", "Sonnet", "spoken-word"]
    assert intent["keywords_customized"] is True
    assert intent["target"] == "openai"
    assert intent["target_customized"] is True
    saved = local_ai.read_settings()["smart_routing_rules"]
    assert saved["creative_writing"] == {"keywords": ["haiku", "Sonnet", "spoken-word"], "target": "openai"}
    # Unrelated settings and the category routing table are untouched.
    assert "routing" not in local_ai.read_settings()
    assert (local_ai.settings_path().stat().st_mode & 0o777) == 0o600

    # New cue words immediately classify open-ended prompts and report a custom rule.
    rules = orchestrator.get_intent_rules()
    info = orchestrator.classify_intent("Compose a haiku about rain", category="general", rules=rules)
    assert info["intent"] == "creative_writing"
    assert info["source"] == "custom_rule"
    assert info["matched"] == 'Custom rule: "haiku"'

    # Removing default words makes "poem" fall through to Quick Q&A.
    response = client.put(
        "/api/routing/intents/creative_writing",
        json={"keywords": []},
        headers=DESKTOP,
    )
    assert response.status_code == 200
    updated = next(item for item in response.json()["intents"] if item["id"] == "creative_writing")
    assert updated["keywords"] == []
    fallback = orchestrator.classify_intent("Write a short poem about rain.", category="general")
    assert fallback["intent"] == "quick_qa"

    # Reset one intent.
    response = client.put("/api/routing/intents/creative_writing", json={"reset": True}, headers=DESKTOP)
    assert response.status_code == 200
    restored = next(item for item in response.json()["intents"] if item["id"] == "creative_writing")
    assert restored["keywords"] == list(orchestrator.INTENT_DEFAULT_KEYWORDS["creative_writing"])
    assert restored["target"] == "auto"
    assert restored["keywords_customized"] is False

    # Change two intents, then reset every intent rule.
    client.put("/api/routing/intents/coding", json={"target": "claude"}, headers=DESKTOP)
    client.put("/api/routing/intents/quick_qa", json={"keywords": ["what's up"], "target": "gemini"}, headers=DESKTOP)
    response = client.post("/api/routing/intents/reset", headers=DESKTOP)
    assert response.status_code == 200
    body = response.json()
    assert all(item["target"] == "auto" for item in body["intents"])
    assert body["intents"] == [
        orchestrator._public_intent(item_id, orchestrator.default_intent_rules(), set(providers.enabled_provider_ids()))
        for item_id in orchestrator.INTENTS
    ]

    # Validation errors are specific and do not touch saved rules.
    assert client.put("/api/routing/intents/unknown", json={"target": "auto"}, headers=DESKTOP).status_code == 404
    bad = [
        ({"target": "pptx"}, 422),  # not valid for Coding
        ({"keywords": "haiku"}, 422),
        ({"keywords": ["x" * 49]}, 422),
        ({"keywords": [f"word{i}" for i in range(41)]}, 422),
        ({"keywords": [123]}, 422),
        ({"keywords": ["ok"], "extra": True}, 422),
    ]
    for payload, status in bad:
        outcome = client.put("/api/routing/intents/coding", json=payload, headers=DESKTOP)
        assert outcome.status_code == status, (payload, outcome.text)
    cad_error = client.put("/api/routing/intents/cad", json={"target": "gemini"}, headers=DESKTOP)
    assert "local" in cad_error.json()["detail"].lower()
    assert local_ai.read_settings().get("smart_routing_rules") is None


def test_cue_word_rules_control_cloud_routes_and_fix_legacy_misfires(client):
    # Built-in cue words fix clear mixed prompts while keeping strong routes intact.
    assert orchestrator.classify_rules("Write a poem about Python") == "general"
    poem = orchestrator.classify_intent("Write a poem about Python", category="general")
    assert poem["intent"] == "creative_writing"
    assert poem["matched"] == 'Keyword: "poem"'

    assert orchestrator.classify_rules("Compare two poems about rain") == "general"
    compared = orchestrator.classify_intent("Compare two poems about rain", category="general")
    assert compared["intent"] == "creative_writing"
    assert compared["source"] == "keyword"

    assert orchestrator.classify_rules("Write a Python script to compare two CSV files.") == "code"
    assert orchestrator.classify_rules("Research the latest trade-offs of React vs Vue.") == "research"
    assert orchestrator.classify_rules("Explain how tides work.") == "general"
    assert orchestrator.classify_rules("Moonlit tides and currents") is None

    # Removing Creative writing cue words hands the mixed prompt back to Coding.
    response = client.put("/api/routing/intents/creative_writing", json={"keywords": []}, headers=DESKTOP)
    assert response.status_code == 200
    assert orchestrator.classify_rules("Write a poem about Python") == "code"
    assert orchestrator.classify_intent("Write a poem about Python", category="code")["intent"] == "coding"

    # Reset restores the refined general route.
    response = client.put("/api/routing/intents/creative_writing", json={"reset": True}, headers=DESKTOP)
    assert response.status_code == 200
    assert orchestrator.classify_rules("Write a poem about Python") == "general"

    # A custom cue word selects its intent and moves the prompt to that cloud category.
    response = client.put(
        "/api/routing/intents/deep_research",
        json={"keywords": ["boardgame", "board game"]},
        headers=DESKTOP,
    )
    assert response.status_code == 200
    prompt = "Explain my boardgame idea for a shop"
    assert orchestrator.classify_rules(prompt) == "research"
    custom = orchestrator.classify_intent(prompt)
    assert custom["intent"] == "deep_research"
    assert custom["source"] == "custom_rule"
    assert custom["matched"] == 'Custom rule: "boardgame"'

    # Local-only categories stay protected even when code or research words appear.
    assert orchestrator.classify_rules("Design a 3D printable bracket and a study guide plan.") == "cad"
    assert orchestrator.classify_rules("Make a study guide for Python functions.") == "study"
    assert orchestrator.classify_rules("Make a 6-slide deck comparing Python and Rust.") == "pptx"


def test_rule_target_overrides_route_and_reply_pill_explains_reason(client, monkeypatch):
    _enable(client, "copilot")
    _enable(client, "claude")
    _enable(client, "openai")
    calls = _mock_complete(monkeypatch)
    _mock_qa(monkeypatch, "Polished answer.")

    response = client.put("/api/routing/intents/coding", json={"target": "claude"}, headers=DESKTOP)
    assert response.status_code == 200
    prompt = "Debug this Python function with a stack trace."
    job = client.post("/api/chat", json={"message": prompt}, headers=DESKTOP)
    assert job.status_code == 202, job.text
    done = wait_for_job(client, job.json()["job_id"])
    assert done["status"] == "done", done
    # Code route table prefers Copilot, but the editable Coding rule picks Claude.
    assert done["provider"] == "claude"
    assert calls == ["claude"]
    routing = done["routing"]
    assert routing["pill"] == "Routed to Claude · Best for coding"
    assert routing["intent"] == "coding"
    assert routing["intent_label"] == "Coding"
    assert routing["best_for"] == "Best for coding"
    assert routing["matched"] == "Category rules: Code"
    assert routing["category"] == "code"
    assert routing["target"] == "claude"
    assert routing["target_label"] == "Claude"
    assert routing["model"] == "test-model"
    assert routing["local_only"] is False
    assert routing["retryable"] is True
    retry_by_id = {item["id"]: item for item in routing["retry_targets"]}
    assert retry_by_id["claude"]["current"] is True
    assert retry_by_id["copilot"]["available"] is True
    assert retry_by_id["openai"]["available"] is True
    assert retry_by_id["ollama"]["available"] is True
    assert "gemini" in retry_by_id and retry_by_id["gemini"]["available"] is False
    assert done["result"]["routing"] == routing

    # One-click retry with another provider re-runs the exact same prompt.
    retry_job = client.post(
        "/api/chat",
        json={"message": prompt, "preferred_target": "copilot"},
        headers=DESKTOP,
    )
    assert retry_job.status_code == 202
    retried = wait_for_job(client, retry_job.json()["job_id"])
    assert retried["status"] == "done", retried
    assert retried["message"] == prompt
    assert retried["provider"] == "copilot"
    assert calls == ["claude", "copilot"]
    assert retried["routing"]["pill"] == "Routed to GitHub Copilot · Best for coding"
    assert retried["routing"]["intent"] == "coding"
    assert retried["result"]["routing"]["pill"] == "Routed to GitHub Copilot · Best for coding"

    # Local routing stats count both replies without storing prompt text.
    data = client.get("/api/routing", headers=DESKTOP).json()
    stats = data["stats"]
    assert stats["total_requests"] == 2
    rows = {(row["provider"], row["model"]): row for row in stats["models"]}
    assert rows[("claude", "test-model")]["count"] == 1
    assert rows[("copilot", "test-model")]["count"] == 1
    assert rows[("claude", "test-model")]["provider_label"] == "Claude"
    assert rows[("copilot", "test-model")]["provider_label"] == "GitHub Copilot"
    assert rows[("claude", "test-model")]["label"] == "Claude · test-model"
    assert all(isinstance(row["average_ms"], int) and row["average_ms"] >= 0 for row in stats["models"])
    assert stats["telemetry"] is False
    settings_text = local_ai.settings_path().read_text(encoding="utf-8")
    assert "routing_stats" in settings_text
    assert "stack trace" not in settings_text.lower()


def test_custom_keyword_rule_changes_intent_and_preferred_provider(client, monkeypatch):
    _enable(client, "claude")
    _enable(client, "openai")
    calls = _mock_complete(monkeypatch)
    _mock_qa(monkeypatch, "Polished answer.")

    # Quick Q&A prefers ChatGPT; Creative writing prefers Claude and owns "haiku".
    assert client.put("/api/routing/intents/quick_qa", json={"target": "openai"}, headers=DESKTOP).status_code == 200
    response = client.put(
        "/api/routing/intents/creative_writing",
        json={"keywords": ["haiku", "poem"], "target": "claude"},
        headers=DESKTOP,
    )
    assert response.status_code == 200
    prompt = "Explain this haiku about rain"
    job = client.post("/api/chat", json={"message": prompt}, headers=DESKTOP)
    assert job.status_code == 202, job.text
    done = wait_for_job(client, job.json()["job_id"])
    assert done["status"] == "done", done
    assert done["provider"] == "claude"
    assert calls == ["claude"]
    assert done["routing"]["intent"] == "creative_writing"
    assert done["routing"]["source"] == "custom_rule"
    assert done["routing"]["matched"] == 'Custom rule: "haiku"'
    assert done["routing"]["pill"] == "Routed to Claude · Best for creative writing"
    # The General category bucket stays general; the intent rule picked the model.
    assert done["routing"]["category"] == "general"

    # Remove the custom keyword: the same prompt is Quick Q&A and goes to ChatGPT.
    assert (
        client.put(
            "/api/routing/intents/creative_writing",
            json={"keywords": [], "target": "auto"},
            headers=DESKTOP,
        ).status_code
        == 200
    )
    job2 = client.post("/api/chat", json={"message": prompt}, headers=DESKTOP)
    done2 = wait_for_job(client, job2.json()["job_id"])
    assert done2["status"] == "done", done2
    assert done2["provider"] == "openai"
    assert calls == ["claude", "openai"]
    assert done2["routing"]["intent"] == "quick_qa"
    assert done2["routing"]["source"] == "keyword"
    assert done2["routing"]["matched"] == 'Keyword: "explain"'
    assert done2["routing"]["pill"] == "Routed to ChatGPT · Best for quick Q&A"


def test_balanced_intent_target_rotates_enabled_cloud_providers():
    assert orchestrator.apply_intent_target(["openai", "ollama"], "balanced", "general", ["openai", "claude"]) == [
        "claude",
        "openai",
        "ollama",
    ]
    # Local categories ignore cloud overrides.
    assert orchestrator.apply_intent_target(["open", "ollama"], "claude", "cad", ["claude"]) == ["open", "ollama"]
    # Disabled cloud providers do not jump the chain.
    assert orchestrator.apply_intent_target(["copilot", "ollama"], "claude", "code", ["copilot"]) == [
        "copilot",
        "ollama",
    ]


def test_local_routes_show_local_pill_and_no_cloud_retry_targets():
    deck = orchestrator.build_routing_meta(
        "Make a 6-slide deck about rocks", category="pptx", provider="pptx", target="pptx", route="pptx"
    )
    assert deck["pill"] == "Routed to Local deck builder · Best for slides & docs"
    assert deck["intent"] == "slides_docs"
    assert deck["local_only"] is True
    assert deck["retryable"] is False
    assert deck["retry_targets"] == []

    cad = orchestrator.build_routing_meta(
        "Design a 3D printable bracket", category="cad", provider="open", target="open", route="model"
    )
    assert cad["pill"] == "Routed to Local OpenSCAD worker · Best for 3D / CAD"
    assert cad["intent"] == "cad"
    assert cad["local_only"] is True
    assert cad["retry_targets"] == []

    study = orchestrator.build_routing_meta(
        "Make 5 flashcards on rocks", category="study", provider="study", target="study", route="study"
    )
    assert study["pill"] == "Routed to Local study builder · Best for quick Q&A"
    assert study["local_only"] is True
    assert study["retry_targets"] == []

    # Docs share the Slides / Docs intent, but are cloud-retryable.
    docs = orchestrator.build_routing_meta(
        "Draft a project proposal for a clinic",
        category="general",
        provider="claude",
        target="claude",
        route="chat",
    )
    assert docs["pill"] == "Routed to Claude · Best for slides & docs"
    assert docs["intent"] == "slides_docs"
    assert docs["local_only"] is False
    assert [item["id"] for item in docs["retry_targets"]][:2] == ["claude", "gemini"]


def test_local_stats_count_average_persist_and_reset_without_network(client, monkeypatch):
    def no_network(*args, **kwargs):
        raise AssertionError("Local routing stats must never open a network socket.")

    monkeypatch.setattr(socket, "create_connection", no_network)
    monkeypatch.setattr(socket.socket, "connect", no_network)

    orchestrator.record_route_stat("claude", "claude-sonnet", 1200, category="code", target="claude", intent="coding")
    orchestrator.record_route_stat("claude", "claude-sonnet", 800, category="code", target="claude", intent="coding")
    orchestrator.record_route_stat("openai", "gpt-5-mini", 400, category="general", target="openai", intent="quick_qa")
    orchestrator.record_route_stat("claude", "claude-sonnet", 0, category="research", target="claude", intent="deep_research")

    stats = orchestrator.routing_stats()
    assert stats["total_requests"] == 4
    assert stats["total_ms"] == 2400
    assert stats["average_ms"] == 600
    rows = {(row["provider"], row["model"]): row for row in stats["models"]}
    claude = rows[("claude", "claude-sonnet")]
    assert claude["count"] == 3
    assert claude["total_ms"] == 2000
    assert claude["average_ms"] == 667
    assert claude["label"] == "Claude · claude-sonnet"
    assert claude["last_used"].endswith("Z")
    openai = rows[("openai", "gpt-5-mini")]
    assert openai["count"] == 1 and openai["average_ms"] == 400
    assert openai["label"] == "ChatGPT · gpt-5-mini"
    # Sorted by use count, then label.
    assert [row["provider"] for row in stats["models"]] == ["claude", "openai"]
    assert stats["telemetry"] is False

    # Stats are persisted in the local settings file only.
    persisted = json.loads(local_ai.settings_path().read_text(encoding="utf-8"))["routing_stats"]
    assert persisted["models"]["claude::claude-sonnet"]["count"] == 3

    api = client.get("/api/routing", headers=DESKTOP).json()
    assert api["stats"]["total_requests"] == 4
    assert api["stats"]["models"][0]["average_ms"] == 667

    # Reset through the desktop API clears counts and average time.
    reset = client.post("/api/routing/stats/reset", headers=DESKTOP)
    assert reset.status_code == 200, reset.text
    cleared = reset.json()["stats"]
    assert cleared["total_requests"] == 0
    assert cleared["total_ms"] == 0
    assert cleared["average_ms"] == 0
    assert cleared["models"] == []
    assert "routing_stats" not in local_ai.read_settings()

    # Model label fallback when a local worker reports only its provider id.
    orchestrator.record_route_stat("ollama", "", 250, category="general", target="ollama", intent="quick_qa")
    row = orchestrator.routing_stats()["models"][0]
    assert row["label"] == "Ollama"
    assert row["count"] == 1


def test_shared_projects_core_preserves_sanitized_routing_meta():
    script = r"""
const assert = require('assert');
const S = require(process.argv[1]);
const message = S.normalizeChatMessage({
  role: 'assistant',
  text: 'Routed reply.',
  badge: 'CODE · CLAUDE',
  provider: 'claude',
  routing: {
    pill: 'Routed to Claude · Best for coding',
    intent: 'coding',
    intent_label: 'Coding',
    best_for: 'Best for coding',
    matched: 'Custom rule: "flask"',
    category: 'code',
    provider: 'claude',
    target: 'claude',
    target_label: 'Claude',
    local_only: false,
    retryable: true,
    retry_targets: [
      { id: 'claude', label: 'Claude', kind: 'cloud', available: true, current: true },
      { id: 'openai', label: 'ChatGPT', kind: 'cloud', available: true, current: false, injected: 'drop' },
      { id: 4, label: 'bad' },
      { id: 'gemini', label: 'Gemini', available: false },
    ],
    ignored: 'drop',
  },
});
assert.strictEqual(message.routing.pill, 'Routed to Claude · Best for coding');
assert.strictEqual(message.routing.intent, 'coding');
assert.strictEqual(message.routing.best_for, 'Best for coding');
assert.strictEqual(message.routing.local_only, false);
assert.strictEqual(message.routing.retryable, true);
assert.strictEqual(message.routing.retry_targets.length, 3);
assert.deepStrictEqual(message.routing.retry_targets[1], {
  id: 'openai', label: 'ChatGPT', kind: 'cloud', available: true, current: false,
});
assert.strictEqual(message.routing.retry_targets[2].available, false);
assert.ok(!('ignored' in message.routing));
const plain = S.normalizeChatMessage({ role: 'assistant', text: 'Old reply.' });
assert.ok(!('routing' in plain));
assert.strictEqual(S.normalizeRoutingMeta({ pill: '   ' }), null);
assert.strictEqual(S.normalizeRoutingMeta({ pill: 'Routed to Claude · Best for coding', local_only: 'yes', retryable: 1 }).local_only, false);
console.log('routing normalization ok');
"""
    import subprocess

    result = subprocess.run(
        ["node", "-e", script, str(ROOT / "web" / "js" / "project-spaces.js")],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr or result.stdout
    assert "routing normalization ok" in result.stdout


def test_desktop_has_smart_routing_ui_pill_and_retry_contract():
    html = (ROOT / "desktop" / "index.html").read_text(encoding="utf-8")
    js = (ROOT / "desktop" / "src" / "main.js").read_text(encoding="utf-8")
    css = (ROOT / "desktop" / "src" / "styles.css").read_text(encoding="utf-8")
    for marker in (
        "Settings → Smart Routing",
        ">Smart Routing</button>",
        'id="settings-tab-routing"',
        'id="settings-pane-routing"',
        'id="intent-rules"',
        'id="intent-status"',
        'id="intent-reset"',
        'id="routing-stats"',
        'id="stats-status"',
        'id="stats-reset"',
        'id="routing-table"',
        "no telemetry",
    ):
        assert marker in html, marker
    for marker in (
        '"/api/routing/intents/',
        '"/api/routing/intents/reset"',
        '"/api/routing/stats/reset"',
        "renderIntentRules",
        "renderRoutingStats",
        "buildIntentCard",
        "persistIntentRule",
        "resetAllIntentRules",
        "resetRoutingStats",
        "savePendingKeywords",
        "openFloatingRetryMenu",
        "extractAssistantRouting",
        "assistantMessageFromDone",
        "buildRoutingBar",
        "retryAssistantMessage",
        "Retry with…",
        "chat-route-pill",
        "chat-retry-item",
        "preferred_target: providerId",
        "Local-only route",
        "Open Smart Routing",
        "done.route_badge",
        "chat-badge",
    ):
        assert marker in js, marker
    for marker in (
        ".chat-route-pill",
        ".chat-retry-menu",
        ".chat-retry-item",
        ".intent-card",
        ".intent-keywords",
        ".routing-stats-table",
        ".routing-stat-row",
    ):
        assert marker in css, marker
    pill_block = css.split(".chat-route-pill {", 1)[1].split("}", 1)[0]
    assert "border-radius: 999px" in pill_block
    assert "font-family: var(--mono)" in pill_block
    assert ".chat-badge" in css and "font-family: var(--mono)" in css.split(".chat-badge", 1)[1].split("}", 1)[0]
