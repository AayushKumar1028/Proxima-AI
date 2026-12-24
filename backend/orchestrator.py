"""Desktop strict category router, provider fallback, and Ollama QA pass.

Prompts are classified into one strict category with instant slash/keyword
rules. Ambiguous prompts ask the local Ollama classifier, then fall back to
``general`` when Ollama cannot answer.

Category defaults:
- cad -> local OpenSCAD worker (never a cloud provider, never Gemini)
- code -> GitHub Copilot, fallback Claude -> Ollama
- research -> Perplexity, fallback ChatGPT -> Gemini -> Ollama
- study -> local /api/study builder (school-study-prep skill)
- pptx -> local /api/pptx builder (powerpoint-designer skill)
- general -> balanced Claude / Gemini / ChatGPT, fallback Ollama

The routing table is editable in Desktop Settings and stored with the other
local settings. Web mode never reaches this module.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from functools import lru_cache
from typing import Any, Callable

import ai_context
import local_ai
import providers
from local_ai import AIError, AIFormatError, AIUnavailable, AIResult, OllamaUnavailable, extract_json

log = logging.getLogger("proxima.orchestrator")

CATEGORIES = ("cad", "code", "research", "study", "pptx", "general")
TASK_TYPES = ("research", "code", "general")  # legacy public API values
TASK_POOLS = providers.ROUTING_POOLS

_USAGE: dict[str, int] = {}
_USAGE_LOCK = threading.Lock()
_WRITE_LOCK = threading.RLock()

# ---- Strict classifier rules -------------------------------------------------

CAD_WORDS = re.compile(
    r"\b(openscad|scad|stls?|3d[- ]?print(?:able|ed|ing)?|"
    r"3d[- ]?(?:models?|modell?ing|parts?|designs?|objects?|files?)|"
    r"cad|printable|phone stands?|wall mounts?|wall hooks?|brackets?|cable clips?|enclosures?|screw holes?|"
    r"parametric (?:parts?|models?)|"
    r"design (?:me )?(?:a|an) (?:parts?|hooks?|stands?|mounts?|brackets?|clips?|holders?|box(?:es)?|cases?|adapters?|connectors?|organi[sz]ers?))\b",
    re.IGNORECASE,
)
PPTX_WORDS = re.compile(
    r"\b(ppt|pptx|powerpoint|slide decks?|slides?|presentations?|keynote|decks?)\b",
    re.IGNORECASE,
)
STUDY_STRONG_WORDS = re.compile(
    r"\b(study kits?|study guides?|study sets?|study plans?|flash ?cards?|quiz(?:zes|zed)?|exams?(?: prep)?|"
    r"revision(?: notes?)?|revise|revising|memori[sz]e|test me|practice questions?|practice tests?)\b",
    re.IGNORECASE,
)
STUDY_WEAK_WORDS = re.compile(r"\b(study|studying)\b", re.IGNORECASE)
RESEARCH_WORDS = re.compile(
    r"\b(research|brief|fact[- ]?checks?|fact[- ]?checking|compare|comparisons?|versus|vs\.?|pros and cons|investigate|evidence|"
    r"sources?|look up|web lookup|search the web|latest|news|market|trade-?offs?|differences? between|"
    r"what(?:'s| is) new|current price|recent)\b",
    re.IGNORECASE,
)
CODE_INTENT = re.compile(
    r"```|\b(code|coding|programs?|scripts?|python|javascript|typescript|refactor(?:ing)?|debug|debugging|"
    r"compil(?:e|er|ing)|stack trace|traceback|exceptions?|algorithms?|unit tests?|pytest|functions?|implement(?:ing)?|"
    r"bash|shell commands?|regex|sql|databases?|html|css|components?|terminal(?: errors?)?|command not found|"
    r"npm error|pip error|syntax error|segfault|landing page|website|web app|"
    r"fix (?:this|the|my) (?:terminal )?(?:bug|code|function|error|api|scripts?))",
    re.IGNORECASE,
)
CODE_ACTION = re.compile(
    r"\b(debug(?:ging)?|refactor(?:ing)?|implement(?:ing)?|fix (?:this|the|my)|"
    r"write (?:a |an |me )?(?:python|javascript|typescript|bash|shell|sql|functions?|scripts?|programs?|code|class|components?|api|endpoints?)|"
    r"terminal|command not found|traceback|stack trace|syntax error|compil(?:e|ing))\b",
    re.IGNORECASE,
)
GENERAL_WORDS = re.compile(
    r"\b(write|writing|drafts?|drafting|brainstorm(?:ing)?|ideas?|poems?|stor(?:y|ies)|essays?|emails?|letters?|"
    r"summari[sz]e|summar(?:y|ies)|explain(?:ing)?|tell me|chat(?:ting)?|hello|hi|hey|jokes?|advice|translate|"
    r"rewrite|polish|notes?|outlines?|describe|plan(?:ning)?|help me)\b",
    re.IGNORECASE,
)

# ---- Routing table metadata --------------------------------------------------

TARGET_META: dict[str, dict[str, str]] = {
    "open": {
        "label": "Local OpenSCAD worker",
        "badge": "OPENSCAD",
        "kind": "local",
        "description": "Local OpenSCAD worker using .agents/skills/openscad-cad/SKILL.md and /api/model.",
    },
    "study": {
        "label": "Local study builder",
        "badge": "LOCAL",
        "kind": "local",
        "description": "Local /api/study builder using .agents/skills/school-study-prep/SKILL.md.",
    },
    "pptx": {
        "label": "Local deck builder",
        "badge": "LOCAL",
        "kind": "local",
        "description": "Local /api/pptx builder using .agents/skills/powerpoint-designer/SKILL.md.",
    },
    "ollama": {
        "label": "Ollama (local)",
        "badge": "OLLAMA",
        "kind": "local",
        "description": "Local Ollama fallback on the backend machine.",
    },
    "claude": {
        "label": "Claude",
        "badge": "CLAUDE",
        "kind": "cloud",
        "description": "Anthropic Claude desktop provider.",
    },
    "gemini": {
        "label": "Gemini",
        "badge": "GEMINI",
        "kind": "cloud",
        "description": "Google Gemini desktop provider.",
    },
    "openai": {
        "label": "ChatGPT",
        "badge": "CHATGPT",
        "kind": "cloud",
        "description": "OpenAI ChatGPT desktop provider.",
    },
    "copilot": {
        "label": "GitHub Copilot",
        "badge": "COPILOT",
        "kind": "cloud",
        "description": "GitHub Copilot desktop provider.",
    },
    "perplexity": {
        "label": "Perplexity",
        "badge": "PERPLEXITY",
        "kind": "cloud",
        "description": "Perplexity desktop provider.",
    },
    "grok": {
        "label": "Grok",
        "badge": "GROK",
        "kind": "cloud",
        "description": "xAI Grok desktop provider.",
    },
    "balanced": {
        "label": "Balanced · Claude / Gemini / ChatGPT",
        "badge": "BALANCED",
        "kind": "auto",
        "description": "Rotate across enabled Claude, Gemini, and ChatGPT providers, least used first.",
    },
}

CATEGORY_META: dict[str, dict[str, Any]] = {
    "cad": {
        "label": "CAD",
        "description": "3D models, OpenSCAD, STL, printable parts",
        "skill": "openscad-cad",
        "endpoint": "/api/model",
        "primary": "open",
        "fallbacks": ["ollama"],
        "options": ["open", "ollama"],
        "local": True,
    },
    "code": {
        "label": "Code",
        "description": "Coding, debugging, scripts, refactoring, terminal errors",
        "skill": None,
        "endpoint": None,
        "primary": "copilot",
        "fallbacks": ["claude", "ollama"],
        "options": ["copilot", "claude", "openai", "gemini", "perplexity", "grok", "ollama"],
        "local": False,
    },
    "research": {
        "label": "Research",
        "description": "Web lookup, comparisons, fact-checking, latest news",
        "skill": "research",
        "endpoint": None,
        "primary": "perplexity",
        "fallbacks": ["openai", "gemini", "ollama"],
        "options": ["perplexity", "openai", "gemini", "claude", "copilot", "grok", "ollama"],
        "local": False,
    },
    "study": {
        "label": "Study",
        "description": "Study guides, flashcards, quizzes, exam prep",
        "skill": "school-study-prep",
        "endpoint": "/api/study",
        "primary": "study",
        "fallbacks": ["ollama"],
        "options": ["study", "ollama"],
        "local": True,
    },
    "pptx": {
        "label": "PPTX",
        "description": "Slides, presentations, PowerPoint decks",
        "skill": "powerpoint-designer",
        "endpoint": "/api/pptx",
        "primary": "pptx",
        "fallbacks": ["ollama"],
        "options": ["pptx", "ollama"],
        "local": True,
    },
    "general": {
        "label": "General",
        "description": "Writing, brainstorming, everyday chat",
        "skill": None,
        "endpoint": None,
        "primary": "balanced",
        "fallbacks": ["ollama"],
        "options": ["balanced", "claude", "gemini", "openai", "copilot", "perplexity", "grok", "ollama"],
        "local": False,
    },
}

LOCAL_TARGETS = ("open", "study", "pptx")
CLOUD_TARGETS = tuple(providers.PROVIDER_IDS)
MAX_FALLBACKS = 6
GENERAL_BALANCED_POOL = ("claude", "gemini", "openai")


# ---- Smart Routing: lightweight intent classifier and editable rules --------

INTENTS = ("coding", "cad", "slides_docs", "deep_research", "quick_qa", "creative_writing")
INTENT_PRIORITY = ("cad", "slides_docs", "deep_research", "creative_writing", "coding", "quick_qa")
DEEP_RESEARCH_STRONG_KEYWORDS = frozenset(
    {
        "research", "fact-check", "fact check", "look up", "investigate", "latest news",
        "literature review", "market analysis", "sources", "web lookup", "search the web",
    }
)
INTENT_KEYWORD_LIMIT = 40
INTENT_KEYWORD_CHARS = 48

INTENT_META: dict[str, dict[str, Any]] = {
    "coding": {
        "label": "Coding",
        "best_for": "Best for coding",
        "description": "Code, debugging, scripts, APIs, and technical build questions.",
        "category": "code",
        "local": False,
    },
    "cad": {
        "label": "3D / CAD",
        "best_for": "Best for 3D / CAD",
        "description": "OpenSCAD models, STL parts, and 3D-printable designs.",
        "category": "cad",
        "local": True,
    },
    "slides_docs": {
        "label": "Slides / Docs",
        "best_for": "Best for slides & docs",
        "description": "Presentations, slide decks, documents, reports, proposals, and outlines.",
        "category": "pptx",
        "local": False,
    },
    "deep_research": {
        "label": "Deep research",
        "best_for": "Best for deep research",
        "description": "Comparisons, fact-checks, latest news, and source-backed briefs.",
        "category": "research",
        "local": False,
    },
    "quick_qa": {
        "label": "Quick Q&A",
        "best_for": "Best for quick Q&A",
        "description": "Short explanations, definitions, summaries, and everyday questions.",
        "category": "general",
        "local": False,
    },
    "creative_writing": {
        "label": "Creative writing",
        "best_for": "Best for creative writing",
        "description": "Poems, stories, emails, scripts, brainstorming, and polished prose.",
        "category": "general",
        "local": False,
    },
}

INTENT_DEFAULT_KEYWORDS: dict[str, tuple[str, ...]] = {
    "coding": (
        "code", "coding", "python", "javascript", "typescript", "react", "html", "css", "function",
        "debug", "refactor", "script", "bug", "error", "api", "sql", "regex", "git", "bash",
        "component", "database", "endpoint",
    ),
    "cad": (
        "openscad", "scad", "stl", "3d model", "3d print", "printable part", "cad", "bracket",
        "enclosure", "phone stand", "wall mount",
    ),
    "slides_docs": (
        "slides", "slide deck", "powerpoint", "presentation", "keynote", "deck", "document", "report",
        "proposal", "memo", "one-pager", "outline", "docs", "whitepaper", "spec",
    ),
    "deep_research": (
        "research", "compare", "comparison", "fact-check", "fact check", "latest news", "look up",
        "investigate", "sources", "literature review", "market analysis", "trade-offs", "versus",
    ),
    "quick_qa": (
        "explain", "what is", "what are", "how do", "how does", "how to", "why does", "define",
        "summarize", "summary", "quick question", "difference between", "tell me", "hello", "hi",
        "hey", "translate",
    ),
    "creative_writing": (
        "poem", "poems", "story", "stories", "essay", "essays", "song", "songs", "lyrics", "fiction",
        "narrative", "brainstorm", "creative", "email", "emails", "letter", "letters", "slogan",
        "tagline", "dialogue", "character", "novel", "blog post", "caption", "speech", "rap", "joke",
    ),
}

# Intents that can pick a preferred provider. CAD stays on its local worker route.
INTENT_TARGET_CATEGORY: dict[str, str] = {
    "coding": "code",
    "deep_research": "research",
    "slides_docs": "general",
    "quick_qa": "general",
    "creative_writing": "general",
}

CATEGORY_DEFAULT_INTENTS: dict[str, str] = {
    "cad": "cad",
    "code": "coding",
    "research": "deep_research",
    "pptx": "slides_docs",
    "study": "quick_qa",
    "general": "quick_qa",
}

INTENT_ROUTE_CATEGORY: dict[str, str] = {
    "coding": "code",
    "cad": "cad",
    "slides_docs": "general",
    "deep_research": "research",
    "quick_qa": "general",
    "creative_writing": "general",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def default_intent_rules() -> dict[str, dict[str, Any]]:
    return {
        intent_id: {"keywords": list(INTENT_DEFAULT_KEYWORDS[intent_id]), "target": "auto"}
        for intent_id in INTENTS
    }


def _intent_allowed_targets(intent_id: str) -> list[str]:
    category = INTENT_TARGET_CATEGORY.get(intent_id)
    if not category:
        return ["auto"]
    return ["auto", *CATEGORY_META[category]["options"]]


def _clean_keywords(raw: Any, intent_label: str) -> list[str]:
    if not isinstance(raw, list):
        raise RoutingConfigError("Cue words must be a list of words or phrases.")
    if len(raw) > INTENT_KEYWORD_LIMIT:
        raise RoutingConfigError(f"Use up to {INTENT_KEYWORD_LIMIT} cue words for {intent_label}.")
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, str):
            raise RoutingConfigError(f"Every cue word for {intent_label} must be text.")
        keyword = " ".join(item.strip().split())
        if not keyword:
            continue
        if len(keyword) > INTENT_KEYWORD_CHARS:
            raise RoutingConfigError(
                f"Each cue word for {intent_label} must be {INTENT_KEYWORD_CHARS} characters or fewer."
            )
        if any(ord(ch) < 32 for ch in keyword):
            raise RoutingConfigError(f"Cue words for {intent_label} cannot contain control characters.")
        folded = keyword.casefold()
        if folded in seen:
            continue
        seen.add(folded)
        cleaned.append(keyword)
    return cleaned


def _clean_intent_rule(intent_id: str, raw: Any, base: dict[str, Any]) -> dict[str, Any]:
    meta = INTENT_META[intent_id]
    entry = {"keywords": list(base["keywords"]), "target": str(base["target"])}
    if raw is None:
        return entry
    if not isinstance(raw, dict):
        raise RoutingConfigError(f"The rules for {meta['label']} must be an object with keywords and target.")
    unknown = sorted(set(raw.keys()) - {"keywords", "target"})
    if unknown:
        raise RoutingConfigError(f"Unknown field for {meta['label']}: {unknown[0]}.")
    if raw.get("keywords") is not None:
        entry["keywords"] = _clean_keywords(raw["keywords"], meta["label"])
    if raw.get("target") is not None:
        target = str(raw["target"]).strip().lower() or "auto"
        allowed = _intent_allowed_targets(intent_id)
        if target not in allowed:
            if intent_id == "cad":
                raise RoutingConfigError(
                    "3D / CAD always stays on the local CAD route. Change its worker in the routing table below."
                )
            raise RoutingConfigError(
                f"{meta['label']} cannot prefer {target}. Choose one of: {', '.join(allowed)}."
            )
        entry["target"] = target
    return entry


def get_intent_rules() -> dict[str, dict[str, Any]]:
    """Saved editable rules, merged over defaults for every intent."""
    result = default_intent_rules()
    raw = local_ai.read_settings().get("smart_routing_rules")
    if not isinstance(raw, dict):
        return result
    for intent_id in INTENTS:
        item = raw.get(intent_id)
        if not isinstance(item, dict):
            continue
        try:
            result[intent_id] = _clean_intent_rule(intent_id, item, result[intent_id])
        except RoutingConfigError:
            result[intent_id] = default_intent_rules()[intent_id]
    return result


def _write_intent_rules(rules: dict[str, dict[str, Any]]) -> None:
    with _WRITE_LOCK:
        local_ai.write_settings({"smart_routing_rules": rules})


def set_intent_rule(
    intent_id: str,
    *,
    keywords: list[str] | None = None,
    target: str | None = None,
    reset: bool = False,
) -> dict[str, Any]:
    """Update one intent's cue words or preferred provider."""
    name = str(intent_id or "").strip().lower()
    if name not in INTENT_META:
        raise RoutingConfigError(f"Unknown routing intent: {our_text(name)}.", status_code=404)
    rules = get_intent_rules()
    if reset:
        rules[name] = default_intent_rules()[name]
    else:
        raw: dict[str, Any] = {}
        if keywords is not None:
            raw["keywords"] = keywords
        if target is not None:
            raw["target"] = target
        rules[name] = _clean_intent_rule(name, raw, rules[name])
    _write_intent_rules(rules)
    return public_routing()


