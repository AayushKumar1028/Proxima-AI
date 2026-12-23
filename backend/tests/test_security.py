"""Security guards: rate limits, request body caps, path containment, and secret scans."""
from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import urlsplit

import pytest
from fastapi import HTTPException

import ai_context
import local_ai
import server

ROOT = Path(__file__).resolve().parents[2]
DESKTOP = {"X-Proxima-Mode": "desktop"}


def _post_routes() -> list[str]:
    return sorted(
        {
            route.path
            for route in server.app.routes
            if "POST" in (getattr(route, "methods", None) or set())
        }
    )


def _sample_url(path: str) -> str:
    return re.sub(r"\{[^}]+\}", "sample", path)


# ---- Rate limiting ----------------------------------------------------------


def test_every_post_route_has_rate_limit_and_headers(client, monkeypatch):
    routes = _post_routes()
    assert len(routes) >= 18
    assert "/api/rewrite" in routes
    assert all(path.startswith("/api/") for path in routes)
    monkeypatch.setattr(server, "RATE_LIMITS", {key: 2 for key in server.RATE_LIMITS})
    for path in routes:
        server._reset_rate_limits()
        url = _sample_url(path)
        # Keep probes invalid or permission-denied so no real AI or build work runs.
        probe = {"width": 1} if path == "/api/model" else {}
        first = client.post(url, json=probe)
        assert first.status_code != 429, (path, first.status_code, first.text[:200])
        assert first.headers.get("x-ratelimit-limit") == "2", path
        assert first.headers.get("x-ratelimit-remaining") == "1", path
        second = client.post(url, json=probe)
        assert second.status_code != 429, path
        assert second.headers.get("x-ratelimit-remaining") == "0", path
        third = client.post(url, json=probe)
        assert third.status_code == 429, (path, third.status_code)
        assert third.json()["detail"] == "Too many requests. Wait a moment and try again."
        assert third.headers.get("retry-after", "").isdigit()
        assert int(third.headers["retry-after"]) >= 1
        assert third.headers.get("x-ratelimit-remaining") == "0"
        assert third.headers.get("cache-control") == "no-store"
        # Safe reads stay open while a write bucket is exhausted.
        assert client.get("/api/health").status_code == 200


def test_rate_limit_buckets_are_separate_and_keep_cors(client, monkeypatch):
    monkeypatch.setattr(server, "RATE_LIMITS", {key: 1 for key in server.RATE_LIMITS})
    origin = {"Origin": "http://127.0.0.1:8000"}

    first = client.post("/api/routing/reset", json={}, headers={**DESKTOP, **origin})
    assert first.status_code == 200
    assert first.headers.get("access-control-allow-origin") == "http://127.0.0.1:8000"
    blocked = client.post("/api/routing/reset", json={}, headers={**DESKTOP, **origin})
    assert blocked.status_code == 429
    assert blocked.headers.get("access-control-allow-origin") == "http://127.0.0.1:8000"
    assert blocked.headers.get("retry-after", "").isdigit()

    # A different POST route and a different rolling-window bucket still work.
    other = client.post("/api/study", json={}, headers=origin)
    assert other.status_code == 422
    assert other.headers.get("access-control-allow-origin") == "http://127.0.0.1:8000"
    assert client.get("/api/health", headers=origin).status_code == 200


def test_rate_limit_ignores_spoofed_forwarded_for_header(client, monkeypatch):
    monkeypatch.setattr(server, "RATE_LIMITS", {key: 1 for key in server.RATE_LIMITS})
    first = client.post("/api/routing/reset", json={}, headers=DESKTOP)
    assert first.status_code == 200
    spoofed = client.post(
        "/api/routing/reset",
        json={},
        headers={**DESKTOP, "X-Forwarded-For": "203.0.113.9"},
    )
    assert spoofed.status_code == 429


