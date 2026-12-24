"""STEM & Technical Document Renderer: KaTeX math, Mermaid diagrams, and JSON charts."""
from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
VENDOR = WEB / "vendor"


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_stem_vendor_assets_are_bundled_and_served_locally(client):
    katex_dir = VENDOR / "katex"
    mermaid_js = VENDOR / "mermaid" / "mermaid.min.js"
    chart_js = VENDOR / "chartjs" / "chart.umd.min.js"
    fonts = sorted((katex_dir / "fonts").glob("*.woff2"))

    assert "0.19.1" in _read(katex_dir / "katex.min.js")
    assert "KaTeX_AMS" in _read(katex_dir / "katex.min.css")
    assert len(fonts) >= 20, "KaTeX needs its bundled WOFF2 font set"
    assert "Chart.js v4.6.3" in _read(chart_js)
    mermaid_text = _read(mermaid_js)
    assert "13.0.0" in mermaid_text and "mermaid" in mermaid_text
    assert mermaid_js.stat().st_size > 1_000_000

    katex_js = client.get("/vendor/katex/katex.min.js")
    assert katex_js.status_code == 200
    assert "javascript" in katex_js.headers["content-type"]
    katex_css = client.get("/vendor/katex/katex.min.css")
    assert katex_css.status_code == 200
    assert katex_css.headers["content-type"].startswith("text/css")
    font = client.get("/vendor/katex/fonts/KaTeX_Main-Regular.woff2")
    assert font.status_code == 200
    assert font.headers["content-type"] == "font/woff2"
    assert len(font.content) > 1000

    for path, needle in (
        ("/vendor/mermaid/mermaid.min.js", "mermaid"),
        ("/vendor/chartjs/chart.umd.min.js", "Chart.js"),
    ):
        response = client.get(path)
        assert response.status_code == 200, path
        assert "javascript" in response.headers["content-type"]
        assert needle in response.text

    for blocked in (
        "/vendor/katex/LICENSE",
        "/vendor/katex/%2e%2e%2Fmermaid%2Fmermaid.min.js",
        "/vendor/katex/fonts/KaTeX_Main-Regular.woff",
        "/vendor/katex/fonts/..%2F..%2Fserver.py",
        "/vendor/mermaid/package.json",
        "/vendor/chartjs/LICENSE.md",
    ):
        assert client.get(blocked).status_code == 404, blocked


