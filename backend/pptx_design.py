"""Art-directed PowerPoint builder for Proxima.

Everything is built in memory: themed 16:9 decks with curated palettes and font
pairings, six custom slide layouts on blank layouts, generated charts/vector
graphics (with optional Wikimedia Commons / Unsplash fetch), native fade/push
transitions, and speaker notes on every slide.
"""
from __future__ import annotations

import hashlib
import io
import logging
import math
import os
import re
import zipfile
from typing import Any

from lxml import etree
from PIL import Image, ImageDraw, ImageFont, ImageOps
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.oxml.xmlchemy import OxmlElement
from pptx.util import Inches, Pt
from pydantic import BaseModel, Field


try:  # httpx is a project dependency; stay import-safe for isolated use.
    import httpx
except Exception:  # pragma: no cover - only hit in stripped environments
    httpx = None  # type: ignore[assignment]

LOG = logging.getLogger("proxima.pptx")

SLIDE_W_IN = 13.333
SLIDE_H_IN = 7.5
SLIDE_W = Inches(SLIDE_W_IN)
SLIDE_H = Inches(SLIDE_H_IN)
MARGIN = 0.72
CONTENT_W = 11.893
CONTENT_RIGHT = MARGIN + CONTENT_W
MAIN_TOP = 2.16
MAIN_BOTTOM = 6.66

THEMES: dict[str, dict[str, Any]] = {
    "editorial_light": {
        "key": "editorial_light",
        "name": "Editorial Light",
        "description": "Magazine editorial: warm paper, sharp vermilion, serif display type, generous whitespace.",
        "background": "#F7F3EC",
        "bg": "#F7F3EC",
        "surface": "#EFE7DA",
        "ink": "#171614",
        "muted": "#6F665B",
        "accent": "#D6431F",
        "on_accent": "#FFF9F0",
        "line": "#D9CFBF",
        "fonts": {
            "display": {"name": "Georgia", "fallback": ["Cambria", "Times New Roman", "serif"]},
            "body": {"name": "Arial", "fallback": ["Helvetica", "Liberation Sans", "sans-serif"]},
        },
        "display_font": "Georgia",
        "body_font": "Arial",
        "display_fallback": ("Cambria", "Times New Roman", "serif"),
        "body_fallback": ("Helvetica", "Liberation Sans", "sans-serif"),
        "chart_colors": ("#D6431F", "#1E4B43", "#C98B3A", "#6B4E71"),
        "mood": "editorial, magazine, culture, report",
    },
    "midnight_tech": {
        "key": "midnight_tech",
        "name": "Midnight Tech",
        "description": "Deep navy field, electric cyan, violet signals, grid lines and luminous geometry.",
        "background": "#070B14",
        "bg": "#070B14",
        "surface": "#10192B",
        "ink": "#F2F7FF",
        "muted": "#8FA3BF",
        "accent": "#39E6D0",
        "on_accent": "#041016",
        "line": "#22314B",
        "fonts": {
            "display": {"name": "Trebuchet MS", "fallback": ["Segoe UI", "Arial", "sans-serif"]},
            "body": {"name": "Verdana", "fallback": ["Tahoma", "Geneva", "Arial", "sans-serif"]},
        },
        "display_font": "Trebuchet MS",
        "body_font": "Verdana",
        "display_fallback": ("Segoe UI", "Arial", "sans-serif"),
        "body_fallback": ("Tahoma", "Geneva", "Arial", "sans-serif"),
        "chart_colors": ("#39E6D0", "#7C6CFF", "#FFB86B", "#5CA8FF"),
        "mood": "technology, AI, science, data, engineering",
    },
    "warm_academic": {
        "key": "warm_academic",
        "name": "Warm Academic",
        "description": "Parchment ground, terracotta and ink, classical serif display with calm scholarly rules.",
        "background": "#F4ECDD",
        "bg": "#F4ECDD",
        "surface": "#E9DDC8",
        "ink": "#2A2018",
        "muted": "#73624F",
        "accent": "#A44728",
        "on_accent": "#FFF8EE",
        "line": "#D3C1A5",
        "fonts": {
            "display": {"name": "Palatino Linotype", "fallback": ["Book Antiqua", "Georgia", "Times New Roman", "serif"]},
            "body": {"name": "Calibri", "fallback": ["Candara", "Gill Sans", "Arial", "sans-serif"]},
        },
        "display_font": "Palatino Linotype",
        "body_font": "Calibri",
        "display_fallback": ("Book Antiqua", "Georgia", "Times New Roman", "serif"),
        "body_fallback": ("Candara", "Gill Sans", "Arial", "sans-serif"),
        "chart_colors": ("#A44728", "#2F5D50", "#C9923A", "#6B4E71"),
        "mood": "history, humanities, biology, school, classic lectures",
    },
    "minimal_bold": {
        "key": "minimal_bold",
        "name": "Minimal Bold",
        "description": "Bone-white space, heavy black type, one cobalt punch, brutalist geometry with zero clutter.",
        "background": "#FAFAF7",
        "bg": "#FAFAF7",
        "surface": "#EFEFEA",
        "ink": "#080808",
        "muted": "#5C5C5A",
        "accent": "#2451FF",
        "on_accent": "#FFFFFF",
        "line": "#D7D7D2",
        "fonts": {
            "display": {"name": "Arial Black", "fallback": ["Impact", "Arial", "Helvetica", "sans-serif"]},
            "body": {"name": "Century Gothic", "fallback": ["Avenir Next", "Futura", "Arial", "sans-serif"]},
        },
        "display_font": "Arial Black",
        "body_font": "Century Gothic",
        "display_fallback": ("Impact", "Arial", "Helvetica", "sans-serif"),
        "body_fallback": ("Avenir Next", "Futura", "Arial", "sans-serif"),
        "chart_colors": ("#2451FF", "#080808", "#8C9EFF", "#FF5A36"),
        "mood": "business, pitch, brand, strategy, manifesto",
    },
}
THEME_KEYS = tuple(THEMES.keys())
THEME_CHOICES = (*THEME_KEYS, "auto")
THEME_ALIASES = {
    "editorial": "editorial_light",
    "editorial light": "editorial_light",
    "light": "editorial_light",
    "midnight": "midnight_tech",
    "midnight tech": "midnight_tech",
    "tech": "midnight_tech",
    "warm": "warm_academic",
    "warm academic": "warm_academic",
    "academic": "warm_academic",
    "minimal": "minimal_bold",
    "minimal bold": "minimal_bold",
    "bold": "minimal_bold",
}

TOPIC_THEME_KEYWORDS: dict[str, tuple[str, ...]] = {
    "midnight_tech": (
        "artificial intelligence", "machine learning", "deep learning", "neural", "quantum", "cyber",
        "security", "software", "programming", "code", "coding", "cloud", "data", "robotics", "robot",
        "space", "satellite", "semiconductor", "chip", "battery", "electric vehicle", "internet",
        "blockchain", "crypto", "network", "5g", "computer", "technology", "digital", "algorithm",
        "automation", "engineering", "physics", "solar", "energy", "renewable",
    ),
    "warm_academic": (
        "history", "revolution", "literature", "philosophy", "economics", "government", "civilization",
        "ancient", "empire", "war", "shakespeare", "poetry", "art history", "geography", "biology",
        "ecology", "chemistry", "water cycle", "photosynthesis", "roman", "aqueduct", "osmosis",
        "mitosis", "fractions", "grammar", "essay", "classics", "archaeology", "mythology",
    ),
    "minimal_bold": (
        "minimal", "manifesto", "brand", "branding", "pitch", "startup", "strategy", "marketing",
        "product launch", "portfolio", "design", "leadership", "innovation", "business", "quarterly",
        "finance", "revenue", "growth", "luxury", "fashion", "personal brand", "roadmap", "founder",
    ),
}

# Named layouts that map directly to a custom renderer.
SPECIAL_LAYOUTS = ("split", "stat", "timeline", "comparison", "summary")
LAYOUT_ALIASES: dict[str, str] = {
    "": "",
    "auto": "",
    "content": "",
    "bullets": "",
    "bullet": "",
    "default": "",
    "standard": "",
    "hero_title": "",
    "hero": "",
    "cover": "",
    "title": "",
    "stat": "stat",
    "stats": "stat",
    "big_stat": "stat",
    "statistic": "stat",
    "pull_quote": "stat",
    "quote": "stat",
    "stat_quote": "stat",
    "stat_or_quote": "stat",
    "split": "split",
    "two_column": "split",
    "two_column_split": "split",
    "2_column": "split",
    "2_column_split": "split",
    "columns": "split",
    "text_visual": "split",
    "timeline": "timeline",
    "process": "timeline",
    "process_flow": "timeline",
    "steps": "timeline",
    "flow": "timeline",
    "3_step": "timeline",
    "three_step": "timeline",
    "comparison": "comparison",
    "compare": "comparison",
    "table": "comparison",
    "comparison_table": "comparison",
    "summary": "summary",
    "closing": "summary",
    "visual_summary": "summary",
    "takeaways": "summary",
    "recap": "summary",
    "key_takeaways": "summary",
}

PROCESS_RE = re.compile(
    r"\b(process|steps?|stages?|phases?|timeline|first|then|next|finally|workflow|cycle|stages|roadmap|how it works|procedure|sequence)\b",
    re.I,
)
COMPARISON_RE = re.compile(
    r"\b(vs\.?|versus|compare|comparison|pros and cons|advantages|disadvantages|trade-?offs?|better than|differences? between)\b",
    re.I,
)
STRONG_STAT_RE = re.compile(
    r"(?<![A-Za-z0-9])(?:[$€£]\s?\d+(?:[.,]\d+)?(?:\s*(?:bn|billion|m|million|k))?|\d+(?:[.,]\d+)?\s*(?:%|percent|×|x(?![A-Za-z])|bn|billion|million))",
    re.I,
)
NUMBER_TOKEN_RE = re.compile(r"[$€£]?\d+(?:[.,]\d+)?\s*(?:%|percent|×|x|bn|billion|m|million|k)?", re.I)
LAYOUT_TRANSITIONS = {
    "hero_title": "fade",
    "stat": "fade",
    "summary": "fade",
    "split": "push",
    "timeline": "push",
    "comparison": "push",
}
LAYOUT_KICKERS = {
    "split": "Focus + Visual",
    "stat": "Headline Number",
    "timeline": "Process Flow",
    "comparison": "Side by Side",
    "summary": "Key Takeaways",
}


# ---- Models -----------------------------------------------------------------


class DeckSlide(BaseModel):
    title: str = ""
    bullets: list[str] = Field(default_factory=list)
    notes: str = ""
    layout: str = ""
    stat: str = ""
    stat_label: str = ""
    quote: str = ""
    attribution: str = ""
    steps: list[str] = Field(default_factory=list)
    headers: list[str] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)
    takeaways: list[str] = Field(default_factory=list)
    visual: str = ""
    caption: str = ""
    image_query: str = ""


class DeckSpec(BaseModel):
    title: str
    subtitle: str = ""
    theme: str = ""
    notes: str = ""
    slides: list[DeckSlide] = Field(default_factory=list)


class DeckFormatError(ValueError):
    """Raised when AI deck JSON cannot be turned into usable slides."""


# ---- Theme selection --------------------------------------------------------


def _normalize_theme_token(value: str) -> str | None:
    raw = re.sub(r"[\s\-]+", "_", str(value or "").strip().lower())
    if raw in ("", "auto", "default"):
        return None
    if raw in THEMES:
        return raw
    return THEME_ALIASES.get(raw.replace("_", " "))


def parse_theme(value: str | None) -> str | None:
    """Return a canonical theme key, or None for auto. Raise ValueError if unknown."""
    if value is None:
        return None
    normalized = _normalize_theme_token(value)
    if normalized:
        return normalized
    raw = re.sub(r"[\s\-]+", "_", str(value).strip().lower())
    if raw in ("", "auto", "default"):
        return None
    raise ValueError("theme must be one of editorial_light, midnight_tech, warm_academic, minimal_bold, or auto")


