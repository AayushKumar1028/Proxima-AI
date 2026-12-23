"""Web mode is local Ollama only: no cloud provider calls, full context injected."""
from __future__ import annotations

import io
import json

from pptx import Presentation

import local_ai
import orchestrator
import providers
import server
from conftest import install_ai, wait_for_job


def _block_cloud(monkeypatch):
    """Make any cloud call fail loud, and set fake environment keys as bait."""

    async def forbidden(*args, **kwargs):
        raise AssertionError("web mode must not call a cloud provider")

    def forbidden_client(*args, **kwargs):
        raise AssertionError("web mode must not open a cloud HTTP client")

    monkeypatch.setattr(providers, "complete", forbidden)
    monkeypatch.setattr(providers, "test_connection", forbidden)
    monkeypatch.setattr(providers, "_client", forbidden_client)
    monkeypatch.setenv("GEMINI_API_KEY", "AIza-web-mode-test-key-0000")
    monkeypatch.setenv("OPENAI_API_KEY", "sk-web-mode-test-key-0000")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-web-mode-test-key-0000")


def test_web_chat_uses_local_ollama_with_agents_skill_and_mcp_context(client, monkeypatch):
    _block_cloud(monkeypatch)
    calls = install_ai(monkeypatch, ("## Plan\n\nUse a bold hero.", "ollama"))

    response = client.post("/api/chat", json={"message": "Build a landing page for a portfolio with Three.js."})
    assert response.status_code == 202
    job = response.json()
    assert job["mode"] == "web"
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    assert done["provider"] == "ollama"
    assert done["badge"] == "OLLAMA"
    assert done["result"]["badge"] == "OLLAMA"
    assert done["result"]["mode"] == "web"
    assert done["result"]["markdown"] == "## Plan\n\nUse a bold hero."

    assert len(calls) == 1
    system = calls[0]["system"] or ""
    assert "Project rules from AGENTS.md" in system
    assert "Core Protocol" in system  # AGENTS.md core rules
    assert "Installed Skills" not in system  # long index stays out of the prompt
    assert 'skill name="web-design"' in system
    assert "Anti-Template Manifesto" in system  # web-design SKILL.md playbook
    assert "MANDATORY WEBSITE CREATIVE & MOTION STACK" in system
    assert "<website_creative_stack>" in system
    for marker in (
        "p5.js 2.4.0",
        "Three.js r188+",
        "WebGPURenderer",
        "GSAP 3.15.1+",
        "Magic UI",
        "Motion v15+",
        "prefers-reduced-motion",
        "IntersectionObserver",
        "Math.min(window.devicePixelRatio || 1, 2)",
        "GSAP 3.15.1",
    ):
        assert marker in system, marker
    assert "<mcp>" in system and "playwright" in system and "filesystem" in system


def test_web_chat_uses_saved_ollama_model(client, monkeypatch):
    async def fake_models(config=None):
        return {"reachable": True, "models": ["llama3.1:8b", "qwen2.5-coder:7b"], "error": None}

    seen: dict[str, object] = {}

    async def fake_ask(prompt, config, *, expect_json=False, system=None, model=None, temperature=0.3):
        seen["model"] = config.ollama_model
        seen["system"] = system
        seen["expect_json"] = expect_json
        return "local reply"

    monkeypatch.setattr(local_ai, "list_ollama_models", fake_models)
    monkeypatch.setattr(local_ai, "_ask_ollama", fake_ask)
    _block_cloud(monkeypatch)

    saved = client.put("/api/ollama", json={"model": "llama3.1:8b"})
    assert saved.status_code == 200
    assert saved.json()["model"] == "llama3.1:8b"

    job = client.post("/api/chat", json={"message": "Explain tides."}).json()
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    assert done["result"]["markdown"] == "local reply"
    assert done["badge"] == "OLLAMA"
    assert seen["model"] == "llama3.1:8b"
    assert "Project rules from AGENTS.md" in str(seen["system"])
    assert seen["expect_json"] is False


def test_web_research_route_loads_research_skill(client, monkeypatch):
    _block_cloud(monkeypatch)
    calls = install_ai(monkeypatch, ("## Brief\n\nShort answer.", "ollama"))
    job = client.post("/api/chat", json={"message": "Latest battery news", "route": "research"}).json()
    done = wait_for_job(client, job["job_id"])
    assert done["status"] == "done"
    assert done["route"] == "research"
    assert done["provider"] == "ollama"
    assert 'skill name="research"' in (calls[0]["system"] or "")
    assert done["result"]["filename"].endswith(".md")


