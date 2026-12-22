"""Desktop provider setup: validation, local secret storage, and no secret leaks."""
from __future__ import annotations

import asyncio
import json

import httpx
import pytest

import providers
from conftest import DESKTOP

GEMINI_KEY = "AIzaTEST-secret-key-1234567890"
OPENAI_KEY = "sk-test-secret-key-0987654321"
ANTHROPIC_KEY = "sk-ant-test-secret-1234567890"
COPILOT_TOKEN = "github_pat_test_token_1234567890"


def _mock_client(monkeypatch, handler):
    transport = httpx.MockTransport(handler)

    def factory(timeout):
        return httpx.AsyncClient(transport=transport, timeout=timeout)

    monkeypatch.setattr(providers, "_client", factory)


def _enable(client, provider_id, **fields):
    payload = {"enabled": True, "auth": "api_key", **fields}
    return client.put(f"/api/providers/{provider_id}", json=payload, headers=DESKTOP)


def test_provider_key_saved_locally_and_never_returned(client, tmp_path):
    response = _enable(client, "gemini", api_key=GEMINI_KEY, model="gemini-3.8-flash")
    assert response.status_code == 200, response.text
    assert GEMINI_KEY not in response.text
    entry = response.json()["provider"]
    assert entry["id"] == "gemini" and entry["label"] == "Gemini"
    assert entry["enabled"] is True
    assert entry["has_key"] is True
    assert entry["key_source"] == "config"
    assert entry["key_hint"] == "••••7890"
    assert entry["model"] == "gemini-3.8-flash"
    assert "api_key" not in entry

    config = client.get("/api/providers", headers=DESKTOP)
    assert config.status_code == 200
    assert GEMINI_KEY not in config.text
    body = config.json()
    assert [item["id"] for item in body["providers"]] == ["gemini", "openai", "claude", "perplexity", "grok", "copilot"]
    assert body["routing"]["research"]["preferred"] == ["perplexity"]
    assert "~/.proxima/providers.json" in body["secret_storage"]
    gemini = next(item for item in body["providers"] if item["id"] == "gemini")
    assert gemini["enabled"] is True and gemini["has_key"] is True

    store = tmp_path / "providers.json"
    assert store.is_file()
    assert store.stat().st_mode & 0o777 == 0o600
    stored = json.loads(store.read_text(encoding="utf-8"))
    assert stored["providers"]["gemini"]["api_key"] == GEMINI_KEY
    assert providers.enabled_provider_ids() == ["gemini"]


def test_provider_config_validation(client, tmp_path):
    assert client.put("/api/providers/unknown", json={"enabled": True}, headers=DESKTOP).status_code == 404
    missing_key = client.put("/api/providers/openai", json={"enabled": True}, headers=DESKTOP)
    assert missing_key.status_code == 422
    assert "API key" in missing_key.json()["detail"]
    assert client.put("/api/providers/gemini", json={"auth": "browser"}, headers=DESKTOP).status_code == 422
    assert client.put("/api/providers/gemini", json={"model": "bad model name!"}, headers=DESKTOP).status_code == 422
    assert client.put("/api/providers/gemini", json={"api_key": "line1\nline2"}, headers=DESKTOP).status_code == 422
    assert client.put("/api/providers/gemini", json={"api_key": "x", "hacked": True}, headers=DESKTOP).status_code == 422
    assert not (tmp_path / "providers.json").exists()
    assert providers.enabled_provider_ids() == []


def test_provider_clear_key_and_disable(client, tmp_path):
    assert _enable(client, "openai", api_key=OPENAI_KEY).status_code == 200
    cleared = client.put("/api/providers/openai", json={"clear_key": True, "enabled": False}, headers=DESKTOP)
    assert cleared.status_code == 200
    entry = cleared.json()["provider"]
    assert entry["has_key"] is False and entry["key_hint"] is None and entry["enabled"] is False
    assert OPENAI_KEY not in (tmp_path / "providers.json").read_text(encoding="utf-8")
    assert providers.enabled_provider_ids() == []


