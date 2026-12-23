"""Art-directed PowerPoint themes, layouts, visuals, transitions, and notes."""
from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

from lxml import etree
from PIL import Image
from pptx import Presentation
from pptx.oxml.ns import qn
from pptx.util import Inches

import pptx_design
import server
from conftest import install_ai


def _rich_deck():
    return {
        "title": "The Future of Urban Mobility",
        "subtitle": "A design-led view of how cities move people",
        "notes": "Open with the question: what would make your daily trip feel effortless?",
        "slides": [
            {
                "layout": "split",
                "title": "Why mobility is changing",
                "bullets": ["Solar: 32% of new buses", "Wind: 48% of new trams", "Hydro: 14% of rail power"],
                "caption": "Clean power is reshaping fleets",
                "notes": "Custom note for the split slide.",
            },
            {
                "layout": "stat",
                "title": "The headline shift",
                "stat": "73%",
                "stat_label": "of new commuters choose shared or active transport when it is reliable",
                "bullets": ["Cost per trip falls with scale", "Congestion peaks flatten"],
            },
            {
                "layout": "timeline",
                "title": "How a trip becomes seamless",
                "steps": ["Plan the route", "Pay once across modes", "Ride with live updates", "Arrive and share feedback"],
                "bullets": ["Each hand-off is a design moment"],
            },
            {
                "layout": "comparison",
                "title": "Comparing the options",
                "headers": ["Factor", "Private car", "Shared transit", "Micro-mobility"],
                "rows": [
                    ["Cost", "High per trip", "Low when dense", "Low per trip"],
                    ["Space", "Inefficient at peak", "Very efficient", "Efficient for short trips"],
                    ["Flexibility", "Door to door", "Fixed routes", "Flexible last mile"],
                    ["Emissions", "Highest", "Lowest", "Very low"],
                ],
                "caption": "Aligned criteria make trade-offs visible.",
                "notes": "Use the table to keep the comparison fair.",
            },
            {
                "layout": "summary",
                "title": "What to remember",
                "takeaways": ["Reliability earns trust", "Integrated payment removes friction", "Streets are a shared design surface"],
                "caption": "Design for people, not vehicles",
            },
        ],
    }


def _legacy_deck():
    return {
        "title": "Solar Basics",
        "subtitle": "How panels work",
        "slides": [
            {"title": f"Idea {i}", "bullets": ["One clear point", "Another clear point"], "notes": ""}
            for i in range(1, 6)
        ],
    }


def _rgb_hex(color) -> str:
    return str(color).upper().lstrip("#")


def _slide_xml(slide) -> str:
    return etree.tostring(slide.element, encoding="unicode")


def _transition_names(prs):
    names = []
    for slide in prs.slides:
        transitions = slide.element.findall(qn("p:transition"))
        assert len(transitions) == 1
        assert len(transitions[0]) >= 1
        names.append(etree.QName(transitions[0][0]).localname)
    return names


def test_curated_themes_are_distinct_and_selectable_by_topic_or_parameter():
    assert pptx_design.THEME_KEYS == ("editorial_light", "midnight_tech", "warm_academic", "minimal_bold")
    themes = list(pptx_design.THEMES.values())
    for field in ("background", "surface", "ink", "muted", "accent"):
        assert len({theme[field] for theme in themes}) == 4, field
    assert len({theme["display_font"] for theme in themes}) == 4
    assert len({theme["body_font"] for theme in themes}) == 4
    for theme in themes:
        for kind in ("display", "body"):
            font = theme["fonts"][kind]
            assert font["name"] == theme[f"{kind}_font"]
            assert len(font["fallback"]) >= 2
            assert theme[f"{kind}_fallback"] == tuple(font["fallback"])

    assert pptx_design.select_theme("Quantum computing and AI") == "midnight_tech"
    assert pptx_design.select_theme("The French Revolution") == "warm_academic"
    assert pptx_design.select_theme("Minimal brand manifesto for a startup") == "minimal_bold"
    assert pptx_design.select_theme("Rocks and minerals") == "editorial_light"
    assert pptx_design.select_theme("Quantum computing", "warm_academic") == "warm_academic"
    assert pptx_design.select_theme("The French Revolution", "midnight-tech") == "midnight_tech"
    assert pptx_design.parse_theme("auto") is None
    assert pptx_design.parse_theme("Editorial Light") == "editorial_light"


