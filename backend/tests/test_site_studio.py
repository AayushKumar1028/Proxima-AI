"""Website Builder studio: Template Gallery, Performance & Motion Inspector, and local exports."""
from __future__ import annotations

import json
import shutil
import subprocess
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
DESKTOP_DIR = ROOT / "desktop"
TEMPLATE_NAMES = ["Portfolio", "SaaS Landing Page", "Interactive Resume", "3D Product Showcase", "Event Microsite"]
TEMPLATE_IDS = ["portfolio", "saas", "resume", "product3d", "event"]
CDN_PINS = [
    "https://cdn.jsdelivr.net/npm/p5@2.4.0/lib/p5.min.js",
    "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.module.min.js",
    "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.webgpu.min.js",
    "https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/gsap.min.js",
    "https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/ScrollTrigger.min.js",
    "https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/SplitText.min.js",
    "https://cdn.jsdelivr.net/npm/motion@15.0.3/dist/motion.js",
]


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def _node_ready() -> bool:
    return bool(shutil.which("node"))


def test_website_studio_module_contracts_and_stack_rules():
    defs = _read(WEB / "js" / "site-template-defs.js")
    templates = _read(WEB / "js" / "site-templates.js")
    studio = _read(WEB / "js" / "site-studio.js")

    for anchor in CDN_PINS:
        assert anchor in defs, anchor
    for marker in (
        "p.pixelDensity(Math.min(window.devicePixelRatio || 1, 2))",
        "IntersectionObserver",
        "prefers-reduced-motion",
        "WebGPURenderer",
        "forceWebGL: true",
        "await renderer.init()",
        "gsap.registerPlugin(ScrollTrigger, SplitText)",
        "window.Motion",
        "cancelAnimationFrame",
        "pagehide",
        "data-sketch",
    ):
        assert marker in defs, marker
    for name in TEMPLATE_NAMES:
        assert f'name: "{name}"' in defs, name
    for template_id in TEMPLATE_IDS:
        assert f'id: "{template_id}"' in defs, template_id
    assert defs.count("id: \"") >= 5
    assert "fetch(" not in defs and "localhost" not in defs

    for marker in (
        "export function buildSiteDocument",
        "export function buildProjectFiles",
        "export function splitHtmlDocument",
        "export function createZipBytes",
        "export function crc32",
        "export const SITE_BREAKPOINTS",
        'id: "mobile", label: "Mobile", width: 375',
        'id: "tablet", label: "Tablet", width: 768',
        'id: "desktop", label: "Desktop", width: 1440',
        "python3 -m http.server 8080",
        "prefers-reduced-motion",
        "IntersectionObserver",
        "window.Motion",
        "Math.min(window.devicePixelRatio",
        "index.html",
        "styles.css",
        "app.js",
        "README.md",
        "0x04034b50",
        "0x02014b50",
        "0x06054b50",
    ):
        assert marker in templates, marker
    assert "fetch(" not in templates and "/api/" not in templates and "XMLHttpRequest" not in templates
    assert "JSZip" not in templates and "require(" not in templates

    for marker in (
        "export function mountSiteGallery",
        "export function openSiteStudio",
        "export function openArtifactSiteStudio",
        "export function injectPreviewBridge",
        "export function downloadBytes",
        "Performance & Motion Inspector",
        "Active canvas FPS",
        "Reduced-motion preview",
        "Export as Single .html",
        "Export as Project .zip",
        "proxima-site-metrics",
        "window.__PROXIMA_REDUCED_MOTION__=true",
        "sandbox=\"allow-scripts\"",
        "setAttribute(\"role\", \"dialog\")",
        "data-site-width",
        "375px",
        "768px",
        "1440px",
        "Template Gallery",
        "saveBytes",
        "createZipBytes",
    ):
        assert marker in studio, marker
    assert "fetch(" not in studio and "localhost" not in studio
    assert "prefers-reduced-motion" in studio
    assert "zero backend" in studio.lower()


def test_web_composer_gallery_studio_and_workbench_wiring():
    html = _read(WEB / "index.html")
    for marker in (
        'id="site-gallery-button"',
        "Open Website Builder Template Gallery",
        "Template Gallery",
        'id="site-template-gallery"',
        "Portfolio, SaaS Landing Page, Interactive Resume, 3D Product Showcase, Event Microsite",
        "loadSiteStudioModule",
        "import('/js/site-studio.js')",
        "mod.mountSiteGallery(siteGalleryHost",
        "mod.openSiteStudio({ templateId: id })",
        'id="artifact-site-tools"',
        'id="artifact-inspector-toggle"',
        "Performance & Motion Inspector",
        'id="artifact-export-html"',
        "Export as Single .html",
        'id="artifact-export-zip"',
        "Export as Project .zip",
        'id="artifact-inspector"',
        "Active canvas FPS",
        "Reduced-motion preview",
        "Mobile 375px",
        "Tablet 768px",
        "Desktop 1440px",
        'data-artifact-vp="mobile"',
        'data-artifact-vp="tablet"',
        'data-artifact-vp="desktop"',
        "openArtifactSiteStudio",
        "splitHtmlDocument",
        "createZipBytes",
        "proxima-site-metrics",
        "artifactSitePreviewDoc",
        "ARTIFACT_SITE_REDUCED",
        "resetArtifactSiteMetrics",
        "syncArtifactSiteChrome",
        "openArtifactInSiteStudio",
        "runArtifactSiteExport",
    ):
        assert marker in html, marker
    for pinned in (
        "data-artifact-width=\"desktop\"",
        "data-artifact-width=\"tablet\"",
        "data-artifact-width=\"mobile\"",
        ".artifact-stage.is-tablet-width .artifact-frame{flex:0 1 768px;width:768px}",
        ".artifact-stage.is-mobile-width .artifact-frame{flex:0 1 375px;width:375px}",
        "Split-Pane Live Workbench",
    ):
        assert pinned in html, pinned