def test_copilot_cli_and_session_auth_toggle(client, tmp_path):
    cli = client.put(
        "/api/providers/copilot",
        json={"enabled": True, "auth": "cli", "cli_path": "copilot"},
        headers=DESKTOP,
    )
    assert cli.status_code == 200, cli.text
    entry = cli.json()["provider"]
    assert entry["auth"] == "cli" and entry["enabled"] is True and entry["has_key"] is False
    assert "cli" in entry["auth_modes"] and "api_key" in entry["auth_modes"]
    assert providers.enabled_provider_ids() == ["copilot"]

    needs_token = client.put("/api/providers/copilot", json={"auth": "api_key", "enabled": True}, headers=DESKTOP)
    assert needs_token.status_code == 422

    good = client.put("/api/providers/copilot", json={"auth": "api_key", "api_key": COPILOT_TOKEN}, headers=DESKTOP)
    assert good.status_code == 200, good.text
    assert good.json()["provider"]["has_key"] is True
    assert COPILOT_TOKEN not in good.text

    bad_path = client.put("/api/providers/copilot", json={"cli_path": "copilot; rm -rf /"}, headers=DESKTOP)
    assert bad_path.status_code == 422


def test_test_connection_ok_and_status_dot_state(client, monkeypatch):
    assert _enable(client, "gemini", api_key=GEMINI_KEY).status_code == 200
    seen: dict[str, str | None] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["key_header"] = request.headers.get("x-goog-api-key")
        return httpx.Response(200, json={"models": [{"name": "models/gemini-3.8-flash"}]})

    _mock_client(monkeypatch, handler)
    response = client.post("/api/providers/gemini/test", headers=DESKTOP)
    assert response.status_code == 200
    assert GEMINI_KEY not in response.text
    data = response.json()
    assert data["ok"] is True and data["status"] == "ok"
    assert data["id"] == "gemini"
    assert isinstance(data["latency_ms"], int) and data["latency_ms"] >= 0
    assert seen["url"].startswith("https://generativelanguage.googleapis.com/v1beta/models")
    assert seen["key_header"] == GEMINI_KEY
    entry = data["provider"]
    assert entry["last_test"]["ok"] is True
    assert entry["last_test"]["checked_at"]
    assert entry["has_key"] is True
    config_entry = next(p for p in data["config"]["providers"] if p["id"] == "gemini")
    assert config_entry["last_test"]["ok"] is True


def test_test_connection_failure_redacts_key(client, monkeypatch):
    assert _enable(client, "openai", api_key=OPENAI_KEY).status_code == 200

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"message": f"Invalid key {OPENAI_KEY}"}})

    _mock_client(monkeypatch, handler)
    response = client.post("/api/providers/openai/test", headers=DESKTOP)
    assert response.status_code == 200
    assert OPENAI_KEY not in response.text
    data = response.json()
    assert data["ok"] is False and data["status"] == "error"
    assert "401" in data["message"]
    assert "[redacted]" in data["message"]
    assert data["provider"]["last_test"]["ok"] is False


def test_env_key_is_used_and_masked(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", ANTHROPIC_KEY)
    data = client.get("/api/providers", headers=DESKTOP).json()
    claude = next(p for p in data["providers"] if p["id"] == "claude")
    assert claude["has_key"] is True and claude["key_source"] == "env"
    assert claude["key_hint"] == "••••7890"
    assert ANTHROPIC_KEY not in json.dumps(data)
    enabled = client.put("/api/providers/claude", json={"enabled": True}, headers=DESKTOP)
    assert enabled.status_code == 200
    assert providers.enabled_provider_ids() == ["claude"]


def test_copilot_connection_test_uses_cli(client, monkeypatch):
    client.put("/api/providers/copilot", json={"enabled": True, "auth": "cli"}, headers=DESKTOP)
    seen: dict[str, object] = {}

    async def fake_exec(args, *, input_text=None, env_extra=None, timeout=180.0):
        seen["args"] = args
        seen["input"] = input_text
        seen["env"] = env_extra
        return 0, "OK\n", ""

    monkeypatch.setattr(providers, "_exec_cli", fake_exec)
    data = client.post("/api/providers/copilot/test", headers=DESKTOP).json()
    assert data["ok"] is True
    args = seen["args"]
    assert args[0] == "copilot" and "-s" in args and "--no-ask-user" in args
    assert seen["input"] == "Reply with OK."
    assert seen["env"] is None


def test_copilot_complete_uses_token_env(client, monkeypatch):
    assert _enable(client, "copilot", api_key=COPILOT_TOKEN).status_code == 200
    seen: dict[str, object] = {}

    async def fake_exec(args, *, input_text=None, env_extra=None, timeout=180.0):
        seen["args"] = args
        seen["input"] = input_text
        seen["env"] = env_extra
        return 0, "draft from cli\n", ""

    monkeypatch.setattr(providers, "_exec_cli", fake_exec)
    result = asyncio.run(providers.complete("copilot", system="rules", user="Say hi"))
    assert result.text == "draft from cli"
    assert result.provider == "copilot"
    assert seen["env"] == {"COPILOT_GITHUB_TOKEN": COPILOT_TOKEN}
    assert "rules" in str(seen["input"]) and "Say hi" in str(seen["input"])
    assert "--model=auto" in seen["args"]


def test_provider_complete_redacts_echoed_key(client, monkeypatch):
    secret = "xai-test-secret-1234567890"
    assert _enable(client, "grok", api_key=secret).status_code == 200

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, text=f"server error with key {secret}")

    _mock_client(monkeypatch, handler)
    with pytest.raises(providers.ProviderError) as info:
        asyncio.run(providers.complete("grok", system="s", user="u"))
    assert secret not in str(info.value)
    assert "[redacted]" in str(info.value)


