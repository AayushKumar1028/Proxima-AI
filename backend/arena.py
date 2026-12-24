"""Compare / Arena Mode: one prompt, several providers, streaming results.

The module owns the in-memory arena registry, the parallel provider calls, and
the synthesis (best-answer) call. FastAPI route handlers live in server.py.
Provider calls use providers.complete and return the full text; the SSE routes
replay each finished answer in small deltas so the desktop columns stream.
"""
from __future__ import annotations

import asyncio
import logging
import math
import threading
import time
import uuid
from collections import OrderedDict
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

import providers

LOG = logging.getLogger("proxima.arena")

TERMINAL_RUN_STATUSES = frozenset({"done", "error", "cancelled"})
MIN_PROVIDERS = 2
MAX_PROVIDERS = 3
MAX_ARENAS = 40
SYNTHESIS_SOURCE_CHARS = 12000
SYNTHESIS_MAX_TOTAL_CHARS = 36000
ERROR_MAX_CHARS = 400

PROVIDER_LABELS = {
    "gemini": "Gemini",
    "openai": "ChatGPT",
    "claude": "Claude",
    "perplexity": "Perplexity",
    "grok": "Grok",
    "copilot": "GitHub Copilot",
}


class ArenaError(ValueError):
    """A client-visible arena validation or state error."""

    status_code = 422


class ArenaNotFound(ArenaError):
    status_code = 404


class ArenaConflict(ArenaError):
    status_code = 409


_LOCK = threading.RLock()
_ARENAS: "OrderedDict[str, dict[str, Any]]" = OrderedDict()
_TASKS: dict[str, set[asyncio.Task[Any]]] = {}


def estimate_tokens(text: str) -> int:
    """Estimate tokens from characters (about four characters per token)."""
    raw = str(text or "")
    if not raw.strip():
        return 0
    return max(1, int(math.ceil(len(raw) / 4)))


def provider_label(provider: str) -> str:
    return PROVIDER_LABELS.get(str(provider or ""), str(provider or "").title() or "Model")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _clean_error(error: BaseException | str) -> str:
    message = " ".join(str(error or "").split())
    if not message:
        message = "The provider failed without an error message."
    return message[:ERROR_MAX_CHARS]


def _normalize_provider_ids(provider_ids: Any) -> list[str]:
    if not isinstance(provider_ids, (list, tuple)):
        raise ArenaError("Pick 2 or 3 providers to compare.")
    normalized: list[str] = []
    for item in provider_ids:
        provider = str(item or "").strip().lower()
        if provider not in PROVIDER_LABELS:
            raise ArenaError(f"Unknown provider: {provider or 'empty'}.")
        if provider in normalized:
            raise ArenaError("Pick each provider only once.")
        normalized.append(provider)
    if len(normalized) < MIN_PROVIDERS:
        raise ArenaError("Pick at least 2 providers to compare.")
    if len(normalized) > MAX_PROVIDERS:
        raise ArenaError("Pick up to 3 providers to compare.")
    return normalized


def _require_connected(provider_ids: list[str], enabled: list[str] | None) -> None:
    if enabled is None:
        return
    connected = {str(item).strip().lower() for item in enabled}
    missing = [provider for provider in provider_ids if provider not in connected]
    if missing:
        names = ", ".join(provider_label(provider) for provider in missing)
        raise ArenaError(
            f"{names} {'is' if len(missing) == 1 else 'are'} not connected. "
            "Connect at least 2 providers in Settings → Providers, then try again."
        )


def _run_public(run: dict[str, Any]) -> dict[str, Any]:
    text = str(run.get("text") or "")
    return {
        "provider": run.get("provider", ""),
        "label": run.get("label") or provider_label(run.get("provider", "")),
        "model": run.get("model") or "",
        "status": run.get("status", "queued"),
        "text": text,
        "chars": len(text),
        "tokens": int(run.get("tokens") or estimate_tokens(text)),
        "tokens_estimated": True,
        "latency_ms": run.get("latency_ms"),
        "error": run.get("error"),
        "started_at": run.get("started_at"),
        "finished_at": run.get("finished_at"),
    }


