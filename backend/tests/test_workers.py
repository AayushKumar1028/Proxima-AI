"""Playwright worker pool: free-tier order, context injection, and graceful failover."""
from __future__ import annotations

import asyncio
import json

import pytest

import local_ai
import orchestrator
import playwright_pool
import server
from conftest import DESKTOP, install_ai, wait_for_job
from playwright_pool import AIResult, ProviderBlocked, WorkerUnavailable


def _no_ollama(monkeypatch):
    async def forbidden(*args, **kwargs):
        raise AssertionError("local Ollama must not be called when a browser worker answers")

    monkeypatch.setattr(local_ai, "ask_detailed", forbidden)


def test_worker_targets_cover_all_six_with_guests_first():
    ids = [target.id for target in playwright_pool.TARGETS]
    assert ids == ["chatgpt", "ms_copilot", "perplexity", "gemini", "claude", "github_copilot"]
    labels = {target.id: target.label for target in playwright_pool.TARGETS}
    assert labels == {
        "chatgpt": "ChatGPT",
        "ms_copilot": "Microsoft Copilot",
        "perplexity": "Perplexity",
        "gemini": "Gemini",
        "claude": "Claude",
        "github_copilot": "GitHub Copilot",
    }
    guest_flags = [target.guest for target in playwright_pool.TARGETS]
    assert guest_flags == [True, True, True, False, False, False]


@pytest.mark.parametrize(
    ("text", "url", "expected"),
    [
        ("Please log in to continue.", "https://chatgpt.com/", "login_wall"),
        ("", "https://chatgpt.com/auth/login", "login_wall"),
        ("", "https://accounts.google.com/v3/signin/identifier", "login_wall"),
        ("Verify you are human before you continue.", "https://example.test/", "captcha"),
        ("", "https://example.test/cdn-cgi/challenge-platform/", "captcha"),
        ("You have reached your limit. Try again later.", "https://example.test/", "rate_limit"),
        ("Too many requests. Upgrade to Plus to continue.", "https://example.test/", "rate_limit"),
        ("Service unavailable. Something went wrong.", "https://example.test/", "unavailable"),
        ("Solar panels turn light into electricity with photovoltaic cells.", "https://example.test/", None),
        ("The docs explain how APIs use a rate limit per key.", "https://example.test/", None),
        ("Upgrade to Plus is optional. You can try again later.", "https://example.test/", None),
        ("", "https://example.test/", None),
    ],
)
def test_detect_blocker_classifies_walls_captcha_and_limits(text, url, expected):
    assert playwright_pool.detect_blocker(text, url) == expected


def test_failover_to_next_worker_and_prompt_has_context(client, monkeypatch):
    _no_ollama(monkeypatch)
    calls = []

    async def fake_ask(provider_id, prompt, *, expect_json=False, timeout=None):
        calls.append({"provider": provider_id, "prompt": prompt, "expect_json": expect_json})
        if provider_id == "chatgpt":
            raise ProviderBlocked("chatgpt", "login_wall")
        if provider_id == "ms_copilot":
            raise ProviderBlocked("ms_copilot", "captcha")
        if provider_id == "perplexity":
            return AIResult(text="Perplexity answer.", provider="perplexity", model="Perplexity")
        raise AssertionError(f"unexpected worker: {provider_id}")

    monkeypatch.setattr(playwright_pool, "ask_provider", fake_ask)
    result = asyncio.run(
        playwright_pool.ask_detailed(
            "Explain solar panels.",
            system="Project rules from AGENTS.md\n<skill name=\"web-design\">...</skill>",
        )
    )
    assert result.provider == "perplexity"
    assert result.text == "Perplexity answer."
    assert [call["provider"] for call in calls] == ["chatgpt", "ms_copilot", "perplexity"]
    assert "Project rules from AGENTS.md" in calls[0]["prompt"]
    assert 'skill name="web-design"' in calls[0]["prompt"]
    assert "Explain solar panels." in calls[0]["prompt"]
    assert orchestrator.provider_badge(result.provider) == "PERPLEXITY"
    assert orchestrator.provider_badge("chatgpt") == "CHATGPT"
    assert orchestrator.provider_badge("ms_copilot") == "COPILOT"
    assert orchestrator.provider_badge("github_copilot") == "GITHUB COPILOT"


