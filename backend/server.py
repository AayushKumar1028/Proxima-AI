"""Proxima backend: web mode (Playwright worker pool + Ollama fallback) and desktop mode (multi-AI + Ollama QA)."""
from __future__ import annotations

import asyncio
import base64
import copy
import io
import logging
import math
import os
import re
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import time
import threading
import unicodedata
import uuid
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Any, Literal

from dotenv import load_dotenv
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.util import Inches, Pt
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, field_validator, model_validator
from starlette.background import BackgroundTask

import ai_context
import local_ai
import orchestrator
import playwright_pool
import providers
import setup_config
from local_ai import AIError, AIFormatError, AIResult, AIUnavailable, extract_json
from playwright_pool import ask_detailed

BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR.parent / "web"
MEMORY_FILE = BASE_DIR / "MEMORY.md"
load_dotenv(BASE_DIR / ".env", override=False)
LOG = logging.getLogger("proxima")

APP_VERSION = "1.1.0"
PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
STL_MIME = "model/stl"
CHUNK_SIZE = 64 * 1024
MEMORY_MAX_CHARS = 20000
MEMORY_PROMPT_LIMIT = 6000


def _read_memory() -> str:
    try:
        return MEMORY_FILE.read_text(encoding="utf-8")
    except OSError:
        return ""


def _memory_block() -> str:
    text = _read_memory().strip()
    if not text:
        return ""
    return (
        "\n\nUser memory and preferences (from backend/MEMORY.md). Follow them when they fit the request:\n"
        f"<memory>\n{text[:MEMORY_PROMPT_LIMIT]}\n</memory>"
    )


TopicText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
QueryText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=300)]
NotesText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=6000)]
PromptText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=500)]


def slugify(value: str, fallback: str) -> str:
    """Turn a title into a short ASCII filename stem."""
    ascii_text = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    stem = re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-")[:60].strip("-")
    return stem or fallback


def _clean_error(exc: Exception, limit: int = 450) -> str:
    message = " ".join(str(exc).split()) or exc.__class__.__name__
    return message if len(message) <= limit else message[: limit - 3].rstrip() + "..."


def _ai_http_error(exc: Exception) -> HTTPException:
    if isinstance(exc, ValidationError):
        return HTTPException(status_code=502, detail="The AI reply JSON did not match the expected shape. Try again.")
    if isinstance(exc, AIFormatError):
        return HTTPException(status_code=502, detail=_clean_error(exc))
    if isinstance(exc, AIUnavailable):
        return HTTPException(status_code=503, detail=_clean_error(exc))
    if isinstance(exc, orchestrator.RoutingConfigError):
        return HTTPException(status_code=exc.status_code, detail=_clean_error(exc))
    if isinstance(exc, AIError):
        return HTTPException(status_code=503, detail=_clean_error(exc))
    return HTTPException(status_code=500, detail="The AI request failed.")


# ---- Request models ---------------------------------------------------------


class PptxRequest(BaseModel):
    topic: TopicText
    slide_count: int = Field(default=6, ge=1, le=12)


class StudyRequest(BaseModel):
    topic: TopicText
    notes: NotesText = ""
    count: int = Field(default=5, ge=3, le=8)


class ModelRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    prompt: PromptText | None = None
    width: float = Field(default=100.0, ge=30, le=400)
    depth: float = Field(default=120.0, ge=50, le=400)
    height: float = Field(default=150.0, ge=30, le=400)
    thickness: float = Field(default=6.0, ge=2, le=30)
    lip_height: float = Field(default=18.0, ge=3, le=80)
    lean: float = Field(default=15.0, ge=0, le=45)


class ResearchRequest(BaseModel):
    query: QueryText


# ---- PowerPoint: AI JSON -> styled 16:9 deck in memory ----------------------

PAPER = RGBColor(0xF5, 0xF2, 0xEA)
INK = RGBColor(0x14, 0x14, 0x14)
ACCENT = RGBColor(0xE0, 0x44, 0x1B)
MUTED = RGBColor(0x6B, 0x67, 0x5E)
RULE = RGBColor(0xD4, 0xCD, 0xBF)
SLIDE_W = Inches(13.333)
SLIDE_H = Inches(7.5)

PP_SKILL = "powerpoint-designer"
STUDY_SKILL = "school-study-prep"
CAD_SKILL = "openscad-cad"
RESEARCH_SKILL = "research"


class DeckSlide(BaseModel):
    title: str
    bullets: list[str] = Field(default_factory=list)
    notes: str = ""


class DeckSpec(BaseModel):
    title: str
    subtitle: str = ""
    slides: list[DeckSlide] = Field(default_factory=list)


def _as_text(value: Any, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())[:limit]


def _pptx_prompt(topic: str, slide_count: int) -> str:
    content_count = max(0, slide_count - 1)
    return (
        f"Create a complete {slide_count}-slide presentation about: {topic}.\n"
        "Use the powerpoint-designer skill. Treat the topic as an outline request. "
        "Do not invent statistics, dates, quotes, or sources. Mark unknowns as [confirm].\n"
        f"The deck must have exactly {slide_count} slides in total: one cover slide plus {content_count} content slides.\n"
        "Return ONLY one valid JSON object with this exact shape (no markdown fences, no commentary):\n"
        '{"title": "Deck title", "subtitle": "Short subtitle", "slides": '
        '[{"title": "Slide headline", "bullets": ["Short bullet", "Short bullet"], "notes": "Optional speaker note"}]}\n'
        f"The slides array must hold exactly {content_count} content slides. "
        "Each content slide needs 2 to 5 short bullets, about 10 to 12 words each. "
        "Do not repeat the cover title as a content slide."
    )


def _normalize_deck(raw: dict[str, Any], topic: str, slide_count: int) -> DeckSpec:
    title = _as_text(raw.get("title"), 120) or topic
    subtitle = _as_text(raw.get("subtitle"), 160)
    if not subtitle:
        subtitle = "A practical overview"
    raw_slides = raw.get("slides")
    if not isinstance(raw_slides, list):
        raw_slides = []
    content_needed = max(0, slide_count - 1)
    cleaned: list[DeckSlide] = []
    for item in raw_slides:
        if not isinstance(item, dict):
            continue
        slide_title = _as_text(item.get("title"), 90)
        raw_bullets = item.get("bullets")
        if not slide_title or not isinstance(raw_bullets, list):
            continue
        bullets = [_as_text(bullet, 160) for bullet in raw_bullets]
        bullets = [bullet for bullet in bullets if bullet][:5]
        if not bullets:
            continue
        cleaned.append(DeckSlide(title=slide_title, bullets=bullets, notes=_as_text(item.get("notes"), 600)))
    if content_needed and not cleaned:
        raise AIFormatError("The AI did not return usable content slides. Try again.")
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
    return DeckSpec(title=title, subtitle=subtitle, slides=cleaned[:content_needed])


def _style_run(run: Any, size: int, color: RGBColor, *, bold: bool = False, font: str = "Arial") -> None:
    run.font.name = font
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = color


def _canvas_text(
    slide: Any,
    left: float,
    top: float,
    width: float,
    height: float,
    text: str,
    *,
    size: int,
    color: RGBColor,
    bold: bool = False,
    font: str = "Arial",
    align: Any = PP_ALIGN.LEFT,
    line_spacing: float = 1.1,
    anchor: Any = MSO_ANCHOR.TOP,
) -> Any:
    box = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
    frame = box.text_frame
    frame.word_wrap = True
    frame.auto_size = MSO_AUTO_SIZE.NONE
    frame.vertical_anchor = anchor
    frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
    paragraph = frame.paragraphs[0]
    paragraph.alignment = align
    paragraph.space_after = Pt(0)
    paragraph.line_spacing = line_spacing
    run = paragraph.add_run()
    run.text = text
    _style_run(run, size, color, bold=bold, font=font)
    return box


def _canvas_rect(slide: Any, left: float, top: float, width: float, height: float, color: RGBColor) -> Any:
    shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(left), Inches(top), Inches(width), Inches(height))
    shape.fill.solid()
    shape.fill.fore_color.rgb = color
    shape.line.fill.background()
    return shape


def _paint_background(slide: Any) -> None:
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = PAPER


def _add_cover(prs: Presentation, deck: DeckSpec, topic: str) -> None:
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    _paint_background(slide)
    _canvas_rect(slide, 0.78, 0.92, 0.48, 0.07, ACCENT)
    _canvas_text(slide, 0.78, 1.16, 10.5, 0.3, "PROXIMA / DECK", size=11, color=ACCENT, bold=True)
    title = deck.title or topic
    title_size = 54 if len(title) <= 48 else 44 if len(title) <= 80 else 36
    _canvas_text(
        slide, 0.78, 1.78, 11.75, 2.2, title,
        size=title_size, color=INK, bold=True, font="Georgia", line_spacing=0.98,
    )
    _canvas_rect(slide, 0.78, 4.38, 1.15, 0.07, ACCENT)
    _canvas_text(
        slide, 0.78, 4.72, 10.9, 0.85, deck.subtitle or "A practical overview",
        size=21, color=MUTED, line_spacing=1.15,
    )


def _add_content_slide(prs: Presentation, slide_spec: DeckSlide, topic: str, page: int, total: int) -> None:
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    _paint_background(slide)
    _canvas_rect(slide, 0.68, 0.62, 0.42, 0.06, ACCENT)
    _canvas_text(slide, 0.68, 0.82, 10.8, 0.28, "PROXIMA", size=11, color=ACCENT, bold=True)
    title = slide_spec.title
    title_size = 36 if len(title) <= 52 else 30
    _canvas_text(
        slide, 0.68, 1.16, 11.9, 1.0, title,
        size=title_size, color=INK, bold=True, font="Georgia", line_spacing=1.0,
    )
    _canvas_rect(slide, 0.68, 2.24, 1.05, 0.06, ACCENT)
    bullets = slide_spec.bullets[:5]
    longest = max((len(item) for item in bullets), default=0)
    body_size = 20 if longest <= 90 and len(bullets) <= 4 else 18
    box = slide.shapes.add_textbox(Inches(0.68), Inches(2.6), Inches(11.9), Inches(3.95))
    frame = box.text_frame
    frame.word_wrap = True
    frame.auto_size = MSO_AUTO_SIZE.NONE
    frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
    for index, bullet in enumerate(bullets):
        paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
        paragraph.alignment = PP_ALIGN.LEFT
        paragraph.space_after = Pt(12)
        paragraph.line_spacing = 1.12
        dot = paragraph.add_run()
        dot.text = "\u2022  "
        _style_run(dot, body_size, ACCENT, bold=True)
        text_run = paragraph.add_run()
        text_run.text = bullet
        _style_run(text_run, body_size, INK)
    short_title = topic if len(topic) <= 54 else topic[:51].rstrip() + "..."
    _canvas_text(slide, 0.68, 6.98, 9.0, 0.26, f"{short_title}  \u00b7  Proxima", size=10, color=MUTED)
    _canvas_text(
        slide, 10.9, 6.98, 1.68, 0.26, f"{page} / {total}",
        size=10, color=MUTED, align=PP_ALIGN.RIGHT,
    )
    if slide_spec.notes:
        slide.notes_slide.notes_text_frame.text = slide_spec.notes