def select_theme(topic: str, requested: str | None = None) -> str:
    if requested is not None:
        try:
            explicit = parse_theme(requested)
        except ValueError:
            explicit = None
        if explicit:
            return explicit
    text = " ".join(str(topic or "").lower().split())
    scores = {key: 0 for key in THEMES}
    for key, words in TOPIC_THEME_KEYWORDS.items():
        for word in words:
            phrase = word.lower()
            if " " in phrase:
                hits = text.count(phrase)
            else:
                hits = len(re.findall(rf"\b{re.escape(phrase)}\b", text))
            if hits:
                scores[key] += hits * (2 if len(phrase) >= 7 else 1)
    best = max(scores, key=lambda key: scores[key])
    return best if scores[best] > 0 else "editorial_light"


def public_themes() -> list[dict[str, Any]]:
    return [
        {
            "key": theme["key"],
            "name": theme["name"],
            "description": theme["description"],
            "background": theme["background"],
            "surface": theme["surface"],
            "ink": theme["ink"],
            "muted": theme["muted"],
            "accent": theme["accent"],
            "display_font": theme["display_font"],
            "body_font": theme["body_font"],
            "display_fallback": list(theme["display_fallback"]),
            "body_fallback": list(theme["body_fallback"]),
        }
        for theme in THEMES.values()
    ]


# ---- Normalization ----------------------------------------------------------


def _text(value: Any, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())[:limit]


def _clean_strings(raw: Any, limit: int, max_items: int) -> list[str]:
    if isinstance(raw, str):
        raw = [raw]
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    for item in raw:
        if isinstance(item, dict):
            label = _text(item.get("title") or item.get("label") or item.get("name") or "", limit)
            detail = _text(item.get("text") or item.get("detail") or item.get("description") or "", limit)
            value = f"{label} — {detail}" if label and detail else (label or detail)
        else:
            value = _text(item, limit) if isinstance(item, str) else ""
        if value:
            out.append(value[:limit])
        if len(out) >= max_items:
            break
    return out


def _clean_rows(raw: Any) -> list[list[str]]:
    if not isinstance(raw, list):
        return []
    rows: list[list[str]] = []
    for row in raw[:6]:
        values: list[Any]
        if isinstance(row, dict):
            values = row.get("values") or row.get("cells") or row.get("columns")
            if values is None:
                label = row.get("label") or row.get("dimension") or row.get("factor") or row.get("criteria")
                values = [value for key, value in row.items() if key not in ("label", "dimension", "factor", "criteria")]
                if label is not None:
                    values = [label, *values]
        elif isinstance(row, (list, tuple)):
            values = list(row)
        elif isinstance(row, str):
            values = [row]
        else:
            continue
        cells = [_text(str(value), 160) if value is not None else "" for value in values[:4]]
        if any(cells):
            rows.append(cells)
    return rows


