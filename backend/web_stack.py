"""Canonical five-part website creative and motion stack for Proxima.

This module is the single source of truth for the website-generation system
prompt, verified CDN URLs, and the built-in "Build Website" prompt template.
The default web-design skill mirrors these rules and is checked by tests so
versions and URLs stay aligned.
"""
from __future__ import annotations

import re

P5_VERSION = "2.4.0"
THREE_VERSION = "0.188.0"
THREE_MINOR = "r188"
GSAP_VERSION = "3.15.1"
MOTION_VERSION = "15.0.3"

CDN_URLS = {
    "p5": f"https://cdn.jsdelivr.net/npm/p5@{P5_VERSION}/lib/p5.min.js",
    "three": f"https://cdn.jsdelivr.net/npm/three@{THREE_VERSION}/build/three.module.min.js",
    "three_webgpu": f"https://cdn.jsdelivr.net/npm/three@{THREE_VERSION}/build/three.webgpu.min.js",
    "three_tsl": f"https://cdn.jsdelivr.net/npm/three@{THREE_VERSION}/build/three.tsl.min.js",
    "three_addons": f"https://cdn.jsdelivr.net/npm/three@{THREE_VERSION}/examples/jsm/",
    "gsap": f"https://cdn.jsdelivr.net/npm/gsap@{GSAP_VERSION}/dist/gsap.min.js",
    "gsap_scrolltrigger": f"https://cdn.jsdelivr.net/npm/gsap@{GSAP_VERSION}/dist/ScrollTrigger.min.js",
    "gsap_splittext": f"https://cdn.jsdelivr.net/npm/gsap@{GSAP_VERSION}/dist/SplitText.min.js",
    "motion": f"https://cdn.jsdelivr.net/npm/motion@{MOTION_VERSION}/dist/motion.js",
}

WEBSITE_TEMPLATE_ID = "build-website"
WEBSITE_TEMPLATE_TITLE = "Build Website"
WEBSITE_TEMPLATE_BODY = (
    "Build a complete, responsive website for {{brand_or_product}} with the main goal: {{goal}}. "
    f"Automatically include the full Proxima 5-part creative & motion stack: p5.js {P5_VERSION} generative canvas "
    f"background, Three.js {THREE_MINOR}+ WebGPURenderer hero with WebGL 2 fallback, GSAP {GSAP_VERSION} ScrollTrigger + "
    "SplitText choreography, Magic UI component patterns, and Motion v"
    + MOTION_VERSION.split(".")[0]
    + " micro-interactions. Add the prefers-reduced-motion guard, cap devicePixelRatio at 2, pause offscreen loops with "
    "IntersectionObserver, keep GSAP on scroll/timelines and Motion on component state/gestures with no "
    "same-property conflicts, and return complete working single-file HTML (or React + Tailwind with real "
    "Magic UI components if requested) using verified CDN URLs and zero console errors."
)

_WEB_INTENT_RE = re.compile(
    r"(?i)\b(?:"
    r"websites?|web\s?sites?|web\s?pages?|homepages?|landing\s+pages?|portfolios?|"
    r"(?:personal|single[-\s]?page|one[-\s]?page|portfolio|business|company|agency|brand|product|"
    r"startup|restaurant|photographer'?s?)\s+site|site\s+for|"
    r"(?:build|create|design|make|generate|redesign|rebuild|launch|code|need|want)\s+"
    r"(?:me\s+|us\s+)?(?:a\s+|an\s+|my\s+|our\s+)?(?:new\s+)?site|"
    r"single[-\s]?file\s+html|html\s+pages?|web\s?apps?|web\s+design|web\s+builder|"
    r"scrollytelling|hero\s+sections?|tailwind|next\.?js|react\s+(?:site|app|page)|"
    r"p5\.?js|three\.?js|gsap|magic\s+ui|motion\.dev"
    r")\b"
)
_BUILD_INTENT_RE = re.compile(
    r"(?i)\b(?:build|create|design|make|generate|redesign|rebuild|launch|code|implement|"
    r"develop|prototype|ship|clone|add|need|want)\b"
)


def is_website_request(message: str) -> bool:
    """Return True when a message asks to build or change a website/UI."""
    return bool(_WEB_INTENT_RE.search(str(message or "")))


