"""Skills and MCP plugin manager: add, toggle, persistence, and validation."""
from __future__ import annotations

import json

import pytest

import ai_context
from conftest import DESKTOP


@pytest.fixture()
def setup(client, tmp_path, monkeypatch):
    skills = tmp_path / "skills"
    (skills / "alpha").mkdir(parents=True)
    (skills / "beta").mkdir(parents=True)
    (skills / "alpha" / "SKILL.md").write_text(
        "---\nname: alpha\ndescription: Alpha playbook\n---\n# Alpha\nUse alpha.\n", encoding="utf-8"
    )
    (skills / "beta" / "SKILL.md").write_text(
        "---\nname: beta\ndescription: Beta playbook\n---\n# Beta\nUse beta.\n", encoding="utf-8"
    )
    agents = tmp_path / "AGENTS.md"
    agents.write_text("# Rules\n\nProject rules for tests.\n", encoding="utf-8")
    mcp = tmp_path / "mcp.json"
    mcp.write_text(
        json.dumps(
            {
                "mcpServers": {
                    "playwright": {"command": "npx", "args": ["-y", "@playwright/mcp@latest"]},
                }
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    settings = tmp_path / "settings.json"
    monkeypatch.setenv("PROXIMA_SKILLS_DIR", str(skills))
    monkeypatch.setenv("PROXIMA_AGENTS_FILE", str(agents))
    monkeypatch.setenv("PROXIMA_MCP_FILE", str(mcp))
    monkeypatch.setenv("PROXIMA_SETTINGS_FILE", str(settings))
    return {"skills": skills, "mcp": mcp, "settings": settings, "agents": agents}


def test_setup_endpoints_require_desktop_mode(client):
    for method, path in (
        ("get", "/api/skills"),
        ("post", "/api/skills"),
        ("put", "/api/skills/alpha"),
        ("get", "/api/mcp"),
        ("post", "/api/mcp"),
        ("put", "/api/mcp/playwright"),
    ):
        response = getattr(client, method)(path, headers={"X-Proxima-Mode": "web"})
        assert response.status_code == 403, (method, path)


def test_list_skills_reports_detected_skills(client, setup):
    response = client.get("/api/skills", headers=DESKTOP)
    assert response.status_code == 200
    data = response.json()
    assert data["count"] == 2
    assert data["enabled"] == 2
    skills = {item["name"]: item for item in data["skills"]}
    assert set(skills) == {"alpha", "beta"}
    assert skills["alpha"]["enabled"] is True
    assert skills["alpha"]["description"] == "Alpha playbook"
    assert skills["alpha"]["path"] == ".agents/skills/alpha/SKILL.md"


def test_skill_toggle_persists_and_changes_prompt_context(client, setup):
    off = client.put("/api/skills/alpha", json={"enabled": False}, headers=DESKTOP)
    assert off.status_code == 200
    assert off.json()["skill"]["enabled"] is False
    assert off.json()["skill"]["name"] == "alpha"
    stored = json.loads(setup["settings"].read_text(encoding="utf-8"))
    assert stored["disabled_skills"] == ["alpha"]

    skills = {item["name"]: item for item in client.get("/api/skills", headers=DESKTOP).json()["skills"]}
    assert skills["alpha"]["enabled"] is False and skills["beta"]["enabled"] is True
    assert [item.name for item in ai_context.skill_index()] == ["beta"]
    assert ai_context.match_skills("use alpha", skill="alpha") == []
    assert ai_context.known_skill("alpha") is False
    assert ai_context.known_skill("alpha", include_disabled=True) is True
    context = ai_context.build_context("use alpha", skill="alpha")
    assert context.skills == ()
    assert "Alpha playbook" not in context.system

    on = client.put("/api/skills/alpha", json={"enabled": True}, headers=DESKTOP)
    assert on.status_code == 200
    assert on.json()["skill"]["enabled"] is True
    assert [item.name for item in ai_context.skill_index()] == ["alpha", "beta"]
    stored = json.loads(setup["settings"].read_text(encoding="utf-8"))
    assert stored["disabled_skills"] == []


def test_skill_toggle_validation(client, setup):
    assert client.put("/api/skills/missing", json={"enabled": False}, headers=DESKTOP).status_code == 404
    assert client.put("/api/skills/Bad_Name", json={"enabled": False}, headers=DESKTOP).status_code == 422
    assert client.put("/api/skills/alpha", json={"enabled": 3}, headers=DESKTOP).status_code == 422
    assert client.put("/api/skills/alpha", json={}, headers=DESKTOP).status_code == 422
    assert client.put("/api/skills/alpha", json={"enabled": False, "extra": 1}, headers=DESKTOP).status_code == 422
    # No bad toggle leaked into the settings file.
    if setup["settings"].exists():
        assert "disabled_skills" not in json.loads(setup["settings"].read_text(encoding="utf-8"))


def test_add_skill_paste_and_front_matter_name(client, setup):
    content = "---\nname: My New Skill\ndescription: Helps with new tasks\n---\n# Steps\n\n1. Do the task.\n"
    response = client.post("/api/skills", json={"content": content}, headers=DESKTOP)
    assert response.status_code == 201
    skill = response.json()["skill"]
    assert skill["name"] == "my-new-skill"
    assert skill["enabled"] is True
    assert skill["description"] == "Helps with new tasks"
    target = setup["skills"] / "my-new-skill" / "SKILL.md"
    assert target.is_file()
    assert "Do the task." in target.read_text(encoding="utf-8")
    listed = {item["name"] for item in client.get("/api/skills", headers=DESKTOP).json()["skills"]}
    assert "my-new-skill" in listed

    explicit = client.post("/api/skills", json={"name": "Gamma", "content": "# Gamma\nBody."}, headers=DESKTOP)
    assert explicit.status_code == 201
    assert explicit.json()["skill"]["name"] == "gamma"
    assert (setup["skills"] / "gamma" / "SKILL.md").is_file()


def test_add_skill_duplicate_and_overwrite(client, setup):
    duplicate = client.post("/api/skills", json={"name": "alpha", "content": "# New alpha"}, headers=DESKTOP)
    assert duplicate.status_code == 409
    assert "already exists" in duplicate.json()["detail"]
    assert "Use alpha." in (setup["skills"] / "alpha" / "SKILL.md").read_text(encoding="utf-8")

    replaced = client.post(
        "/api/skills",
        json={"name": "alpha", "content": "# Alpha v2\nNew body.", "overwrite": True},
        headers=DESKTOP,
    )
    assert replaced.status_code == 201
    assert "New body." in (setup["skills"] / "alpha" / "SKILL.md").read_text(encoding="utf-8")

    # Overwriting a disabled skill turns it back on.
    client.put("/api/skills/alpha", json={"enabled": False}, headers=DESKTOP)
    again = client.post(
        "/api/skills",
        json={"name": "alpha", "content": "# Alpha v3", "overwrite": True},
        headers=DESKTOP,
    )
    assert again.status_code == 201
    assert again.json()["skill"]["enabled"] is True


def test_add_skill_validation(client, setup):
    bad_payloads = (
        {"name": "Bad Name", "content": "# X"},
        {"name": "../evil", "content": "# X"},
        {"name": "Bad_Name", "content": "# X"},
        {"name": "a" * 65, "content": "# X"},
        {"name": "ok", "content": ""},
        {"name": "ok", "content": "   \n  "},
        {"name": "ok", "content": "x" * 60001},
        {"name": "ok", "content": "# X\x00bad"},
        {"name": "ok", "content": "# Valid", "extra": True},
        {"name": "ok", "content": "# Valid", "overwrite": "maybe"},
    )
    for payload in bad_payloads:
        response = client.post("/api/skills", json=payload, headers=DESKTOP)
        assert response.status_code == 422, payload
    assert not (setup["skills"].parent / "evil").exists()
    assert not (setup["skills"] / "Bad Name").exists()
    # No explicit name and no usable heading/front matter cannot be saved.
    unnamed = client.post("/api/skills", json={"content": "# !!!\nBody"}, headers=DESKTOP)
    assert unnamed.status_code == 422


def test_mcp_list_and_toggle(client, setup):
    listed = client.get("/api/mcp", headers=DESKTOP)
    assert listed.status_code == 200
    data = listed.json()
    assert data["path"] == ".agents/mcp.json"
    assert data["count"] == 1
    plugin = data["plugins"][0]
    assert plugin == {
        "name": "playwright",
        "command": "npx",
        "url": None,
        "args": ["-y", "@playwright/mcp@latest"],
        "enabled": True,
        "description": None,
    }
    assert ai_context.mcp_context()[1] == ["playwright"]

    off = client.put("/api/mcp/playwright", json={"enabled": False}, headers=DESKTOP)
    assert off.status_code == 200
    assert off.json()["plugin"]["enabled"] is False
    stored = json.loads(setup["mcp"].read_text(encoding="utf-8"))
    assert stored["mcpServers"]["playwright"]["enabled"] is False
    assert stored["mcpServers"]["playwright"]["command"] == "npx"
    assert setup["mcp"].stat().st_mode & 0o777 == 0o600
    assert ai_context.mcp_context() == ("", [])
    assert client.get("/api/mcp", headers=DESKTOP).json()["plugins"][0]["enabled"] is False

    on = client.put("/api/mcp/playwright", json={"enabled": True}, headers=DESKTOP)
    assert on.status_code == 200
    assert on.json()["plugin"]["enabled"] is True
    assert ai_context.mcp_context()[1] == ["playwright"]


def test_mcp_add_url_and_command_plugins(client, setup):
    added = client.post(
        "/api/mcp",
        json={"name": "docs", "url": "https://mcp.example.com/sse", "description": "Docs server"},
        headers=DESKTOP,
    )
    assert added.status_code == 201
    plugin = added.json()["plugin"]
    assert plugin["url"] == "https://mcp.example.com/sse"
    assert plugin["command"] is None
    assert plugin["args"] == []
    assert plugin["enabled"] is True
    assert plugin["description"] == "Docs server"
    stored = json.loads(setup["mcp"].read_text(encoding="utf-8"))
    assert stored["mcpServers"]["docs"]["url"] == "https://mcp.example.com/sse"
    assert stored["mcpServers"]["docs"]["enabled"] is True
    assert "playwright" in stored["mcpServers"]
    assert "docs" in ai_context.mcp_context()[1]

    command = client.post(
        "/api/mcp",
        json={"name": "fetch", "command": "uvx", "args": ["mcp-server-fetch", "--flag"], "enabled": False},
        headers=DESKTOP,
    )
    assert command.status_code == 201
    assert command.json()["plugin"]["enabled"] is False
    assert command.json()["plugin"]["args"] == ["mcp-server-fetch", "--flag"]
    assert "fetch" not in ai_context.mcp_context()[1]  # disabled plugins stay out of prompts


def test_mcp_duplicate_and_overwrite(client, setup):
    duplicate = client.post("/api/mcp", json={"name": "playwright", "command": "npx"}, headers=DESKTOP)
    assert duplicate.status_code == 409
    assert "already exists" in duplicate.json()["detail"]
    assert json.loads(setup["mcp"].read_text(encoding="utf-8"))["mcpServers"]["playwright"]["args"] == [
        "-y",
        "@playwright/mcp@latest",
    ]

    replaced = client.post(
        "/api/mcp",
        json={"name": "playwright", "command": "npx", "args": ["-y", "new-server"], "overwrite": True},
        headers=DESKTOP,
    )
    assert replaced.status_code == 201
    stored = json.loads(setup["mcp"].read_text(encoding="utf-8"))
    assert stored["mcpServers"]["playwright"]["args"] == ["-y", "new-server"]


def test_mcp_validation(client, setup):
    bad_payloads = (
        {"name": "missing"},
        {"name": "missing", "command": "   "},
        {"name": "both", "command": "npx", "url": "https://example.com/mcp"},
        {"name": "badurl", "url": "ftp://example.com/mcp"},
        {"name": "badurl2", "url": "not a url"},
        {"name": "../evil", "command": "npx"},
        {"name": "bad name", "command": "npx"},
        {"name": "x" * 49, "command": "npx"},
        {"name": "cmd", "command": "npx\nrm -rf"},
        {"name": "cmd", "command": "x" * 261},
        {"name": "arg", "command": "npx", "args": "npx -y"},
        {"name": "arg", "command": "npx", "args": [1, 2]},
        {"name": "arg", "command": "npx", "args": ["x"] * 25},
        {"name": "arg", "command": "npx", "args": ["x" * 241]},
        {"name": "arg", "command": "npx", "args": ["bad\x00arg"]},
        {"name": "arg", "command": "npx", "extra": "no"},
        {"name": "arg", "url": "https://example.com/mcp", "args": ["nope"]},
    )
    for payload in bad_payloads:
        response = client.post("/api/mcp", json=payload, headers=DESKTOP)
        assert response.status_code == 422, payload
    stored = json.loads(setup["mcp"].read_text(encoding="utf-8"))
    assert set(stored["mcpServers"]) == {"playwright"}

    assert client.put("/api/mcp/missing", json={"enabled": False}, headers=DESKTOP).status_code == 404
    assert client.put("/api/mcp/playwright", json={"enabled": "nope"}, headers=DESKTOP).status_code == 422
    assert client.put("/api/mcp/playwright", json={"enabled": False, "x": 1}, headers=DESKTOP).status_code == 422
    assert client.put("/api/mcp/bad%20name", json={"enabled": False}, headers=DESKTOP).status_code == 422
