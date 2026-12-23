"""Desktop onboarding, skill toggles, and MCP plugin persistence.

All user data stays on the backend machine:
- onboarding answers + disabled skills: ``~/.proxima/settings.json`` (owner-only)
- custom skills: ``.agents/skills/<name>/SKILL.md`` (or PROXIMA_SKILLS_DIR)
- MCP plugins: ``.agents/mcp.json`` (or PROXIMA_MCP_FILE), owner-only
"""
from __future__ import annotations

import json
import logging
import os
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import ai_context
import local_ai
import remote_links

log = logging.getLogger("proxima.setup_config")

MAX_SKILL_CHARS = 60000
MAX_SKILLS_DISABLED = 500
SKILL_NAME_RE = local_ai.SKILL_NAME_RE
MCP_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$")
CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_URL_RE = re.compile(r"^https?://[^\s]+$", re.IGNORECASE)

ONBOARDING_DEFAULTS: dict[str, Any] = {
    "completed": False,
    "name": "",
    "tone": "",
    "role": "",
    "completed_at": None,
}


class SetupError(ValueError):
    """A setup value is not valid."""

    def __init__(self, message: str, status_code: int = 422):
        super().__init__(message)
        self.status_code = status_code


# ---- Onboarding ------------------------------------------------------------


def _clean_text(value: Any, limit: int) -> str:
    raw_text = str(value or "")
    if CONTROL_RE.search(raw_text) or any(char in raw_text for char in ("\n", "\r", "\t")):
        raise SetupError("Remove control characters from this field.")
    text = " ".join(raw_text.split())
    if len(text) > limit:
        raise SetupError(f"Keep this field under {limit} characters.")
    return text


def get_onboarding() -> dict[str, Any]:
    raw = local_ai.read_settings().get("onboarding")
    result = dict(ONBOARDING_DEFAULTS)
    if isinstance(raw, dict):
        result["completed"] = bool(raw.get("completed"))
        for key, limit in (("name", 60), ("tone", 60), ("role", 80)):
            value = raw.get(key)
            if isinstance(value, str):
                result[key] = " ".join(value.split())[:limit]
        completed_at = raw.get("completed_at")
        if isinstance(completed_at, str) and completed_at.strip():
            result["completed_at"] = completed_at.strip()[:40]
        if not result["completed"]:
            result["completed_at"] = None
    return result


def save_onboarding(fields: dict[str, Any]) -> dict[str, Any]:
    """Merge onboarding answers into the local settings file."""
    current = get_onboarding()
    for key, limit in (("name", 60), ("tone", 60), ("role", 80)):
        if fields.get(key) is not None:
            current[key] = _clean_text(fields[key], limit)
    completed = fields.get("completed")
    if completed is not None:
        completed = bool(completed)
        if completed and not current["name"]:
            raise SetupError("Add a name before you finish setup.")
        current["completed"] = completed
        current["completed_at"] = (
            datetime.now(timezone.utc).isoformat(timespec="seconds") if completed else None
        )
    local_ai.write_settings({"onboarding": current})
    return get_onboarding()


# ---- Skills ----------------------------------------------------------------


def _disabled_skills() -> list[str]:
    raw = local_ai.read_settings().get("disabled_skills")
    if not isinstance(raw, list):
        return []
    names = []
    for item in raw:
        if isinstance(item, str) and SKILL_NAME_RE.fullmatch(item) and item not in names:
            names.append(item)
    return names


def _write_disabled(names: list[str]) -> None:
    local_ai.write_settings({"disabled_skills": names[:MAX_SKILLS_DISABLED]})


def list_skills() -> dict[str, Any]:
    disabled = set(_disabled_skills())
    skills = []
    for info in ai_context.skill_index(include_disabled=True):
        skills.append(
            {
                "name": info.name,
                "description": info.description,
                "enabled": info.name not in disabled,
                "path": f".agents/skills/{info.name}/SKILL.md",
            }
        )
    return {"skills": skills, "count": len(skills), "enabled": len([s for s in skills if s["enabled"]])}