def _check_slide_bounds(prs: Presentation) -> None:
    slide_w = prs.slide_width
    slide_h = prs.slide_height
    for slide in prs.slides:
        for shape in slide.shapes:
            if shape.left is None or shape.top is None or shape.width is None or shape.height is None:
                continue
            if shape.width <= 0 or shape.height <= 0:
                raise RuntimeError("A slide shape has no size.")
            if shape.left < 0 or shape.top < 0 or shape.left + shape.width > slide_w + 10 or shape.top + shape.height > slide_h + 10:
                raise RuntimeError("A slide shape sits outside the slide.")


def build_deck(deck: DeckSpec, topic: str, slide_count: int) -> bytes:
    """Build the deck in a BytesIO buffer. Nothing is written to disk."""
    prs = Presentation()
    prs.slide_width = SLIDE_W
    prs.slide_height = SLIDE_H
    prs.core_properties.title = deck.title or topic
    prs.core_properties.author = "Proxima"
    prs.core_properties.subject = f"A practical overview: {topic}"
    prs.core_properties.comments = "Generated in memory by Proxima. Nothing is stored on the server."
    total = 1 + len(deck.slides[: max(0, slide_count - 1)])
    _add_cover(prs, deck, topic)
    for page, slide_spec in enumerate(deck.slides[: max(0, slide_count - 1)], start=2):
        _add_content_slide(prs, slide_spec, topic, page, total)
    buffer = io.BytesIO()
    prs.save(buffer)
    raw = buffer.getvalue()
    check = Presentation(io.BytesIO(raw))
    if len(check.slides) != slide_count:
        raise RuntimeError("Deck slide count check failed.")
    _check_slide_bounds(check)
    return raw


# ---- Study kit --------------------------------------------------------------


class Flashcard(BaseModel):
    front: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    back: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=900)]


class QuizItem(BaseModel):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]
    choices: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=180)]] = Field(
        min_length=2, max_length=4
    )
    answer_index: int = Field(ge=0, le=3)
    explanation: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=800)]

    @field_validator("choices")
    @classmethod
    def _unique_choices(cls, choices: list[str]) -> list[str]:
        lowered = [choice.lower() for choice in choices]
        if len(set(lowered)) != len(lowered):
            raise ValueError("quiz choices must be unique")
        return choices

    @model_validator(mode="after")
    def _answer_in_range(self) -> "QuizItem":
        if self.answer_index >= len(self.choices):
            raise ValueError("answer_index is outside the choices list")
        return self


class StudySpec(BaseModel):
    topic: str = ""
    mode: str = ""
    summary: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=700)]
    key_points: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]] = Field(
        min_length=1, max_length=8
    )
    flashcards: list[Flashcard] = Field(min_length=1, max_length=12)
    quiz: list[QuizItem] = Field(min_length=1, max_length=12)


def _study_prompt(topic: str, notes: str, count: int) -> str:
    if notes.strip():
        source_block = (
            "Student notes (the source of truth):\n"
            f"<notes>\n{notes.strip()}\n</notes>\n"
            "Ground every fact in these notes. Do not invent facts, dates, formulas, quotes, or citations. "
            "Keep the notes summary short. If the notes are too thin for the requested count, return only supported items. "
            'Use mode "notes".'
        )
    else:
        source_block = (
            "No student notes were supplied. Use framework mode (set mode to \"framework\"): build a clear revision "
            "framework for the topic. Do not present guesses as researched facts or invent citations."
        )
    return (
        f"Create a study kit about: {topic}.\n"
        "Use the school-study-prep skill.\n"
        f"{source_block}\n"
        f"Return ONLY one valid JSON object with this exact shape (no markdown fences, no commentary):\n"
        '{"topic": "Topic", "mode": "notes", "summary": "1-2 plain sentences", '
        '"key_points": ["3-6 short bullets"], "flashcards": [{"front": "Question", "back": "Answer"}], '
        '"quiz": [{"question": "Question", "choices": ["A", "B", "C", "D"], "answer_index": 0, "explanation": "Why"}]}\n'
        f"Give exactly {count} flashcards and exactly {count} multiple-choice quiz questions. "
        "Each quiz item must have 3 or 4 unique choices, one valid zero-based answer_index, and a short explanation. "
        "Spread correct answers across different positions. Make every card and question self-contained."
    )


def _study_markdown(kit: dict[str, Any]) -> str:
    mode_label = "Built from your notes" if kit["mode"] == "notes" else "Study framework"
    lines: list[str] = [
        f"# {kit['topic']} - Study Guide",
        "",
        f"_Proxima | {mode_label}_",
        "",
        "## Summary",
        "",
        kit["summary"],
        "",
        "## Key Points",
        "",
    ]
    lines.extend(f"- {point}" for point in kit["key_points"])
    lines.extend(["", "## Flashcards", ""])
    for index, card in enumerate(kit["flashcards"], start=1):
        lines.extend([f"**Q{index}:** {card['front']}", "", f"**A{index}:** {card['back']}", ""])
    lines.extend(["## Practice Quiz", ""])
    for index, item in enumerate(kit["quiz"], start=1):
        lines.extend([f"**{index}. {item['question']}**", ""])
        for choice_index, choice in enumerate(item["choices"]):
            lines.append(f"- {chr(65 + choice_index)}. {choice}")
        lines.append("")
    lines.extend(["## Answer Key", ""])
    for index, item in enumerate(kit["quiz"], start=1):
        answer = chr(65 + item["answer_index"])
        lines.append(f"{index}. {answer} - {item['explanation']}")
    return "\n".join(lines).rstrip() + "\n"


def _normalize_study(raw: dict[str, Any], topic: str, notes: str, count: int) -> StudySpec:
    try:
        spec = StudySpec.model_validate(raw)
    except ValidationError as exc:
        LOG.warning("Study JSON validation failed: %s", exc)
        raise AIFormatError("The AI study JSON did not match the expected shape. Try again.") from exc
    spec.topic = spec.topic.strip() or topic
    if spec.mode.lower() not in {"notes", "framework"}:
        spec.mode = "notes" if notes.strip() else "framework"
    else:
        spec.mode = spec.mode.lower()
    spec.flashcards = spec.flashcards[:count]
    spec.quiz = spec.quiz[:count]
    return spec


# ---- 3D model: OpenSCAD source -> compiled STL ------------------------------

MODEL_LIMITS = {
    "width": (30.0, 400.0),
    "depth": (50.0, 400.0),
    "height": (30.0, 400.0),
    "thickness": (2.0, 30.0),
    "lip_height": (3.0, 80.0),
    "lean": (0.0, 45.0),
}
MIN_SEAT_CLEARANCE = 12.0
FORBIDDEN_SCAD = re.compile(r"\b(include|use|import|surface)\b", re.IGNORECASE)


class ModelError(Exception):
    status_code = 400


class ModelToolMissing(ModelError):
    status_code = 503


class ModelTimeout(ModelError):
    status_code = 504


class ModelBuildError(ModelError):
    status_code = 422


class ScadSpec(BaseModel):
    scad: Annotated[str, StringConstraints(min_length=20, max_length=16000)]


def _check_number(name: str, value: float) -> float:
    low, high = MODEL_LIMITS[name]
    if not math.isfinite(value) or not low <= value <= high:
        raise ModelBuildError(f"{name.replace('_', ' ')} must be between {low:g} and {high:g}.")
    return float(value)


def generate_stand_scad(req: ModelRequest) -> str:
    """Return a complete OpenSCAD script for the parametric phone stand."""
    width = _check_number("width", req.width)
    depth = _check_number("depth", req.depth)
    height = _check_number("height", req.height)
    thickness = _check_number("thickness", req.thickness)
    lip_height = _check_number("lip_height", req.lip_height)
    lean = _check_number("lean", req.lean)
    angle = math.radians(lean)
    hinge_y = depth - thickness * math.cos(angle) - height * math.sin(angle)
    if hinge_y - thickness < MIN_SEAT_CLEARANCE:
        raise ModelBuildError(
            "These dimensions leave too little room for a device. Increase depth, or reduce height or lean."
        )
    return f"""// Proxima - parametric phone stand
// Units: mm and degrees. Base sits on z = 0.
// Print settings: base flat on the bed, 0.2 mm layers, 3 walls, 20% infill.
// Supports are normally not needed.

$fn = 64;

width = {width:.3f};        // overall width, mm
depth = {depth:.3f};        // base depth, mm
height = {height:.3f};       // back rest length, mm
thickness = {thickness:.3f};     // base, lip, and back wall thickness, mm
lip_height = {lip_height:.3f};    // front lip height above the base, mm
lean = {lean:.3f};         // back rest tilt from vertical, deg
hinge_y = {hinge_y:.3f};       // calculated hinge position, mm

assert(width >= 30 && width <= 400, "width must be 30 to 400 mm");
assert(depth >= 50 && depth <= 400, "depth must be 50 to 400 mm");
assert(height >= 30 && height <= 400, "height must be 30 to 400 mm");
assert(thickness >= 2 && thickness <= 30, "thickness must be 2 to 30 mm");
assert(lip_height >= 3 && lip_height <= 80, "lip height must be 3 to 80 mm");
assert(lean >= 0 && lean <= 45, "lean must be 0 to 45 degrees");
assert(hinge_y >= thickness + {MIN_SEAT_CLEARANCE:.1f}, "dimensions leave too little seat clearance");

module stand() {{
    union() {{
        // Base plate
        cube([width, depth, thickness]);
        // Front lip that keeps the device in place
        translate([0, 0, thickness])
            cube([width, thickness, lip_height]);
        // Angled back rest
        translate([0, hinge_y, thickness])
            rotate([-lean, 0, 0])
                cube([width, thickness, height]);
    }}
}}

stand();
"""


def _strip_scad_noise(source: str) -> str:
    """Remove comments and strings before checking blocked keywords."""
    text = re.sub(r"/\*.*?\*/", " ", source, flags=re.DOTALL)
    text = re.sub(r"//[^\n]*", " ", text)
    return re.sub(r'"(?:\\.|[^"\\])*"', '""', text)


def validate_scad_source(source: str) -> str:
    text = (source or "").strip()
    if not text:
        raise ModelBuildError("The AI did not return an OpenSCAD script.")
    if len(text) > 16000:
        raise ModelBuildError("The generated OpenSCAD script is too long. Keep it under 16,000 characters.")
    clean = _strip_scad_noise(text)
    match = FORBIDDEN_SCAD.search(clean)
    if match:
        raise ModelBuildError(
            f"The generated script used a blocked OpenSCAD feature ({match.group(1)}). Ask for a self-contained part."
        )
    return text + ("\n" if not text.endswith("\n") else "")


def _model_prompt(prompt: str) -> str:
    return (
        "Design a 3D-printable part for this request.\n"
        f"Request: {prompt}\n\n"
        "Use the openscad-cad skill. Return ONLY one valid JSON object with this exact shape "
        '(no markdown fences, no commentary): {"scad": "<complete OpenSCAD source code>"}\n'
        "The script must be complete and self-contained: use built-in OpenSCAD primitives and modules only. "
        "Never use include, use, import, or surface. Put named parameters with units at the top. "
        "Use assert() for impossible sizes, walls under 2 mm, and missing fit gaps. "
        "Keep overhangs at or below 45 degrees or add relief. Put the base on z = 0. "
        "Use $fn = 64 or less. Add a short comment with print settings. End with one top-level call."
    )


def _openscad_binary() -> str | None:
    configured = (os.getenv("PROXIMA_OPENSCAD_BIN") or os.getenv("OPENSCAD_BIN") or "openscad").strip()
    expanded = os.path.expanduser(configured)
    if os.path.sep in expanded:
        path = Path(expanded)
        return str(path) if path.is_file() and os.access(path, os.X_OK) else None
    return shutil.which(expanded)