def test_web_renderer_static_contract_for_math_mermaid_and_charts():
    html = _read(WEB / "index.html")
    module = _read(WEB / "js" / "stem-renderer.js")
    sw = _read(WEB / "sw.js")
    server = _read(ROOT / "backend" / "server.py")

    for marker in (
        "STEM & Technical Document Renderer",
        "function stemMathInlineHtml(tex, display)",
        "function matchDisplayMath(lines, start)",
        "function buildDisplayMathBlock(tex)",
        "function stemLooksLikeChartJson(code)",
        "function buildMermaidBlockPlaceholder(code)",
        "function buildChartBlockPlaceholder(code, lang)",
        "function loadStemRendererModule()",
        "import('/js/stem-renderer.js')",
        "function enhanceStemContainer(container)",
        "onMermaidReady: function (block, source)",
        'workbenchButton.setAttribute(\'data-stem-action\', \'workbench\')',
        "data-stem-math",
        "data-stem-diagram",
        "data-stem-chart",
        "lang === 'mermaid'",
        "lang === 'chart' || lang === 'chartjs' || lang === 'chart.js' || lang === 'chart-json'",
        "lang === 'json' && stemLooksLikeChartJson(fenceCode)",
        "enhanceStemContainer(container);",
        ".stem-zoom-overlay{",
        ".stem-chart-canvas{",
        ".stem-mermaid-stage{",
        ".stem-fallback-note{",
        ".katex-display{",
        ".stem-zoom-overlay{padding:0}",
    ):
        assert marker in html, marker

    for marker in (
        "export function enhanceStemTree(root, options)",
        "export function detectMermaidKind(source)",
        "export function normalizeChartSpec(input)",
        "export function parseChartJson(text)",
        "export function chartsToCsv(input)",
        "export function looksLikeChartJson(text)",
        "katex.renderToString(tex",
        "throwOnError: true",
        "trust: false",
        "displayMode: displayMode",
        "/vendor/katex/katex.min.js",
        "/vendor/katex/katex.min.css",
        "/vendor/mermaid/mermaid.min.js",
        "/vendor/chartjs/chart.umd.min.js",
        "securityLevel: 'strict'",
        "suppressErrorRendering: true",
        "mermaid.parse(source, { suppressErrors: true })",
        "appendChild(stage)",
        "Copy SVG",
        "Download PNG",
        "Export CSV",
        "Zoom",
        "data-stem-zoom-action",
        "openMermaidZoom",
        "closeMermaidZoom",
        "canvas.toBlob",
        "svgToPngBlob",
        "tooltip: {",
        "interaction: isPie ? { intersect: true, mode: 'nearest' } : { intersect: false, mode: 'index' }",
        "type: chartType",
        "formatChartValue",
        "new ChartCtor(canvas, buildChartConfig(spec, theme))",
        "showFallback(block",
        "stem-fallback-note",
        "data-stem-state",
        "'fallback'",
        "chartsToCsv(current)",
        "text/csv;charset=utf-8",
        "prefers-reduced-motion",
        "prefersReducedMotion()",
        "mermaidBlocks.add(block)",
        "chartBlocks.add(block)",
        "refreshStemTheme",
        "state.callbacks.onMermaidReady(block, source)",
        "block.__stemChart.chart.destroy()",
        "if (event.target === overlay) closeMermaidZoom()",
        "setZoomBackgroundInert(true)",
        "setZoomBackgroundInert(false)",
        "document.addEventListener('focusin', onZoomFocusIn, true)",
        "data:image/svg+xml;charset=utf-8,"
    ):
        assert marker in module, marker

    for path in (
        "'/js/stem-renderer.js'",
        "'/vendor/katex/katex.min.css'",
        "'/vendor/katex/katex.min.js'",
        "'/vendor/katex/fonts/KaTeX_Main-Regular.woff2'",
        "'/vendor/mermaid/mermaid.min.js'",
        "'/vendor/chartjs/chart.umd.min.js'",
    ):
        assert path in sw, path
    assert "var CACHE = 'proxima-v9';" in sw

    for marker in (
        '@app.get("/vendor/katex/fonts/{filename}"',
        '@app.get("/vendor/katex/{filename}"',
        '@app.get("/vendor/mermaid/mermaid.min.js"',
        '@app.get("/vendor/chartjs/chart.umd.min.js"',
    ):
        assert marker in server, marker