def _infer_skill_name(content: str, explicit: str | None) -> str:
    if explicit and str(explicit).strip():
        name = str(explicit).strip().lower()
        if not SKILL_NAME_RE.fullmatch(name):
            raise SetupError("Use lowercase letters, digits, and hyphens for the skill name (max 64 characters).")
        return name
    front = re.search(r"^---\s*\n(.*?)\n---", content, flags=re.DOTALL)
    if front:
        match = re.search(r"^name:\s*[\"']?([^\"'\n]+)", front.group(1), flags=re.MULTILINE)
        if match:
            candidate = re.sub(r"[^a-z0-9]+", "-", match.group(1).strip().lower()).strip("-")[:64]
            if candidate and SKILL_NAME_RE.fullmatch(candidate):
                return candidate
    heading = re.search(r"^#\s+(.+)$", content, flags=re.MULTILINE)
    source = heading.group(1) if heading else content[:200]
    candidate = re.sub(r"[^a-z0-9]+", "-", source.strip().lower()).strip("-")[:64]
    if candidate and SKILL_NAME_RE.fullmatch(candidate):
        return candidate
    raise SetupError("Add a skill name using lowercase letters, digits, and hyphens.")


def add_skill(name: str | None, content: str, *, overwrite: bool = False) -> dict[str, Any]:
    body = str(content or "").replace("\r\n", "\n").strip()
    if not body:
        raise SetupError("Paste or upload a SKILL.md file with instructions.")
    if len(body) > MAX_SKILL_CHARS:
        raise SetupError(f"Keep SKILL.md under {MAX_SKILL_CHARS} characters.")
    for marker in ("\x00",):
        if marker in body:
            raise SetupError("SKILL.md contains binary data.")
    skill_name = _infer_skill_name(body, name)
    skills_dir = local_ai.get_config().skills_dir
    try:
        skills_dir.mkdir(parents=True, exist_ok=True)
        skills_root = skills_dir.resolve()
        folder = (skills_root / skill_name).resolve()
    except (OSError, RuntimeError, ValueError) as exc:
        raise SetupError("Could not save the skill. Check folder permissions.", 500) from exc
    # Reject symlinked skill folders that resolve outside the allowed skills root.
    if folder == skills_root or not folder.is_relative_to(skills_root):
        raise SetupError("Skill paths must stay inside the skills folder.")
    target = folder / "SKILL.md"
    if target.is_symlink():
        try:
            resolved_target = target.resolve()
        except (OSError, RuntimeError):
            raise SetupError("Could not resolve the existing skill file.") from None
        if not resolved_target.is_relative_to(skills_root) or resolved_target == skills_root:
            raise SetupError("Skill paths must stay inside the skills folder.")
    if target.exists() and not overwrite:
        raise SetupError(f"Skill '{skill_name}' already exists. Choose another name or enable overwrite.", 409)
    if folder.exists() and not folder.is_dir():
        raise SetupError(f"Skill path for '{skill_name}' is not a folder.")
    try:
        folder.mkdir(exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix="proxima-skill-", dir=str(folder), text=True)
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
                handle.write(body)
                handle.write("\n")
            os.replace(tmp_name, target)
        finally:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
    except OSError as exc:
        raise SetupError("Could not save the skill. Check folder permissions.", 500) from exc
    # A reopened/overwritten skill is enabled again.
    disabled = [item for item in _disabled_skills() if item != skill_name]
    _write_disabled(disabled)
    description = ai_context.skill_description(target)
    return {
        "name": skill_name,
        "description": description,
        "enabled": True,
        "path": f".agents/skills/{skill_name}/SKILL.md",
    }


def set_skill_enabled(name: str, enabled: bool) -> dict[str, Any]:
    skill_name = str(name or "").strip()
    if not SKILL_NAME_RE.fullmatch(skill_name):
        raise SetupError("Use lowercase letters, digits, and hyphens for the skill name.")
    if not ai_context.known_skill(skill_name, include_disabled=True):
        raise SetupError(f"Unknown skill: {skill_name}.", 404)
    disabled = _disabled_skills()
    if enabled:
        disabled = [item for item in disabled if item != skill_name]
    elif skill_name not in disabled:
        if len(disabled) >= MAX_SKILLS_DISABLED:
            raise SetupError("Too many disabled skills.")
        disabled.append(skill_name)
    _write_disabled(disabled)
    info = next((item for item in ai_context.skill_index(include_disabled=True) if item.name == skill_name), None)
    return {
        "name": skill_name,
        "description": info.description if info else "",
        "enabled": bool(enabled),
        "path": f".agents/skills/{skill_name}/SKILL.md",
    }