def _inspect_stl(path: Path) -> tuple[int, tuple[float, float, float]]:
    size = path.stat().st_size
    if size < 84:
        raise ModelBuildError("OpenSCAD did not write a valid STL file.")
    if size > 80 * 1024 * 1024:
        raise ModelBuildError("The model is too large to stream. Use fewer details or smaller values.")
    data = path.read_bytes()
    triangles = struct.unpack_from("<I", data, 80)[0]
    if triangles == 0 or triangles > 1_000_000:
        raise ModelBuildError("OpenSCAD wrote an STL with an invalid triangle count.")
    if len(data) != 84 + 50 * triangles:
        raise ModelBuildError("OpenSCAD wrote an incomplete STL file.")
    mins = [math.inf, math.inf, math.inf]
    maxs = [-math.inf, -math.inf, -math.inf]
    for index in range(triangles):
        values = struct.unpack_from("<12f", data, 84 + 50 * index)
        for vertex_index in (3, 4, 5, 6, 7, 8, 9, 10, 11):
            value = values[vertex_index]
            if not math.isfinite(value):
                raise ModelBuildError("The STL contains a non-finite vertex.")
            axis = vertex_index % 3
            if value < mins[axis]:
                mins[axis] = value
            if value > maxs[axis]:
                maxs[axis] = value
    extents = tuple(maxs[axis] - mins[axis] for axis in range(3))
    if any(extent <= 0 for extent in extents):
        raise ModelBuildError("The model is flat in one direction. Ask for a solid, printable part.")
    if max(extents) < 1.0 or max(extents) > 1000.0:
        raise ModelBuildError("The model size is outside the safe range of 1 to 1000 mm.")
    return triangles, (float(extents[0]), float(extents[1]), float(extents[2]))


def _compile_scad(scad_path: Path, stl_path: Path, expected_width: float | None) -> tuple[int, tuple[float, float, float], int]:
    binary = _openscad_binary()
    if binary is None:
        raise ModelToolMissing(
            "OpenSCAD is not installed or not on PATH. Set PROXIMA_OPENSCAD_BIN in .env or install OpenSCAD."
        )
    timeout_raw = os.getenv("PROXIMA_OPENSCAD_TIMEOUT", "30").strip()
    try:
        timeout = max(5, min(180, int(timeout_raw)))
    except ValueError:
        timeout = 30
    try:
        proc = subprocess.run(
            [binary, "--export-format", "binstl", "-o", str(stl_path), str(scad_path)],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise ModelTimeout("OpenSCAD took too long to build this model. Try smaller values.") from exc
    except OSError as exc:
        raise ModelToolMissing("OpenSCAD could not be started. Check PROXIMA_OPENSCAD_BIN.") from exc

    stderr = proc.stderr or ""
    lower = stderr.lower()
    non_manifold = "not a valid 2-manifold" in lower or "cgal error" in lower
    if proc.returncode != 0 or not stl_path.is_file() or stl_path.stat().st_size == 0 or non_manifold:
        LOG.warning("OpenSCAD failed for %s (exit %s): %s", scad_path.name, proc.returncode, stderr.strip()[-800:])
        if non_manifold:
            raise ModelBuildError("The model is not watertight. Change the part or dimensions and try again.")
        raise ModelBuildError("OpenSCAD could not build this model. Check the dimensions and try again.")
    triangles, extents = _inspect_stl(stl_path)
    if expected_width is not None and abs(extents[0] - expected_width) > 0.75:
        raise ModelBuildError("The compiled model did not match the requested width. Try again.")
    return triangles, extents, stl_path.stat().st_size


# ---- Research jobs (in memory; background runner uses local_ai/orchestrator) --

MAX_JOBS = 50
_JOBS: "OrderedDict[str, dict[str, Any]]" = OrderedDict()
_JOBS_LOCK = threading.Lock()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _create_job(query: str, mode: str = "web") -> dict[str, Any]:
    job_id = uuid.uuid4().hex[:12]
    now = _now()
    job = {
        "id": job_id,
        "query": query,
        "status": "queued",
        "provider": None,
        "badge": None,
        "mode": mode,
        "result": None,
        "error": None,
        "created_at": now,
        "updated_at": now,
    }
    with _JOBS_LOCK:
        _JOBS[job_id] = job
        while len(_JOBS) > MAX_JOBS:
            _JOBS.popitem(last=False)
        return copy.deepcopy(job)


def _update_job(job_id: str, **fields: Any) -> None:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if job is None:
            return
        job.update(fields)
        job["updated_at"] = _now()


def _get_job(job_id: str) -> dict[str, Any] | None:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        return copy.deepcopy(job) if job is not None else None


def _research_prompt(query: str) -> str:
    return (
        "You are the research runner inside Proxima. Answer this query with a short, practical brief. "
        "Use plain language and clear paragraphs or short headings. State uncertainty plainly. "
        "Do not invent sources, links, prices, quotes, or statistics. If you cannot verify a fact, say so. "
        "Do not use markdown tables.\n\n"
        f"Query:\n{query}"
    )


async def _run_research_job(job_id: str, query: str, mode: str = "web") -> None:
    _update_job(job_id, status="running")
    try:
        outcome = await _execute_research_brief(query, mode)
    except AIError as exc:
        LOG.warning("Research job %s failed: %s", job_id, exc)
        _update_job(job_id, status="error", error=_clean_error(exc, 400))
    except Exception:  # noqa: BLE001
        LOG.exception("Research job %s crashed", job_id)
        _update_job(job_id, status="error", error="Research job failed on the server. Check the server log.")
    else:
        _update_job(
            job_id,
            status="done",
            result=outcome.result["markdown"],
            provider=outcome.provider,
            badge=outcome.badge,
        )


# ---- FastAPI app ------------------------------------------------------------

app = FastAPI(
    title="Proxima",
    description="Zero-API-key AI studio: one chat with slides, study kits, 3D parts, research, and Python.",
    version=APP_VERSION,
)

# Same-origin PWA requests need no CORS. Allow only local dev hosts, LAN
# addresses (RFC1918 + mDNS .local), and the optional Tailscale CGNAT range so
# a random public website cannot drive /api/run-python.
ALLOWED_ORIGIN_REGEX = (
    r"^https?://(localhost|127\.0\.0\.1|\[::1\]|([A-Za-z0-9-]+\.)*local)(:\d+)?$"
    r"|^https?://10\.\d{1,3}\.\d{1,3}\.\d{1,3}(:\d+)?$"
    r"|^https?://192\.168\.\d{1,3}\.\d{1,3}(:\d+)?$"
    r"|^https?://172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}(:\d+)?$"
    r"|^https?://169\.254\.\d{1,3}\.\d{1,3}(:\d+)?$"
    r"|^https?://100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}(:\d+)?$"
)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=ALLOWED_ORIGIN_REGEX,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def api_health(request: Request) -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "proxima",
        "version": APP_VERSION,
        "mode": _resolve_mode(request),
        "python": sys.version.split()[0],
        "memory": MEMORY_FILE.is_file(),
        "workers": [target.id for target in playwright_pool.TARGETS],
    }


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(
        WEB_DIR / "index.html",
        media_type="text/html; charset=utf-8",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/manifest.json", include_in_schema=False)
def manifest() -> FileResponse:
    return FileResponse(
        WEB_DIR / "manifest.json",
        media_type="application/manifest+json",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/sw.js", include_in_schema=False)
def service_worker() -> FileResponse:
    return FileResponse(
        WEB_DIR / "sw.js",
        media_type="application/javascript",
        headers={"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"},
    )


@app.get("/icon-192.png", include_in_schema=False)
def icon_192() -> FileResponse:
    return FileResponse(WEB_DIR / "icon-192.png", media_type="image/png")


@app.get("/icon-512.png", include_in_schema=False)
def icon_512() -> FileResponse:
    return FileResponse(WEB_DIR / "icon-512.png", media_type="image/png")


@app.get("/vendor/three.module.min.js", include_in_schema=False)
def vendor_three() -> FileResponse:
    return FileResponse(
        WEB_DIR / "vendor" / "three.module.min.js",
        media_type="application/javascript",
        headers={"Cache-Control": "public, max-age=604800"},
    )


ALLOWED_PROVIDER_HEADERS = {
    "gemini",
    "openai",
    "claude",
    "perplexity",
    "grok",
    "copilot",
    "chatgpt",
    "ms_copilot",
    "github_copilot",
    "ollama",
    "open",
    "study",
    "pptx",
    "template",
    "sandbox",
}


def _attachment_headers(
    filename: str,
    provider: str,
    extra: dict[str, str] | None = None,
    badge: str | None = None,
) -> dict[str, str]:
    headers = {
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Proxima-Provider": provider if provider in ALLOWED_PROVIDER_HEADERS else "template",
    }
    if badge:
        ascii_badge = str(badge).replace("·", "-")
        safe_badge = re.sub(r"[^A-Za-z0-9 +_.\-]", "", ascii_badge)[:80].strip()
        if safe_badge:
            headers["X-Proxima-Badge"] = safe_badge
    if extra:
        headers.update(extra)
    return headers


@app.post("/api/pptx")
async def api_pptx(req: PptxRequest, request: Request) -> StreamingResponse:
    mode = _resolve_mode(request)
    try:
        outcome = await _execute_pptx(req.topic, req.slide_count, mode)
    except (AIError, ValidationError) as exc:
        raise _ai_http_error(exc) from exc
    filename = outcome.result["filename"]
    pptx_bytes = outcome.artifacts[0][2]
    headers = _attachment_headers(
        filename,
        outcome.provider,
        {
            "Content-Length": str(len(pptx_bytes)),
            "X-Proxima-Slides": str(req.slide_count),
        },
        outcome.badge,
    )
    return StreamingResponse(iter([pptx_bytes]), media_type=PPTX_MIME, headers=headers)


@app.post("/api/study")
async def api_study(req: StudyRequest, request: Request) -> dict[str, Any]:
    mode = _resolve_mode(request)
    try:
        outcome = await _execute_study(req.topic, req.notes, req.count, mode)
    except (AIError, ValidationError) as exc:
        raise _ai_http_error(exc) from exc
    return outcome.result


@app.post("/api/model")
async def api_model(req: ModelRequest, request: Request) -> StreamingResponse:
    mode = _resolve_mode(request)
    prompt_provider = "template"
    prompt_badge: str | None = "TEMPLATE"
    expected_width: float | None = req.width
    if req.prompt:
        try:
            outcome = await _execute_model(req.prompt, mode)
        except ModelError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
        except (AIError, ValidationError) as exc:
            raise _ai_http_error(exc) from exc
        prompt_provider = outcome.provider
        prompt_badge = outcome.badge
        scad_source = outcome.result["scad"]
        expected_width = None
        filename = outcome.result["filename"]
    else:
        try:
            scad_source = generate_stand_scad(req)
        except ModelError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
        filename = f"proxima-stand-{req.width:g}x{req.depth:g}x{req.height:g}.stl"

    tmpdir = Path(tempfile.mkdtemp(prefix="proxima-model-"))
    scad_path = tmpdir / "part.scad"
    stl_path = tmpdir / "part.stl"
    response: StreamingResponse | None = None
    try:
        scad_path.write_text(scad_source, encoding="utf-8")
        triangles, _extents, size = await asyncio.to_thread(_compile_scad, scad_path, stl_path, expected_width)

        def stream_stl():
            try:
                with stl_path.open("rb") as handle:
                    while True:
                        chunk = handle.read(CHUNK_SIZE)
                        if not chunk:
                            break
                        yield chunk
            finally:
                shutil.rmtree(tmpdir, ignore_errors=True)

        headers = _attachment_headers(
            filename,
            prompt_provider,
            {
                "Content-Length": str(size),
                "X-Proxima-Triangles": str(triangles),
            },
            prompt_badge,
        )
        response = StreamingResponse(
            stream_stl(),
            media_type=STL_MIME,
            headers=headers,
            background=BackgroundTask(shutil.rmtree, tmpdir, ignore_errors=True),
        )
        return response
    except ModelError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        LOG.exception("Unexpected model build error")
        raise HTTPException(status_code=500, detail="The model build failed on the server.") from exc
    finally:
        if response is None:
            shutil.rmtree(tmpdir, ignore_errors=True)


@app.post("/api/research", status_code=202)
async def api_research(req: ResearchRequest, background_tasks: BackgroundTasks, request: Request) -> dict[str, Any]:
    mode = _resolve_mode(request)
    job = _create_job(req.query, mode)
    background_tasks.add_task(_run_research_job, job["id"], req.query, mode)
    return job


@app.get("/api/research/{job_id}")
async def api_research_status(job_id: str) -> dict[str, Any]:
    job = _get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Research job not found.")
    return job


# ---- Mode, local Ollama settings, providers, orchestrator -------------------

MODE_HEADER = "X-Proxima-Mode"
MODES = ("web", "desktop")


def _resolve_mode(request: Request | None = None, explicit: str | None = None) -> str:
    raw = explicit
    if raw is None and request is not None:
        raw = request.headers.get(MODE_HEADER)
    mode = (raw or local_ai.default_mode()).strip().lower()
    if mode not in MODES:
        raise HTTPException(status_code=400, detail="Mode must be 'web' or 'desktop'.")
    return mode


def _require_desktop(request: Request, explicit: str | None = None) -> str:
    mode = _resolve_mode(request, explicit)
    if mode != "desktop":
        raise HTTPException(
            status_code=403,
            detail="Provider setup is available in desktop mode only. Send the X-Proxima-Mode: desktop header.",
        )
    return mode


def _require_desktop_dependency(request: Request) -> str:
    """Dependency form of _require_desktop so 403 runs before body validation."""
    return _require_desktop(request)


class OllamaModelRequest(BaseModel):
    model: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class RoutingUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    primary: str | None = Field(default=None, max_length=32)
    fallbacks: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)]] | None = Field(
        default=None, max_length=8
    )
    reset: bool = False


class RoutingBulkUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    routing: dict[str, RoutingUpdate] | None = None
    reset: bool = False


class OrchestrateRequest(BaseModel):
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20100)]
    route: Literal["auto", "chat", "pptx", "study", "model", "research", "python"] | None = None
    category: CategoryLiteral | None = None
    task_type: Literal["auto", "research", "code", "general"] | None = None
    skill: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)] | None = None
    mode: Literal["web", "desktop"] | None = None


@app.get("/api/mode")
async def api_mode(request: Request) -> dict[str, Any]:
    return {
        "mode": _resolve_mode(request),
        "default_mode": local_ai.default_mode(),
        "modes": list(MODES),
        "header": MODE_HEADER,
        "version": APP_VERSION,
        "web": {
            "ai": "playwright worker pool + ollama fallback",
            "external_calls": True,
            "workers": [target.id for target in playwright_pool.TARGETS],
            "fallback": "ollama",
        },
        "desktop": {"ai": "multi-provider + ollama qa", "providers": list(providers.PROVIDER_IDS)},
    }


@app.get("/api/ollama")
async def api_ollama_get() -> dict[str, Any]:
    return await local_ai.ollama_status()


@app.put("/api/ollama")
async def api_ollama_put(req: OllamaModelRequest) -> dict[str, Any]:
    try:
        local_ai.save_ollama_model(req.model)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except OSError as exc:
        LOG.warning("Could not save Ollama settings: %s", exc)
        raise HTTPException(status_code=500, detail="Could not save the Ollama model. Check folder permissions.") from exc
    return await local_ai.ollama_status()


@app.get("/api/providers")
async def api_providers_get(request: Request) -> dict[str, Any]:
    _require_desktop(request)
    return providers.public_config()


@app.put("/api/providers/{provider_id}")
async def api_providers_put(provider_id: str, req: providers.ProviderUpdate, request: Request) -> dict[str, Any]:
    _require_desktop(request)
    try:
        entry = providers.update_provider(provider_id, req.model_dump(exclude_unset=True))
    except providers.UnknownProvider as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except providers.ProviderConfigError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except OSError as exc:
        LOG.warning("Could not save provider settings: %s", exc)
        raise HTTPException(status_code=500, detail="Could not save provider settings. Check folder permissions.") from exc
    return {"provider": entry, "config": providers.public_config()}


@app.post("/api/providers/{provider_id}/test")
async def api_providers_test(provider_id: str, request: Request) -> dict[str, Any]:
    _require_desktop(request)
    try:
        result = await providers.test_connection(provider_id)
    except providers.UnknownProvider as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except OSError as exc:
        LOG.warning("Could not save provider test result: %s", exc)
        raise HTTPException(status_code=500, detail="Could not save provider settings. Check folder permissions.") from exc
    result["config"] = providers.public_config()
    return result


@app.get("/api/routing")
async def api_routing_get(_: str = Depends(_require_desktop_dependency)) -> dict[str, Any]:
    """Return the desktop strict category routing table and available targets."""
    return orchestrator.public_routing()


@app.put("/api/routing/{category}")
async def api_routing_put(
    category: str, req: RoutingUpdate, _: str = Depends(_require_desktop_dependency)
) -> dict[str, Any]:
    """Swap the provider or fallback chain for one category."""
    try:
        return orchestrator.set_route(
            category,
            primary=req.primary,
            fallbacks=req.fallbacks,
            reset=req.reset,
        )
    except orchestrator.RoutingConfigError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except OSError as exc:
        LOG.warning("Could not save routing settings: %s", exc)
        raise HTTPException(status_code=500, detail="Could not save the routing table. Check folder permissions.") from exc


@app.put("/api/routing")
async def api_routing_bulk_put(
    req: RoutingBulkUpdate, _: str = Depends(_require_desktop_dependency)
) -> dict[str, Any]:
    """Bulk update or reset the desktop routing table."""
    try:
        if req.reset and not req.routing:
            return orchestrator.reset_routing()
        updates = {
            category: entry.model_dump(exclude_unset=True)
            for category, entry in (req.routing or {}).items()
        }
        return orchestrator.set_routes(updates)
    except orchestrator.RoutingConfigError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except OSError as exc:
        LOG.warning("Could not save routing settings: %s", exc)
        raise HTTPException(status_code=500, detail="Could not save the routing table. Check folder permissions.") from exc


@app.post("/api/routing/reset")
async def api_routing_reset(_: str = Depends(_require_desktop_dependency)) -> dict[str, Any]:
    """Reset every category to its default worker/provider."""
    try:
        return orchestrator.reset_routing()
    except OSError as exc:
        LOG.warning("Could not save routing settings: %s", exc)
        raise HTTPException(status_code=500, detail="Could not save the routing table. Check folder permissions.") from exc


def _builder_orchestrate_payload(outcome: "RouteOutcome", started: float, category: str) -> dict[str, Any]:
    """Wrap a local builder RouteOutcome in the /api/orchestrate response shape."""
    result = outcome.result
    resolved_category = str(result.get("category") or category)
    target = str(result.get("target") or orchestrator.primary_target(resolved_category))
    route_value = (
        outcome.route_badge
        or str(result.get("route_badge") or "")
        or orchestrator.route_badge(resolved_category, target)
    )
    markdown = str(result.get("markdown") or "")
    qa = result.get("qa") if isinstance(result.get("qa"), dict) else {}
    if not qa:
        qa = _local_builder_qa("", "The local worker built this result; no cloud QA rewrite ran.")
    payload: dict[str, Any] = {
        "id": uuid.uuid4().hex[:12],
        "mode": "desktop",
        "task_type": resolved_category,
        "category": resolved_category,
        "target": target,
        "route_badge": route_value,
        "provider": outcome.provider,
        "model": result.get("model") or local_ai.get_config().ollama_model,
        "badge": outcome.badge,
        "draft": result.get("draft", markdown),
        "final": result.get("final", markdown),
        "markdown": markdown,
        "qa": {key: value for key, value in qa.items() if key != "final"},
        "attempted": [],
        "fallback": False,
        "elapsed_ms": int(max(0.0, (time.perf_counter() - started) * 1000)),
        "artifacts": [
            {"name": name, "mime": mime, "size": len(data)}
            for name, mime, data in outcome.artifacts
        ],
    }
    for key, value in result.items():
        if key not in payload and key not in ("mode", "final"):
            payload[key] = value
    return payload


def _builder_params(category: str, message: str, plan: dict[str, Any]) -> dict[str, Any]:
    plan_route = plan.get("route")
    if category == "cad" and plan_route == "model":
        return plan["params"]
    if category == "study" and plan_route == "study":
        return plan["params"]
    if category == "pptx" and plan_route == "pptx":
        return plan["params"]
    if category == "cad":
        params = _model_params(message)
        if len(_clean_text(params["prompt"])) < 3:
            raise HTTPException(status_code=422, detail="Describe the part in a few words.")
        return params
    if category == "study":
        params = _study_params(message)
        if not _clean_text(params["topic"]):
            raise HTTPException(status_code=422, detail="Add a study topic.")
        return params
    return _pptx_params(message)


async def _orchestrate_builder(category: str, message: str, plan: dict[str, Any], started: float) -> dict[str, Any]:
    params = _builder_params(category, message, plan)
    try:
        if category == "cad":
            outcome = await _execute_model(params["prompt"], "desktop")
        elif category == "study":
            outcome = await _execute_study(params["topic"], params["notes"], params["count"], "desktop")
        else:
            outcome = await _execute_pptx(params["topic"], params["slide_count"], "desktop")
    except ModelError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except HTTPException:
        raise
    except (AIError, ValidationError) as exc:
        raise _ai_http_error(exc) from exc
    return _builder_orchestrate_payload(outcome, started, category)