def test_provider_http_shapes_for_each_cloud_api(client, monkeypatch):
    assert _enable(client, "openai", api_key=OPENAI_KEY).status_code == 200
    assert _enable(client, "claude", api_key=ANTHROPIC_KEY).status_code == 200
    assert _enable(client, "perplexity", api_key="pplx-test-secret-1234567890").status_code == 200
    requests_seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests_seen.append(request)
        if "api.openai.com" in str(request.url) and request.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "gpt-6.2-sol"}]})
        if "api.openai.com" in str(request.url):
            return httpx.Response(200, json={"choices": [{"message": {"content": "OpenAI reply"}}]})
        if "api.anthropic.com" in str(request.url) and request.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "claude-sonnet-5-5"}]})
        if "api.anthropic.com" in str(request.url):
            return httpx.Response(200, json={"content": [{"type": "text", "text": "Claude reply"}]})
        if "perplexity.ai" in str(request.url) and request.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "perplexity/sonar"}]})
        if "perplexity.ai" in str(request.url):
            return httpx.Response(
                200,
                json={"output": [{"type": "message", "content": [{"type": "output_text", "text": "Perplexity reply"}]}]},
            )
        return httpx.Response(404, json={})

    _mock_client(monkeypatch, handler)
    assert client.post("/api/providers/openai/test", headers=DESKTOP).json()["ok"] is True
    assert client.post("/api/providers/claude/test", headers=DESKTOP).json()["ok"] is True
    assert client.post("/api/providers/perplexity/test", headers=DESKTOP).json()["ok"] is True

    openai = asyncio.run(providers.complete("openai", system="sys", user="hi"))
    claude = asyncio.run(providers.complete("claude", system="sys", user="hi"))
    perplexity = asyncio.run(providers.complete("perplexity", system="sys", user="hi"))
    assert openai.text == "OpenAI reply"
    assert claude.text == "Claude reply"
    assert perplexity.text == "Perplexity reply"

    bodies = {url: request for request in requests_seen if request.method == "POST" for url in [str(request.url)]}
    openai_body = json.loads(bodies["https://api.openai.com/v1/chat/completions"].content)
    assert openai_body["model"] == "gpt-6.2-sol"
    assert openai_body["messages"][0] == {"role": "system", "content": "sys"}
    claude_req = bodies["https://api.anthropic.com/v1/messages"]
    assert claude_req.headers["x-api-key"] == ANTHROPIC_KEY
    assert claude_req.headers["anthropic-version"] == "2023-06-01"
    claude_body = json.loads(claude_req.content)
    assert claude_body["system"] == "sys" and claude_body["max_tokens"] == 8000
    perplexity_body = json.loads(bodies["https://api.perplexity.ai/v1/agent"].content)
    assert perplexity_body["instructions"] == "sys"
    assert perplexity_body["tools"] == [{"type": "web_search"}]