def test_workers_skip_login_required_providers_without_saved_session(client, monkeypatch):
    _no_ollama(monkeypatch)
    calls = []

    async def fake_ask(provider_id, prompt, *, expect_json=False, timeout=None):
        calls.append(provider_id)
        if provider_id == "perplexity":
            return AIResult(text="Guest answer.", provider="perplexity", model="Perplexity")
        raise ProviderBlocked(provider_id, "rate_limit")

    monkeypatch.setattr(playwright_pool, "ask_provider", fake_ask)
    result = asyncio.run(playwright_pool.ask_detailed("Quick question."))
    assert result.provider == "perplexity"
    assert calls == ["chatgpt", "ms_copilot", "perplexity"]

    calls.clear()
    saved = []

    async def fake_saved(provider_id, prompt, *, expect_json=False, timeout=None):
        saved.append(provider_id)
        if provider_id == "gemini":
            return AIResult(text="Gemini answer.", provider="gemini", model="Gemini")
        raise ProviderBlocked(provider_id, "login_wall")

    monkeypatch.setattr(playwright_pool, "has_saved_session", lambda pid: pid == "gemini")
    monkeypatch.setattr(playwright_pool, "ask_provider", fake_saved)
    result = asyncio.run(playwright_pool.ask_detailed("Quick question."))
    assert result.provider == "gemini"
    assert saved == ["chatgpt", "ms_copilot", "perplexity", "gemini"]


def test_ollama_is_the_final_fallback_with_context(client, monkeypatch):
    seen = []

    async def always_blocked(provider_id, prompt, *, expect_json=False, timeout=None):
        raise ProviderBlocked(provider_id, "rate_limit")

    async def fake_ollama(prompt, skill=None, *, expect_json=False, system=None):
        seen.append({"prompt": prompt, "skill": skill, "expect_json": expect_json, "system": system})
        return AIResult(text="Local fallback answer.", provider="ollama", model="llama3.2:3b")

    monkeypatch.setattr(playwright_pool, "ask_provider", always_blocked)
    monkeypatch.setattr(local_ai, "ask_detailed", fake_ollama)
    result = asyncio.run(
        playwright_pool.ask_detailed("Explain tides.", "research", expect_json=True, system="AGENTS")
    )
    assert result.provider == "ollama"
    assert result.text == "Local fallback answer."
    assert len(seen) == 1
    assert seen[0]["skill"] == "research"
    assert seen[0]["expect_json"] is True
    assert seen[0]["system"] == "AGENTS"


def test_missing_playwright_runtime_falls_back_without_crashing(client, monkeypatch):
    calls = []

    async def missing(provider_id, prompt, *, expect_json=False, timeout=None):
        calls.append(provider_id)
        raise WorkerUnavailable("Chromium is not installed for Playwright.")

    async def fake_ollama(prompt, skill=None, *, expect_json=False, system=None):
        return AIResult(text="Ollama covered it.", provider="ollama", model="llama3.2:3b")

    monkeypatch.setattr(playwright_pool, "ask_provider", missing)
    monkeypatch.setattr(local_ai, "ask_detailed", fake_ollama)
    result = asyncio.run(playwright_pool.ask_detailed("Hello."))
    assert result.provider == "ollama"
    assert result.text == "Ollama covered it."
    assert calls == ["chatgpt"]  # runtime missing: stop retrying workers and fall back