@app.post("/api/orchestrate")
async def api_orchestrate(req: OrchestrateRequest, request: Request) -> dict[str, Any]:
    mode = _resolve_mode(request, req.mode)
    plan = _plan_chat(
        req.message,
        req.route if req.route and req.route != "auto" else None,
        req.category,
        mode,
    )
    if plan["route"] == "python":
        raise HTTPException(
            status_code=422,
            detail="The orchestrator routes AI text tasks. Use /api/chat or /api/run-python for Python.",
        )
    route = plan["route"]
    explicit_skill = req.skill
    if explicit_skill and not ai_context.known_skill(explicit_skill):
        raise HTTPException(status_code=422, detail=f"Unknown skill: {explicit_skill}.")
    task_type = req.task_type if req.task_type and req.task_type != "auto" else None
    started = time.perf_counter()
    if mode == "web":
        # Web mode uses the free Playwright worker pool, then local Ollama.
        # It never touches desktop providers.py API keys.
        try:
            context = ai_context.build_context(
                req.message, route=route, skill=explicit_skill, memory_block=_memory_block()
            )
            result = await ask_detailed(req.message, explicit_skill, system=context.system)
        except (AIError, ValidationError) as exc:
            raise _ai_http_error(exc) from exc
        resolved_task = orchestrator.classify_task(req.message, route=route, explicit=task_type)
        badge = orchestrator.provider_badge(result.provider)
        elapsed_ms = int(max(0.0, (time.perf_counter() - started) * 1000))
        return {
            "id": uuid.uuid4().hex[:12],
            "mode": "web",
            "task_type": resolved_task,
            "category": resolved_task,
            "route_badge": "",
            "provider": result.provider,
            "model": result.model,
            "badge": badge,
            "draft": result.text,
            "final": result.text,
            "qa": {
                "provider": "ollama",
                "model": result.model,
                "status": "skipped",
                "changed": False,
                "notes": "Web mode uses the Playwright worker pool with local Ollama fallback. No API keys or QA rewrite runs.",
                "error": None,
            },
            "attempted": [],
            "fallback": False,
            "elapsed_ms": elapsed_ms,
        }

    explicit_override = req.category or (task_type if task_type in orchestrator.CATEGORY_META else None)
    effective_category = explicit_override or plan.get("category")
    if not effective_category and route == "chat":
        try:
            effective_category = await orchestrator.classify_category(req.message, route="chat")
        except orchestrator.RoutingConfigError as exc:
            raise _ai_http_error(exc) from exc
    builder_category: str | None = None
    if effective_category in ("cad", "study", "pptx"):
        builder_category = effective_category
    elif not explicit_override and route in ("model", "study", "pptx"):
        builder_category = {"model": "cad", "study": "study", "pptx": "pptx"}[route]
    if builder_category:
        return await _orchestrate_builder(builder_category, req.message, plan, started)

    try:
        outcome = await orchestrator.orchestrate(
            req.message,
            route=route,
            task_type=task_type,
            category=effective_category,
            skill=explicit_skill,
            memory_block=_memory_block(),
        )
    except (AIError, ValidationError, orchestrator.RoutingConfigError) as exc:
        raise _ai_http_error(exc) from exc
    return {"id": uuid.uuid4().hex[:12], **outcome.public_dict()}


# ---- Web browser worker pool ------------------------------------------------


@app.get("/api/workers")
async def api_workers() -> dict[str, Any]:
    """List the free Playwright workers, saved sessions, and Ollama fallback."""
    return playwright_pool.worker_status()


@app.post("/api/workers/{provider_id}/login")
async def api_worker_login(
    provider_id: str, _: str = Depends(_require_desktop_dependency)
) -> dict[str, Any]:
    """Open a browser window on the backend host and save that provider's login profile."""
    if provider_id not in playwright_pool.TARGETS_BY_ID:
        raise HTTPException(status_code=404, detail=f"Unknown browser worker: {provider_id}.")
    result = await playwright_pool.login_and_save_session(provider_id)
    result["status"] = playwright_pool.worker_status()
    return result


# ---- Desktop onboarding, skills, and MCP plugins -----------------------------


def _raise_setup_error(exc: Exception) -> None:
    if isinstance(exc, setup_config.SetupError):
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    if isinstance(exc, OSError):
        LOG.warning("Could not save setup settings: %s", exc)
        raise HTTPException(
            status_code=500, detail="Could not save setup settings. Check folder permissions."
        ) from exc
    raise exc


class OnboardingUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    completed: bool | None = None
    name: str | None = Field(default=None, max_length=60)
    tone: str | None = Field(default=None, max_length=60)
    role: str | None = Field(default=None, max_length=80)


class SkillCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, max_length=64)
    content: Annotated[str, StringConstraints(min_length=1, max_length=setup_config.MAX_SKILL_CHARS)]
    overwrite: bool = False


class ToggleUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool


class McpCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=48)]
    command: str | None = Field(default=None, max_length=260)
    url: str | None = Field(default=None, max_length=500)
    args: list[Annotated[str, StringConstraints(max_length=240)]] | None = Field(default=None, max_length=24)
    enabled: bool = True
    description: str | None = Field(default=None, max_length=200)
    overwrite: bool = False


@app.get("/api/onboarding")
async def api_onboarding_get(_: str = Depends(_require_desktop_dependency)) -> dict[str, Any]:
    return setup_config.get_onboarding()


@app.put("/api/onboarding")
async def api_onboarding_put(
    req: OnboardingUpdate, _: str = Depends(_require_desktop_dependency)
) -> dict[str, Any]:
    try:
        return setup_config.save_onboarding(req.model_dump(exclude_unset=True))
    except (setup_config.SetupError, OSError) as exc:
        _raise_setup_error(exc)
        raise  # pragma: no cover


@app.get("/api/skills")
async def api_skills_get(_: str = Depends(_require_desktop_dependency)) -> dict[str, Any]:
    return setup_config.list_skills()


@app.post("/api/skills", status_code=201)
async def api_skills_post(
    req: SkillCreate, _: str = Depends(_require_desktop_dependency)
) -> dict[str, Any]:
    try:
        skill = setup_config.add_skill(req.name, req.content, overwrite=req.overwrite)
    except (setup_config.SetupError, OSError) as exc:
        _raise_setup_error(exc)
        raise  # pragma: no cover
    return {"skill": skill, "skills": setup_config.list_skills()["skills"]}


@app.put("/api/skills/{name}")
async def api_skills_put(
    name: str, req: ToggleUpdate, _: str = Depends(_require_desktop_dependency)
) -> dict[str, Any]:
    try:
        skill = setup_config.set_skill_enabled(name, req.enabled)
    except (setup_config.SetupError, OSError) as exc:
        _raise_setup_error(exc)
        raise  # pragma: no cover
    return {"skill": skill, "skills": setup_config.list_skills()["skills"]}


@app.get("/api/mcp")
async def api_mcp_get(_: str = Depends(_require_desktop_dependency)) -> dict[str, Any]:
    return setup_config.list_mcp()


@app.post("/api/mcp", status_code=201)
async def api_mcp_post(req: McpCreate, _: str = Depends(_require_desktop_dependency)) -> dict[str, Any]:
    try:
        plugin = setup_config.add_mcp(
            name=req.name,
            command=req.command,
            url=req.url,
            args=req.args,
            enabled=req.enabled,
            description=req.description,
            overwrite=req.overwrite,
        )
    except (setup_config.SetupError, OSError) as exc:
        _raise_setup_error(exc)
        raise  # pragma: no cover
    return {"plugin": plugin, "plugins": setup_config.list_mcp()["plugins"]}


@app.put("/api/mcp/{name}")
async def api_mcp_put(
    name: str, req: ToggleUpdate, _: str = Depends(_require_desktop_dependency)
) -> dict[str, Any]:
    try:
        plugin = setup_config.set_mcp_enabled(name, req.enabled)
    except (setup_config.SetupError, OSError) as exc:
        _raise_setup_error(exc)
        raise  # pragma: no cover
    return {"plugin": plugin, "plugins": setup_config.list_mcp()["plugins"]}


# ---- Persistent memory (MEMORY.md) ------------------------------------------


class MemoryRequest(BaseModel):
    content: Annotated[str, StringConstraints(max_length=MEMORY_MAX_CHARS)] = ""


def _memory_payload(content: str | None = None) -> dict[str, Any]:
    exists = MEMORY_FILE.is_file()
    if content is None:
        content = _read_memory() if exists else ""
    updated_at = None
    if exists:
        try:
            updated_at = datetime.fromtimestamp(MEMORY_FILE.stat().st_mtime, timezone.utc).isoformat(timespec="seconds")
        except OSError:
            updated_at = None
    return {
        "content": content,
        "exists": exists,
        "path": "backend/MEMORY.md",
        "updated_at": updated_at,
        "max_length": MEMORY_MAX_CHARS,
    }


@app.get("/api/memory")
async def api_memory_get() -> dict[str, Any]:
    return _memory_payload()


@app.put("/api/memory")
async def api_memory_put(req: MemoryRequest) -> dict[str, Any]:
    try:
        MEMORY_FILE.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix="memory-", dir=str(MEMORY_FILE.parent), text=True)
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
                handle.write(req.content)
            os.replace(tmp_name, MEMORY_FILE)
        finally:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
    except OSError as exc:
        LOG.warning("Could not save memory file: %s", exc)
        raise HTTPException(status_code=500, detail="Could not save MEMORY.md. Check folder permissions.") from exc
    return _memory_payload(req.content)


# ---- Python sandbox (POST /api/run-python) ----------------------------------

PYTHON_MAX_CODE = 20000
PYTHON_MAX_OUTPUT = 20000
PYTHON_MAX_IMAGES = 4
PYTHON_MAX_IMAGE_BYTES = 2_500_000
PYTHON_MAX_TOTAL_IMAGE_BYTES = 6_000_000

PYTHON_HARNESS = """import os
import runpy
import sys

try:
    import matplotlib
    matplotlib.use("Agg", force=True)
    import matplotlib.pyplot as plt

    _proxima_count = [0]

    def _proxima_show(*args, **kwargs):
        for _num in list(plt.get_fignums()):
            _proxima_count[0] += 1
            fig = plt.figure(_num)
            fig.savefig(os.path.join(os.getcwd(), "_proxima_fig_%02d.png" % _proxima_count[0]))
        plt.close("all")

    plt.show = _proxima_show
except Exception:
    pass

sys.argv = ["main.py"]
runpy.run_path(os.path.join(os.getcwd(), "main.py"), run_name="__main__")
"""


class RunPythonRequest(BaseModel):
    code: Annotated[str, StringConstraints(min_length=1, max_length=PYTHON_MAX_CODE)]
    timeout: float = Field(default=10.0, ge=1.0, le=10.0)


PYTHON_PIPE_CAP_BYTES = PYTHON_MAX_OUTPUT * 4


def _truncate_output(text: str, limit: int = PYTHON_MAX_OUTPUT) -> tuple[str, bool]:
    if len(text) <= limit:
        return text, False
    return text[:limit] + "\n... [output truncated]", True


async def _read_capped(stream: Any, limit: int) -> tuple[bytes, bool]:
    """Read a pipe to EOF but keep at most `limit` bytes; drain the rest."""
    chunks: list[bytes] = []
    kept = 0
    overflow = False
    while True:
        chunk = await stream.read(8192)
        if not chunk:
            break
        if kept < limit:
            room = limit - kept
            chunks.append(chunk[:room])
            kept += min(room, len(chunk))
            if len(chunk) > room:
                overflow = True
        else:
            overflow = True
    return b"".join(chunks), overflow


async def _kill_python_process(proc: Any) -> None:
    if proc is None or proc.returncode is not None:
        return
    try:
        if os.name != "nt" and proc.pid:
            os.killpg(proc.pid, signal.SIGKILL)
        else:
            proc.kill()
    except (ProcessLookupError, PermissionError, OSError):
        try:
            proc.kill()
        except Exception:  # noqa: BLE001 - process already gone
            pass


