"""Local Ollama AI worker for Proxima.

Web mode uses only this module: every AI request goes to the local Ollama
server. No cloud provider or browser automation runs here. Desktop mode uses
providers.py for cloud drafts and then this module for the mandatory QA pass.
"""
from __future__ import annotations

import json
import logging
import os
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv

log = logging.getLogger("proxima.local_ai")

BASE_DIR = Path(__file__).resolve().parent
REPO_ROOT = BASE_DIR.parent
load_dotenv(BASE_DIR / ".env", override=False)

DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"
DEFAULT_OLLAMA_MODEL = "llama3.2:3b"
DEFAULT_OLLAMA_TIMEOUT = 180.0
DEFAULT_OLLAMA_NUM_CTX = 8192
DEFAULT_MODE = "web"
SKILL_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
MODEL_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$")


class AIError(RuntimeError):
    """Base error for the AI workers."""


class OllamaUnavailable(AIError):
    """Local Ollama could not answer."""


class AIUnavailable(AIError):
    """No AI worker could answer."""


class AIFormatError(AIError):
    """The model answered, but its reply was not the JSON we asked for."""


@dataclass(frozen=True)
class AIConfig:
    skills_dir: Path
    ollama_url: str
    ollama_model: str
    ollama_timeout: float
    ollama_num_ctx: int
    model_source: str = "default"


@dataclass(frozen=True)
class AIResult:
    text: str
    provider: str = "ollama"
    model: str = ""


def default_mode() -> str:
    raw = os.getenv("PROXIMA_DEFAULT_MODE", DEFAULT_MODE).strip().lower()
    return raw if raw in {"web", "desktop"} else DEFAULT_MODE


def settings_path() -> Path:
    raw = os.getenv("PROXIMA_SETTINGS_FILE", "").strip()
    if raw:
        return Path(raw).expanduser()
    return Path.home() / ".proxima" / "settings.json"


def read_settings() -> dict[str, Any]:
    try:
        data = json.loads(settings_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def write_settings(updates: dict[str, Any]) -> dict[str, Any]:
    """Merge updates into the local settings file with owner-only permissions."""
    merged = read_settings()
    for key, value in updates.items():
        if value is None:
            merged.pop(key, None)
        else:
            merged[key] = value
    path = settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path.parent, 0o700)
    except OSError:
        pass
    fd, tmp_name = tempfile.mkstemp(prefix="proxima-settings-", dir=str(path.parent), text=True)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(merged, handle, indent=2, sort_keys=True)
            handle.write("\n")
        try:
            os.chmod(tmp_name, 0o600)
        except OSError:
            pass
        os.replace(tmp_name, path)
    finally:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
    return merged


def save_ollama_model(model: str) -> str:
    name = (model or "").strip()
    if not MODEL_NAME_RE.fullmatch(name):
        raise ValueError("Use a short Ollama model name such as llama3.2:3b or qwen2.5-coder:7b.")
    write_settings({"ollama_model": name})
    return name


def _env_float(name: str, default: float, low: float, high: float) -> float:
    raw = os.getenv(name, "").strip()
    try:
        value = float(raw) if raw else default
    except ValueError:
        value = default
    return max(low, min(high, value))


def _env_int(name: str, default: int, low: int, high: int) -> int:
    raw = os.getenv(name, "").strip()
    try:
        value = int(raw) if raw else default
    except ValueError:
        value = default
    return max(low, min(high, value))


def _resolve_path(raw: str, default: str) -> Path:
    path = Path(raw.strip() or default).expanduser()
    if not path.is_absolute():
        path = REPO_ROOT / path
    return path.resolve()


def get_config() -> AIConfig:
    """Read settings at call time so tests and Settings changes take effect."""
    settings = read_settings()
    env_model = os.getenv("PROXIMA_OLLAMA_MODEL", "").strip()
    saved_model = str(settings.get("ollama_model") or "").strip()
    if saved_model and MODEL_NAME_RE.fullmatch(saved_model):
        model, source = saved_model, "settings"
    elif env_model:
        model, source = env_model, "env"
    else:
        model, source = DEFAULT_OLLAMA_MODEL, "default"
    return AIConfig(
        skills_dir=_resolve_path(os.getenv("PROXIMA_SKILLS_DIR", ""), ".agents/skills"),
        ollama_url=(os.getenv("PROXIMA_OLLAMA_URL", DEFAULT_OLLAMA_URL).strip() or DEFAULT_OLLAMA_URL).rstrip("/"),
        ollama_model=model,
        ollama_timeout=_env_float("PROXIMA_OLLAMA_TIMEOUT", DEFAULT_OLLAMA_TIMEOUT, 10.0, 600.0),
        ollama_num_ctx=_env_int("PROXIMA_OLLAMA_NUM_CTX", DEFAULT_OLLAMA_NUM_CTX, 512, 131072),
        model_source=source,
    )


