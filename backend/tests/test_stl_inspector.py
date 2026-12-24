"""Interactive 3D viewer and 3D printing checker: geometry engine, UI, and desktop wiring."""
from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
DESKTOP = ROOT / "desktop"
INSPECTOR = WEB / "js" / "stl-inspector.js"


def web_html() -> str:
    return (WEB / "index.html").read_text(encoding="utf-8")


def desktop_js() -> str:
    return (DESKTOP / "src" / "main.js").read_text(encoding="utf-8")


def test_stl_inspector_module_contract_and_static_route(client):
    source = INSPECTOR.read_text(encoding="utf-8")
    for marker in (
        "export const PRINT_CHECK_LIMITS",
        "export function parseStl",
        "export function analyzeStl",
        "export function resolveScale",
        "export function transformAnalysis",
        "export function exportBinaryStl",
        "thinWallMm: 0.8",
        "bedToleranceMm: 0.5",
        "raySampleBudget: 4000000",
        'status: !estimated ? "not-estimated" : minWallMm < limits.thinWallMm ? "thin" : "ok"',
        "function estimateMinWall",
        "bed-offset",
        "floating-parts",
        "thin-wall",
        "open-mesh",
        "non-manifold",
        "Ungrounded floating parts",
        "Thin wall",
        "centerOnBuildPlate",
    ):
        assert marker in source, marker
    assert "fetch(" not in source
    assert "localhost" not in source
    assert "formatMetric" not in source
    # Wall thickness must never fall back to the bounding-box minimum or skip sampling silently.
    assert "bboxMin" not in source
    assert "raySampleMaxTriangles" not in source
    assert "not-estimated" in source

    response = client.get("/js/stl-inspector.js")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/javascript")
    assert "no-cache" in response.headers.get("cache-control", "")
    assert "export function analyzeStl" in response.text

    sw = (WEB / "sw.js").read_text(encoding="utf-8")
    assert "var CACHE = 'proxima-v9';" in sw
    assert "  '/js/stl-inspector.js',\n" in sw

    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "0.01×–100× the original height" in readme
    assert "0.1–2000 mm" not in readme
    assert "Not estimated" in readme
    ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert "node --input-type=module --check < web/js/stl-inspector.js" in ci


def test_web_cad_card_and_artifact_panel_have_viewer_checker_controls():
    html = web_html()
    for token in (
        "Interactive 3D Viewer & 3D Printing Checker",
        "var CAD_APPEARANCES = [",
        "name: 'Clay'",
        "name: 'Metal'",
        "name: 'Matte'",
        'class="cad-material-label">Material: Clay',
        "cycleAppearance: cycleAppearance",
        "applyAppearance(appearanceIndex, true)",
        "function applyModelTransform(options, silent)",
        "'cad-checker'",
        "'cad-stats'",
        "'cad-warnings'",
        "addCadStat('Bounding box')",
        "addCadStat('Estimated volume')",
        "addCadStat('Triangles')",
        "addCadStat('Min wall')",
        "' cm³'",
        "Scale Model",
        "Center on Build Plate",
        "Export .stl",
        "loadStlInspectorModule()",
        "import('/js/stl-inspector.js')",
        "function hydrateChecker(bytes)",
        "analysis = mod.analyzeStl(bytes);",
        "inspectorModule.transformAnalysis(",
        "inspectorModule.resolveScale(",
        "inspectorModule.exportBinaryStl(",
        "saveBlob(new Blob([bytes], { type: 'model/stl' }), fileName)",
        "setCheckerStatus(",
        "var wallEstimated = !!(analysis.wallCheck && analysis.wallCheck.estimated);",
        "wallEstimated ? '≈ ' + cadMetric(analysis.minWallMm, 2) + ' mm' : 'Not estimated'",
        "Wall thickness was not estimated for this mesh.",
        "scaleInput.min = String(Number((baseHeight * scaleLimits.minScale).toPrecision(6)));",
        "scaleInput.max = String(Number((baseHeight * scaleLimits.maxScale).toPrecision(6)));",
        "onModelBytes: hydrateChecker",
        "buildCadFileCard(synthetic, [artifact], { stl: artifact, scad: null })",
        "function renderArtifactCadPreview(artifact)",
        "'artifact-cad-preview'",
        "'stl:' + artifact.id + ':' + artifact.url",
        "disposeCadViewersIn(artCadPreviewEl);",
        ".artifact-cad-preview .cad-embedded-card .cad-actions,",
        ".artifact-cad-preview .cad-embedded-card .cad-stats{grid-template-columns:repeat(2,minmax(0,1fr))}",
        "document.addEventListener('visibilitychange', visibilityHandler);",
        "new IntersectionObserver(function (entries)",
        "function pauseAnimation()",
        "function resumeAnimation()",
        "if (isHidden()) { renderDirty = true; return; }",
        "renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));",
    ):
        assert token in html, token
    # Existing orbit, pan, wireframe, grid, shadow and reduced-motion hooks stay intact.
    for token in (
        "new OrbitControls(camera, canvas)",
        "controls.screenSpacePanning = true;",
        "new THREE.GridHelper(",
        "new THREE.ShadowMaterial(",
        "material.wireframe = wireframe",
        "wireBtn.setAttribute('aria-pressed', wireframe ? 'true' : 'false')",
        "Drag to orbit · Right-drag or arrow keys to pan · Scroll to zoom",
    ):
        assert token in html, token