def _synthesis_public(synthesis: dict[str, Any] | None) -> dict[str, Any] | None:
    if not synthesis:
        return None
    text = str(synthesis.get("text") or "")
    return {
        "provider": synthesis.get("provider", ""),
        "label": synthesis.get("label") or provider_label(synthesis.get("provider", "")),
        "model": synthesis.get("model") or "",
        "status": synthesis.get("status", "queued"),
        "text": text,
        "chars": len(text),
        "tokens": int(synthesis.get("tokens") or estimate_tokens(text)),
        "tokens_estimated": True,
        "latency_ms": synthesis.get("latency_ms"),
        "error": synthesis.get("error"),
        "created_at": synthesis.get("created_at"),
        "finished_at": synthesis.get("finished_at"),
    }


def _public_snapshot(record: dict[str, Any]) -> dict[str, Any]:
    return {
        "arena_id": record["arena_id"],
        "prompt": record.get("prompt", ""),
        "status": record.get("status", "running"),
        "providers": [run["provider"] for run in record.get("runs", [])],
        "runs": [_run_public(run) for run in record.get("runs", [])],
        "synthesis": _synthesis_public(record.get("synthesis")),
        "created_at": record.get("created_at"),
        "updated_at": record.get("updated_at"),
        "finished_at": record.get("finished_at"),
    }


def _refresh_status_locked(record: dict[str, Any]) -> None:
    runs = record.get("runs", [])
    record["updated_at"] = _now_iso()
    if runs and all(run.get("status") in TERMINAL_RUN_STATUSES for run in runs):
        any_done = any(run.get("status") == "done" and str(run.get("text") or "").strip() for run in runs)
        record["status"] = "done" if any_done else "error"
        if not record.get("finished_at"):
            record["finished_at"] = _now_iso()
    else:
        record["status"] = "running"
        record["finished_at"] = None


def _drop_task(arena_id: str, task: asyncio.Task[Any]) -> None:
    with _LOCK:
        tasks = _TASKS.get(arena_id)
        if not tasks:
            return
        tasks.discard(task)
        if tasks:
            return
        record = _ARENAS.get(arena_id)
        synthesis = record.get("synthesis") if record else None
        if not synthesis or synthesis.get("status") not in ("queued", "running"):
            _TASKS.pop(arena_id, None)


def _track_task_locked(arena_id: str, task: asyncio.Task[Any]) -> None:
    _TASKS.setdefault(arena_id, set()).add(task)
    task.add_done_callback(lambda finished, aid=arena_id: _drop_task(aid, finished))


def _cancel_tasks_locked(arena_id: str) -> None:
    tasks = list(_TASKS.pop(arena_id, set()))
    for task in tasks:
        if not task.done():
            task.cancel()


def _prune_locked() -> None:
    if len(_ARENAS) <= MAX_ARENAS:
        return
    for arena_id in list(_ARENAS.keys()):
        if len(_ARENAS) <= MAX_ARENAS:
            break
        record = _ARENAS.get(arena_id)
        if not record:
            continue
        if record.get("status") in ("running", "queued"):
            continue
        _ARENAS.pop(arena_id, None)
        _cancel_tasks_locked(arena_id)