def test_all_workers_and_ollama_fail_raises_friendly_error(client, monkeypatch):
    async def always_blocked(provider_id, prompt, *, expect_json=False, timeout=None):
        raise ProviderBlocked(provider_id, "rate_limit")

    async def ollama_down(prompt, skill=None, *, expect_json=False, system=None):
        raise local_ai.OllamaUnavailable("Ollama is not reachable.")

    monkeypatch.setattr(playwright_pool, "ask_provider", always_blocked)
    monkeypatch.setattr(local_ai, "ask_detailed", ollama_down)
    with pytest.raises(local_ai.AIUnavailable) as info:
        asyncio.run(playwright_pool.ask_detailed("Hello."))
    assert "No browser worker or local Ollama" in str(info.value)
    assert "Ollama is not reachable." in str(info.value)


def test_unknown_worker_exception_does_not_stop_failover(client, monkeypatch):
    async def flaky(provider_id, prompt, *, expect_json=False, timeout=None):
        if provider_id == "chatgpt":
            raise RuntimeError("selector changed")
        return AIResult(text="Copilot answer.", provider="ms_copilot", model="Microsoft Copilot")

    _no_ollama(monkeypatch)
    monkeypatch.setattr(playwright_pool, "ask_provider", flaky)
    result = asyncio.run(playwright_pool.ask_detailed("Hello."))
    assert result.provider == "ms_copilot"


def test_web_chat_job_fails_over_to_next_provider(client, monkeypatch):
    seen = []

    async def fake_ask(provider_id, prompt, *, expect_json=False, timeout=None):
        seen.append({"provider": provider_id, "prompt": prompt})
        if provider_id == "chatgpt":
            raise ProviderBlocked("chatgpt", "rate_limit")
        if provider_id == "ms_copilot":
            raise ProviderBlocked("ms_copilot", "captcha")
        return AIResult(text="## Plan\n\nUse a bold hero.", provider="perplexity", model="Perplexity")

    async def forbidden_ollama(*args, **kwargs):
        raise AssertionError("Ollama should not run when a worker answers")

    monkeypatch.setattr(playwright_pool, "ask_provider", fake_ask)
    monkeypatch.setattr(local_ai, "ask_detailed", forbidden_ollama)
    job = client.post("/api/chat", json={"message": "Build a landing page for a portfolio with Three.js."}).json()
    assert job["mode"] == "web"
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    assert done["provider"] == "perplexity"
    assert done["badge"] == "PERPLEXITY"
    assert done["result"]["markdown"] == "## Plan\n\nUse a bold hero."
    assert done["result"]["badge"] == "PERPLEXITY"
    assert [item["provider"] for item in seen] == ["chatgpt", "ms_copilot", "perplexity"]
    prompt = seen[0]["prompt"]
    assert "Project rules from AGENTS.md" in prompt
    assert 'skill name="web-design"' in prompt
    assert "<mcp>" in prompt


def test_workers_endpoint_and_saved_session_status(client, tmp_path, monkeypatch):
    root = tmp_path / "empty_profiles"
    root.mkdir()
    monkeypatch.setenv("PROXIMA_BROWSER_PROFILE_DIR", str(root))
    response = client.get("/api/workers")
    assert response.status_code == 200
    data = response.json()
    assert [worker["id"] for worker in data["workers"]] == [
        "chatgpt",
        "ms_copilot",
        "perplexity",
        "gemini",
        "claude",
        "github_copilot",
    ]
    assert data["fallback"] == "ollama"
    assert data["order"] == ["chatgpt", "ms_copilot", "perplexity"]
    by_id = {worker["id"]: worker for worker in data["workers"]}
    assert by_id["chatgpt"]["guest"] is True and by_id["chatgpt"]["requires_login"] is False
    assert by_id["gemini"]["guest"] is False and by_id["gemini"]["has_session"] is False
    assert by_id["gemini"]["available"] is False


