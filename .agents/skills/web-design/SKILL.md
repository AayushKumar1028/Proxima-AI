---
name: web-design
description: Builds award-winning websites and 3D showcases with the mandatory p5.js 2.4.0 + Three.js r188 WebGPURenderer + GSAP 3.15.1 + Magic UI + Motion v15 stack.
---

# Web Design & Creative Coding Rules (Default Web Builder)

## 1. Anti-Template Manifesto (No "AI Slop")
- **Zero generic SaaS layouts:** no purple gradients, 3-column icon grids, glass blobs, or card decks.
- **No filler copy:** punchy editorial copy; art-direct each page (brutalist, cinematic, editorial, tactile); display + mono type, oversized `clamp()` headlines, full-bleed frames; 1 surface, 1 ink, 1 accent.

## 2. Mandatory 5-Part Creative & Motion Stack
Every website, landing page, portfolio, web UI, or single-file HTML MUST use all five parts:
- **p5.js `2.4.0`** — generative 2D canvas background, particle/noise field, or interactive sketch. Instance mode; initialize in `p.setup`; `p.pixelDensity(Math.min(window.devicePixelRatio || 1, 2))`; pause via `p.noLoop()`/`p.loop()` with `IntersectionObserver`; static `p.redraw()` under reduced motion. Put `<script>try{localStorage.setItem(navigator.language+"-2.4.0","{}")}catch(e){}</script>` before the p5 tag to skip p5 2.4.0's missing-locale fetch (zero 404s).
- **Three.js `r188+` (`0.188.0`)** — 3D hero, orbital/wireframe, or spatial depth. Import `WebGPURenderer` from `three/webgpu` via import map; `await renderer.init()`; explicit `forceWebGL: true` WebGL 2 fallback, then CSS fallback. Cap `setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))` (`Math.min(window.devicePixelRatio, 2)` cap); light mobile geometry; pause rAF via `IntersectionObserver` + `document.hidden`; dispose on unmount.
- **GSAP `3.15.1+` with `ScrollTrigger` + `SplitText`** — scroll-linked choreography, staggered reveals, pinned storytelling, scrub tracks, hero entrance. `gsap.registerPlugin(ScrollTrigger, SplitText)`; split headlines accessibly; animate from visible content with `gsap.from()`.
- **Magic UI (`magicui.design`)** — bento, `BorderBeam`, `AnimatedBeam`, `Marquee`, `ShimmerButton`, `AnimatedShinyText`, `TextAnimate`/`BlurFade`, `MagicCard`. React/Next.js + Tailwind MUST use real components (`npx shadcn@latest init` once, `npx shadcn@latest add @magicui/<slug>`, import from `@/components/ui/<slug>`). Single-file HTML recreates lightweight CSS/JS equivalents with no Magic UI CDN, paused under reduced motion.
- **Motion `v15+` (`motion.dev`, `15.0.3`)** — spring hover/tap, micro-interactions, layout, mount/unmount. React/Next: install only `motion@^15.0.3`, `import { motion, AnimatePresence, MotionConfig } from "motion/react"`, wrap in `<MotionConfig reducedMotion="user">`. Single-file: `window.Motion` (`animate`, `spring`, `hover`, `press`, `stagger`, `inView`).

## 3. Ownership & Conflict Rules
- **GSAP owns scroll/timelines** (transform, opacity, clip-path on scroll targets). **Motion owns component state, gestures, layout, mount/unmount.** Never animate the same CSS property on the same DOM element with both GSAP and Motion; put one on a wrapper element.
- p5/Three own their canvas only; Magic UI keyframes target other properties. One hero anchor; text readable above canvases.

## 4. Performance & Accessibility
- **`prefers-reduced-motion` is mandatory:** CSS `@media (prefers-reduced-motion: reduce)` disables/shortens transitions, animations, marquee/beam loops, and smooth scroll; JS checks `matchMedia('(prefers-reduced-motion: reduce)')`, skips GSAP pins/scrub/timelines, uses `MotionConfig reducedMotion="user"`, and renders static p5/Three frames. Content stays visible if JS/CDN fails.
- Pause offscreen p5/Three loops with `IntersectionObserver` (Three also on `visibilitychange`). Animate only `transform`, `opacity`, `clip-path`; avoid layout thrash. Responsive at 1440px+/tablet/375px with zero overflow and strong contrast/focus.

## 5. Verified Single-File HTML CDN Loading
Use pinned jsDelivr URLs: `cdn.jsdelivr.net/npm/p5@2.4.0/lib/p5.min.js`; `cdn.jsdelivr.net/npm/three@0.188.0/build/three.module.min.js`, `cdn.jsdelivr.net/npm/three@0.188.0/build/three.webgpu.min.js`, `three.tsl.min.js`; `cdn.jsdelivr.net/npm/gsap@3.15.1/dist/gsap.min.js`, `ScrollTrigger.min.js`, `cdn.jsdelivr.net/npm/gsap@3.15.1/dist/SplitText.min.js`; `cdn.jsdelivr.net/npm/motion@15.0.3/dist/motion.js`. Load classic scripts before inline code, feature-detect globals, use a Three import map, put the p5 seed before p5, import `three/webgpu` in a module script.
- React/Next.js + Tailwind: install pinned packages + real Magic UI via shadcn; `"use client"`; dynamic-import canvases (`ssr: false`); clean up p5, Three, ScrollTrigger/SplitText, observers, rAF.

## 6. Verification Checklist
- [ ] All five parts initialized; no duplicate libraries/versions.
- [ ] p5/Three pause offscreen; DPR capped at 2; mobile GPU respected.
- [ ] No GSAP/Motion conflict; smooth scroll triggers/pins.
- [ ] Reduced-motion and CDN-failure states stay static and readable.
- [ ] 1440px+/tablet/375px responsive; zero console errors.
