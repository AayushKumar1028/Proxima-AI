"""Per-device privacy, localhost-only host login, and read-only host library."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import playwright_pool
import remote_links
import server
from conftest import DESKTOP, install_ai, wait_for_job

ROOT = Path(__file__).resolve().parents[2]
GEMINI_KEY = "AIzaTEST-library-secret-key-1234567890"
GITHUB_TOKEN = "github_pat_TEST_library_secret_1234567890"
OPENAI_KEY = "sk-test-library-secret-key-0987654321"


@pytest.fixture()
def host_setup(client, tmp_path, monkeypatch):
    skills = tmp_path / "skills"
    alpha = skills / "alpha"
    alpha.mkdir(parents=True)
    alpha_text = "---\nname: alpha\ndescription: Alpha playbook\n---\n# Alpha\nUse alpha.\n"
    (alpha / "SKILL.md").write_text(alpha_text, encoding="utf-8")
    beta = skills / "beta"
    beta.mkdir(parents=True)
    (beta / "SKILL.md").write_text("# Beta\n\nBeta body.\n", encoding="utf-8")
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "SKILL.md").write_text("# Evil\nOutside.\n", encoding="utf-8")
    try:
        (skills / "evil").symlink_to(outside, target_is_directory=True)
    except (OSError, NotImplementedError):
        pass
    mcp = tmp_path / "mcp.json"
    mcp_text = json.dumps(
        {
            "mcpServers": {
                "playwright": {
                    "command": "npx",
                    "args": ["-y", "@playwright/mcp@latest"],
                    "env": {"SAFE_FLAG": "1"},
                },
                "github": {
                    "command": "npx",
                    "args": ["-y", "github-mcp", "--token", GITHUB_TOKEN, f"--api-key={OPENAI_KEY}"],
                    "env": {"GITHUB_TOKEN": GITHUB_TOKEN, "SAFE_FLAG": "1"},
                    "headers": {"Authorization": f"Bearer {GITHUB_TOKEN}", "X-Safe": "plain-value"},
                    "apiKey": OPENAI_KEY,
                },
                "remote": {
                    "url": f"https://mcp.example.com/sse?api_key={OPENAI_KEY}&x=1#frag",
                    "headers": {"Authorization": f"Bearer {GITHUB_TOKEN}"},
                },
                "leaky": {
                    "command": "npx",
                    "args": [
                        "-y",
                        "leaky-mcp",
                        "--header",
                        "X-API-Key: plainsecretvalue123",
                        "--env",
                        "GITHUB_TOKEN=abc123secret",
                        "--oauth-client-secret",
                        "shhsecret",
                        "--token",
                        "flagtoken123",
                        "-H",
                        "Cookie: session=topsecretcookie",
                        "-e",
                        "SECRET_FLAG=envsecret",
                        "GITHUB_TOKEN=assignsecret",
                        "X-API-Key: colonsecret",
                        "--api-key=inlinekeysecret",
                    ],
                },
            }
        },
        indent=2,
    )
    mcp.write_text(mcp_text, encoding="utf-8")
    agents = tmp_path / "AGENTS.md"
    agents.write_text("# Rules\n\nProject rules for tests.\n", encoding="utf-8")
    settings = tmp_path / "settings.json"
    monkeypatch.setenv("PROXIMA_SKILLS_DIR", str(skills))
    monkeypatch.setenv("PROXIMA_AGENTS_FILE", str(agents))
    monkeypatch.setenv("PROXIMA_MCP_FILE", str(mcp))
    monkeypatch.setenv("PROXIMA_SETTINGS_FILE", str(settings))
    monkeypatch.setenv("PROXIMA_BROWSER_PROFILE_DIR", str(tmp_path / "browser_profile"))
    return {
        "skills": skills,
        "alpha_text": alpha_text,
        "mcp": mcp,
        "mcp_text": mcp_text,
        "settings": settings,
    }


def _remote_client() -> TestClient:
    return TestClient(server.app, client=("192.168.1.50", 5555))


# ---- Localhost-only provider browser login ----------------------------------


def test_provider_login_rejects_remote_lan_clients(monkeypatch):
    called: list[str] = []

    async def fake_login(worker_id: str):
        called.append(worker_id)
        return {"ok": True, "session_saved": True}

    monkeypatch.setattr(playwright_pool, "login_and_save_session", fake_login)
    with _remote_client() as remote:
        for path in (
            "/api/providers/gemini/login",
            "/api/providers/claude/login",
            "/api/providers/openai/login",
            "/api/providers/copilot/login",
            "/api/workers/gemini/login",
        ):
            with_header = remote.post(path, headers=DESKTOP)
            assert with_header.status_code == 403, (path, with_header.text)
            detail = with_header.json()["detail"]
            assert "Sign In on This Device" in detail
            assert "localhost" in detail.lower()
            without_header = remote.post(path)
            assert without_header.status_code == 403, (path, without_header.text)
            assert "Sign In on This Device" in without_header.json()["detail"]
    assert called == []


def test_provider_login_is_allowed_only_for_localhost(monkeypatch):
    called: list[str] = []

    async def fake_login(worker_id: str):
        called.append(worker_id)
        return {
            "ok": True,
            "provider": worker_id,
            "session_saved": True,
            "message": "saved locally",
            "status": playwright_pool.worker_status(),
        }

    monkeypatch.setattr(playwright_pool, "login_and_save_session", fake_login)
    with TestClient(server.app, client=("127.0.0.1", 5100)) as local:
        gemini = local.post("/api/providers/gemini/login", headers=DESKTOP)
        assert gemini.status_code == 200, gemini.text
        assert gemini.json()["provider"] == "gemini"
        openai = local.post("/api/providers/openai/login", headers=DESKTOP)
        assert openai.status_code == 200, openai.text
        assert openai.json()["provider"] == "openai"
        worker = local.post("/api/workers/gemini/login", headers=DESKTOP)
        assert worker.status_code == 200, worker.text
        unknown = local.post("/api/providers/nope/login", headers=DESKTOP)
        assert unknown.status_code == 404
        grok_local_only = local.post("/api/providers/grok/login", headers=DESKTOP)
        assert grok_local_only.status_code == 404
        assert "local on-device sign-in" in grok_local_only.json()["detail"]
    assert called == ["gemini", "chatgpt", "gemini"]


# ---- Read-only host library --------------------------------------------------


def test_skills_library_lists_preview_and_full_item(client, host_setup):
    listed = client.get("/api/skills/library")
    assert listed.status_code == 200
    data = listed.json()
    assert data["read_only"] is True
    assert data["count"] == 2
    items = {item["name"]: item for item in data["skills"]}
    assert set(items) == {"alpha", "beta"}
    assert items["alpha"]["description"] == "Alpha playbook"
    assert items["alpha"]["size"] == len(host_setup["alpha_text"].encode("utf-8"))
    assert "Alpha playbook" in items["alpha"]["preview"]
    assert "Use alpha." in items["alpha"]["preview"]
    assert "content" not in items["alpha"]

    full = client.get("/api/skills/library/alpha")
    assert full.status_code == 200
    body = full.json()
    assert body["read_only"] is True and body["name"] == "alpha"
    assert body["content"] == host_setup["alpha_text"]
    assert client.get("/api/skills/library/evil").status_code == 404
    assert client.get("/api/skills/library/missing").status_code == 404
    assert client.get("/api/skills/library/Bad_Name").status_code == 422
    assert client.get("/api/skills/library/..%2Foutside").status_code in {404, 422}


def test_mcp_library_redacts_env_headers_and_url_secrets(client, host_setup):
    listed = client.get("/api/mcp/library")
    assert listed.status_code == 200
    raw = listed.text
    for secret in (
        GEMINI_KEY,
        GITHUB_TOKEN,
        OPENAI_KEY,
        "plain-value",
        "\"1\"",
        "plainsecretvalue123",
        "abc123secret",
        "shhsecret",
        "flagtoken123",
        "topsecretcookie",
        "envsecret",
        "assignsecret",
        "colonsecret",
        "inlinekeysecret",
    ):
        assert secret not in raw, secret
    data = listed.json()
    assert data["read_only"] is True and data["count"] == 4
    assert data["servers"] == data["plugins"]
    servers = {item["name"]: item for item in data["servers"]}
    github = servers["github"]
    assert github["command"] == "npx"
    assert github["args"][:4] == ["-y", "github-mcp", "--token", "[redacted]"]
    assert github["args"][4] == "--api-key=[redacted]"
    assert github["env_keys"] == ["GITHUB_TOKEN", "SAFE_FLAG"]
    assert github["header_keys"] == ["Authorization", "X-Safe"]
    assert github["secrets_redacted"] is True
    assert "env" not in github and "headers" not in github and "apiKey" not in github
    remote = servers["remote"]
    assert remote["url"] == "https://mcp.example.com/sse"
    assert "api_key" not in remote["url"] and "frag" not in remote["url"]
    assert remote["secrets_redacted"] is True
    playwright = servers["playwright"]
    assert playwright["args"] == ["-y", "@playwright/mcp@latest"]
    assert playwright["env_keys"] == ["SAFE_FLAG"]
    leaky = servers["leaky"]
    assert leaky["args"] == [
        "-y",
        "leaky-mcp",
        "--header",
        "[redacted]",
        "--env",
        "[redacted]",
        "--oauth-client-secret",
        "[redacted]",
        "--token",
        "[redacted]",
        "-H",
        "[redacted]",
        "-e",
        "[redacted]",
        "GITHUB_TOKEN=[redacted]",
        "X-API-Key: [redacted]",
        "--api-key=[redacted]",
    ]
    assert leaky["secrets_redacted"] is True

    # A remote LAN client can read the shelf, but it cannot change it.
    with _remote_client() as remote_client:
        remote_listed = remote_client.get("/api/mcp/library")
        assert remote_listed.status_code == 200
        assert OPENAI_KEY not in remote_listed.text


def test_remote_clients_cannot_mutate_host_agents_or_onboarding(client, host_setup):
    before_mcp = host_setup["mcp"].read_bytes()
    before_skill = (host_setup["skills"] / "alpha" / "SKILL.md").read_bytes()
    with _remote_client() as remote:
        requests = (
            ("post", "/api/skills", {"name": "remote-new", "content": "# Remote\nBad."}),
            ("put", "/api/skills/alpha", {"enabled": False}),
            ("post", "/api/mcp", {"name": "remote-mcp", "command": "npx"}),
            ("put", "/api/mcp/playwright", {"enabled": False}),
            ("put", "/api/onboarding", {"name": "Intruder", "completed": True}),
        )
        for method, path, payload in requests:
            response = getattr(remote, method)(path, json=payload, headers=DESKTOP)
            assert response.status_code == 403, (method, path, response.text)
            assert "read-only" in response.json()["detail"].lower() or "stay on this device" in response.json()["detail"].lower()
        # Invalid payloads from remote clients still get the local-only 403,
        # never 422/500 and never a write.
        invalid_payloads = (
            ("post", "/api/skills", {"name": "Bad Name!", "content": ""}),
            ("put", "/api/skills/alpha", {"enabled": "not-a-bool", "extra": True}),
            ("post", "/api/mcp", {"name": "bad name", "command": ""}),
            ("put", "/api/mcp/playwright", {"unexpected": True}),
            ("put", "/api/onboarding", {"name": "x" * 200}),
        )
        for method, path, payload in invalid_payloads:
            response = getattr(remote, method)(path, json=payload, headers=DESKTOP)
            assert response.status_code == 403, (method, path, response.text)
        assert remote.put("/api/onboarding", json={"name": "x" * 200}).status_code == 403
        assert remote.get("/api/onboarding", headers=DESKTOP).status_code == 403
        assert remote.delete("/api/skills/alpha", headers=DESKTOP).status_code == 405
        assert remote.delete("/api/mcp/playwright", headers=DESKTOP).status_code == 405
    assert host_setup["mcp"].read_bytes() == before_mcp
    assert (host_setup["skills"] / "alpha" / "SKILL.md").read_bytes() == before_skill
    assert not (host_setup["skills"] / "remote-new").exists()
    assert not host_setup["settings"].exists()
    # Localhost writes still work for the host owner.
    local = client.put("/api/skills/alpha", json={"enabled": False}, headers=DESKTOP)
    assert local.status_code == 200
    assert json.loads(host_setup["settings"].read_text(encoding="utf-8"))["disabled_skills"] == ["alpha"]


# ---- Link validation helper --------------------------------------------------


@pytest.mark.parametrize(
    ("source", "expected"),
    [
        (
            "https://raw.githubusercontent.com/owner/repo/main/SKILL.md",
            "https://raw.githubusercontent.com/owner/repo/main/SKILL.md",
        ),
        (
            "https://github.com/owner/repo/blob/main/skills/foo/SKILL.md",
            "https://raw.githubusercontent.com/owner/repo/main/skills/foo/SKILL.md",
        ),
        (
            "https://github.com/owner/repo",
            "https://raw.githubusercontent.com/owner/repo/HEAD/SKILL.md",
        ),
        (
            "https://github.com/owner/repo/",
            "https://raw.githubusercontent.com/owner/repo/HEAD/SKILL.md",
        ),
        (
            "https://github.com/owner/repo/tree/main/docs",
            "https://raw.githubusercontent.com/owner/repo/main/docs/SKILL.md",
        ),
        (
            "https://example.com/path/SKILL.md",
            "https://example.com/path/SKILL.md",
        ),
    ],
)
def test_skill_url_normalization_and_github_conversion(source, expected):
    assert remote_links.normalize_skill_source_url(source) == expected


@pytest.mark.parametrize(
    "source",
    [
        "",
        "http://example.com/SKILL.md",
        "ftp://example.com/SKILL.md",
        "https://user:pass@example.com/SKILL.md",
        "https://example.com/SKILL.md?token=1",
        "https://example.com/SKILL.md#part",
        "https://example.com/not-markdown.txt",
        "https://example.com/../secret/SKILL.md",
        "https://example.com/%2e%2e/secret/SKILL.md",
        "https://example.com/a%2f..%2fSKILL.md",
        "https://example.com/a%5cSKILL.md",
        "https://example.com/SKILL.md\x00",
        "https://localhost/SKILL.md",
        "https://127.0.0.1/SKILL.md",
        "https://10.0.0.5/SKILL.md",
        "https://192.168.1.20/SKILL.md",
        "https://printer.local/SKILL.md",
        "https://example.com:8443/SKILL.md",
        "https://github.com/owner",
        "https://github.com/owner/repo/blob/main/README.txt",
        "https://github.com/owner/repo/blob/main/../SKILL.md",
        "https://github.com/owner/repo/blob/main/%2e%2e/SKILL.md",
        "https://github.com/owner/repo/raw/main/SKILL.md",
        "https://github.com/bad..owner/repo/blob/main/SKILL.md",
        "https://github.com/owner/repo/tree/main/../x",
        "not-a-url",
        "https://",
    ],
)
def test_skill_url_rejects_unsafe_or_invalid_links(source):
    with pytest.raises(remote_links.SkillLinkError):
        remote_links.normalize_skill_source_url(source)


def test_validate_skill_content_rules():
    assert remote_links.validate_skill_content("# Hi\r\nBody") == "# Hi\nBody\n"
    for bad in (
        "",
        "   \n",
        "<!DOCTYPE html><html><body>Login</body></html>",
        "# Bad\x00Body",
        "x" * (remote_links.MAX_REMOTE_SKILL_BYTES + 1),
    ):
        with pytest.raises(remote_links.SkillLinkError):
            remote_links.validate_skill_content(bad)


def test_fetch_skill_from_url_enforces_caps_redirects_and_content_type():
    body = "# Remote Skill\n\nFollow these steps.\n"

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url.endswith("/ok/SKILL.md"):
            return httpx.Response(200, text=body, headers={"content-type": "text/markdown"})
        if url.endswith("/redir/SKILL.md"):
            return httpx.Response(302, headers={"location": "https://raw.githubusercontent.com/o/r/main/SKILL.md"})
        if url.endswith("/bad-redir/SKILL.md"):
            return httpx.Response(302, headers={"location": "http://example.com/SKILL.md"})
        if url.endswith("/html/SKILL.md"):
            return httpx.Response(200, text="<!DOCTYPE html><html></html>", headers={"content-type": "text/html"})
        if url.endswith("/big-header/SKILL.md"):
            return httpx.Response(200, text="small", headers={"content-length": str(remote_links.MAX_REMOTE_SKILL_BYTES + 10)})
        if url.endswith("/big-stream/SKILL.md"):
            return httpx.Response(200, content=b"x" * (remote_links.MAX_REMOTE_SKILL_BYTES + 10))
        if url.endswith("/missing/SKILL.md"):
            return httpx.Response(404, text="nope")
        if url.endswith("/loop/SKILL.md"):
            return httpx.Response(302, headers={"location": "https://example.com/loop/SKILL.md"})
        if url == "https://raw.githubusercontent.com/o/r/main/SKILL.md":
            return httpx.Response(200, text="# Raw\nOK\n", headers={"content-type": "text/plain"})
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)

    ok = asyncio.run(remote_links.fetch_skill_from_url("https://example.com/ok/SKILL.md", transport=transport))
    assert ok == body
    redirected = asyncio.run(
        remote_links.fetch_skill_from_url("https://example.com/redir/SKILL.md", transport=transport)
    )
    assert redirected == "# Raw\nOK\n"
    for source in (
        "https://example.com/bad-redir/SKILL.md",
        "https://example.com/html/SKILL.md",
        "https://example.com/big-header/SKILL.md",
        "https://example.com/big-stream/SKILL.md",
        "https://example.com/missing/SKILL.md",
        "https://example.com/loop/SKILL.md",
        "http://example.com/ok/SKILL.md",
    ):
        with pytest.raises(remote_links.SkillLinkError):
            asyncio.run(remote_links.fetch_skill_from_url(source, transport=transport))


# ---- Local skills sent as per-chat context ----------------------------------


def test_chat_accepts_local_skill_context_and_truncates(client, monkeypatch):
    calls = install_ai(monkeypatch, ("Reply with local skill.", "ollama"))
    response = client.post(
        "/api/chat",
        json={
            "message": "Use my local skill",
            "mode": "web",
            "local_skills": [
                {"name": "local-alpha", "content": "LOCAL_SKILL_MARKER\nFollow these steps."},
                {"name": "Bad Name", "content": "LOCAL_BAD_MARKER"},
            ],
        },
    )
    assert response.status_code == 202, response.text
    done = wait_for_job(client, response.json()["job_id"])
    assert done["status"] == "done", done
    assert calls, "AI worker was not called"
    system = calls[0]["system"]
    assert "<local_skills>" in system
    assert "LOCAL_SKILL_MARKER" in system
    assert "Follow these steps." in system
    assert "LOCAL_BAD_MARKER" not in system


def test_chat_local_skills_validation_and_limits(client):
    too_many = [{"name": f"skill-{i}", "content": "Body"} for i in range(13)]
    response = client.post("/api/chat", json={"message": "hi", "local_skills": too_many})
    assert response.status_code == 422
    assert "up to 12" in response.json()["detail"]
    for payload in (
        {"message": "hi", "local_skills": [{"name": "ok"}]},
        {"message": "hi", "local_skills": [{"name": "ok", "content": ""}]},
        {"message": "hi", "local_skills": [{"name": "ok", "content": "x", "extra": True}]},
        {"message": "hi", "local_skills": [{"name": "ok", "content": "x" * 60001}]},
    ):
        bad = client.post("/api/chat", json=payload)
        assert bad.status_code == 422, payload


def test_local_skills_reach_research_and_builder_chat_routes(monkeypatch):
    from types import SimpleNamespace

    seen: dict[str, str] = {}

    async def fake_orchestrate(message, **kwargs):
        seen["research"] = kwargs.get("extra_context", "")
        return SimpleNamespace(
            final="research done",
            draft="",
            qa={},
            badge="badge",
            route_badge="RESEARCH · PERPLEXITY",
            category="research",
            target="perplexity",
            provider="perplexity",
            model="",
            task_type="research",
        )

    monkeypatch.setattr(server.orchestrator, "orchestrate", fake_orchestrate)
    outcome = asyncio.run(
        server._execute_chat(
            "research home batteries",
            "desktop",
            category="research",
            local_skills_context="LOCAL_RESEARCH_MARKER",
        )
    )
    assert outcome.result["markdown"] == "research done"
    assert seen["research"] == "LOCAL_RESEARCH_MARKER"

    async def fake_builder(route, **kwargs):
        seen[route] = kwargs.get("local_skills_context", "")
        return server.RouteOutcome({"markdown": f"{route} ok"}, [], route, "badge")

    async def fake_study(topic, notes, count, mode, attachment_context="", local_skills_context=""):
        return await fake_builder("study", local_skills_context=local_skills_context)

    async def fake_pptx(topic, count, mode, theme=None, attachment_context="", local_skills_context=""):
        return await fake_builder("pptx", local_skills_context=local_skills_context)

    async def fake_model(prompt_text, mode, attachment_context="", local_skills_context=""):
        return await fake_builder("model", local_skills_context=local_skills_context)

    monkeypatch.setattr(server, "_execute_study", fake_study)
    monkeypatch.setattr(server, "_execute_pptx", fake_pptx)
    monkeypatch.setattr(server, "_execute_model", fake_model)

    plans = (
        {"route": "study", "params": {"topic": "t", "notes": "", "count": 1}},
        {"route": "pptx", "params": {"topic": "t", "slide_count": 1, "theme": None}},
        {"route": "model", "params": {"prompt": "a cube"}},
        {"route": "research", "params": {"query": "batteries"}},
    )
    for plan in plans:
        if plan["route"] == "research":
            seen["research"] = ""
        asyncio.run(
            server._execute_chat_route(plan, "desktop", local_skills_context="LOCAL_ROUTE_MARKER")
        )
    assert seen["research"] == "LOCAL_ROUTE_MARKER"
    assert seen["study"] == "LOCAL_ROUTE_MARKER"
    assert seen["pptx"] == "LOCAL_ROUTE_MARKER"
    assert seen["model"] == "LOCAL_ROUTE_MARKER"


def test_desktop_signed_updater_wiring_and_release_workflow():
    """Updater config, Rust/JS wiring, capabilities, workflow, and docs stay in sync."""
    tauri = json.loads((ROOT / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
    assert tauri["version"] == "1.5.0"
    assert tauri["bundle"]["createUpdaterArtifacts"] is True
    updater = tauri["plugins"]["updater"]
    assert updater["endpoints"] == [
        "https://github.com/AayushKumar1028/Proxima-AI/releases/latest/download/latest.json"
    ]
    assert isinstance(updater["pubkey"], str) and updater["pubkey"].strip()
    assert "dangerousInsecureTransportProtocol" not in updater

    package = json.loads((ROOT / "desktop" / "package.json").read_text(encoding="utf-8"))
    assert package["version"] == "1.5.0"
    for dependency in ("@tauri-apps/plugin-updater", "@tauri-apps/plugin-process"):
        assert dependency in package["dependencies"]
    cargo = (ROOT / "desktop" / "src-tauri" / "Cargo.toml").read_text(encoding="utf-8")
    assert 'tauri-plugin-updater = "2"' in cargo
    assert 'tauri-plugin-process = "2"' in cargo

    capability = json.loads(
        (ROOT / "desktop" / "src-tauri" / "capabilities" / "default.json").read_text(encoding="utf-8")
    )
    assert capability["windows"] == ["main", "quick-launch"]
    for permission in (
        "updater:default",
        "updater:allow-check",
        "updater:allow-download-and-install",
        "process:allow-restart",
    ):
        assert permission in capability["permissions"], permission

    rust = (ROOT / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
    assert "#[cfg(desktop)]" in rust
    assert "tauri_plugin_updater::Builder::new().build()" in rust
    assert "tauri_plugin_process::init()" in rust

    desktop_js = (ROOT / "desktop" / "src" / "main.js").read_text(encoding="utf-8")
    for marker in (
        '@tauri-apps/plugin-updater',
        '@tauri-apps/plugin-process',
        "@tauri-apps/api/app",
        "downloadAndInstall(",
        "await relaunch()",
        "checkForUpdates({ silent: true })",
        "Update & Restart",
        "Check for Updates",
    ):
        assert marker in desktop_js, marker
    desktop_html = (ROOT / "desktop" / "index.html").read_text(encoding="utf-8")
    for marker in (
        'id="settings-tab-about"',
        'data-settings-tab="about"',
        'id="settings-pane-about"',
        'id="about-current-version"',
        'id="about-check-updates"',
        'id="update-toast"',
        'id="update-current-version"',
        'id="update-new-version"',
        'id="update-toast-notes"',
        'id="update-install"',
        'id="update-later"',
    ):
        assert marker in desktop_html, marker
    desktop_css = (ROOT / "desktop" / "src" / "styles.css").read_text(encoding="utf-8")
    assert "#161616" in desktop_css and "#d97757" in desktop_css
    assert ".update-toast" in desktop_css and ".about-card" in desktop_css

    workflow = (ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    for marker in (
        '"v*.*.*"',
        "TAURI_SIGNING_PRIVATE_KEY",
        "TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
        "uploadUpdaterJson: true",
        "updaterJsonPreferNsis: true",
    ):
        assert marker in workflow, marker

    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "tauri signer generate" in readme
    assert "TAURI_SIGNING_PRIVATE_KEY" in readme
    assert "TAURI_SIGNING_PRIVATE_KEY_PASSWORD" in readme
    assert "v1.5.0" in readme and "latest.json" in readme
    assert "includeUpdaterJson" in readme and "uploadUpdaterJson" in readme
    assert "createUpdaterArtifacts" in readme


# ---- Desktop source guardrails ----------------------------------------------


def test_desktop_uses_local_appdata_login_and_host_library_markers():
    desktop_js = (ROOT / "desktop" / "src" / "main.js").read_text(encoding="utf-8")
    desktop_html = (ROOT / "desktop" / "index.html").read_text(encoding="utf-8")
    rust = (ROOT / "desktop" / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
    assert "/api/workers/" not in desktop_js or "/login" not in desktop_js.split("/api/workers/")[-1][:80]
    assert "/api/providers/" not in desktop_js or "/login" not in desktop_js.split("/api/providers/")[-1][:80]
    for marker in ("Sign In on This Device", "Advanced: Use API Key instead", "/api/skills/library", "/api/mcp/library"):
        assert marker in desktop_js or marker in desktop_html, marker
    for marker in ("BaseDirectory.AppData", "proxima/skills", "proxima/mcp.json", "provider_open_login", "provider_sign_out"):
        assert marker in desktop_js, marker
    for marker in (
        "Signing in locally…",
        "Session expired",
        "Done",
        "Sign Out",
        "Test",
        "My Skills",
        "My MCP",
        "Host Library",
        "normalizeSkillSourceUrl",
        "readCappedResponse",
        "fetchSkillFromLink",
        "saveLocalSkill",
        "parseMcpSource",
        "testMcpConnection",
        "Save & Retry",
        "onboarding-backend-url",
        "settings-backend-url",
        "skill-upload-overwrite",
    ):
        assert marker in desktop_js or marker in desktop_html, marker
    for marker in ("provider_open_login", "provider_finish_login", "provider_close_login", "provider_session_status", "provider_test_session", "provider_sign_out"):
        assert marker in rust, marker
    for marker in ("WebviewWindowBuilder", "data_directory", "gemini", "claude", "chatgpt", "copilot", "perplexity", "grok"):
        assert marker in rust, marker
    assert "browser_profile" not in rust
    capability = json.loads((ROOT / "desktop" / "src-tauri" / "capabilities" / "default.json").read_text(encoding="utf-8"))
    assert capability["windows"] == ["main", "quick-launch"]
    for permission in capability["permissions"]:
        if isinstance(permission, dict) and str(permission.get("identifier", "")).startswith("fs:"):
            paths = [item.get("path", "") for item in permission.get("allow", [])]
            assert paths and all(path.startswith("$APPDATA/proxima") for path in paths), paths