async def _run_python_code(code: str, timeout: float) -> dict[str, Any]:
    if not code.strip():
        raise ValueError("Add Python code to run.")
    tmpdir = Path(tempfile.mkdtemp(prefix="proxima-python-"))
    started = time.perf_counter()
    proc: Any = None
    out_task: asyncio.Task[tuple[bytes, bool]] | None = None
    err_task: asyncio.Task[tuple[bytes, bool]] | None = None
    timed_out = False
    stdout = ""
    stderr = ""
    exit_code: int | None = None
    try:
        script = tmpdir / "main.py"
        wrapper = tmpdir / "_proxima_runner.py"
        script.write_text(code, encoding="utf-8")
        wrapper.write_text(PYTHON_HARNESS, encoding="utf-8")
        env = {
            "PATH": os.getenv("PATH", ""),
            "HOME": str(tmpdir),
            "TMPDIR": str(tmpdir),
            "TEMP": str(tmpdir),
            "TMP": str(tmpdir),
            "PYTHONIOENCODING": "utf-8",
            "PYTHONDONTWRITEBYTECODE": "1",
            "MPLBACKEND": "Agg",
            "MPLCONFIGDIR": str(tmpdir / ".matplotlib"),
            "OPENBLAS_NUM_THREADS": "1",
            "OMP_NUM_THREADS": "1",
        }
        try:
            proc = await asyncio.create_subprocess_exec(
                sys.executable,
                "-I",
                "-B",
                str(wrapper),
                cwd=str(tmpdir),
                env=env,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                start_new_session=(os.name != "nt"),
            )
        except OSError as exc:
            raise RuntimeError("Python could not start on the server.") from exc
        out_task = asyncio.create_task(_read_capped(proc.stdout, PYTHON_PIPE_CAP_BYTES))
        err_task = asyncio.create_task(_read_capped(proc.stderr, PYTHON_PIPE_CAP_BYTES))
        try:
            await asyncio.wait_for(proc.wait(), timeout=timeout)
        except asyncio.TimeoutError:
            timed_out = True
            await _kill_python_process(proc)
            try:
                await asyncio.wait_for(proc.wait(), timeout=3)
            except Exception:  # noqa: BLE001 - process already gone
                pass
        except asyncio.CancelledError:
            await _kill_python_process(proc)
            out_task.cancel()
            err_task.cancel()
            raise
        try:
            out_bytes, out_over = await asyncio.wait_for(out_task, timeout=3)
            err_bytes, err_over = await asyncio.wait_for(err_task, timeout=3)
        except Exception:  # noqa: BLE001 - pipes closed on kill
            out_task.cancel()
            err_task.cancel()
            out_bytes, err_bytes, out_over, err_over = b"", b"", False, False
        stdout = (out_bytes or b"").decode("utf-8", "replace")
        stderr = (err_bytes or b"").decode("utf-8", "replace")
        exit_code = proc.returncode
        images: list[dict[str, Any]] = []
        total_bytes = 0
        for png in sorted(tmpdir.glob("*.png")):
            try:
                data = png.read_bytes()
            except OSError:
                continue
            if not data.startswith(b"\x89PNG\r\n\x1a\n"):
                continue
            if len(images) >= PYTHON_MAX_IMAGES or len(data) > PYTHON_MAX_IMAGE_BYTES:
                continue
            if total_bytes + len(data) > PYTHON_MAX_TOTAL_IMAGE_BYTES:
                continue
            total_bytes += len(data)
            images.append(
                {
                    "name": png.name,
                    "mime": "image/png",
                    "size": len(data),
                    "base64": base64.b64encode(data).decode("ascii"),
                }
            )
        stdout, out_cut = _truncate_output(stdout)
        stderr, err_cut = _truncate_output(stderr)
        return {
            "stdout": stdout,
            "stderr": stderr,
            "exit_code": exit_code,
            "timed_out": timed_out,
            "duration_ms": int((time.perf_counter() - started) * 1000),
            "images": images,
            "truncated": bool(out_cut or err_cut or out_over or err_over),
        }
    finally:
        if proc is not None and proc.returncode is None:
            await _kill_python_process(proc)
        for reader in (out_task, err_task):
            if reader is not None and not reader.done():
                reader.cancel()
        shutil.rmtree(tmpdir, ignore_errors=True)


@app.post("/api/run-python")
async def api_run_python(req: RunPythonRequest) -> dict[str, Any]:
    try:
        return await _run_python_code(req.code, min(10.0, max(1.0, req.timeout)))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


# ---- Unified chat router + background jobs ----------------------------------

CHAT_ROUTES = ("chat", "pptx", "study", "model", "research", "python")
MAX_CHAT_JOBS = 60
_CHAT_JOBS: "OrderedDict[str, dict[str, Any]]" = OrderedDict()
_CHAT_ARTIFACTS: dict[str, list[dict[str, Any]]] = {}
_CHAT_TASKS: dict[str, asyncio.Task[Any]] = {}
_CHAT_LOCK = threading.Lock()


CategoryLiteral = Literal["cad", "code", "research", "study", "pptx", "general"]


class ChatRequest(BaseModel):
    # 20,100 chars leaves room for the "/python " prefix plus a 20,000-char script.
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20100)]
    route: Literal["auto", "chat", "pptx", "study", "model", "research", "python"] | None = None
    category: CategoryLiteral | None = None
    mode: Literal["web", "desktop"] | None = None


SLASH_COMMANDS = {
    "pptx": "pptx",
    "slides": "pptx",
    "deck": "pptx",
    "powerpoint": "pptx",
    "study": "study",
    "flashcards": "study",
    "flashcard": "study",
    "quiz": "study",
    "cad": "model",
    "model": "model",
    "3d": "model",
    "stl": "model",
    "openscad": "model",
    "research": "research",
    "brief": "research",
    "python": "python",
    "py": "python",
    "code": "python",
    "chat": "chat",
    "ask": "chat",
}

def _clean_text(value: Any) -> str:
    return " ".join(str(value or "").split()).strip()


def _clip(value: str, limit: int) -> str:
    text = str(value or "").strip()
    if len(text) <= limit:
        return text
    return text[: max(1, limit - 1)].rstrip() + "…"


def _trim_leading_topic_words(value: str) -> str:
    text = _clean_text(value)
    edge = re.compile(r"^(a|an|the|about|on|for|covering|of|from|and|quick|short|simple|clean)\b[\s:,\-]*", re.IGNORECASE)
    for _ in range(5):
        nxt = edge.sub("", text).strip()
        if nxt == text:
            break
        text = nxt
    return text


def _parse_slash(message: str) -> dict[str, str] | None:
    match = re.match(r"^\s*/([A-Za-z0-9]+)(?:\s+([\s\S]*))?$", message)
    if not match:
        return None
    command = match.group(1).lower()
    route = SLASH_COMMANDS.get(command)
    if not route:
        return None
    return {"command": command, "route": route, "body": (match.group(2) or "").strip()}


def _detect_route(text: str) -> str:
    padded = " " + text.lower() + " "
    scores = {"pptx": 0, "study": 0, "model": 0, "research": 0}
    if re.search(r"\b(ppt|pptx|powerpoint|slide deck|slides?|presentation|keynote|deck)\b", padded):
        scores["pptx"] += 3
    if re.search(r"\b(powerpoint|ppt|pptx)\b", padded):
        scores["pptx"] += 2
    if re.search(r"\b(study kit|study guide|study set|flash ?cards?|quiz|quizzed|exam|revision|revise|revising|memori[sz]e|test me|practice questions?|study)\b", padded):
        scores["study"] += 3
    if re.search(r"\b(3d[- ]?print(?:able|ed|ing)?|3d|cad|stl|openscad|printable|phone stand|wall mount|wall hook|bracket|cable clip|enclosure|screw hole|screw holes)\b", padded):
        scores["model"] += 3
    if re.search(r"\b(design|model|build|make)\s+(me\s+)?(a|an|my)\b", padded) and re.search(
        r"\b(part|hook|stand|mount|bracket|clip|holder|box|case|adapter|connector|organi[sz]er)\b", padded
    ):
        scores["model"] += 3
    if re.search(
        r"\b(research|brief|fact[- ]?check|fact[- ]?checking|compare|comparison|versus|vs\.?|pros and cons|investigate|evidence|sources?|look up|overview|analysis|analy[sz]e|difference between|trade-?offs?)\b",
        padded,
    ):
        scores["research"] += 3
    if re.search(r"\b(compare|comparison|versus|vs\.?|difference between|pros and cons)\b", padded):
        scores["research"] += 2
    best = "chat"
    best_score = 0
    for route in ("pptx", "study", "model", "research"):
        if scores[route] > best_score:
            best = route
            best_score = scores[route]
    return best


def _strip_fence(text: str) -> str:
    raw = text.strip()
    match = re.match(r"^```(?:python|py)?[ \t]*\r?\n([\s\S]*?)```\s*$", raw, re.IGNORECASE)
    if match:
        raw = match.group(1).strip()
    return raw


def _pptx_params(body: str) -> dict[str, Any]:
    source = _clean_text(body)
    count_match = re.search(r"(\d{1,2})\s*[- ]?(?:slide|slides|pages?)\b", source, re.IGNORECASE)
    count = max(1, min(12, int(count_match.group(1)))) if count_match else 6
    topic = source
    topic = re.sub(r"\b\d{1,2}\s*[- ]?(?:slide|slides)\b", " ", topic, flags=re.IGNORECASE)
    topic = re.sub(
        r"^\s*(please\s+)?(can you\s+)?(make|create|build|generate|design|write|prepare|give me|draft)\b", " ", topic, count=1, flags=re.IGNORECASE
    )
    topic = re.sub(
        r"^\s*(me\s+|us\s+)?(a|an|the)?\s*(short\s+|clean\s+|simple\s+)?(powerpoint|ppt|pptx|slide deck|deck|presentation|slides?)\b",
        " ",
        topic,
        count=1,
        flags=re.IGNORECASE,
    )
    topic = re.sub(r"^\s*(about|on|covering|for|of|regarding|explaining)\b", " ", topic, count=1, flags=re.IGNORECASE)
    topic = _trim_leading_topic_words(topic)
    topic = re.sub(r"[\s.!?:;,]+$", "", topic)
    if not topic:
        topic = _clean_text(source)
    return {"topic": _clip(topic or "Untitled deck", 120), "slide_count": count}