def has_website_build_intent(message: str) -> bool:
    """Return True when a website-related message also asks to build or change it."""
    return bool(_BUILD_INTENT_RE.search(str(message or "")))


WEBSITE_CREATIVE_STACK_PROMPT = f"""\
MANDATORY WEBSITE CREATIVE & MOTION STACK (Proxima v1.3 web builder). Apply this to EVERY website, landing page, portfolio, web app UI, or single-file HTML page you generate, even when the user does not mention libraries. Use all five parts with pinned versions and one clear owner per job so libraries never conflict.

1) p5.js {P5_VERSION} — generative 2D canvas layer.
- Use for a generative 2D canvas background, a subtle particle/noise field, or an interactive sketch section. Use instance mode: new p5((p) => {{ p.setup = () => {{ ... }}; p.draw = () => {{ ... }}; }}, container). Initialize the canvas and observers inside p.setup, because a new p5() instance is not ready synchronously.
- Before loading the p5 script, silence its optional locale JSON fetch with this one-line seed (p5 2.4.0 otherwise requests a missing locale file and logs a 404 console error): <script>try{{localStorage.setItem(navigator.language+"-2.4.0","{{}}")}}catch(e){{}}</script>.
- Cap resolution with p.pixelDensity(Math.min(window.devicePixelRatio || 1, 2)) — the required Math.min(window.devicePixelRatio, 2) DPR cap.
- Pause offscreen: observe the container with IntersectionObserver, call p.noLoop() when it leaves the viewport and p.loop() when it returns. Under prefers-reduced-motion draw one static frame (p.noLoop(); p.redraw()) and never loop.
- Keep the canvas decorative behind readable content (pointer-events: none unless the sketch itself is the interaction); never cover text or CTAs.

2) Three.js {THREE_MINOR}+ (verified {THREE_VERSION}) — WebGPURenderer with WebGL 2 fallback.
- Use for a real-time 3D hero centerpiece, an interactive orbital/wireframe object, or a subtle spatial depth layer. Import WebGPURenderer from "three/webgpu" via the import map below and await renderer.init().
- WebGPURenderer falls back to WebGL 2 when WebGPU is unavailable. Make the fallback explicit too: first try new WebGPURenderer({{ canvas, antialias: true }}); on error or missing WebGPU, try new WebGPURenderer({{ canvas, antialias: true, forceWebGL: true }}) and await renderer.init(). If both fail, hide the canvas and show a styled CSS gradient/3D fallback without throwing console errors.
- Cap DPR: renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); keep it capped on resize. Pause the requestAnimationFrame loop offscreen with IntersectionObserver and when document.hidden; resume on return. Dispose geometries, materials, and the renderer on unmount.
- Respect mobile GPU budgets: low polygon counts, fewer particles, no heavy postprocessing on small screens. Under prefers-reduced-motion render one static frame (no continuous loop).

3) GSAP {GSAP_VERSION}+ (verified {GSAP_VERSION}) with ScrollTrigger and SplitText — scroll and timeline owner.
- Use for scroll-linked choreography, staggered section reveals, pinned storytelling blocks, horizontal/scrub sequences, and the smooth hero entrance timeline. Register gsap.registerPlugin(ScrollTrigger, SplitText).
- Split headlines with SplitText for masked word/character reveals; keep the full text accessible (aria-label on the animated heading or preserve the original text for assistive tech). Use gsap.from()/fromTo() so content stays visible if JavaScript fails.
- GSAP owns scroll and timeline motion (transform, opacity, clip-path) on the elements it targets. Never let Motion animate the same CSS property on the same DOM element at the same time.

4) Magic UI patterns (magicui.design) — clean component patterns.
- React/Next.js + Tailwind: use REAL Magic UI components installed with the shadcn registry. In a fresh project run npx shadcn@latest init once, then npx shadcn@latest add @magicui/bento-grid @magicui/border-beam @magicui/animated-beam @magicui/marquee @magicui/shimmer-button @magicui/animated-shiny-text @magicui/text-animate @magicui/blur-fade @magicui/magic-card (pick the patterns the design needs). Import from "@/components/ui/<slug>" (for example BentoGrid/BentoCard, BorderBeam, AnimatedBeam, Marquee, ShimmerButton, AnimatedShinyText, TextAnimate, BlurFade, MagicCard). Do not hand-roll imitations in React when a real Magic UI component exists.
- Single-file HTML: recreate lightweight, exact Tailwind/CSS/JS equivalents cleanly: bento grids, animated borders/beams (CSS conic-gradient mask), subtle marquees (duplicated track, aria-hidden on the clone), shimmer CTAs, and animated text reveals. No Magic UI CDN or package dependency in single-file output.
- Magic UI CSS animations must target different properties/elements than GSAP and Motion; pause them under prefers-reduced-motion.

5) Motion v15+ (motion.dev, verified {MOTION_VERSION}) — component state and gesture owner.
- React/Next.js: install motion@^15.0.3 and import {{ motion, AnimatePresence, MotionConfig }} from "motion/react". Use ONE Motion package (do not install both motion and framer-motion, and do not load duplicate GSAP/Three/p5 copies). Use motion.* for spring-physics whileHover/whileTap states, layout transitions, and AnimatePresence mount/unmount. Wrap the interface in <MotionConfig reducedMotion="user">.
- Single-file HTML: load motion@{MOTION_VERSION} (exposes window.Motion) and use Motion.animate, Motion.spring, Motion.hover, Motion.press, Motion.stagger, and Motion.inView for tactile UI micro-interactions.
- Motion owns component state, gestures, hover/tap/layout, and mount/unmount animations. Never animate the same CSS property on the same DOM element with both Motion and GSAP; when two effects meet, put one on a wrapper element.

PERFORMANCE, ACCESSIBILITY & DELIVERY RULES
- prefers-reduced-motion is mandatory in every output: add CSS @media (prefers-reduced-motion: reduce) that disables/shortens animations, transitions, marquee/beam loops, and smooth scroll; in JS check window.matchMedia("(prefers-reduced-motion: reduce)").matches and skip GSAP timelines/scrub/pins, use MotionConfig reducedMotion="user", and render static p5/Three states with no continuous loop. Content must stay visible and usable with reduced motion and if a CDN fails.
- Cap canvas and WebGL resolution: const DPR = Math.min(window.devicePixelRatio || 1, 2); pass DPR to p5 pixelDensity and Three setPixelRatio. Pause offscreen p5.js and Three.js loops with IntersectionObserver (plus visibilitychange for Three).
- Animate transform, opacity, and clip-path only; avoid layout thrash and heavy filters on scroll. Keep one clear hero anchor, accessible contrast, readable text overlays, and responsive layouts at 375px and desktop with no horizontal overflow.
- Single-file HTML verified CDN URLs (pin exactly, load each once, no duplicates, HTTPS):
  p5.js {P5_VERSION}: {CDN_URLS["p5"]} (put the localStorage locale seed script immediately before this tag)
  GSAP {GSAP_VERSION}: {CDN_URLS["gsap"]} , {CDN_URLS["gsap_scrolltrigger"]} , {CDN_URLS["gsap_splittext"]}
  Motion {MOTION_VERSION}: {CDN_URLS["motion"]} (exposes window.Motion)
  Three.js {THREE_VERSION}: use this import map and import from "three/webgpu" (and "three/addons/..." for OrbitControls) in a <script type="module">:
  <script type="importmap">{{"imports":{{"three":"{CDN_URLS["three"]}","three/webgpu":"{CDN_URLS["three_webgpu"]}","three/tsl":"{CDN_URLS["three_tsl"]}","three/addons/":"{CDN_URLS["three_addons"]}"}}}}</script>
  Load the classic scripts before your inline script uses window.p5, window.gsap, or window.Motion, and feature-detect every global so a missing CDN never throws console errors.
- React/Next.js + Tailwind: install three@^0.188.0, gsap@^3.15.1, p5@^2.4.0, and motion@^15.0.3, add real Magic UI components with shadcn, mark interactive components "use client", dynamic-import p5/Three canvases with ssr: false in Next.js, and clean up p5 instances, Three renderers, ScrollTrigger/SplitText, observers, and requestAnimationFrame in useEffect cleanup.
- Return complete working code with real copy: no placeholder sections, no TODOs, no conflicting animation libraries, and zero console errors. Do not substitute lighter libraries for any part of this stack unless the user explicitly forbids one; if hardware cannot run WebGPU/WebGL, still include the stack integration with the styled fallback.
"""