def test_legacy_bullet_deck_normalizes_to_varied_non_repeating_layouts():
    deck = server._normalize_deck(_legacy_deck(), "solar basics", 6)
    layouts = [slide.layout for slide in deck.slides]
    assert len(layouts) == 5
    assert all(layout in pptx_design.SPECIAL_LAYOUTS for layout in layouts)
    assert all(left != right for left, right in zip(layouts, layouts[1:]))
    assert layouts[-1] == "summary"

    duplicate = pptx_design.normalize_deck(
        {
            "title": "Repeat test",
            "slides": [
                {"layout": "split", "title": "A", "bullets": ["One", "Two"]},
                {"layout": "split", "title": "B", "bullets": ["One", "Two"]},
                {"layout": "timeline", "title": "C", "steps": ["1", "2", "3"]},
                {"layout": "timeline", "title": "D", "steps": ["1", "2", "3"]},
                {"layout": "summary", "title": "E", "takeaways": ["One", "Two"]},
            ],
        },
        "Repeat test",
        6,
    )
    deduped = [slide.layout for slide in duplicate.slides]
    assert all(left != right for left, right in zip(deduped, deduped[1:]))


def test_sample_pptx_has_all_layouts_visuals_transitions_notes_and_valid_xml(tmp_path):
    raw = pptx_design.build_deck(
        pptx_design.normalize_deck(_rich_deck(), "The Future of Urban Mobility", 6),
        "The Future of Urban Mobility",
        6,
        theme="midnight_tech",
    )
    sample = tmp_path / "proxima-sample-deck.pptx"
    sample.write_bytes(raw)

    # Opens cleanly with python-pptx, zero zip errors, and every XML/rels part parses.
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        assert archive.testzip() is None
        for name in archive.namelist():
            if name.endswith(".xml") or name.endswith(".rels"):
                etree.fromstring(archive.read(name))
    reopened = Presentation(str(sample))
    assert len(reopened.slides) == 6
    assert reopened.slide_width == Inches(13.333)
    assert reopened.slide_height == Inches(7.5)

    assert all(slide.slide_layout.name == "Blank" for slide in reopened.slides)
    assert _transition_names(reopened) == ["fade", "push", "fade", "push", "push", "fade"]
    for slide in reopened.slides:
        notes = slide.notes_slide.notes_text_frame.text.strip()
        assert notes
        root_children = [etree.QName(child).localname for child in slide.element]
        transition_index = root_children.index("transition")
        assert root_children.index("cSld") < root_children.index("clrMapOvr") < transition_index

    assert reopened.slides[1].notes_slide.notes_text_frame.text == "Custom note for the split slide."
    assert reopened.slides[2].notes_slide.notes_text_frame.text  # generated when omitted

    # Background and theme metadata.
    background = _rgb_hex(reopened.slides[0].background.fill.fore_color.rgb)
    assert background == "070B14"
    assert reopened.core_properties.keywords.startswith("Proxima, midnight_tech")

    # Split slide: chart image in an aspect-locked frame plus text cards.
    split_slide = reopened.slides[1]
    split_pics = [shape for shape in split_slide.shapes if shape.shape_type == 13]
    assert len(split_pics) == 1
    split_pic = split_pics[0]
    with Image.open(io.BytesIO(split_pic.image.blob)) as image:
        assert abs((split_pic.width / split_pic.height) - (image.width / image.height)) < 0.01
        assert image.width >= 1000
    split_xml = _slide_xml(split_slide)
    assert 'prst="roundRect"' in split_xml
    assert "Solar: 32% of new buses" in split_xml

    # Stat slide: oversized number 48-64pt.
    stat_slide = reopened.slides[2]
    stat_sizes = []
    for shape in stat_slide.shapes:
        if not shape.has_text_frame:
            continue
        for paragraph in shape.text_frame.paragraphs:
            for run in paragraph.runs:
                if run.text.strip() == "73%":
                    stat_sizes.append(run.font.size.pt)
                    assert run.font.name == "Trebuchet MS"
    assert stat_sizes and all(48 <= size <= 64 for size in stat_sizes)
    assert any(shape.shape_type == 13 for shape in stat_slide.shapes)

    # Timeline slide: rounded cards plus native line connectors with arrowheads.
    timeline_xml = _slide_xml(reopened.slides[3])
    assert timeline_xml.count('prst="roundRect"') >= 4
    assert "<p:cxnSp" in timeline_xml
    assert timeline_xml.count("tailEnd") >= 3
    for step in ("Plan the route", "Pay once across modes", "Ride with live updates", "Arrive and share feedback"):
        assert step in timeline_xml

    # Comparison slide: real table with accent header, alternating fills, and generous padding.
    comparison_slide = reopened.slides[4]
    tables = [shape.table for shape in comparison_slide.shapes if shape.has_table]
    assert len(tables) == 1
    table = tables[0]
    assert len(table.rows) == 5 and len(table.columns) == 4
    assert table.cell(0, 0).text == "Factor"
    assert table.cell(0, 1).text == "Private car"
    assert table.cell(2, 3).text == "Efficient for short trips"
    assert _rgb_hex(table.cell(0, 0).fill.fore_color.rgb) == "39E6D0"
    assert table.cell(1, 0).fill.fore_color.rgb != table.cell(2, 0).fill.fore_color.rgb
    assert table.cell(1, 0).margin_left == Inches(0.16)
    assert table.cell(1, 0).margin_top == Inches(0.07)

    # Summary slide: takeaway cards plus closing visual frame.
    summary_slide = reopened.slides[5]
    summary_xml = _slide_xml(summary_slide)
    assert "Reliability earns trust" in summary_xml
    assert any(shape.shape_type == 13 for shape in summary_slide.shapes)
    assert "Closing frame" in summary_xml or "CLOSING FRAME" in summary_xml