def _study_params(body: str) -> dict[str, Any]:
    raw = str(body or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    source = _clean_text(body)
    topic_text = raw
    notes = ""
    cue = re.search(r"(?:from|using|based on|with|for)\s+(?:these|my|the following|the)?\s*notes?\s*[:\-]\s*", raw, re.IGNORECASE)
    if not cue:
        cue = re.match(r"^notes?\s*[:\-]\s*", raw, re.IGNORECASE)
    if cue:
        notes = raw[cue.end():].strip()
        topic_text = raw[: cue.start()].strip()
    elif len(raw) > 280:
        notes = raw
    count_match = re.search(r"(\d{1,2})\s*(?:flash ?cards?|cards?|quiz questions?|questions?)\b", source, re.IGNORECASE)
    count = max(3, min(8, int(count_match.group(1)))) if count_match else 5
    topic = _clean_text(topic_text)
    topic = re.sub(r"\b\d{1,2}\s*(?:flash ?cards?|cards?|quiz questions?|questions?)\b", " ", topic, flags=re.IGNORECASE)
    topic = re.sub(r"\b(?:and|&|with)\s+(?:a\s+|an\s+)?(?:mini\s+quiz|quiz)\b", " ", topic, flags=re.IGNORECASE)
    topic = re.sub(
        r"^\s*(please\s+)?(can you\s+)?(make|create|build|generate|write|prepare|give me|quiz me on|test me on|help me(?: study)?|teach me)\b",
        " ",
        topic,
        count=1,
        flags=re.IGNORECASE,
    )
    topic = re.sub(r"\b(?:flash ?cards?|study kit|study guide|study set|revision notes?|quiz)\b", " ", topic, flags=re.IGNORECASE)
    topic = re.sub(r"^\s*(about|on|for|covering|of|from)\b", " ", topic, count=1, flags=re.IGNORECASE)
    topic = _trim_leading_topic_words(topic)
    topic = re.sub(r"[\s.!?:;,]+$", "", topic)
    if not topic:
        topic = "Study notes" if notes else _clean_text(source)
    return {"topic": _clip(topic or "Study notes", 120), "notes": _clip(notes, 6000), "count": count}


def _model_params(body: str) -> dict[str, Any]:
    prompt = _clean_text(body)[:500].strip()
    return {"prompt": prompt}


def _research_params(body: str) -> dict[str, Any]:
    source = _clean_text(body)
    query = re.sub(
        r"^(please\s+)?(can you\s+)?(do\s+(some\s+)?research\s+(on|about|into)?|research|write\s+(me\s+)?(a\s+)?(short\s+)?(research\s+)?brief\s+(on|about|for)?|fact[- ]?check|investigate|look up|analy[sz]e|give me\s+(a\s+)?(short\s+)?(research\s+)?(brief|overview)\s+(on|about|of)?)\b[\s:,\-]*",
        " ",
        source,
        count=1,
        flags=re.IGNORECASE,
    )
    query = _clean_text(query)
    if not query:
        query = source
    return {"query": _clip(query or "Overview", 300)}


def _python_params(body: str) -> dict[str, Any]:
    code = _strip_fence(body)
    if not code:
        raise HTTPException(status_code=422, detail="Add Python code to run.")
    if len(code) > PYTHON_MAX_CODE:
        raise HTTPException(status_code=422, detail="Python code must be 20,000 characters or less.")
    return {"code": code, "timeout": 10.0}


def _plan_chat(
    message: str,
    override: str | None = None,
    category: str | None = None,
    mode: str = "web",
) -> dict[str, Any]:
    text = message.strip()
    explicit_category = category if category in orchestrator.CATEGORY_META else None
    slash = _parse_slash(text)
    forced_chat = False
    strict_category: str | None = None
    if slash:
        route = slash["route"]
        body = slash["body"]
        if not body:
            raise HTTPException(status_code=422, detail=f"Add a message or topic after /{slash['command']}.")
        if route == "chat":
            forced_chat = True
    elif override and override != "auto":
        route = override
        body = text
        if route == "chat":
            forced_chat = True
    elif explicit_category in ("cad", "study", "pptx", "research"):
        route = "model" if explicit_category == "cad" else explicit_category
        body = text
    elif mode == "desktop":
        # Desktop mode uses the single strict classifier owner. The legacy
        # _detect_route order stays for web mode compatibility.
        strict_category = orchestrator.classify_rules(text)
        if strict_category == "cad":
            route = "model"
        elif strict_category in ("study", "pptx", "research"):
            route = strict_category
        else:
            route = "chat"
        body = text
    else:
        route = _detect_route(text)
        body = text
    if route == "pptx":
        return {"route": "pptx", "params": _pptx_params(body)}
    if route == "study":
        params = _study_params(body)
        if not _clean_text(body):
            raise HTTPException(status_code=422, detail="Add a study topic.")
        return {"route": "study", "params": params}
    if route == "model":
        params = _model_params(body)
        if len(_clean_text(params["prompt"])) < 3:
            raise HTTPException(status_code=422, detail="Describe the part in a few words.")
        return {"route": "model", "params": params}
    if route == "research":
        params = _research_params(body)
        if len(_clean_text(params["query"])) < 2:
            raise HTTPException(status_code=422, detail="Add a question for the research brief.")
        return {"route": "research", "params": params}
    if route == "python":
        return {"route": "python", "params": _python_params(body)}
    chat_category = explicit_category
    if chat_category is None and forced_chat:
        chat_category = "general"
    if (
        chat_category is None
        and mode == "desktop"
        and not slash
        and not (override and override != "auto")
        and strict_category in ("code", "general")
    ):
        chat_category = strict_category
    return {
        "route": "chat",
        "params": {"message": str(body or text).strip()[:4000]},
        "category": chat_category,
    }


def _chat_prompt(message: str) -> str:
    return (
        "Answer the user's message directly. Use clean Markdown with short paragraphs, lists, and fenced code "
        "blocks with a language tag when code helps. Do not invent sources, links, prices, quotes, or statistics. "
        "If you are unsure, say so plainly.\n\n"
        f"User message:\n{message}"
    )


# ---- Web (Playwright worker pool + Ollama fallback) and desktop executors ---


@dataclass
class RouteOutcome:
    result: dict[str, Any]
    artifacts: list[tuple[str, str, bytes]]
    provider: str
    badge: str
    route_badge: str = ""


def _context_system(message: str, *, route: str | None, skill: str | None) -> str:
    """AGENTS.md + matching skill + MCP context + memory, for the system prompt."""
    return ai_context.build_context(message, route=route, skill=skill, memory_block=_memory_block()).system


def _local_badge(provider: str) -> str:
    return orchestrator.provider_badge(provider)


async def _web_generate(
    prompt: str,
    *,
    message: str,
    route: str,
    skill: str | None,
    expect_json: bool = False,
) -> AIResult:
    """Run one web-mode prompt on the browser worker pool, then local Ollama."""
    system = _context_system(message, route=route, skill=skill)
    return await ask_detailed(prompt, skill, expect_json=expect_json, system=system)


async def _execute_chat(message: str, mode: str, category: str | None = None) -> RouteOutcome:
    if mode == "desktop":
        resolved_category = await orchestrator.classify_category(message, route="chat", category=category)
        if resolved_category == "cad":
            # Ambiguous chat prompt classified as CAD -> compile on the local OpenSCAD worker.
            return await _execute_model(message, mode)
        if resolved_category == "study":
            params = _study_params(message)
            return await _execute_study(params["topic"], params["notes"], params["count"], mode)
        if resolved_category == "pptx":
            params = _pptx_params(message)
            return await _execute_pptx(params["topic"], params["slide_count"], mode)
        if resolved_category == "research":
            return await _execute_research_brief(message, mode)
        orch = await orchestrator.orchestrate(
            message,
            route="chat",
            category=resolved_category,
            memory_block=_memory_block(),
        )
        payload = {
            "markdown": orch.final,
            "reply": orch.final,
            "draft": orch.draft,
            "qa": orch.qa,
            "badge": orch.badge,
            "route_badge": orch.route_badge,
            "category": orch.category,
            "target": orch.target,
            "provider": orch.provider,
            "model": orch.model,
            "mode": "desktop",
            "task_type": orch.task_type,
        }
        return RouteOutcome(payload, [], orch.provider, orch.badge, orch.route_badge)
    prompt = _chat_prompt(message)
    result = await _web_generate(prompt, message=message, route="chat", skill=None)
    badge = _local_badge(result.provider)
    payload = {
        "markdown": result.text,
        "reply": result.text,
        "provider": result.provider,
        "badge": badge,
        "mode": "web",
    }
    return RouteOutcome(payload, [], result.provider, badge)


async def _execute_research_brief(query: str, mode: str) -> RouteOutcome:
    prompt = _research_prompt(query)
    filename = f"{slugify(query, 'research-brief')}.md"
    if mode == "desktop":
        orch = await orchestrator.orchestrate(
            prompt,
            route="research",
            task_type="research",
            skill=RESEARCH_SKILL,
            context_message=query,
            memory_block=_memory_block(),
        )
        markdown = orch.final
        payload = {
            "markdown": markdown,
            "filename": filename,
            "draft": orch.draft,
            "qa": orch.qa,
            "badge": orch.badge,
            "route_badge": orch.route_badge,
            "category": orch.category,
            "target": orch.target,
            "provider": orch.provider,
            "model": orch.model,
            "mode": "desktop",
            "task_type": orch.task_type,
        }
        artifact = (filename, "text/markdown; charset=utf-8", markdown.encode("utf-8"))
        return RouteOutcome(payload, [artifact], orch.provider, orch.badge, orch.route_badge)
    result = await _web_generate(prompt, message=query, route="research", skill=RESEARCH_SKILL)
    badge = _local_badge(result.provider)
    payload = {
        "markdown": result.text,
        "filename": filename,
        "provider": result.provider,
        "badge": badge,
        "mode": "web",
    }
    artifact = (filename, "text/markdown; charset=utf-8", result.text.encode("utf-8"))
    return RouteOutcome(payload, [artifact], result.provider, badge)


def _local_builder_qa(model: str, notes: str) -> dict[str, Any]:
    return {
        "provider": "ollama",
        "model": model or local_ai.get_config().ollama_model,
        "status": "skipped",
        "changed": False,
        "notes": notes,
        "error": None,
    }


async def _execute_pptx(topic: str, count: int, mode: str) -> RouteOutcome:
    prompt = _pptx_prompt(topic, count)
    filename = f"{slugify(topic, 'proxima-deck')}.pptx"
    extra: dict[str, Any]
    if mode == "desktop":
        # PPTX is a strict local category: local deck builder + local Ollama only.
        system = _context_system(topic, route="pptx", skill=PP_SKILL)
        result = await local_ai.ask_detailed(prompt, None, expect_json=True, system=system)
        target = orchestrator.primary_target("pptx")
        provider = target if target in ("pptx", "ollama") else "pptx"
        badge = orchestrator.route_badge("pptx", provider)
        deck = _normalize_deck(extract_json(result.text), topic, count)
        extra = {
            "draft": result.text,
            "qa": _local_builder_qa(result.model, "PPTX runs on the local deck builder with Ollama. No cloud provider or QA rewrite runs."),
            "badge": badge,
            "route_badge": badge,
            "category": "pptx",
            "target": provider,
            "provider": provider,
            "mode": "desktop",
        }
    else:
        result = await _web_generate(prompt, message=topic, route="pptx", skill=PP_SKILL, expect_json=True)
        provider = result.provider
        badge = _local_badge(provider)
        deck = _normalize_deck(extract_json(result.text), topic, count)
        extra = {"badge": badge, "provider": provider, "mode": "web"}
    data = build_deck(deck, topic, count)
    payload = {
        "markdown": f"Built a {count}-slide deck: **{deck.title}**.",
        "title": deck.title,
        "subtitle": deck.subtitle,
        "slides": count,
        "filename": filename,
        **extra,
    }
    return RouteOutcome(payload, [(filename, PPTX_MIME, data)], provider, badge, str(extra.get("route_badge") or ""))


async def _execute_study(topic: str, notes: str, count: int, mode: str) -> RouteOutcome:
    prompt = _study_prompt(topic, notes, count)
    filename = f"{slugify(topic, 'study')}-study.md"

    if mode == "desktop":
        # Study is a strict local category: local /api/study builder + local Ollama only.
        system = _context_system(topic, route="study", skill=STUDY_SKILL)
        result = await local_ai.ask_detailed(prompt, None, expect_json=True, system=system)
        target = orchestrator.primary_target("study")
        provider = target if target in ("study", "ollama") else "study"
        badge = orchestrator.route_badge("study", provider)
        spec = _normalize_study(extract_json(result.text), topic, notes, count)
        extra: dict[str, Any] = {
            "draft": result.text,
            "qa": _local_builder_qa(result.model, "Study runs on the local study builder with Ollama. No cloud provider or QA rewrite runs."),
            "badge": badge,
            "route_badge": badge,
            "category": "study",
            "target": provider,
            "provider": provider,
        }
    else:
        result = await _web_generate(prompt, message=topic, route="study", skill=STUDY_SKILL, expect_json=True)
        provider = result.provider
        badge = _local_badge(provider)
        spec = _normalize_study(extract_json(result.text), topic, notes, count)
        extra = {"badge": badge}
    kit = spec.model_dump()
    kit["mode_label"] = "Built from your notes" if spec.mode == "notes" else "Study framework"
    kit["markdown"] = _study_markdown(kit)
    kit["filename"] = filename
    kit["provider"] = provider
    kit.update(extra)
    artifact = (filename, "text/markdown; charset=utf-8", kit["markdown"].encode("utf-8"))
    return RouteOutcome(kit, [artifact], provider, badge, str(extra.get("route_badge") or ""))


async def _execute_model(prompt_text: str, mode: str) -> RouteOutcome:
    task_prompt = _model_prompt(prompt_text)

    def validate(text: str) -> None:
        validate_scad_source(ScadSpec.model_validate(extract_json(text)).scad)

    extra: dict[str, Any]
    if mode == "desktop":
        # CAD is a strict local category: local OpenSCAD worker + local Ollama, never Gemini.
        system = _context_system(prompt_text, route="model", skill=CAD_SKILL)
        result = await local_ai.ask_detailed(task_prompt, None, expect_json=True, system=system)
        target = orchestrator.primary_target("cad")
        provider = target if target in ("open", "ollama") else "open"
        badge = orchestrator.route_badge("cad", provider)
        scad_source = validate_scad_source(ScadSpec.model_validate(extract_json(result.text)).scad)
        extra = {
            "draft": result.text,
            "qa": _local_builder_qa(result.model, "CAD runs on the local OpenSCAD worker with Ollama. No cloud provider or QA rewrite runs."),
            "badge": badge,
            "route_badge": badge,
            "category": "cad",
            "target": provider,
            "mode": "desktop",
        }
    else:
        result = await _web_generate(task_prompt, message=prompt_text, route="model", skill=CAD_SKILL, expect_json=True)
        provider = result.provider
        badge = _local_badge(provider)
        scad_source = validate_scad_source(ScadSpec.model_validate(extract_json(result.text)).scad)
        extra = {"badge": badge, "mode": "web"}
    filename = f"{slugify(prompt_text, 'proxima-part')[:42]}.stl"
    tmpdir = Path(tempfile.mkdtemp(prefix="proxima-model-"))
    try:
        scad_path = tmpdir / "part.scad"
        stl_path = tmpdir / "part.stl"
        scad_path.write_text(scad_source, encoding="utf-8")
        triangles, extents, size = await asyncio.to_thread(_compile_scad, scad_path, stl_path, None)
        stl_bytes = stl_path.read_bytes()
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)
    scad_name = (filename[:-4] if filename.lower().endswith(".stl") else filename) + ".scad"
    payload = {
        "markdown": f"Compiled **{filename}** with {triangles} triangles.",
        "filename": filename,
        "scad_filename": scad_name,
        "triangles": triangles,
        "extents_mm": [round(value, 2) for value in extents],
        "size": size,
        "scad": scad_source,
        "provider": provider,
        **extra,
    }
    artifacts = [
        (filename, STL_MIME, stl_bytes),
        (scad_name, "text/plain; charset=utf-8", scad_source.encode("utf-8")),
    ]
    return RouteOutcome(payload, artifacts, provider, badge, str(extra.get("route_badge") or ""))


