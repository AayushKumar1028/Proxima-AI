"""Proxima backend: zero-API-key AI tools with a small FastAPI + PWA shell."""
from __future__ import annotations

import asyncio
import copy
import io
import logging
import math
import os
import re
import shutil
import struct
import subprocess
import tempfile
import threading
import unicodedata
import uuid
from collections import OrderedDict
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Any

from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.util import Inches, Pt
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, field_validator, model_validator
from starlette.background import BackgroundTask

import browser_ai
from browser_ai import AIError, AIFormatError, AIUnavailable, ask_detailed, extract_json

BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR.parent / "web"
load_dotenv(BASE_DIR / ".env", override=False)
LOG = logging.getLogger("proxima")

PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
STL_MIME = "model/stl"
CHUNK_SIZE = 64 * 1024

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


class ChatRequest(BaseModel):
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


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


# ---- Research jobs (in memory; background runner uses browser_ai.py) --------

MAX_JOBS = 50
_JOBS: "OrderedDict[str, dict[str, Any]]" = OrderedDict()
_JOBS_LOCK = threading.Lock()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _create_job(query: str) -> dict[str, Any]:
    job_id = uuid.uuid4().hex[:12]
    now = _now()
    job = {
        "id": job_id,
        "query": query,
        "status": "queued",
        "provider": None,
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


async def _run_research_job(job_id: str, query: str) -> None:
    _update_job(job_id, status="running")
    try:
        result = await ask_detailed(_research_prompt(query))
    except AIError as exc:
        LOG.warning("Research job %s failed: %s", job_id, exc)
        _update_job(job_id, status="error", error=_clean_error(exc, 400))
    except Exception:  # noqa: BLE001
        LOG.exception("Research job %s crashed", job_id)
        _update_job(job_id, status="error", error="Research job failed on the server. Check the server log.")
    else:
        _update_job(job_id, status="done", result=result.text, provider=result.provider)


# ---- FastAPI app ------------------------------------------------------------

app = FastAPI(
    title="Proxima",
    description="Zero-API-key AI studio: slide decks, study kits, 3D parts, and research.",
    version="1.0.0",
)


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


def _attachment_headers(filename: str, provider: str, extra: dict[str, str] | None = None) -> dict[str, str]:
    headers = {
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Proxima-Provider": provider if provider in {"gemini", "ollama"} else "template",
    }
    if extra:
        headers.update(extra)
    return headers


@app.post("/api/pptx")
async def api_pptx(req: PptxRequest) -> StreamingResponse:
    prompt = _pptx_prompt(req.topic, req.slide_count)
    try:
        result = await ask_detailed(prompt, PP_SKILL, expect_json=True)
        raw = extract_json(result.text)
        deck = _normalize_deck(raw, req.topic, req.slide_count)
        pptx_bytes = build_deck(deck, req.topic, req.slide_count)
    except (AIError, ValidationError) as exc:
        raise _ai_http_error(exc) from exc
    filename = f"{slugify(req.topic, 'proxima-deck')}.pptx"
    headers = _attachment_headers(
        filename,
        result.provider,
        {
            "Content-Length": str(len(pptx_bytes)),
            "X-Proxima-Slides": str(req.slide_count),
        },
    )
    return StreamingResponse(iter([pptx_bytes]), media_type=PPTX_MIME, headers=headers)


@app.post("/api/study")
async def api_study(req: StudyRequest) -> dict[str, Any]:
    prompt = _study_prompt(req.topic, req.notes, req.count)
    try:
        result = await ask_detailed(prompt, STUDY_SKILL, expect_json=True)
        raw = extract_json(result.text)
        spec = _normalize_study(raw, req.topic, req.notes, req.count)
    except (AIError, ValidationError) as exc:
        raise _ai_http_error(exc) from exc
    kit = spec.model_dump()
    kit["mode_label"] = "Built from your notes" if spec.mode == "notes" else "Study framework"
    kit["markdown"] = _study_markdown(kit)
    kit["filename"] = f"{slugify(req.topic, 'study')}-study.md"
    kit["provider"] = result.provider
    return kit


@app.post("/api/model")
async def api_model(req: ModelRequest) -> StreamingResponse:
    prompt_provider = "template"
    expected_width: float | None = req.width
    if req.prompt:
        try:
            result = await ask_detailed(_model_prompt(req.prompt), CAD_SKILL, expect_json=True)
            raw = extract_json(result.text)
            scad_spec = ScadSpec.model_validate(raw)
            scad_source = validate_scad_source(scad_spec.scad)
        except ModelError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
        except (AIError, ValidationError) as exc:
            raise _ai_http_error(exc) from exc
        prompt_provider = result.provider
        expected_width = None
        filename = f"{slugify(req.prompt, 'proxima-part')[:42]}.stl"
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
async def api_research(req: ResearchRequest, background_tasks: BackgroundTasks) -> dict[str, Any]:
    job = _create_job(req.query)
    background_tasks.add_task(_run_research_job, job["id"], req.query)
    return job


@app.get("/api/research/{job_id}")
async def api_research_status(job_id: str) -> dict[str, Any]:
    job = _get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Research job not found.")
    return job


# ---- Standard chat reply (used by the unified chat when no tool matches) ----


def _chat_prompt(message: str) -> str:
    return (
        "You are Proxima, a calm, practical local AI assistant. Answer the user's message directly. "
        "Use clean Markdown with short paragraphs, lists, and fenced code blocks with a language tag when code helps. "
        "Do not invent sources, links, prices, quotes, or statistics. If you are unsure, say so plainly.\n\n"
        f"User message:\n{message}"
    )


@app.post("/api/chat")
async def api_chat(req: ChatRequest) -> dict[str, Any]:
    try:
        result = await ask_detailed(_chat_prompt(req.message))
    except AIError as exc:
        raise _ai_http_error(exc) from exc
    return {"reply": result.text, "provider": result.provider}