def create_arena(
    provider_ids: Any,
    prompt: str,
    *,
    system_prompt: str = "",
    user_prompt: str = "",
    enabled_providers: list[str] | None = None,
) -> dict[str, Any]:
    """Create one arena record (queued runs) and return its public snapshot."""
    providers_list = _normalize_provider_ids(provider_ids)
    _require_connected(providers_list, enabled_providers)
    question = str(prompt or "").strip()
    if not question:
        raise ArenaError("Type a prompt to compare.")
    now = _now_iso()
    arena_id = f"arena-{uuid.uuid4().hex[:12]}"
    runs = [
        {
            "provider": provider,
            "label": provider_label(provider),
            "model": "",
            "status": "queued",
            "text": "",
            "chars": 0,
            "tokens": 0,
            "latency_ms": None,
            "error": None,
            "started_at": None,
            "finished_at": None,
            "_started_perf": None,
        }
        for provider in providers_list
    ]
    record: dict[str, Any] = {
        "arena_id": arena_id,
        "prompt": question,
        "status": "running",
        "created_at": now,
        "updated_at": now,
        "finished_at": None,
        "runs": runs,
        "synthesis": None,
        "_system": str(system_prompt or ""),
        "_user": str(user_prompt or question),
        "_synthesis_system": "",
        "_synthesis_user": "",
    }
    with _LOCK:
        _ARENAS[arena_id] = record
        _prune_locked()
        return _public_snapshot(record)


def get_arena(arena_id: str) -> dict[str, Any] | None:
    with _LOCK:
        record = _ARENAS.get(str(arena_id or ""))
        if not record:
            return None
        return _public_snapshot(record)


def _get_locked(arena_id: str) -> dict[str, Any]:
    record = _ARENAS.get(str(arena_id or ""))
    if not record:
        raise ArenaNotFound("This comparison is no longer available.")
    return record


async def run_provider(
    arena_id: str,
    provider: str,
    system_prompt: str,
    user_prompt: str,
    *,
    complete: Callable[..., Awaitable[Any]] | None = None,
) -> None:
    """Run one provider call and store its text, latency, and token estimate."""
    engine = complete or providers.complete
    with _LOCK:
        record = _get_locked(arena_id)
        run = next((item for item in record["runs"] if item["provider"] == provider), None)
        if run is None:
            return
        run["status"] = "running"
        run["started_at"] = _now_iso()
        started = time.perf_counter()
        run["_started_perf"] = started
        _refresh_status_locked(record)
    try:
        result = await engine(provider, system=system_prompt, user=user_prompt, expect_json=False)
        text = str(getattr(result, "text", "") or "")
        if not text.strip():
            raise ArenaError("The provider returned an empty response.")
        model = str(getattr(result, "model", "") or "")
        latency_ms = max(1, int(round((time.perf_counter() - started) * 1000)))
        with _LOCK:
            record = _ARENAS.get(arena_id)
            if not record:
                return
            run = next((item for item in record["runs"] if item["provider"] == provider), None)
            if run is None:
                return
            run["status"] = "done"
            run["text"] = text
            run["chars"] = len(text)
            run["tokens"] = estimate_tokens(text)
            run["model"] = model
            run["latency_ms"] = latency_ms
            run["error"] = None
            run["finished_at"] = _now_iso()
            run.pop("_started_perf", None)
            _refresh_status_locked(record)
    except asyncio.CancelledError:
        with _LOCK:
            record = _ARENAS.get(arena_id)
            if record:
                run = next((item for item in record["runs"] if item["provider"] == provider), None)
                if run and run.get("status") not in TERMINAL_RUN_STATUSES:
                    run["status"] = "cancelled"
                    run["error"] = "The comparison was cancelled."
                    run["finished_at"] = _now_iso()
                    run.pop("_started_perf", None)
                    _refresh_status_locked(record)
        raise
    except Exception as exc:  # Provider failures stay inside their own column.
        LOG.warning("Arena provider %s failed: %s", provider, _clean_error(exc))
        latency_ms = max(1, int(round((time.perf_counter() - started) * 1000)))
        with _LOCK:
            record = _ARENAS.get(arena_id)
            if not record:
                return
            run = next((item for item in record["runs"] if item["provider"] == provider), None)
            if run is None:
                return
            run["status"] = "error"
            run["text"] = ""
            run["chars"] = 0
            run["tokens"] = 0
            run["latency_ms"] = latency_ms
            run["error"] = _clean_error(exc)
            run["finished_at"] = _now_iso()
            run.pop("_started_perf", None)
            _refresh_status_locked(record)


