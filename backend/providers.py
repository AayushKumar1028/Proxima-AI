"""Cloud AI provider settings and calls for Proxima desktop mode.

Secrets live only on the backend machine:
- provider settings and API keys: ``~/.proxima/providers.json`` (mode 0600)
- optional environment fallbacks: GEMINI_API_KEY, OPENAI_API_KEY,
  ANTHROPIC_API_KEY, PERPLEXITY_API_KEY, XAI_API_KEY, COPILOT_GITHUB_TOKEN

The public config never returns raw keys. It returns ``has_key``, ``key_hint``
and ``key_source`` so the desktop app can show the state safely.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import tempfile
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx
from pydantic import BaseModel, ConfigDict, Field

from local_ai import AIError

log = logging.getLogger("proxima.providers")

PROVIDER_IDS = ("gemini", "openai", "claude", "perplexity", "grok", "copilot")
PROVIDER_BADGES = {
    "gemini": "GEMINI",
    "openai": "OPENAI",
    "claude": "CLAUDE",
    "perplexity": "PERPLEXITY",
    "grok": "GROK",
    "copilot": "COPILOT",
}

OPENAI_BASE = "https://api.openai.com/v1"
GROK_BASE = "https://api.x.ai/v1"
GEMINI_BASE = "https://generativelanguage.googleapis.com"
ANTHROPIC_BASE = "https://api.anthropic.com"
ANTHROPIC_VERSION = "2023-06-01"
PERPLEXITY_BASE = "https://api.perplexity.ai"
CLAUDE_MAX_TOKENS = 8000

MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,119}$")
CLI_PATH_RE = re.compile(r"^[A-Za-z0-9._~/\\:-]{1,260}$")

ROUTING_POOLS: dict[str, dict[str, Any]] = {
    "cad": {
        "label": "CAD and 3D printing",
        "preferred": ["open"],
        "secondary": ["ollama"],
    },
    "code": {
        "label": "Code and debugging",
        "preferred": ["copilot"],
        "secondary": ["claude", "ollama"],
    },
    "research": {
        "label": "Research briefs",
        "preferred": ["perplexity"],
        "secondary": ["openai", "gemini", "ollama"],
    },
    "study": {
        "label": "Study kits",
        "preferred": ["study"],
        "secondary": ["ollama"],
    },
    "pptx": {
        "label": "PowerPoint decks",
        "preferred": ["pptx"],
        "secondary": ["ollama"],
    },
    "general": {
        "label": "General writing and chat",
        "preferred": ["claude", "gemini", "openai"],
        "secondary": ["grok", "copilot", "perplexity", "ollama"],
    },
}


class ProviderConfigError(ValueError):
    """A provider setting is not valid."""

    status_code = 422


class UnknownProvider(ProviderConfigError):
    """The provider id is not one of the six supported providers."""

    status_code = 404


class ProviderError(AIError):
    """A cloud provider request failed."""


@dataclass(frozen=True)
class ProviderSpec:
    id: str
    label: str
    description: str
    env_keys: tuple[str, ...]
    default_model: str
    auth_modes: tuple[str, ...]
    default_auth: str
    style: str
    docs_url: str
    note: str = ""


@dataclass(frozen=True)
class ProviderResult:
    text: str
    provider: str
    model: str


SPECS: dict[str, ProviderSpec] = {
    "gemini": ProviderSpec(
        id="gemini",
        label="Gemini",
        description="General reasoning, drafting, and fallback research.",
        env_keys=("GEMINI_API_KEY", "GOOGLE_API_KEY"),
        default_model="gemini-3.8-flash",
        auth_modes=("api_key",),
        default_auth="api_key",
        style="gemini",
        docs_url="https://aistudio.google.com/app/apikey",
        note="Default model is gemini-3.8-flash. Edit the model name if your key uses another Gemini model.",
    ),
    "openai": ProviderSpec(
        id="openai",
        label="OpenAI",
        description="General reasoning, drafting, and code fallback.",
        env_keys=("OPENAI_API_KEY",),
        default_model="gpt-6.2-sol",
        auth_modes=("api_key",),
        default_auth="api_key",
        style="openai",
        docs_url="https://platform.openai.com/api-keys",
        note="Default model is gpt-6.2-sol. Uses the Chat Completions API.",
    ),
    "claude": ProviderSpec(
        id="claude",
        label="Claude",
        description="Code drafting and review, plus general reasoning.",
        env_keys=("ANTHROPIC_API_KEY",),
        default_model="claude-sonnet-5-5",
        auth_modes=("api_key",),
        default_auth="api_key",
        style="anthropic",
        docs_url="https://console.anthropic.com/settings/keys",
        note="Default model is claude-sonnet-5-5. Uses the Claude Messages API.",
    ),
    "perplexity": ProviderSpec(
        id="perplexity",
        label="Perplexity",
        description="Web-grounded research briefs.",
        env_keys=("PERPLEXITY_API_KEY",),
        default_model="perplexity/sonar",
        auth_modes=("api_key",),
        default_auth="api_key",
        style="perplexity",
        docs_url="https://www.perplexity.ai/account/api/group",
        note="Uses the Perplexity Agent API (POST /v1/agent) with the web_search tool.",
    ),
    "grok": ProviderSpec(
        id="grok",
        label="Grok",
        description="General reasoning, drafting, and fallback code.",
        env_keys=("XAI_API_KEY", "GROK_API_KEY"),
        default_model="grok-4.7",
        auth_modes=("api_key",),
        default_auth="api_key",
        style="openai",
        docs_url="https://console.x.ai/",
        note="Default model is grok-4.7. Uses the xAI Chat Completions API.",
    ),
    "copilot": ProviderSpec(
        id="copilot",
        label="GitHub / Copilot",
        description="Code drafting through the local Copilot CLI session or a fine-grained token.",
        env_keys=("COPILOT_GITHUB_TOKEN",),
        default_model="auto",
        auth_modes=("api_key", "cli"),
        default_auth="cli",
        style="copilot_cli",
        docs_url="https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli",
        note=(
            "Runs the local `copilot` command. CLI mode uses the machine's Copilot login from "
            "`copilot` (or `copilot` with a token). API key mode passes a fine-grained GitHub token "
            "with the Copilot Requests permission as COPILOT_GITHUB_TOKEN. Classic ghp_ tokens are not supported."
        ),
    ),
}


class ProviderUpdate(BaseModel):
    """Validated update for one provider. Unknown fields are rejected."""

    model_config = ConfigDict(extra="forbid")

    enabled: bool | None = None
    auth: str | None = None
    api_key: str | None = Field(default=None, max_length=4096)
    model: str | None = Field(default=None, max_length=120)
    cli_path: str | None = Field(default=None, max_length=260)
    clear_key: bool = False


# ---- Local storage ----------------------------------------------------------


def providers_path() -> Path:
    raw = os.getenv("PROXIMA_PROVIDERS_FILE", "").strip()
    if raw:
        return Path(raw).expanduser()
    return Path.home() / ".proxima" / "providers.json"


def _read_store() -> dict[str, Any]:
    try:
        data = json.loads(providers_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"providers": {}}
    if not isinstance(data, dict):
        return {"providers": {}}
    if not isinstance(data.get("providers"), dict):
        data["providers"] = {}
    return data


def _write_store(data: dict[str, Any]) -> None:
    path = providers_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path.parent, 0o700)
    except OSError:
        pass
    fd, tmp_name = tempfile.mkstemp(prefix="proxima-providers-", dir=str(path.parent), text=True)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(data, handle, indent=2, sort_keys=True)
            handle.write("\n")
        try:
            os.chmod(tmp_name, 0o600)
        except OSError:
            pass
        os.replace(tmp_name, path)
    finally:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)


def _env_key(spec: ProviderSpec) -> tuple[str | None, str | None]:
    for name in spec.env_keys:
        value = os.getenv(name, "").strip()
        if value:
            return value, name
    return None, None


def _key_source(spec: ProviderSpec, entry: dict[str, Any]) -> tuple[str | None, str]:
    stored = entry.get("api_key")
    if isinstance(stored, str) and stored.strip():
        return stored.strip(), "config"
    env_value, _env_name = _env_key(spec)
    if env_value:
        return env_value, "env"
    return None, "none"


def _key_hint(key: str | None) -> str | None:
    if not key:
        return None
    if len(key) >= 8:
        return "••••" + key[-4:]
    return "••••"


def _public_entry(provider_id: str, entry: dict[str, Any]) -> dict[str, Any]:
    spec = SPECS[provider_id]
    auth = entry.get("auth") if entry.get("auth") in spec.auth_modes else spec.default_auth
    model = entry.get("model") if isinstance(entry.get("model"), str) and entry.get("model").strip() else spec.default_model
    key, source = _key_source(spec, entry)
    last_test = entry.get("last_test")
    return {
        "id": spec.id,
        "label": spec.label,
        "description": spec.description,
        "enabled": bool(entry.get("enabled", False)),
        "auth": auth,
        "auth_modes": list(spec.auth_modes),
        "model": model,
        "default_model": spec.default_model,
        "has_key": bool(key),
        "key_hint": _key_hint(key),
        "key_source": source,
        "env_keys": list(spec.env_keys),
        "docs_url": spec.docs_url,
        "note": spec.note,
        "cli_path": str(entry.get("cli_path") or "copilot") if "cli" in spec.auth_modes else None,
        "last_test": last_test if isinstance(last_test, dict) else None,
    }


def public_config() -> dict[str, Any]:
    """Provider settings safe to send to the desktop app (no secrets)."""
    store = _read_store()
    entries = store.get("providers", {})
    return {
        "providers": [
            _public_entry(provider_id, entries.get(provider_id) if isinstance(entries.get(provider_id), dict) else {})
            for provider_id in PROVIDER_IDS
        ],
        "routing": {key: {"label": value["label"], "preferred": list(value["preferred"]), "secondary": list(value["secondary"])} for key, value in ROUTING_POOLS.items()},
        "config_path": "~/.proxima/providers.json",
        "secret_storage": (
            "Provider keys are stored on the backend machine in ~/.proxima/providers.json with "
            "owner-only permissions (0600). The API never returns raw keys, and nothing is written to Git."
        ),
    }


def update_provider(provider_id: str, fields: dict[str, Any]) -> dict[str, Any]:
    """Validate and save one provider entry. Returns its public view."""
    if provider_id not in SPECS:
        raise UnknownProvider(f"Unknown provider: {provider_id}")
    spec = SPECS[provider_id]
    store = _read_store()
    entries = store.setdefault("providers", {})
    raw_entry = entries.get(provider_id)
    entry = dict(raw_entry) if isinstance(raw_entry, dict) else {}
    changed_sensitive = False

    if fields.get("auth") is not None:
        auth = str(fields["auth"]).strip().lower()
        if auth not in spec.auth_modes:
            raise ProviderConfigError(f"{spec.label} supports these auth modes: {', '.join(spec.auth_modes)}.")
        if entry.get("auth") != auth:
            changed_sensitive = True
        entry["auth"] = auth

    if fields.get("clear_key"):
        if "api_key" in entry:
            changed_sensitive = True
        entry.pop("api_key", None)

    api_key_field = fields.get("api_key")
    if api_key_field is not None:
        key = str(api_key_field).strip()
        if key:
            if len(key) > 4096 or any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in key):
                raise ProviderConfigError("API key must be one line with no spaces or control characters.")
            if entry.get("api_key") != key:
                changed_sensitive = True
            entry["api_key"] = key
        else:
            if "api_key" in entry:
                changed_sensitive = True
            entry.pop("api_key", None)

    if fields.get("model") is not None:
        model = str(fields["model"]).strip() or spec.default_model
        if not MODEL_RE.fullmatch(model):
            raise ProviderConfigError(
                "Model names can use letters, digits, dots, dashes, underscores, slashes, colons, @ and +."
            )
        if entry.get("model") != model:
            changed_sensitive = True
        entry["model"] = model

    if fields.get("cli_path") is not None and "cli" in spec.auth_modes:
        cli_path = str(fields["cli_path"]).strip() or "copilot"
        if not CLI_PATH_RE.fullmatch(cli_path):
            raise ProviderConfigError("CLI command must be a plain name or path without quotes or shell symbols.")
        if entry.get("cli_path") != cli_path:
            changed_sensitive = True
        entry["cli_path"] = cli_path

    if fields.get("enabled") is not None:
        entry["enabled"] = bool(fields["enabled"])

    auth = entry.get("auth") if entry.get("auth") in spec.auth_modes else spec.default_auth
    entry["auth"] = auth
    if "cli" in spec.auth_modes and not entry.get("cli_path"):
        entry["cli_path"] = "copilot"
    if entry.get("enabled") is True and auth == "api_key":
        key, _source = _key_source(spec, entry)
        if not key:
            env_names = " or ".join(spec.env_keys)
            raise ProviderConfigError(f"Add an API key for {spec.label} (or set {env_names}) before you enable it.")
    if changed_sensitive:
        entry.pop("last_test", None)
    if "last_test" in entry and not isinstance(entry["last_test"], dict):
        entry.pop("last_test", None)

    entries[provider_id] = entry
    _write_store(store)
    return _public_entry(provider_id, entry)


def enabled_provider_ids() -> list[str]:
    """Enabled providers that can currently authenticate."""
    store = _read_store()
    entries = store.get("providers", {})
    enabled: list[str] = []
    for provider_id in PROVIDER_IDS:
        raw = entries.get(provider_id)
        if not isinstance(raw, dict) or raw.get("enabled") is not True:
            continue
        spec = SPECS[provider_id]
        auth = raw.get("auth") if raw.get("auth") in spec.auth_modes else spec.default_auth
        if auth == "api_key":
            key, _source = _key_source(spec, raw)
            if not key:
                continue
        enabled.append(provider_id)
    return enabled


def _runtime(provider_id: str) -> tuple[ProviderSpec, dict[str, Any], str | None, str]:
    """Return spec, stored entry, resolved key, and auth mode for a request."""
    if provider_id not in SPECS:
        raise UnknownProvider(f"Unknown provider: {provider_id}")
    spec = SPECS[provider_id]
    store = _read_store()
    raw = store.get("providers", {}).get(provider_id)
    entry = dict(raw) if isinstance(raw, dict) else {}
    auth = entry.get("auth") if entry.get("auth") in spec.auth_modes else spec.default_auth
    key, _source = _key_source(spec, entry)
    if auth == "api_key" and not key:
        env_names = " or ".join(spec.env_keys)
        raise ProviderError(
            f"{spec.label} needs an API key. Add it in the desktop app under Settings → Providers / Setup, or set {env_names}."
        )
    return spec, entry, key, auth


# ---- HTTP helpers -----------------------------------------------------------


def _client(timeout: httpx.Timeout | float) -> httpx.AsyncClient:
    """Create one HTTP client. Tests replace this with a MockTransport client."""
    return httpx.AsyncClient(timeout=timeout)


def _redact(text: str, *secrets: str | None) -> str:
    out = str(text or "")
    for secret in secrets:
        if secret and len(secret) >= 4:
            out = out.replace(secret, "[redacted]")
    return out


def _http_error_message(label: str, response: httpx.Response, secret: str | None) -> str:
    try:
        body = response.text
    except Exception:  # noqa: BLE001 - keep error handling simple
        body = ""
    snippet = " ".join(_redact(body, secret).split())[:240]
    if response.status_code in (401, 403):
        hint = " Check the API key and its permissions."
    elif response.status_code == 429:
        hint = " Rate limit or quota reached. Try again later."
    elif response.status_code == 404:
        hint = " Check the model name."
    else:
        hint = ""
    detail = f" {snippet}" if snippet else ""
    message = f"{label} answered HTTP {response.status_code}.{hint}{detail}"
    return " ".join(message.split())[:400]


async def _request_json(
    method: str,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    json_body: dict[str, Any] | None = None,
    secret: str | None = None,
    label: str = "AI provider",
    timeout: float = 120.0,
) -> dict[str, Any]:
    try:
        async with _client(httpx.Timeout(timeout, connect=10.0)) as client:
            response = await client.request(method, url, headers=headers, json=json_body)
    except httpx.TimeoutException as exc:
        raise ProviderError(f"{label} timed out. Try again.") from exc
    except httpx.HTTPError as exc:
        detail = " ".join(_redact(str(exc), secret).split())[:220]
        raise ProviderError(f"{label} could not be reached: {detail}") from exc
    if response.status_code >= 400:
        raise ProviderError(_http_error_message(label, response, secret))
    try:
        data = response.json()
    except ValueError as exc:
        raise ProviderError(f"{label} returned a reply that is not JSON.") from exc
    if not isinstance(data, dict):
        raise ProviderError(f"{label} returned an unexpected reply.")
    return data


# ---- Provider calls ---------------------------------------------------------


async def _gemini_complete(model: str, key: str, system: str, user: str, expect_json: bool) -> str:
    url = f"{GEMINI_BASE}/v1beta/models/{quote(model, safe='')}:generateContent"
    headers = {"x-goog-api-key": key, "Content-Type": "application/json"}
    body: dict[str, Any] = {"contents": [{"role": "user", "parts": [{"text": user}]}]}
    if system:
        body["system_instruction"] = {"parts": [{"text": system}]}
    if expect_json:
        body["generationConfig"] = {"responseMimeType": "application/json"}
    data = await _request_json("POST", url, headers=headers, json_body=body, secret=key, label="Gemini")
    candidates = data.get("candidates")
    text = ""
    if isinstance(candidates, list) and candidates and isinstance(candidates[0], dict):
        content = candidates[0].get("content")
        parts = content.get("parts") if isinstance(content, dict) else None
        if isinstance(parts, list):
            text = "".join(str(part.get("text", "")) for part in parts if isinstance(part, dict)).strip()
    if not text:
        reason = ""
        feedback = data.get("promptFeedback")
        if isinstance(feedback, dict):
            reason = str(feedback.get("blockReason") or "")
        if not reason and isinstance(candidates, list) and candidates and isinstance(candidates[0], dict):
            reason = str(candidates[0].get("finishReason") or "")
        raise ProviderError("Gemini returned no text" + (f" (reason: {reason})." if reason else "."))
    return text


async def _chat_completions(base: str, label: str, model: str, key: str, system: str, user: str, expect_json: bool) -> str:
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    messages = ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": user}]
    body: dict[str, Any] = {"model": model, "messages": messages}
    if expect_json:
        body["response_format"] = {"type": "json_object"}
    data = await _request_json("POST", f"{base}/chat/completions", headers=headers, json_body=body, secret=key, label=label)
    choices = data.get("choices")
    if isinstance(choices, list) and choices and isinstance(choices[0], dict):
        message = choices[0].get("message")
        content = message.get("content") if isinstance(message, dict) else None
        if isinstance(content, list):
            content = "".join(str(part.get("text", "")) for part in content if isinstance(part, dict))
        if isinstance(content, str) and content.strip():
            return content.strip()
    raise ProviderError(f"{label} returned an empty answer.")


async def _claude_complete(model: str, key: str, system: str, user: str, expect_json: bool) -> str:
    headers = {
        "x-api-key": key,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
    }
    body: dict[str, Any] = {
        "model": model,
        "max_tokens": CLAUDE_MAX_TOKENS,
        "messages": [{"role": "user", "content": user}],
    }
    if system:
        body["system"] = system
    data = await _request_json("POST", f"{ANTHROPIC_BASE}/v1/messages", headers=headers, json_body=body, secret=key, label="Claude")
    content = data.get("content")
    if isinstance(content, list):
        text = "".join(
            str(block.get("text", ""))
            for block in content
            if isinstance(block, dict) and block.get("type") == "text"
        ).strip()
        if text:
            return text
    raise ProviderError("Claude returned an empty answer.")


async def _perplexity_complete(model: str, key: str, system: str, user: str, expect_json: bool) -> str:
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    body: dict[str, Any] = {
        "model": model,
        "input": user,
        "tools": [{"type": "web_search"}],
    }
    if system:
        body["instructions"] = system
    data = await _request_json("POST", f"{PERPLEXITY_BASE}/v1/agent", headers=headers, json_body=body, secret=key, label="Perplexity")
    text = ""
    output = data.get("output")
    if isinstance(output, list):
        chunks: list[str] = []
        for item in output:
            if not isinstance(item, dict) or item.get("type") != "message":
                continue
            content = item.get("content")
            if not isinstance(content, list):
                continue
            for part in content:
                if isinstance(part, dict) and part.get("type") in ("output_text", "text"):
                    chunks.append(str(part.get("text", "")))
        text = "".join(chunks).strip()
    if not text and isinstance(data.get("output_text"), str):
        text = data["output_text"].strip()
    if not text and isinstance(data.get("choices"), list) and data["choices"]:
        first = data["choices"][0]
        message = first.get("message") if isinstance(first, dict) else None
        if isinstance(message, dict) and isinstance(message.get("content"), str):
            text = message["content"].strip()
    if not text:
        raise ProviderError("Perplexity returned an empty answer.")
    return text


async def _exec_cli(
    args: list[str],
    *,
    input_text: str | None = None,
    env_extra: dict[str, str] | None = None,
    timeout: float = 180.0,
) -> tuple[int, str, str]:
    """Run the local Copilot CLI without a shell. Returns (exit code, stdout, stderr)."""
    env = os.environ.copy()
    if env_extra:
        env.update(env_extra)
    program = args[0]
    resolved = shutil.which(program) or program
    argv = list(args)
    if os.name == "nt" and resolved.lower().endswith((".cmd", ".bat")):
        argv = [os.environ.get("COMSPEC", "cmd.exe"), "/c", resolved, *args[1:]]
    else:
        argv[0] = resolved
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdin=asyncio.subprocess.PIPE if input_text is not None else asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=env,
        )
    except (FileNotFoundError, OSError) as exc:
        raise ProviderError(
            "GitHub Copilot CLI (copilot) was not found. Install it with `npm install -g @github/copilot`, "
            "then run `copilot` once to sign in."
        ) from exc
    try:
        stdout_b, stderr_b = await asyncio.wait_for(
            proc.communicate(input_text.encode("utf-8") if input_text is not None else None),
            timeout=timeout,
        )
    except asyncio.TimeoutError as exc:
        try:
            proc.kill()
        except Exception:  # noqa: BLE001 - process already gone
            pass
        try:
            await proc.wait()
        except Exception:  # noqa: BLE001
            pass
        raise ProviderError(f"GitHub Copilot CLI did not finish within {int(timeout)} seconds.") from exc
    return int(proc.returncode or 0), (stdout_b or b"").decode("utf-8", "replace"), (stderr_b or b"").decode("utf-8", "replace")


async def _run_copilot(
    entry: dict[str, Any],
    key: str | None,
    prompt: str,
    *,
    model: str,
    timeout: float = 180.0,
) -> str:
    cli_path = str(entry.get("cli_path") or "copilot").strip() or "copilot"
    args = [cli_path, "-s", "--no-ask-user", f"--model={model or 'auto'}"]
    env_extra = {"COPILOT_GITHUB_TOKEN": key} if key else None
    code, stdout, stderr = await _exec_cli(args, input_text=prompt, env_extra=env_extra, timeout=timeout)
    text = stdout.strip()
    if code != 0:
        detail = " ".join(_redact(stderr or stdout, key).split())[:240]
        suffix = f" {detail}" if detail else " Sign in by running `copilot`, or check the token."
        raise ProviderError(f"GitHub Copilot CLI failed (exit {code}).{suffix}")
    if not text:
        raise ProviderError("GitHub Copilot CLI returned an empty answer.")
    return text


async def _probe_models(url: str, headers: dict[str, str], key: str | None, label: str) -> int:
    data = await _request_json("GET", url, headers=headers, secret=key, label=label, timeout=20.0)
    for field in ("data", "models"):
        value = data.get(field)
        if isinstance(value, list):
            return len(value)
    return 0


async def complete(
    provider_id: str,
    *,
    system: str = "",
    user: str,
    expect_json: bool = False,
) -> ProviderResult:
    """Generate one draft with the selected provider."""
    spec, entry, key, auth = _runtime(provider_id)
    model = str(entry.get("model") or spec.default_model).strip() or spec.default_model
    text_in = (user or "").strip()
    if not text_in:
        raise ProviderError("Prompt is required.")
    if spec.style == "gemini":
        text = await _gemini_complete(model, key or "", system, text_in, expect_json)
    elif spec.style == "openai":
        base = OPENAI_BASE if provider_id == "openai" else GROK_BASE
        text = await _chat_completions(base, spec.label, model, key or "", system, text_in, expect_json)
    elif spec.style == "anthropic":
        text = await _claude_complete(model, key or "", system, text_in, expect_json)
    elif spec.style == "perplexity":
        text = await _perplexity_complete(model, key or "", system, text_in, expect_json)
    elif spec.style == "copilot_cli":
        combined = (system.strip() + "\n\n" + text_in) if system.strip() else text_in
        cli_key = key if auth == "api_key" else None
        text = await _run_copilot(entry, cli_key, combined, model=model)
    else:
        raise ProviderError("Unknown provider type.")
    return ProviderResult(text=text, provider=spec.id, model=model)


async def test_connection(provider_id: str) -> dict[str, Any]:
    """Probe one provider with a small request and save the status dot state."""
    if provider_id not in SPECS:
        raise UnknownProvider(f"Unknown provider: {provider_id}")
    started = time.perf_counter()
    ok = False
    message = ""
    try:
        spec, entry, key, auth = _runtime(provider_id)
        if spec.style == "gemini":
            count = await _probe_models(
                f"{GEMINI_BASE}/v1beta/models?pageSize=1",
                {"x-goog-api-key": key or ""},
                key,
                spec.label,
            )
        elif spec.style == "openai":
            base = OPENAI_BASE if provider_id == "openai" else GROK_BASE
            count = await _probe_models(f"{base}/models", {"Authorization": f"Bearer {key}"}, key, spec.label)
        elif spec.style == "anthropic":
            count = await _probe_models(
                f"{ANTHROPIC_BASE}/v1/models?limit=1",
                {"x-api-key": key or "", "anthropic-version": ANTHROPIC_VERSION},
                key,
                spec.label,
            )
        elif spec.style == "perplexity":
            count = await _probe_models(f"{PERPLEXITY_BASE}/v1/models", {"Authorization": f"Bearer {key}"}, key, spec.label)
        elif spec.style == "copilot_cli":
            await _run_copilot(
                entry,
                key if auth == "api_key" else None,
                "Reply with OK.",
                model=str(entry.get("model") or spec.default_model),
                timeout=60.0,
            )
            count = 0
        else:
            raise ProviderError("Unknown provider type.")
        ok = True
        message = f"{spec.label} answered." + (f" {count} models visible." if count else "")
    except ProviderError as exc:
        message = str(exc)
    except Exception:  # noqa: BLE001
        log.exception("Provider connection test failed for %s", provider_id)
        message = "The connection test failed. Check the provider settings and try again."
    latency_ms = int((time.perf_counter() - started) * 1000)
    checked_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    result_message = " ".join((message or ("Connected." if ok else "Connection failed.")).split())[:500]
    result: dict[str, Any] = {
        "id": provider_id,
        "ok": ok,
        "status": "ok" if ok else "error",
        "message": result_message,
        "latency_ms": latency_ms,
        "checked_at": checked_at,
    }
    store = _read_store()
    entries = store.setdefault("providers", {})
    raw = entries.get(provider_id)
    entry = dict(raw) if isinstance(raw, dict) else {}
    entry["last_test"] = {
        "ok": ok,
        "message": result_message,
        "checked_at": checked_at,
        "latency_ms": latency_ms,
    }
    if "enabled" not in entry:
        entry["enabled"] = False
    entries[provider_id] = entry
    try:
        _write_store(store)
    except OSError:
        log.warning("Could not save the provider test result.")
    result["provider"] = _public_entry(provider_id, entry)
    return result
