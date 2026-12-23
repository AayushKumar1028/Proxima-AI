"""Multi-provider orchestrator and mandatory Ollama QA pass (desktop mode).

Desktop requests first get a cloud draft from the best enabled provider for the
task type, then a local Ollama review and rewrite guided by AGENTS.md, the
matching skill playbook, MCP context, and user memory. Web mode never reaches
this module: server.py sends web requests to the Playwright worker pool, with
local Ollama as the final fallback.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable

import ai_context
import local_ai
import providers
from local_ai import AIError, AIFormatError, AIUnavailable, AIResult, OllamaUnavailable, extract_json

log = logging.getLogger("proxima.orchestrator")

TASK_TYPES = ("research", "code", "general")
TASK_POOLS = providers.ROUTING_POOLS

_USAGE: dict[str, int] = {}
_USAGE_LOCK = threading.Lock()

CODE_WORDS = re.compile(
    r"\b(code|coding|program|script|python|javascript|typescript|react|node|rust|golang|java|kotlin|swift|"
    r"sql|regex|function|refactor|debug|debugging|compile|compiler|stack trace|traceback|exception|algorithm|"
    r"api|html|css|bash|shell command|git|unit test|pytest|openscad|scad|stl|3d[- ]print(?:able|ing)?|cad|"
    r"database|query|class|component)\b",
    re.IGNORECASE,
)
RESEARCH_WORDS = re.compile(
    r"\b(research|brief|fact[- ]?check|compare|comparison|versus|vs\.?|pros and cons|investigate|evidence|"
    r"sources?|look up|latest|news|market|trade-?offs?|difference between)\b",
    re.IGNORECASE,
)
# Strong coding intent: implementation verbs and code deliverables. Incidental code
# topic words (api, react, class, query) do not count as intent, so research prompts
# such as "Compare OpenAI API pricing vs Anthropic API pricing" stay research.
CODE_INTENT = re.compile(
    r"```|\b(code|coding|program|script|python|javascript|typescript|refactor|debug|debugging|compile|compiler|"
    r"stack trace|traceback|exception|algorithm|unit test|pytest|function|implement|openscad|scad|stl|"
    r"3d[- ]print(?:able|ing)?|cad|bash|shell command|regex|sql|database|html|css|"
    r"fix (?:this|the|my) (?:bug|code|function|error|api|script))\b",
    re.IGNORECASE,
)

QA_SYSTEM = (
    "You are Ollama QA, the final local reviewer inside Proxima. Review the draft answer for accuracy, "
    "formatting, code cleanliness, and adherence to AGENTS.md, the matching skill playbook, the MCP server "
    "list, and the user memory. Rewrite anything that needs improvement. Never add invented sources, links, "
    "prices, quotes, or statistics. Return ONLY one JSON object with this exact shape: "
    '{"final": <the complete polished answer>, "qa_notes": "<short notes: checks done and changes made>", "changed": true}. '
    "Set changed to false only when the draft needs no edits and final is the draft unchanged. "
    "When the draft must stay in a JSON format, final must be the corrected JSON object, not a string."
)


def reset_usage() -> None:
    with _USAGE_LOCK:
        _USAGE.clear()


def usage_snapshot() -> dict[str, int]:
    with _USAGE_LOCK:
        return dict(_USAGE)


def _bump_usage(provider_id: str) -> None:
    with _USAGE_LOCK:
        _USAGE[provider_id] = _USAGE.get(provider_id, 0) + 1


WORKER_BADGES = {
    "chatgpt": "CHATGPT",
    "ms_copilot": "COPILOT",
    "github_copilot": "GITHUB COPILOT",
}


def provider_badge(provider_id: str) -> str:
    """Uppercase badge name such as OLLAMA, CLAUDE, PERPLEXITY."""
    value = str(provider_id or "").strip().lower()
    if value in WORKER_BADGES:
        return WORKER_BADGES[value]
    if value in providers.PROVIDER_BADGES:
        return providers.PROVIDER_BADGES[value]
    return value.upper() if value else "OLLAMA"


def classify_task(message: str, *, route: str | None = None, explicit: str | None = None) -> str:
    """Pick the task type that decides which provider pool is used."""
    if explicit and explicit != "auto" and explicit in TASK_TYPES:
        return str(explicit)
    if route == "research":
        return "research"
    if route == "model":
        return "code"
    if route in ("pptx", "study"):
        return "general"
    text = str(message or "")
    has_research = bool(RESEARCH_WORDS.search(text))
    has_code_intent = bool(CODE_INTENT.search(text))
    if has_research and not has_code_intent:
        return "research"
    if "```" in text or has_code_intent or CODE_WORDS.search(text):
        return "code"
    if has_research:
        return "research"
    return "general"


def pick_provider(task_type: str, enabled: list[str] | None = None) -> str | None:
    """Choose the least-used enabled provider in the best pool for this task."""
    if enabled is None:
        enabled = providers.enabled_provider_ids()
    enabled_set = set(enabled)
    if not enabled_set:
        return None
    pool = TASK_POOLS.get(task_type if task_type in TASK_POOLS else "general", TASK_POOLS["general"])
    candidates = [pid for pid in pool["preferred"] if pid in enabled_set]
    if not candidates:
        candidates = [pid for pid in pool["secondary"] if pid in enabled_set]
    if not candidates:
        candidates = [pid for pid in providers.PROVIDER_IDS if pid in enabled_set]
    if not candidates:
        return None
    with _USAGE_LOCK:
        return min(candidates, key=lambda pid: (_USAGE.get(pid, 0), candidates.index(pid)))


def _fallback_order(task_type: str, enabled: list[str]) -> list[str]:
    pool = TASK_POOLS.get(task_type if task_type in TASK_POOLS else "general", TASK_POOLS["general"])
    ordered: list[str] = []
    first = pick_provider(task_type, enabled)
    if first:
        ordered.append(first)
    for group in (pool["preferred"], pool["secondary"], list(providers.PROVIDER_IDS)):
        for provider_id in group:
            if provider_id in enabled and provider_id not in ordered:
                ordered.append(provider_id)
    return ordered


def build_qa_prompt(draft: str, request: str, *, expect_json: bool, task_type: str) -> str:
    shape = "the corrected JSON object that fits the original task" if expect_json else "the complete polished answer"
    format_rule = (
        "5. Format: keep the exact JSON shape the original task asked for. Do not wrap it in Markdown fences.\n"
        if expect_json
        else ""
    )
    return (
        "Review and rewrite the draft below as Proxima's final answer.\n\n"
        f"Task type: {task_type}\n"
        "Check these items:\n"
        "1. Accuracy: keep supported facts, remove guesses, and never invent sources, links, prices, quotes, or statistics.\n"
        "2. Formatting: keep clean Markdown and preserve fenced code blocks with language tags.\n"
        "3. Code cleanliness: code must be complete, runnable, and free of placeholders or stray commentary.\n"
        "4. Adherence: follow AGENTS.md, the skill playbook, the MCP context, and user memory.\n"
        f"{format_rule}"
        f"\nReturn ONLY one JSON object: {{\"final\": <{shape}>, \"qa_notes\": \"short notes\", \"changed\": true|false}}\n\n"
        f"<original_request>\n{request}\n</original_request>\n\n"
        f"<draft>\n{draft}\n</draft>"
    )


def _qa_system(context_system: str) -> str:
    return QA_SYSTEM + "\n\nReview rules and context to follow:\n<context>\n" + context_system + "\n</context>"


async def _run_qa(
    draft: str,
    request: str,
    *,
    route: str,
    task_type: str,
    skill: str | None,
    context_message: str,
    memory_block: str,
    expect_json: bool,
    validate: Callable[[str], Any] | None,
) -> dict[str, Any]:
    """Run the mandatory local Ollama review and rewrite pass."""
    config = local_ai.get_config()
    outcome: dict[str, Any] = {
        "provider": "ollama",
        "model": config.ollama_model,
        "status": "unavailable",
        "changed": False,
        "notes": "",
        "error": None,
        "final": draft,
    }
    context = ai_context.build_context(
        context_message or request,
        route=route,
        skill=skill,
        memory_block=memory_block,
    )
    prompt = build_qa_prompt(draft, request, expect_json=expect_json, task_type=task_type)
    try:
        raw = await local_ai._ask_ollama(prompt, config, expect_json=True, system=_qa_system(context.system))
        data = extract_json(raw)
        final_raw = data.get("final")
        notes_raw = data.get("qa_notes")
        notes = " ".join(str(notes_raw).split())[:1000] if isinstance(notes_raw, str) and notes_raw.strip() else "Reviewed the draft."
        reported_changed = bool(data.get("changed"))
        if expect_json:
            if isinstance(final_raw, (dict, list)):
                final_text = json.dumps(final_raw, ensure_ascii=False)
            elif isinstance(final_raw, str) and final_raw.strip():
                final_text = final_raw.strip()
            else:
                raise AIFormatError("Ollama QA did not return a final JSON object.")
        else:
            if not isinstance(final_raw, str) or not final_raw.strip():
                raise AIFormatError("Ollama QA did not return a final answer.")
            final_text = final_raw.strip()
        if validate is not None:
            try:
                validate(final_text)
            except Exception as exc:  # noqa: BLE001 - invalid QA rewrite keeps the draft
                log.info("Ollama QA rewrite did not fit the required format: %s", exc)
                outcome.update(
                    {
                        "status": "kept_draft",
                        "changed": False,
                        "final": draft,
                        "notes": notes + " The QA rewrite did not fit the required format, so the cloud draft was kept.",
                    }
                )
                return outcome
        changed = reported_changed or (final_text.strip() != draft.strip())
        outcome.update({"status": "ok", "changed": changed, "final": final_text, "notes": notes})
        return outcome
    except (OllamaUnavailable, AIFormatError, AIError) as exc:
        log.warning("Ollama QA pass unavailable: %s", exc)
        outcome.update(
            {
                "status": "unavailable",
                "error": " ".join(str(exc).split())[:400],
                "notes": "Ollama QA could not finish. The original cloud draft is shown.",
            }
        )
        return outcome
    except Exception:  # noqa: BLE001
        log.exception("Ollama QA pass crashed")
        outcome.update(
            {
                "status": "unavailable",
                "error": "Ollama QA failed on the server.",
                "notes": "Ollama QA could not finish. The original cloud draft is shown.",
            }
        )
        return outcome


@dataclass
class OrchestrationResult:
    task_type: str
    provider: str
    model: str
    draft: str
    final: str
    qa: dict[str, Any] = field(default_factory=dict)
    badge: str = ""
    attempted: list[dict[str, Any]] = field(default_factory=list)
    fallback: bool = False
    elapsed_ms: int = 0
    mode: str = "desktop"

    def public_dict(self) -> dict[str, Any]:
        qa_public = {key: value for key, value in self.qa.items() if key != "final"}
        return {
            "mode": self.mode,
            "task_type": self.task_type,
            "provider": self.provider,
            "model": self.model,
            "badge": self.badge,
            "draft": self.draft,
            "final": self.final,
            "qa": qa_public,
            "attempted": list(self.attempted),
            "fallback": self.fallback,
            "elapsed_ms": self.elapsed_ms,
        }


def _elapsed(started: float) -> int:
    return int(max(0.0, (time.perf_counter() - started) * 1000))


async def _local_result(
    prompt: str,
    *,
    context_system: str,
    expect_json: bool,
    task_type: str,
    started: float,
    attempted: list[dict[str, Any]],
    fallback: bool,
    badge: str,
    notes: str,
) -> OrchestrationResult:
    local: AIResult = await local_ai.ask_detailed(prompt, None, expect_json=expect_json, system=context_system)
    config = local_ai.get_config()
    qa = {
        "provider": "ollama",
        "model": local.model or config.ollama_model,
        "status": "skipped",
        "changed": False,
        "notes": notes,
        "error": None,
    }
    return OrchestrationResult(
        task_type=task_type,
        provider=local.provider,
        model=local.model or config.ollama_model,
        draft=local.text,
        final=local.text,
        qa=qa,
        badge=badge,
        attempted=attempted,
        fallback=fallback,
        elapsed_ms=_elapsed(started),
    )


async def orchestrate(
    prompt: str,
    *,
    route: str = "chat",
    task_type: str | None = None,
    skill: str | None = None,
    context_message: str | None = None,
    memory_block: str = "",
    expect_json: bool = False,
    validate: Callable[[str], Any] | None = None,
) -> OrchestrationResult:
    """Generate a cloud draft, then run the mandatory Ollama QA/rewrite pass.

    If no provider is enabled (or every enabled provider fails), local Ollama
    answers alone and the result is marked as local or fallback.
    """
    started = time.perf_counter()
    request_text = (prompt or "").strip()
    if not request_text:
        raise AIError("Prompt is required.")
    message = (context_message or request_text).strip()
    resolved_task = classify_task(message, route=route, explicit=task_type)
    context = ai_context.build_context(message, route=route, skill=skill, memory_block=memory_block)
    enabled = providers.enabled_provider_ids()

    if not enabled:
        return await _local_result(
            request_text,
            context_system=context.system,
            expect_json=expect_json,
            task_type=resolved_task,
            started=started,
            attempted=[],
            fallback=False,
            badge="OLLAMA",
            notes="No cloud providers are enabled. Ollama answered locally, so no QA rewrite was needed.",
        )

    attempted: list[dict[str, Any]] = []
    chosen: str | None = None
    chosen_model = ""
    draft_text = ""
    for provider_id in _fallback_order(resolved_task, enabled):
        try:
            draft = await providers.complete(
                provider_id,
                system=context.system,
                user=request_text,
                expect_json=expect_json,
            )
        except (providers.ProviderError, AIError) as exc:
            attempted.append({"provider": provider_id, "ok": False, "error": " ".join(str(exc).split())[:300]})
            log.warning("Provider %s failed: %s", provider_id, exc)
            continue
        attempted.append({"provider": provider_id, "ok": True, "error": None})
        chosen = provider_id
        chosen_model = draft.model
        draft_text = draft.text
        _bump_usage(provider_id)
        break

    if chosen is None:
        try:
            return await _local_result(
                request_text,
                context_system=context.system,
                expect_json=expect_json,
                task_type=resolved_task,
                started=started,
                attempted=attempted,
                fallback=True,
                badge="OLLAMA FALLBACK",
                notes="Every enabled cloud provider failed. Ollama answered locally as a fallback.",
            )
        except AIError as exc:
            errors = "; ".join(f"{item['provider']}: {item['error']}" for item in attempted if item.get("error"))
            raise AIUnavailable(f"All enabled cloud providers failed ({errors}). Ollama fallback also failed: {exc}") from exc

    qa = await _run_qa(
        draft_text,
        request_text,
        route=route,
        task_type=resolved_task,
        skill=skill,
        context_message=message,
        memory_block=memory_block,
        expect_json=expect_json,
        validate=validate,
    )
    label = provider_badge(chosen)
    if qa["status"] in ("ok", "kept_draft"):
        badge = f"{label} + OLLAMA QA"
    else:
        badge = f"{label} + OLLAMA QA UNAVAILABLE"
    qa_public = {key: value for key, value in qa.items() if key != "final"}
    return OrchestrationResult(
        task_type=resolved_task,
        provider=chosen,
        model=chosen_model,
        draft=draft_text,
        final=str(qa.get("final", draft_text)),
        qa=qa_public,
        badge=badge,
        attempted=attempted,
        fallback=False,
        elapsed_ms=_elapsed(started),
    )