def _deck_json():
    return json.dumps(
        {
            "title": "Solar Basics",
            "subtitle": "How panels work",
            "slides": [
                {"title": f"Idea {i}", "bullets": ["One clear point", "Another clear point"], "notes": "Talk slowly."}
                for i in range(1, 4)
            ],
        }
    )


def _study_json():
    return json.dumps(
        {
            "topic": "Osmosis",
            "mode": "framework",
            "summary": "Water moves across a membrane.",
            "key_points": ["Water moves to higher solute."],
            "flashcards": [{"front": "What moves?", "back": "Water."}],
            "quiz": [{"question": "What moves?", "choices": ["Water", "Salt"], "answer_index": 0, "explanation": "Water moves."}],
        }
    )


def test_web_legacy_endpoints_stay_on_ollama(client, monkeypatch):
    _block_cloud(monkeypatch)
    calls = install_ai(monkeypatch, (_deck_json(), "ollama"))

    pptx = client.post("/api/pptx", json={"topic": "solar basics", "slide_count": 4})
    assert pptx.status_code == 200
    assert pptx.headers["x-proxima-provider"] == "ollama"
    assert pptx.headers["x-proxima-badge"] == "OLLAMA"
    assert len(Presentation(io.BytesIO(pptx.content)).slides) == 4
    assert "Project rules from AGENTS.md" in (calls[0]["system"] or "")
    assert 'skill name="powerpoint-designer"' in (calls[0]["system"] or "")

    study_calls = install_ai(monkeypatch, (_study_json(), "ollama"))
    study = client.post("/api/study", json={"topic": "Osmosis"})
    assert study.status_code == 200
    data = study.json()
    assert data["mode"] == "framework"  # study mode is not overwritten by AI mode
    assert data["provider"] == "ollama"
    assert data["badge"] == "OLLAMA"
    assert 'skill name="school-study-prep"' in (study_calls[0]["system"] or "")

    scad = "// part\n$fn = 32;\nwidth = 30;\ncube([width, 20, 10]);\n"
    install_ai(monkeypatch, (json.dumps({"scad": scad}), "ollama"))

    def fake_compile(scad_path, stl_path, expected_width):
        stl_path.write_bytes(b"solid part\nendsolid part\n")
        return 12, (30.0, 20.0, 10.0), stl_path.stat().st_size

    monkeypatch.setattr(server, "_compile_scad", fake_compile)
    model = client.post("/api/model", json={"prompt": "a wall hook for a broom"})
    assert model.status_code == 200
    assert model.headers["x-proxima-provider"] == "ollama"
    assert model.headers["x-proxima-badge"] == "OLLAMA"

    install_ai(monkeypatch, ("## Brief\n\nSodium-ion is improving.", "ollama"))
    research = client.post("/api/research", json={"query": "Sodium-ion batteries"})
    assert research.status_code == 202
    assert research.json()["mode"] == "web"
    status = client.get(f"/api/research/{research.json()['id']}")
    assert status.status_code == 200
    result = status.json()
    assert result["status"] == "done"
    assert result["provider"] == "ollama"
    assert result["badge"] == "OLLAMA"
    assert result["mode"] == "web"


def test_orchestrate_web_mode_is_local_only(client, monkeypatch):
    _block_cloud(monkeypatch)
    calls = install_ai(monkeypatch, ("Local answer.", "ollama"))
    response = client.post("/api/orchestrate", json={"message": "Explain how rainbows form."})
    assert response.status_code == 200
    data = response.json()
    assert data["mode"] == "web"
    assert data["provider"] == "ollama"
    assert data["badge"] == "OLLAMA"
    assert data["draft"] == data["final"] == "Local answer."
    assert data["qa"]["status"] == "skipped"
    assert data["qa"]["changed"] is False
    assert data["attempted"] == []
    assert data["fallback"] is False
    assert isinstance(data["elapsed_ms"], int) and data["elapsed_ms"] >= 0
    assert calls and "Project rules from AGENTS.md" in (calls[0]["system"] or "")
    assert orchestrator.usage_snapshot() == {}