def load_skill(skill: str, skills_dir: Path | None = None) -> str:
    """Load ``.agents/skills/<skill>/SKILL.md`` and return its text."""
    name = (skill or "").strip()
    if not SKILL_NAME_RE.fullmatch(name):
        raise AIError("Invalid skill name. Use lowercase letters, digits, and hyphens.")
    root = (skills_dir or get_config().skills_dir).resolve()
    try:
        folder = (root / name).resolve()
        path = (root / name / "SKILL.md").resolve()
    except (OSError, RuntimeError, ValueError) as exc:
        raise AIError(f"Skill playbook not found: .agents/skills/{name}/SKILL.md") from exc
    if folder == root or not folder.is_relative_to(root):
        raise AIError(f"Skill playbook not found: .agents/skills/{name}/SKILL.md")
    if path == root or not path.is_relative_to(root) or not path.is_file():
        raise AIError(f"Skill playbook not found: .agents/skills/{name}/SKILL.md")
    text = path.read_text(encoding="utf-8").strip()
    if not text:
        raise AIError(f"Skill playbook is empty: .agents/skills/{name}/SKILL.md")
    return text


def compose_prompt(prompt: str, skill: str | None = None) -> str:
    """Attach the matching skill playbook to the user's task (legacy helper)."""
    task = (prompt or "").strip()
    if not task:
        raise AIError("Prompt is required.")
    if not skill:
        return task
    playbook = load_skill(skill)
    return (
        "You are working inside Proxima. Follow this skill playbook closely.\n\n"
        f"<playbook>\n{playbook}\n</playbook>\n\n"
        f"User task:\n{task}"
    )


def extract_json(text: str) -> dict[str, Any]:
    """Pull the first valid JSON object out of a model reply."""
    raw = (text or "").strip()
    if not raw:
        raise AIFormatError("The AI reply was empty.")
    candidates: list[str] = []
    for match in re.finditer(r"```(?:json)?\s*(.*?)```", raw, flags=re.IGNORECASE | re.DOTALL):
        candidates.append(match.group(1).strip())
    candidates.append(raw)
    for candidate in candidates:
        try:
            value = json.loads(candidate)
            if isinstance(value, dict):
                return value
        except (json.JSONDecodeError, TypeError):
            pass
        start = candidate.find("{")
        while start != -1:
            try:
                value, _ = json.JSONDecoder().raw_decode(candidate[start:])
            except json.JSONDecodeError:
                start = candidate.find("{", start + 1)
                continue
            if isinstance(value, dict):
                return value
            break
    raise AIFormatError("The AI reply did not contain a valid JSON object. Try again.")


async def _ask_ollama(
    prompt: str,
    config: AIConfig,
    *,
    expect_json: bool = False,
    system: str | None = None,
    model: str | None = None,
    temperature: float = 0.3,
    timeout: float | None = None,
) -> str:
    """Send one prompt to the local Ollama server and return the answer text."""
    chosen_model = model or config.ollama_model
    options: dict[str, Any] = {"temperature": temperature}
    if config.ollama_num_ctx > 0:
        options["num_ctx"] = config.ollama_num_ctx
    payload: dict[str, Any] = {
        "model": chosen_model,
        "prompt": prompt,
        "stream": False,
        "options": options,
    }
    if system:
        payload["system"] = system
    if expect_json:
        payload["format"] = "json"
    url = f"{config.ollama_url}/api/generate"
    try:
        request_timeout = (
            httpx.Timeout(timeout, connect=min(5.0, max(1.0, timeout)))
            if timeout is not None
            else httpx.Timeout(config.ollama_timeout, connect=5.0)
        )
        async with httpx.AsyncClient(timeout=request_timeout) as client:
            response = await client.post(url, json=payload)
            response.raise_for_status()
            data = response.json()
    except Exception as exc:  # noqa: BLE001 - keep failures friendly
        log.warning("Ollama request failed: %s", exc)
        raise OllamaUnavailable(
            f"Ollama is not reachable at {config.ollama_url} with model {chosen_model}. "
            f"Start it with `ollama serve` and pull the model with `ollama pull {chosen_model}`."
        ) from exc
    text = str(data.get("response", "")).strip()
    if not text:
        raise OllamaUnavailable("Ollama returned an empty answer.")
    return text


