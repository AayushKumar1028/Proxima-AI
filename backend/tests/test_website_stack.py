"""Website-generation creative & motion stack: prompt, skill, templates, and CDN pins."""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

import pytest

import ai_context
import server
import web_stack

ROOT = Path(__file__).resolve().parents[2]

STACK_MARKERS = (
    "MANDATORY WEBSITE CREATIVE & MOTION STACK",
    "p5.js 2.4.0",
    "new p5((p) =>",
    "p.pixelDensity(Math.min(window.devicePixelRatio || 1, 2))",
    "Math.min(window.devicePixelRatio, 2)",
    "localStorage.setItem(navigator.language+\"-2.4.0\",\"{}\")",
    "inside p.setup",
    "Three.js r188+",
    "three/webgpu",
    "WebGPURenderer",
    "forceWebGL: true",
    "await renderer.init()",
    "renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))",
    "GSAP 3.15.1+",
    "ScrollTrigger",
    "SplitText",
    "gsap.registerPlugin(ScrollTrigger, SplitText)",
    "Magic UI",
    "magicui.design",
    "@magicui/bento-grid",
    "@magicui/border-beam",
    "@magicui/marquee",
    "@magicui/shimmer-button",
    "BentoGrid/BentoCard",
    "Single-file HTML",
    "Motion v15+",
    "motion.dev",
    "motion/react",
    "AnimatePresence",
    'MotionConfig reducedMotion="user"',
    "window.Motion",
    "prefers-reduced-motion",
    "IntersectionObserver",
    "document.hidden",
    "Never animate the same CSS property on the same DOM element with both Motion and GSAP",
    "zero console errors",
)

SITE_PROMPTS = (
    "Design a personal site.",
    "Design a single-page site for a photographer.",
    "Make a one-page site for a bakery.",
    "I need a portfolio site for my studio.",
    "Create a site for a local coffee shop.",
    "Build me a site for my band.",
)


def test_stack_versions_are_pinned_and_cdn_urls_are_https_jsdelivr():
    assert web_stack.P5_VERSION == "2.4.0"
    assert web_stack.THREE_VERSION == "0.188.0"
    assert web_stack.THREE_MINOR == "r188"
    assert web_stack.GSAP_VERSION == "3.15.1"
    assert web_stack.MOTION_VERSION == "15.0.3"
    for key, url in web_stack.CDN_URLS.items():
        assert url.startswith("https://cdn.jsdelivr.net/npm/"), (key, url)
        assert " " not in url
    assert "p5@2.4.0/lib/p5.min.js" in web_stack.CDN_URLS["p5"]
    assert "three@0.188.0/build/three.webgpu.min.js" in web_stack.CDN_URLS["three_webgpu"]
    assert "three@0.188.0/build/three.module.min.js" in web_stack.CDN_URLS["three"]
    assert "three@0.188.0/build/three.tsl.min.js" in web_stack.CDN_URLS["three_tsl"]
    assert "gsap@3.15.1/dist/gsap.min.js" in web_stack.CDN_URLS["gsap"]
    assert "gsap@3.15.1/dist/ScrollTrigger.min.js" in web_stack.CDN_URLS["gsap_scrolltrigger"]
    assert "gsap@3.15.1/dist/SplitText.min.js" in web_stack.CDN_URLS["gsap_splittext"]
    assert "motion@15.0.3/dist/motion.js" in web_stack.CDN_URLS["motion"]
    assert len(set(web_stack.CDN_URLS.values())) == len(web_stack.CDN_URLS)


def test_prompt_contains_all_five_parts_and_quality_rules():
    prompt = web_stack.WEBSITE_CREATIVE_STACK_PROMPT
    for marker in STACK_MARKERS:
        assert marker in prompt, marker
    for key, url in web_stack.CDN_URLS.items():
        assert url in prompt, (key, url)
    assert '"three/webgpu":"https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.webgpu.min.js"' in prompt
    assert "npx shadcn@latest add @magicui/" in prompt
    assert "No Magic UI CDN" in prompt
    assert "Do not hand-roll imitations in React" in prompt


def test_prompt_embeds_p5_locale_seed_before_p5_and_valid_three_importmap():
    prompt = web_stack.WEBSITE_CREATIVE_STACK_PROMPT
    seed = '<script>try{localStorage.setItem(navigator.language+"-2.4.0","{}")}catch(e){}</script>'
    assert seed in prompt
    assert prompt.index(seed) < prompt.index(web_stack.CDN_URLS["p5"])
    match = re.search(r'<script type="importmap">(\{.*?\})</script>', prompt)
    assert match, "Three.js import map missing from prompt"
    imports = json.loads(match.group(1))["imports"]
    assert imports == {
        "three": web_stack.CDN_URLS["three"],
        "three/webgpu": web_stack.CDN_URLS["three_webgpu"],
        "three/tsl": web_stack.CDN_URLS["three_tsl"],
        "three/addons/": web_stack.CDN_URLS["three_addons"],
    }


