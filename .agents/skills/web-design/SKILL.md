---
name: web-design
description: Builds award-winning, viral-style interactive websites, scrollytelling product showcases, and high-FPS 3D web experiences.
---

# Web Design & Creative Coding Rules

## 1. Anti-Template Manifesto (No "AI Slop")
- **Zero generic SaaS layouts:** Never use purple/indigo gradient hero sections, generic 3-column icon grids, floating glassmorphic blobs, or sterile card decks.
- **No filler copy:** Write punchy, editorial, high-contrast copy that fits the brand’s exact voice—short headlines, strong verbs, and real specs.
- **Intentional aesthetic:** Every site must feel custom art-directed (brutalist industrial, hyper-cinematic dark mode, high-fashion editorial, or tactile showroom).

## 2. Typography, Color & Spatial Rhythm
- **Display + Technical pairings:** Pair a bold display font (*Clash Display*, *Syne*, *Anton*, *Bebas Neue*) with a crisp monospace font (*JetBrains Mono*, *Space Mono*) for specs, coordinates, and UI metadata.
- **Asymmetric, cinematic layout:** Use oversized viewport typography (`clamp()`), full-bleed frames, hairline borders (`1px solid`), generous negative space, and intentional overlap between text and 3D layers.
- **Disciplined color:** 1 dominant surface color (e.g., `#050505`, `#0e0e0e`, or `#f4f4f0`), 1 high-contrast ink color, and **at most 1 razor-sharp accent color**.

## 3. Core Tech Stack (Scroll-Driven & 3D)
- **Framework:** React (Vite or Next.js) + Tailwind CSS.
- **Smooth Scroll:** Lenis synchronized directly with GSAP’s ticker (`gsap.ticker.add`) so scroll physics never desync.
- **Choreography:** GSAP + `ScrollTrigger` for pinned sections, horizontal scroll tracks, masked `yPercent` text reveals, and camera scrubbing.
- **3D Engine:** Three.js / React Three Fiber (`@react-three/fiber`) + `@react-three/drei` for `.glb`/`.gltf` loading, HDRI lighting, and camera rigs.

## 4. Viral 3D & Scrollytelling Mechanics
- **Scroll-synced camera:** Bind `ScrollTrigger` (`scrub: 1`) directly to 3D camera position, rotation, target, and model animations.
- **Cinematic lighting:** Use `<Environment />` (HDRI), directional rim lights, `<ContactShadows />`, and selective bloom/vignette via `@react-three/postprocessing` instead of flat `ambientLight`.
- **Interactive micro-physics:** Add subtle cursor-driven parallax and magnetic buttons.
- **Framing & HUD:** Layer minimal fixed HUD elements over the canvas—index markers (`01 / 04`), scroll progress bars, and callouts fading at exact scroll milestones.

## 5. Performance & Asset Optimization
- **Target 60fps:** Animate only `transform`, `opacity`, and `clip-path`. Never animate `width`, `height`, `top`, `left`, or CSS `filter: blur()` on scroll.
- **Model discipline:** Use Draco/Meshopt-compressed `.glb` assets and include a styled **cinematic preloader**.
- **Mobile fallback:** Cap DPR (`dpr={[1, 2]}`), disable heavy shaders on small viewports, and simplify camera tracks on mobile.

## 6. Verification Checklist
- [ ] Lenis + ScrollTrigger scroll smoothly with zero jitter or stuck pins.
- [ ] Text overlays stay razor-sharp and readable against the 3D canvas at every keyframe.
- [ ] Responsive on desktop (1440px+), tablet, and mobile (375px) with no horizontal overflow.
- [ ] Includes `Suspense` loader and `prefers-reduced-motion` support.