def launch_arena(arena_id: str) -> list[asyncio.Task[Any]]:
    """Start one asyncio task per queued provider run."""
    with _LOCK:
        record = _get_locked(arena_id)
        provider_ids = [run["provider"] for run in record["runs"]]
        system_prompt = str(record.get("_system") or "")
        user_prompt = str(record.get("_user") or record.get("prompt") or "")
    tasks: list[asyncio.Task[Any]] = []
    for provider in provider_ids:
        task = asyncio.create_task(run_provider(arena_id, provider, system_prompt, user_prompt))
        tasks.append(task)
    with _LOCK:
        for task in tasks:
            _track_task_locked(arena_id, task)
    return tasks


def _truncate_source(text: str) -> str:
    clean = str(text or "").strip()
    if len(clean) <= SYNTHESIS_SOURCE_CHARS:
        return clean
    return clean[:SYNTHESIS_SOURCE_CHARS].rstrip() + "\n\n[Response shortened for synthesis.]"


def _escape_response_marker(text: str) -> str:
    return str(text or "").replace("</response", "&lt;/response")


def _build_synthesis_prompts(record: dict[str, Any]) -> tuple[str, str]:
    prompt = str(record.get("prompt") or "").strip()
    blocks: list[str] = []
    used_chars = 0
    for run in record.get("runs", []):
        if run.get("status") != "done" or not str(run.get("text") or "").strip():
            continue
        source = _truncate_source(str(run.get("text") or ""))
        remaining = SYNTHESIS_MAX_TOTAL_CHARS - used_chars
        if remaining <= 0:
            break
        if len(source) > remaining:
            source = source[:remaining].rstrip() + "\n\n[Response shortened for synthesis.]"
        used_chars += len(source)
        label = str(run.get("label") or provider_label(run.get("provider", "")))
        model = str(run.get("model") or "").strip()
        header = f'Response from {label}' + (f" ({model})" if model else "")
        blocks.append(f'<response provider="{_escape_response_marker(label)}">\n{header}:\n{_escape_response_marker(source)}\n</response>')
    system_base = str(record.get("_system") or "").strip()
    synthesis_rules = (
        "You are synthesizing one best final answer from several candidate responses. "
        "Combine the strongest accurate parts of every candidate into one clean, complete answer "
        "for the original request. Resolve disagreements by choosing the best-supported answer. "
        "Preserve useful structure, code blocks, and citation labels from the candidates. "
        "Do not mention the candidates, the models that wrote them, or this synthesis process "
        "in the final answer. Return only the final answer in clean Markdown."
    )
    system_prompt = f"{synthesis_rules}\n\n{system_base}" if system_base else synthesis_rules
    user_prompt = (
        "Original user request:\n"
        f"{prompt}\n\n"
        "Candidate responses:\n"
        f"{chr(10).join(blocks)}\n\n"
        "Write the single best answer for the user now."
    )
    return system_prompt, user_prompt


def begin_synthesis(
    arena_id: str,
    provider: Any,
    *,
    enabled_providers: list[str] | None = None,
) -> dict[str, Any]:
    """Validate a synthesis request and mark it queued on the arena record."""
    chosen = str(provider or "").strip().lower()
    if chosen not in PROVIDER_LABELS:
        raise ArenaError("Pick a connected model to synthesize the best answer.")
    with _LOCK:
        record = _get_locked(arena_id)
        _require_connected([chosen], enabled_providers)
        done_runs = [
            run for run in record.get("runs", [])
            if run.get("status") == "done" and str(run.get("text") or "").strip()
        ]
        if not done_runs:
            raise ArenaConflict("No completed responses are ready to synthesize yet.")
        current = record.get("synthesis")
        if current and current.get("status") in ("queued", "running"):
            raise ArenaConflict("Synthesis is already running for this comparison.")
        synthesis_system, synthesis_user = _build_synthesis_prompts(record)
        now = _now_iso()
        record["synthesis"] = {
            "provider": chosen,
            "label": provider_label(chosen),
            "model": "",
            "status": "queued",
            "text": "",
            "chars": 0,
            "tokens": 0,
            "latency_ms": None,
            "error": None,
            "created_at": now,
            "finished_at": None,
        }
        record["_synthesis_system"] = synthesis_system
        record["_synthesis_user"] = synthesis_user
        record["updated_at"] = now
        return _public_snapshot(record)


