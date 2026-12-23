"""Tests for the redacted in-memory log buffer, /api/logs, and the Logs viewer UI."""
from __future__ import annotations

import logging
import re
import threading
from pathlib import Path

import pytest

import server

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(autouse=True)
def _clean_log_buffer():
    server.LOG_BUFFER.clear()
    yield
    server.LOG_BUFFER.clear()


def test_logs_limit_validation_and_tail_order(client):
    for index in range(3):
        server.LOG.info("limit-marker-%d", index)

    payload = client.get("/api/logs").json()
    assert payload["limit"] == 200
    assert payload["level"] == "ALL"
    assert payload["capacity"] == server.LOG_BUFFER_MAX == 500
    assert payload["count"] == len(payload["logs"]) == 3
    assert [entry["message"] for entry in payload["logs"]] == [
        "limit-marker-0",
        "limit-marker-1",
        "limit-marker-2",
    ]

    tail = client.get("/api/logs?limit=2").json()
    assert tail["limit"] == 2
    assert tail["count"] == 2
    assert [entry["message"] for entry in tail["logs"]] == ["limit-marker-1", "limit-marker-2"]

    for bad_limit in ("0", "-1", "501", "9999", "abc", "1.5", "1.0", "+1", "01", "%201", ""):
        response = client.get(f"/api/logs?limit={bad_limit}")
        assert response.status_code == 422, bad_limit
    for good_limit in ("1", "200", "500"):
        assert client.get(f"/api/logs?limit={good_limit}").status_code == 200