def _layout_from_raw(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    token = re.sub(r"[\s\-]+", "_", value.strip().lower())
    return LAYOUT_ALIASES.get(token, "")


def _extract_pairs(bullets: list[str]) -> list[list[str]]:
    rows: list[list[str]] = []
    for bullet in bullets:
        for sep in (":", " — ", " – ", " - "):
            if sep in bullet:
                left, right = bullet.split(sep, 1)
                left, right = left.strip(" -–—"), right.strip(" -–—")
                if left and right:
                    rows.append([left[:90], right[:150]])
                    break
    return rows


def _find_strong_stat(texts: list[str]) -> tuple[str, str, int]:
    for index, text in enumerate(texts):
        match = STRONG_STAT_RE.search(text)
        if not match:
            continue
        stat = match.group(0).strip()
        before = text[: match.start()].strip(" -:—–,;(")
        after = text[match.end():].strip(" -:—–,;)")
        label = before or after or texts[0]
        return stat[:24], _text(label, 100), index
    return "", "", -1


def _has_comparison_data(slide: DeckSlide) -> bool:
    if slide.headers and slide.rows:
        return True
    pairs = _extract_pairs(slide.bullets)
    return len(pairs) >= 2 or (bool(slide.headers) and len(pairs) >= 1)


def _has_timeline_data(slide: DeckSlide) -> bool:
    if slide.steps:
        return True
    text = " ".join([slide.title, *slide.bullets])
    return bool(PROCESS_RE.search(text)) and len(slide.bullets) >= 3


def _auto_layout(slide: DeckSlide, index: int, prev: str, is_last: bool, content_count: int) -> str:
    if content_count == 1:
        return "summary" if prev != "summary" else "split"
    if is_last:
        return "summary" if prev != "summary" else "split"
    text = " ".join([slide.title, *slide.bullets])
    pairs = _extract_pairs(slide.bullets)
    has_numbers = bool(slide.stat) or bool(_find_strong_stat([slide.title, *slide.bullets])[0])
    has_process = _has_timeline_data(slide)
    structured_comparison = _has_comparison_data(slide) and (
        bool(slide.headers and slide.rows) or (bool(COMPARISON_RE.search(text)) and len(pairs) >= 2)
    )
    preferred: list[str] = []
    if structured_comparison and prev != "comparison":
        preferred.append("comparison")
    if has_numbers and prev != "stat":
        preferred.append("stat")
    if has_process and prev != "timeline":
        preferred.append("timeline")
    # Truthful fallback alternates between visual split cards and a pull quote;
    # it never invents timeline steps or fake comparison rows from plain bullets.
    baseline = ["split", "stat"] if index % 2 == 0 else ["stat", "split"]
    for candidate in baseline:
        if candidate not in preferred:
            preferred.append(candidate)
    for candidate in preferred:
        if candidate == prev:
            continue
        if candidate == "comparison" and not _has_comparison_data(slide):
            continue
        if candidate == "timeline" and not _has_timeline_data(slide):
            continue
        return candidate
    return "split" if prev != "split" else "stat"


def _alternate_layout(
    slide: DeckSlide, prev: str, is_last: bool, index: int, exclude: tuple[str, ...] = ()
) -> str:
    candidates: list[str] = []
    if is_last:
        candidates.append("summary")
    if _has_comparison_data(slide):
        candidates.append("comparison")
    if _has_timeline_data(slide):
        candidates.append("timeline")
    if slide.stat or slide.quote or slide.bullets:
        candidates.append("stat")
    if slide.takeaways or slide.bullets or slide.steps:
        candidates.append("summary")
    candidates.extend(["split", "stat", "summary"])
    for candidate in candidates:
        if candidate != prev and candidate not in exclude:
            return candidate
    return "split" if prev != "split" and "split" not in exclude else "stat"


def _prepare_layout_fields(slide: DeckSlide, layout: str, topic: str) -> None:
    if layout == "stat":
        if not slide.stat and not slide.quote:
            stat, label, matched = _find_strong_stat([slide.title, *slide.bullets])
            if stat:
                slide.stat = stat
                slide.stat_label = slide.stat_label or label or slide.title
                if matched > 0:
                    slide.bullets = [b for i, b in enumerate(slide.bullets, start=1) if i != matched][:3]
                else:
                    slide.bullets = slide.bullets[:3]
            elif slide.bullets:
                slide.quote = slide.bullets[0]
                slide.attribution = slide.attribution or topic
                slide.bullets = slide.bullets[1:3]
            else:
                slide.quote = slide.title
                slide.attribution = slide.attribution or topic
        elif slide.stat:
            slide.stat_label = slide.stat_label or slide.title
            slide.bullets = [b for b in slide.bullets if b != slide.stat][:3]
        else:
            slide.attribution = slide.attribution or topic
            slide.bullets = slide.bullets[:3]
    elif layout == "timeline":
        if slide.steps:
            steps = list(slide.steps)
        else:
            steps = list(slide.bullets)
            slide.bullets = []
        steps = [step[:140] for step in steps if step][:5]
        slide.steps = steps or [slide.title]
    elif layout == "comparison":
        headers = slide.headers[:4]
        rows = [row[:4] for row in slide.rows[:6] if any(row)]
        if not rows:
            pairs = _extract_pairs(slide.bullets)
            if pairs:
                if not headers or len(headers) < 2:
                    headers = ["Dimension", "Detail"]
                rows = pairs[:6]
        if not headers:
            width = max((len(row) for row in rows), default=2)
            width = min(4, max(2, width))
            headers = ["Factor", "Option A", "Option B", "Option C"][:width]
        width = len(headers)
        fixed: list[list[str]] = []
        for row in rows[:6]:
            cells = list(row[:width])
            cells.extend([""] * (width - len(cells)))
            fixed.append(cells)
        if not fixed:
            fixed = [[slide.title] + [""] * (width - 1)]
        slide.headers = headers
        slide.rows = fixed
    elif layout == "summary":
        items = slide.takeaways or slide.bullets or slide.steps
        if not items and slide.stat:
            items = [f"{slide.stat} — {slide.stat_label or slide.title}"]
        if not items and slide.quote:
            items = [slide.quote]
        items = [item[:150] for item in items if item][:4]
        slide.takeaways = items or [slide.title or topic]
    elif layout == "split":
        bullets = slide.bullets or slide.takeaways or slide.steps
        if not bullets:
            if slide.stat:
                bullets = [f"{slide.stat} — {slide.stat_label}".strip(" —")]
            elif slide.quote:
                bullets = [slide.quote]
            else:
                bullets = [slide.title]
        slide.bullets = [bullet[:160] for bullet in bullets if bullet][:4]


def _assign_and_prepare_layouts(slides: list[DeckSlide], topic: str) -> None:
    prev = ""
    content_count = len(slides)
    for index, slide in enumerate(slides):
        requested = slide.layout if slide.layout in SPECIAL_LAYOUTS else ""
        is_last = index == content_count - 1
        if requested:
            chosen = requested
        elif is_last and content_count >= 2:
            chosen = "summary"
        elif content_count == 1:
            chosen = "summary"
        else:
            chosen = _auto_layout(slide, index, prev, is_last, content_count)
        if chosen == prev:
            chosen = _alternate_layout(slide, prev, is_last, index)
        if chosen == "comparison" and not _has_comparison_data(slide):
            chosen = _alternate_layout(slide, prev, is_last, index, exclude=("comparison",))
        slide.layout = chosen
        _prepare_layout_fields(slide, chosen, topic)
        prev = chosen


def normalize_deck(raw: dict[str, Any], topic: str, slide_count: int) -> DeckSpec:
    if not isinstance(raw, dict):
        raise DeckFormatError("The AI did not return a usable presentation.")
    title = _text(raw.get("title"), 120) or topic
    subtitle = _text(raw.get("subtitle"), 160) or "A practical overview"
    theme_key = ""
    if isinstance(raw.get("theme"), str):
        try:
            parsed = parse_theme(raw.get("theme"))
        except ValueError:
            parsed = None
        theme_key = parsed or ""
    deck_notes = _text(raw.get("notes") or raw.get("speaker_notes"), 600)
    raw_slides = raw.get("slides")
    if not isinstance(raw_slides, list):
        raw_slides = []
    content_needed = max(0, slide_count - 1)
    cleaned: list[DeckSlide] = []
    for item in raw_slides:
        if not isinstance(item, dict):
            continue
        slide_title = _text(item.get("title") or item.get("headline"), 90)
        if not slide_title:
            continue
        bullets = _clean_strings(item.get("bullets") or item.get("points"), 160, 5)
        steps = _clean_strings(item.get("steps") or item.get("process"), 140, 5)
        headers = _clean_strings(item.get("headers") or item.get("columns"), 70, 4)
        rows = _clean_rows(item.get("rows"))
        takeaways = _clean_strings(item.get("takeaways") or item.get("key_takeaways"), 150, 4)
        stat = _text(item.get("stat") or item.get("value") or item.get("big_stat") or item.get("number"), 24)
        stat_label = _text(item.get("stat_label") or item.get("stat_context") or item.get("label"), 100)
        quote = _text(item.get("quote") or item.get("pull_quote"), 240)
        attribution = _text(item.get("attribution") or item.get("source"), 80)
        visual = _text(item.get("visual") or item.get("visual_type"), 40)
        caption = _text(item.get("caption") or item.get("visual_caption"), 90)
        image_query = _text(item.get("image_query") or item.get("visual_query"), 120)
        if not (bullets or steps or headers or rows or takeaways or stat or quote):
            continue
        slide = DeckSlide(
            title=slide_title,
            bullets=bullets,
            notes=_text(item.get("notes") or item.get("speaker_notes"), 600),
            layout=_layout_from_raw(item.get("layout")),
            stat=stat,
            stat_label=stat_label,
            quote=quote,
            attribution=attribution,
            steps=steps,
            headers=headers,
            rows=rows,
            takeaways=takeaways,
            visual=visual,
            caption=caption,
            image_query=image_query,
        )
        cleaned.append(slide)
    if content_needed and not cleaned:
        raise DeckFormatError("The AI did not return usable content slides. Try again.")
    while len(cleaned) < content_needed:
        cleaned.append(
            DeckSlide(
                title="Next step",
                bullets=[
                    "Review the main ideas from this deck",
                    "Write down one open question",
                    "Choose one action to take next",
                ],
            )
        )
    cleaned = cleaned[:content_needed]
    _assign_and_prepare_layouts(cleaned, topic)
    return DeckSpec(title=title, subtitle=subtitle, theme=theme_key, notes=deck_notes, slides=cleaned)


# ---- Visual generation -------------------------------------------------------


def _hex_to_rgb(value: str) -> tuple[int, int, int]:
    raw = str(value).strip().lstrip("#")
    if len(raw) == 3:
        raw = "".join(ch * 2 for ch in raw)
    return int(raw[0:2], 16), int(raw[2:4], 16), int(raw[4:6], 16)


def _rgb(value: str | RGBColor) -> RGBColor:
    if isinstance(value, RGBColor):
        return value
    r, g, b = _hex_to_rgb(value)
    return RGBColor(r, g, b)


def _mix(hex_a: str, hex_b: str, amount: float) -> str:
    """Blend hex_a toward hex_b. amount=0 returns hex_a, amount=1 returns hex_b."""
    ar, ag, ab = _hex_to_rgb(hex_a)
    br, bg, bb = _hex_to_rgb(hex_b)
    t = max(0.0, min(1.0, amount))
    return "#{:02X}{:02X}{:02X}".format(
        round(ar + (br - ar) * t), round(ag + (bg - ag) * t), round(ab + (bb - ab) * t)
    )


_PIL_FONT_CACHE: dict[int, Any] = {}


def _pil_font(size: int) -> Any:
    size = max(8, int(size))
    if size not in _PIL_FONT_CACHE:
        try:
            _PIL_FONT_CACHE[size] = ImageFont.load_default(size=size)
        except Exception:
            _PIL_FONT_CACHE[size] = ImageFont.load_default()
    return _PIL_FONT_CACHE[size]


def _wrap_pil(draw: ImageDraw.ImageDraw, text: str, font: Any, max_width: int, max_lines: int = 3) -> list[str]:
    words = str(text).split()
    if not words:
        return [""]
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        width = draw.textlength(candidate, font=font)
        if width <= max_width or not current:
            current = candidate
        else:
            lines.append(current)
            current = word
            if len(lines) >= max_lines:
                break
    if current and len(lines) < max_lines:
        lines.append(current)
    if len(lines) == max_lines and len(" ".join(words)) > len(" ".join(lines)):
        last = lines[-1]
        while last and draw.textlength(last + "…", font=font) > max_width:
            last = last[:-1].rstrip()
        lines[-1] = last + "…" if last else "…"
    return lines


def _draw_pil_lines(
    draw: ImageDraw.ImageDraw,
    xy: tuple[int, int],
    lines: list[str],
    *,
    size: int,
    fill: str,
    align: str = "left",
    bold: bool = False,
    line_gap: float = 1.18,
    max_width: int | None = None,
) -> int:
    font = _pil_font(size)
    x, y = xy
    stroke = max(1, int(size * 0.035)) if bold else 0
    for index, line in enumerate(lines):
        width = draw.textlength(line, font=font)
        draw_x = x
        if max_width is not None:
            if align == "right":
                draw_x = x - width
            elif align == "center":
                draw_x = x - width / 2
        draw.text(
            (draw_x, y + index * size * line_gap),
            line,
            font=font,
            fill=fill,
            stroke_width=stroke,
            stroke_fill=fill if stroke else None,
        )
    return int(len(lines) * size * line_gap)


def _fit_pil_lines(
    draw: ImageDraw.ImageDraw,
    text: str,
    max_width: int,
    max_height: int,
    max_size: int,
    min_size: int = 18,
    *,
    max_lines: int = 3,
    bold: bool = False,
) -> tuple[list[str], int]:
    size = max_size
    while size > min_size:
        font = _pil_font(size)
        lines = _wrap_pil(draw, text, font, max_width, max_lines)
        needed = int(len(lines) * size * 1.18)
        if needed <= max_height:
            return lines, size
        size -= 2
    font = _pil_font(min_size)
    return _wrap_pil(draw, text, font, max_width, max_lines), min_size


def _pil_png(img: Image.Image) -> bytes:
    buffer = io.BytesIO()
    img.convert("RGB").save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def _vertical_gradient(size: tuple[int, int], top_hex: str, bottom_hex: str) -> Image.Image:
    width, height = size
    strip = Image.new("RGB", (1, max(1, height)))
    pixels = strip.load()
    for y in range(height):
        pixels[0, y] = _hex_to_rgb(_mix(top_hex, bottom_hex, y / max(1, height - 1)))
    return strip.resize((width, height), Image.Resampling.BICUBIC)


def _parse_chart_number(text: str) -> tuple[float, str] | None:
    match = re.search(
        r"([$€£]?)\s*(\d+(?:[.,]\d+)?)\s*(%|percent|x|×|bn|billion|m|million|k)?",
        str(text),
        re.I,
    )
    if not match:
        return None
    raw_num = match.group(2).replace(",", ".")
    try:
        number = float(raw_num)
    except ValueError:
        return None
    prefix = match.group(1) or ""
    unit = (match.group(3) or "").lower()
    if unit == "percent":
        unit = "%"
    display = f"{prefix}{match.group(2)}{(' ' + unit) if unit and unit not in ('%', 'x', '×') else unit}"
    return number, display.strip()


def _chart_pairs(spec: DeckSlide, topic: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    candidates: list[str] = [spec.title, *spec.bullets, *spec.steps, *spec.takeaways]
    if spec.quote:
        candidates.append(spec.quote)
    if spec.stat:
        stat_label = _text(spec.stat_label or spec.title or "Headline figure", 28)
        candidates.insert(0, f"{stat_label}: {spec.stat}")
    for text in candidates:
        pair: tuple[str, str] | None = None
        for sep in (":", " — ", " – ", " - "):
            if sep in text:
                left, right = text.split(sep, 1)
                parsed = _parse_chart_number(right)
                if left.strip() and parsed:
                    pair = (left.strip(" -–—"), right.strip(" -–—"))
                    break
        if pair is None:
            match = STRONG_STAT_RE.search(text)
            if match:
                label = text[: match.start()].strip(" -:—–,;(") or text[match.end():].strip(" -:—–,;)") or spec.title
                pair = (label, match.group(0))
        if pair is None:
            continue
        parsed = _parse_chart_number(pair[1])
        if not parsed:
            continue
        label = _text(pair[0], 30)
        if not label:
            continue
        key = label.lower()
        if key in seen:
            continue
        seen.add(key)
        rows.append({"label": label, "value": parsed[0], "display": parsed[1]})
        if len(rows) >= 4:
            break
    return rows


def _matplotlib_chart(
    labels: list[str], values: list[float], displays: list[str], theme: dict[str, Any], title: str
) -> bytes | None:
    if not labels or not values:
        return None
    try:
        import matplotlib

        matplotlib.use("Agg", force=True)
        import matplotlib.pyplot as plt
    except Exception:
        return None
    try:
        fig, ax = plt.subplots(figsize=(8.0, 4.9), dpi=180)
        fig.patch.set_facecolor(theme["surface"])
        ax.set_facecolor(theme["surface"])
        colors = list(theme["chart_colors"])
        bar_colors = [colors[index % len(colors)] for index in range(len(labels))]
        positions = list(range(len(labels)))
        ax.barh(positions, values, color=bar_colors, height=0.56, zorder=3)
        ax.invert_yaxis()
        ax.set_yticks(positions)
        ax.set_yticklabels(labels, fontsize=11, color=theme["ink"])
        ax.tick_params(axis="x", colors=theme["muted"], labelsize=9)
        ax.tick_params(axis="y", length=0)
        for spine in ax.spines.values():
            spine.set_visible(False)
        ax.xaxis.grid(True, color=theme["line"], linewidth=0.7, alpha=0.7, zorder=0)
        ax.set_axisbelow(True)
        top_value = max(values) if max(values) > 0 else 1.0
        ax.set_xlim(0, top_value * 1.24)
        for index, (value, display) in enumerate(zip(values, displays)):
            ax.text(
                value + top_value * 0.025,
                index,
                display,
                va="center",
                ha="left",
                fontsize=11,
                fontweight="bold",
                color=theme["ink"],
            )
        ax.set_title(title.upper(), loc="left", fontsize=12, fontweight="bold", color=theme["accent"], pad=16)
        fig.tight_layout(pad=1.5)
        buffer = io.BytesIO()
        fig.savefig(buffer, format="png", facecolor=fig.get_facecolor(), bbox_inches="tight")
        plt.close(fig)
        return buffer.getvalue()
    except Exception:
        try:
            plt.close("all")
        except Exception:
            pass
        return None


def _chart_png(data: list[dict[str, Any]], theme: dict[str, Any], title: str = "Data snapshot") -> bytes:
    labels = [str(item["label"]) for item in data]
    values = [float(item["value"]) for item in data]
    displays = [str(item["display"]) for item in data]
    matplotlib_bytes = _matplotlib_chart(labels, values, displays, theme, title)
    if matplotlib_bytes:
        return matplotlib_bytes
    width, height = 1600, 1100
    background = theme["background"]
    surface = theme["surface"]
    ink = theme["ink"]
    muted = theme["muted"]
    accent = theme["accent"]
    line = theme["line"]
    img = Image.new("RGB", (width, height), background)
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle(
        [50, 50, width - 50, height - 50], radius=32, fill=surface, outline=_mix(surface, ink, 0.12), width=3
    )
    draw.rectangle([86, 88, 190, 100], fill=accent)
    _draw_pil_lines(draw, (86, 116), [title.upper()[:34]], size=30, fill=accent, bold=True)
    if not data:
        return _pil_png(img)
    max_value = max(values) if values and max(values) > 0 else 1.0
    n = len(data)
    left_x = 86
    label_right = 420
    bar_x = 470
    bar_right = width - 250
    chart_top = 230
    chart_bottom = height - 120
    row_height = (chart_bottom - chart_top) / max(1, n)
    for fraction in (0.25, 0.5, 0.75, 1.0):
        gx = int(bar_x + (bar_right - bar_x) * fraction)
        draw.line([(gx, chart_top - 16), (gx, chart_bottom)], fill=_mix(surface, line, 0.55), width=2)
    palette = list(theme["chart_colors"])
    for index, item in enumerate(data):
        center_y = chart_top + row_height * (index + 0.5)
        label_lines, label_size = _fit_pil_lines(
            draw, item["label"], label_right - left_x, int(row_height * 0.72), 28, 18, max_lines=2
        )
        _draw_pil_lines(
            draw,
            (label_right, int(center_y - len(label_lines) * label_size * 0.60)),
            label_lines,
            size=label_size,
            fill=ink,
            align="right",
            bold=True,
            line_gap=1.12,
            max_width=label_right - left_x,
        )
        bar_height = int(min(106, row_height * 0.46))
        bar_top = int(center_y - bar_height / 2)
        bar_length = int(max(44, (item["value"] / max_value) * (bar_right - bar_x)))
        color = palette[index % len(palette)]
        draw.rounded_rectangle(
            [bar_x, bar_top, bar_x + bar_length, bar_top + bar_height], radius=18, fill=color
        )
        value_font = _pil_font(34)
        value_text = item["display"]
        value_width = draw.textlength(value_text, font=value_font)
        value_color = ink
        if bar_x + bar_length + 20 + value_width > width - 90:
            # Long value: put it inside the bar end when it fits, else shrink.
            if bar_length > value_width + 36:
                draw.text(
                    (bar_x + bar_length - 18, center_y - 20),
                    value_text,
                    font=value_font,
                    fill=theme["on_accent"] if color == accent else "#FFFFFF",
                    anchor="ra",
                    stroke_width=1,
                    stroke_fill=theme["on_accent"] if color == accent else "#FFFFFF",
                )
            else:
                small_font = _pil_font(26)
                draw.text((width - 90, center_y), value_text, font=small_font, fill=value_color, anchor="rm")
        else:
            draw.text(
                (bar_x + bar_length + 20, center_y),
                value_text,
                font=value_font,
                fill=value_color,
                anchor="lm",
                stroke_width=1,
                stroke_fill=value_color,
            )
    _draw_pil_lines(
        draw,
        (86, height - 92),
        [f"{theme['name'].upper()}  /  DATA SNAPSHOT"],
        size=20,
        fill=muted,
        bold=True,
    )
    return _pil_png(img)


def _process_png(steps: list[str], theme: dict[str, Any], title: str = "Process map") -> bytes:
    width, height = 1600, 1100
    background = theme["background"]
    surface = theme["surface"]
    ink = theme["ink"]
    muted = theme["muted"]
    accent = theme["accent"]
    img = Image.new("RGB", (width, height), background)
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle(
        [50, 50, width - 50, height - 50], radius=32, fill=surface, outline=_mix(surface, ink, 0.12), width=3
    )
    draw.rectangle([86, 88, 190, 100], fill=accent)
    _draw_pil_lines(draw, (86, 116), [title.upper()[:34]], size=30, fill=accent, bold=True)
    clean = [step for step in steps if step][:5] or ["Set the context", "Explain the shift", "Land the outcome"]
    n = len(clean)
    top = 215
    bottom = height - 110
    gap = 28 if n > 3 else 36
    card_h = (bottom - top - gap * (n - 1)) / n
    for index, step in enumerate(clean):
        y0 = int(top + index * (card_h + gap))
        y1 = int(y0 + card_h)
        card_fill = _mix(surface, background, 0.42 if index % 2 == 0 else 0.12)
        draw.rounded_rectangle(
            [90, y0, width - 90, y1],
            radius=24,
            fill=card_fill,
            outline=_mix(card_fill, ink, 0.10),
            width=3,
        )
        draw.rectangle([90, y0 + 22, 102, y1 - 22], fill=accent)
        circle_r = min(46, int(card_h * 0.30))
        cx = 170
        cy = int((y0 + y1) / 2)
        draw.ellipse([cx - circle_r, cy - circle_r, cx + circle_r, cy + circle_r], fill=accent)
        num_font = _pil_font(int(circle_r * 0.9))
        draw.text(
            (cx, cy - 1),
            f"{index + 1}",
            font=num_font,
            fill=theme["on_accent"],
            anchor="mm",
            stroke_width=1,
            stroke_fill=theme["on_accent"],
        )
        lines, size = _fit_pil_lines(
            draw, step, width - 380, int(card_h * 0.72), 38, 22, max_lines=2, bold=True
        )
        text_top = int(cy - len(lines) * size * 0.58)
        _draw_pil_lines(draw, (250, text_top), lines, size=size, fill=ink, bold=True, line_gap=1.14)
        if index < n - 1:
            arrow_x = cx
            arrow_y = y1 + gap // 2
            span = max(8, gap // 3)
            draw.polygon(
                [(arrow_x - span, arrow_y - span), (arrow_x + span, arrow_y - span), (arrow_x, arrow_y + span)],
                fill=accent,
            )
    _draw_pil_lines(
        draw,
        (86, height - 88),
        [f"{theme['name'].upper()}  /  PROCESS MAP"],
        size=20,
        fill=muted,
        bold=True,
    )
    return _pil_png(img)


def _hero_graphic_png(theme: dict[str, Any], topic: str, variant: int = 0, aspect: float = 1.3) -> bytes:
    width = 1600
    height = int(max(760, min(1680, width / max(0.6, min(2.2, aspect)))))
    key = theme["key"]
    background = theme["background"]
    surface = theme["surface"]
    ink = theme["ink"]
    muted = theme["muted"]
    accent = theme["accent"]
    line = theme["line"]
    seed = int(hashlib.sha1(f"{topic}:{variant}".encode("utf-8")).hexdigest()[:8], 16)
    shift = (seed % 7) / 100.0
    W, H = width, height

    if key == "editorial_light":
        img = Image.new("RGB", (W, H), background)
        draw = ImageDraw.Draw(img)
        # Paper-dot texture.
        dot = _mix(background, ink, 0.10)
        for x in range(70, W - 40, 74):
            for y in range(58, H - 40, 74):
                draw.ellipse([x, y, x + 3, y + 3], fill=dot)
        # Editorial spine.
        draw.rectangle([int(W * 0.075), 0, int(W * 0.095), H], fill=ink)
        draw.rectangle([int(W * 0.15), int(H * 0.15), int(W * 0.43), int(H * 0.165)], fill=accent)
        # Vermilion sun overlapping a thin ink ring.
        cx, cy = int(W * (0.72 + shift * 0.35)), int(H * 0.43)
        r = int(min(W, H) * 0.285)
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=accent)
        ring = int(r * 1.26)
        draw.ellipse([cx - ring, cy - ring, cx + ring, cy + ring], outline=ink, width=7)
        draw.arc(
            [cx - ring * 1.45, cy - ring * 1.45, cx + ring * 1.45, cy + ring * 1.45],
            start=200,
            end=338,
            fill=accent,
            width=10,
        )
        # Ink block and rules.
        draw.rectangle([int(W * 0.17), int(H * 0.68), int(W * 0.47), int(H * 0.72)], fill=ink)
        draw.rectangle([int(W * 0.17), int(H * 0.76), int(W * 0.33), int(H * 0.765)], fill=ink)
        draw.rectangle([int(W * 0.62), int(H * 0.72), int(W * 0.91), int(H * 0.80)], fill=_mix(background, ink, 0.88))
        draw.ellipse([int(W * 0.845), int(H * 0.715), int(W * 0.885), int(H * 0.785)], fill=accent)
        return _pil_png(img)

    if key == "midnight_tech":
        top_color = _mix(background, "#02040A", 0.35)
        bottom_color = _mix(background, accent, 0.12)
        img = _vertical_gradient((W, H), top_color, bottom_color)
        draw = ImageDraw.Draw(img)
        grid = _mix(background, accent, 0.14)
        for gx in range(0, W, max(70, W // 16)):
            draw.line([(gx, 0), (gx, H)], fill=grid, width=2)
        for gy in range(0, H, max(70, H // 11)):
            draw.line([(0, gy), (W, gy)], fill=grid, width=2)
        cx, cy = int(W * (0.72 - shift * 0.25)), int(H * 0.45)
        base = min(W, H) * 0.27
        for factor, color, alpha in ((1.75, _mix(background, accent, 0.28), 4), (1.35, accent, 6), (0.92, accent, 4)):
            rr = int(base * factor)
            draw.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=color, width=alpha)
        rr = int(base * 0.72)
        draw.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=_mix(surface, background, 0.25))
        nodes = [
            (cx, cy - int(rr * 0.55)),
            (cx + int(rr * 0.58), cy + int(rr * 0.28)),
            (cx - int(rr * 0.52), cy + int(rr * 0.36)),
        ]
        colors = ("#39E6D0", "#7C6CFF", "#FFB86B")
        for a, b, color in ((nodes[0], nodes[1], colors[0]), (nodes[1], nodes[2], colors[1]), (nodes[2], nodes[0], colors[2])):
            draw.line([a, b], fill=color, width=6)
        for node, color in zip(nodes, colors):
            draw.ellipse([node[0] - 17, node[1] - 17, node[0] + 17, node[1] + 17], fill=color)
            draw.ellipse([node[0] - 30, node[1] - 30, node[0] + 30, node[1] + 30], outline=_mix(color, background, 0.4), width=3)
        draw.polygon([(W * 0.12, H), (W * 0.28, H), (W * 0.38, 0), (W * 0.22, 0)], fill=_mix(background, accent, 0.10))
        bar_x = int(W * 0.14)
        for index, fraction in enumerate((0.24, 0.42, 0.62, 0.82)):
            bh = int(H * fraction * 0.30)
            color = _mix(surface, accent, 0.15 + index * 0.19)
            draw.rounded_rectangle(
                [bar_x + index * 62, int(H * 0.80) - bh, bar_x + index * 62 + 34, int(H * 0.80)],
                radius=8,
                fill=color,
            )
        draw.rectangle([int(W * 0.87), 0, W, 12], fill=accent)
        return _pil_png(img)

    if key == "warm_academic":
        img = Image.new("RGB", (W, H), background)
        draw = ImageDraw.Draw(img)
        # Ruled paper and double frame.
        rule = _mix(background, line, 0.62)
        for y in range(int(H * 0.14), int(H * 0.9), max(54, H // 12)):
            draw.line([(int(W * 0.08), y), (int(W * 0.92), y)], fill=rule, width=2)
        draw.rectangle([int(W * 0.025), int(H * 0.035), int(W * 0.975), int(H * 0.965)], outline=_mix(background, ink, 0.25), width=4)
        draw.rectangle([int(W * 0.04), int(H * 0.055), int(W * 0.96), int(H * 0.945)], outline=_mix(background, accent, 0.35), width=2)
        # Classical arch + terracotta sun.
        ax0, ax1 = int(W * 0.56), int(W * 0.86)
        arch_top = int(H * (0.17 + shift * 0.12))
        arch_bottom = int(H * 0.85)
        arch_r = (ax1 - ax0) // 2
        draw.arc([ax0, arch_top, ax1, arch_top + 2 * arch_r], start=180, end=360, fill=ink, width=8)
        draw.line([(ax0, arch_top + arch_r), (ax0, arch_bottom)], fill=ink, width=8)
        draw.line([(ax1, arch_top + arch_r), (ax1, arch_bottom)], fill=ink, width=8)
        draw.line([(ax0, arch_bottom), (ax1, arch_bottom)], fill=ink, width=8)
        for column in (0.66, 0.76):
            draw.line([(int(W * column), arch_top + arch_r + 32), (int(W * column), arch_bottom - 26)], fill=_mix(ink, background, 0.35), width=4)
        cx, cy = int(W * 0.32), int(H * 0.43)
        sun = int(min(W, H) * 0.20)
        draw.ellipse([cx - sun, cy - sun, cx + sun, cy + sun], fill=accent)
        draw.ellipse([cx - sun - 24, cy - sun - 24, cx + sun + 24, cy + sun + 24], outline=_mix(background, accent, 0.55), width=5)
        for angle in range(0, 360, 30):
            rad = math.radians(angle)
            r1, r2 = sun * 1.28, sun * 1.48
            draw.line(
                [(cx + math.cos(rad) * r1, cy + math.sin(rad) * r1), (cx + math.cos(rad) * r2, cy + math.sin(rad) * r2)],
                fill=_mix(background, accent, 0.65),
                width=3,
            )
        # Stylised leaves.
        leaf = _mix(background, "#2F5D50", 0.82)
        draw.arc([int(W * 0.12), int(H * 0.66), int(W * 0.44), int(H * 0.90)], start=250, end=80, fill=leaf, width=12)
        draw.arc([int(W * 0.15), int(H * 0.69), int(W * 0.41), int(H * 0.87)], start=265, end=70, fill=leaf, width=7)
        return _pil_png(img)

    # minimal_bold
    img = Image.new("RGB", (W, H), background)
    draw = ImageDraw.Draw(img)
    draw.rectangle([int(W * 0.07), 0, int(W * 0.095), H], fill=ink)
    draw.line([(0, int(H * 0.19)), (W, int(H * 0.19))], fill=_mix(background, ink, 0.85), width=3)
    draw.line([(int(W * 0.34), 0), (int(W * 0.34), H)], fill=_mix(background, ink, 0.88), width=3)
    cx, cy = int(W * (0.78 + shift * 0.18)), int(H * 0.49)
    radius = int(min(W, H) * 0.36)
    draw.ellipse([cx - radius, cy - radius, cx + radius, cy + radius], fill=accent)
    inner = int(radius * 0.47)
    draw.ellipse([cx - inner, cy - inner, cx + inner, cy + inner], fill=background)
    draw.rectangle([int(W * 0.14), int(H * 0.70), int(W * 0.30), int(H * 0.78)], fill=ink)
    draw.rectangle([int(W * 0.14), int(H * 0.82), int(W * 0.22), int(H * 0.835)], fill=accent)
    draw.rectangle([int(W * 0.14), int(H * 0.87), int(W * 0.19), int(H * 0.885)], fill=ink)
    draw.rectangle([0, H - 12, int(W * 0.52), H], fill=ink)
    return _pil_png(img)


# ---- Optional remote image helper -------------------------------------------


def _remote_images_enabled() -> bool:
    flag = os.getenv("PROXIMA_PPTX_REMOTE_IMAGES", "").strip().lower()
    if flag in ("0", "false", "no", "off"):
        return False
    if flag in ("1", "true", "yes", "on"):
        return True
    return bool((os.getenv("UNSPLASH_ACCESS_KEY") or os.getenv("PROXIMA_PPTX_UNSPLASH_KEY") or "").strip())


def _validate_image_bytes(data: bytes) -> bool:
    if not data or len(data) > 8_000_000:
        return False
    try:
        with Image.open(io.BytesIO(data)) as image:
            image.verify()
            if image.width < 200 or image.height < 140:
                return False
        return True
    except Exception:
        return False


def _http_get(url: str, *, params: dict[str, Any] | None = None, headers: dict[str, str] | None = None, timeout: float = 4.0) -> Any:
    if httpx is None:
        return None
    return httpx.get(url, params=params, headers=headers, timeout=timeout, follow_redirects=True)


def _fetch_unsplash(query: str, key: str, timeout: float) -> bytes | None:
    try:
        response = _http_get(
            "https://api.unsplash.com/search/photos",
            params={"query": query, "per_page": 1, "orientation": "landscape", "content_filter": "high"},
            headers={"Authorization": f"Client-ID {key}", "Accept-Version": "v1"},
            timeout=timeout,
        )
        if response is None or response.status_code != 200:
            return None
        payload = response.json()
        results = payload.get("results") if isinstance(payload, dict) else None
        if not results:
            return None
        url = (results[0].get("urls") or {}).get("regular")
        if not url:
            return None
        image_response = _http_get(str(url), headers={"Accept": "image/*"}, timeout=timeout)
        if image_response is None or image_response.status_code != 200:
            return None
        data = image_response.content
        return data if _validate_image_bytes(data) else None
    except Exception as exc:
        LOG.debug("Unsplash image fetch failed: %s", exc)
        return None


def _fetch_wikimedia(query: str, timeout: float) -> bytes | None:
    try:
        response = _http_get(
            "https://commons.wikimedia.org/w/api.php",
            params={
                "action": "query",
                "generator": "search",
                "gsrsearch": query,
                "gsrnamespace": 6,
                "gsrlimit": 3,
                "prop": "imageinfo",
                "iiprop": "url|mime|size",
                "iiurlwidth": 1600,
                "format": "json",
            },
            headers={"User-Agent": "ProximaDeckBuilder/1.1 (educational presentation tool)"},
            timeout=timeout,
        )
        if response is None or response.status_code != 200:
            return None
        payload = response.json()
        pages = ((payload.get("query") or {}).get("pages") or {}) if isinstance(payload, dict) else {}
        ordered = sorted(pages.values(), key=lambda page: page.get("index", 0)) if isinstance(pages, dict) else []
        for page in ordered:
            infos = page.get("imageinfo") or []
            if not infos:
                continue
            info = infos[0]
            mime = str(info.get("mime") or "").lower()
            if mime not in ("image/jpeg", "image/png", "image/webp"):
                continue
            url = info.get("thumburl") or info.get("url")
            if not url:
                continue
            image_response = _http_get(str(url), headers={"User-Agent": "ProximaDeckBuilder/1.1"}, timeout=timeout)
            if image_response is None or image_response.status_code != 200:
                continue
            data = image_response.content
            if _validate_image_bytes(data):
                return data
        return None
    except Exception as exc:
        LOG.debug("Wikimedia image fetch failed: %s", exc)
        return None


def fetch_stock_image(
    topic: str,
    theme_key: str = "editorial_light",
    *,
    query: str | None = None,
    timeout: float = 4.0,
) -> bytes | None:
    """Fetch a topic image from Unsplash or Wikimedia Commons. Return None on any failure.

    Builder calls this only when PROXIMA_PPTX_REMOTE_IMAGES is enabled or an
    Unsplash key exists. Direct callers still get a graceful None fallback.
    """
    search_query = " ".join(str(query or topic or "").split())[:120]
    if not search_query:
        return None
    unsplash_key = (os.getenv("UNSPLASH_ACCESS_KEY") or os.getenv("PROXIMA_PPTX_UNSPLASH_KEY") or "").strip()
    if unsplash_key:
        data = _fetch_unsplash(search_query, unsplash_key, timeout)
        if data:
            return data
    return _fetch_wikimedia(search_query, timeout)


def _fit_image_bytes(image_bytes: bytes, aspect: float) -> bytes | None:
    try:
        with Image.open(io.BytesIO(image_bytes)) as source:
            source.load()
            target_w = 1500
            target_h = max(300, int(target_w / max(0.4, min(3.0, aspect))))
            fitted = ImageOps.fit(source.convert("RGB"), (target_w, target_h), method=Image.Resampling.LANCZOS)
            return _pil_png(fitted)
    except Exception:
        return None


# ---- PowerPoint primitives ---------------------------------------------------


def _fit_size(
    text: str,
    width_in: float,
    height_in: float,
    max_size: float,
    min_size: float = 10.0,
    *,
    factor: float = 0.53,
    line_spacing: float = 1.08,
) -> int:
    raw = str(text or "")
    if not raw:
        return int(round(max_size))
    size = float(max_size)
    while size > min_size:
        chars_per_line = max(4, int(width_in * 72 / max(1.0, size * factor)))
        lines = 0
        for part in raw.split("\n"):
            lines += max(1, math.ceil(len(part) / chars_per_line))
        line_height = size * line_spacing / 72.0
        if lines * line_height <= height_in * 0.97:
            return int(round(size))
        size -= 1.0
    return int(round(min_size))


def _style_run(
    run: Any,
    theme: dict[str, Any],
    size: float,
    color: str,
    *,
    bold: bool = False,
    italic: bool = False,
    font_kind: str = "body",
    spacing: int | None = None,
) -> None:
    font = theme["fonts"][font_kind]
    primary = font["name"]
    fallback = font.get("fallback") or [primary]
    run.font.name = primary
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.color.rgb = _rgb(color)
    rpr = run._r.get_or_add_rPr()
    for tag in ("a:ea", "a:cs"):
        element = rpr.find(qn(tag))
        if element is None:
            element = OxmlElement(tag)
            rpr.append(element)
        element.set("typeface", str(fallback[0]) if fallback else primary)
    if spacing is not None:
        rpr.set("spc", str(int(spacing)))


def _add_text(
    slide: Any,
    x: float,
    y: float,
    w: float,
    h: float,
    text: str,
    *,
    theme: dict[str, Any],
    size: float,
    color: str,
    bold: bool = False,
    italic: bool = False,
    font_kind: str = "body",
    align: Any = PP_ALIGN.LEFT,
    anchor: Any = MSO_ANCHOR.TOP,
    line_spacing: float = 1.08,
    spacing: int | None = None,
) -> Any:
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    frame = box.text_frame
    frame.word_wrap = True
    frame.auto_size = MSO_AUTO_SIZE.NONE
    frame.vertical_anchor = anchor
    frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
    lines = str(text or "").split("\n")
    for index, line in enumerate(lines):
        paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
        paragraph.alignment = align
        paragraph.space_before = Pt(0)
        paragraph.space_after = Pt(0)
        paragraph.line_spacing = line_spacing
        run = paragraph.add_run()
        run.text = line
        _style_run(run, theme, size, color, bold=bold, italic=italic, font_kind=font_kind, spacing=spacing)
    return box


def _no_shadow(shape: Any) -> None:
    try:
        shape.shadow.inherit = False
    except Exception:
        pass


def _set_shape_style(shape: Any, fill: str | None, line_color: str | None = None, line_width: float = 1.0) -> None:
    if fill is None:
        shape.fill.background()
    else:
        shape.fill.solid()
        shape.fill.fore_color.rgb = _rgb(fill)
    if line_color is None:
        shape.line.fill.background()
    else:
        shape.line.color.rgb = _rgb(line_color)
        shape.line.width = Pt(line_width)
    _no_shadow(shape)


def _rect(slide: Any, x: float, y: float, w: float, h: float, fill: str, *, line: str | None = None, line_width: float = 1.0) -> Any:
    shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    _set_shape_style(shape, fill, line, line_width)
    return shape


def _rounded_rect(
    slide: Any,
    x: float,
    y: float,
    w: float,
    h: float,
    fill: str,
    *,
    line: str | None = None,
    line_width: float = 1.0,
    radius: float = 0.08,
) -> Any:
    shape = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    try:
        shape.adjustments[0] = radius
    except Exception:
        pass
    _set_shape_style(shape, fill, line, line_width)
    return shape


def _oval(slide: Any, x: float, y: float, w: float, h: float, fill: str | None, *, line: str | None = None, line_width: float = 1.0) -> Any:
    shape = slide.shapes.add_shape(MSO_SHAPE.OVAL, Inches(x), Inches(y), Inches(w), Inches(h))
    _set_shape_style(shape, fill, line, line_width)
    return shape


def _outline_rect(slide: Any, x: float, y: float, w: float, h: float, color: str, width: float = 1.0) -> Any:
    return _outline_shape(slide, MSO_SHAPE.RECTANGLE, x, y, w, h, color, width)


def _outline_shape(slide: Any, shape_type: Any, x: float, y: float, w: float, h: float, color: str, width: float = 1.0) -> Any:
    shape = slide.shapes.add_shape(shape_type, Inches(x), Inches(y), Inches(w), Inches(h))
    _set_shape_style(shape, None, color, width)
    return shape


def _add_connector(slide: Any, x1: float, y1: float, x2: float, y2: float, color: str, width: float = 2.25) -> Any:
    if abs(y2 - y1) < 0.002:
        y2 = y1 + 0.002
    connector = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Inches(x1), Inches(y1), Inches(x2), Inches(y2))
    connector.line.color.rgb = _rgb(color)
    connector.line.width = Pt(width)
    ln = connector.line._get_or_add_ln()
    tail = OxmlElement("a:tailEnd")
    tail.set("type", "triangle")
    tail.set("w", "med")
    tail.set("len", "med")
    ln.append(tail)
    _no_shadow(connector)
    return connector


def _paint_background(slide: Any, theme: dict[str, Any]) -> None:
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = _rgb(theme["background"])


def _add_decor(slide: Any, theme: dict[str, Any], *, cover: bool = False) -> None:
    key = theme["key"]
    bg = theme["background"]
    ink = theme["ink"]
    accent = theme["accent"]
    surface = theme["surface"]
    if key == "editorial_light":
        _rect(slide, 0, 0, SLIDE_W_IN, 0.07, accent)
        _rect(slide, 12.86, 0.35, 0.022, 6.8, _mix(bg, ink, 0.18))
        _outline_shape(slide, MSO_SHAPE.OVAL, 11.0, 5.45, 1.55, 1.55, _mix(bg, ink, 0.14), 1.2)
        _outline_shape(slide, MSO_SHAPE.OVAL, 11.35, 5.8, 0.85, 0.85, _mix(bg, accent, 0.28), 1.0)
    elif key == "midnight_tech":
        grid = _mix(bg, accent, 0.10)
        for gx in (1.55, 3.1, 4.65, 9.0, 10.55, 12.1):
            _rect(slide, gx, 0, 0.012, SLIDE_H_IN, grid)
        for gy in (1.25, 3.75, 6.25):
            _rect(slide, 0, gy, SLIDE_W_IN, 0.012, _mix(bg, accent, 0.07))
        _rect(slide, 11.9, 0, 1.43, 0.07, accent)
        _outline_shape(slide, MSO_SHAPE.OVAL, 10.95, 5.5, 1.65, 1.65, _mix(bg, accent, 0.24), 1.2)
        _outline_shape(slide, MSO_SHAPE.OVAL, 11.35, 5.9, 0.85, 0.85, _mix(bg, accent, 0.42), 1.0)
    elif key == "warm_academic":
        _outline_shape(slide, MSO_SHAPE.RECTANGLE, 0.30, 0.26, SLIDE_W_IN - 0.60, SLIDE_H_IN - 0.52, _mix(bg, ink, 0.16), 0.9)
        _rect(slide, 0.48, 0.38, SLIDE_W_IN - 0.96, 0.012, _mix(bg, ink, 0.16))
        _rect(slide, 0.48, 0.43, SLIDE_W_IN - 0.96, 0.012, _mix(bg, accent, 0.40))
        _outline_shape(slide, MSO_SHAPE.OVAL, 11.25, 5.35, 1.5, 1.5, _mix(bg, accent, 0.30), 1.0)
        _outline_shape(slide, MSO_SHAPE.OVAL, 11.58, 5.68, 0.84, 0.84, _mix(bg, ink, 0.20), 1.0)
    else:  # minimal_bold
        _rect(slide, 12.79, 0, 0.543, SLIDE_H_IN, accent)
        _rect(slide, 0, 0, 0.24, SLIDE_H_IN, ink)
        _outline_shape(slide, MSO_SHAPE.OVAL, 10.55, 5.12, 2.05, 2.05, _mix(bg, ink, 0.15), 2.0)
        _rect(slide, 0.24, 7.06, 12.55, 0.016, _mix(bg, ink, 0.20))


def _add_footer(slide: Any, theme: dict[str, Any], topic: str, page: int, total: int) -> None:
    short_topic = topic if len(topic) <= 56 else topic[:53].rstrip() + "..."
    _rect(slide, MARGIN, 6.985, 0.28, 0.035, theme["accent"])
    _add_text(
        slide, MARGIN + 0.40, 6.955, 7.0, 0.25, short_topic,
        theme=theme, size=9.5, color=theme["muted"], font_kind="body",
    )
    _add_text(
        slide, 9.30, 6.955, 3.31, 0.25, f"{theme['name'].upper()}  /  {page:02d} : {total:02d}",
        theme=theme, size=8.5, color=theme["muted"], font_kind="body", align=PP_ALIGN.RIGHT, spacing=40,
    )


def _add_header(slide: Any, spec: DeckSlide, theme: dict[str, Any], page: int, kicker: str | None = None) -> None:
    if kicker is None:
        kicker = LAYOUT_KICKERS.get(spec.layout, "Insight")
    accent = theme["accent"]
    _rect(slide, MARGIN, 0.59, 0.46, 0.055, accent)
    _add_text(
        slide, MARGIN + 0.62, 0.52, 6.8, 0.24, f"{page:02d}  /  {kicker.upper()}",
        theme=theme, size=9.5, color=accent, bold=True, font_kind="body", spacing=90,
    )
    ghost = _mix(theme["background"], theme["ink"], 0.30 if theme["key"] == "midnight_tech" else 0.18)
    _add_text(
        slide, 11.55, 0.48, 1.06, 0.46, f"{page:02d}",
        theme=theme, size=21, color=ghost, bold=True, font_kind="display", align=PP_ALIGN.RIGHT,
    )
    title_size = _fit_size(spec.title, 10.55, 0.98, 34, 21, factor=0.53, line_spacing=1.0)
    _add_text(
        slide, MARGIN, 0.90, 10.55, 0.98, spec.title,
        theme=theme, size=title_size, color=theme["ink"], bold=True, font_kind="display",
        line_spacing=1.0,
    )
    _rect(slide, MARGIN, 1.965, CONTENT_W, 0.012, _mix(theme["background"], theme["line"], 0.92))
    _rect(slide, MARGIN, 1.94, 1.02, 0.045, accent)


def _add_image_frame(
    slide: Any,
    image_bytes: bytes,
    x: float,
    y: float,
    w: float,
    h: float,
    theme: dict[str, Any],
    *,
    tag: str,
    caption: str,
    aspect: float,
) -> None:
    surface = theme["surface"]
    line = theme["line"]
    accent = theme["accent"]
    ink = theme["ink"]
    muted = theme["muted"]
    _rounded_rect(slide, x, y, w, h, surface, line=_mix(surface, ink, 0.12), line_width=1.0, radius=0.055)
    pad = 0.13
    img_w = w - pad * 2
    img_h = h - pad - 0.52
    img_x = x + pad
    img_y = y + pad
    fitted = _fit_image_bytes(image_bytes, aspect)
    if fitted is None:
        fitted = _hero_graphic_png(theme, caption, aspect=aspect)
    try:
        slide.shapes.add_picture(io.BytesIO(fitted), Inches(img_x), Inches(img_y), Inches(img_w), Inches(img_h))
        _outline_rect(slide, img_x, img_y, img_w, img_h, _mix(surface, ink, 0.18), 0.75)
    except Exception:
        _rect(slide, img_x, img_y, img_w, img_h, _mix(surface, theme["background"], 0.5))
    tag_y = y + h - 0.45
    _rect(slide, x + pad, tag_y + 0.015, 0.20, 0.035, accent)
    _add_text(
        slide, x + pad + 0.30, tag_y, w - pad * 2 - 0.30, 0.18, tag.upper(),
        theme=theme, size=8.2, color=accent, bold=True, font_kind="body", spacing=60,
    )
    cap = caption if len(caption) <= 64 else caption[:61].rstrip() + "..."
    _add_text(
        slide, x + pad, tag_y + 0.20, w - pad * 2, 0.22, cap,
        theme=theme, size=9.3, color=muted, font_kind="body",
    )


def _pick_visual(
    spec: DeckSlide,
    topic: str,
    layout: str,
    theme: dict[str, Any],
    index: int,
    cache: dict[str, bytes | None] | None = None,
) -> tuple[bytes, str, str]:
    hint = (spec.visual or "").strip().lower()
    chart_data = _chart_pairs(spec, topic)
    steps = spec.steps or spec.bullets
    text = " ".join([spec.title, *spec.bullets, *spec.steps])
    wants_image = hint.startswith(("image", "photo", "external", "remote"))
    query = spec.image_query or (hint.split(":", 1)[1].strip() if ":" in hint else "") or topic
    if _remote_images_enabled() and (wants_image or layout in ("split", "summary", "stat")):
        fetch_cache = cache if cache is not None else {}
        cache_key = f"{query}|{theme['key']}"
        if cache_key not in fetch_cache:
            fetch_cache[cache_key] = fetch_stock_image(topic, theme["key"], query=query)
        remote = fetch_cache.get(cache_key)
        if remote:
            return remote, "Topic image", spec.caption or "Reference image for this topic"
    wants_chart = hint in ("chart", "data", "graph", "bar", "numbers")
    wants_process = hint in ("process", "diagram", "timeline", "flow")
    wants_geometric = hint in ("geometric", "hero", "abstract", "illustration")
    if wants_chart and len(chart_data) >= 1:
        return (
            _chart_png(chart_data, theme, spec.caption or "Data snapshot"),
            "Data snapshot",
            spec.caption or "Key figures at a glance",
        )
    if wants_process and len(steps) >= 2:
        return (
            _process_png(steps, theme, spec.caption or "Process map"),
            "Process map",
            spec.caption or "How the stages connect",
        )
    if not wants_geometric:
        chart_threshold = 1 if layout == "stat" else 2
        if len(chart_data) >= chart_threshold:
            return (
                _chart_png(chart_data, theme, spec.caption or "Data snapshot"),
                "Data snapshot",
                spec.caption or "Key figures at a glance",
            )
        if layout != "summary" and len(steps) >= 2 and (spec.steps or PROCESS_RE.search(text)):
            return (
                _process_png(steps, theme, spec.caption or "Process map"),
                "Process map",
                spec.caption or "How the stages connect",
            )
    aspect = 1.30 if layout != "summary" else 0.94
    graphic = _hero_graphic_png(theme, topic + ":" + spec.title, variant=index, aspect=aspect)
    caption = spec.caption or ("One page to remember" if layout == "summary" else "Concept frame for this idea")
    return graphic, "Closing frame" if layout == "summary" else "Concept frame", caption


# ---- Layout renderers --------------------------------------------------------


def _add_cover(prs: Presentation, deck: DeckSpec, topic: str, theme: dict[str, Any], total: int) -> Any:
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    _paint_background(slide, theme)
    key = theme["key"]
    bg = theme["background"]
    ink = theme["ink"]
    accent = theme["accent"]
    surface = theme["surface"]
    muted = theme["muted"]
    # Subtle frame + theme-specific geometric hero framing.
    _outline_shape(slide, MSO_SHAPE.RECTANGLE, 0.34, 0.34, SLIDE_W_IN - 0.68, SLIDE_H_IN - 0.68, _mix(bg, ink, 0.13), 0.85)
    if key == "editorial_light":
        _rect(slide, 0, 0, SLIDE_W_IN, 0.085, accent)
        _oval(slide, 9.62, 1.18, 3.05, 3.05, accent)
        _outline_shape(slide, MSO_SHAPE.OVAL, 9.24, 0.80, 3.82, 3.82, _mix(bg, ink, 0.35), 1.2)
        _outline_shape(slide, MSO_SHAPE.OVAL, 10.35, 4.25, 1.55, 1.55, _mix(bg, ink, 0.20), 1.0)
        _rect(slide, 12.72, 0.58, 0.022, 6.34, _mix(bg, ink, 0.20))
        _rect(slide, 9.75, 5.58, 2.80, 0.055, ink)
        _rect(slide, 9.75, 5.76, 1.55, 0.030, accent)
    elif key == "midnight_tech":
        _rect(slide, 0, 0, 0.085, SLIDE_H_IN, accent)
        for gx in (1.5, 3.0, 4.5, 8.8, 10.3, 11.8, 12.55):
            _rect(slide, gx, 0.34, 0.012, SLIDE_H_IN - 0.68, _mix(bg, accent, 0.11))
        for gy in (1.3, 3.75, 6.2):
            _rect(slide, 0.34, gy, SLIDE_W_IN - 0.68, 0.012, _mix(bg, accent, 0.08))
        _oval(slide, 9.78, 1.36, 2.66, 2.66, _mix(surface, bg, 0.08), line=_mix(bg, accent, 0.45), line_width=1.6)
        _outline_shape(slide, MSO_SHAPE.OVAL, 9.34, 0.92, 3.54, 3.54, _mix(bg, accent, 0.35), 1.2)
        _outline_shape(slide, MSO_SHAPE.OVAL, 8.42, 0.18, 4.42, 4.42, _mix(bg, accent, 0.18), 1.0)
        _oval(slide, 11.02, 2.42, 0.42, 0.42, accent)
        _oval(slide, 9.86, 3.62, 0.20, 0.20, "#7C6CFF")
        _oval(slide, 11.78, 1.28, 0.15, 0.15, "#FFB86B")
        _rect(slide, 10.0, 5.78, 2.55, 0.055, accent)
    elif key == "warm_academic":
        _outline_shape(slide, MSO_SHAPE.RECTANGLE, 0.58, 0.58, SLIDE_W_IN - 1.16, SLIDE_H_IN - 1.16, _mix(bg, accent, 0.38), 1.1)
        _rect(slide, 0.82, 0.82, SLIDE_W_IN - 1.64, 0.012, _mix(bg, ink, 0.22))
        _rect(slide, 0.82, 0.90, SLIDE_W_IN - 1.64, 0.012, _mix(bg, ink, 0.22))
        _oval(slide, 9.88, 1.42, 2.50, 2.50, accent)
        _outline_shape(slide, MSO_SHAPE.OVAL, 9.50, 1.04, 3.26, 3.26, _mix(bg, ink, 0.26), 1.2)
        _outline_shape(slide, MSO_SHAPE.OVAL, 10.26, 3.98, 1.78, 1.78, _mix(bg, accent, 0.35), 1.0)
        _outline_shape(slide, MSO_SHAPE.RECTANGLE, 9.38, 5.54, 3.48, 0.02, _mix(bg, ink, 0.22), 0.8)
        _oval(slide, 10.94, 5.49, 0.10, 0.10, accent)
    else:  # minimal_bold
        _rect(slide, 12.72, 0, 0.613, SLIDE_H_IN, accent)
        _rect(slide, 0, 0, 0.22, SLIDE_H_IN, ink)
        _oval(slide, 9.80, 1.08, 3.20, 3.20, accent)
        _oval(slide, 10.84, 2.12, 1.12, 1.12, bg)
        _rect(slide, 9.72, 5.54, 2.55, 0.075, ink)
        _rect(slide, 9.72, 5.78, 1.35, 0.038, accent)
        _outline_shape(slide, MSO_SHAPE.OVAL, 9.18, 4.68, 1.40, 1.40, _mix(bg, ink, 0.20), 1.4)

    _rect(slide, 0.86, 1.10, 0.82, 0.08, accent)
    _add_text(
        slide, 1.90, 0.98, 6.5, 0.28, "PROXIMA  /  PRESENTATION",
        theme=theme, size=10.5, color=accent, bold=True, font_kind="body", spacing=110,
    )
    title = deck.title or topic
    title_size = _fit_size(title, 8.55, 2.15, 58, 32, factor=0.51, line_spacing=0.98)
    _add_text(
        slide, 0.86, 1.68, 8.62, 2.28, title,
        theme=theme, size=title_size, color=ink, bold=True, font_kind="display", line_spacing=0.98,
    )
    _rect(slide, 0.86, 4.22, 1.18, 0.075, accent)
    subtitle = deck.subtitle or "A practical overview"
    subtitle_size = _fit_size(subtitle, 7.55, 1.05, 23, 16, factor=0.52, line_spacing=1.14)
    _add_text(
        slide, 0.86, 4.48, 7.70, 1.05, subtitle,
        theme=theme, size=subtitle_size, color=muted, font_kind="body", line_spacing=1.14,
    )
    short_topic = topic if len(topic) <= 58 else topic[:55].rstrip() + "..."
    _add_text(
        slide, 0.86, 6.38, 6.7, 0.28, short_topic,
        theme=theme, size=10, color=ink, font_kind="body",
    )
    _add_text(
        slide, 0.86, 6.73, 6.7, 0.24, f"{theme['name'].upper()}  /  16:9  /  {total:02d} SLIDES",
        theme=theme, size=8.5, color=muted, bold=True, font_kind="body", spacing=70,
    )
    _add_text(
        slide, 8.95, 6.73, 3.40, 0.24, "PROXIMA DESIGN SYSTEM",
        theme=theme, size=8.5, color=muted, bold=True, font_kind="body", align=PP_ALIGN.RIGHT, spacing=70,
    )
    return slide


def _add_split(slide: Any, spec: DeckSlide, theme: dict[str, Any], topic: str, page: int, total: int, index: int, cache: dict[str, bytes | None] | None = None) -> None:
    _paint_background(slide, theme)
    _add_decor(slide, theme)
    _add_header(slide, spec, theme, page)
    left_w = 6.02
    right_x = MARGIN + left_w + 0.42
    right_w = CONTENT_RIGHT - right_x
    bullets = spec.bullets[:4] or [spec.title]
    count = len(bullets)
    gap = 0.17
    top = 2.17
    available_h = 4.35
    row_h = min(1.05, (available_h - gap * (count - 1)) / max(1, count))
    for i, bullet in enumerate(bullets):
        y = top + i * (row_h + gap)
        _rounded_rect(
            slide, MARGIN, y, left_w, row_h, theme["surface"],
            line=_mix(theme["surface"], theme["ink"], 0.10), radius=0.075,
        )
        _rect(slide, MARGIN, y, 0.07, row_h, theme["accent"])
        _add_text(
            slide, MARGIN + 0.22, y + 0.17, 0.50, 0.25, f"{i + 1:02d}",
            theme=theme, size=10.5, color=theme["accent"], bold=True, font_kind="body", spacing=60,
        )
        text_w = left_w - 1.02
        text_h = row_h - 0.26
        size = _fit_size(bullet, text_w, text_h, 21, 13.5, factor=0.54, line_spacing=1.06)
        _add_text(
            slide, MARGIN + 0.76, y + 0.13, text_w, text_h, bullet,
            theme=theme, size=size, color=theme["ink"], font_kind="body",
            anchor=MSO_ANCHOR.MIDDLE, line_spacing=1.06,
        )
    image_bytes, tag, caption = _pick_visual(spec, topic, "split", theme, index, cache=cache)
    aspect = (right_w - 0.26) / max(0.6, 4.30 - 0.13 - 0.52)
    _add_image_frame(
        slide, image_bytes, right_x, top, right_w, 4.30, theme,
        tag=tag, caption=caption, aspect=aspect,
    )
    _add_footer(slide, theme, topic, page, total)


def _add_stat(slide: Any, spec: DeckSlide, theme: dict[str, Any], topic: str, page: int, total: int, index: int, cache: dict[str, bytes | None] | None = None) -> None:
    _paint_background(slide, theme)
    _add_decor(slide, theme)
    _add_header(slide, spec, theme, page, "Headline Number" if spec.stat else "Pull Quote")
    right_x = 8.20
    right_w = CONTENT_RIGHT - right_x
    top = 2.16
    if spec.stat:
        stat_size = _fit_size(spec.stat, 6.80, 1.65, 64, 48, factor=0.58, line_spacing=0.94)
        _add_text(
            slide, MARGIN, 2.12, 6.95, 1.70, spec.stat,
            theme=theme, size=stat_size, color=theme["accent"], bold=True,
            font_kind="display", line_spacing=0.94,
        )
        _rect(slide, MARGIN, 4.02, 0.86, 0.065, theme["accent"])
        label = spec.stat_label or spec.title
        label_size = _fit_size(label, 6.72, 0.95, 22, 16, factor=0.54, line_spacing=1.06)
        _add_text(
            slide, MARGIN, 4.23, 6.80, 0.95, label,
            theme=theme, size=label_size, color=theme["ink"], bold=True, font_kind="display",
            line_spacing=1.06,
        )
        supporting = spec.bullets[:3]
        if supporting:
            row_y = 5.42
            available = 0.95
            row_gap = 0.07
            row_h = min(0.33, (available - row_gap * (len(supporting) - 1)) / len(supporting))
            for i, item in enumerate(supporting):
                yy = row_y + i * (row_h + row_gap)
                _rect(slide, MARGIN, yy + row_h / 2 - 0.035, 0.10, 0.07, theme["accent"])
                size = _fit_size(item, 6.55, row_h, 14.5, 10.5, factor=0.54)
                _add_text(
                    slide, MARGIN + 0.24, yy, 6.48, row_h, item,
                    theme=theme, size=size, color=theme["muted"], font_kind="body",
                    anchor=MSO_ANCHOR.MIDDLE,
                )
        if spec.quote and spec.quote != label:
            _add_text(
                slide, MARGIN, 6.38, 6.80, 0.22, f"“{spec.quote[:96]}”",
                theme=theme, size=10.5, color=theme["muted"], italic=True, font_kind="body",
            )
    else:
        quote = spec.quote or (spec.bullets[0] if spec.bullets else spec.title)
        supporting = spec.bullets[1:3] if spec.bullets and spec.bullets[0] == quote else spec.bullets[:2]
        _add_text(
            slide, MARGIN - 0.04, 1.98, 0.90, 0.78, "“",
            theme=theme, size=72, color=theme["accent"], bold=True, font_kind="display",
        )
        quote_size = _fit_size(quote, 6.95, 2.30, 40, 24, factor=0.50, line_spacing=1.05)
        _add_text(
            slide, MARGIN, 2.86, 7.02, 2.34, quote,
            theme=theme, size=quote_size, color=theme["ink"], bold=True, font_kind="display",
            line_spacing=1.05,
        )
        attribution = spec.attribution or topic
        _rect(slide, MARGIN, 5.38, 0.55, 0.045, theme["accent"])
        _add_text(
            slide, MARGIN + 0.70, 5.28, 6.4, 0.26, f"— {attribution.upper()[:64]}",
            theme=theme, size=10, color=theme["accent"], bold=True, font_kind="body", spacing=70,
        )
        if supporting:
            note = "  ·  ".join(supporting[:2])
            size = _fit_size(note, 6.60, 0.72, 13.5, 10.5, factor=0.54)
            _add_text(
                slide, MARGIN, 5.76, 6.65, 0.78, note,
                theme=theme, size=size, color=theme["muted"], font_kind="body", line_spacing=1.08,
            )
    image_bytes, tag, caption = _pick_visual(spec, topic, "stat", theme, index, cache=cache)
    aspect = (right_w - 0.26) / max(0.6, 4.30 - 0.13 - 0.52)
    _add_image_frame(
        slide, image_bytes, right_x, top, right_w, 4.30, theme,
        tag=tag, caption=caption, aspect=aspect,
    )
    _add_footer(slide, theme, topic, page, total)


def _add_timeline(slide: Any, spec: DeckSlide, theme: dict[str, Any], topic: str, page: int, total: int, index: int, cache: dict[str, bytes | None] | None = None) -> None:
    _paint_background(slide, theme)
    _add_decor(slide, theme)
    _add_header(slide, spec, theme, page)
    steps = spec.steps[:5] or spec.bullets[:5] or [spec.title]
    extras = [item for item in spec.bullets if item not in steps][:2]
    count = len(steps)
    gap = 0.62 if count <= 3 else (0.42 if count == 4 else 0.30)
    card_w = (CONTENT_W - gap * (count - 1)) / count
    has_extras = bool(extras)
    card_h = 2.80 if has_extras else 3.00
    top = 2.30 if has_extras else 2.43
    connector_y = top + card_h * 0.47
    for i in range(count - 1):
        x1 = MARGIN + i * (card_w + gap) + card_w + 0.045
        x2 = MARGIN + (i + 1) * (card_w + gap) - 0.045
        _add_connector(slide, x1, connector_y, x2, connector_y, theme["accent"], 2.25)
    for i, step in enumerate(steps):
        x = MARGIN + i * (card_w + gap)
        _rounded_rect(
            slide, x, top, card_w, card_h, theme["surface"],
            line=_mix(theme["surface"], theme["ink"], 0.10), radius=0.085,
        )
        _rect(slide, x + 0.22, top, card_w - 0.44, 0.055, theme["accent"])
        circle_d = 0.62 if count <= 4 else 0.52
        _oval(slide, x + 0.22, top + 0.24, circle_d, circle_d, theme["accent"])
        _add_text(
            slide, x + 0.22, top + 0.24, circle_d, circle_d, f"{i + 1:02d}",
            theme=theme, size=12 if count <= 4 else 10, color=theme["on_accent"], bold=True,
            font_kind="body", align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE,
        )
        _add_text(
            slide, x + 0.22 + circle_d + 0.14, top + 0.36, max(0.6, card_w - circle_d - 0.62), 0.22,
            "STEP" if count <= 4 else f"{i + 1}",
            theme=theme, size=8.5, color=theme["muted"], bold=True, font_kind="body", spacing=80,
        )
        text_w = card_w - 0.44
        text_h = card_h - 1.30
        size = _fit_size(step, text_w, text_h, 18.5 if count <= 4 else 15.5, 11.5, factor=0.52, line_spacing=1.08)
        _add_text(
            slide, x + 0.22, top + 1.08, text_w, text_h, step,
            theme=theme, size=size, color=theme["ink"], bold=True, font_kind="body",
            line_spacing=1.08,
        )
        _rect(slide, x + 0.22, top + card_h - 0.32, min(0.62, card_w - 0.44), 0.04, _mix(theme["surface"], theme["accent"], 0.55))
    if has_extras:
        strip_y = 5.38
        _rounded_rect(
            slide, MARGIN, strip_y, CONTENT_W, 0.92, _mix(theme["surface"], theme["background"], 0.42),
            line=_mix(theme["surface"], theme["ink"], 0.10), radius=0.075,
        )
        _rect(slide, MARGIN, strip_y, 0.07, 0.92, theme["accent"])
        insight = "  ·  ".join(extras)
        size = _fit_size(insight, CONTENT_W - 0.65, 0.62, 15.5, 11, factor=0.53)
        _add_text(
            slide, MARGIN + 0.30, strip_y + 0.14, CONTENT_W - 0.62, 0.64, insight,
            theme=theme, size=size, color=theme["ink"], font_kind="body",
            anchor=MSO_ANCHOR.MIDDLE, line_spacing=1.06,
        )
    _add_footer(slide, theme, topic, page, total)


def _add_comparison(slide: Any, spec: DeckSlide, theme: dict[str, Any], topic: str, page: int, total: int, index: int, cache: dict[str, bytes | None] | None = None) -> None:
    _paint_background(slide, theme)
    _add_decor(slide, theme)
    _add_header(slide, spec, theme, page)
    headers = spec.headers[:4] or ["Factor", "Option A", "Option B"]
    cols = len(headers)
    rows: list[list[str]] = []
    for row in spec.rows[:6]:
        cells = list(row[:cols])
        cells.extend([""] * (cols - len(cells)))
        rows.append(cells)
    if not rows:
        rows = [["Key point", spec.title][:cols] + [""] * max(0, cols - 2)]
    total_rows = 1 + len(rows)
    table_top = 2.17
    table_h = min(4.12, max(1.35, 0.74 * total_rows))
    row_h = table_h / total_rows
    if cols == 2:
        weights = [0.33, 0.67]
    elif cols == 3:
        weights = [0.28, 0.36, 0.36]
    elif cols == 4:
        weights = [0.25, 0.25, 0.25, 0.25]
    else:
        weights = [1.0 / cols] * cols
    shape = slide.shapes.add_table(
        total_rows, cols, Inches(MARGIN), Inches(table_top), Inches(CONTENT_W), Inches(table_h)
    )
    table = shape.table
    try:
        table.first_row = True
        table.horz_banding = False
    except Exception:
        pass
    for c in range(cols):
        table.columns[c].width = Inches(CONTENT_W * weights[c])
    for r in range(total_rows):
        table.rows[r].height = Inches(row_h)
    for r in range(total_rows):
        for c in range(cols):
            cell = table.cell(r, c)
            cell.margin_left = Inches(0.16)
            cell.margin_right = Inches(0.16)
            cell.margin_top = Inches(0.07)
            cell.margin_bottom = Inches(0.07)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            if r == 0:
                fill = theme["accent"]
                color = theme["on_accent"]
                bold = True
                font_kind = "display"
                max_size = 17
                text = headers[c]
            else:
                fill = theme["surface"] if r % 2 == 1 else _mix(theme["surface"], theme["background"], 0.58)
                color = theme["ink"]
                bold = c == 0
                font_kind = "body"
                max_size = 16
                text = rows[r - 1][c]
            cell.fill.solid()
            cell.fill.fore_color.rgb = _rgb(fill)
            frame = cell.text_frame
            frame.word_wrap = True
            frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
            paragraph = frame.paragraphs[0]
            paragraph.alignment = PP_ALIGN.LEFT
            paragraph.space_before = Pt(0)
            paragraph.space_after = Pt(0)
            paragraph.line_spacing = 1.02
            run = paragraph.add_run()
            run.text = text
            cell_w = CONTENT_W * weights[c] - 0.32
            cell_h = row_h - 0.12
            size = _fit_size(text, cell_w, cell_h, max_size, 10.5, factor=0.53, line_spacing=1.02)
            _style_run(
                run, theme, size, color, bold=bold, font_kind=font_kind,
                spacing=30 if r == 0 else None,
            )
    if spec.caption:
        cap = spec.caption if len(spec.caption) <= 100 else spec.caption[:97].rstrip() + "..."
        _add_text(
            slide, MARGIN, min(6.43, table_top + table_h + 0.12), CONTENT_W, 0.27, cap,
            theme=theme, size=10, color=theme["muted"], italic=True, font_kind="body",
        )
    _add_footer(slide, theme, topic, page, total)


def _add_summary(slide: Any, spec: DeckSlide, theme: dict[str, Any], topic: str, page: int, total: int, index: int, cache: dict[str, bytes | None] | None = None) -> None:
    _paint_background(slide, theme)
    _add_decor(slide, theme)
    _add_header(slide, spec, theme, page)
    takeaways = spec.takeaways[:4] or spec.bullets[:4] or [spec.title]
    left_w = 7.62
    gap = 0.24
    top = 2.17
    area_h = 4.32
    count = len(takeaways)
    if count >= 3:
        cols = 2
        rows = math.ceil(count / 2)
        card_w = (left_w - gap) / 2
        card_h = (area_h - gap * (rows - 1)) / rows
        for i, text in enumerate(takeaways):
            col = i % 2
            row = i // 2
            wide = count == 3 and i == 2
            x = MARGIN
            y = top + row * (card_h + gap)
            current_w = left_w if wide else card_w
            if not wide:
                x = MARGIN + col * (card_w + gap)
            _summary_card(slide, x, y, current_w, card_h, f"{i + 1:02d}", text, theme)
    else:
        card_h = (area_h - gap * (count - 1)) / max(1, count)
        for i, text in enumerate(takeaways):
            y = top + i * (card_h + gap)
            _summary_card(slide, MARGIN, y, left_w, card_h, f"{i + 1:02d}", text, theme)
    right_x = MARGIN + left_w + 0.32
    right_w = CONTENT_RIGHT - right_x
    aspect = (right_w - 0.26) / max(0.6, 4.30 - 0.13 - 0.52)
    image_bytes, tag, caption = _pick_visual(spec, topic, "summary", theme, index, cache=cache)
    _add_image_frame(
        slide, image_bytes, right_x, top, right_w, 4.30, theme,
        tag="Closing frame", caption=spec.caption or caption, aspect=aspect,
    )
    _add_footer(slide, theme, topic, page, total)


def _summary_card(
    slide: Any, x: float, y: float, w: float, h: float, number: str, text: str, theme: dict[str, Any]
) -> None:
    _rounded_rect(
        slide, x, y, w, h, theme["surface"],
        line=_mix(theme["surface"], theme["ink"], 0.10), radius=0.08,
    )
    _rect(slide, x, y, 0.065, h, theme["accent"])
    _add_text(
        slide, x + 0.24, y + 0.20, 0.62, 0.25, number,
        theme=theme, size=10.5, color=theme["accent"], bold=True, font_kind="body", spacing=60,
    )
    text_x = x + 0.24
    text_y = y + 0.55
    text_w = w - 0.48
    text_h = h - 0.72
    size = _fit_size(text, text_w, text_h, 19.5, 13, factor=0.54, line_spacing=1.08)
    _add_text(
        slide, text_x, text_y, text_w, text_h, text,
        theme=theme, size=size, color=theme["ink"], font_kind="body",
        anchor=MSO_ANCHOR.MIDDLE if h < 1.4 else MSO_ANCHOR.TOP, line_spacing=1.08,
    )


# ---- Transitions, notes, validation ------------------------------------------


def _set_transition(slide: Any, effect: str = "fade") -> None:
    sld = slide.element
    for existing in sld.findall(qn("p:transition")):
        sld.remove(existing)
    transition = OxmlElement("p:transition")
    transition.set("spd", "med")
    transition.set("advClick", "1")
    child = OxmlElement("p:fade" if effect == "fade" else "p:push")
    if effect != "fade":
        child.set("dir", "l")
    transition.append(child)
    clr = sld.find(qn("p:clrMapOvr"))
    if clr is not None:
        clr.addnext(transition)
    else:
        csld = sld.find(qn("p:cSld"))
        if csld is not None:
            csld.addnext(transition)
        else:
            sld.append(transition)


def _set_notes(slide: Any, text: str) -> None:
    cleaned = " ".join(str(text or "").split())[:700]
    if not cleaned:
        cleaned = "Pause briefly, then guide the audience to the next slide."
    slide.notes_slide.notes_text_frame.text = cleaned


def _cover_notes(deck: DeckSpec, topic: str, total: int) -> str:
    if deck.notes:
        return deck.notes
    title = deck.title or topic
    return (
        f"Welcome the audience. Introduce {title} with this framing: {deck.subtitle}. "
        f"Tell listeners what question the {total}-slide deck answers and why it matters now."
    )


def _slide_notes(spec: DeckSlide, layout: str, topic: str) -> str:
    if spec.notes:
        return spec.notes
    title = spec.title or topic
    if layout == "stat":
        if spec.stat:
            label = spec.stat_label or title
            return (
                f"Pause on {spec.stat}: {label}. Explain what the figure measures and why it matters for {topic} "
                "before moving to the next slide."
            )
        return f"Read the quote aloud, then connect it back to {title} and {topic}. Ask the audience what stands out."
    if layout == "timeline":
        chain = " → ".join(spec.steps[:4])
        return f"Walk through the flow one step at a time: {chain}. Pause at each hand-off so the sequence stays clear."
    if layout == "comparison":
        headers = ", ".join(spec.headers[:4])
        return (
            f"Use this table to compare {headers} on the same criteria. Point out the strongest difference, "
            f"then say which choice best fits {title}."
        )
    if layout == "summary":
        recap = "; ".join(spec.takeaways[:3])
        return f"Close by restating the main takeaways for {topic}: {recap}. End with one clear next step or question."
    return (
        f"Frame {title} with the first point, then use the visual on the right to make the idea concrete. "
        f"Keep the focus on {topic} and pause before moving on."
    )


def _check_slide_bounds(prs: Presentation) -> None:
    slide_w = prs.slide_width
    slide_h = prs.slide_height
    for slide in prs.slides:
        for shape in slide.shapes:
            if shape.left is None or shape.top is None or shape.width is None or shape.height is None:
                continue
            if shape.width < 0 or shape.height < 0:
                raise RuntimeError("A slide shape has no size.")
            if shape.width == 0 and shape.height == 0:
                continue
            if (
                shape.left < -10
                or shape.top < -10
                or shape.left + shape.width > slide_w + 10
                or shape.top + shape.height > slide_h + 10
            ):
                raise RuntimeError("A slide shape sits outside the slide.")


def _validate_deck_package(raw: bytes, prs: Presentation, slide_count: int) -> None:
    if len(prs.slides) != slide_count:
        raise RuntimeError("Deck slide count check failed.")
    for index, slide in enumerate(prs.slides, start=1):
        transitions = slide.element.findall(qn("p:transition"))
        if len(transitions) != 1 or len(transitions[0]) < 1:
            raise RuntimeError(f"Slide {index} is missing its transition.")
        effect = etree.QName(transitions[0][0]).localname
        if effect not in ("fade", "push"):
            raise RuntimeError(f"Slide {index} has an unsupported transition.")
        notes = slide.notes_slide.notes_text_frame.text.strip()
        if not notes:
            raise RuntimeError(f"Slide {index} is missing speaker notes.")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        for name in archive.namelist():
            if name.endswith(".xml") or name.endswith(".rels"):
                try:
                    etree.fromstring(archive.read(name))
                except etree.XMLSyntaxError as exc:
                    raise RuntimeError(f"Invalid XML in {name}: {exc}") from exc


# ---- Main builder ------------------------------------------------------------


def _prepare_for_build(content: list[DeckSlide], topic: str) -> list[DeckSlide]:
    prepared: list[DeckSlide] = []
    prev = ""
    content_count = len(content)
    for index, slide in enumerate(content):
        spec = slide.model_copy(deep=True)
        is_last = index == content_count - 1
        if spec.layout not in SPECIAL_LAYOUTS:
            spec.layout = _auto_layout(spec, index, prev, is_last, content_count)
        if spec.layout == prev:
            spec.layout = _alternate_layout(spec, prev, is_last, index)
        if spec.layout == "comparison" and not _has_comparison_data(spec):
            spec.layout = _alternate_layout(spec, prev, is_last, index, exclude=("comparison",))
        if not spec.title:
            spec.title = topic
        _prepare_layout_fields(spec, spec.layout, topic)
        prepared.append(spec)
        prev = spec.layout
    return prepared


def build_deck(deck: DeckSpec, topic: str, slide_count: int, theme: str | None = None) -> bytes:
    """Build a styled 16:9 deck in memory and return validated PPTX bytes."""
    theme_key = select_theme(topic, theme or deck.theme or None)
    theme_data = THEMES[theme_key]
    prs = Presentation()
    prs.slide_width = SLIDE_W
    prs.slide_height = SLIDE_H
    prs.core_properties.title = deck.title or topic
    prs.core_properties.author = "Proxima"
    prs.core_properties.subject = f"A practical overview: {topic}"
    prs.core_properties.keywords = f"Proxima, {theme_key}, {theme_data['name']}"
    prs.core_properties.category = "Presentation"
    prs.core_properties.comments = "Generated in memory by Proxima. Nothing is stored on the server."
    content = _prepare_for_build(deck.slides[: max(0, slide_count - 1)], topic)
    total = 1 + len(content)
    cover = _add_cover(prs, deck, topic, theme_data, total)
    _set_transition(cover, LAYOUT_TRANSITIONS["hero_title"])
    _set_notes(cover, _cover_notes(deck, topic, total))
    renderers = {
        "split": _add_split,
        "stat": _add_stat,
        "timeline": _add_timeline,
        "comparison": _add_comparison,
        "summary": _add_summary,
    }
    remote_cache: dict[str, bytes | None] = {}
    for page, spec in enumerate(content, start=2):
        layout = spec.layout if spec.layout in renderers else "split"
        slide = prs.slides.add_slide(prs.slide_layouts[6])
        renderers[layout](slide, spec, theme_data, topic, page, total, page - 2, remote_cache)
        _set_transition(slide, LAYOUT_TRANSITIONS.get(layout, "fade"))
        _set_notes(slide, _slide_notes(spec, layout, topic))
    buffer = io.BytesIO()
    prs.save(buffer)
    raw = buffer.getvalue()
    check = Presentation(io.BytesIO(raw))
    _check_slide_bounds(check)
    _validate_deck_package(raw, check, slide_count)
    return raw