def test_website_intent_detection():
    assert web_stack.is_website_request("Build a landing page for a portfolio with Three.js.")
    assert web_stack.is_website_request("Create a single-file HTML hero with p5.js and Motion.")
    assert web_stack.is_website_request("Redesign our SaaS website with Tailwind and Magic UI.")
    assert web_stack.is_website_request("Make a Next.js page with GSAP scrollytelling")
    assert not web_stack.is_website_request("Explain photosynthesis in simple terms.")
    assert not web_stack.is_website_request("Fix the OpenSCAD bracket thickness.")
    for message in SITE_PROMPTS:
        assert web_stack.is_website_request(message), message
        assert web_stack.has_website_build_intent(message), message
    assert web_stack.has_website_build_intent("Build a website for a coffee shop")
    assert not web_stack.has_website_build_intent("Research the best website builders")


def test_build_context_injects_stack_for_website_requests_only(monkeypatch):
    website = ai_context.build_context("Build a landing page for a portfolio with Three.js.")
    assert website.skills == ("web-design",)
    assert "<website_creative_stack>" in website.system
    for marker in STACK_MARKERS:
        assert marker in website.system, marker
    assert "Website generation system prompt" in website.system
    assert "mandatory Website creative & motion stack" in ai_context.BASE_SYSTEM

    for message in SITE_PROMPTS:
        site = ai_context.build_context(message)
        assert site.skills == ("web-design",), message
        assert "<website_creative_stack>" in site.system, message
        assert 'skill name="web-design"' in site.system, message

    explicit = ai_context.build_context("Make the hero section move.", skill="web-design")
    assert explicit.skills == ("web-design",)
    assert "<website_creative_stack>" in explicit.system

    plain = ai_context.build_context("Explain photosynthesis in simple terms.")
    assert plain.skills == ()
    assert "<website_creative_stack>" not in plain.system
    assert "MANDATORY WEBSITE CREATIVE & MOTION STACK" not in plain.system

    # A research question mentions websites but does not build one: no web stack noise.
    research = ai_context.build_context("Research the best website builders.")
    assert research.skills == ("research",)
    assert "<website_creative_stack>" not in research.system

    # Even when the user disabled web-design, generating a website still gets the stack rules.
    monkeypatch.setattr(ai_context, "disabled_skill_names", lambda: {"web-design"})
    disabled = ai_context.build_context("Build a website for a coffee shop.")
    assert disabled.skills == ()
    assert "<website_creative_stack>" in disabled.system
    assert "MANDATORY WEBSITE CREATIVE & MOTION STACK" in disabled.system


def test_default_web_design_skill_enforces_stack_and_fits_prompt_limit():
    skill = (ROOT / ".agents" / "skills" / "web-design" / "SKILL.md").read_text(encoding="utf-8")
    assert len(skill.strip()) <= ai_context.SKILL_LIMIT == 5000
    assert "Anti-Template Manifesto" in skill
    for value in (
        web_stack.P5_VERSION,
        web_stack.THREE_VERSION,
        web_stack.THREE_MINOR,
        web_stack.GSAP_VERSION,
        web_stack.MOTION_VERSION,
    ):
        assert value in skill, value
    for marker in (
        "p5.js `2.4.0`",
        "Three.js `r188+` (`0.188.0`)",
        "WebGPURenderer",
        "GSAP `3.15.1+` with `ScrollTrigger` + `SplitText`",
        "Magic UI (`magicui.design`)",
        "npx shadcn@latest add @magicui/<slug>",
        "Motion `v15+`",
        "motion/react",
        "AnimatePresence",
        "prefers-reduced-motion",
        "prefers-reduced-motion: reduce",
        "IntersectionObserver",
        "Math.min(window.devicePixelRatio || 1, 2)",
        "Math.min(window.devicePixelRatio, 2)",
        "localStorage.setItem(navigator.language+\"-2.4.0\",\"{}\")",
        "p.setup",
        "Never animate the same CSS property on the same DOM element with both GSAP and Motion",
        "cdn.jsdelivr.net/npm/p5@2.4.0/lib/p5.min.js",
        "cdn.jsdelivr.net/npm/three@0.188.0/build/three.webgpu.min.js",
        "cdn.jsdelivr.net/npm/gsap@3.15.1/dist/SplitText.min.js",
        "cdn.jsdelivr.net/npm/motion@15.0.3/dist/motion.js",
    ):
        assert marker in skill, marker
    context = ai_context.build_context("Build a website", skill="web-design")
    assert "## 6. Verification Checklist" in context.system
    assert "cdn.jsdelivr.net/npm/three@0.188.0/build/three.webgpu.min.js" in context.system
    # The compact skill plus stack prompt keeps local Ollama prompts comfortable.
    assert len(context.system) < 17500

    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    assert "p5.js, Three.js/WebGPU, GSAP, Magic UI, Motion" in agents
    assert "Default web builder" in agents
    assert "p5.js 2.4.0 + Three.js r188 WebGPURenderer + GSAP 3.15.1 + Magic UI + Motion v15" in agents