def test_desktop_gallery_studio_wiring_and_shared_module():
    html = _read(DESKTOP_DIR / "index.html")
    main = _read(DESKTOP_DIR / "src" / "main.js")
    css = _read(DESKTOP_DIR / "src" / "styles.css")
    for marker in (
        'id="chat-site-gallery"',
        'id="desktop-site-gallery"',
        "Template Gallery",
        "Portfolio, SaaS Landing Page, Interactive Resume, 3D Product Showcase, Event Microsite",
        'aria-controls="desktop-site-gallery"',
    ):
        assert marker in html, marker
    for marker in (
        '../../web/js/site-studio.js',
        "mountSiteGallery",
        "openSiteStudio",
        "saveSiteExport",
        "saveBytesWithDialog",
        "downloadBytesInBrowser",
        "initSiteGallery()",
        "dom.chatForm.addEventListener(\"submit\"",
        "site-studio-overlay",
    ):
        assert marker in main, marker
    assert ".desktop-site-gallery" in css and ".site-gallery-btn" in css
    assert "fetch('http" not in main[main.index("saveSiteExport") : main.index("saveSiteExport") + 900].lower()


def test_site_studio_shell_cache_and_ci_checks():
    sw = _read(WEB / "sw.js")
    assert "var CACHE = 'proxima-v9';" in sw
    for asset in ("/js/site-template-defs.js", "/js/site-templates.js", "/js/site-studio.js"):
        assert asset in sw, asset
    ci = _read(ROOT / ".github" / "workflows" / "ci.yml")
    for check in (
        "node --input-type=module --check < web/js/site-template-defs.js",
        "node --input-type=module --check < web/js/site-templates.js",
        "node --input-type=module --check < web/js/site-studio.js",
    ):
        assert check in ci, check