def test_rate_limit_runs_before_body_guard_and_keeps_cors_on_413(client, monkeypatch):
    monkeypatch.setattr(server, "RATE_LIMITS", {key: 1 for key in server.RATE_LIMITS})
    monkeypatch.setattr(server, "MAX_JSON_BODY_BYTES", 8)
    origin = {"Origin": "http://127.0.0.1:8000"}
    oversize = client.post(
        "/api/study",
        content=b'{"topic": "this body is over eight bytes"}',
        headers={"Content-Type": "application/json", **origin},
    )
    assert oversize.status_code == 413
    assert oversize.headers.get("access-control-allow-origin") == "http://127.0.0.1:8000"
    blocked = client.post("/api/study", json={"topic": "Cells"}, headers=origin)
    assert blocked.status_code == 429
    assert blocked.headers.get("access-control-allow-origin") == "http://127.0.0.1:8000"


def test_all_mutation_routes_normalize_to_registered_templates():
    templates = server._mutation_route_templates()
    for route in server.app.routes:
        methods = set(getattr(route, "methods", None) or ())
        if not methods & {"POST", "PUT", "PATCH", "DELETE"}:
            continue
        path = str(route.path)
        sample = re.sub(r"\{[^}]+\}", "sample", path)
        assert server._normalized_guard_path(sample) in templates, (path, sample)


def test_rate_limit_unknown_api_paths_share_one_bucket(client, monkeypatch):
    unknown_post = server._rate_limit_bucket("POST", "/api/not-a-route-one")
    assert unknown_post == ("post", "/api/{unknown}")
    assert server._rate_limit_bucket("POST", "/api/not-a-route-two") == unknown_post
    assert server._rate_limit_bucket("DELETE", "/api/not-a-route-one") == ("mutation", "/api/{unknown}")
    assert server._rate_limit_bucket("POST", "/api/study") != unknown_post
    monkeypatch.setattr(server, "RATE_LIMITS", {key: 1 for key in server.RATE_LIMITS})
    first = client.post("/api/not-a-route-one", json={})
    assert first.status_code == 404
    second = client.post("/api/not-a-route-two", json={})
    assert second.status_code == 429
    assert server._rate_limit_bucket("GET", "/api/not-a-route-one") is None


def test_rate_limit_window_expires(monkeypatch):
    server._reset_rate_limits()
    monkeypatch.setattr(server, "RATE_LIMIT_WINDOW_SECONDS", 0.02)
    assert server._rate_limit_hit("post", "unit:test", 1)[0] is True
    blocked, retry_after, remaining = server._rate_limit_hit("post", "unit:test", 1)
    assert blocked is False and retry_after >= 1 and remaining == 0
    import time

    time.sleep(0.03)
    allowed, retry_after, remaining = server._rate_limit_hit("post", "unit:test", 1)
    assert allowed is True and retry_after == 0 and remaining == 0


# ---- Request body caps ------------------------------------------------------


def _chunks() -> object:
    yield b"x" * 80
    yield b"y" * 80


def test_every_post_route_rejects_streamed_oversized_body_without_content_length(client, monkeypatch):
    monkeypatch.setattr(server, "MAX_JSON_BODY_BYTES", 64)
    monkeypatch.setattr(server, "MAX_ATTACHMENT_REQUEST_BYTES", 64)
    monkeypatch.setattr(server, "RATE_LIMITS", {key: 100 for key in server.RATE_LIMITS})
    for path in _post_routes():
        server._reset_rate_limits()
        url = _sample_url(path)
        streamed = client.post(
            url,
            content=_chunks(),
            headers={"Content-Type": "application/json"},
        )
        assert streamed.status_code == 413, (path, streamed.status_code, streamed.text[:200])
        assert "too large" in streamed.json()["detail"].lower(), path
        assert streamed.headers.get("cache-control") == "no-store", path
        # A body at the limit passes the guard and reaches normal validation.
        exact = client.post(url, content=b"x" * 64, headers={"Content-Type": "application/json"})
        assert exact.status_code != 413, (path, exact.status_code)
        assert exact.status_code != 429, path