def _public_chat_job(job: dict[str, Any]) -> dict[str, Any]:
    finished = job.get("_finished")
    elapsed = (finished if finished is not None else time.monotonic()) - job["_mono"]
    return {
        "job_id": job["job_id"],
        "route": job["route"],
        "status": job["status"],
        "message": job["message"],
        "provider": job["provider"],
        "badge": job.get("badge"),
        "route_badge": job.get("route_badge"),
        "mode": job.get("mode", "web"),
        "result": copy.deepcopy(job["result"]),
        "artifacts": copy.deepcopy(job["artifacts"]),
        "error": job["error"],
        "created_at": job["created_at"],
        "updated_at": job["updated_at"],
        "elapsed_ms": int(max(0.0, elapsed) * 1000),
    }


def _create_chat_job(message: str, plan: dict[str, Any], mode: str = "web") -> dict[str, Any]:
    job_id = uuid.uuid4().hex[:12]
    now = _now()
    job: dict[str, Any] = {
        "job_id": job_id,
        "route": plan["route"],
        "status": "queued",
        "message": message,
        "provider": None,
        "badge": None,
        "route_badge": None,
        "mode": mode,
        "result": None,
        "artifacts": [],
        "error": None,
        "created_at": now,
        "updated_at": now,
        "_mono": time.monotonic(),
        "_finished": None,
        "_plan": plan,
        "_cancel": False,
    }
    with _CHAT_LOCK:
        _CHAT_JOBS[job_id] = job
        while len(_CHAT_JOBS) > MAX_CHAT_JOBS:
            old_id, _old_job = _CHAT_JOBS.popitem(last=False)
            _CHAT_ARTIFACTS.pop(old_id, None)
            old_task = _CHAT_TASKS.pop(old_id, None)
            if old_task is not None and not old_task.done():
                old_task.cancel()
        return _public_chat_job(job)


def _get_chat_job(job_id: str) -> dict[str, Any] | None:
    with _CHAT_LOCK:
        job = _CHAT_JOBS.get(job_id)
        return _public_chat_job(job) if job is not None else None


def _finish_chat_job(job_id: str, *, status: str, error: str | None = None) -> None:
    with _CHAT_LOCK:
        job = _CHAT_JOBS.get(job_id)
        if job is None or job["status"] in ("done", "error", "cancelled"):
            return
        job["status"] = status
        job["error"] = error
        job["_finished"] = time.monotonic()
        job["updated_at"] = _now()


def _cancel_chat_job(job_id: str) -> dict[str, Any] | None:
    task: asyncio.Task[Any] | None = None
    with _CHAT_LOCK:
        job = _CHAT_JOBS.get(job_id)
        if job is None:
            return None
        if job["status"] in ("queued", "running"):
            job["_cancel"] = True
            job["status"] = "cancelled"
            job["_finished"] = time.monotonic()
            job["updated_at"] = _now()
            task = _CHAT_TASKS.get(job_id)
        public = _public_chat_job(job)
    if task is not None and not task.done():
        task.cancel()
    return public


def _artifact_list(job_id: str, items: list[tuple[str, str, bytes]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    descriptors: list[dict[str, Any]] = []
    stored: list[dict[str, Any]] = []
    for index, (name, mime, data) in enumerate(items):
        descriptors.append(
            {
                "name": name,
                "mime": mime,
                "size": len(data),
                "url": f"/api/chat/{job_id}/artifacts/{index}",
            }
        )
        stored.append({"name": name, "mime": mime, "data": data})
    return descriptors, stored


async def _execute_chat_route(plan: dict[str, Any], mode: str = "web") -> RouteOutcome:
    route = plan["route"]
    params = plan["params"]
    if route == "chat":
        return await _execute_chat(params["message"], mode, plan.get("category"))
    if route == "research":
        return await _execute_research_brief(params["query"], mode)
    if route == "pptx":
        return await _execute_pptx(params["topic"], params["slide_count"], mode)
    if route == "study":
        return await _execute_study(params["topic"], params["notes"], params["count"], mode)
    if route == "model":
        return await _execute_model(params["prompt"], mode)
    if route == "python":
        run = await _run_python_code(params["code"], min(10.0, max(1.0, float(params.get("timeout", 10.0)))))
        artifact = ("snippet.py", "text/x-python; charset=utf-8", params["code"].encode("utf-8"))
        return RouteOutcome(run, [artifact], "sandbox", "SANDBOX", "PYTHON · SANDBOX")
    raise HTTPException(status_code=400, detail="Unknown chat route.")


async def _run_chat_job(job_id: str) -> None:
    current = asyncio.current_task()
    try:
        with _CHAT_LOCK:
            job = _CHAT_JOBS.get(job_id)
            if job is None:
                return
            if job["_cancel"] or job["status"] == "cancelled":
                job["status"] = "cancelled"
                job["_finished"] = job["_finished"] or time.monotonic()
                job["updated_at"] = _now()
                return
            job["status"] = "running"
            job["updated_at"] = _now()
            plan = job["_plan"]
            mode = job.get("mode") or "web"
        try:
            outcome = await _execute_chat_route(plan, mode)
            result, artifacts, provider, badge = outcome.result, outcome.artifacts, outcome.provider, outcome.badge
            route_badge = outcome.route_badge
        except asyncio.CancelledError:
            with _CHAT_LOCK:
                job = _CHAT_JOBS.get(job_id)
                if job is not None and job["status"] not in ("done", "error", "cancelled"):
                    job["status"] = "cancelled"
                    job["_finished"] = time.monotonic()
                    job["updated_at"] = _now()
            raise
        except (AIError, ValidationError, orchestrator.RoutingConfigError) as exc:
            detail = _ai_http_error(exc).detail
            _finish_chat_job(job_id, status="error", error=str(detail))
            return
        except ModelError as exc:
            _finish_chat_job(job_id, status="error", error=str(exc))
            return
        except HTTPException as exc:
            _finish_chat_job(job_id, status="error", error=str(exc.detail))
            return
        except Exception:  # noqa: BLE001
            LOG.exception("Chat job %s (%s) crashed", job_id, plan.get("route"))
            _finish_chat_job(job_id, status="error", error="The job failed on the server. Check the server log.")
            return
        with _CHAT_LOCK:
            job = _CHAT_JOBS.get(job_id)
            if job is None or job["_cancel"] or job["status"] == "cancelled":
                return
            descriptors, stored = _artifact_list(job_id, artifacts)
            _CHAT_ARTIFACTS[job_id] = stored
            job["result"] = result
            job["artifacts"] = descriptors
            job["provider"] = provider
            job["badge"] = badge
            job["route_badge"] = route_badge or badge
            job["status"] = "done"
            job["error"] = None
            job["_finished"] = time.monotonic()
            job["updated_at"] = _now()
    finally:
        with _CHAT_LOCK:
            task_ref = _CHAT_TASKS.get(job_id)
            if current is not None and task_ref is current:
                _CHAT_TASKS.pop(job_id, None)


@app.post("/api/chat", status_code=202)
async def api_chat(req: ChatRequest, request: Request) -> dict[str, Any]:
    mode = _resolve_mode(request, req.mode)
    route = req.route if req.route and req.route != "auto" else None
    plan = _plan_chat(req.message, route, req.category, mode)
    job = _create_chat_job(req.message, plan, mode)
    task = asyncio.create_task(_run_chat_job(job["job_id"]))
    with _CHAT_LOCK:
        if job["job_id"] in _CHAT_JOBS:
            _CHAT_TASKS[job["job_id"]] = task
        else:
            task.cancel()
    return job


@app.get("/api/chat/{job_id}")
async def api_chat_status(job_id: str) -> dict[str, Any]:
    job = _get_chat_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Chat job not found.")
    return job


@app.post("/api/chat/{job_id}/cancel")
async def api_chat_cancel(job_id: str) -> dict[str, Any]:
    job = _cancel_chat_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Chat job not found.")
    return job


@app.get("/api/chat/{job_id}/artifacts/{index}")
async def api_chat_artifact(job_id: str, index: int) -> Response:
    with _CHAT_LOCK:
        job = _CHAT_JOBS.get(job_id)
        artifacts = _CHAT_ARTIFACTS.get(job_id)
        if job is None or artifacts is None or index < 0 or index >= len(artifacts):
            raise HTTPException(status_code=404, detail="Artifact not found.")
        item = artifacts[index]
        data = item["data"]
        name = item["name"]
        mime = item["mime"]
    headers = {
        "Content-Disposition": f'attachment; filename="{name}"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Length": str(len(data)),
    }
    return Response(content=data, media_type=mime, headers=headers)