# ---- MCP plugins -----------------------------------------------------------


def _read_mcp_doc() -> dict[str, Any]:
    path = ai_context.mcp_path()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"mcpServers": {}}
    if not isinstance(data, dict):
        return {"mcpServers": {}}
    servers = data.get("mcpServers")
    if not isinstance(servers, dict):
        data["mcpServers"] = {}
    return data


def _write_mcp_doc(data: dict[str, Any]) -> None:
    path = ai_context.mcp_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix="proxima-mcp-", dir=str(path.parent), text=True)
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
                json.dump(data, handle, indent=2)
                handle.write("\n")
            try:
                os.chmod(tmp_name, 0o600)
            except OSError:
                pass
            os.replace(tmp_name, path)
        finally:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
    except OSError as exc:
        raise SetupError("Could not save .agents/mcp.json. Check folder permissions.", 500) from exc


def _clean_args(args: Any) -> list[str]:
    if args is None:
        return []
    if not isinstance(args, list):
        raise SetupError("Args must be a list of strings.")
    if len(args) > 24:
        raise SetupError("Use 24 args or fewer.")
    cleaned: list[str] = []
    for item in args:
        if isinstance(item, (dict, list, bool)) or item is None:
            raise SetupError("Each arg must be a string.")
        text = str(item)
        if len(text) > 240:
            raise SetupError("Each arg must be under 240 characters.")
        if CONTROL_RE.search(text) or "\n" in text or "\r" in text:
            raise SetupError("Remove control characters from the args.")
        cleaned.append(text)
    return cleaned


def _public_mcp_entry(name: str, entry: dict[str, Any]) -> dict[str, Any]:
    args = entry.get("args")
    return {
        "name": name,
        "command": str(entry.get("command") or "") or None,
        "url": str(entry.get("url") or "") or None,
        "args": [str(item) for item in args] if isinstance(args, list) else [],
        "enabled": entry.get("enabled") is not False,
        "description": str(entry.get("description") or "")[:200] or None,
    }


def list_mcp() -> dict[str, Any]:
    servers = _read_mcp_doc().get("mcpServers", {})
    plugins = [
        _public_mcp_entry(str(name), entry)
        for name, entry in sorted(servers.items())
        if isinstance(entry, dict)
    ]
    return {
        "plugins": plugins,
        "count": len(plugins),
        "enabled": len([item for item in plugins if item["enabled"]]),
        "path": ".agents/mcp.json",
    }


def add_mcp(
    *,
    name: str,
    command: str | None = None,
    url: str | None = None,
    args: list[str] | None = None,
    enabled: bool = True,
    description: str | None = None,
    overwrite: bool = False,
) -> dict[str, Any]:
    plugin_name = str(name or "").strip()
    if not MCP_NAME_RE.fullmatch(plugin_name):
        raise SetupError("Use letters, digits, dots, underscores, or hyphens for the plugin name (max 48 characters).")
    command_text = str(command or "").strip()
    url_text = str(url or "").strip()
    if not command_text and not url_text:
        raise SetupError("Add a command or an MCP server URL.")
    if command_text and url_text:
        raise SetupError("Add either a command or a URL, not both.")
    if command_text:
        if len(command_text) > 260 or CONTROL_RE.search(command_text):
            raise SetupError("Use a short command under 260 characters.")
        if any(char in command_text for char in ("\n", "\r")):
            raise SetupError("The command must be one line.")
        args_list = _clean_args(args)
    else:
        if not _URL_RE.fullmatch(url_text) or len(url_text) > 500:
            raise SetupError("Use a full http:// or https:// URL for the MCP server.")
        if args:
            raise SetupError("Args are only used with a command, not a URL.")
        args_list = []
    description_text = _clean_text(description or "", 200) if description else ""
    doc = _read_mcp_doc()
    servers = doc.setdefault("mcpServers", {})
    if plugin_name in servers and not overwrite:
        raise SetupError(f"MCP plugin '{plugin_name}' already exists. Enable overwrite to replace it.", 409)
    entry: dict[str, Any] = {"enabled": bool(enabled)}
    if command_text:
        entry["command"] = command_text
        entry["args"] = args_list
    else:
        entry["url"] = url_text
    if description_text:
        entry["description"] = description_text
    servers[plugin_name] = entry
    _write_mcp_doc(doc)
    return _public_mcp_entry(plugin_name, entry)


