"""Interactive slide preview and theme builder (local PptxGenJS studio)."""
from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest
from pptx import Presentation

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
DESKTOP_DIR = ROOT / "desktop"

THEME_NAMES = [
    "Minimal Dark",
    "Academic Light",
    "Editorial Warm",
    "Tech Indigo",
    "Forest Clean",
    "High-Contrast Pitch",
]
THEME_ACCENTS = {
    "minimal_dark": "D97757",
    "academic_light": "8C2F39",
    "editorial_warm": "D6431F",
    "tech_indigo": "7C8CFF",
    "forest_clean": "237A4B",
    "high_contrast_pitch": "FFE14D",
}
THEME_BACKGROUNDS = {
    "minimal_dark": "090909",
    "academic_light": "F6F4EE",
    "editorial_warm": "F9F2E7",
    "tech_indigo": "070B1A",
    "forest_clean": "F2F6F0",
    "high_contrast_pitch": "050505",
}


def _node_ready() -> bool:
    return bool(shutil.which("node")) and (DESKTOP_DIR / "node_modules" / "pptxgenjs").is_dir()


def _slide_texts(prs) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for slide in prs.slides:
        texts: list[str] = []
        for shape in slide.shapes:
            if getattr(shape, "has_text_frame", False):
                texts.append(shape.text_frame.text)
            if getattr(shape, "has_table", False):
                for row in shape.table.rows:
                    texts.append(" | ".join(cell.text for cell in row.cells))
        notes = slide.notes_slide.notes_text_frame.text if slide.has_notes_slide else ""
        out.append({"text": "\n".join(texts), "notes": notes})
    return out


def test_pptx_studio_module_contract():
    local = (WEB / "js" / "local-pptx.js").read_text(encoding="utf-8")
    studio = (WEB / "js" / "pptx-studio.js").read_text(encoding="utf-8")
    for marker in (
        "export const PPTX_THEMES",
        "export const PPTX_THEME_LIST",
        "export const PPTX_STUDIO_FORMAT",
        "export const PPTX_SLIDE_LAYOUTS",
        "export function deckToEditorModel",
        "export function normalizeEditorDeck",
        "export async function buildEditedPptxBlob",
        "export async function exportEditedPptxFile",
        "isStudioDeck(input)",
        "PPTX_LEGACY_THEME_KEYS",
        "proxima:",
        "editorial_light:",
        "midnight_tech:",
        "warm_academic:",
        "minimal_bold:",
        "buildEditedBlob",
        "exportEditedFile",
    ):
        assert marker in local, marker
    for name in THEME_NAMES:
        assert f'name: "{name}"' in local, name
    assert "fetch(" not in local
    assert "localhost" not in local

    for marker in (
        "export function createPptxStudio",
        "export default createPptxStudio",
        "Interactive Slide Preview",
        "LOCAL · PPTXGENJS · SLIDE STUDIO",
        "PPTX_THEME_LIST",
        "normalizeEditorDeck",
        "buildPptxBlob",
        "exportPptxFile",
        'data-field="title"',
        'data-field="bullets"',
        'data-field="notes"',
        "Speaker notes",
        "Add slide",
        "Delete slide",
        'draggable="true"',
        "dragstart",
        "dragover",
        "drop",
        "pointerdown",
        "dragend",
        "aria-pressed",
        "data-theme",
        "prefers-reduced-motion",
        "ResizeObserver",
        "onModelChange",
        "Download .pptx",
        "window.PptxGenJS",
    ):
        assert marker in studio, marker
    assert "fetch(" not in studio
    assert "localhost" not in studio