def test_all_four_themes_render_distinct_palettes_and_fonts():
    deck = pptx_design.normalize_deck(_rich_deck(), "The Future of Urban Mobility", 6)
    backgrounds = set()
    for key in pptx_design.THEME_KEYS:
        raw = pptx_design.build_deck(deck, "The Future of Urban Mobility", 6, theme=key)
        prs = Presentation(io.BytesIO(raw))
        theme = pptx_design.THEMES[key]
        bg = _rgb_hex(prs.slides[0].background.fill.fore_color.rgb)
        backgrounds.add(bg)
        assert bg == theme["background"].lstrip("#").upper()
        run_fonts = {
            run.font.name
            for slide in prs.slides
            for shape in slide.shapes
            if shape.has_text_frame
            for paragraph in shape.text_frame.paragraphs
            for run in paragraph.runs
            if run.font.name
        }
        assert theme["display_font"] in run_fonts
        assert theme["body_font"] in run_fonts
        assert _transition_names(prs) and set(_transition_names(prs)) == {"fade", "push"}
        assert all(slide.notes_slide.notes_text_frame.text.strip() for slide in prs.slides)
    assert len(backgrounds) == 4


def test_api_pptx_accepts_theme_parameter_and_returns_theme_metadata(client, monkeypatch):
    install_ai(monkeypatch, (json.dumps(_rich_deck()), "gemini"))
    response = client.post(
        "/api/pptx",
        json={"topic": "The Future of Urban Mobility", "slide_count": 6, "theme": "minimal_bold"},
    )
    assert response.status_code == 200, response.text
    assert response.headers["x-proxima-theme"] == "minimal_bold"
    prs = Presentation(io.BytesIO(response.content))
    assert len(prs.slides) == 6
    assert _rgb_hex(prs.slides[0].background.fill.fore_color.rgb) == "FAFAF7"
    names = _transition_names(prs)
    assert "fade" in names and "push" in names
    assert all(slide.notes_slide.notes_text_frame.text.strip() for slide in prs.slides)

    bad = client.post("/api/pptx", json={"topic": "Rocks", "slide_count": 4, "theme": "neon_vaporwave"})
    assert bad.status_code == 422
    assert "theme must be one of" in bad.text

    auto = client.post("/api/pptx", json={"topic": "Quantum computing", "slide_count": 4, "theme": "auto"})
    assert auto.status_code == 200
    assert auto.headers["x-proxima-theme"] == "midnight_tech"


def test_pptx_chat_params_parse_theme_and_clean_topic():
    plan = server._plan_chat("/pptx midnight tech on solar panels")
    assert plan["route"] == "pptx"
    assert plan["params"]["theme"] == "midnight_tech"
    assert plan["params"]["topic"] == "solar panels"
    plan = server._plan_chat("/pptx water cycle")
    assert plan["params"]["theme"] is None
    assert plan["params"]["topic"] == "water cycle"