def test_server_context_helper_injects_website_stack():
    system = server._context_system("Build a single-file HTML website for a bakery.", route="chat", skill=None)
    assert 'skill name="web-design"' in system
    assert "<website_creative_stack>" in system
    assert web_stack.CDN_URLS["p5"] in system
    assert web_stack.CDN_URLS["gsap_splittext"] in system
    assert web_stack.CDN_URLS["motion"] in system
    assert web_stack.CDN_URLS["three_webgpu"] in system


def test_build_website_template_is_builtin_and_mirrored_in_web_defaults(client):
    response = client.get("/api/templates")
    assert response.status_code == 200
    templates = response.json()["templates"]
    by_id = {entry["id"]: entry for entry in templates}
    assert web_stack.WEBSITE_TEMPLATE_ID in by_id
    website = by_id[web_stack.WEBSITE_TEMPLATE_ID]
    assert website["title"] == "Build Website"
    assert website["body"] == web_stack.WEBSITE_TEMPLATE_BODY
    assert website["builtIn"] is True and website["pinned"] is False
    for marker in (
        "{{brand_or_product}}",
        "{{goal}}",
        "p5.js 2.4.0",
        "Three.js r188+ WebGPURenderer",
        "GSAP 3.15.1",
        "Magic UI",
        "Motion v15",
        "prefers-reduced-motion",
        "devicePixelRatio",
        "IntersectionObserver",
        "single-file HTML",
        "verified CDN URLs",
        "zero console errors",
    ):
        assert marker in website["body"], marker
    assert len(templates) == 6
    assert server.DEFAULT_TEMPLATES[-1]["id"] == web_stack.WEBSITE_TEMPLATE_ID

    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    match = re.search(
        r"\{ id: 'build-website', title: 'Build Website', body: (\"(?:[^\"\\]|\\.)*\"), builtIn: true, pinned: false \}",
        html,
    )
    assert match, "Build Website default template missing from web/index.html"
    assert json.loads(match.group(1)) == web_stack.WEBSITE_TEMPLATE_BODY
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "Mandatory website creative & motion stack" in readme
    assert "Six built-in templates" in readme
    assert "Build Website" in readme


def test_existing_stored_default_templates_gain_build_website(client):
    legacy = [dict(item) for item in server.DEFAULT_TEMPLATES if item["id"] != web_stack.WEBSITE_TEMPLATE_ID]
    server.TEMPLATES_FILE.write_text(json.dumps({"version": 1, "templates": legacy}), encoding="utf-8")
    response = client.get("/api/templates")
    assert response.status_code == 200
    templates = response.json()["templates"]
    by_id = {entry["id"]: entry for entry in templates}
    assert len(templates) == 6
    assert web_stack.WEBSITE_TEMPLATE_ID in by_id
    assert by_id[web_stack.WEBSITE_TEMPLATE_ID]["body"] == web_stack.WEBSITE_TEMPLATE_BODY


def test_web_cache_upgrade_merges_missing_builtin_templates():
    html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    start = html.index("function loadCachedTemplates()")
    block = html[start : html.index("function persistTemplateCache()", start)]
    assert "item.builtIn === true" in block
    assert "DEFAULT_TEMPLATES.forEach" in block
    assert "clean.push" in block


def test_live_cdn_urls_return_javascript_when_enabled():
    if os.getenv("PROXIMA_TEST_LIVE_CDN") != "1":
        pytest.skip("set PROXIMA_TEST_LIVE_CDN=1 to verify live CDN URLs")
    httpx = pytest.importorskip("httpx")
    with httpx.Client(timeout=30, follow_redirects=True) as http:
        for key, url in web_stack.CDN_URLS.items():
            if key == "three_addons":
                continue
            response = http.head(url)
            assert response.status_code == 200, (key, response.status_code)
            content_type = response.headers.get("content-type", "").lower()
            assert "javascript" in content_type, (key, content_type)