CLASSIFIER_PROMPT = (
    "You are the strict intent classifier for Proxima. Pick exactly one category for the user request.\n"
    "Categories:\n"
    "- cad: 3D models, OpenSCAD, STL, printable parts\n"
    "- code: coding, debugging, scripts, refactoring, terminal errors\n"
    "- research: web lookup, comparisons, fact-checking, latest news\n"
    "- study: study guides, flashcards, quizzes, exam prep\n"
    "- pptx: slides, presentations, PowerPoint decks\n"
    "- general: writing, brainstorming, everyday chat\n"
    "Return only one lowercase category word. No punctuation and no explanation.\n\n"
    "<request>\n{request}\n</request>"
)
CLASSIFIER_CATEGORIES = ("cad", "code", "research", "study", "pptx", "general")


async def classify_category(text: str) -> str | None:
    """Lightweight local Ollama classifier for ambiguous desktop prompts.

    Returns one strict category id, or None when Ollama is unavailable or gives
    an answer outside the category list. Never raises and never calls the cloud.
    """
    request = " ".join(str(text or "").split())[:2000]
    if not request:
        return None
    config = get_config()
    prompt = CLASSIFIER_PROMPT.format(request=request)
    system = "Classify the request into exactly one category. Answer with one lowercase word only."
    try:
        try:
            raw = await _ask_ollama(
                prompt,
                config,
                expect_json=False,
                system=system,
                temperature=0.0,
                timeout=4.0,
            )
        except TypeError:
            # Tolerate older/mock _ask_ollama callables that do not accept timeout.
            raw = await _ask_ollama(
                prompt,
                config,
                expect_json=False,
                system=system,
                temperature=0.0,
            )
    except Exception as exc:  # noqa: BLE001 - classifier failure falls back to general
        log.info("Ollama intent classifier unavailable: %s", exc)
        return None
    match = re.search(r"\b(cad|code|research|study|pptx|general)\b", str(raw or "").lower())
    return match.group(1) if match else None


async def list_ollama_models(config: AIConfig | None = None) -> dict[str, Any]:
    """Ask Ollama which models exist. Never raises."""
    config = config or get_config()
    url = f"{config.ollama_url}/api/tags"
    try:
        timeout = httpx.Timeout(3.0, connect=1.5)
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.get(url)
            response.raise_for_status()
            data = response.json()
    except Exception as exc:  # noqa: BLE001
        log.info("Ollama tags probe failed: %s", exc)
        return {
            "reachable": False,
            "models": [],
            "error": f"Ollama is not reachable at {config.ollama_url}. Start it with `ollama serve`.",
        }
    raw_models = data.get("models") if isinstance(data, dict) else None
    names: set[str] = set()
    if isinstance(raw_models, list):
        for item in raw_models:
            if isinstance(item, dict):
                name = str(item.get("name") or item.get("model") or "").strip()
                if name:
                    names.add(name)
    return {"reachable": True, "models": sorted(names), "error": None}


async def ollama_status() -> dict[str, Any]:
    """Public view of the local Ollama settings and availability."""
    config = get_config()
    probe = await list_ollama_models(config)
    env_model = os.getenv("PROXIMA_OLLAMA_MODEL", "").strip() or None
    return {
        "url": config.ollama_url,
        "model": config.ollama_model,
        "source": config.model_source,
        "default_model": DEFAULT_OLLAMA_MODEL,
        "env_model": env_model,
        "timeout": config.ollama_timeout,
        "num_ctx": config.ollama_num_ctx,
        "reachable": probe["reachable"],
        "models": probe["models"],
        "error": probe["error"],
    }


async def ask_detailed(
    prompt: str,
    skill: str | None = None,
    *,
    expect_json: bool = False,
    system: str | None = None,
) -> AIResult:
    """Ask the local Ollama model only.

    When ``system`` is given it is the complete system prompt (AGENTS.md, skill
    playbook, MCP context, memory) built by ai_context; ``skill`` is then not
    attached again. Without ``system``, ``skill`` is attached to the prompt.
    """
    task = (prompt or "").strip()
    if not task:
        raise AIError("Prompt is required.")
    config = get_config()
    full_prompt = task if system is not None else compose_prompt(task, skill)
    text = await _ask_ollama(full_prompt, config, expect_json=expect_json, system=system)
    return AIResult(text=text, provider="ollama", model=config.ollama_model)


async def ask(
    prompt: str,
    skill: str | None = None,
    *,
    expect_json: bool = False,
    system: str | None = None,
) -> str:
    """Return the answer text from local Ollama."""
    result = await ask_detailed(prompt, skill, expect_json=expect_json, system=system)
    return result.text