def test_visual_generators_and_stock_image_helper_fall_back_gracefully(monkeypatch):
    theme = pptx_design.THEMES["editorial_light"]
    chart = pptx_design._chart_png(
        [
            {"label": "Solar", "value": 32, "display": "32%"},
            {"label": "Wind", "value": 48, "display": "48%"},
            {"label": "Hydro", "value": 14, "display": "14%"},
        ],
        theme,
    )
    process = pptx_design._process_png(["Plan", "Pay", "Ride"], theme)
    hero = pptx_design._hero_graphic_png(theme, "cities", aspect=1.3)
    for raw in (chart, process, hero):
        with Image.open(io.BytesIO(raw)) as image:
            assert image.format == "PNG"
            assert image.width >= 1200

    class FakeResponse:
        def __init__(self, status=200, payload=None, content=b""):
            self.status_code = status
            self._payload = payload or {}
            self.content = content

        def json(self):
            return self._payload

    # Network errors and invalid image bytes return None; the builder uses a generated visual.
    monkeypatch.setattr(pptx_design, "_http_get", lambda *args, **kwargs: FakeResponse(503))
    assert pptx_design.fetch_stock_image("solar panels") is None
    monkeypatch.setenv("UNSPLASH_ACCESS_KEY", "test-key")
    monkeypatch.setattr(
        pptx_design,
        "_http_get",
        lambda *args, **kwargs: FakeResponse(200, {"results": [{"urls": {"regular": "https://example.test/a.jpg"}}]}, b"not-an-image"),
    )
    assert pptx_design.fetch_stock_image("solar panels") is None

    # A valid response yields bytes; a remote image is cropped into the theme frame.
    buffer = io.BytesIO()
    Image.new("RGB", (640, 480), "#336699").save(buffer, format="PNG")
    image_bytes = buffer.getvalue()
    def fake_unsplash(url, **kwargs):
        if "unsplash.com" in url:
            return FakeResponse(200, {"results": [{"urls": {"regular": "https://example.test/a.jpg"}}]})
        return FakeResponse(200, content=image_bytes)

    monkeypatch.setattr(pptx_design, "_http_get", fake_unsplash)
    assert pptx_design.fetch_stock_image("solar panels") == image_bytes

    monkeypatch.delenv("UNSPLASH_ACCESS_KEY", raising=False)
    monkeypatch.setenv("PROXIMA_PPTX_REMOTE_IMAGES", "1")
    monkeypatch.setattr(pptx_design, "fetch_stock_image", lambda *args, **kwargs: image_bytes)
    deck = pptx_design.normalize_deck(
        {
            "title": "Remote image test",
            "slides": [
                {"layout": "split", "title": "A visual section", "bullets": ["One point", "Two points"]},
                {"layout": "summary", "title": "Close", "takeaways": ["One", "Two"]},
            ],
        },
        "Remote image test",
        3,
    )
    raw = pptx_design.build_deck(deck, "Remote image test", 3, theme="warm_academic")
    prs = Presentation(io.BytesIO(raw))
    assert len(prs.slides) == 3
    assert any(shape.shape_type == 13 for slide in prs.slides for shape in slide.shapes)


def test_legacy_and_unstructured_slides_never_invent_fillers_or_fake_tables():
    legacy = server._normalize_deck(_legacy_deck(), "solar basics", 6)
    assert [slide.layout for slide in legacy.slides] == ["split", "stat", "split", "stat", "summary"]
    raw = pptx_design.build_deck(legacy, "solar basics", 6)
    prs = Presentation(io.BytesIO(raw))
    slide_text = "\n".join(
        shape.text_frame.text for slide in prs.slides for shape in slide.shapes if shape.has_text_frame
    )
    for invented in ("Set the context", "Explain the shift", "Land the outcome", "Key point", "Dimension"):
        assert invented not in slide_text
    assert not any(shape.has_table for slide in prs.slides for shape in slide.shapes)

    edge = pptx_design.normalize_deck(
        {
            "title": "Edge deck",
            "slides": [
                {"layout": "timeline", "title": "Two real steps", "steps": ["Collect data", "Publish findings"]},
                {"layout": "comparison", "title": "No table data", "bullets": ["Plain point one", "Plain point two"]},
                {"layout": "summary", "title": "Close", "takeaways": ["Finish strong"]},
            ],
        },
        "Edge deck",
        4,
    )
    assert edge.slides[0].steps == ["Collect data", "Publish findings"]
    assert edge.slides[1].layout in ("split", "stat")
    edge_prs = Presentation(io.BytesIO(pptx_design.build_deck(edge, "Edge deck", 4)))
    assert not any(shape.has_table for slide in edge_prs.slides for shape in slide.shapes)
    edge_text = "\n".join(
        shape.text_frame.text for slide in edge_prs.slides for shape in slide.shapes if shape.has_text_frame
    )
    assert "Explain the shift" not in edge_text