def set_mcp_enabled(name: str, enabled: bool) -> dict[str, Any]:
    plugin_name = str(name or "").strip()
    if not MCP_NAME_RE.fullmatch(plugin_name):
        raise SetupError("Invalid MCP plugin name.")
    doc = _read_mcp_doc()
    servers = doc.get("mcpServers", {})
    entry = servers.get(plugin_name)
    if not isinstance(entry, dict):
        raise SetupError(f"Unknown MCP plugin: {plugin_name}.", 404)
    updated = dict(entry)
    updated["enabled"] = bool(enabled)
    servers[plugin_name] = updated
    _write_mcp_doc(doc)
    return _public_mcp_entry(plugin_name, updated)


# ---- Read-only Host Library (for LAN desktop clients) -----------------------

LIBRARY_SKILL_PREVIEW_CHARS = 512
_SAFE_KEY_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,80}$")
_SECRET_ARG_FLAGS = frozenset(
    {
        "--token", "--api-key", "--apikey", "--api_key", "--secret", "--password",
        "--auth-token", "--access-token", "--key", "-token", "--header", "--headers",
        "-H", "-h", "--env", "--environment", "-e", "--cookie", "--authorization", "--bearer",
        "--oauth-client-secret", "--client-secret", "--refresh-token", "--access-key",
        "--session-token",
    }
)
_SECRET_ARG_FLAG_RE = re.compile(
    r"(?i)^--?[a-z0-9_-]*(?:token|secret|password|passwd|api[-_]?key|apikey|auth|credential|cookie|header|env|key)[a-z0-9_-]*$"
)
_SECRET_ASSIGN_RE = re.compile(
    r"(?i)^(-*[a-z0-9_.-]*(?:token|secret|password|passwd|api[-_]?key|apikey|auth|credential|cookie|header|env|key)[a-z0-9_.-]*)(\s*[:=]\s*)(.+)$"
)


def _library_skill_entry(skill_name: str, info: ai_context.SkillInfo) -> dict[str, Any] | None:
    root = local_ai.get_config().skills_dir.resolve()
    safe = ai_context._safe_skill_file(root, root / skill_name)
    if safe is None:
        return None
    try:
        raw = safe.read_text(encoding="utf-8", errors="replace")
        size = safe.stat().st_size
    except OSError:
        return None
    return {
        "name": info.name,
        "description": info.description,
        "size": size,
        "preview": raw[:LIBRARY_SKILL_PREVIEW_CHARS],
    }


def skill_library() -> dict[str, Any]:
    """List host skills with a short read-only raw content preview."""
    skills: list[dict[str, Any]] = []
    for info in ai_context.skill_index(include_disabled=True):
        entry = _library_skill_entry(info.name, info)
        if entry is not None:
            skills.append(entry)
    return {"skills": skills, "count": len(skills), "read_only": True}


def skill_library_item(name: str) -> dict[str, Any]:
    """Return one host skill's full read-only SKILL.md for a client to import."""
    skill_name = str(name or "").strip()
    if not SKILL_NAME_RE.fullmatch(skill_name):
        raise SetupError("Use lowercase letters, digits, and hyphens for the skill name.")
    info = next(
        (item for item in ai_context.skill_index(include_disabled=True) if item.name == skill_name),
        None,
    )
    if info is None:
        raise SetupError(f"Unknown host skill: {skill_name}.", 404)
    root = local_ai.get_config().skills_dir.resolve()
    safe = ai_context._safe_skill_file(root, root / skill_name)
    if safe is None:
        raise SetupError(f"Unknown host skill: {skill_name}.", 404)
    try:
        raw = safe.read_text(encoding="utf-8", errors="replace")
        size = safe.stat().st_size
    except OSError as exc:
        raise SetupError("Could not read that host skill.", 500) from exc
    return {
        "name": info.name,
        "description": info.description,
        "size": size,
        "content": raw,
        "read_only": True,
    }