@pytest.mark.skipif(not _node_ready(), reason="Node.js is needed for Website Builder export smoke tests")
def test_node_site_templates_exports_and_splits(tmp_path):
    script = r"""
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const templates = await import(pathToFileURL(process.argv[1]).href);
const studio = await import(pathToFileURL(process.argv[2]).href);
const outDir = process.argv[3];

const expectedNames = ["Portfolio", "SaaS Landing Page", "Interactive Resume", "3D Product Showcase", "Event Microsite"];
const names = templates.getSiteTemplateList().map((item) => item.name);
if (JSON.stringify(names) !== JSON.stringify(expectedNames)) throw new Error("template names mismatch: " + names.join(","));
const ids = templates.getSiteTemplateList().map((item) => item.id);
if (JSON.stringify(ids) !== JSON.stringify(["portfolio", "saas", "resume", "product3d", "event"])) throw new Error("template ids mismatch: " + ids.join(","));
const widths = templates.SITE_BREAKPOINTS.map((item) => item.width);
if (JSON.stringify(widths) !== JSON.stringify([375, 768, 1440])) throw new Error("breakpoints mismatch: " + widths.join(","));

const required = [
  "https://cdn.jsdelivr.net/npm/p5@2.4.0/lib/p5.min.js",
  "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.webgpu.min.js",
  "https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/gsap.min.js",
  "https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/ScrollTrigger.min.js",
  "https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/SplitText.min.js",
  "https://cdn.jsdelivr.net/npm/motion@15.0.3/dist/motion.js",
  "prefers-reduced-motion",
  "IntersectionObserver",
  "WebGPURenderer",
  "forceWebGL: true",
  "await renderer.init()",
  "p.pixelDensity(Math.min(window.devicePixelRatio || 1, 2))",
  "gsap.registerPlugin(ScrollTrigger, SplitText)",
  "window.Motion",
  'localStorage.setItem(navigator.language+"-2.4.0","{}")',
];
for (const id of ids) {
  const doc = templates.buildSiteDocument(id);
  const files = templates.buildProjectFiles(id);
  if (Object.keys(files.files).sort().join(",") !== "README.md,app.js,index.html,styles.css") throw new Error(id + " files mismatch");
  for (const token of required) {
    if (!doc.singleHtml.includes(token)) throw new Error(id + " single missing " + token);
  }
  if (doc.singleHtml.includes('href="styles.css"') || doc.singleHtml.includes('src="app.js"')) throw new Error(id + " single should inline assets");
  if (!files.html.includes('href="styles.css"') || !files.html.includes('src="app.js"')) throw new Error(id + " project links missing");
  if (!files.readme.includes("python3 -m http.server 8080")) throw new Error(id + " README run command missing");
  if (!doc.singleHtml.includes("prefers-reduced-motion") || !doc.css.includes("@media (prefers-reduced-motion:reduce)")) throw new Error(id + " reduced motion CSS missing");
  writeFileSync(outDir + "/" + id + ".zip", templates.createZipBytes(files.files));
  writeFileSync(outDir + "/" + id + ".single.html", doc.singleHtml);
  writeFileSync(outDir + "/" + id + ".files.json", JSON.stringify({ files: files.files, single: doc.singleHtml }));
}
const zipA = templates.createZipBytes({ "index.html": "<!doctype html><p>one</p>", "README.md": "# One\n" });
const zipB = templates.createZipBytes({ "index.html": "<!doctype html><p>one</p>", "README.md": "# One\n" });
if (zipA.length !== zipB.length || zipA[0] !== 0x50 || zipA[1] !== 0x4b) throw new Error("zip signature/determinism failed");

const custom = '<!doctype html>\n<html><head><title>Split Test</title><script>try{localStorage.setItem(navigator.language+"-2.4.0","{}")}catch(e){}</script><script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.module.min.js"}}</script><script src="https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/gsap.min.js"></script><style>body{color:#123456}</style></head><body><main>Hi</main><script>console.log("split-ok");</script></body></html>';
const split = templates.splitHtmlDocument(custom, { title: "Split Test" });
if (!split.html.includes('href="styles.css"') || !split.html.includes('src="app.js"')) throw new Error("split links missing");
if (!split.html.includes("goog") && !split.html.includes("gsap.min.js")) throw new Error("external script removed by split");
if (!split.html.includes('type="importmap"')) throw new Error("importmap removed by split");
if (!split.html.includes('localStorage.setItem(navigator.language+"-2.4.0","{}")')) throw new Error("p5 locale seed removed by split");
if (split.html.includes("color:#123456") || split.html.includes("split-ok")) throw new Error("inline assets not removed from split html");
if (!split.css.includes("color:#123456") || !split.js.includes("split-ok")) throw new Error("split css/js missing code");
if (!split.readme.includes("Split Test") || !split.readme.includes("python3 -m http.server 8080")) throw new Error("generic readme missing run instructions");
writeFileSync(outDir + "/split.json", JSON.stringify(split));
if (studio.injectPreviewBridge(custom, { reduced: true }).indexOf("proxima-site-metrics") === -1) throw new Error("probe missing");
const bridged = studio.injectPreviewBridge(custom, { reduced: true });
if (!bridged.includes("__PROXIMA_REDUCED_MOTION__=true") || !bridged.includes("proxima-site-metrics")) throw new Error("reduced-motion bridge missing");
if (!bridged.includes("requestAnimationFrame")) throw new Error("probe rAF missing");
if (studio.injectPreviewBridge(custom, {}).includes("__PROXIMA_REDUCED_MOTION__=true")) throw new Error("reduced flag leaked into standard preview");
if (!studio.SITE_BREAKPOINT_MAP || studio.SITE_BREAKPOINT_MAP.mobile.width !== 375) throw new Error("studio re-export missing");
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", script, str(WEB / "js" / "site-templates.js"), str(WEB / "js" / "site-studio.js"), str(tmp_path)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr or proc.stdout

    for template_id in TEMPLATE_IDS:
        single = (tmp_path / f"{template_id}.single.html").read_text(encoding="utf-8")
        assert "<style>" in single and "<script>" in single
        assert 'href="styles.css"' not in single and 'src="app.js"' not in single
        files = json.loads((tmp_path / f"{template_id}.files.json").read_text(encoding="utf-8"))
        with zipfile.ZipFile(tmp_path / f"{template_id}.zip") as z:
            assert z.testzip() is None
            assert sorted(z.namelist()) == ["README.md", "app.js", "index.html", "styles.css"]
            for name in ("index.html", "styles.css", "app.js", "README.md"):
                assert z.read(name).decode("utf-8") == files["files"][name], (template_id, name)
            html = z.read("index.html").decode("utf-8")
            assert 'href="styles.css"' in html and 'src="app.js"' in html
            assert "three.webgpu.min.js" in html and "importmap" in html
            assert "WebGPURenderer" in z.read("app.js").decode("utf-8")
            assert "prefers-reduced-motion" in z.read("styles.css").decode("utf-8")
            assert "python3 -m http.server 8080" in z.read("README.md").decode("utf-8")

    split = json.loads((tmp_path / "split.json").read_text(encoding="utf-8"))
    assert split["title"] == "Split Test"
    assert set(split["files"].keys()) == {"index.html", "styles.css", "app.js", "README.md"}
    assert "#123456" in split["css"] and "split-ok" in split["js"] and "gsap.min.js" in split["html"]
