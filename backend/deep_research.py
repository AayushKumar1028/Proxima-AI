"""Deep Research Mode helpers: transparent query plan, source checks, and report shaping.

Pure functions live here so the backend workflow, API payloads, and unit tests
share one deterministic contract. No network calls happen in this module.
"""
from __future__ import annotations

import copy
import json
import re
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

STAGES: tuple[tuple[str, str], ...] = (
    ("planning", "Planning queries"),
    ("gathering", "Gathering sources"),
    ("cross_checking", "Cross-checking"),
    ("writing", "Writing report"),
)
STAGE_IDS = tuple(stage_id for stage_id, _label in STAGES)
STAGE_LABELS = dict(STAGES)
STAGE_INDEX = {stage_id: index for index, stage_id in enumerate(STAGE_IDS)}

MAX_QUERIES = 4
MAX_SOURCES = 10
MAX_FINDINGS = 8
MAX_TABLE_COLUMNS = 4
MAX_TABLE_ROWS = 6

_MD_LINK_RE = re.compile(r"\[([^\]\n]{1,160})\]\((https?://[^)\s]+)\)", re.IGNORECASE)
_BARE_URL_RE = re.compile(r"https?://[^\s<>\"'\]\)]+", re.IGNORECASE)
_CITATION_RE = re.compile(r"\[(\d{1,2})\]")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _clean(value: Any, limit: int = 400) -> str:
    text = " ".join(str(value if value is not None else "").split())
    return text[:limit].strip()


def _clean_multiline(value: Any, limit: int = 6000) -> str:
    text = str(value if value is not None else "").replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text[:limit].strip()


def _clean_url(value: Any) -> str:
    raw = str(value if value is not None else "").strip().strip("<>").rstrip(".,;:!?)]}'\"")
    if not raw or len(raw) > 600:
        return ""
    if not re.match(r"^https?://", raw, re.IGNORECASE):
        return ""
    try:
        parsed = urlparse(raw)
    except ValueError:
        return ""
    if not parsed.netloc or ("." not in parsed.netloc and parsed.netloc.lower() != "localhost"):
        return ""
    return raw


def _url_key(url: str) -> str:
    return re.sub(r"#.*$", "", str(url or "").strip()).rstrip("/").lower()


def domain_for(url: str) -> str:
    try:
        host = urlparse(url).netloc.lower()
    except ValueError:
        return ""
    if host.startswith("www."):
        host = host[4:]
    return host[:90]


def _strip_fences(text: str) -> str:
    raw = str(text or "").strip()
    match = re.match(r"^```(?:json|markdown|md)?\s*\r?\n([\s\S]*?)```\s*$", raw, re.IGNORECASE)
    return match.group(1).strip() if match else raw


def _looks_like_json(value: Any) -> bool:
    if isinstance(value, dict):
        return bool(value)
    if isinstance(value, list):
        return bool(value) and any(isinstance(item, (dict, list)) for item in value)
    return False


def try_parse_json(raw: Any) -> Any:
    """Extract the first JSON object or structured array from a model answer."""
    text = _strip_fences(str(raw or ""))
    if not text:
        return None
    candidates = [text]
    match = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if match:
        candidates.insert(0, match.group(1).strip())
    decoder = json.JSONDecoder()
    for candidate in candidates:
        if not candidate:
            continue
        try:
            parsed = json.loads(candidate)
        except (ValueError, TypeError):
            parsed = None
        if _looks_like_json(parsed):
            return parsed
        for index, char in enumerate(candidate):
            if char != "{":
                continue
            try:
                parsed, _end = decoder.raw_decode(candidate[index:])
            except (ValueError, TypeError):
                continue
            if _looks_like_json(parsed):
                return parsed
    return None


def require_json_object(raw: str) -> dict[str, Any]:
    """Validator for orchestrator/QA JSON-shaped replies."""
    parsed = try_parse_json(raw)
    if not isinstance(parsed, dict):
        raise ValueError("Expected a JSON object.")
    return parsed


# ---- Query planning ---------------------------------------------------------


def _comparison_subjects(question: str) -> tuple[str, str] | None:
    text = _clean(question, 300).rstrip("?. ").strip()
    text = re.sub(
        r"^(?:please\s+)?(?:compare|research|analy[sz]e|evaluate|look up)\s+",
        "",
        text,
        flags=re.IGNORECASE,
    )
    parts = re.split(r"\s+(?:vs\.?|versus)\s+", text, maxsplit=1, flags=re.IGNORECASE)
    if len(parts) != 2:
        return None
    left = _clean(parts[0].strip(" ,:;-"), 70)
    right = _clean(parts[1].strip(" ,:;-"), 70)
    if not left or not right:
        return None
    return left, right


def _unique_queries(items: list[str]) -> list[dict[str, Any]]:
    seen: set[str] = set()
    queries: list[dict[str, Any]] = []
    for raw in items:
        text = _clean(raw, 190).strip("? ")
        key = text.casefold()
        if not text or key in seen:
            continue
        seen.add(key)
        queries.append({"id": f"q{len(queries) + 1}", "text": text, "status": "pending"})
        if len(queries) >= MAX_QUERIES:
            break
    return queries