async def run_synthesis(
    arena_id: str,
    provider: str,
    *,
    complete: Callable[..., Awaitable[Any]] | None = None,
) -> None:
    """Call the chosen model and store the synthesized answer."""
    engine = complete or providers.complete
    with _LOCK:
        record = _get_locked(arena_id)
        synthesis = record.get("synthesis")
        if not synthesis or synthesis.get("provider") != provider:
            raise ArenaConflict("Start synthesis before streaming its answer.")
        synthesis["status"] = "running"
        synthesis["started_at"] = _now_iso()
        started = time.perf_counter()
        system_prompt = str(record.get("_synthesis_system") or "")
        user_prompt = str(record.get("_synthesis_user") or "")
        record["updated_at"] = _now_iso()
    try:
        result = await engine(provider, system=system_prompt, user=user_prompt, expect_json=False)
        text = str(getattr(result, "text", "") or "")
        if not text.strip():
            raise ArenaError("The model returned an empty synthesized answer.")
        model = str(getattr(result, "model", "") or "")
        latency_ms = max(1, int(round((time.perf_counter() - started) * 1000)))
        with _LOCK:
            record = _ARENAS.get(arena_id)
            if not record:
                return
            synthesis = record.get("synthesis")
            if not synthesis or synthesis.get("provider") != provider:
                return
            synthesis["status"] = "done"
            synthesis["text"] = text
            synthesis["chars"] = len(text)
            synthesis["tokens"] = estimate_tokens(text)
            synthesis["model"] = model
            synthesis["latency_ms"] = latency_ms
            synthesis["error"] = None
            synthesis["finished_at"] = _now_iso()
            record["updated_at"] = synthesis["finished_at"]
    except asyncio.CancelledError:
        with _LOCK:
            record = _ARENAS.get(arena_id)
            if record:
                synthesis = record.get("synthesis")
                if synthesis and synthesis.get("provider") == provider and synthesis.get("status") in ("queued", "running"):
                    synthesis["status"] = "error"
                    synthesis["error"] = "Synthesis was cancelled."
                    synthesis["finished_at"] = _now_iso()
                    record["updated_at"] = synthesis["finished_at"]
        raise
    except Exception as exc:
        LOG.warning("Arena synthesis with %s failed: %s", provider, _clean_error(exc))
        latency_ms = max(1, int(round((time.perf_counter() - started) * 1000)))
        with _LOCK:
            record = _ARENAS.get(arena_id)
            if not record:
                return
            synthesis = record.get("synthesis")
            if not synthesis or synthesis.get("provider") != provider:
                return
            synthesis["status"] = "error"
            synthesis["text"] = ""
            synthesis["chars"] = 0
            synthesis["tokens"] = 0
            synthesis["latency_ms"] = latency_ms
            synthesis["error"] = _clean_error(exc)
            synthesis["finished_at"] = _now_iso()
            record["updated_at"] = synthesis["finished_at"]


def launch_synthesis(
    arena_id: str,
    provider: Any,
    *,
    enabled_providers: list[str] | None = None,
) -> tuple[dict[str, Any], asyncio.Task[Any]]:
    """Begin synthesis and schedule its provider call."""
    snapshot = begin_synthesis(arena_id, provider, enabled_providers=enabled_providers)
    chosen = str(provider or "").strip().lower()
    task = asyncio.create_task(run_synthesis(arena_id, chosen))
    with _LOCK:
        _track_task_locked(arena_id, task)
    return snapshot, task


def clear_all() -> None:
    """Clear all records and cancel pending tasks (used by tests and shutdown)."""
    with _LOCK:
        for arena_id in list(_TASKS.keys()):
            _cancel_tasks_locked(arena_id)
        _TASKS.clear()
        _ARENAS.clear()