def test_pptx_studio_host_wiring():
    web = (WEB / "index.html").read_text(encoding="utf-8")
    sw = (WEB / "sw.js").read_text(encoding="utf-8")
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    main_js = (DESKTOP_DIR / "src" / "main.js").read_text(encoding="utf-8")
    desktop_html = (DESKTOP_DIR / "index.html").read_text(encoding="utf-8")

    for marker in (
        "'/js/pptx-studio.js'",
        "function loadPptxStudioModule",
        "import('/js/pptx-studio.js')",
        "function buildPptxLocalExport",
        "createPptxStudio(mount",
        "exportPptxFile(window.PptxGenJS",
        "showHeader: false",
        "Slide count",
        "Theme",
        "pptx-studio-mount",
        "disposePptxStudioControllersIn",
        "pptxStudioDrafts",
        "onModelChange: function",
        "Preview, edit, and export the .pptx in Slide Studio below.",
        "isDirectPptx",
    ):
        assert marker in web, marker
    assert "'/js/pptx-studio.js'" in sw
    assert "var CACHE = 'proxima-v9';" in sw
    assert "node --input-type=module --check < web/js/pptx-studio.js" in ci

    for marker in (
        '../../web/js/pptx-studio.js',
        "createPptxStudio(host",
        "getPptxGenJS: loadPptxGenJS",
        "showHeader: false",
        "showExport: false",
        "onExport: async (model, opts)",
        "buildChatPptxCard",
        "renderPptxLocalResult",
        "buildLocalPptxDeck",
        "fetchHostPptxOutline",
        "HOST_PPTX_THEME_KEYS",
        "Slide count",
        "Theme",
        "Preview ready",
        "chatPptxControllers",
        "chatPptxDrafts",
        "onModelChange(model)",
        "pptxStudioKey",
        "if (/\\.pptx$/i.test(artifact.name)) return;",
    ):
        assert marker in main_js, marker
    for value, name in zip(
        ("minimal_dark", "academic_light", "editorial_warm", "tech_indigo", "forest_clean", "high_contrast_pitch"),
        THEME_NAMES,
    ):
        assert f'<option value="{value}">{name}</option>' in desktop_html, (value, name)
    for legacy_value in ("proxima", "editorial_light", "midnight_tech", "warm_academic", "minimal_bold"):
        assert f'<option value="{legacy_value}">' not in desktop_html, legacy_value