def test_stem_chart_and_mermaid_helpers_run_in_node():
    if not shutil.which("node"):
        return
    script = r"""
import assert from "node:assert/strict";
const mod = await import(process.argv[1]);

const bar = mod.normalizeChartSpec({ type: "bar", title: "Energy mix", labels: ["Solar", "Wind", "Hydro"], values: [42, 31, 27] });
assert.equal(bar.ok, true);
assert.equal(bar.spec.type, "bar");
assert.equal(bar.spec.title, "Energy mix");
assert.deepEqual(bar.spec.labels, ["Solar", "Wind", "Hydro"]);
assert.deepEqual(bar.spec.datasets[0].values, [42, 31, 27]);
assert.equal(mod.chartsToCsv(bar.spec).split("\n")[0], "Label,Value");

const line = mod.parseChartJson(JSON.stringify({
  type: "line",
  title: "Growth, quarterly",
  labels: ["Q1", "Q2", "Q3"],
  series: [
    { name: "Users", values: [120, 180, 260] },
    { name: "Revenue", values: [8.5, 12.25, 19] }
  ]
}));
assert.equal(line.ok, true);
assert.deepEqual(line.spec.datasets.map((d) => d.label), ["Users", "Revenue"]);
assert.equal(line.spec.datasets[0].values.length, 3);
const csv = mod.chartsToCsv(line.spec);
assert.equal(csv.split("\n")[0], "Label,Users,Revenue");
assert.equal(csv.split("\n")[1], "Q1,120,8.5");
assert.equal(csv.split("\n")[3], "Q3,260,19");
assert.ok(csv.endsWith("\n"));

const area = mod.normalizeChartSpec({ type: "area", data: { labels: ["Mon", "Tue"], datasets: [{ label: "GB", data: [4, null, 9] }] } });
assert.equal(area.ok, true);
assert.deepEqual(area.spec.datasets[0].values, [4, null, 9]);
assert.equal(mod.chartsToCsv(area.spec), "Label,GB\nMon,4\nTue,\nItem 3,9\n");

const pie = mod.normalizeChartSpec({ chart: { type: "pie", title: "Share", labels: ["A", "B"], values: [60, 40] } });
assert.equal(pie.ok, true);
assert.deepEqual(mod.chartsToCsv(pie.spec), "Label,Value\nA,60\nB,40\n");
// Raw spec objects and wrapped results normalize before CSV export; cells escape quotes and commas.
assert.equal(mod.chartsToCsv({ labels: ["A,B"], datasets: [{ label: 'C"D', data: [1] }] }), 'Label,"C""D"\n"A,B",1\n');
assert.equal(mod.chartsToCsv({ ok: true, spec: bar.spec }).split("\n")[0], "Label,Value");

assert.equal(mod.normalizeChartSpec({ type: "bar", labels: ["A"], values: [] }).ok, false);
assert.equal(mod.normalizeChartSpec({ type: "radar", labels: ["A"], values: [1] }).ok, false);
assert.equal(mod.normalizeChartSpec({ type: "pie", labels: ["A", "B"], values: [2, -1] }).ok, false);
assert.equal(mod.normalizeChartSpec({ type: "bar", labels: ["A"], values: ["oops"] }).ok, false);
assert.equal(mod.parseChartJson("{bad json").ok, false);
assert.match(mod.parseChartJson("{bad json").error, /Invalid chart JSON/);

assert.deepEqual(mod.detectMermaidKind("flowchart TD\n  A --> B"), { key: "flowchart", label: "Flowchart" });
assert.deepEqual(mod.detectMermaidKind("sequenceDiagram\n  A->>B: hi"), { key: "sequence", label: "Sequence diagram" });
assert.deepEqual(mod.detectMermaidKind("erDiagram\n  CUSTOMER ||--o{ ORDER : places"), { key: "er", label: "ER diagram" });
assert.deepEqual(mod.detectMermaidKind("---\ntitle: Release\n---\ntimeline\n  2024 : Alpha"), { key: "timeline", label: "Timeline" });
assert.deepEqual(mod.detectMermaidKind("classDiagram\n  A <|-- B"), { key: "class", label: "Class diagram" });

assert.equal(mod.looksLikeChartJson('{"type":"bar","labels":["A"],"values":[1,2]}'), true);
assert.equal(mod.looksLikeChartJson('{"type":"pie","data":{"labels":["A"],"datasets":[{"data":[1]}]}}'), true);
assert.equal(mod.looksLikeChartJson('{"name":"just config","port":8080}'), false);
assert.equal(mod.looksLikeChartJson("not json"), false);
console.log("STEM-HELPERS-OK");
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", script, (WEB / "js" / "stem-renderer.js").as_uri()],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr or proc.stdout
    assert "STEM-HELPERS-OK" in proc.stdout


def test_stem_renderer_is_wired_into_every_markdown_surface_and_ci():
    html = _read(WEB / "index.html")
    ci = _read(ROOT / ".github" / "workflows" / "ci.yml")
    readme = _read(ROOT / "README.md")

    assert "node --input-type=module --check < web/js/stem-renderer.js" in ci
    assert "KaTeX 0.19.1" in readme and "Mermaid 13.0.0" in readme and "Chart.js 4.6.3" in readme
    assert "### STEM block quick reference (Web)" in readme
    assert "Multi-series charts can use `series` or `datasets`" in readme
    # renderMarkdownInto is the single entry point shared by chat, research, study, flashcards, and artifacts.
    assert html.count("renderMarkdownInto(") >= 8
    assert "enhanceStemContainer(container);" in html
    # Fallbacks stay local: no network fetch is used by the renderer module or its loader.
    module = _read(WEB / "js" / "stem-renderer.js")
    assert "fetch(" not in module
    assert "https://" not in module
    assert "http://" not in module.replace("http://www.w3.org/2000/svg", "")
    # Inline math must not eat code spans or currency; code is stashed first and escaped dollars are held.
    start = html.index("function renderInline(text) {")
    block = html[start:start + 2600]
    assert "source.replace(/`([^`\\n]+)`/g" in block
    assert "source = source.replace(/\\\\\\$/g" in block
    assert "stemMathInlineHtml(tex, false)" in block
    assert block.index("source.replace(/`([^`\\n]+)`/g") < block.index("stemMathInlineHtml(tex, false)")