def reset_intent_rules() -> dict[str, Any]:
    with _WRITE_LOCK:
        local_ai.write_settings({"smart_routing_rules": None})
    return public_routing()


@lru_cache(maxsize=1024)
def _keyword_pattern(keyword: str) -> re.Pattern[str]:
    parts = [re.escape(part) for part in keyword.split()]
    return re.compile(
        r"(?<![A-Za-z0-9_])" + r"\s+".join(parts) + r"(?![A-Za-z0-9_])",
        re.IGNORECASE,
    )


def _intent_keyword_tier(intent_id: str, keyword: str, custom: bool) -> int:
    """Lower tiers win: custom rules, local/domain cues, strong research verbs, then the rest."""
    if custom:
        return 0
    if intent_id == "cad":
        return 1
    if intent_id == "deep_research":
        return 2 if keyword.casefold() in DEEP_RESEARCH_STRONG_KEYWORDS else 6
    if intent_id == "slides_docs":
        return 3
    if intent_id == "creative_writing":
        return 4
    if intent_id == "coding":
        return 5
    return 7


def _match_intent_keyword(text: str, rules: dict[str, dict[str, Any]]) -> tuple[str, str, bool] | None:
    """Pick the strongest cue-word match. Custom user rules always win first."""
    if not text:
        return None
    candidates: list[tuple[int, int, int, int, str, str, bool]] = []
    for intent_id in INTENTS:
        entry = rules.get(intent_id) or {}
        defaults = {item.casefold() for item in INTENT_DEFAULT_KEYWORDS[intent_id]}
        intent_order = INTENT_PRIORITY.index(intent_id)
        for keyword_index, raw_keyword in enumerate(entry.get("keywords") or []):
            keyword = " ".join(str(raw_keyword or "").strip().split())
            if not keyword:
                continue
            found = _keyword_pattern(keyword).search(text)
            if not found:
                continue
            custom = keyword.casefold() not in defaults
            tier = _intent_keyword_tier(intent_id, keyword, custom)
            candidates.append((tier, found.start(), intent_order, keyword_index, intent_id, keyword, custom))
    if not candidates:
        return None
    candidates.sort(key=lambda item: item[:4])
    _tier, _pos, _order, _kw_index, intent_id, keyword, custom = candidates[0]
    return intent_id, keyword, custom