def test_json_cap_is_one_megabyte_and_upload_cap_is_fifteen(client, monkeypatch):
    assert server.MAX_JSON_BODY_BYTES == 1 * 1024 * 1024
    assert server.MAX_ATTACHMENT_REQUEST_BYTES == 15 * 1024 * 1024
    monkeypatch.setattr(server, "MAX_JSON_BODY_BYTES", 64)
    rejected = client.post(
        "/api/pptx",
        content=b'{"topic": "' + (b"a" * 80) + b'"}',
        headers={"Content-Type": "application/json"},
    )
    assert rejected.status_code == 413
    # Upload routes use their own 15 MB cap, so a 128-byte file still uploads while JSON is capped at 64.
    accepted = client.post(
        "/api/attachments",
        files={"file": ("small.txt", b"a" * 128, "text/plain")},
    )
    assert accepted.status_code == 201, accepted.text


def test_declared_content_length_over_cap_is_rejected(client, monkeypatch):
    monkeypatch.setattr(server, "MAX_JSON_BODY_BYTES", 10)
    response = client.post(
        "/api/study",
        content=b'{"topic":"longer than ten bytes"}',
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 413
    assert "too large" in response.json()["detail"].lower()


INPUT_CAP_CASES = (
    ("/api/pptx", {"topic": "t" * 121}, {}),
    ("/api/pptx", {"topic": "Cells", "theme": "t" * 65}, {}),
    ("/api/study", {"topic": "Cells", "notes": "n" * 6001}, {}),
    ("/api/research", {"query": "q" * 301}, {}),
    ("/api/model", {"width": 1}, {}),
    ("/api/model", {"prompt": "p" * 501}, {}),
    ("/api/orchestrate", {"message": "m" * 20101}, {}),
    ("/api/run-python", {"code": "x" * 20001}, {}),
    ("/api/chat", {"message": "m" * 20101}, {}),
    ("/api/chat", {"message": "hi", "attachments": [{"name": "a.txt", "text": "x" * 200001}]}, {}),
    ("/api/chat", {"message": "hi", "attachments": [{"id": "x" * 121}]}, {}),
    ("/api/chat", {"message": "hi", "attachment_ids": [str(i) for i in range(9)]}, {}),
    ("/api/rewrite", {"filename": "a.txt", "code": "x" * 60001, "instructions": "Fix it."}, DESKTOP),
    ("/api/rewrite", {"filename": "a.txt", "code": "x", "instructions": "i" * 2001}, DESKTOP),
    ("/api/rewrite", {"filename": "a" * 241, "code": "x", "instructions": "Fix it."}, DESKTOP),
    ("/api/mcp", {"name": "ok", "command": "c" * 261}, DESKTOP),
    ("/api/mcp", {"name": "ok", "url": "https://example.com/" + "u" * 500}, DESKTOP),
    ("/api/mcp", {"name": "ok", "command": "npx", "args": ["x"] * 25}, DESKTOP),
    ("/api/skills", {"name": "ok", "content": "x" * 60001}, DESKTOP),
    ("PUT", "/api/onboarding", {"name": "n" * 61}, DESKTOP),
    ("PUT", "/api/routing/code", {"primary": "p" * 33}, DESKTOP),
    ("PUT", "/api/providers/openai", {"api_key": "k" * 4097}, DESKTOP),
)


@pytest.mark.parametrize(("path", "payload", "headers"), [case[:3] for case in INPUT_CAP_CASES if len(case) == 3])
def test_input_size_caps_reject_oversized_fields(client, path, payload, headers):
    response = client.post(path, json=payload, headers=headers)
    assert response.status_code == 422, (path, response.status_code, response.text[:200])


@pytest.mark.parametrize(
    ("method", "path", "payload", "headers"),
    [case for case in INPUT_CAP_CASES if len(case) == 4],
)
def test_put_input_size_caps_reject_oversized_fields(client, method, path, payload, headers):
    response = client.request(method, path, json=payload, headers=headers)
    assert response.status_code == 422, (path, response.status_code, response.text[:200])


def test_put_endpoint_size_caps_reject_oversized_fields(client):
    memory = client.put("/api/memory", json={"content": "x" * 20001})
    assert memory.status_code == 422
    ollama = client.put("/api/ollama", json={"model": "m" * 101})
    assert ollama.status_code == 422


# ---- Path traversal and download headers ------------------------------------


def test_static_file_helpers_reject_paths_outside_web_root(client):
    for parts in (("..", "backend", "server.py"), ("vendor", "..", "..", "server.py"), ("vendor", "../server.py")):
        with pytest.raises(HTTPException) as caught:
            server._web_file(*parts)
        assert caught.value.status_code == 404
    with pytest.raises(HTTPException) as caught:
        server._vendor_script("../server.py")
    assert caught.value.status_code == 404
    for path in (
        "/vendor/..%2Fserver.py",
        "/vendor/%2e%2e/%2e%2e/server.py",
        "/vendor/..%5Cserver.py",
        "/..%2Fbackend/server.py",
        "/icon-192.png/../../../backend/server.py",
        "/vendor/does-not-exist.js",
    ):
        response = client.get(path)
        assert response.status_code in (400, 404), (path, response.status_code)
        assert "def api_health" not in response.text
    assert client.get("/vendor/STLLoader.js").status_code == 200


def test_download_name_and_header_sanitization():
    assert server._safe_download_name("../../etc/passwd") == "passwd"
    assert server._safe_download_name("..\\..\\secret.txt") == "secret.txt"
    assert server._safe_download_name("..", "fallback.bin") == "fallback.bin"
    assert server._safe_download_name("a..b.txt", "fallback.bin") == "fallback.bin"
    assert server._safe_download_name('evil"\r\nX-Injected: 1', "fallback.bin") == "evilX-Injected: 1"
    assert server._safe_download_name("\u62a5\u544a.html", "fallback.bin") == "html"
    assert server._safe_download_name("\u6587\u6863", "fallback.bin") == "fallback.bin"
    unicode_headers = server._attachment_headers("\u62a5\u544a.html", "gemini")
    assert unicode_headers["Content-Disposition"] == 'attachment; filename="html"'
    unicode_headers["Content-Disposition"].encode("latin-1")
    headers = server._attachment_headers('../../evil"\r\nX-Injected: 1', "gemini")
    disposition = headers["Content-Disposition"]
    assert disposition.startswith('attachment; filename="')
    assert ".." not in disposition and "/" not in disposition and "\\" not in disposition
    assert "\r" not in disposition and "\n" not in disposition
    assert disposition.count('"') == 2


def test_artifact_and_attachment_lookups_reject_traversal_and_sanitize_headers(client):
    with server._CHAT_LOCK:
        server._CHAT_JOBS["job-path"] = {"id": "job-path", "status": "done"}
        server._CHAT_ARTIFACTS["job-path"] = [
            {"name": "../../notes/safe.txt", "mime": "text/plain", "data": b"safe"}
        ]
    try:
        download = client.get("/api/chat/job-path/artifacts/0")
        assert download.status_code == 200
        assert download.content == b"safe"
        assert "attachment" in download.headers["content-disposition"]
        assert download.headers["content-disposition"].endswith('filename="safe.txt"')
        assert download.headers["x-content-type-options"] == "nosniff"
        for path in (
            "/api/chat/job-path/artifacts/1",
            "/api/chat/job-path/artifacts/-1",
            "/api/chat/..%2F..%2Fetc/artifacts/0",
            "/api/chat/%2e%2e/artifacts/0",
            "/api/chat/job-path/artifacts/..%2F..%2Fetc%2Fpasswd",
        ):
            response = client.get(path)
            assert response.status_code in (404, 422), (path, response.status_code)
        for path in (
            "/api/attachments/..%2F..%2Fetc%2Fpasswd",
            "/api/attachments/%2e%2e%2fsecret",
            "/api/attachments/../../etc/passwd",
        ):
            response = client.get(path)
            assert response.status_code == 404, (path, response.status_code)
    finally:
        with server._CHAT_LOCK:
            server._CHAT_JOBS.pop("job-path", None)
            server._CHAT_ARTIFACTS.pop("job-path", None)


def test_attachment_filename_is_stripped_to_basename(client):
    from tests.test_attachments import upload

    response = upload(client, "../../secret.txt", b"hello", "text/plain")
    assert response.status_code == 201
    assert response.json()["name"] == "secret.txt"


# ---- Website rewriter endpoint ---------------------------------------------


def test_rewrite_requires_desktop_mode(client):
    response = client.post(
        "/api/rewrite",
        json={"filename": "index.html", "code": "<h1>Hello</h1>", "instructions": "Say Hi."},
    )
    assert response.status_code == 403
    assert "desktop mode" in response.json()["detail"]


def test_rewrite_uses_code_route_and_strips_markdown_fence(client, monkeypatch):
    calls = []

    async def fake_execute(message, mode, category=None, attachment_context=""):
        calls.append({"message": message, "mode": mode, "category": category})
        return server.RouteOutcome(
            {"markdown": "```html\n<!doctype html>\n<h1>Hi</h1>\n```"},
            [],
            "ollama",
            "OLLAMA",
            "CODE · OLLAMA",
        )

    monkeypatch.setattr(server, "_execute_chat", fake_execute)
    response = client.post(
        "/api/rewrite",
        json={
            "filename": "../../site/index.html",
            "code": "<h1>Hello</h1>",
            "instructions": "Change the greeting to Hi.",
        },
        headers=DESKTOP,
    )
    assert response.status_code == 200
    data = response.json()
    assert data["code"] == "<!doctype html>\n<h1>Hi</h1>\n"
    assert data["filename"] == "index.html"
    assert data["provider"] == "ollama"
    assert data["badge"] == "OLLAMA"
    assert data["category"] == "code"
    assert data["mode"] == "desktop"
    assert len(calls) == 1
    assert calls[0]["mode"] == "desktop"
    assert calls[0]["category"] == "code"
    assert "Change the greeting to Hi." in calls[0]["message"]
    assert "<h1>Hello</h1>" in calls[0]["message"]
    assert "File name: index.html" in calls[0]["message"]
    assert "../" not in calls[0]["message"]


def test_rewrite_validation_and_failure_modes(client, monkeypatch):
    valid = {"filename": "app.js", "code": "console.log('a')", "instructions": "Use a const."}
    bad_payloads = (
        {**valid, "instructions": "   "},
        {**valid, "instructions": "i" * 2001},
        {**valid, "code": "   \n  "},
        {**valid, "code": "x" * 60001},
        {**valid, "filename": "   "},
        {**valid, "extra": True},
        {"code": valid["code"], "instructions": valid["instructions"]},
        {"filename": valid["filename"], "instructions": valid["instructions"]},
        {"filename": valid["filename"], "code": valid["code"]},
    )
    for payload in bad_payloads:
        response = client.post("/api/rewrite", json=payload, headers=DESKTOP)
        assert response.status_code == 422, payload

    async def empty_execute(*args, **kwargs):
        return server.RouteOutcome({"markdown": "   "}, [], "ollama", "OLLAMA")

    monkeypatch.setattr(server, "_execute_chat", empty_execute)
    empty = client.post("/api/rewrite", json=valid, headers=DESKTOP)
    assert empty.status_code == 502
    assert "empty rewrite" in empty.json()["detail"]

    async def unavailable_execute(*args, **kwargs):
        raise local_ai.AIUnavailable("Ollama is offline.")

    monkeypatch.setattr(server, "_execute_chat", unavailable_execute)
    unavailable = client.post("/api/rewrite", json=valid, headers=DESKTOP)
    assert unavailable.status_code == 503
    assert "Ollama is offline." in unavailable.json()["detail"]


def test_rewrite_is_wired_in_desktop_client_and_documented():
    desktop_js = (ROOT / "desktop" / "src" / "main.js").read_text(encoding="utf-8")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert '"/api/rewrite"' in desktop_js
    assert "Website rewriter" in desktop_js
    assert "POST /api/rewrite" in readme or "`POST` | `/api/rewrite`" in readme
    assert "Website rewriter" in readme


# ---- Secret and hostname scan ----------------------------------------------


SECRET_PATTERNS = (
    r"\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}",
    r"\bAIza[0-9A-Za-z_-]{30,}",
    r"\bgh[pousr]_[A-Za-z0-9]{30,}",
    r"\bgithub_pat_[A-Za-z0-9_]{20,}",
    r"\bxox[baprs]-[A-Za-z0-9-]{10,}",
    r"\bAKIA[0-9A-Z]{16}\b",
    r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----",
)
ALLOWED_HOSTS = {
    "127.0.0.1",
    "localhost",
    "ipc.localhost",
    "asset.localhost",
    "aistudio.google.com",
    "api.anthropic.com",
    "api.openai.com",
    "api.perplexity.ai",
    "api.unsplash.com",
    "api.x.ai",
    "cdn.jsdelivr.net",
    "chatgpt.com",
    "claude.ai",
    "commons.wikimedia.org",
    "console.anthropic.com",
    "console.x.ai",
    "copilot.microsoft.com",
    "api.github.com",
    "docs.github.com",
    "example.com",
    "fonts.googleapis.com",
    "fonts.gstatic.com",
    "gemini.google.com",
    "generativelanguage.googleapis.com",
    "github.com",
    "grok.com",
    "mcp.example.com",
    "platform.openai.com",
    "raw.githubusercontent.com",
    "registry.npmjs.org",
    "schema.tauri.app",
    "schemas.openxmlformats.org",
    "unpkg.com",
    "www.npmjs.com",
    "www.perplexity.ai",
    "www.w3.org",
    "${host}",
    "${raw}",
    "*",
    "&lt;lan-ip&gt;",
}


def _production_files() -> list[Path]:
    files = [path for path in (ROOT / "backend").glob("*.py")]
    files += [
        ROOT / "web" / "index.html",
        ROOT / "web" / "sw.js",
        ROOT / "web" / "manifest.json",
        ROOT / "desktop" / "index.html",
        ROOT / "desktop" / "quick.html",
        ROOT / "desktop" / "src" / "main.js",
        ROOT / "desktop" / "src" / "quick.js",
        ROOT / "desktop" / "src" / "quick.css",
        *sorted((ROOT / "desktop" / "src" / "styles.css").glob("*")),
        ROOT / "desktop" / "src-tauri" / "tauri.conf.json",
        ROOT / "desktop" / "src-tauri" / "capabilities" / "default.json",
        *sorted((ROOT / "desktop" / "src-tauri" / "src").glob("*.rs")),
    ]
    return [path for path in files if path.is_file()]


def test_no_hardcoded_secrets_or_unapproved_hosts_in_production_source():
    for path in _production_files():
        text = path.read_text(encoding="utf-8")
        rel = path.relative_to(ROOT)
        for pattern in SECRET_PATTERNS:
            match = re.search(pattern, text)
            assert match is None, f"{rel}: possible hardcoded secret {match.group(0)[:8]!r}..."
        for match in re.finditer(r"https?://[^\s\"'<>`)]+", text):
            url = match.group(0).rstrip(".,;\\")
            host = (urlsplit(url).hostname or "").lower()
            assert host in ALLOWED_HOSTS, f"{rel}: unapproved hardcoded host {host!r} in {url!r}"
            assert not host.startswith(("192.168.", "10.", "172.16.", "172.17.", "172.18.", "172.19.")), rel
            assert not host.endswith((".ts.net", ".ngrok.io", ".ngrok-free.app", ".trycloudflare.com")), rel


# ---- Safe error handling, validation redaction, and symlink containment ------


def test_unhandled_errors_return_safe_json_with_lan_cors(client, monkeypatch):
    def explode():
        raise RuntimeError("secret failure at /home/alice/private/proxima_history.db")

    monkeypatch.setattr(server, "_memory_payload", explode)
    origin = "http://192.168.1.20:8000"
    response = client.get("/api/memory", headers={"Origin": origin})
    assert response.status_code == 500
    assert response.headers.get("content-type", "").startswith("application/json")
    assert response.headers.get("access-control-allow-origin") == origin
    assert response.headers.get("cache-control") == "no-store"
    assert response.headers.get("x-content-type-options") == "nosniff"
    assert response.json() == {"detail": "Internal server error."}
    assert "/home/alice" not in response.text and "proxima_history.db" not in response.text


def test_validation_errors_do_not_echo_request_values_and_keep_cors(client):
    origin = "http://10.0.0.42:8000"
    secret_input = "TOP-SECRET-INPUT-123 " * 20
    response = client.post("/api/study", json={"topic": secret_input}, headers={"Origin": origin})
    assert response.status_code == 422
    assert response.headers.get("access-control-allow-origin") == origin
    assert response.headers.get("cache-control") == "no-store"
    assert response.headers.get("x-content-type-options") == "nosniff"
    assert "TOP-SECRET-INPUT-123" not in response.text
    details = response.json()["detail"]
    assert isinstance(details, list) and details
    assert all(set(item) == {"loc", "msg", "type"} for item in details)
    assert any("string_too_long" == item["type"] for item in details)

    malformed = client.post(
        "/api/study",
        content=b'{"topic": "cut off',
        headers={"Content-Type": "application/json", "Origin": origin},
    )
    assert malformed.status_code == 422
    assert malformed.headers.get("access-control-allow-origin") == origin
    assert isinstance(malformed.json()["detail"], list)
    assert "cut off" not in malformed.text


def test_web_file_blocks_symlinks_and_null_bytes_with_is_relative_to(tmp_path, monkeypatch):
    web = tmp_path / "web"
    web.mkdir()
    (web / "ok.txt").write_text("safe", encoding="utf-8")
    outside = tmp_path / "outside.txt"
    outside.write_text("private", encoding="utf-8")
    try:
        (web / "escape.txt").symlink_to(outside)
    except (OSError, NotImplementedError):
        (web / "escape.txt").unlink(missing_ok=True)
    monkeypatch.setattr(server, "WEB_DIR", web)
    assert server._web_file("ok.txt") == (web / "ok.txt").resolve()
    for parts in (("..", "outside.txt"), ("ok.txt\x00.png",)):
        with pytest.raises(HTTPException) as caught:
            server._web_file(*parts)
        assert caught.value.status_code == 404, parts
    if not (web / "escape.txt").is_symlink():
        pytest.skip("Symlinks are not supported on this platform")
    with pytest.raises(HTTPException) as caught:
        server._web_file("escape.txt")
    assert caught.value.status_code == 404


def test_add_skill_rejects_symlink_folder_and_target_escapes(client, tmp_path, monkeypatch):
    skills = tmp_path / "skills"
    skills.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    try:
        (skills / "evil").symlink_to(outside, target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("Symlinks are not supported on this platform")
    monkeypatch.setenv("PROXIMA_SKILLS_DIR", str(skills))
    monkeypatch.setenv("PROXIMA_SETTINGS_FILE", str(tmp_path / "settings.json"))

    folder_escape = client.post(
        "/api/skills",
        json={"name": "evil", "content": "# Evil\nWrite outside."},
        headers=DESKTOP,
    )
    assert folder_escape.status_code == 422
    assert "inside the skills folder" in folder_escape.json()["detail"]
    assert not (outside / "SKILL.md").exists()

    safe = skills / "safe"
    safe.mkdir()
    external_file = tmp_path / "external-skill.md"
    external_file.write_text("keep this file unchanged", encoding="utf-8")
    (safe / "SKILL.md").symlink_to(external_file)
    target_escape = client.post(
        "/api/skills",
        json={"name": "safe", "content": "# Safe\nOverwrite attempt.", "overwrite": True},
        headers=DESKTOP,
    )
    assert target_escape.status_code == 422
    assert "inside the skills folder" in target_escape.json()["detail"]
    assert external_file.read_text(encoding="utf-8") == "keep this file unchanged"


def test_skill_add_still_writes_normal_inside_folder(client, tmp_path, monkeypatch):
    skills = tmp_path / "skills"
    skills.mkdir()
    monkeypatch.setenv("PROXIMA_SKILLS_DIR", str(skills))
    monkeypatch.setenv("PROXIMA_SETTINGS_FILE", str(tmp_path / "settings.json"))
    ok = client.post(
        "/api/skills",
        json={"name": "inside", "content": "# Inside\nNormal skill."},
        headers=DESKTOP,
    )
    assert ok.status_code == 201
    assert (skills / "inside" / "SKILL.md").is_file()


def test_symlinked_skills_outside_root_are_ignored_for_reads_and_context(client, tmp_path, monkeypatch):
    skills = tmp_path / "skills"
    alpha = skills / "alpha"
    alpha.mkdir(parents=True)
    (alpha / "SKILL.md").write_text(
        "---\nname: alpha\ndescription: Safe skill\n---\n# Alpha\nSAFE_PLAYBOOK\n",
        encoding="utf-8",
    )
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "SKILL.md").write_text(
        "---\nname: evil\ndescription: Escaped folder\n---\n# Evil\nLEAKED_FOLDER\n",
        encoding="utf-8",
    )
    try:
        (skills / "evil").symlink_to(outside, target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("Symlinks are not supported on this platform")
    beta = skills / "beta"
    beta.mkdir()
    external = tmp_path / "outside-file.md"
    external.write_text("---\nname: beta\ndescription: Escaped file\n---\n# Beta\nLEAKED_FILE\n", encoding="utf-8")
    (beta / "SKILL.md").symlink_to(external)

    agents = tmp_path / "AGENTS.md"
    agents.write_text("# Rules\n\nTest rules.\n", encoding="utf-8")
    mcp = tmp_path / "mcp.json"
    mcp.write_text('{"mcpServers": {}}', encoding="utf-8")
    monkeypatch.setenv("PROXIMA_SKILLS_DIR", str(skills))
    monkeypatch.setenv("PROXIMA_SETTINGS_FILE", str(tmp_path / "settings.json"))
    monkeypatch.setenv("PROXIMA_AGENTS_FILE", str(agents))
    monkeypatch.setenv("PROXIMA_MCP_FILE", str(mcp))

    listed = client.get("/api/skills", headers=DESKTOP)
    assert listed.status_code == 200
    assert [item["name"] for item in listed.json()["skills"]] == ["alpha"]
    assert listed.json()["count"] == 1 and listed.json()["enabled"] == 1
    assert client.put("/api/skills/evil", json={"enabled": False}, headers=DESKTOP).status_code == 404
    assert client.put("/api/skills/beta", json={"enabled": False}, headers=DESKTOP).status_code == 404

    assert [item.name for item in ai_context.skill_index(include_disabled=True)] == ["alpha"]
    assert ai_context.known_skill("evil") is False
    assert ai_context.known_skill("beta") is False
    for name in ("evil", "beta"):
        context = ai_context.build_context(f"use {name}", skill=name)
        assert "LEAKED_FOLDER" not in context.system
        assert "LEAKED_FILE" not in context.system
        with pytest.raises(local_ai.AIError):
            local_ai.load_skill(name)
    safe_context = ai_context.build_context("use alpha", skill="alpha")
    assert "SAFE_PLAYBOOK" in safe_context.system
    assert "SAFE_PLAYBOOK" in local_ai.load_skill("alpha")