def build_queries(question: str) -> list[dict[str, Any]]:
    """Break a question into 3-4 transparent research queries."""
    clean = _clean(question, 300).strip() or "Research overview"
    base = _clean(clean.rstrip("?. "), 118).rstrip("?. ").strip()
    subjects = _comparison_subjects(clean)
    if subjects:
        left, right = subjects
        return _unique_queries(
            [
                f"{left} vs {right}: overview and key differences",
                f"{left}: strengths, weaknesses, pricing, and evidence",
                f"{right}: strengths, weaknesses, pricing, and evidence",
                f"{left} vs {right}: benchmarks, risks, and recent news",
            ]
        )
    return _unique_queries(
        [
            base,
            f"{base}: key facts and recent evidence",
            f"{base}: trade-offs, alternatives, and risks",
            f"{base}: expert views and real-world examples",
        ]
    )


def normalize_queries(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    queries: list[dict[str, Any]] = []
    for index, item in enumerate(raw[:MAX_QUERIES]):
        if isinstance(item, dict):
            text = _clean(item.get("text") or item.get("query"), 190)
            status = _clean(item.get("status"), 16).lower()
            query_id = _clean(item.get("id"), 16) or f"q{index + 1}"
        else:
            text = _clean(item, 190)
            status = ""
            query_id = f"q{index + 1}"
        if not text:
            continue
        if status not in ("pending", "active", "done"):
            status = "pending"
        queries.append({"id": query_id, "text": text, "status": status})
    return queries


# ---- Live state -------------------------------------------------------------


def initial_state(question: str, queries: Any = None) -> dict[str, Any]:
    clean = _clean(question, 400) or "Research question"
    planned = normalize_queries(queries) if queries is not None else build_queries(clean)
    now = _now_iso()
    stages = []
    for index, (stage_id, label) in enumerate(STAGES):
        stages.append(
            {
                "id": stage_id,
                "label": label,
                "status": "active" if index == 0 else "pending",
                "detail": "Breaking the question into focused queries." if index == 0 else "",
            }
        )
    return {
        "mode": "deep",
        "question": clean,
        "status": "running",
        "current_stage": "planning",
        "stages": stages,
        "queries": planned,
        "sources": [],
        "cross_checks": [],
        "last_event": "Planning research queries",
        "error": None,
        "stats": {
            "queries_total": len(planned),
            "queries_done": 0,
            "sources": 0,
            "checks": 0,
            "findings": 0,
            "citations": 0,
        },
        "started_at": now,
        "updated_at": now,
    }


def _state_sources(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    sources: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        url = _clean_url(item.get("url"))
        if not url:
            continue
        key = _url_key(url)
        if key in seen:
            continue
        seen.add(key)
        source_id = item.get("id")
        if not isinstance(source_id, int) or source_id < 1:
            source_id = len(sources) + 1
        sources.append(
            {
                "id": source_id,
                "title": _clean(item.get("title"), 160) or domain_for(url) or f"Source {source_id}",
                "url": url,
                "domain": domain_for(url),
                "snippet": _clean(item.get("snippet"), 320),
                "query": _clean(item.get("query"), 160),
            }
        )
        if len(sources) >= MAX_SOURCES:
            break
    return sources


def _state_checks(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    checks: list[dict[str, Any]] = []
    for index, item in enumerate(raw[:12]):
        if not isinstance(item, dict):
            continue
        status = _clean(item.get("status"), 16).lower()
        if status not in ("pass", "warn", "corrected"):
            status = "warn"
        checks.append(
            {
                "id": _clean(item.get("id"), 32) or f"check-{index + 1}",
                "label": _clean(item.get("label"), 80) or "Check",
                "status": status,
                "detail": _clean(item.get("detail"), 220),
            }
        )
    return checks


def apply_event(state: dict[str, Any] | None, event: dict[str, Any]) -> dict[str, Any]:
    """Apply one workflow event to a copy of the live research state."""
    next_state = copy.deepcopy(state) if isinstance(state, dict) else initial_state(event.get("question") or "")
    next_state.setdefault("stages", [])
    next_state.setdefault("queries", [])
    next_state.setdefault("sources", [])
    next_state.setdefault("cross_checks", [])
    next_state.setdefault("stats", {})
    next_state["updated_at"] = _now_iso()
    kind = _clean(event.get("type"), 32).lower()
    stages = next_state["stages"]

    def stage_by_id(stage_id: str) -> dict[str, Any] | None:
        for stage in stages:
            if isinstance(stage, dict) and stage.get("id") == stage_id:
                return stage
        return None

    if kind == "queries":
        planned = normalize_queries(event.get("queries"))
        if planned:
            next_state["queries"] = planned
            next_state["stats"]["queries_total"] = len(planned)
        next_state["last_event"] = _clean(event.get("detail"), 220) or "Planned research queries"
    elif kind == "stage":
        stage_id = _clean(event.get("stage"), 32).lower()
        status = _clean(event.get("status"), 16).lower()
        if stage_id not in STAGE_INDEX:
            return next_state
        for stage in stages:
            if not isinstance(stage, dict):
                continue
            sid = stage.get("id")
            if sid == stage_id:
                if status in ("active", "done", "error", "pending"):
                    stage["status"] = status
                if "detail" in event:
                    stage["detail"] = _clean(event.get("detail"), 300)
            elif status in ("active", "done") and sid in STAGE_INDEX and STAGE_INDEX[sid] < STAGE_INDEX[stage_id] and stage.get("status") == "active":
                stage["status"] = "done"
        if status == "error":
            next_state["status"] = "error"
            next_state["current_stage"] = stage_id
        elif status == "done" and stage_id == STAGE_IDS[-1]:
            next_state["current_stage"] = "done"
        elif status in ("active", "done"):
            next_state["current_stage"] = stage_id if status == "active" else STAGE_IDS[min(STAGE_INDEX[stage_id] + 1, len(STAGE_IDS) - 1)]
            next_state["status"] = "running"
        if event.get("detail"):
            next_state["last_event"] = _clean(event.get("detail"), 220)
    elif kind == "queries_status":
        status = _clean(event.get("status"), 16).lower()
        if status not in ("pending", "active", "done"):
            status = "done"
        for query in next_state["queries"]:
            if isinstance(query, dict):
                query["status"] = status
        if status == "done":
            next_state["stats"]["queries_done"] = len(next_state["queries"])
    elif kind == "sources":
        next_state["sources"] = _state_sources(event.get("sources"))
        next_state["stats"]["sources"] = len(next_state["sources"])
        if event.get("detail"):
            next_state["last_event"] = _clean(event.get("detail"), 220)
    elif kind == "cross_checks":
        next_state["cross_checks"] = _state_checks(event.get("checks"))
        next_state["stats"]["checks"] = len(next_state["cross_checks"])
        if event.get("detail"):
            next_state["last_event"] = _clean(event.get("detail"), 220)
    elif kind == "done":
        for stage in stages:
            if isinstance(stage, dict) and stage.get("status") != "error":
                stage["status"] = "done"
        next_state["status"] = "done"
        next_state["current_stage"] = "done"
        next_state["error"] = None
        stats = event.get("stats")
        if isinstance(stats, dict):
            for key in ("queries_total", "queries_done", "sources", "checks", "findings", "citations"):
                value = stats.get(key)
                if isinstance(value, (int, float)):
                    next_state["stats"][key] = int(value)
        next_state["last_event"] = _clean(event.get("detail"), 220) or "Report ready"
    elif kind in ("error", "cancelled"):
        message = _clean(event.get("detail") or event.get("error"), 240)
        for stage in stages:
            if isinstance(stage, dict) and stage.get("status") == "active":
                stage["status"] = "error"
                if message:
                    stage["detail"] = message
        next_state["status"] = "cancelled" if kind == "cancelled" else "error"
        next_state["error"] = message or ("Research was cancelled." if kind == "cancelled" else "Research failed.")
        next_state["last_event"] = next_state["error"]
    return next_state


def fail_state(state: dict[str, Any] | None, message: str, *, cancelled: bool = False) -> dict[str, Any]:
    return apply_event(state, {"type": "cancelled" if cancelled else "error", "detail": message})


# ---- Sources and JSON helpers ----------------------------------------------


def extract_sources_from_text(text: str) -> list[dict[str, Any]]:
    raw = str(text or "")
    found: list[tuple[str, str]] = []
    seen_links: set[tuple[int, int]] = set()
    for match in _MD_LINK_RE.finditer(raw):
        start, end = match.span()
        label = _clean(match.group(1), 160)
        url = _clean_url(match.group(2))
        if url:
            found.append((label or domain_for(url), url))
            seen_links.add((start, end))
    for match in _BARE_URL_RE.finditer(raw):
        start, end = match.span()
        if any(link_start <= start < link_end for link_start, link_end in seen_links):
            continue
        url = _clean_url(match.group(0))
        if url:
            found.append((domain_for(url), url))
    sources: list[dict[str, Any]] = []
    seen: set[str] = set()
    for title, url in found:
        key = _url_key(url)
        if key in seen:
            continue
        seen.add(key)
        sources.append({"title": title or domain_for(url) or "Source", "url": url, "snippet": ""})
        if len(sources) >= MAX_SOURCES:
            break
    return sources


def _normalize_source_entries(
    raw_items: Any, *, scan_text: str = "", extra_sources: Any = None
) -> tuple[list[dict[str, Any]], dict[int, int], int]:
    """Return normalized sources, old-index -> new-index map, and duplicate count."""
    sources: list[dict[str, Any]] = []
    by_url: dict[str, dict[str, Any]] = {}
    mapping: dict[int, int] = {}
    duplicates = 0

    def add_item(item: Any, old_index: int | None = None) -> None:
        nonlocal duplicates
        if isinstance(item, str):
            url = _clean_url(item)
            title = domain_for(url) or "Source"
            snippet = ""
            query = ""
        elif isinstance(item, dict):
            url = _clean_url(item.get("url") or item.get("link") or item.get("href"))
            title = _clean(item.get("title") or item.get("name") or item.get("label"), 160)
            snippet = _clean(item.get("snippet") or item.get("summary") or item.get("description"), 320)
            query = _clean(item.get("query"), 160)
        else:
            return
        if not url:
            return
        key = _url_key(url)
        existing = by_url.get(key)
        if existing is not None:
            duplicates += 1
            if old_index is not None:
                mapping[old_index] = int(existing["id"])
            if snippet and not existing["snippet"]:
                existing["snippet"] = snippet
            if title and (not existing["title"] or existing["title"] == existing["domain"]):
                existing["title"] = title
            return
        if len(sources) >= MAX_SOURCES:
            return
        source_id = len(sources) + 1
        record = {
            "id": source_id,
            "title": title or domain_for(url) or f"Source {source_id}",
            "url": url,
            "domain": domain_for(url),
            "snippet": snippet,
            "query": query,
        }
        sources.append(record)
        by_url[key] = record
        if old_index is not None:
            mapping[old_index] = source_id

    if isinstance(raw_items, list):
        for index, item in enumerate(raw_items, 1):
            add_item(item, index)
    elif isinstance(raw_items, dict):
        add_item(raw_items, 1)

    for extracted in extract_sources_from_text(scan_text):
        add_item(extracted)
    if isinstance(extra_sources, list):
        for item in extra_sources:
            if isinstance(item, dict):
                add_item({"title": item.get("title"), "url": item.get("url"), "snippet": item.get("snippet"), "query": item.get("query")})
    return sources, mapping, duplicates


def _citation_ids(value: Any) -> list[int]:
    ids: list[int] = []
    if isinstance(value, (list, tuple)):
        for item in value:
            try:
                number = int(str(item).strip().strip("[]"))
            except (ValueError, TypeError):
                continue
            if 1 <= number <= 99:
                ids.append(number)
    elif isinstance(value, (int, float)):
        number = int(value)
        if 1 <= number <= 99:
            ids.append(number)
    return ids


def _extract_citations(text: str) -> list[int]:
    return [int(match.group(1)) for match in _CITATION_RE.finditer(str(text or ""))]


def _strip_citation_markers(text: str) -> str:
    return re.sub(r"\s{2,}", " ", _CITATION_RE.sub("", str(text or ""))).strip()


# ---- Prompts ----------------------------------------------------------------


def build_gather_prompt(question: str, queries: list[dict[str, Any]], attachment_context: str = "") -> str:
    query_lines = "\n".join(f"{index + 1}. {item['text']}" for index, item in enumerate(queries if isinstance(queries, list) else []))
    extra = f"\n\nUse the attached source material when it fits:\n{attachment_context[:6000]}" if attachment_context else ""
    return (
        "You are Proxima Deep Research in the source-gathering stage. Search for evidence for each planned query. "
        "Use real web results when your tools allow it. Do not invent sources, links, prices, quotes, or statistics. "
        "Return ONLY one JSON object with this exact shape:\n"
        '{"sources": [{"title": "Source title", "url": "https://example.com/page", "snippet": "Short quote or fact", "query": "Which query this supports"}], '
        '"notes": [{"query": "Planned query", "summary": "Evidence found", "citations": [1, 2], "confidence": "high"}]}\n'
        "Rules: include 3 to 8 real source links when available; citations are 1-based indexes into the sources array; "
        "mark confidence high, medium, or low; if no external links are available, return empty sources and say what is uncertain. "
        "Do not wrap the JSON in Markdown fences.\n\n"
        f"Research question:\n{question}\n\nPlanned queries:\n{query_lines}{extra}"
    )


def build_writer_prompt(
    question: str,
    queries: list[dict[str, Any]],
    sources: list[dict[str, Any]],
    notes: list[dict[str, Any]],
    checks: list[dict[str, Any]],
    attachment_context: str = "",
) -> str:
    evidence = {
        "question": question,
        "queries": [item.get("text") for item in queries if isinstance(item, dict)],
        "sources": [
            {
                "id": item.get("id"),
                "title": item.get("title"),
                "url": item.get("url"),
                "domain": item.get("domain"),
                "snippet": item.get("snippet"),
            }
            for item in sources
        ],
        "notes": notes,
        "cross_checks": checks,
    }
    extra = f"\n\nAttached source material:\n{attachment_context[:4000]}" if attachment_context else ""
    return (
        "You are Proxima Deep Research in the report-writing stage. Cross-check the gathered evidence and write a "
        "structured, citation-backed report. Use only the numbered sources in the evidence. Cite every key finding "
        "with its source numbers, for example [1] or [2]. Do not invent sources, links, prices, quotes, or statistics. "
        "If the evidence conflicts or is thin, say so plainly. Return ONLY one JSON object with this exact shape:\n"
        '{"title": "Report title", '
        '"executive_summary": "2-4 sentence summary", '
        '"key_findings": [{"finding": "Clear finding", "citations": [1], "confidence": "high"}], '
        '"comparison": {"title": "Comparison", "columns": ["Criterion", "Option A", "Option B"], "rows": [["Row label", "Detail", "Detail"]]}}\n'
        "Rules: write 3 to 6 key findings; write a comparison table with 2 to 4 columns and 2 to 6 rows; "
        "each row must fit its column count; use citations only from the provided sources; do not wrap the JSON in fences.\\n\\n"
        f"<deep_research_evidence>\n{json.dumps(evidence, ensure_ascii=False)[:14000]}\n</deep_research_evidence>{extra}\n\n"
        f"Research question:\n{question}"
    )


# ---- Gathering and cross-checking ------------------------------------------


def parse_gather(raw_text: str, queries: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    parsed = try_parse_json(raw_text)
    raw_sources: Any = []
    raw_notes: Any = []
    if isinstance(parsed, dict):
        raw_sources = parsed.get("sources") or parsed.get("results") or []
        raw_notes = parsed.get("notes") or parsed.get("evidence") or parsed.get("findings") or []
        if not raw_notes and parsed.get("summary"):
            raw_notes = [{"summary": parsed.get("summary"), "citations": parsed.get("citations") or []}]
    elif isinstance(parsed, list):
        if all(isinstance(item, dict) and (item.get("url") or item.get("link")) for item in parsed):
            raw_sources = parsed
    scan_text = "" if parsed is not None else str(raw_text or "")
    sources, mapping, duplicates = _normalize_source_entries(raw_sources, scan_text=scan_text)
    valid_ids = {int(item["id"]) for item in sources}
    notes: list[dict[str, Any]] = []
    raw_notes_list = raw_notes if isinstance(raw_notes, list) else []
    for item in raw_notes_list[:12]:
        if isinstance(item, str):
            summary = _strip_citation_markers(_clean(item, 1200))
            cited = _extract_citations(item)
            query = ""
            confidence = ""
        elif isinstance(item, dict):
            summary = _strip_citation_markers(_clean(item.get("summary") or item.get("text") or item.get("note") or item.get("finding"), 1200))
            cited = _extract_citations(item.get("summary") or item.get("text") or "") + _citation_ids(item.get("citations") or item.get("citation"))
            query = _clean(item.get("query"), 160)
            confidence = _clean(item.get("confidence"), 16).lower()
        else:
            continue
        if not summary:
            continue
        cited_ids = sorted({mapping.get(number, number) for number in cited if mapping.get(number, number) in valid_ids})
        if confidence not in ("high", "medium", "low"):
            confidence = ""
        notes.append({"query": query, "summary": summary, "citations": cited_ids, "confidence": confidence})
    if not notes and parsed is None and str(raw_text or "").strip():
        plain_raw = str(raw_text or "")
        plain = _strip_citation_markers(_clean(plain_raw, 1600))
        if plain:
            plain_citations = sorted(
                {
                    mapping.get(number, number)
                    for number in _extract_citations(plain_raw)
                    if mapping.get(number, number) in valid_ids
                }
            )
            notes.append(
                {
                    "query": (queries or [{}])[0].get("text", "") if queries else "",
                    "summary": plain,
                    "citations": plain_citations,
                    "confidence": "",
                }
            )
    return {"sources": sources, "notes": notes, "mapping": mapping, "duplicates": duplicates}


def cross_check_gather(
    sources: list[dict[str, Any]], notes: list[dict[str, Any]], queries: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    source_ids = {int(item.get("id", 0)) for item in sources if isinstance(item, dict)}
    valid_links = sum(1 for item in sources if isinstance(item, dict) and _clean_url(item.get("url")))
    cited_notes = 0
    covered_queries: set[str] = set()
    query_texts = [str(item.get("text", "")).strip() for item in queries if isinstance(item, dict) and item.get("text")]
    for note in notes:
        if not isinstance(note, dict):
            continue
        citations = [number for number in note.get("citations", []) if number in source_ids]
        if citations:
            cited_notes += 1
        note_query = str(note.get("query") or "").strip()
        if note_query and any(note_query.lower() in text.lower() or text.lower() in note_query.lower() for text in query_texts):
            covered_queries.add(note_query.lower())
        elif note.get("summary") and len(query_texts) == 1:
            covered_queries.add(query_texts[0].lower())
    checks = [
        {
            "id": "source_links",
            "label": "Source links",
            "status": "pass" if sources and valid_links == len(sources) else "warn",
            "detail": (
                f"{valid_links} of {len(sources)} gathered sources have valid http(s) links."
                if sources
                else "No external source links were returned. Treat claims as unverified leads."
            ),
        },
        {
            "id": "citations",
            "label": "Citation coverage",
            "status": "pass" if notes and cited_notes == len(notes) else "warn",
            "detail": (
                f"{cited_notes} of {len(notes)} evidence notes cite a listed source."
                if notes
                else "The gathering stage returned no evidence notes."
            ),
        },
        {
            "id": "query_coverage",
            "label": "Query coverage",
            "status": "pass" if query_texts and len(covered_queries) >= len(query_texts) else "warn",
            "detail": (
                f"{len(covered_queries)} of {len(query_texts)} planned queries have matching evidence notes."
                if query_texts
                else "No planned queries were available."
            ),
        },
    ]
    return checks


# ---- Report normalization ---------------------------------------------------


def _plain_text(markdown: str) -> str:
    text = str(markdown or "")
    text = re.sub(r"```[\s\S]*?```", " ", text)
    text = re.sub(r"\[([^\]\n]{1,160})\]\((https?://[^)\s]+)\)", r"\1", text)
    text = re.sub(r"^#{1,6}\s+", "", text, flags=re.MULTILINE)
    text = re.sub(r"[*_`>]+", "", text)
    text = re.sub(r"^\s*(?:[-*+]|\d+[.)])\s+", "", text, flags=re.MULTILINE)
    text = re.sub(r"`?\\[(\d{1,2})\\]`?", "", text)
    return _clean_multiline(text, 4000)


def _split_sections(markdown: str) -> dict[str, str]:
    sections: dict[str, list[str]] = {}
    current = "preamble"
    sections[current] = []
    for line in str(markdown or "").replace("\r\n", "\n").split("\n"):
        heading = re.match(r"^\s*#{1,6}\s+(.+?)\s*$", line)
        if heading:
            current = _clean(heading.group(1), 80).lower()
            sections.setdefault(current, [])
            continue
        sections[current].append(line)
    return {key: "\n".join(value).strip() for key, value in sections.items()}


def _table_from_markdown(markdown: str) -> dict[str, Any] | None:
    table_lines: list[str] = []
    for line in str(markdown or "").replace("\r\n", "\n").split("\n"):
        stripped = line.strip()
        if stripped.startswith("|") and stripped.endswith("|") and stripped.count("|") >= 2:
            table_lines.append(stripped)
            continue
        if len(table_lines) >= 2:
            break
        table_lines = []
    if len(table_lines) < 2:
        return None
    rows: list[list[str]] = []
    for line in table_lines:
        cells = [_clean(cell, 180) for cell in line.strip("|").split("|")]
        if cells and all(re.fullmatch(r":?-{2,}:?", cell.replace(" ", "")) for cell in cells if cell):
            continue
        rows.append(cells)
    if len(rows) < 2:
        return None
    return {"title": "Comparison table", "columns": rows[0], "rows": rows[1:]}


def _normalize_comparison(raw: Any, findings: list[dict[str, Any]], summary: str) -> dict[str, Any]:
    title = "Comparison table"
    columns: list[str] = []
    rows: list[list[str]] = []
    if isinstance(raw, dict):
        title = _clean(raw.get("title"), 120) or title
        raw_columns = raw.get("columns") or raw.get("headers") or []
        raw_rows = raw.get("rows") or []
        if isinstance(raw_columns, list):
            columns = [_clean(cell, 80) for cell in raw_columns]
        if isinstance(raw_rows, list):
            for row in raw_rows:
                if isinstance(row, list):
                    cleaned = [_clean(cell, 180) for cell in row]
                elif isinstance(row, dict):
                    cleaned = [_clean(value, 180) for value in row.values()]
                else:
                    continue
                if any(cleaned):
                    rows.append(cleaned)
    elif isinstance(raw, list):
        for item in raw:
            if isinstance(item, list):
                cleaned = [_clean(cell, 180) for cell in item]
                if any(cleaned):
                    rows.append(cleaned)
    if rows and not columns:
        columns = rows.pop(0)
    if len(columns) > MAX_TABLE_COLUMNS:
        columns = columns[:MAX_TABLE_COLUMNS]
        rows = [row[:MAX_TABLE_COLUMNS] for row in rows]
    if len(columns) < 2:
        columns = []
        rows = []
    if columns and rows:
        normalized_rows = []
        for row in rows[:MAX_TABLE_ROWS]:
            padded = list(row[: len(columns)]) + [""] * max(0, len(columns) - len(row))
            if any(padded):
                normalized_rows.append(padded)
        if normalized_rows:
            return {"title": title, "columns": columns, "rows": normalized_rows}
    # Honest fallback: compare the findings by theme and confidence.
    fallback_columns = ["Aspect", "What the research shows", "Sources"]
    fallback_rows = []
    for index, finding in enumerate(findings[:MAX_TABLE_ROWS]):
        citations = " ".join(f"[{number}]" for number in finding.get("citations", []))
        fallback_rows.append([f"Finding {index + 1}", _clean(finding.get("text"), 120), citations or "—"])
    if not fallback_rows:
        fallback_rows = [["Summary", _clean(summary, 120) or "No findings returned yet.", "—"]]
    return {"title": title, "columns": fallback_columns, "rows": fallback_rows}


def _normalize_findings(raw_findings: Any, mapping: dict[int, int], source_ids: set[int], notes: Any) -> tuple[list[dict[str, Any]], int]:
    findings: list[dict[str, Any]] = []
    invalid_refs = 0
    items = raw_findings if isinstance(raw_findings, list) else []
    for item in items[:MAX_FINDINGS]:
        if isinstance(item, str):
            text_raw = item
            cited = _extract_citations(item)
            confidence = ""
        elif isinstance(item, dict):
            text_raw = str(item.get("finding") or item.get("text") or item.get("title") or item.get("summary") or "")
            cited = _extract_citations(text_raw) + _citation_ids(item.get("citations") or item.get("citation"))
            confidence = _clean(item.get("confidence"), 16).lower()
        else:
            continue
        text = _strip_citation_markers(_clean(text_raw, 420))
        if not text:
            continue
        citations: list[int] = []
        for number in cited:
            mapped = mapping.get(number, number)
            if mapped in source_ids:
                if mapped not in citations:
                    citations.append(mapped)
            else:
                invalid_refs += 1
        if confidence not in ("high", "medium", "low"):
            confidence = ""
        findings.append({"text": text, "citations": sorted(citations), "confidence": confidence})
    if not findings and isinstance(notes, list):
        for note in notes[:MAX_FINDINGS]:
            if not isinstance(note, dict) or not note.get("summary"):
                continue
            citations = [number for number in note.get("citations", []) if number in source_ids]
            confidence = note.get("confidence") if note.get("confidence") in ("high", "medium", "low") else ""
            findings.append({"text": _clean(note.get("summary"), 420), "citations": sorted(set(citations)), "confidence": confidence})
    return findings, invalid_refs


def _report_markdown(report: dict[str, Any]) -> str:
    title = report.get("title") or "Deep Research report"
    question = report.get("question") or ""
    summary = report.get("executive_summary") or ""
    lines = [f"# {title}", ""]
    if question:
        lines.extend([f"**Research question:** {question}", ""])
    lines.extend(["## Executive summary", "", summary or "No summary was returned.", "", "## Key findings", ""])
    findings = report.get("key_findings") if isinstance(report.get("key_findings"), list) else []
    if findings:
        for index, finding in enumerate(findings, 1):
            citations = "".join(f"[{number}]" for number in finding.get("citations", []))
            suffix = f" {citations}" if citations else ""
            confidence = finding.get("confidence")
            meta = f" _(confidence: {confidence})_" if confidence else ""
            lines.append(f"{index}. {finding.get('text', '')}{suffix}{meta}")
    else:
        lines.append("No key findings were returned.")
    lines.extend(["", "## Comparison table", ""])
    table = report.get("comparison_table") if isinstance(report.get("comparison_table"), dict) else {}
    if table.get("title") and table.get("title") != "Comparison table":
        lines.extend([f"**{table['title']}**", ""])
    columns = table.get("columns") if isinstance(table.get("columns"), list) else []
    rows = table.get("rows") if isinstance(table.get("rows"), list) else []

    def cell(value: Any) -> str:
        return _clean(value, 220).replace("|", "\\|")

    if columns and rows:
        lines.append("| " + " | ".join(cell(item) for item in columns) + " |")
        lines.append("| " + " | ".join("---" for _ in columns) + " |")
        for row in rows:
            padded = list(row) + [""] * max(0, len(columns) - len(row))
            lines.append("| " + " | ".join(cell(item) for item in padded[: len(columns)]) + " |")
    else:
        lines.append("No comparison table was returned.")
    lines.extend(["", "## Sources", ""])
    sources = report.get("sources") if isinstance(report.get("sources"), list) else []
    if sources:
        for source in sources:
            title_text = _clean(source.get("title"), 180) or source.get("domain") or "Source"
            url = source.get("url") or ""
            link = f"[{title_text}]({url})" if url else title_text
            snippet = _clean(source.get("snippet"), 260)
            domain = source.get("domain") or ""
            suffix = f" — {snippet}" if snippet else ""
            meta = f" ({domain})" if domain else ""
            lines.append(f"{source.get('id', '')}. {link}{meta}{suffix}".strip())
    else:
        lines.append("No external source links were returned. Treat the findings as unverified leads.")
    lines.append("")
    return "\n".join(lines).strip() + "\n"


def build_report(
    raw_text: str,
    question: str,
    queries: list[dict[str, Any]] | None = None,
    *,
    gather_sources: list[dict[str, Any]] | None = None,
    gather_notes: list[dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], dict[str, int]]:
    """Normalize any model answer into a structured, citation-backed report."""
    raw = str(raw_text or "")
    parsed = try_parse_json(raw)
    query_list = normalize_queries(queries or [])
    gather_sources = gather_sources if isinstance(gather_sources, list) else []
    gather_notes = gather_notes if isinstance(gather_notes, list) else []
    parsed_dict = parsed if isinstance(parsed, dict) else {}
    raw_sources = parsed_dict.get("sources") if isinstance(parsed_dict.get("sources"), list) else []
    if raw_sources:
        sources, mapping, duplicates = _normalize_source_entries(raw_sources, extra_sources=gather_sources)
    elif parsed is not None:
        sources, mapping, duplicates = _normalize_source_entries([], extra_sources=gather_sources)
        mapping.update({int(item["id"]): int(item["id"]) for item in sources if item.get("id") is not None})
    else:
        extracted = extract_sources_from_text(raw)
        if extracted:
            sources, mapping, duplicates = _normalize_source_entries(extracted, scan_text=raw, extra_sources=gather_sources)
        else:
            # A plain draft usually cites the gathering stage's numbering.
            sources, mapping, duplicates = _normalize_source_entries([], extra_sources=gather_sources)
            mapping.update({int(item["id"]): int(item["id"]) for item in sources if item.get("id") is not None})
    source_ids = {int(item["id"]) for item in sources}
    sections = _split_sections(raw)
    plain = _plain_text(raw)

    title = _clean(parsed_dict.get("title") or parsed_dict.get("headline"), 140)
    if not title:
        first_heading = next((line for line in raw.splitlines() if re.match(r"^\s*#\s+\S", line)), "")
        if first_heading:
            title = _clean(re.sub(r"^\s*#\s+", "", first_heading), 140)
    if not title:
        title = f"Deep Research: {_clean(question, 110)}" if _clean(question) else "Deep Research report"

    raw_summary = parsed_dict.get("executive_summary") or parsed_dict.get("exec_summary") or parsed_dict.get("summary")
    if isinstance(raw_summary, list):
        summary_text = " ".join(_clean(item, 500) for item in raw_summary if _clean(item))
    else:
        summary_text = _clean_multiline(raw_summary, 2200) if raw_summary else ""
    if not summary_text:
        for key, value in sections.items():
            if any(word in key for word in ("summary", "overview", "abstract", "short answer", "conclusion")):
                first_block = re.split(r"\n\s*\n", str(value).strip())[0]
                summary_text = _clean_multiline(_plain_text(first_block), 1400)
                if summary_text:
                    break
    if not summary_text:
        preamble = sections.get("preamble") or ""
        first_block = re.split(r"\n\s*\n", str(preamble).strip())[0]
        summary_text = _clean_multiline(_plain_text(first_block), 1200)
    if not summary_text:
        summary_text = _clean(_plain_text(plain), 900)
    if not summary_text:
        summary_text = "The model returned no summary. Review the key findings and sources below."

    raw_findings = parsed_dict.get("key_findings") or parsed_dict.get("findings")
    if not isinstance(raw_findings, list):
        raw_findings = []
        finding_text = ""
        for key, value in sections.items():
            if any(word in key for word in ("finding", "key point", "takeaway", "insight")):
                finding_text = value
                break
        if not finding_text:
            paragraphs = [p.strip() for p in re.split(r"\n\s*\n", raw) if p.strip()]
            for paragraph in paragraphs:
                cleaned = _plain_text(paragraph)
                lines = [line.strip() for line in str(paragraph).splitlines() if re.match(r"^\s*(?:[-*+]|\d+[.)])\s+", line)]
                if lines:
                    cleaned_lines = [_clean(re.sub(r"^\s*(?:[-*+]|\d+[.)])\s+", "", line), 400) for line in lines]
                    raw_findings = [line for line in cleaned_lines if line]
                    break
                if len(cleaned) > 40 and not finding_text:
                    finding_text = ""
        if not raw_findings and finding_text:
            for line in finding_text.splitlines():
                bullet = re.match(r"^\s*(?:[-*+]|\d+[.)])\s+(.+)$", line)
                if bullet:
                    raw_findings.append(bullet.group(1))
    findings, invalid_refs = _normalize_findings(raw_findings, mapping, source_ids, gather_notes)
    if not findings and summary_text:
        summary_citations = sorted(
            {number for number in _extract_citations(str(parsed_dict.get("executive_summary") or summary_text)) if number in source_ids}
        )
        findings = [{"text": _clean(summary_text, 360), "citations": summary_citations, "confidence": ""}]

    raw_table = parsed_dict.get("comparison") or parsed_dict.get("comparison_table") or parsed_dict.get("table")
    if not raw_table:
        raw_table = _table_from_markdown(raw)
    comparison = _normalize_comparison(raw_table, findings, summary_text)

    report: dict[str, Any] = {
        "title": title,
        "question": _clean(question, 400),
        "generated_at": _now_iso(),
        "executive_summary": summary_text,
        "key_findings": findings,
        "comparison_table": comparison,
        "sources": sources,
        "queries": [item["text"] for item in query_list],
        "cross_checked": True,
    }
    report["markdown"] = _report_markdown(report)
    report["word_count"] = len(report["markdown"].split())
    audit = {
        "invalid_citations": invalid_refs,
        "duplicate_sources": duplicates,
        "planned_queries": len(query_list),
    }
    return report, audit


def cross_check_report(
    report: dict[str, Any], audit: dict[str, int] | None = None, *, checks: list[dict[str, Any]] | None = None
) -> list[dict[str, Any]]:
    """Verify links, citations, and table structure on the finished report."""
    audit = audit if isinstance(audit, dict) else {}
    sources = report.get("sources") if isinstance(report.get("sources"), list) else []
    source_ids = {int(item.get("id", 0)) for item in sources if isinstance(item, dict)}
    valid_links = sum(1 for item in sources if isinstance(item, dict) and _clean_url(item.get("url")))
    findings = report.get("key_findings") if isinstance(report.get("key_findings"), list) else []
    cited_findings = 0
    broken_refs = 0
    for finding in findings:
        if not isinstance(finding, dict):
            continue
        citations = [number for number in finding.get("citations", []) if number in source_ids]
        if citations:
            cited_findings += 1
        broken_refs += max(0, len(finding.get("citations", [])) - len(citations))
    table = report.get("comparison_table") if isinstance(report.get("comparison_table"), dict) else {}
    rows = table.get("rows") if isinstance(table.get("rows"), list) else []
    columns = table.get("columns") if isinstance(table.get("columns"), list) else []
    invalid_removed = int(audit.get("invalid_citations") or 0) + broken_refs
    final_checks: list[dict[str, Any]] = list(checks or [])
    final_checks.extend(
        [
            {
                "id": "final_links",
                "label": "Report links",
                "status": "pass" if sources and valid_links == len(sources) else "warn",
                "detail": (
                    f"{valid_links} of {len(sources)} report sources use valid http(s) links."
                    if sources
                    else "No external source links were returned; findings are marked as unverified."
                ),
            },
            {
                "id": "final_citations",
                "label": "Finding citations",
                "status": "pass" if findings and cited_findings == len(findings) else "warn",
                "detail": (
                    f"{cited_findings} of {len(findings)} key findings cite a listed source."
                    if findings
                    else "No key findings were returned."
                ),
            },
            {
                "id": "final_refs",
                "label": "Citation references",
                "status": "pass" if invalid_removed == 0 else "corrected",
                "detail": (
                    f"{invalid_removed} unsupported citation(s) were removed."
                    if invalid_removed
                    else "Every citation points to a listed source."
                ),
            },
            {
                "id": "final_table",
                "label": "Comparison table",
                "status": "pass" if len(columns) >= 2 and rows else "warn",
                "detail": (
                    f"Comparison table has {len(columns)} columns and {len(rows)} rows."
                    if len(columns) >= 2 and rows
                    else "Comparison table is incomplete."
                ),
            },
        ]
    )
    # Keep the live card compact but complete.
    return final_checks[:10]