def test_desktop_cad_cards_have_viewer_checker_and_hidden_pause():
    js = desktop_js()
    html = (DESKTOP / "index.html").read_text(encoding="utf-8")
    css = (DESKTOP / "src" / "styles.css").read_text(encoding="utf-8")
    for marker in (
        '} from "../../web/js/stl-inspector.js";',
        "PRINT_CHECK_LIMITS,",
        "analyzeStl,",
        "exportBinaryStl,",
        "resolveScale,",
        "transformAnalysis,",
        "const DESKTOP_STL_APPEARANCES = [",
        'name: "Clay"',
        'name: "Metal"',
        'name: "Matte"',
        "cycleAppearance() {",
        "applyModelTransform,",
        "controls.listenToKeyEvents(renderer.domElement)",
        "renderer.domElement.tabIndex = 0;",
        "function attachStlChecker(host, bytes, options = {})",
        '"Interactive 3D Viewer & 3D Printing Checker"',
        'addStat("Bounding box")',
        'addStat("Estimated volume")',
        'addStat("Triangles")',
        'addStat("Min wall")',
        "const wallEstimated = Boolean(analysis.wallCheck && analysis.wallCheck.estimated);",
        'wallEstimated ? `≈ ${stlMetric(analysis.minWallMm)} mm` : "Not estimated"',
        "Wall thickness was not estimated for this mesh.",
        "scaleInput.min = String(Number((baseHeight * PRINT_CHECK_LIMITS.minScale).toPrecision(6)));",
        "scaleInput.max = String(Number((baseHeight * PRINT_CHECK_LIMITS.maxScale).toPrecision(6)));",
        "Scale Model",
        "Center on Build Plate",
        "Export .stl",
        "transformAnalysis(baseAnalysis, next)",
        "resolveScale(baseAnalysis, scaleUnit.value, scaleInput.value)",
        "exportBinaryStl(baseBytes, transform)",
        "Math.min(window.devicePixelRatio || 1, 2)",
        'document.addEventListener("visibilitychange", visibilityHandler)',
        "new IntersectionObserver(",
        "controls.enablePan = true",
        "controls.screenSpacePanning = true",
        "mountModelChecker(bytes",
        "attachStlChecker(checkerHost, bytes",
        "viewer: null,",
        "LOCAL · STL artifact",
        "parseStlBytes(bytes)",
        "Material: Clay",
    ):
        assert marker in js, marker
    for marker in (
        'id="model-viewer-material"',
        'id="model-checker"',
        "Material: Clay",
        "Switch lighting and material",
    ):
        assert marker in html, marker
    for marker in (
        ".stl-checker",
        ".stl-stats",
        ".stl-warnings",
        ".stl-print-controls",
    ):
        assert marker in css, marker


