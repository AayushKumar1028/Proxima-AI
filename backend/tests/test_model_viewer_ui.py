"""Interactive 3D CAD output card and bundled Three.js viewer modules."""
from __future__ import annotations

from pathlib import Path

WEB = Path(__file__).resolve().parents[2] / "web"
VENDOR = WEB / "vendor"


def web_html() -> str:
    return (WEB / "index.html").read_text(encoding="utf-8")


def test_vendor_three_viewer_modules_share_the_bundled_engine():
    orbit = (VENDOR / "OrbitControls.js").read_text(encoding="utf-8")
    stl = (VENDOR / "STLLoader.js").read_text(encoding="utf-8")
    three = (VENDOR / "three.module.min.js").read_text(encoding="utf-8")
    assert "WebGLRenderer" in three
    for text in (orbit, stl):
        assert "} from './three.module.min.js';" in text
        assert "from 'three'" not in text
    assert "class OrbitControls extends Controls" in orbit
    assert "export { OrbitControls };" in orbit
    assert "class STLLoader extends Loader" in stl
    assert "export { STLLoader };" in stl


def test_vendor_viewer_assets_are_served_locally(client):
    expected = {
        "/vendor/three.module.min.js": "WebGLRenderer",
        "/vendor/OrbitControls.js": "class OrbitControls",
        "/vendor/STLLoader.js": "class STLLoader",
    }
    for path, marker in expected.items():
        response = client.get(path)
        assert response.status_code == 200, path
        assert response.headers["content-type"].startswith("application/javascript"), path
        assert "max-age=604800" in response.headers.get("cache-control", ""), path
        assert marker in response.text, path
    assert "} from './three.module.min.js';" in client.get("/vendor/OrbitControls.js").text
    assert "} from './three.module.min.js';" in client.get("/vendor/STLLoader.js").text


def test_service_worker_caches_cad_viewer_modules():
    sw = (WEB / "sw.js").read_text(encoding="utf-8")
    for token in (
        "var CACHE = 'proxima-v6';",
        "'/vendor/three.module.min.js'",
        "'/vendor/OrbitControls.js'",
        "'/vendor/STLLoader.js'",
    ):
        assert token in sw, token


def test_web_ui_has_interactive_cad_viewport_and_cleanup_wiring():
    html = web_html()
    for token in (
        "function cadArtifacts(",
        "function buildCadFileCard(",
        "function createCadViewer(",
        "function disposeCadViewersIn(",
        "function disposeAllCadViewers(",
        "function cadLoadThree(",
        "import('/vendor/three.module.min.js')",
        "import('/vendor/OrbitControls.js')",
        "import('/vendor/STLLoader.js')",
        "new OrbitControls(camera, canvas)",
        "new STLLoader().parse(bytes)",
        "new THREE.DirectionalLight(",
        "new THREE.GridHelper(",
        "new THREE.ShadowMaterial(",
        "material.wireframe = wireframe",
        "wireBtn.setAttribute('aria-pressed', wireframe ? 'true' : 'false')",
        "Reset camera",
        "Download .stl",
        "Download .scad",
        "'cad-toolbar'",
        "'cad-viewport'",
        "'cad-canvas'",
        "'cad-fallback'",
        ".cad-viewport{",
        ".cad-toolbar{",
        "controls.enableDamping = !reduced",
        "function onMotionChange(",
        "removeMediaChangeListener(reducedMotionQuery, motionHandler)",
        "prefers-reduced-motion:reduce",
        ".cad-collapse,.cad-viewport,.welcome",
        "disposeCadViewersIn(threadEl);",
        "disposeCadViewersIn(old);",
        "cadRemovalObserver.observe(threadEl, { childList: true, subtree: true });",
        "fallback.setAttribute('role', 'status');",
        "fallback.setAttribute('aria-live', 'polite');",
        "geometry.dispose()",
        "material.dispose()",
        "controls.dispose();",
        "renderer.dispose();",
        "renderer.forceContextLoss()",
        "window.cancelAnimationFrame",
        "resizeObserver.disconnect()",
        "stopViewer();",
        "collapseBtn.setAttribute('aria-expanded', String(!collapsed))",
        "window.addEventListener('beforeunload', disposeAllCadViewers);",
    ):
        assert token in html, token