@pytest.mark.skipif(not _node_ready(), reason="Node and desktop npm dependencies are needed for studio smoke tests")
def test_node_pptx_studio_edits_reorders_themes_and_exports(tmp_path):
    script = r"""
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import PptxGenJS from "pptxgenjs";
const mod = await import(pathToFileURL(process.argv[1]).href);
const outDir = process.argv[2];

const expectedNames = ["Minimal Dark", "Academic Light", "Editorial Warm", "Tech Indigo", "Forest Clean", "High-Contrast Pitch"];
const names = mod.PPTX_THEME_LIST.map((theme) => theme.name);
if (JSON.stringify(names) !== JSON.stringify(expectedNames)) throw new Error("theme names mismatch: " + names.join(","));
if (Object.keys(mod.PPTX_THEMES).length !== 6) throw new Error("expected exactly six curated themes");
for (const [legacy, expectedKey] of [
  ["proxima", "minimal_dark"],
  ["Editorial Light", "editorial_warm"],
  ["midnight_tech", "tech_indigo"],
  ["warm_academic", "academic_light"],
  ["minimal_bold", "high_contrast_pitch"],
  ["High-Contrast Pitch", "high_contrast_pitch"],
]) {
  const key = mod.resolvePptxThemeKey(legacy);
  if (key !== expectedKey) throw new Error(legacy + " resolved to " + key + " instead of " + expectedKey);
}

const input = {
  title: "Studio Deck",
  subtitle: "Preview and export check",
  slides: [
    { layout: "section", kicker: "01 · Start", title: "Opening", bullets: ["Agenda line"], notes: "Section note" },
    { title: "Core Ideas", bullets: ["Old one", "Old two"], notes: "Old note" },
    { layout: "table", title: "Compare", headers: ["Option", "Speed"], rows: [["Local", "Fast"]], notes: "Table note" },
    { layout: "timeline", title: "Steps", steps: ["One", "Two"], notes: "Timeline note" },
    { layout: "stat", title: "Big number", stat: "87%", statLabel: "ready", bullets: ["Stat point"], notes: "Stat note" },
    { layout: "summary", title: "Close", takeaways: ["Keep it local"], notes: "Close note" },
  ],
};
const model = mod.deckToEditorModel(input, { topic: "Studio Deck", theme: "editorial_light" });
if (model.format !== mod.PPTX_STUDIO_FORMAT) throw new Error("missing studio format flag");
if (model.theme !== "editorial_warm") throw new Error("legacy theme did not map: " + model.theme);
if (model.slides.length !== 7 || model.slides[0].layout !== "title") throw new Error("cover slide missing");
const cover = model.slides[0];
const ideas = model.slides.find((slide) => slide.title === "Core Ideas");
const table = model.slides.find((slide) => slide.layout === "table");
const timeline = model.slides.find((slide) => slide.layout === "timeline");
const summary = model.slides.find((slide) => slide.layout === "summary");
const stat = model.slides.find((slide) => slide.layout === "stat");
if (!cover || !ideas || !table || !timeline || !summary || !stat) throw new Error("layout fixture missing");
if (table.bullets.join("|") !== "Local | Fast") throw new Error("table rows not editable as bullets: " + JSON.stringify(table.bullets));
if (timeline.bullets.join("|") !== "One|Two") throw new Error("timeline steps not editable as bullets: " + JSON.stringify(timeline.bullets));
if (summary.bullets.join("|") !== "Keep it local") throw new Error("summary takeaways not editable as bullets: " + JSON.stringify(summary.bullets));

cover.title = "Edited cover title";
cover.subtitle = "Edited cover subtitle";
cover.notes = "Cover speaker notes edited.";
ideas.title = "Edited core ideas";
ideas.bullets = ["Edited bullet A", "Edited bullet B"];
ideas.notes = "Edited speaker notes for studio export.";
table.headers = ["Choice", "Pace"];
table.bullets = ["Local | Fast", "Host | Shared"];
timeline.bullets = ["Step one edited", "Step two edited"];
summary.bullets = ["Edited takeaway one", "Edited takeaway two"];

// Reorder: summary first, cover second, add a new slide third, delete the stat slide.
const editedOrder = [summary, cover, ...model.slides.filter((slide) => ![summary, cover, stat].includes(slide))];
editedOrder.splice(2, 0, { layout: "bullets", title: "Added slide", bullets: ["Fresh point"], notes: "Added slide notes" });
const edited = { ...model, theme: "forest_clean", slides: editedOrder };
const res = await mod.buildPptxBlob(PptxGenJS, edited, { fileName: "studio-edited.pptx" });
if (res.slideCount !== 7) throw new Error("expected 7 slides, got " + res.slideCount);
if (res.theme.key !== "forest_clean") throw new Error("theme export mismatch: " + res.theme.key);
if (res.deck.slides[0].layout !== "summary" || res.deck.slides[1].layout !== "title" || res.deck.slides[2].title !== "Added slide") {
  throw new Error("reordered deck layout mismatch: " + res.deck.slides.map((slide) => slide.layout + ":" + slide.title).join(", "));
}
writeFileSync(outDir + "/studio-edited.pptx", new Uint8Array(await res.blob.arrayBuffer()));

// Edited cover notes + empty notes export; alias uses the same studio path.
const solo = mod.deckToEditorModel({ title: "Cover notes", slides: [{ title: "One", bullets: ["x"], notes: "y" }] }, { topic: "Cover notes" });
solo.slides[0].notes = "Cover only note.";
solo.slides[1].notes = "";
const res2 = await mod.buildEditedPptxBlob(PptxGenJS, solo, { fileName: "cover-notes.pptx" });
if (res2.slideCount !== 2) throw new Error("cover-notes slide count " + res2.slideCount);
writeFileSync(outDir + "/cover-notes.pptx", new Uint8Array(await res2.blob.arrayBuffer()));

// One deck for every curated theme so the test can confirm real exported colors.
for (const theme of mod.PPTX_THEME_LIST) {
  const themed = mod.deckToEditorModel(
    { title: "Theme " + theme.name, slides: [{ title: "Theme test", bullets: ["Point one"], notes: "Theme note" }] },
    { topic: "Theme test", theme: theme.key },
  );
  const built = await mod.buildPptxBlob(PptxGenJS, themed, { fileName: "theme-" + theme.key + ".pptx" });
  if (built.theme.key !== theme.key) throw new Error("theme key mismatch: " + theme.key);
  writeFileSync(outDir + "/theme-" + theme.key + ".pptx", new Uint8Array(await built.blob.arrayBuffer()));
}

// Markdown input also opens as an editable slide model.
const md = mod.deckToEditorModel("# Markdown Deck\n## First\n- Alpha\n- Beta\nNotes: Markdown note\n## Second\n- Gamma", { topic: "Markdown Deck" });
if (md.slides.length !== 3 || !md.slides[1].bullets.includes("Alpha") || md.slides[2].title !== "Second") {
  throw new Error("markdown editor model failed");
}

// Rich Python deck fields: quote-only stat slides keep their quote and attribution.
const quoteModel = mod.deckToEditorModel({
  title: "Quote Deck",
  slides: [{ layout: "stat", title: "One idea", quote: "Less is more", attribution: "Mies van der Rohe", bullets: ["Keep the detail honest"], notes: "Quote note" }],
}, { topic: "Quote Deck" });
const quoteSlide = quoteModel.slides.find((slide) => slide.layout === "stat");
if (!quoteSlide || quoteSlide.stat !== "Less is more" || quoteSlide.statLabel !== "Mies van der Rohe") {
  throw new Error("quote-only stat slide was dropped: " + JSON.stringify(quoteSlide));
}
if (quoteSlide.bullets.join("|") !== "Keep the detail honest") throw new Error("quote slide bullets were dropped");
const quoteBuilt = await mod.buildPptxBlob(PptxGenJS, quoteModel, { fileName: "quote-deck.pptx" });
writeFileSync(outDir + "/quote-deck.pptx", new Uint8Array(await quoteBuilt.blob.arrayBuffer()));
"""
    outdir = tmp_path / "studio"
    outdir.mkdir()
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", script, str(WEB / "js" / "local-pptx.js"), str(outdir)],
        cwd=DESKTOP_DIR,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert proc.returncode == 0, proc.stderr or proc.stdout

    prs = Presentation(str(outdir / "studio-edited.pptx"))
    slides = _slide_texts(prs)
    assert len(prs.slides) == 7
    assert "Close" in slides[0]["text"] and "Edited takeaway one" in slides[0]["text"] and "Edited takeaway two" in slides[0]["text"]
    assert slides[0]["notes"] == "Close note"
    assert "Edited cover title" in slides[1]["text"] and "Edited cover subtitle" in slides[1]["text"]
    assert slides[1]["notes"] == "Cover speaker notes edited."
    assert "Added slide" in slides[2]["text"] and "Fresh point" in slides[2]["text"]
    assert slides[2]["notes"] == "Added slide notes"
    assert "Opening" in slides[3]["text"] and "Agenda line" in slides[3]["text"]
    assert "Edited core ideas" in slides[4]["text"] and "Edited bullet A" in slides[4]["text"] and "Edited bullet B" in slides[4]["text"]
    assert slides[4]["notes"] == "Edited speaker notes for studio export."
    assert "Compare" in slides[5]["text"] and "Choice" in slides[5]["text"] and "Pace" in slides[5]["text"] and "Host | Shared" in slides[5]["text"]
    assert "Steps" in slides[6]["text"] and "Step one edited" in slides[6]["text"] and "Step two edited" in slides[6]["text"]
    assert all("Big number" not in slide["text"] for slide in slides), "deleted stat slide still present"

    solo = Presentation(str(outdir / "cover-notes.pptx"))
    solo_slides = _slide_texts(solo)
    assert len(solo.slides) == 2
    assert solo_slides[0]["notes"] == "Cover only note."
    assert solo_slides[1]["notes"] == ""

    quote = Presentation(str(outdir / "quote-deck.pptx"))
    quote_slides = _slide_texts(quote)
    assert len(quote.slides) == 2
    assert "Less is more" in quote_slides[1]["text"] and "Mies van der Rohe" in quote_slides[1]["text"]
    assert "Keep the detail honest" in quote_slides[1]["text"]
    assert quote_slides[1]["notes"] == "Quote note"
    assert "1 / 3" not in quote_slides[1]["text"]

    for theme_key, accent in THEME_ACCENTS.items():
        theme_path = outdir / f"theme-{theme_key}.pptx"
        themed = Presentation(str(theme_path))
        assert len(themed.slides) == 2, theme_key
        import zipfile

        with zipfile.ZipFile(theme_path) as archive:
            assert archive.testzip() is None
            xml = "".join(
                archive.read(name).decode("utf-8", "ignore")
                for name in archive.namelist()
                if (name.startswith("ppt/slides/slide") or name.startswith("ppt/slideMasters/")) and name.endswith(".xml")
            ).upper()
        assert accent in xml, f"{theme_key} accent {accent} missing"
        assert THEME_BACKGROUNDS[theme_key] in xml, f"{theme_key} background missing"