def test_saved_session_requires_verified_marker(client, tmp_path, monkeypatch):
    root = tmp_path / "profiles"
    (root / "gemini" / "Default").mkdir(parents=True)
    (root / "gemini" / "Default" / "Cookies").write_text("x", encoding="utf-8")
    monkeypatch.setenv("PROXIMA_BROWSER_PROFILE_DIR", str(root))
    # A browser profile folder alone is not proof of sign-in.
    assert playwright_pool.has_saved_session("gemini") is False
    assert playwright_pool.has_saved_session("claude") is False
    data = client.get("/api/workers").json()
    assert data["order"] == ["chatgpt", "ms_copilot", "perplexity"]

    playwright_pool._mark_session_saved("gemini", "https://gemini.google.com/app")
    assert playwright_pool.has_saved_session("gemini") is True
    assert playwright_pool.has_saved_session("claude") is False
    marker = root / "gemini" / playwright_pool.SESSION_MARKER
    assert marker.stat().st_mode & 0o777 == 0o600
    data = client.get("/api/workers").json()
    by_id = {worker["id"]: worker for worker in data["workers"]}
    assert by_id["gemini"]["has_session"] is True and by_id["gemini"]["available"] is True
    assert data["order"] == ["chatgpt", "ms_copilot", "perplexity", "gemini"]

    # A marker for another provider is not accepted.
    (root / "claude").mkdir(parents=True)
    (root / "claude" / playwright_pool.SESSION_MARKER).write_text(
        json.dumps({"provider": "gemini", "verified": True}), encoding="utf-8"
    )
    assert playwright_pool.has_saved_session("claude") is False


def test_worker_login_endpoint_is_desktop_only(client, monkeypatch):
    assert client.post("/api/workers/nope/login").status_code == 403
    assert client.post("/api/workers/gemini/login", headers={"X-Proxima-Mode": "web"}).status_code == 403
    assert client.post("/api/workers/nope/login", headers=DESKTOP).status_code == 404

    async def fake_login(provider_id):
        return {"ok": True, "provider": provider_id, "session_saved": True, "message": "saved"}

    monkeypatch.setattr(playwright_pool, "login_and_save_session", fake_login)
    response = client.post("/api/workers/gemini/login", headers=DESKTOP)
    assert response.status_code == 200
    data = response.json()
    assert data["ok"] is True and data["provider"] == "gemini" and data["session_saved"] is True
    assert "workers" in data["status"]


def test_worker_login_lock_blocks_second_window(client, tmp_path, monkeypatch):
    monkeypatch.setenv("PROXIMA_BROWSER_PROFILE_DIR", str(tmp_path / "profiles"))
    lock = playwright_pool._login_lock("gemini")
    assert lock.acquire(blocking=False) is True
    try:
        result = asyncio.run(playwright_pool.login_and_save_session("gemini"))
    finally:
        lock.release()
    assert result["ok"] is False
    assert result["session_saved"] is False
    assert "already open" in result["message"]


def test_attachment_headers_allow_worker_provider_ids(client, monkeypatch):
    for worker_id in (target.id for target in playwright_pool.TARGETS):
        assert worker_id in server.ALLOWED_PROVIDER_HEADERS
    deck = json.dumps(
        {
            "title": "Solar Basics",
            "subtitle": "How panels work",
            "slides": [
                {"title": f"Idea {i}", "bullets": ["One point", "Another point"], "notes": "Speak."}
                for i in range(1, 4)
            ],
        }
    )
    install_ai(monkeypatch, (deck, "chatgpt"))
    response = client.post("/api/pptx", json={"topic": "solar basics", "slide_count": 4})
    assert response.status_code == 200
    assert response.headers["x-proxima-provider"] == "chatgpt"
    assert response.headers["x-proxima-badge"] == "CHATGPT"


def test_web_mode_endpoint_reports_worker_pool(client):
    data = client.get("/api/mode").json()
    assert data["web"]["fallback"] == "ollama"
    assert data["web"]["workers"] == [target.id for target in playwright_pool.TARGETS]
    assert data["web"]["external_calls"] is True
    assert server.ask_detailed is playwright_pool.ask_detailed