def test_log_ring_keeps_last_500_structured_lines(client):
    for index in range(510):
        server.LOG.info("ring-marker-%03d", index)

    payload = client.get("/api/logs?limit=500").json()
    logs = payload["logs"]
    assert len(logs) == 500
    assert logs[0]["message"] == "ring-marker-010"
    assert logs[-1]["message"] == "ring-marker-509"
    for entry in logs:
        assert set(entry) == {"timestamp", "level", "module", "message"}
    last = logs[-1]
    assert last["level"] == "INFO"
    assert isinstance(last["module"], str) and last["module"]
    assert re.match(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$", last["timestamp"])


def test_logs_level_filtering(client):
    server.LOG.info("level-info-marker")
    server.LOG.warning("level-warning-marker")
    server.LOG.error("level-error-marker")

    for level, marker in (
        ("INFO", "level-info-marker"),
        ("WARNING", "level-warning-marker"),
        ("ERROR", "level-error-marker"),
    ):
        payload = client.get(f"/api/logs?level={level}").json()
        assert payload["level"] == level
        assert payload["logs"]
        assert all(entry["level"] == level for entry in payload["logs"])
        assert any(marker in entry["message"] for entry in payload["logs"])

    all_payload = client.get("/api/logs?level=ALL").json()
    messages = [entry["message"] for entry in all_payload["logs"]]
    for marker in ("level-info-marker", "level-warning-marker", "level-error-marker"):
        assert marker in messages
    assert all(entry["level"] in {"INFO", "WARNING", "ERROR"} for entry in all_payload["logs"])

    for bad_level in ("DEBUG", "CRITICAL", "info", "warning", "TRACE", ""):
        response = client.get(f"/api/logs?level={bad_level}")
        assert response.status_code == 422, bad_level


def test_logs_redact_secrets_before_storage_and_in_api(client):
    # Direct redactor probes for JSON-quoted, space-separated, quoted, short, and generic forms.
    direct_samples = {
        '"GITHUB_TOKEN": "supersecret3"': "supersecret3",
        "GITHUB_TOKEN is supersecret4": "supersecret4",
        'GITHUB_TOKEN="quoted secret"': "quoted secret",
        "github_pat_short": "github_pat_short",
        "PASSWORD=hunter2": "hunter2",
        'MY_API_KEY="hello world"': "hello world",
        "password=lowercase-secret": "lowercase-secret",
        '"Authorization": "Bearer abcdef123456"': "abcdef123456",
    }
    for raw, secret_value in direct_samples.items():
        cleaned = server.redact_log_text(raw)
        assert secret_value not in cleaned, (raw, cleaned)
        assert "[REDACTED]" in cleaned, (raw, cleaned)
    assert server.redact_log_text("GITHUB_TOKEN=[REDACTED]") == "GITHUB_TOKEN=[REDACTED]"

    secrets = {
        "env": "GITHUB_TOKEN=ghp_" + "A" * 36,
        "sk": "sk-" + "live_" + "B" * 24,
        "google": "AIza" + "C" * 30,
        "pat": "github_pat_" + "D" * 30,
        "bearer": "Authorization: Bearer " + "E" * 28,
    }
    secret_values = {
        "env": "ghp_" + "A" * 36,
        "sk": secrets["sk"],
        "google": secrets["google"],
        "pat": secrets["pat"],
        "bearer": "E" * 28,
    }
    server.LOG.error("%s", secrets["env"])
    server.LOG.warning("openai key %s", secrets["sk"])
    server.LOG.info("google key %s", secrets["google"])
    server.LOG.error("github key %s", secrets["pat"])
    server.LOG.warning("%s", secrets["bearer"])

    stored_text = "\n".join(entry["message"] for entry in server.LOG_BUFFER.snapshot(limit=500, level="ALL"))
    payload = client.get("/api/logs?limit=200&level=ALL").json()
    returned_text = "\n".join(entry["message"] for entry in payload["logs"])

    for source, text in (("stored", stored_text), ("returned", returned_text)):
        for name, value in secret_values.items():
            assert value not in text, f"{source} log leaked {name}"
        assert "GITHUB_TOKEN=[REDACTED]" in text
        assert "Authorization: Bearer [REDACTED]" in text
        assert text.count("[REDACTED]") >= 5


def test_logs_endpoint_redacts_seeded_buffer_entries_and_ui_contract(client, monkeypatch):
    raw_secret = "sk-" + "Z" * 24

    def seeded_snapshot(limit=200, level="ALL"):
        return [
            {
                "timestamp": "2026-12-23T00:00:00.000Z",
                "level": "ERROR",
                "module": "proxima",
                "message": f"seeded {raw_secret}",
            }
        ]

    monkeypatch.setattr(server.LOG_BUFFER, "snapshot", seeded_snapshot)
    returned = client.get("/api/logs?level=ERROR").json()["logs"]
    assert returned
    assert raw_secret not in returned[-1]["message"]
    assert "[REDACTED]" in returned[-1]["message"]

    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    for token in (
        'id="logs-panel"',
        'id="logs-view"',
        'id="logs-level"',
        '<option value="ALL">ALL</option>',
        '<option value="INFO">INFO</option>',
        '<option value="WARNING">WARNING</option>',
        '<option value="ERROR">ERROR</option>',
        'id="logs-autoscroll"',
        'id="logs-refresh"',
        'id="logs-copy"',
        'id="logs-clear"',
        "apiFetch('/api/logs?limit=200&level='",
        "copyText(text)",
        "if (tab === 'system')",
        "loadLogs();",
        "async function loadLogs()",
        "logsView.scrollTop = logsView.scrollHeight",
    ):
        assert token in html, token
    assert "innerHTML" not in html.split("/* ---- System logs viewer ---- */", 1)[1].split("/* ---- Prompt templates", 1)[0]


def test_log_buffer_is_capacity_bounded_thread_safe_and_clearable():
    buffer = server.LogRingBuffer(capacity=500)
    logger = logging.getLogger("proxima.test.logs.standalone")
    original_handlers = list(logger.handlers)
    original_propagate = logger.propagate
    original_level = logger.level
    logger.handlers = [buffer]
    logger.propagate = False
    logger.setLevel(logging.INFO)
    try:
        # No other retaining handlers: sequential records are freed immediately, so
        # this catches id-reuse regressions in the ring buffer's delivery path.
        for index in range(10):
            logger.info("solo-%d", index)
        assert len(buffer) == 10
        assert [entry["message"] for entry in buffer.snapshot(limit=20)] == [f"solo-{index}" for index in range(10)]

        def log_worker(worker_id: int) -> None:
            for index in range(25):
                logger.warning("thread-%d-%d", worker_id, index)

        threads = [threading.Thread(target=log_worker, args=(worker_id,)) for worker_id in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        entries = buffer.snapshot(limit=500)
        assert len(entries) == 210
        assert sum(1 for entry in entries if entry["message"].startswith("thread-")) == 200

        buffer.clear()
        for index in range(510):
            logger.info("cap-%03d", index)
        entries = buffer.snapshot(limit=500)
        assert len(entries) == 500
        assert entries[0]["message"] == "cap-010"
        assert entries[-1]["message"] == "cap-509"
        assert buffer.snapshot(limit=1, level="INFO")[-1]["message"] == "cap-509"
        assert buffer.snapshot(limit=10, level="ERROR") == []
        buffer.clear()
        assert len(buffer) == 0
    finally:
        logger.handlers = original_handlers
        logger.propagate = original_propagate
        logger.setLevel(original_level)