def _category_for_intent_match(intent_id: str) -> str:
    if intent_id == "slides_docs":
        return "general"  # slide decks keep the local pptx category via legacy rules
    return INTENT_ROUTE_CATEGORY[intent_id]


def _prefer_editable_intent(legacy_category: str | None, text: str, rules: dict[str, dict[str, Any]]) -> str | None:
    """Let cue-word rules refine cloud routes without weakening local-only guards.

    Built-in code/research routes keep their strong intent for incidental topic
    words (for example "Compare OpenAI API pricing..."). User-added custom cue
    words and clear creative/document prompts can still refine those cloud routes.
    """
    match = _match_intent_keyword(text, rules)
    if not match:
        return legacy_category
    intent_id, _keyword, custom = match
    if legacy_category in ("cad", "pptx", "study"):
        return legacy_category
    natural = _category_for_intent_match(intent_id)
    if legacy_category is None:
        return natural
    if legacy_category == "general":
        return natural
    if legacy_category == "code":
        if custom or intent_id in ("creative_writing", "slides_docs"):
            return natural
        return legacy_category
    if legacy_category == "research":
        if custom or intent_id == "creative_writing":
            return natural
        return legacy_category
    return legacy_category


def _pack_intent(
    intent_id: str,
    category: str,
    matched: str,
    source: str,
    *,
    keyword: str | None = None,
    custom: bool = False,
) -> dict[str, Any]:
    meta = INTENT_META[intent_id]
    return {
        "intent": intent_id,
        "label": meta["label"],
        "best_for": meta["best_for"],
        "category": category,
        "matched": matched,
        "source": source,
        "keyword": keyword,
        "custom": custom,
    }


