"""System metrics endpoint, background job cleanup, and System tab wiring."""
from __future__ import annotations

import asyncio
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

import server


@pytest.fixture(autouse=True)
def _clear_research_jobs():
    with server._JOBS_LOCK:
        server._JOBS.clear()
    yield
    with server._JOBS_LOCK:
        server._JOBS.clear()


def fake_ollama_status(active=None, reachable=True, error=None):
    async def probe():
        return {
            "url": "http://127.0.0.1:11434",
            "configured_model": "llama3.2:3b",
            "reachable": reachable,
            "active_models": active if active is not None else [{"name": "llama3.2:3b", "size_bytes": 1024}],
            "error": error,
        }

    return probe


def test_system_endpoint_returns_live_metrics(client, monkeypatch):
    monkeypatch.setattr(server, "_active_ollama_status", fake_ollama_status())
    monkeypatch.setattr(server, "_APP_START_MONOTONIC", time.monotonic() - 125.4)

    response = client.get("/api/system")
    assert response.status_code == 200
    data = response.json()
    assert 0 <= data["cpu"]["percent"] <= 100
    assert data["cpu"]["cores"] >= 1
    assert data["memory"]["total_bytes"] > 0
    assert 0 <= data["memory"]["percent"] <= 100
    assert data["memory"]["used_bytes"] + data["memory"]["available_bytes"] == data["memory"]["total_bytes"]
    assert data["disk"]["total_bytes"] > 0
    assert data["disk"]["free_bytes"] >= 0
    assert 0 <= data["disk"]["percent"] <= 100
    assert data["ollama"]["reachable"] is True
    assert [model["name"] for model in data["ollama"]["active_models"]] == ["llama3.2:3b"]
    assert data["jobs"] == {"running": 0, "queued": 0, "finished": 0, "total": 0}
    assert data["uptime_seconds"] >= 125
    assert data["backend"] in ("psutil", "stdlib", "mixed")
    assert data["collected_at"]


def test_system_metrics_prefer_psutil_when_available(client, monkeypatch):
    class FakePsutil:
        @staticmethod
        def cpu_percent(interval=None):
            assert interval == 0.05
            return 23.46

        @staticmethod
        def cpu_count(logical=True):
            assert logical is True
            return 8

        @staticmethod
        def virtual_memory():
            return SimpleNamespace(
                total=16_000_000_000,
                used=12_000_000_000,
                available=4_000_000_000,
                percent=75.0,
            )

        @staticmethod
        def disk_usage(path):
            assert path
            return SimpleNamespace(total=1000, used=250, free=750)

    monkeypatch.setattr(server, "psutil", FakePsutil)
    monkeypatch.setattr(server, "_active_ollama_status", fake_ollama_status(active=[]))

    data = client.get("/api/system").json()
    assert data["backend"] == "psutil"
    assert data["cpu"] == {"percent": 23.5, "cores": 8}
    assert data["memory"] == {
        "total_bytes": 16_000_000_000,
        "used_bytes": 12_000_000_000,
        "available_bytes": 4_000_000_000,
        "percent": 75.0,
    }
    assert data["disk"] == {
        "path": server._DISK_PATH,
        "total_bytes": 1000,
        "used_bytes": 250,
        "free_bytes": 750,
        "percent": 25.0,
    }
    assert data["ollama"]["active_models"] == []


def test_system_metrics_use_stdlib_fallback(client, monkeypatch):
    class BrokenPsutil:
        @staticmethod
        def cpu_percent(interval=None):
            raise RuntimeError("psutil unavailable")

        @staticmethod
        def virtual_memory():
            raise RuntimeError("psutil unavailable")

        @staticmethod
        def disk_usage(path):
            raise RuntimeError("psutil unavailable")

    monkeypatch.setattr(server, "psutil", BrokenPsutil)
    readings = iter([(1000, 800), (1100, 850)])
    monkeypatch.setattr(server, "_proc_cpu_times", lambda: next(readings))
    monkeypatch.setattr(server.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(server, "_proc_meminfo", lambda: {"MemTotal": 8_000_000_000, "MemAvailable": 2_000_000_000})
    monkeypatch.setattr(server.shutil, "disk_usage", lambda path: SimpleNamespace(total=1000, used=400, free=600))
    monkeypatch.setattr(
        server,
        "_active_ollama_status",
        fake_ollama_status(active=[], reachable=False, error="Ollama is not reachable."),
    )

    data = client.get("/api/system").json()
    assert data["backend"] == "stdlib"
    assert data["cpu"]["percent"] == 50.0
    assert data["cpu"]["cores"] >= 1
    assert data["memory"] == {
        "total_bytes": 8_000_000_000,
        "used_bytes": 6_000_000_000,
        "available_bytes": 2_000_000_000,
        "percent": 75.0,
    }
    assert data["disk"] == {
        "path": server._DISK_PATH,
        "total_bytes": 1000,
        "used_bytes": 400,
        "free_bytes": 600,
        "percent": 40.0,
    }
    assert data["ollama"]["reachable"] is False
    assert data["ollama"]["error"] == "Ollama is not reachable."


def test_active_ollama_status_reads_loaded_models(monkeypatch):
    config = SimpleNamespace(ollama_url="http://ollama.test:11434", ollama_model="llama3.2:3b")
    monkeypatch.setattr(server.local_ai, "get_config", lambda: config)

    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {
                "models": [
                    {
                        "name": "qwen2.5:7b",
                        "size": 123,
                        "size_vram": 456,
                        "expires_at": "2026-12-23T12:00:00Z",
                    },
                    {"name": ""},
                    {"model": "llama3.2:3b"},
                ]
            }

    class FakeClient:
        def __init__(self, timeout=None):
            self.timeout = timeout

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url):
            assert url == "http://ollama.test:11434/api/ps"
            return FakeResponse()

    monkeypatch.setattr(server.httpx, "AsyncClient", FakeClient)
    data = asyncio.run(server._active_ollama_status())
    assert data["reachable"] is True
    assert data["configured_model"] == "llama3.2:3b"
    assert data["active_models"] == [
        {"name": "llama3.2:3b"},
        {
            "name": "qwen2.5:7b",
            "size_bytes": 123,
            "size_vram_bytes": 456,
            "expires_at": "2026-12-23T12:00:00Z",
        },
    ]