def test_numeric_bullets_and_summary_takeaways_get_embedded_charts():
    numeric = pptx_design.normalize_deck(
        {
            "title": "Energy snapshot",
            "slides": [
                {"title": "Sources", "bullets": ["Solar: 10%", "Wind: 20%"]},
                {"title": "Reach", "bullets": ["Cost: $4", "Reach: 50 million"]},
            ],
        },
        "Energy snapshot",
        3,
    )
    raw = pptx_design.build_deck(numeric, "Energy snapshot", 3)
    prs = Presentation(io.BytesIO(raw))
    picture_counts = [sum(1 for shape in slide.shapes if shape.shape_type == 13) for slide in prs.slides]
    assert picture_counts[1] >= 1 and picture_counts[2] >= 1
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        media = [name for name in archive.namelist() if name.startswith("ppt/media/")]
        assert len(media) >= 2

    summary = pptx_design.normalize_deck(
        {
            "title": "Fact sheet",
            "slides": [
                {
                    "layout": "summary",
                    "title": "Numbers to remember",
                    "takeaways": ["Solar share: 10%", "Wind share: 20%", "Storage fall: 35%"],
                }
            ],
        },
        "Fact sheet",
        2,
    )
    summary_prs = Presentation(io.BytesIO(pptx_design.build_deck(summary, "Fact sheet", 2)))
    assert any(shape.shape_type == 13 for shape in summary_prs.slides[1].shapes)


def test_wikimedia_fetch_and_per_build_image_cache(monkeypatch):
    class FakeResponse:
        def __init__(self, status=200, payload=None, content=b""):
            self.status_code = status
            self._payload = payload or {}
            self.content = content

        def json(self):
            return self._payload

    buffer = io.BytesIO()
    Image.new("RGB", (800, 600), "#224466").save(buffer, format="PNG")
    image_bytes = buffer.getvalue()

    def fake_wikimedia(url, **kwargs):
        if "commons.wikimedia.org" in url:
            return FakeResponse(
                200,
                {
                    "query": {
                        "pages": {
                            "1": {
                                "index": 1,
                                "imageinfo": [
                                    {"mime": "image/svg+xml", "url": "https://upload.wikimedia.org/skip.svg"}
                                ],
                            },
                            "2": {
                                "index": 2,
                                "imageinfo": [
                                    {
                                        "mime": "image/png",
                                        "thumburl": "https://upload.wikimedia.org/wonder.png",
                                    }
                                ],
                            },
                        }
                    }
                },
            )
        return FakeResponse(200, content=image_bytes)

    monkeypatch.delenv("UNSPLASH_ACCESS_KEY", raising=False)
    monkeypatch.delenv("PROXIMA_PPTX_UNSPLASH_KEY", raising=False)
    monkeypatch.setattr(pptx_design, "_http_get", fake_wikimedia)
    assert pptx_design.fetch_stock_image("wonder") == image_bytes

    monkeypatch.setattr(pptx_design, "_http_get", lambda *args, **kwargs: FakeResponse(503))
    assert pptx_design.fetch_stock_image("wonder") is None

    calls = []

    def fake_fetch(topic, theme_key, *, query=None, timeout=4.0):
        calls.append(query)
        return image_bytes

    monkeypatch.setenv("PROXIMA_PPTX_REMOTE_IMAGES", "1")
    monkeypatch.setattr(pptx_design, "fetch_stock_image", fake_fetch)
    rich = pptx_design.normalize_deck(_rich_deck(), "The Future of Urban Mobility", 6)
    raw = pptx_design.build_deck(rich, "The Future of Urban Mobility", 6, theme="editorial_light")
    assert len(calls) == 1
    assert len(Presentation(io.BytesIO(raw)).slides) == 6


def test_skill_documents_themes_layouts_visuals_transitions_and_anti_generic_rules():
    skill_path = Path(__file__).resolve().parents[2] / ".agents" / "skills" / "powerpoint-designer" / "SKILL.md"
    text = skill_path.read_text(encoding="utf-8")
    for required in (
        "editorial_light",
        "midnight_tech",
        "warm_academic",
        "minimal_bold",
        "hero_title",
        "stat",
        "split",
        "timeline",
        "comparison",
        "summary",
        "matplotlib",
        "Wikimedia Commons",
        "Unsplash",
        "aspect-locked",
        "p:transition",
        "fade",
        "push",
        "notes_slide",
        "Never repeat the same layout back-to-back",
        "Zero text-only walls",
    ):
        assert required in text, required