def classify_intent(
    message: str,
    *,
    category: str | None = None,
    route: str | None = None,
    explicit: str | None = None,
    rules: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Lightweight, network-free intent classifier over the six Smart Routing intents.

    Strict desktop categories map to their matching intent. Open-ended and
    general prompts use the user-editable cue words, then default to Quick Q&A.
    """
    text = str(message or "").strip()
    active_rules = rules if rules is not None else get_intent_rules()
    resolved_category = str(category or "").strip().lower()
    if resolved_category not in CATEGORY_META:
        resolved_category = ""
    forced = str(explicit or "").strip().lower()
    if forced in CATEGORY_META and forced != "general":
        return _pack_intent(
            CATEGORY_DEFAULT_INTENTS[forced],
            forced,
            f"Selected route: {CATEGORY_META[forced]['label']}",
            "explicit",
        )
    if forced == "general":
        resolved_category = "general"
    route_value = str(route or "").strip().lower()
    route_category = {"model": "cad", "pptx": "pptx", "study": "study", "research": "research"}.get(route_value)
    if not resolved_category and route_category:
        resolved_category = route_category
    if resolved_category and resolved_category != "general":
        intent_id = CATEGORY_DEFAULT_INTENTS[resolved_category]
        return _pack_intent(
            intent_id,
            resolved_category,
            f"Category rules: {CATEGORY_META[resolved_category]['label']}",
            "category",
        )
    match = _match_intent_keyword(text, active_rules)
    if match:
        intent_id, keyword, custom = match
        actual_category = resolved_category or INTENT_ROUTE_CATEGORY[intent_id]
        matched = f'Custom rule: "{keyword}"' if custom else f'Keyword: "{keyword}"'
        return _pack_intent(
            intent_id,
            actual_category,
            matched,
            "custom_rule" if custom else "keyword",
            keyword=keyword,
            custom=custom,
        )
    return _pack_intent("quick_qa", resolved_category or "general", "Default quick answer", "default")


# ---- Routing metadata (pill, reason, retry choices) ---------------------------


def _target_display_label(target_id: str) -> str:
    target = str(target_id or "").strip().lower()
    if target in TARGET_META:
        return str(TARGET_META[target]["label"]).replace(" (local)", "")
    aliases = {"github_copilot": "GitHub Copilot", "ms_copilot": "Copilot", "chatgpt": "ChatGPT"}
    if target in aliases:
        return aliases[target]
    if target == "balanced":
        return "Balanced"
    return provider_badge(target).title() if target else "Proxima"


def _normalize_target_id(value: str) -> str:
    target = str(value or "").strip().lower()
    aliases = {"chatgpt": "openai", "github_copilot": "copilot", "ms_copilot": "copilot"}
    return aliases.get(target, target)


def _retry_targets(category: str, current_target: str) -> list[dict[str, Any]]:
    meta = CATEGORY_META.get(category)
    if not meta or meta.get("local"):
        return []
    enabled = set(providers.enabled_provider_ids())
    rows: list[dict[str, Any]] = []
    for option in meta["options"]:
        if option in LOCAL_TARGETS or option == "balanced" or option not in TARGET_META:
            continue
        rows.append(
            {
                "id": option,
                "label": _target_display_label(option),
                "kind": TARGET_META[option]["kind"],
                "available": _target_available(option, enabled),
                "current": option == current_target,
            }
        )
    return rows


def build_routing_meta(
    message: str,
    *,
    category: str,
    provider: str,
    target: str = "",
    route: str | None = None,
    model: str = "",
) -> dict[str, Any]:
    """Explain a routed reply and list valid one-click retry providers."""
    category_value = str(category or "").strip().lower()
    if category_value not in CATEGORY_META:
        category_value = str(provider or "").strip().lower()
        if category_value not in CATEGORY_META:
            category_value = {"model": "cad", "pptx": "pptx", "study": "study", "research": "research"}.get(
                str(route or "").strip().lower(), "general"
            )
    target_id = _normalize_target_id(target or provider)
    if target_id not in TARGET_META:
        target_id = _normalize_target_id(provider) if _normalize_target_id(provider) in TARGET_META else target_id
    provider_value = str(provider or target_id or "ollama").strip().lower()
    info = classify_intent(message, category=category_value, route=route)
    target_label = _target_display_label(target_id)
    best_for = info["best_for"]
    local_only = bool(CATEGORY_META[category_value].get("local"))
    retry_targets = _retry_targets(category_value, target_id)
    return {
        "intent": info["intent"],
        "intent_label": info["label"],
        "best_for": best_for,
        "matched": info["matched"],
        "source": info["source"],
        "category": category_value,
        "provider": provider_value,
        "target": target_id,
        "target_label": target_label,
        "model": str(model or ""),
        "pill": f"Routed to {target_label} · {best_for}",
        "local_only": local_only,
        "retryable": (not local_only) and any(item["available"] and not item["current"] for item in retry_targets),
        "retry_targets": retry_targets,
    }


def apply_intent_target(
    targets: list[str],
    override: str | None,
    category: str,
    enabled: list[str] | None = None,
) -> list[str]:
    """Reorder a cloud fallback chain for an intent's preferred provider."""
    value = str(override or "auto").strip().lower()
    chain = list(targets)
    if value in ("", "auto"):
        return chain
    meta = CATEGORY_META.get(category)
    if not meta or meta.get("local") or value not in meta["options"]:
        return chain
    enabled_values = list(enabled) if enabled is not None else providers.enabled_provider_ids()
    if value == "balanced":
        enabled_set = {provider_id for provider_id in enabled_values if provider_id in CLOUD_TARGETS}
        order = _balanced_order(enabled_set)
        if not order:
            return chain
        return order + [target for target in chain if target not in order]
    return apply_preferred_target(chain, value, enabled_values)


# ---- Local routing stats (no telemetry) ---------------------------------------


def _normalize_routing_stats(raw: Any) -> dict[str, Any]:
    stats: dict[str, Any] = {"version": 1, "total_requests": 0, "total_ms": 0, "models": {}}
    if not isinstance(raw, dict):
        return stats
    models = raw.get("models")
    if not isinstance(models, dict):
        return stats
    for key, item in models.items():
        if not isinstance(item, dict):
            continue
        provider = str(item.get("provider") or "").strip().lower()[:48]
        model = str(item.get("model") or "").strip()[:120]
        try:
            count = int(item.get("count") or 0)
            total_ms = int(item.get("total_ms") or 0)
        except (TypeError, ValueError):
            continue
        if not provider or count <= 0:
            continue
        stats["models"][str(key)[:180]] = {
            "provider": provider,
            "model": model or provider,
            "count": count,
            "total_ms": max(0, total_ms),
            "last_used": str(item.get("last_used") or "")[:40],
        }
    stats["total_requests"] = sum(item["count"] for item in stats["models"].values())
    stats["total_ms"] = sum(item["total_ms"] for item in stats["models"].values())
    return stats


def record_route_stat(
    provider: str,
    model: str = "",
    elapsed_ms: int = 0,
    *,
    category: str = "",
    target: str = "",
    intent: str = "",
) -> None:
    """Increment local usage count and response time for one model. No network calls."""
    provider_value = str(provider or "unknown").strip().lower()[:48] or "unknown"
    model_value = str(model or "").strip()[:120] or provider_value
    try:
        elapsed = max(0, int(elapsed_ms or 0))
    except (TypeError, ValueError):
        elapsed = 0
    with _WRITE_LOCK:
        raw = local_ai.read_settings().get("routing_stats")
        stats = _normalize_routing_stats(raw)
        key = f"{provider_value}::{model_value.casefold()}"
        entry = stats["models"].get(key) or {
            "provider": provider_value,
            "model": model_value,
            "count": 0,
            "total_ms": 0,
            "last_used": "",
        }
        entry["provider"] = provider_value
        entry["model"] = model_value
        entry["count"] = int(entry.get("count") or 0) + 1
        entry["total_ms"] = int(entry.get("total_ms") or 0) + elapsed
        entry["last_used"] = _now_iso()
        stats["models"][key] = entry
        stats["total_requests"] = sum(item["count"] for item in stats["models"].values())
        stats["total_ms"] = sum(item["total_ms"] for item in stats["models"].values())
        local_ai.write_settings({"routing_stats": stats})


def routing_stats() -> dict[str, Any]:
    """Public local routing stats: usage count and average time per model."""
    with _WRITE_LOCK:
        raw = local_ai.read_settings().get("routing_stats")
    stats = _normalize_routing_stats(raw)
    rows: list[dict[str, Any]] = []
    for key, item in stats["models"].items():
        provider = item["provider"]
        model = item["model"]
        provider_label = _target_display_label(provider)
        display = provider_label
        if model and model.casefold() not in {provider.casefold(), provider_label.casefold()}:
            display = f"{provider_label} · {model}"
        count = int(item["count"])
        total_ms = int(item["total_ms"])
        rows.append(
            {
                "key": key,
                "provider": provider,
                "provider_label": provider_label,
                "model": model,
                "label": display,
                "count": count,
                "total_ms": total_ms,
                "average_ms": int(round(total_ms / count)) if count else 0,
                "last_used": item["last_used"],
            }
        )
    rows.sort(key=lambda row: (-row["count"], row["label"].casefold()))
    total_requests = sum(row["count"] for row in rows)
    total_ms = sum(row["total_ms"] for row in rows)
    return {
        "total_requests": total_requests,
        "total_ms": total_ms,
        "average_ms": int(round(total_ms / total_requests)) if total_requests else 0,
        "models": rows,
        "storage": "local_settings",
        "telemetry": False,
        "note": "Routing stats stay in this computer's local settings file. Nothing is sent externally.",
    }


def reset_routing_stats() -> dict[str, Any]:
    with _WRITE_LOCK:
        local_ai.write_settings({"routing_stats": None})
    return routing_stats()



class RoutingConfigError(ValueError):
    """A routing table update is not valid."""

    def __init__(self, message: str, status_code: int = 422):
        super().__init__(message)
        self.status_code = status_code


def default_routing() -> dict[str, dict[str, Any]]:
    return {
        category: {"primary": meta["primary"], "fallbacks": list(meta["fallbacks"])}
        for category, meta in CATEGORY_META.items()
    }


def route_badge(category: str, target: str) -> str:
    """Strict route badge such as ``CODE · COPILOT`` or ``CAD · OPENSCAD``."""
    meta = CATEGORY_META.get(str(category or "").strip().lower())
    target_meta = TARGET_META.get(str(target or "").strip().lower())
    if not meta or not target_meta:
        return "PROXIMA · ROUTE"
    return f"{meta['label'].upper()} · {target_meta['badge']}"


def primary_target(category: str) -> str:
    """The saved primary target for a category (defaults to ollama if unknown)."""
    category = str(category or "").strip().lower()
    if category not in CATEGORY_META:
        return "ollama"
    return str(get_routing()[category]["primary"])


def configured_badge(category: str) -> str:
    """Route badge for the primary target currently saved for a category."""
    if str(category or "").strip().lower() not in CATEGORY_META:
        return "PROXIMA · ROUTE"
    return route_badge(category, primary_target(category))


def _clean_routing_entry(category: str, raw: Any, base: dict[str, Any] | None = None) -> dict[str, Any]:
    meta = CATEGORY_META[category]
    allowed = set(meta["options"])
    if base is None:
        base = {"primary": meta["primary"], "fallbacks": list(meta["fallbacks"])}
    entry: dict[str, Any] = {"primary": base["primary"], "fallbacks": list(base["fallbacks"])}
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise RoutingConfigError(f"The route for {meta['label']} must be an object with primary and fallbacks.")
    if raw.get("primary") is not None:
        primary = str(raw.get("primary")).strip().lower()
        if primary not in allowed:
            raise RoutingConfigError(
                f"{primary or 'That target'} cannot handle {meta['label']}. Choose one of: {', '.join(meta['options'])}."
            )
        entry["primary"] = primary
    if raw.get("fallbacks") is not None:
        fallbacks = raw.get("fallbacks")
        if not isinstance(fallbacks, list):
            raise RoutingConfigError("Fallbacks must be a list of route targets.")
        cleaned: list[str] = []
        for item in fallbacks:
            target = str(item).strip().lower()
            if target not in allowed:
                raise RoutingConfigError(
                    f"{target or 'That fallback'} cannot handle {meta['label']}. Choose one of: {', '.join(meta['options'])}."
                )
            if target == entry["primary"] or target in cleaned:
                continue
            cleaned.append(target)
        entry["fallbacks"] = cleaned[:MAX_FALLBACKS]
    entry["fallbacks"] = [target for target in entry["fallbacks"] if target != entry["primary"] and target in allowed]
    return entry


def get_routing() -> dict[str, dict[str, Any]]:
    """Saved routing table, with defaults for missing or invalid entries."""
    result = default_routing()
    raw = local_ai.read_settings().get("routing")
    if not isinstance(raw, dict):
        return result
    for category in CATEGORIES:
        item = raw.get(category)
        if not isinstance(item, dict):
            continue
        try:
            result[category] = _clean_routing_entry(category, item, result[category])
        except RoutingConfigError:
            result[category] = default_routing()[category]
    return result


def _write_routing(config: dict[str, dict[str, Any]]) -> None:
    with _WRITE_LOCK:
        local_ai.write_settings({"routing": config})


def set_route(
    category: str,
    *,
    primary: str | None = None,
    fallbacks: list[str] | None = None,
    reset: bool = False,
) -> dict[str, Any]:
    """Update one category and return the public routing payload."""
    category = str(category or "").strip().lower()
    if category not in CATEGORY_META:
        raise RoutingConfigError(f"Unknown routing category: {category or '(empty)'}.", status_code=404)
    config = get_routing()
    if reset:
        entry = default_routing()[category]
    else:
        raw: dict[str, Any] = {}
        if primary is not None:
            raw["primary"] = primary
        if fallbacks is not None:
            raw["fallbacks"] = fallbacks
        entry = _clean_routing_entry(category, raw, config[category])
    config[category] = entry
    _write_routing(config)
    return public_routing()


def set_routes(updates: dict[str, Any]) -> dict[str, Any]:
    """Bulk update the routing table in one atomic settings write."""
    if not isinstance(updates, dict) or not updates:
        raise RoutingConfigError("Send at least one routing category to update.")
    config = get_routing()
    for raw_category, raw_entry in updates.items():
        category = str(raw_category or "").strip().lower()
        if category not in CATEGORY_META:
            raise RoutingConfigError(f"Unknown routing category: {category or '(empty)'}.", status_code=404)
        if raw_entry is None:
            raw_entry = {}
        if not isinstance(raw_entry, dict):
            raise RoutingConfigError(f"The route for {CATEGORY_META[category]['label']} must be an object.")
        if raw_entry.get("reset"):
            config[category] = default_routing()[category]
        else:
            config[category] = _clean_routing_entry(category, raw_entry, config[category])
    _write_routing(config)
    return public_routing()


def reset_routing() -> dict[str, Any]:
    config = default_routing()
    _write_routing(config)
    return public_routing()


def _target_available(target: str, enabled: set[str]) -> bool:
    if target in LOCAL_TARGETS or target == "ollama":
        return True
    if target == "balanced":
        return any(provider_id in enabled for provider_id in GENERAL_BALANCED_POOL) or bool(enabled & set(CLOUD_TARGETS))
    return target in enabled


def _public_intent(intent_id: str, rules: dict[str, dict[str, Any]], enabled: set[str]) -> dict[str, Any]:
    meta = INTENT_META[intent_id]
    defaults = default_intent_rules()[intent_id]
    rule = rules[intent_id]
    category = INTENT_META[intent_id]["category"]
    auto_description = {
        "cad": "Use the local CAD worker route (OpenSCAD or Ollama) from the routing table below.",
        "slides_docs": "Slide decks stay on the local deck builder; documents follow the General route.",
    }.get(intent_id, "Use the prompt's category route from the routing table below.")
    target_options: list[dict[str, Any]] = [
        {
            "id": "auto",
            "label": "Auto · use category route",
            "badge": "AUTO",
            "kind": "auto",
            "description": auto_description,
            "available": True,
        }
    ]
    target_category = INTENT_TARGET_CATEGORY.get(intent_id)
    if target_category:
        for option in CATEGORY_META[target_category]["options"]:
            if option == "balanced":
                option_meta = {
                    "label": "Balanced · Claude / Gemini / ChatGPT",
                    "badge": "BALANCED",
                    "kind": "cloud",
                    "description": "Rotate across enabled Claude, Gemini, and ChatGPT providers, least used first.",
                }
            else:
                option_meta = TARGET_META[option]
            target_options.append(
                {
                    "id": option,
                    "label": option_meta["label"],
                    "badge": option_meta["badge"],
                    "kind": option_meta["kind"],
                    "description": option_meta["description"],
                    "available": _target_available(option, enabled),
                }
            )
    return {
        "id": intent_id,
        "label": meta["label"],
        "best_for": meta["best_for"],
        "description": meta["description"],
        "category": category,
        "category_label": CATEGORY_META[category]["label"],
        "local": bool(meta.get("local")),
        "local_only": bool(meta.get("local")),
        "keywords": list(rule["keywords"]),
        "default_keywords": list(defaults["keywords"]),
        "keywords_customized": list(rule["keywords"]) != list(defaults["keywords"]),
        "target": rule["target"],
        "default_target": "auto",
        "target_customized": rule["target"] != "auto",
        "target_options": target_options,
        "route_note": {
            "cad": "Stays local. 3D / CAD runs on the local CAD worker route and never calls a cloud provider.",
            "slides_docs": "Slide decks always build on the local deck builder. Your provider choice applies to document, report, and outline requests.",
        }.get(
            intent_id,
            f"Uses the {CATEGORY_META[target_category]['label']} worker chain in the routing table unless you choose a preferred provider.",
        )
        if target_category
        else "Stays local. 3D / CAD runs on the local CAD worker route and never calls a cloud provider.",
    }


def public_routing() -> dict[str, Any]:
    """Public routing table for Desktop Settings, including targets and defaults."""
    config = get_routing()
    intent_rules = get_intent_rules()
    enabled = set(providers.enabled_provider_ids())
    categories: list[dict[str, Any]] = []
    for category in CATEGORIES:
        meta = CATEGORY_META[category]
        entry = config[category]
        options = [
            {
                "id": target,
                "label": TARGET_META[target]["label"],
                "badge": TARGET_META[target]["badge"],
                "kind": TARGET_META[target]["kind"],
                "description": TARGET_META[target]["description"],
                "available": _target_available(target, enabled),
            }
            for target in meta["options"]
        ]
        categories.append(
            {
                "id": category,
                "label": meta["label"],
                "description": meta["description"],
                "skill": meta["skill"],
                "skill_path": f".agents/skills/{meta['skill']}/SKILL.md" if meta["skill"] else None,
                "endpoint": meta["endpoint"],
                "local": meta["local"],
                "primary": entry["primary"],
                "fallbacks": list(entry["fallbacks"]),
                "options": options,
                "defaults": {"primary": meta["primary"], "fallbacks": list(meta["fallbacks"])},
            }
        )
    targets = []
    for target, meta in TARGET_META.items():
        targets.append(
            {
                "id": target,
                "label": meta["label"],
                "badge": meta["badge"],
                "kind": meta["kind"],
                "description": meta["description"],
                "available": _target_available(target, enabled),
            }
        )
    intents = [_public_intent(intent_id, intent_rules, enabled) for intent_id in INTENTS]
    return {
        "categories": categories,
        "intents": intents,
        "routing": config,
        "targets": targets,
        "badge_separator": "·",
        "classifier": "lightweight cue-word intent classifier with editable rules; local Ollama for ambiguous categories",
        "smart_routing": {
            "rules": intent_rules,
            "defaults": default_intent_rules(),
            "telemetry": False,
            "privacy": "Routing stats stay in this computer's local settings file. Nothing is sent to Proxima or any third party.",
        },
        "stats": routing_stats(),
    }


# ---- Classification ----------------------------------------------------------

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


def reset_usage() -> None:
    with _USAGE_LOCK:
        _USAGE.clear()


def usage_snapshot() -> dict[str, int]:
    with _USAGE_LOCK:
        return dict(_USAGE)


def _bump_usage(provider_id: str) -> None:
    with _USAGE_LOCK:
        _USAGE[provider_id] = _USAGE.get(provider_id, 0) + 1


def classify_rules(
    message: str,
    *,
    route: str | None = None,
    category: str | None = None,
    explicit: str | None = None,
) -> str | None:
    """Instant slash/keyword classification. Returns None when ambiguous."""
    if category:
        value = str(category).strip().lower()
        if value in CATEGORY_META:
            return value
        raise RoutingConfigError(f"Unknown routing category: {our_text(value)}.")
    if explicit and explicit != "auto":
        value = str(explicit).strip().lower()
        if value in CATEGORY_META:
            return value
        if value in TASK_TYPES:
            return value
    route_value = str(route or "").strip().lower()
    if route_value == "model":
        return "cad"
    if route_value in ("pptx", "study", "research"):
        return route_value
    text = str(message or "")
    legacy = _legacy_category(text)
    return _prefer_editable_intent(legacy, text, get_intent_rules())


def _legacy_category(text: str) -> str | None:
    """Built-in cue rules. Editable Smart Routing cue words can refine cloud routes."""
    if CAD_WORDS.search(text):
        return "cad"
    if PPTX_WORDS.search(text):
        return "pptx"
    if STUDY_STRONG_WORDS.search(text):
        return "study"
    has_research = bool(RESEARCH_WORDS.search(text))
    has_code = "```" in text or bool(CODE_INTENT.search(text))
    if has_research and has_code:
        return "code" if CODE_ACTION.search(text) else "research"
    if has_code:
        return "code"
    if has_research:
        return "research"
    if STUDY_WEAK_WORDS.search(text):
        return "study"
    if GENERAL_WORDS.search(text):
        return "general"
    return None


def our_text(value: str) -> str:
    """Small helper so an empty category value reads clearly in errors."""
    return str(value or "").strip() or "(empty)"


async def classify_with_ollama(message: str) -> str | None:
    """Ask local Ollama to classify an ambiguous prompt. Never raises."""
    try:
        guess = await local_ai.classify_category(message)
    except Exception:  # noqa: BLE001 - classifier fallback is always safe
        log.debug("Ollama intent classifier failed", exc_info=True)
        return None
    if isinstance(guess, str):
        value = guess.strip().lower()
        if value in CATEGORIES:
            return value
    return None


async def classify_category(
    message: str,
    *,
    route: str | None = None,
    category: str | None = None,
    explicit: str | None = None,
) -> str:
    """Strict category for a prompt: rules first, local Ollama if ambiguous."""
    resolved = classify_rules(message, route=route, category=category, explicit=explicit)
    if resolved:
        return resolved
    guess = await classify_with_ollama(message)
    return guess or "general"


def classify_task(message: str, *, route: str | None = None, explicit: str | None = None) -> str:
    """Legacy synchronous task-type classifier for the old three-task API."""
    category = classify_rules(message, route=route, explicit=explicit)
    if category is None:
        category = "general"
    return {"cad": "code", "study": "general", "pptx": "general"}.get(category, category)


# ---- Target resolution and fallback -----------------------------------------


def _balanced_order(enabled_set: set[str]) -> list[str]:
    preferred = [provider_id for provider_id in GENERAL_BALANCED_POOL if provider_id in enabled_set]
    others = [provider_id for provider_id in CLOUD_TARGETS if provider_id in enabled_set and provider_id not in preferred]
    with _USAGE_LOCK:
        preferred.sort(key=lambda pid: (_USAGE.get(pid, 0), GENERAL_BALANCED_POOL.index(pid)))
    return preferred + others


def resolve_targets(category: str, enabled: list[str] | None = None) -> list[str]:
    """Ordered fallback chain for a category, filtered to enabled cloud targets."""
    category = str(category or "").strip().lower()
    if category not in CATEGORY_META:
        category = "general"
    if enabled is None:
        enabled = providers.enabled_provider_ids()
    enabled_set = {provider_id for provider_id in enabled if provider_id in CLOUD_TARGETS}
    config = get_routing()[category]
    chain: list[str] = []

    def add(target: str) -> None:
        if target and target not in chain:
            chain.append(target)

    if category == "general" and config["primary"] == "balanced":
        for provider_id in _balanced_order(enabled_set):
            add(provider_id)
    else:
        add(config["primary"])
    for target in config["fallbacks"]:
        if target == "balanced":
            for provider_id in _balanced_order(enabled_set):
                add(provider_id)
        else:
            add(target)

    resolved: list[str] = []
    for target in chain:
        if target in LOCAL_TARGETS or target == "ollama":
            resolved.append(target)
        elif target in enabled_set:
            resolved.append(target)
    if "ollama" not in resolved:
        resolved.append("ollama")
    return resolved


def pick_provider(task_type: str, enabled: list[str] | None = None) -> str | None:
    """First enabled cloud provider for a category using the saved table."""
    category = task_type if task_type in CATEGORY_META else "general"
    if enabled is None:
        enabled = providers.enabled_provider_ids()
    enabled_set = {provider_id for provider_id in enabled if provider_id in CLOUD_TARGETS}
    if not enabled_set:
        return None
    for target in resolve_targets(category, list(enabled_set)):
        if target in enabled_set and target in CLOUD_TARGETS:
            return target
    return None


def _fallback_order(task_type: str, enabled: list[str]) -> list[str]:
    return resolve_targets(task_type if task_type in CATEGORY_META else "general", enabled)


def apply_preferred_target(
    targets: list[str], preferred: str | None, enabled: list[str] | None = None
) -> list[str]:
    """Reorder a resolved fallback chain to honor a project's default model."""
    chain = list(targets)
    value = str(preferred or "").strip().lower()
    if not value:
        return chain
    if value == "ollama":
        return ["ollama"]
    if value in chain:
        return [value] + [target for target in chain if target != value]
    if enabled and value in enabled and value in CLOUD_TARGETS:
        return [value] + chain
    return chain


# ---- QA pass -----------------------------------------------------------------

QA_SYSTEM = (
    "You are Ollama QA, the final local reviewer inside Proxima. Review the draft answer for accuracy, "
    "formatting, code cleanliness, and adherence to AGENTS.md, the matching skill playbook, the MCP server "
    "list, and the user memory. Rewrite anything that needs improvement. Never add invented sources, links, "
    "prices, quotes, or statistics. Return ONLY one JSON object with this exact shape: "
    '{"final": <the complete polished answer>, "qa_notes": "<short notes: checks done and changes made>", "changed": true}. '
    "Set changed to false only when the draft needs no edits and final is the draft unchanged. "
    "When the draft must stay in a JSON format, final must be the corrected JSON object, not a string."
)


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
    extra_context: str = "",
    project_context: str = "",
    knowledge_context: str = "",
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
        extra_context=extra_context,
        project_context=project_context,
        knowledge_context=knowledge_context,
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


# ---- Orchestration results ---------------------------------------------------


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
    category: str = ""
    target: str = ""
    route_badge: str = ""
    routing: dict[str, Any] = field(default_factory=dict)

    def public_dict(self) -> dict[str, Any]:
        qa_public = {key: value for key, value in self.qa.items() if key != "final"}
        return {
            "mode": self.mode,
            "task_type": self.task_type,
            "category": self.category or self.task_type,
            "target": self.target or self.provider,
            "route_badge": self.route_badge or self.badge,
            "provider": self.provider,
            "model": self.model,
            "badge": self.badge,
            "draft": self.draft,
            "final": self.final,
            "qa": qa_public,
            "attempted": list(self.attempted),
            "fallback": self.fallback,
            "elapsed_ms": self.elapsed_ms,
            "routing": dict(self.routing),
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
    category: str | None = None,
    target: str = "ollama",
    route_badge_text: str = "",
    provider_override: str | None = None,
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
    resolved_category = category or task_type
    return OrchestrationResult(
        task_type=task_type,
        category=resolved_category,
        target=target,
        route_badge=route_badge_text or badge,
        provider=provider_override or local.provider,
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
    category: str | None = None,
    skill: str | None = None,
    context_message: str | None = None,
    memory_block: str = "",
    extra_context: str = "",
    project_context: str = "",
    knowledge_context: str = "",
    expect_json: bool = False,
    validate: Callable[[str], Any] | None = None,
    preferred_target: str | None = None,
) -> OrchestrationResult:
    """Route a desktop request by strict category, then run cloud + Ollama QA.

    CAD, study, and PPTX use local workers (with the matching skill playbook)
    and never call a cloud provider. Cloud categories use the saved routing
    table order, then local Ollama as the last fallback.
    """
    started = time.perf_counter()
    request_text = (prompt or "").strip()
    if not request_text:
        raise AIError("Prompt is required.")
    message = (context_message or request_text).strip()
    explicit_category: str | None = None
    if category:
        explicit_category = str(category).strip().lower()
        if explicit_category not in CATEGORY_META:
            raise RoutingConfigError(f"Unknown routing category: {our_text(explicit_category)}.")
    elif task_type and task_type != "auto":
        explicit_category = str(task_type).strip().lower()
        if explicit_category not in CATEGORY_META:
            raise RoutingConfigError(f"Unknown routing category: {our_text(explicit_category)}.")

    resolved_category = await classify_category(
        message,
        route=route,
        category=explicit_category,
    )
    resolved_route = {
        "cad": "model",
        "study": "study",
        "pptx": "pptx",
        "research": "research",
    }.get(resolved_category, route if route in ("chat", "research", "model", "study", "pptx") else "chat")
    skill_name = skill or CATEGORY_META[resolved_category].get("skill")
    context = ai_context.build_context(
        message,
        route=resolved_route,
        skill=skill_name,
        memory_block=memory_block,
        extra_context=extra_context,
        project_context=project_context,
        knowledge_context=knowledge_context,
    )
    meta = CATEGORY_META[resolved_category]
    intent_info = classify_intent(message, category=resolved_category, route=route, explicit=explicit_category)
    intent_rules = get_intent_rules()

    if meta["local"]:
        entry = get_routing()[resolved_category]
        target = entry["primary"]
        badge = route_badge(resolved_category, target)
        notes = (
            f"{meta['label']} runs on the local {TARGET_META[target]['label']}. "
            "No cloud provider or API key is used, and no QA rewrite is needed."
        )
        local_outcome = await _local_result(
            request_text,
            context_system=context.system,
            expect_json=expect_json,
            task_type=resolved_category,
            started=started,
            attempted=[],
            fallback=False,
            badge=badge,
            notes=notes,
            category=resolved_category,
            target=target,
            route_badge_text=badge,
            provider_override=target,
        )
        local_outcome.routing = build_routing_meta(
            message,
            category=resolved_category,
            provider=local_outcome.provider,
            target=target,
            route=route,
            model=local_outcome.model,
        )
        return local_outcome

    enabled = providers.enabled_provider_ids()
    targets = resolve_targets(resolved_category, enabled)
    targets = apply_intent_target(targets, intent_rules[intent_info["intent"]]["target"], resolved_category, enabled)
    targets = apply_preferred_target(targets, preferred_target, enabled)
    attempted: list[dict[str, Any]] = []
    chosen: str | None = None
    chosen_model = ""
    draft_text = ""

    for target in targets:
        if target in LOCAL_TARGETS:
            # Local-only targets belong to local categories, not cloud fallback chains.
            continue
        if target == "ollama":
            fallback = bool(attempted)
            badge = "OLLAMA FALLBACK" if fallback else "OLLAMA"
            notes = (
                "Every enabled cloud provider failed. Ollama answered locally as a fallback."
                if fallback
                else "No cloud providers are enabled. Ollama answered locally, so no QA rewrite was needed."
            )
            try:
                local_outcome = await _local_result(
                    request_text,
                    context_system=context.system,
                    expect_json=expect_json,
                    task_type=resolved_category,
                    started=started,
                    attempted=attempted,
                    fallback=fallback,
                    badge=badge,
                    notes=notes,
                    category=resolved_category,
                    target="ollama",
                    route_badge_text=route_badge(resolved_category, "ollama"),
                )
                local_outcome.routing = build_routing_meta(
                    message,
                    category=resolved_category,
                    provider=local_outcome.provider,
                    target="ollama",
                    route=route,
                    model=local_outcome.model,
                )
                return local_outcome
            except AIError as exc:
                if not fallback:
                    raise
                errors = "; ".join(
                    f"{item['provider']}: {item['error']}" for item in attempted if item.get("error")
                )
                raise AIUnavailable(
                    f"All routed providers failed ({errors}). Ollama fallback also failed: {exc}"
                ) from exc
        try:
            draft = await providers.complete(
                target,
                system=context.system,
                user=request_text,
                expect_json=expect_json,
            )
        except (providers.ProviderError, AIError) as exc:
            attempted.append({"provider": target, "ok": False, "error": " ".join(str(exc).split())[:300]})
            log.warning("Provider %s failed: %s", target, exc)
            continue
        attempted.append({"provider": target, "ok": True, "error": None})
        chosen = target
        chosen_model = draft.model
        draft_text = draft.text
        _bump_usage(target)
        break

    if chosen is None:
        errors = "; ".join(f"{item['provider']}: {item['error']}" for item in attempted if item.get("error"))
        raise AIUnavailable(f"All routed providers failed ({errors or 'no enabled cloud provider'}).")

    qa = await _run_qa(
        draft_text,
        request_text,
        route=resolved_route,
        task_type=resolved_category,
        skill=skill_name,
        context_message=message,
        memory_block=memory_block,
        expect_json=expect_json,
        validate=validate,
        extra_context=extra_context,
        project_context=project_context,
        knowledge_context=knowledge_context,
    )
    label = provider_badge(chosen)
    if qa["status"] in ("ok", "kept_draft"):
        badge = f"{label} + OLLAMA QA"
    else:
        badge = f"{label} + OLLAMA QA UNAVAILABLE"
    qa_public = {key: value for key, value in qa.items() if key != "final"}
    return OrchestrationResult(
        task_type=resolved_category,
        category=resolved_category,
        target=chosen,
        route_badge=route_badge(resolved_category, chosen),
        provider=chosen,
        model=chosen_model,
        draft=draft_text,
        final=str(qa.get("final", draft_text)),
        qa=qa_public,
        badge=badge,
        attempted=attempted,
        fallback=False,
        elapsed_ms=_elapsed(started),
        routing=build_routing_meta(
            message,
            category=resolved_category,
            provider=chosen,
            target=chosen,
            route=route,
            model=chosen_model,
        ),
    )