@pytest.mark.skipif(shutil.which("node") is None, reason="Node is needed to run the STL inspector tests")
def test_stl_inspector_geometry_volume_printability_and_export(tmp_path):
    script = r"""
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const modulePath = process.argv[2];
const mod = await import(pathToFileURL(modulePath));

function cube(w, d, h, ox = 0, oy = 0, oz = 0) {
  const quads = [
    [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
    [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
    [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  ];
  const triangles = [];
  for (const face of quads) {
    const p = face.map(([x, y, z]) => [ox + x * w, oy + y * d, oz + z * h]);
    triangles.push([p[0], p[1], p[2]], [p[0], p[2], p[3]]);
  }
  return triangles;
}

function binaryStl(triangles) {
  const bytes = new Uint8Array(84 + triangles.length * 50);
  const view = new DataView(bytes.buffer);
  view.setUint32(80, triangles.length, true);
  triangles.forEach((tri, index) => {
    const base = 84 + index * 50 + 12;
    tri.forEach((point, vertex) => {
      point.forEach((value, axis) => {
        view.setFloat32(base + vertex * 12 + axis * 4, value, true);
      });
    });
  });
  return bytes;
}

const good = mod.analyzeStl(binaryStl(cube(30, 20, 10)));
assert.equal(good.format, "binary");
assert.equal(good.triangleCount, 12);
assert.deepEqual(good.dimensionsMm.values.map((v) => Math.round(v * 1000) / 1000), [30, 20, 10]);
assert.ok(Math.abs(good.volumeCm3 - 6) < 0.001, `volume ${good.volumeCm3}`);
assert.ok(Math.abs(good.minWallMm - 10) < 0.2, `min wall ${good.minWallMm}`);
assert.equal(good.shells, 1);
assert.equal(good.manifold.isManifold, true);
assert.equal(good.manifold.boundaryEdges, 0);
assert.equal(good.wallCheck.estimated, true);
assert.equal(good.wallCheck.status, "ok");
assert.equal(good.wallCheck.minWallMm, good.minWallMm);
assert.ok(good.wallCheck.sampledTriangles > 0 && good.wallCheck.hits > 0);
assert.deepEqual(good.warnings, []);

const offset = mod.analyzeStl(binaryStl(cube(30, 20, 10, 5, 5, 10)));
assert.ok(offset.warnings.some((w) => w.code === "bed-offset"), "off-plate model should warn");
assert.ok(!offset.warnings.some((w) => w.code === "floating-parts"), "a single wholly elevated part is a bed-offset warning, not a floating shell");
const moved = mod.transformAnalysis(offset, { scale: 1, centerOnBuildPlate: true });
assert.ok(Math.abs(moved.bounds.min[2]) < 0.001);
assert.ok(!moved.warnings.some((w) => w.code === "bed-offset"));

const floating = mod.analyzeStl(binaryStl([...cube(10, 10, 10), ...cube(4, 4, 4, 24, 24, 18)]));
assert.equal(floating.shells, 2);
assert.equal(floating.floatingShells, 1);
assert.ok(floating.warnings.some((w) => w.code === "floating-parts"));
assert.match(floating.warnings.find((w) => w.code === "floating-parts").text, /Ungrounded floating parts: 1 disconnected shell does not touch the build plate\./);

// A shell resting on Z=0 is grounded even when another shell dips below the plate.
const belowAndGrounded = mod.analyzeStl(binaryStl([...cube(10, 10, 12, 0, 0, -6), ...cube(6, 6, 5, 20, 0, 0)]));
assert.equal(belowAndGrounded.shells, 2);
assert.equal(belowAndGrounded.floatingShells, 0);
assert.ok(!belowAndGrounded.warnings.some((w) => w.code === "floating-parts"));
assert.ok(belowAndGrounded.warnings.some((w) => w.code === "bed-offset"));

const thin = mod.analyzeStl(binaryStl(cube(0.5, 10, 10)));
assert.ok(thin.minWallMm < 0.8);
assert.equal(thin.wallCheck.estimated, true);
assert.equal(thin.wallCheck.status, "thin");
assert.ok(thin.warnings.some((w) => w.code === "thin-wall"));
assert.match(thin.warnings.find((w) => w.code === "thin-wall").text, /Thin wall/);

const single = mod.analyzeStl(binaryStl([[[0, 0, 0], [10, 0, 0], [0, 10, 0]]]));
assert.equal(single.manifold.isManifold, false);
assert.equal(single.manifold.boundaryEdges, 3);
assert.ok(single.warnings.some((w) => w.code === "open-mesh"));
assert.equal(single.wallCheck.estimated, false);
assert.equal(single.wallCheck.status, "not-estimated");
assert.equal(single.wallCheck.minWallMm, null);
assert.equal(single.minWallMm, 0);
assert.ok(!single.warnings.some((w) => w.code === "thin-wall"));

const base = mod.analyzeStl(binaryStl(cube(30, 20, 10, 5, 5, 5)));
assert.equal(mod.resolveScale(base, "percent", 200).scale, 2);
assert.equal(mod.resolveScale(base, "height", 25).scale, 2.5);
assert.throws(() => mod.resolveScale(base, "percent", 2000));
assert.throws(() => mod.resolveScale(base, "height", 0));
assert.throws(() => mod.resolveScale(base, "height", 2000), /between 0.1 mm and 1000 mm/);
const scaled = mod.transformAnalysis(base, { scale: 1.5, centerOnBuildPlate: true });
assert.deepEqual(scaled.dimensionsMm.values.map((v) => Math.round(v * 1000) / 1000), [45, 30, 15]);
assert.ok(Math.abs(scaled.volumeCm3 - 20.25) < 0.01, `scaled volume ${scaled.volumeCm3}`);
assert.ok(Math.abs(scaled.bounds.min[2]) < 0.001);
assert.equal(scaled.wallCheck.estimated, true);
assert.equal(scaled.wallCheck.status, "ok");
assert.ok(Math.abs(scaled.minWallMm - 15) < 0.05, `scaled wall ${scaled.minWallMm}`);

// Dense hollow cube regression: 31,104 triangles with 0.3 mm cavity walls.
function gridFace(origin, uVec, vVec, n, flip) {
  const tris = [];
  const add = (a, b, c) => {
    if (flip) tris.push([a, c, b]);
    else tris.push([a, b, c]);
  };
  const at = (i, j) => [
    origin[0] + (uVec[0] * i + vVec[0] * j) / n,
    origin[1] + (uVec[1] * i + vVec[1] * j) / n,
    origin[2] + (uVec[2] * i + vVec[2] * j) / n,
  ];
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const p00 = at(i, j);
      const p10 = at(i + 1, j);
      const p01 = at(i, j + 1);
      const p11 = at(i + 1, j + 1);
      add(p00, p10, p11);
      add(p00, p11, p01);
    }
  }
  return tris;
}

function boxSurface(min, max, n, flip) {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const sx = x1 - x0, sy = y1 - y0, sz = z1 - z0;
  return [
    ...gridFace([x0, y0, z0], [0, 0, sz], [0, sy, 0], n, flip), // -X
    ...gridFace([x1, y0, z0], [0, sy, 0], [0, 0, sz], n, flip), // +X
    ...gridFace([x0, y0, z0], [sx, 0, 0], [0, 0, sz], n, flip), // -Y
    ...gridFace([x0, y1, z0], [0, 0, sz], [sx, 0, 0], n, flip), // +Y
    ...gridFace([x0, y0, z0], [0, sy, 0], [sx, 0, 0], n, flip), // -Z
    ...gridFace([x0, y0, z1], [sx, 0, 0], [0, sy, 0], n, flip), // +Z
  ];
}

const HOLLOW_N = 36;
const hollowTris = [
  ...boxSurface([0, 0, 0], [20, 20, 20], HOLLOW_N, false),
  ...boxSurface([0.3, 0.3, 0.3], [19.7, 19.7, 19.7], HOLLOW_N, true),
];
const hollow = mod.analyzeStl(binaryStl(hollowTris));
assert.equal(hollow.triangleCount, 31104);
assert.ok(hollow.triangleCount > 15000);
assert.equal(hollow.manifold.isManifold, true);
assert.equal(hollow.wallCheck.estimated, true);
assert.equal(hollow.wallCheck.status, "thin");
assert.ok(hollow.minWallMm > 0.2 && hollow.minWallMm < 0.5, `hollow wall ${hollow.minWallMm}`);
assert.ok(hollow.warnings.some((w) => w.code === "thin-wall"), "dense hollow cube must warn about thin walls");
assert.ok(Math.abs(hollow.volumeCm3 - 0.6986) < 0.02, `hollow volume ${hollow.volumeCm3}`);
const scaledHollow = mod.transformAnalysis(hollow, { scale: 4 });
assert.equal(scaledHollow.wallCheck.estimated, true);
assert.equal(scaledHollow.wallCheck.status, "ok");
assert.ok(scaledHollow.minWallMm > 1.1 && scaledHollow.minWallMm < 1.3, `scaled hollow wall ${scaledHollow.minWallMm}`);
assert.ok(!scaledHollow.warnings.some((w) => w.code === "thin-wall"));

const exported = mod.exportBinaryStl(binaryStl(cube(30, 20, 10, 5, 5, 5)), { scale: 2, centerOnBuildPlate: true });
assert.equal(exported.byteLength, 84 + 12 * 50);
const roundtrip = mod.analyzeStl(exported);
assert.equal(roundtrip.format, "binary");
assert.equal(roundtrip.triangleCount, 12);
assert.deepEqual(roundtrip.dimensionsMm.values.map((v) => Math.round(v * 1000) / 1000), [60, 40, 20]);
assert.ok(Math.abs(roundtrip.volumeCm3 - 48) < 0.01, `roundtrip volume ${roundtrip.volumeCm3}`);
assert.ok(Math.abs(roundtrip.bounds.min[0] + 30) < 0.001);
assert.ok(Math.abs(roundtrip.bounds.min[1] + 20) < 0.001);
assert.ok(Math.abs(roundtrip.bounds.min[2]) < 0.001);
assert.deepEqual(roundtrip.warnings, []);

const ascii = new TextEncoder().encode(
  "solid tri\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 4 0 0\nvertex 0 3 0\nendloop\nendfacet\nendsolid tri\n",
);
const parsedAscii = mod.parseStl(ascii);
assert.equal(parsedAscii.format, "ascii");
assert.equal(parsedAscii.triangleCount, 1);
assert.throws(() => mod.parseStl(new Uint8Array(0)));

console.log("stl-inspector checks passed");
"""
    script_path = tmp_path / "check_stl_inspector.mjs"
    script_path.write_text(script, encoding="utf-8")
    proc = subprocess.run(
        ["node", str(script_path), str(INSPECTOR)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "stl-inspector checks passed" in proc.stdout