def test_system_counts_and_clears_finished_background_jobs(client, monkeypatch):
    monkeypatch.setattr(server, "_active_ollama_status", fake_ollama_status(active=[]))
    plan = {"route": "chat", "params": {"message": "hi"}}
    chat_running = server._create_chat_job("run", plan, "web")["job_id"]
    chat_queued = server._create_chat_job("queue", plan, "web")["job_id"]
    chat_done = server._create_chat_job("done", plan, "web")["job_id"]
    chat_error = server._create_chat_job("err", plan, "web")["job_id"]
    chat_cancelled = server._create_chat_job("cancel", plan, "web")["job_id"]
    research_running = server._create_job("research run")["id"]
    research_done = server._create_job("research done")["id"]

    with server._CHAT_LOCK:
        server._CHAT_JOBS[chat_running]["status"] = "running"
        server._CHAT_JOBS[chat_done]["status"] = "done"
        server._CHAT_JOBS[chat_error]["status"] = "error"
        server._CHAT_JOBS[chat_cancelled]["status"] = "cancelled"
        server._CHAT_ARTIFACTS[chat_done] = [{"name": "answer.md", "mime": "text/markdown", "data": b"ok"}]
    with server._JOBS_LOCK:
        server._JOBS[research_running]["status"] = "running"
        server._JOBS[research_done]["status"] = "done"

    before = client.get("/api/system").json()["jobs"]
    assert before == {"running": 2, "queued": 1, "finished": 4, "total": 7}

    response = client.delete("/api/system/jobs")
    assert response.status_code == 200
    body = response.json()
    assert body["cleared"] == 4
    assert body["jobs"] == {"running": 2, "queued": 1, "finished": 0, "total": 3}
    with server._CHAT_LOCK:
        assert set(server._CHAT_JOBS) == {chat_running, chat_queued}
        assert chat_done not in server._CHAT_ARTIFACTS
    with server._JOBS_LOCK:
        assert set(server._JOBS) == {research_running}
    assert client.get("/api/system").json()["jobs"] == body["jobs"]


def test_web_ui_has_system_tab_controls_and_live_metrics():
    html = (Path(__file__).resolve().parents[2] / "web" / "index.html").read_text(encoding="utf-8")
    for token in (
        'id="settings-tab-system"',
        'data-settings-tab="system"',
        'aria-controls="settings-panel-system"',
        'id="settings-panel-system"',
        'aria-labelledby="settings-tab-system"',
        'id="system-cpu"',
        'id="system-memory"',
        'id="system-disk"',
        'id="system-ollama"',
        'id="system-jobs"',
        'id="system-uptime"',
        'id="system-refresh"',
        'id="system-clear-jobs"',
        'id="system-status"',
        "Running jobs",
        "Server uptime",
        "Clear finished jobs",
        "settingsPanels = ['general', 'appearance', 'persona', 'templates', 'memory', 'local', 'system']",
        "apiFetch('/api/system'",
        "apiFetch('/api/system/jobs'",
        "method: 'DELETE'",
        "loadSystem(false)",
        "startSystemTimer",
        "dialog.addEventListener('close'",
        "stopSystemTimer",
        "formatSystemDuration",
        "fillSystem",
        ".system-metrics",
        ".system-main",
        ".system-sub",
        ".system-status",
        "font-family:var(--mono)",
        "color:var(--ink)",
        "color:var(--muted)",
    ):
        assert token in html, token