def _is_secret_arg_flag(text: str) -> bool:
    stripped = text.strip()
    if stripped.lower() in _SECRET_ARG_FLAGS:
        return True
    return bool(_SECRET_ARG_FLAG_RE.fullmatch(stripped))


def _redacted_args(args: Any) -> list[str]:
    if not isinstance(args, list):
        return []
    cleaned: list[str] = []
    hide_next = False
    for item in args[:24]:
        text = remote_links.redact_secret_text(str(item))
        if hide_next:
            cleaned.append("[redacted]")
            hide_next = False
            continue
        if _is_secret_arg_flag(text):
            cleaned.append(text)
            hide_next = True
            continue
        match = _SECRET_ASSIGN_RE.match(text)
        if match:
            cleaned.append(match.group(1) + match.group(2) + "[redacted]")
            continue
        cleaned.append(text)
    return cleaned


def _redacted_mcp_url(raw: Any) -> str | None:
    text = remote_links.redact_secret_text(str(raw or "")).strip()
    if not text:
        return None
    try:
        parsed = urlsplit(text)
    except ValueError:
        return "[redacted]"
    if not parsed.scheme or not parsed.netloc:
        return text
    host = (parsed.hostname or "").lower()
    if not host:
        return "[redacted]"
    netloc = f"{host}:{parsed.port}" if parsed.port else host
    # Query strings and fragments often carry API keys or presigned tokens.
    return urlunsplit((parsed.scheme, netloc, parsed.path, "", ""))


def _redacted_key_names(mapping: Any) -> list[str]:
    if not isinstance(mapping, dict):
        return []
    names: list[str] = []
    for key in sorted(mapping.keys(), key=str):
        text = str(key)
        names.append(text if _SAFE_KEY_NAME_RE.fullmatch(text) else "redacted")
    return names[:40]


def _library_mcp_entry(name: str, entry: dict[str, Any]) -> dict[str, Any]:
    command = str(entry.get("command") or "").strip()
    description = str(entry.get("description") or "").strip()[:200]
    transport = str(entry.get("transport") or "").strip().lower()
    item: dict[str, Any] = {
        "name": name,
        "command": remote_links.redact_secret_text(command)[:260] or None,
        "url": _redacted_mcp_url(entry.get("url")),
        "args": _redacted_args(entry.get("args")),
        "description": remote_links.redact_secret_text(description) or None,
    }
    if transport in {"sse", "http", "streamable-http", "stdio"}:
        item["transport"] = transport
    env_keys = _redacted_key_names(entry.get("env"))
    header_keys = _redacted_key_names(entry.get("headers"))
    if env_keys:
        item["env_keys"] = env_keys
    if header_keys:
        item["header_keys"] = header_keys
    raw_url = str(entry.get("url") or "")
    url_redacted = bool(raw_url and any(mark in raw_url for mark in ("?", "#", "@")))
    args_redacted = any("[redacted]" in value for value in item["args"])
    # Values from env, headers, apiKey, token, URL secrets, and unknown fields are never returned.
    item["secrets_redacted"] = bool(env_keys or header_keys or url_redacted or args_redacted)
    return item


def mcp_library() -> dict[str, Any]:
    """List host MCP definitions with secret environment values removed."""
    servers = _read_mcp_doc().get("mcpServers", {})
    items = [
        _library_mcp_entry(str(name), entry)
        for name, entry in sorted(servers.items())
        if isinstance(entry, dict) and MCP_NAME_RE.fullmatch(str(name))
    ]
    return {
        "servers": items,
        "plugins": items,
        "count": len(items),
        "read_only": True,
    }