def test_mode_endpoint_and_header_validation(client):
    web = client.get("/api/mode").json()
    assert web["mode"] == "web"
    assert web["default_mode"] == "web"
    assert web["header"] == "X-Proxima-Mode"
    assert set(web["desktop"]["providers"]) == {"gemini", "openai", "claude", "perplexity", "grok", "copilot"}
    desktop = client.get("/api/mode", headers={"X-Proxima-Mode": "desktop"}).json()
    assert desktop["mode"] == "desktop"
    assert client.get("/api/mode", headers={"X-Proxima-Mode": "turbo"}).status_code == 400
    assert client.post("/api/chat", json={"message": "hi"}, headers={"X-Proxima-Mode": "turbo"}).status_code == 400
    assert client.post("/api/orchestrate", json={"message": "hi", "mode": "turbo"}).status_code == 422


def test_provider_endpoints_require_desktop_mode(client):
    assert client.get("/api/providers").status_code == 403
    assert client.put("/api/providers/gemini", json={"enabled": False}).status_code == 403
    assert client.post("/api/providers/gemini/test").status_code == 403
    locked = client.get("/api/providers")
    assert locked.status_code == 403 and "desktop mode" in locked.json()["detail"]
    ok = client.get("/api/providers", headers={"X-Proxima-Mode": "desktop"})
    assert ok.status_code == 200
    assert len(ok.json()["providers"]) == 6


def test_web_client_pins_web_mode_header():
    html = (server.BASE_DIR.parent / "web" / "index.html").read_text(encoding="utf-8")
    assert "'X-Proxima-Mode': 'web'" in html
    assert "function apiFetch(" in html
    assert "fetch('/api/" not in html
    assert 'fetch("/api/' not in html


def test_web_header_stays_local_when_desktop_is_default(client, monkeypatch):
    monkeypatch.setenv("PROXIMA_DEFAULT_MODE", "desktop")
    _block_cloud(monkeypatch)
    calls = install_ai(monkeypatch, ("Local only.", "ollama"))
    web = {"X-Proxima-Mode": "web"}

    assert client.get("/api/health", headers=web).json()["mode"] == "web"
    assert client.get("/api/providers", headers=web).status_code == 403
    orchestrated = client.post("/api/orchestrate", json={"message": "Explain gravity."}, headers=web)
    assert orchestrated.status_code == 200
    data = orchestrated.json()
    assert data["mode"] == "web"
    assert data["provider"] == "ollama"
    assert data["badge"] == "OLLAMA"
    assert data["attempted"] == []
    assert data["final"] == "Local only."

    job = client.post("/api/chat", json={"message": "Explain tides."}, headers=web)
    assert job.status_code == 202
    assert job.json()["mode"] == "web"
    done = wait_for_job(client, job.json()["job_id"])
    assert done["status"] == "done"
    assert done["badge"] == "OLLAMA"
    assert len(calls) == 2
    assert orchestrator.usage_snapshot() == {}

    # The env default only applies to clients that send no mode header or body.
    desktop = client.get("/api/providers")
    assert desktop.status_code == 200
    assert len(desktop.json()["providers"]) == 6


def test_ollama_settings_endpoints(client, monkeypatch, tmp_path):
    async def fake_models(config=None):
        return {"reachable": True, "models": ["llama3.1:8b", "qwen2.5-coder:7b"], "error": None}

    monkeypatch.setattr(local_ai, "list_ollama_models", fake_models)
    first = client.get("/api/ollama").json()
    assert first["model"] == local_ai.DEFAULT_OLLAMA_MODEL
    assert first["reachable"] is True
    assert "qwen2.5-coder:7b" in first["models"]
    assert first["num_ctx"] >= 512

    saved = client.put("/api/ollama", json={"model": "qwen2.5-coder:7b"})
    assert saved.status_code == 200
    assert saved.json()["model"] == "qwen2.5-coder:7b"
    assert saved.json()["source"] == "settings"
    assert client.put("/api/ollama", json={"model": "bad model; rm -rf"}).status_code == 422
    assert client.put("/api/ollama", json={"model": ""}).status_code == 422

    settings_file = tmp_path / "settings.json"
    assert json.loads(settings_file.read_text(encoding="utf-8"))["ollama_model"] == "qwen2.5-coder:7b"
    assert settings_file.stat().st_mode & 0o777 == 0o600
