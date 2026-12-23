"""Shared pytest fixtures for the Proxima backend suite."""
from __future__ import annotations

import inspect
import sys
import time
import warnings
from pathlib import Path
from typing import Any

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Starlette 1.11 still imports httpx for its TestClient and emits a deprecation
# warning that points at the optional (not yet available) httpx2 package. Keep
# only that external test-harness warning quiet; product warnings stay visible.
from starlette.exceptions import StarletteDeprecationWarning  # noqa: E402

warnings.filterwarnings(
    "ignore",
    message=r"Using `httpx` with `starlette\.testclient` is deprecated; install `httpx2` instead\.",
    category=StarletteDeprecationWarning,
)

from fastapi.testclient import TestClient  # noqa: E402

import local_ai  # noqa: E402
import orchestrator  # noqa: E402
import server  # noqa: E402

DESKTOP = {"X-Proxima-Mode": "desktop"}

PROVIDER_ENV_KEYS = (
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "PERPLEXITY_API_KEY",
    "XAI_API_KEY",
    "GROK_API_KEY",
    "COPILOT_GITHUB_TOKEN",
    "GH_TOKEN",
    "GITHUB_TOKEN",
)


@pytest.fixture(autouse=True)
def _clean_rate_limits():
    """Keep rolling-window counters isolated between tests."""
    server._reset_rate_limits()
    yield
    server._reset_rate_limits()


@pytest.fixture()
def client(tmp_path, monkeypatch):
    """A TestClient with isolated MEMORY.md, Ollama settings, and provider store."""
    monkeypatch.setattr(server, "MEMORY_FILE", tmp_path / "MEMORY.md")
    monkeypatch.setattr(server, "TEMPLATES_FILE", tmp_path / "templates.json")
    monkeypatch.delenv("PROXIMA_HISTORY_DB", raising=False)
    monkeypatch.setattr(server, "HISTORY_DB_FILE", tmp_path / "proxima_history.db")
    monkeypatch.setenv("PROXIMA_SETTINGS_FILE", str(tmp_path / "settings.json"))
    monkeypatch.setenv("PROXIMA_PROVIDERS_FILE", str(tmp_path / "providers.json"))
    monkeypatch.setenv("PROXIMA_BROWSER_PROFILE_DIR", str(tmp_path / "browser_profile"))
    monkeypatch.delenv("PROXIMA_DEFAULT_MODE", raising=False)
    monkeypatch.delenv("PROXIMA_OLLAMA_MODEL", raising=False)
    monkeypatch.delenv("PROXIMA_WORKER_TIMEOUT", raising=False)
    monkeypatch.delenv("PROXIMA_LOGIN_TIMEOUT", raising=False)
    monkeypatch.delenv("PROXIMA_WORKER_HEADLESS", raising=False)
    monkeypatch.delenv("PROXIMA_SKILLS_DIR", raising=False)
    monkeypatch.delenv("PROXIMA_MCP_FILE", raising=False)
    monkeypatch.delenv("PROXIMA_AGENTS_FILE", raising=False)
    for name in PROVIDER_ENV_KEYS:
        monkeypatch.delenv(name, raising=False)
    orchestrator.reset_usage()
    with server._CHAT_LOCK:
        for task in list(server._CHAT_TASKS.values()):
            if task is not None and not task.done():
                task.cancel()
        server._CHAT_TASKS.clear()
        server._CHAT_JOBS.clear()
        server._CHAT_ARTIFACTS.clear()
    with TestClient(server.app) as test_client:
        yield test_client
    orchestrator.reset_usage()
    with server._CHAT_LOCK:
        server._CHAT_JOBS.clear()
        server._CHAT_ARTIFACTS.clear()


def install_ai(monkeypatch, responder):
    """Replace server.ask_detailed with a scripted async worker.

    responder may be a string, an AIResult, an Exception, a (text, provider)
    tuple, or a callable taking (prompt, skill, expect_json). It may also
    return an awaitable.
    """
    calls: list[dict[str, Any]] = []

    async def fake(prompt, skill=None, *, expect_json=False, system=None):
        record = {"prompt": prompt, "skill": skill, "expect_json": expect_json, "system": system}
        calls.append(record)
        value = responder(prompt, skill, expect_json=expect_json) if callable(responder) else responder
        if inspect.isawaitable(value):
            value = await value
        if isinstance(value, Exception):
            raise value
        if isinstance(value, local_ai.AIResult):
            return value
        if isinstance(value, tuple):
            text, provider = value
        else:
            text, provider = str(value), "gemini"
        return local_ai.AIResult(text=text, provider=provider)

    monkeypatch.setattr(server, "ask_detailed", fake)
    return calls


def wait_for_job(client, job_id, timeout=8.0):
    """Poll /api/chat/{job_id} until it reaches a terminal state."""
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        response = client.get(f"/api/chat/{job_id}")
        assert response.status_code == 200
        last = response.json()
        if last["status"] in {"done", "error", "cancelled"}:
            return last
        time.sleep(0.03)
    raise AssertionError(f"Job {job_id} did not finish in time: {last}")
