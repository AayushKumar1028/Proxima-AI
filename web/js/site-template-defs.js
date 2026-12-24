/* Website Builder starter templates and shared site runtime.
 * Exports exact CDN pins, base CSS, base app.js, and the five curated site definitions.
 */

export const SITE_CDN = {
  p5: "https://cdn.jsdelivr.net/npm/p5@2.4.0/lib/p5.min.js",
  three: "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.module.min.js",
  threeWebgpu: "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.webgpu.min.js",
  threeTsl: "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.tsl.min.js",
  threeAddons: "https://cdn.jsdelivr.net/npm/three@0.188.0/examples/jsm/",
  gsap: "https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/gsap.min.js",
  scrollTrigger: "https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/ScrollTrigger.min.js",
  splitText: "https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/SplitText.min.js",
  motion: "https://cdn.jsdelivr.net/npm/motion@15.0.3/dist/motion.js",
};

export const SITE_IMPORT_MAP = {
  imports: {
    three: SITE_CDN.three,
    "three/webgpu": SITE_CDN.threeWebgpu,
    "three/tsl": SITE_CDN.threeTsl,
    "three/addons/": SITE_CDN.threeAddons,
  },
};

export const SITE_BASE_CSS = `
*,*::before,*::after{box-sizing:border-box}
html{scroll-behavior:smooth;-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;min-height:100vh;overflow-x:clip;background:var(--paper);color:var(--ink);font-family:var(--body);font-size:16px;line-height:1.55;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
::selection{background:var(--accent);color:var(--accent-ink)}
a{color:inherit;text-decoration:none}
button{font:inherit;color:inherit;cursor:pointer}
img,svg,canvas{display:block;max-width:100%}
h1,h2,h3,h4,p,figure,ul,ol{margin:0}
ul,ol{padding:0;list-style:none}
[hidden]{display:none!important}
.skip-link{position:fixed;left:12px;top:-70px;z-index:90;padding:10px 14px;border-radius:6px;background:var(--ink);color:var(--paper);font-family:var(--mono);font-size:11px;font-weight:600}
.skip-link:focus{top:12px}
:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.wrap{width:min(1240px,calc(100% - 64px));margin-inline:auto}
.eyebrow{display:inline-flex;align-items:center;gap:8px;font-family:var(--mono);font-size:11px;font-weight:600;letter-spacing:.16em;line-height:1.45;text-transform:uppercase;color:var(--muted)}
.eyebrow::before{content:"";flex:none;width:22px;height:1px;background:var(--accent)}
.site-nav{position:sticky;top:0;z-index:50;display:flex;align-items:center;justify-content:space-between;gap:18px;min-height:66px;padding:12px 32px;border-bottom:1px solid var(--line);background:color-mix(in srgb,var(--paper) 86%,transparent);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
.brand{display:inline-flex;align-items:center;gap:9px;font-family:var(--mono);font-size:12px;font-weight:700;letter-spacing:.14em;line-height:1.2;text-transform:uppercase;white-space:nowrap}
.brand-dot{width:10px;height:10px;border-radius:3px;background:var(--accent);box-shadow:0 0 0 4px color-mix(in srgb,var(--accent) 20%,transparent)}
.nav-links{display:flex;align-items:center;gap:26px;min-width:0}
.nav-links a{position:relative;padding:6px 0;font-family:var(--mono);font-size:11px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);transition:color .15s ease}
.nav-links a:hover{color:var(--ink)}
.nav-links a::after{content:"";position:absolute;left:0;right:0;bottom:0;height:1px;background:var(--accent);transform:scaleX(0);transform-origin:left;transition:transform .2s ease}
.nav-links a:hover::after{transform:scaleX(1)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:46px;padding:11px 18px;border:1px solid var(--ink);border-radius:999px;background:transparent;color:var(--ink);font-family:var(--mono);font-size:11px;font-weight:600;letter-spacing:.08em;line-height:1.25;text-align:center;text-transform:uppercase;transition:transform .15s ease,background-color .15s ease,color .15s ease,filter .15s ease}
.btn:hover{transform:translateY(-2px)}
.btn-primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.btn-primary:hover{filter:brightness(1.06)}
.btn-ghost:hover{background:var(--ink);color:var(--paper)}
.nav-cta{min-height:38px;padding:8px 15px;font-size:10px}
.site-footer{border-top:1px solid var(--line);padding:34px 0 26px}
.foot-grid{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;flex-wrap:wrap}
.footer-note{max-width:52ch;font-size:13px;line-height:1.65;color:var(--muted)}
.stack-note{font-family:var(--mono);font-size:10px;letter-spacing:.06em;line-height:1.7;color:var(--muted);text-transform:uppercase}
.p5-stage{position:absolute;inset:0;z-index:0;overflow:hidden;pointer-events:none;opacity:.9}
.p5-stage canvas{width:100%!important;height:100%!important}
.three-stage{position:absolute;inset:0;z-index:1;overflow:hidden;pointer-events:none}
.three-canvas{position:absolute;inset:0;width:100%;height:100%;opacity:0;transition:opacity .5s ease}
.three-canvas.is-ready{opacity:1}
.three-fallback{position:absolute;left:50%;top:50%;width:min(56%,340px);aspect-ratio:1;transform:translate(-50%,-50%);border-radius:50%;background:radial-gradient(circle at 35% 30%,var(--accent) 0,color-mix(in srgb,var(--accent) 45%,var(--paper)) 34%,color-mix(in srgb,var(--accent-2) 45%,var(--paper)) 62%,transparent 72%);opacity:.95;transition:opacity .4s ease}
.three-fallback::before{content:"";position:absolute;inset:12%;border:1px solid color-mix(in srgb,var(--ink) 34%,transparent);border-radius:50%;transform:rotate(-24deg) scaleY(.46)}
.three-fallback::after{content:"";position:absolute;inset:22%;border-radius:50%;background:radial-gradient(circle at 30% 30%,rgba(255,255,255,.45),transparent 42%);mix-blend-mode:screen;animation:wbs-pulse 6s ease-in-out infinite}
.three-fallback.is-hidden{opacity:0}
.three-label{position:absolute;right:20px;bottom:18px;z-index:2;display:inline-flex;align-items:center;gap:7px;padding:6px 10px;border:1px solid var(--line);border-radius:999px;background:color-mix(in srgb,var(--paper) 76%,transparent);font-family:var(--mono);font-size:9px;letter-spacing:.1em;line-height:1.3;text-transform:uppercase;color:var(--muted);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.three-label::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 26%,transparent)}
.magic-marquee{display:flex;overflow:hidden;border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:var(--ink);color:var(--paper);padding:13px 0;user-select:none}
.magic-marquee-track{display:flex;flex:none;align-items:center;min-width:100%;animation:wbs-marquee 30s linear infinite;will-change:transform}
.magic-marquee-track span{flex:none;display:inline-flex;align-items:center;gap:22px;padding-right:22px;font-family:var(--mono);font-size:12px;font-weight:600;letter-spacing:.14em;line-height:1.4;text-transform:uppercase;white-space:nowrap}
.magic-marquee-track span::after{content:"✦";color:var(--accent)}
.magic-shimmer{background:linear-gradient(100deg,var(--ink) 20%,var(--accent) 42%,var(--ink) 64%);background-size:220% auto;-webkit-background-clip:text;background-clip:text;color:transparent;animation:wbs-shimmer 5s linear infinite}
.magic-border{position:relative;border-radius:18px;background:var(--surface);border:1px solid var(--line);overflow:hidden}
.magic-border::before{content:"";position:absolute;inset:-1px;border-radius:inherit;padding:1px;background:conic-gradient(from var(--wbs-angle,0deg),transparent 0 62%,var(--accent) 78%,var(--accent-2) 90%,transparent 100%);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;animation:wbs-orbit 6s linear infinite;pointer-events:none;opacity:.9}
.magic-bento{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:14px}
.reveal{will-change:transform,opacity}
.split-line{display:block;overflow:hidden}
@keyframes wbs-marquee{from{transform:translateX(0)}to{transform:translateX(-100%)}}
@keyframes wbs-shimmer{to{background-position:-220% center}}
@keyframes wbs-orbit{to{--wbs-angle:360deg}}
@keyframes wbs-pulse{0%,100%{transform:scale(.96);opacity:.7}50%{transform:scale(1.04);opacity:1}}
@property --wbs-angle{syntax:"<angle>";initial-value:0deg;inherits:false}
@media (max-width:960px){.wrap{width:calc(100% - 40px)}.site-nav{padding:12px 20px}.nav-links{gap:16px}}
@media (max-width:640px){.wrap{width:calc(100% - 32px)}.site-nav{padding:10px 16px;min-height:58px}.nav-links{display:none}.nav-cta{min-height:40px;padding:8px 12px}.btn{min-height:44px;padding:10px 15px}.three-label{right:12px;bottom:12px}.foot-grid{flex-direction:column}.magic-marquee-track span{font-size:10px;gap:14px;padding-right:14px}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}*,*::before,*::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}.magic-marquee-track{animation:none;transform:none}.magic-border::before{animation:none}.three-fallback::after{animation:none}.magic-shimmer{animation:none;color:var(--ink);background:none}}
html.reduced-motion{scroll-behavior:auto}
html.reduced-motion *,html.reduced-motion *::before,html.reduced-motion *::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important}
html.reduced-motion .magic-marquee-track{animation:none;transform:none}
html.reduced-motion .magic-border::before{animation:none}
html.reduced-motion .magic-shimmer{animation:none;color:var(--ink);background:none}
@media print{body{background:#fff!important;color:#111!important}.p5-stage,.three-stage,.three-fallback,.site-nav,.site-footer,.magic-marquee{display:none!important}section{padding:24px 0!important;min-height:0!important;background:#fff!important}.wrap{width:100%!important}}
`;

export const SITE_BASE_JS = `(function () {
  "use strict";
  var root = document.documentElement;
  var reducedMotion = window.__PROXIMA_REDUCED_MOTION__ === true || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  root.classList.toggle("reduced-motion", reducedMotion);
  root.setAttribute("data-reduced-motion", reducedMotion ? "true" : "false");
  var body = document.body;
  var sketchMode = body.getAttribute("data-sketch") || "flow";
  var threeShape = body.getAttribute("data-shape") || "knot";
  var styles = window.getComputedStyle(root);
  var accent = (styles.getPropertyValue("--accent") || "").trim() || "#ff6a3d";
  var accent2 = (styles.getPropertyValue("--accent-2") || "").trim() || "#ffd166";
  var ink = (styles.getPropertyValue("--ink") || "").trim() || "#f4f4ef";

  function initP5() {
    var host = document.getElementById("p5-stage");
    if (!host || typeof window.p5 !== "function") return;
    var observer = null;
    new p5((p) => {
      var bits = [];
      var staticFrame = false;
      function seedBits() {
        bits = [];
        var count = sketchMode === "matrix" ? 0 : Math.max(26, Math.min(76, Math.round(p.width / 18)));
        for (var i = 0; i < count; i += 1) {
          bits.push({ x: p.random(p.width), y: p.random(p.height), s: p.random(0.6, 2.4), vx: p.random(-0.35, 0.35), vy: p.random(-0.28, 0.28), phase: p.random(6.28) });
        }
      }
      function drawSketch() {
        p.clear();
        var dark = window.getComputedStyle(root).getPropertyValue("--ink").indexOf("#f") >= 0;
        if (sketchMode === "grid") {
          p.noFill();
          var gap = Math.max(26, Math.round(p.width / 34));
          for (var x = 0; x <= p.width; x += gap) {
            var wave = Math.sin(x * 0.012 + p.frameCount * 0.015) * 0.5 + 0.5;
            p.stroke(dark ? 255 : 20, dark ? 255 : 20, dark ? 255 : 20, 10 + wave * 26);
            p.strokeWeight(1);
            p.line(x, 0, x, p.height);
          }
          var scan = (p.frameCount * 2.4) % (p.height + 120) - 60;
          p.stroke(accent);
          p.strokeWeight(1.4);
          for (var r = 0; r < 3; r += 1) p.line(0, scan + r * 16, p.width, scan + r * 16);
          return;
        }
        if (sketchMode === "matrix") {
          p.noStroke();
          var step = Math.max(22, Math.round(p.width / 30));
          for (var mx = 0; mx < p.width; mx += step) {
            for (var my = 0; my < p.height; my += step) {
              var d = p.dist(mx, my, p.width * 0.72, p.height * 0.35);
              var pulse = 0.5 + 0.5 * Math.sin(d * 0.02 - p.frameCount * 0.045);
              p.fill(pulse > 0.72 ? accent : ink, pulse > 0.72 ? 190 : 34);
              p.circle(mx, my, 1.2 + pulse * 2.4);
            }
          }
          return;
        }
        if (sketchMode === "orbit") {
          p.noFill();
          var cx = p.width * 0.56;
          var cy = p.height * 0.42;
          for (var ring = 0; ring < 5; ring += 1) {
            var rad = Math.min(p.width, p.height) * (0.14 + ring * 0.105);
            p.stroke(ring % 2 === 0 ? accent : accent2, 65 - ring * 8);
            p.strokeWeight(1);
            p.ellipse(cx, cy, rad * 2, rad * 2 * (0.38 + ring * 0.08));
            var ang = p.frameCount * 0.012 * (ring + 1) + ring;
            p.fill(accent);
            p.noStroke();
            p.circle(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad * (0.38 + ring * 0.08), 3.4);
          }
          return;
        }
        if (sketchMode === "wave") {
          p.noFill();
          for (var w = 0; w < 7; w += 1) {
            p.stroke(w % 3 === 0 ? accent : accent2, 34 + w * 7);
            p.strokeWeight(w === 0 ? 1.8 : 1);
            p.beginShape();
            for (var wx = 0; wx <= p.width; wx += 12) {
              var wy = p.height * 0.56 + Math.sin(wx * 0.006 + p.frameCount * 0.02 + w * 0.6) * (24 + w * 16) * Math.sin(wx * 0.002 + w);
              p.vertex(wx, wy);
            }
            p.endShape();
          }
          return;
        }
        p.noStroke();
        for (var i = 0; i < bits.length; i += 1) {
          var b = bits[i];
          if (!staticFrame) {
            b.x += b.vx + Math.cos(b.phase + p.frameCount * 0.012) * 0.16;
            b.y += b.vy + Math.sin(b.phase + p.frameCount * 0.01) * 0.16;
            if (b.x < -12) b.x = p.width + 12;
            if (b.x > p.width + 12) b.x = -12;
            if (b.y < -12) b.y = p.height + 12;
            if (b.y > p.height + 12) b.y = -12;
          }
          p.fill(i % 4 === 0 ? accent : ink, i % 4 === 0 ? 125 : 42);
          p.circle(b.x, b.y, b.s);
        }
        p.stroke(ink, 20);
        p.strokeWeight(0.7);
        for (var a = 0; a < bits.length; a += 1) {
          for (var b2 = a + 1; b2 < bits.length; b2 += 1) {
            var dist = p.dist(bits[a].x, bits[a].y, bits[b2].x, bits[b2].y);
            if (dist < 108) p.line(bits[a].x, bits[a].y, bits[b2].x, bits[b2].y);
          }
        }
      }
      p.setup = function () {
        var rect = host.getBoundingClientRect();
        var c = p.createCanvas(Math.max(320, Math.round(rect.width || window.innerWidth)), Math.max(360, Math.round(rect.height || 560)));
        c.parent(host);
        p.pixelDensity(Math.min(window.devicePixelRatio || 1, 2));
        seedBits();
        if (reducedMotion) {
          staticFrame = true;
          drawSketch();
          p.noLoop();
          p.redraw();
        }
        if (typeof IntersectionObserver === "function") {
          observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
              if (reducedMotion) return;
              if (entry.isIntersecting) p.loop(); else p.noLoop();
            });
          }, { threshold: 0.02 });
          observer.observe(host);
        }
      };
      p.windowResized = function () {
        var rect = host.getBoundingClientRect();
        if (!rect.width) return;
        p.resizeCanvas(Math.round(rect.width), Math.max(360, Math.round(rect.height || 560)));
        seedBits();
        if (staticFrame) drawSketch();
      };
      p.draw = function () { drawSketch(); };
    }, host);
  }

  async function initThree() {
    var canvas = document.getElementById("three-hero");
    if (!canvas) return;
    var fallback = canvas.parentElement ? canvas.parentElement.querySelector(".three-fallback") : document.querySelector(".three-fallback");
    function showFallback() {
      canvas.classList.remove("is-ready");
      if (fallback) fallback.classList.remove("is-hidden");
    }
    var THREE;
    var WebGPURenderer;
    try {
      THREE = await import("three");
      var webgpu = await import("three/webgpu");
      WebGPURenderer = webgpu.WebGPURenderer;
      if (!THREE || !WebGPURenderer) throw new Error("three unavailable");
    } catch (error) { showFallback(); return; }
    var renderer = null;
    try {
      renderer = new WebGPURenderer({ canvas: canvas, antialias: true });
      await renderer.init();
    } catch (error) {
      try {
        renderer = new WebGPURenderer({ canvas: canvas, antialias: true, forceWebGL: true });
        await renderer.init();
      } catch (fallbackError) { showFallback(); return; }
    }
    var scene;
    var camera;
    var geometry;
    var material;
    var mesh;
    var group;
    var rafId = 0;
    var visible = true;
    var observer = null;
    try {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
      camera.position.set(0, 0, 5.1);
      if (threeShape === "knot") geometry = new THREE.TorusKnotGeometry(0.95, 0.27, 160, 28);
      else if (threeShape === "ico") geometry = new THREE.IcosahedronGeometry(1.25, 1);
      else if (threeShape === "octa") geometry = new THREE.OctahedronGeometry(1.22, 0);
      else if (threeShape === "ring") geometry = new THREE.TorusGeometry(1.12, 0.27, 32, 120);
      else geometry = new THREE.TorusKnotGeometry(0.9, 0.24, 140, 22);
      material = new THREE.MeshStandardMaterial({ color: new THREE.Color(accent), metalness: 0.72, roughness: 0.24, flatShading: threeShape === "octa" });
      mesh = new THREE.Mesh(geometry, material);
      var wireGeometry = geometry.clone ? geometry.clone() : geometry;
      var wireMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(accent2), wireframe: true, transparent: true, opacity: 0.24 });
      var wire = new THREE.Mesh(wireGeometry, wireMaterial);
      wire.scale.setScalar(1.035);
      group = new THREE.Group();
      group.add(mesh);
      group.add(wire);
      scene.add(group);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x161616, 1.8));
      var key = new THREE.DirectionalLight(0xffffff, 2.4);
      key.position.set(3.4, 4.2, 4.6);
      scene.add(key);
      var rim = new THREE.DirectionalLight(new THREE.Color(accent2), 1.5);
      rim.position.set(-4, -2, 2.5);
      scene.add(rim);
      function size() {
        var rect = canvas.getBoundingClientRect();
        var w = Math.max(160, Math.round(rect.width || 360));
        var h = Math.max(160, Math.round(rect.height || 360));
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
      function draw(now) {
        if (!visible || document.hidden) { rafId = 0; return; }
        var t = (now || 0) * 0.00022;
        group.rotation.y = 0.6 + t * 1.4;
        group.rotation.x = 0.28 + Math.sin(t * 1.6) * 0.18;
        renderer.render(scene, camera);
        if (!reducedMotion) rafId = requestAnimationFrame(draw);
      }
      function start() {
        if (rafId) return;
        if (reducedMotion) {
          group.rotation.set(0.32, 0.72, 0.05);
          renderer.render(scene, camera);
          return;
        }
        rafId = requestAnimationFrame(draw);
      }
      function stop() {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
      }
      size();
      try { renderer.render(scene, camera); } catch (error) {}
      canvas.classList.add("is-ready");
      if (fallback) fallback.classList.add("is-hidden");
      start();
      if (typeof IntersectionObserver === "function") {
        observer = new IntersectionObserver(function (entries) {
          entries.forEach(function (entry) {
            visible = entry.isIntersecting;
            if (visible && !document.hidden) start(); else stop();
          });
        }, { threshold: 0.02 });
        observer.observe(canvas);
      }
      document.addEventListener("visibilitychange", function () {
        if (document.hidden) stop();
        else if (visible) start();
      });
      window.addEventListener("resize", function () {
        size();
        if (reducedMotion) renderer.render(scene, camera);
      });
      window.addEventListener("pagehide", function () {
        stop();
        if (observer) observer.disconnect();
        try { geometry.dispose(); material.dispose(); wireMaterial.dispose(); if (renderer.dispose) renderer.dispose(); } catch (error) {}
      }, { once: true });
    } catch (error) { showFallback(); return; }
  }

  function initGsap() {
    if (reducedMotion || !window.gsap) return;
    var ScrollTrigger = window.ScrollTrigger;
    var SplitText = window.SplitText;
    if (ScrollTrigger && SplitText) {
      gsap.registerPlugin(ScrollTrigger, SplitText);
    } else if (ScrollTrigger) {
      gsap.registerPlugin(ScrollTrigger);
    }
    var heroTitle = document.querySelector("[data-split]");
    if (heroTitle && SplitText) {
      try {
        var split = new SplitText(heroTitle, { type: "lines,words", linesClass: "split-line" });
        gsap.from(split.words, { yPercent: 110, opacity: 0, duration: 0.9, stagger: 0.035, ease: "power3.out" });
      } catch (error) {}
    }
    try {
      if (ScrollTrigger) {
        gsap.utils.toArray("[data-reveal]").forEach(function (el) {
          gsap.from(el, { y: 34, opacity: 0, duration: 0.8, ease: "power2.out", scrollTrigger: { trigger: el, start: "top 86%", once: true } });
        });
        gsap.utils.toArray("[data-pin]").forEach(function (section) {
          if (window.innerWidth < 900) return;
          var cards = section.querySelectorAll("[data-pin-card]");
          if (!cards.length) return;
          gsap.to(cards, {
            y: function (i) { return i * -24; },
            ease: "none",
            scrollTrigger: { trigger: section, start: "top top", end: "+=55%", pin: true, scrub: 0.8 }
          });
        });
      } else {
        document.querySelectorAll("[data-reveal]").forEach(function (el) { el.classList.add("is-visible"); });
      }
    } catch (error) {}
  }

  function initMotion() {
    var MotionLib = window.Motion;
    if (!MotionLib || typeof MotionLib.animate !== "function") return;
    function spring(el, values) {
      try { MotionLib.animate(el, values, { type: "spring", stiffness: 320, damping: 22, mass: 0.6 }); } catch (error) {}
    }
    document.querySelectorAll("[data-magnetic]").forEach(function (el) {
      el.addEventListener("pointerenter", function () { if (!reducedMotion) spring(el, { scale: 1.035, y: -2 }); });
      el.addEventListener("pointerleave", function () { if (!reducedMotion) spring(el, { scale: 1, y: 0 }); });
      el.addEventListener("pointerdown", function () { if (!reducedMotion) spring(el, { scale: 0.97 }); });
      el.addEventListener("pointerup", function () { if (!reducedMotion) spring(el, { scale: 1 }); });
    });
  }

  function initLinks() {
    document.addEventListener("click", function (event) {
      var target = event.target && event.target.closest ? event.target.closest("[data-print]") : null;
      if (target) {
        if (typeof window.print === "function") window.print();
        return;
      }
      var anchor = event.target && event.target.closest ? event.target.closest('a[href^="#"]') : null;
      if (!anchor) return;
      var id = anchor.getAttribute("href");
      if (!id || id === "#") return;
      var dest = document.querySelector(id);
      if (!dest) return;
      event.preventDefault();
      dest.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    });
  }

  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || typeof data !== "object" || data.type !== "proxima-site-reduced-motion") return;
    reducedMotion = Boolean(data.reduced);
    root.classList.toggle("reduced-motion", reducedMotion);
    root.setAttribute("data-reduced-motion", reducedMotion ? "true" : "false");
  });

  initLinks();
  initP5();
  initThree().catch(function () {});
  initGsap();
  initMotion();
})();`;

export const SITE_TEMPLATE_DEFS = [
  {
    id: "portfolio",
    name: "Portfolio",
    tagline: "Editorial portfolio with a case-study index and cinematic project reels.",
    blurb: "Warm paper, oversized serif type, and an asymmetric work index.",
    prompt: "Build an editorial portfolio website for a designer with an asymmetric project index, oversized serif type, warm paper tones, and a bold accent color. Include an about section, three case studies, a contact section, and the full Proxima 5-part creative and motion stack: p5.js 2.4.0 generative canvas, Three.js r188 WebGPURenderer hero with WebGL 2 fallback, GSAP 3.15.1 ScrollTrigger + SplitText, Magic UI patterns, and Motion v15 micro-interactions with prefers-reduced-motion support and responsive 375px / 768px / 1440px layouts.",
    title: "Mara Voss — Independent Designer",
    paper: "#F2EBDD",
    ink: "#17130F",
    accent: "#E24B2D",
    accent2: "#2E6B5E",
    accentInk: "#FFF4EA",
    surface: "#E8DDC9",
    display: "\"Iowan Old Style\", \"Palatino Linotype\", Palatino, Georgia, serif",
    body: "\"Helvetica Neue\", Helvetica, Arial, sans-serif",
    mono: "ui-monospace, \"SFMono-Regular\", Menlo, Consolas, monospace",
    sketch: "flow",
    shape: "knot",
    bodyHtml: `
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-nav">
  <a class="brand" href="#top"><span class="brand-dot" aria-hidden="true"></span>Mara Voss</a>
  <nav class="nav-links" aria-label="Primary"><a href="#work">Work</a><a href="#studio">Studio</a><a href="#contact">Contact</a></nav>
  <a class="btn btn-primary nav-cta" data-magnetic href="#contact">Start a project</a>
</header>
<main id="main">
  <section class="folio-hero" id="top">
    <div id="p5-stage" class="p5-stage" aria-hidden="true"></div>
    <div class="wrap folio-hero-grid">
      <div class="folio-copy">
        <p class="eyebrow">Independent designer &amp; art director · Lisbon / remote</p>
        <h1 class="folio-title" data-split>Design that stays <em>unfinished</em> in your head.</h1>
        <p class="folio-lede">Brand worlds, editorial systems, and digital campaigns for studios that would rather be remembered than liked.</p>
        <div class="folio-actions"><a class="btn btn-primary" data-magnetic href="#work">View selected work</a><a class="btn btn-ghost" data-magnetic href="#studio">Read studio notes</a></div>
        <dl class="folio-stats"><div><dt>12 yrs</dt><dd>independent practice</dd></div><div><dt>46</dt><dd>launches shipped</dd></div><div><dt>3</dt><dd>continents</dd></div></dl>
      </div>
      <div class="folio-hero-art">
        <div class="three-stage"><canvas id="three-hero" class="three-canvas" aria-hidden="true"></canvas><div class="three-fallback" aria-hidden="true"></div></div>
        <span class="three-label">WebGPU study 01</span>
      </div>
    </div>
    <span class="folio-stamp" aria-hidden="true">PORTFOLIO<br>2026</span>
  </section>
  <div class="magic-marquee" aria-hidden="true"><div class="magic-marquee-track"><span>Identity systems</span><span>Art direction</span><span>Packaging</span><span>Digital campaigns</span><span>Editorial</span></div><div class="magic-marquee-track"><span>Identity systems</span><span>Art direction</span><span>Packaging</span><span>Digital campaigns</span><span>Editorial</span></div></div>
  <section class="folio-work wrap" id="work">
    <header class="section-head reveal" data-reveal><p class="eyebrow">Selected work</p><h2>Three projects, <span class="magic-shimmer">one obsession</span>.</h2><p class="section-note">Each identity is built to move: posters, product, motion, and a voice that holds up in the wild.</p></header>
    <div class="folio-projects">
      <article class="folio-project magic-border reveal" data-reveal><div class="folio-art folio-art-a" aria-hidden="true"><span>01</span></div><div class="folio-project-copy"><p class="eyebrow">Identity · Packaging</p><h3>Field Notes</h3><p>A field-ready stationery system for a landscape architecture studio. Recycled stocks, two ink plates, zero gloss.</p><ul class="folio-tags"><li>Brand system</li><li>Print</li><li>Art direction</li></ul></div></article>
      <article class="folio-project magic-border reveal" data-reveal><div class="folio-art folio-art-b" aria-hidden="true"><span>02</span></div><div class="folio-project-copy"><p class="eyebrow">Campaign · Motion</p><h3>Salt &amp; Cedar</h3><p>A coastal restaurant launch with hand-cut type, tide charts, and a menu that behaves like a small magazine.</p><ul class="folio-tags"><li>Campaign</li><li>Motion</li><li>Web</li></ul></div></article>
      <article class="folio-project magic-border reveal" data-reveal><div class="folio-art folio-art-c" aria-hidden="true"><span>03</span></div><div class="folio-project-copy"><p class="eyebrow">Digital product</p><h3>Northline</h3><p>A calmer interface for a freight visibility platform. Dense data, generous space, and one strong orange signal.</p><ul class="folio-tags"><li>Product</li><li>Design system</li><li>Prototype</li></ul></div></article>
    </div>
  </section>
  <section class="folio-studio" id="studio">
    <div class="wrap folio-studio-grid">
      <div class="folio-studio-copy" data-reveal><p class="eyebrow">Studio notes</p><h2>Small studio.<br>Sharp edits.</h2><p>I work directly with founders and in-house teams, from first sketch to final artwork. No account layer, no handoff fog.</p><button class="btn btn-ghost" type="button" data-print data-magnetic>Print studio one-pager</button></div>
      <div class="magic-bento folio-bento">
        <article class="folio-note magic-border reveal" data-reveal><span>01</span><h3>Strategy before style</h3><p>Positioning, naming, and a visual idea that can survive a hundred touchpoints.</p></article>
        <article class="folio-note magic-border reveal" data-reveal><span>02</span><h3>Systems with a pulse</h3><p>Type, grid, and motion rules that let a small team ship like a large one.</p></article>
        <article class="folio-note magic-border reveal" data-reveal><span>03</span><h3>Made to be printed</h3><p>Ink, paper, and finish chosen together, not bolted on at the end.</p></article>
      </div>
    </div>
  </section>
  <section class="folio-contact wrap" id="contact" data-reveal>
    <div><p class="eyebrow">Next project</p><h2>Have something <em>strange</em> in mind?</h2></div>
    <div class="folio-contact-side"><p>Tell me what you are launching, what is getting in the way, and when it needs to be real.</p><a class="btn btn-primary" data-magnetic href="mailto:hello@example.com">hello@example.com</a></div>
  </section>
</main>
<footer class="site-footer"><div class="wrap foot-grid"><p class="footer-note">Mara Voss is a sample portfolio template. Replace the copy, projects, and contact link with your own work before publishing.</p><p class="stack-note">p5.js 2.4.0 · Three.js r188 · GSAP 3.15.1 · Magic UI patterns · Motion 15</p></div></footer>`,
    css: `
.folio-hero{position:relative;display:flex;align-items:center;min-height:min(760px,92vh);padding:74px 0 90px;overflow:hidden;background:radial-gradient(circle at 76% 36%,color-mix(in srgb,var(--accent) 13%,var(--paper)),transparent 46%),var(--paper)}
.folio-hero .p5-stage{opacity:.8}
.folio-hero-grid{position:relative;z-index:3;display:grid;grid-template-columns:minmax(0,1.14fr) minmax(0,.86fr);gap:36px;align-items:center}
.folio-copy{min-width:0}
.folio-title{font-family:var(--display);font-weight:600;font-size:clamp(54px,8.4vw,126px);line-height:.89;letter-spacing:-.045em;margin:20px 0 26px;max-width:11ch;text-wrap:balance}
.folio-title em{font-style:italic;color:var(--accent)}
.folio-lede{max-width:46ch;font-size:clamp(16px,1.45vw,19px);line-height:1.62;color:color-mix(in srgb,var(--ink) 82%,transparent)}
.folio-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:28px}
.folio-stats{display:flex;flex-wrap:wrap;gap:24px 34px;margin:40px 0 0;padding-top:22px;border-top:1px solid var(--line)}
.folio-stats dt{font-family:var(--display);font-size:28px;line-height:1.1;letter-spacing:-.02em}
.folio-stats dd{margin:4px 0 0;font-family:var(--mono);font-size:9.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.folio-hero-art{position:relative;height:clamp(340px,42vw,540px);min-width:0;border:1px solid var(--line);border-radius:190px 190px 18px 18px;overflow:hidden;background:linear-gradient(155deg,var(--surface),color-mix(in srgb,var(--accent) 12%,var(--surface)))}
.folio-hero-art::after{content:"";position:absolute;inset:18px;border:1px solid color-mix(in srgb,var(--ink) 16%,transparent);border-radius:170px 170px 10px 10px;pointer-events:none;z-index:3}
.folio-stamp{position:absolute;right:22px;bottom:20px;z-index:4;font-family:var(--mono);font-size:9px;letter-spacing:.18em;line-height:1.7;text-align:right;color:var(--muted)}
.section-head{max-width:780px;margin-bottom:38px}
.section-head h2,.folio-studio-copy h2,.folio-contact h2{font-family:var(--display);font-weight:600;font-size:clamp(38px,5vw,74px);line-height:1;letter-spacing:-.035em;margin:14px 0 16px;text-wrap:balance}
.section-note{max-width:54ch;font-size:16px;line-height:1.65;color:var(--muted)}
.folio-work{padding:88px 0 72px}
.folio-projects{display:grid;gap:22px}
.folio-project{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:0;align-items:stretch}
.folio-project:nth-child(even){grid-template-columns:minmax(0,.85fr) minmax(0,1.15fr)}
.folio-project:nth-child(even) .folio-art{order:2}
.folio-art{position:relative;min-height:330px;overflow:hidden;background:var(--ink)}
.folio-art span{position:absolute;left:22px;bottom:14px;z-index:2;font-family:var(--display);font-size:72px;line-height:1;color:var(--paper);opacity:.92}
.folio-art-a{background:radial-gradient(circle at 28% 28%,#E24B2D 0 13%,transparent 14%),linear-gradient(135deg,#1B1510 0 46%,#D7C6A8 46% 62%,#2E6B5E 62% 100%)}
.folio-art-a::before{content:"";position:absolute;inset:14% 18%;border:1px solid rgba(255,255,255,.42);border-radius:50%;transform:rotate(-18deg) scaleY(.5)}
.folio-art-b{background:linear-gradient(150deg,#2E6B5E 0 46%,#F2EBDD 46% 54%,#17130F 54% 100%)}
.folio-art-b::before{content:"";position:absolute;left:18%;top:20%;width:46%;aspect-ratio:1;border:14px solid #E24B2D;border-radius:50%;opacity:.92}
.folio-art-b::after{content:"";position:absolute;right:16%;bottom:18%;width:30%;height:38%;border:1px solid rgba(242,235,221,.6);transform:rotate(14deg)}
.folio-art-c{background:linear-gradient(120deg,#17130F 0 42%,#E24B2D 42% 58%,#F2EBDD 58% 100%)}
.folio-art-c::before{content:"";position:absolute;inset:18% 22%;border:2px solid #17130F;border-radius:50%;background:repeating-linear-gradient(90deg,transparent 0 9px,rgba(23,19,15,.7) 9px 10px)}
.folio-project-copy{position:relative;z-index:2;display:flex;flex-direction:column;justify-content:center;gap:14px;padding:32px 34px;background:var(--surface)}
.folio-project-copy h3{font-family:var(--display);font-size:clamp(30px,3.4vw,46px);font-weight:600;line-height:1.05;letter-spacing:-.025em}
.folio-project-copy p{max-width:44ch;font-size:15px;line-height:1.68;color:var(--muted)}
.folio-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.folio-tags li{padding:4px 9px;border:1px solid var(--line);border-radius:999px;font-family:var(--mono);font-size:9px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.folio-studio{padding:82px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:var(--surface)}
.folio-studio-grid{display:grid;grid-template-columns:minmax(0,.78fr) minmax(0,1.22fr);gap:42px;align-items:start}
.folio-studio-copy p:not(.eyebrow){max-width:34ch;margin:0 0 24px;color:var(--muted);line-height:1.7}
.folio-bento .folio-note{grid-column:span 6;padding:24px;border-radius:16px}
.folio-bento .folio-note:first-child{grid-column:span 12}
.folio-note span{font-family:var(--mono);font-size:9px;letter-spacing:.14em;color:var(--accent)}
.folio-note h3{font-family:var(--display);font-size:clamp(22px,2.6vw,32px);font-weight:600;line-height:1.1;letter-spacing:-.02em;margin:16px 0 8px}
.folio-note p{font-size:14px;line-height:1.65;color:var(--muted);max-width:38ch}
.folio-contact{display:flex;justify-content:space-between;align-items:flex-end;gap:32px;padding:86px 0}
.folio-contact h2{max-width:10ch;margin-bottom:0}
.folio-contact h2 em{color:var(--accent);font-style:italic}
.folio-contact-side{max-width:38ch;display:flex;flex-direction:column;align-items:flex-start;gap:18px}
.folio-contact-side p{color:var(--muted);line-height:1.68}
@media (max-width:960px){.folio-hero-grid{grid-template-columns:1fr;gap:34px}.folio-hero-art{height:360px;border-radius:150px 150px 18px 18px}.folio-title{max-width:12ch}.folio-studio-grid{grid-template-columns:1fr}.folio-contact{flex-direction:column;align-items:flex-start}.folio-project,.folio-project:nth-child(even){grid-template-columns:1fr}.folio-project:nth-child(even) .folio-art{order:0}}
@media (max-width:640px){.folio-hero{min-height:0;padding:48px 0 60px}.folio-art{min-height:220px}.folio-project-copy{padding:22px 20px 26px}.folio-bento .folio-note,.folio-bento .folio-note:first-child{grid-column:span 12}.folio-work,.folio-studio,.folio-contact{padding:58px 0}.folio-stats{gap:18px 24px}.folio-stats dt{font-size:24px}.folio-contact h2{max-width:13ch}}
`,
    js: ""
  },
  {
    id: "saas",
    name: "SaaS Landing Page",
    tagline: "High-conversion product page with bento proof, pricing, and a live product frame.",
    blurb: "Near-black canvas, acid lime accents, mono labels, and sharp product UI.",
    prompt: "Build a high-conversion SaaS landing page for a finance operations product with a sharp near-black and acid-lime palette, oversized headline, bento proof cards, a mock product UI frame, pricing tiers, and a final call to action. Use the full Proxima 5-part creative and motion stack: p5.js 2.4.0 generative grid canvas, Three.js r188 WebGPURenderer hero with WebGL 2 fallback, GSAP 3.15.1 ScrollTrigger + SplitText pinned story, Magic UI bento/marquee/border-beam/shimmer patterns, and Motion v15 micro-interactions with prefers-reduced-motion support and responsive 375px / 768px / 1440px layouts.",
    title: "Ledgerline — Finance Operations OS",
    paper: "#07090A",
    ink: "#F4F5EF",
    accent: "#D8FF4A",
    accent2: "#79F2FF",
    accentInk: "#0B0D07",
    surface: "#111416",
    display: "\"Arial Black\", \"Helvetica Neue\", Impact, sans-serif",
    body: "\"Helvetica Neue\", Helvetica, Arial, sans-serif",
    mono: "ui-monospace, \"SFMono-Regular\", Menlo, Consolas, monospace",
    sketch: "grid",
    shape: "ico",
    bodyHtml: `
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-nav">
  <a class="brand" href="#top"><span class="brand-dot" aria-hidden="true"></span>Ledgerline</a>
  <nav class="nav-links" aria-label="Primary"><a href="#product">Product</a><a href="#workflow">Workflow</a><a href="#pricing">Pricing</a></nav>
  <a class="btn btn-primary nav-cta" data-magnetic href="#pricing">Start free</a>
</header>
<main id="main">
  <section class="saas-hero" id="top">
    <div id="p5-stage" class="p5-stage" aria-hidden="true"></div>
    <div class="wrap saas-hero-grid">
      <div class="saas-copy">
        <p class="eyebrow">Finance operations OS · Sample launch</p>
        <h1 class="saas-title" data-split>Close the books before the coffee cools.</h1>
        <p class="saas-lede">Ledgerline pulls invoices, approvals, and forecast into one calm workspace, so your team stops chasing spreadsheets and starts spotting what changed.</p>
        <div class="saas-actions"><a class="btn btn-primary" data-magnetic href="#pricing">Start free trial</a><a class="btn btn-ghost" data-magnetic href="#workflow">See the workflow</a></div>
        <p class="saas-micro"><span class="status-dot" aria-hidden="true"></span>No credit card required · sample product copy</p>
      </div>
      <div class="saas-hero-art">
        <div class="three-stage"><canvas id="three-hero" class="three-canvas" aria-hidden="true"></canvas><div class="three-fallback" aria-hidden="true"></div></div>
        <span class="three-label">Live ledger mesh</span>
      </div>
    </div>
  </section>
  <div class="magic-marquee" aria-hidden="true"><div class="magic-marquee-track"><span>Reconcile</span><span>Forecast</span><span>Approve</span><span>Audit</span><span>Report</span><span>Close faster</span></div><div class="magic-marquee-track"><span>Reconcile</span><span>Forecast</span><span>Approve</span><span>Audit</span><span>Report</span><span>Close faster</span></div></div>
  <section class="saas-product wrap" id="product">
    <header class="saas-section-head" data-reveal><p class="eyebrow">The workspace</p><h2>Every number has a <span class="magic-shimmer">paper trail</span>.</h2><p>One shared source of truth for month-end, with guardrails that feel like a proofreader instead of a police officer.</p></header>
    <div class="saas-app magic-border" data-reveal>
      <div class="saas-app-bar"><span class="app-dots" aria-hidden="true"><i></i><i></i><i></i></span><strong>Close checklist · April</strong><span class="app-pill">87% reconciled</span></div>
      <div class="saas-app-body">
        <div class="saas-app-side"><span class="is-active">Overview</span><span>Invoices</span><span>Approvals</span><span>Forecast</span><span>Audit log</span></div>
        <div class="saas-app-main">
          <div class="saas-app-metrics"><div><small>Cash in</small><strong>$248k</strong><em>+12.4%</em></div><div><small>Open invoices</small><strong>14</strong><em>3 need review</em></div><div><small>Days to close</small><strong>4.2</strong><em>−1.8 days</em></div></div>
          <div class="saas-rows"><div><span class="row-dot ok"></span><p><strong>Northwind invoice</strong><small>Matched to PO #4821</small></p><span>Ready</span></div><div><span class="row-dot warn"></span><p><strong>Atlas retainer</strong><small>Waiting on owner approval</small></p><span>Review</span></div><div><span class="row-dot ok"></span><p><strong>Payroll accrual</strong><small>Auto-posted from ledger</small></p><span>Ready</span></div><div><span class="row-dot"></span><p><strong>Cloud renewals</strong><small>Forecast updated 9 min ago</small></p><span>Watching</span></div></div>
        </div>
      </div>
    </div>
    <div class="magic-bento saas-bento">
      <article class="saas-card magic-border reveal" data-reveal><span class="saas-card-kicker">01 · Reconcile</span><strong>98.6%</strong><h3>Auto-match accuracy</h3><p>Rules learn your vendors and flag only the exceptions that need a human.</p></article>
      <article class="saas-card magic-border reveal" data-reveal><span class="saas-card-kicker">02 · Approve</span><strong>3 clicks</strong><h3>Owner sign-off</h3><p>Approvals arrive with context and a complete audit trail attached.</p></article>
      <article class="saas-card magic-border reveal" data-reveal><span class="saas-card-kicker">03 · Forecast</span><strong>Live</strong><h3>Cash view</h3><p>See the next 90 days update as bills, invoices, and payroll land.</p></article>
      <article class="saas-card magic-border reveal" data-reveal><span class="saas-card-kicker">04 · Audit</span><strong>Every</strong><h3>Change recorded</h3><p>Each edit has an owner, timestamp, and reason. Export cleanly when asked.</p></article>
    </div>
  </section>
  <section class="saas-flow" id="workflow">
    <div class="wrap saas-flow-grid" data-pin>
      <div class="saas-flow-intro"><p class="eyebrow">Workflow</p><h2>Three steps.<br>No spreadsheet archaeology.</h2><p>Bring the whole close into one frame. Each step hands the next team a clean, checked handoff.</p></div>
      <ol class="saas-steps">
        <li class="saas-step magic-border" data-pin-card><span>01</span><div><h3>Connect</h3><p>Point Ledgerline at your ledger and inbox. Rules start learning from the first invoice.</p></div></li>
        <li class="saas-step magic-border" data-pin-card><span>02</span><div><h3>Review</h3><p>Exceptions rise to the top with a clear reason and a suggested next action.</p></div></li>
        <li class="saas-step magic-border" data-pin-card><span>03</span><div><h3>Close</h3><p>Lock the period, publish the report, and keep the audit trail in one click.</p></div></li>
      </ol>
    </div>
  </section>
  <section class="saas-pricing wrap" id="pricing">
    <header class="saas-section-head center" data-reveal><p class="eyebrow">Example pricing</p><h2>Start small. <span class="magic-shimmer">Grow clean.</span></h2><p>Sample tiers for the template. Replace them with your own plans before launch.</p></header>
    <div class="saas-plans">
      <article class="saas-plan magic-border reveal" data-reveal><p class="saas-plan-name">Starter</p><strong class="saas-price">$0<small>/ mo</small></strong><p class="saas-plan-note">For solo operators testing a calmer close.</p><ul><li>Up to 40 invoices / month</li><li>One workspace</li><li>Email support</li></ul><a class="btn btn-ghost" data-magnetic href="mailto:sales@example.com">Start free</a></article>
      <article class="saas-plan magic-border is-featured reveal" data-reveal><p class="saas-plan-name">Team <span>Most picked</span></p><strong class="saas-price">$24<small>/ seat / mo</small></strong><p class="saas-plan-note">For finance teams closing together.</p><ul><li>Unlimited invoices</li><li>Approvals and audit trail</li><li>Forecast view</li></ul><a class="btn btn-primary" data-magnetic href="mailto:sales@example.com">Start free trial</a></article>
      <article class="saas-plan magic-border reveal" data-reveal><p class="saas-plan-name">Scale</p><strong class="saas-price">Custom</strong><p class="saas-plan-note">For multi-entity teams with custom controls.</p><ul><li>SSO and roles</li><li>Dedicated onboarding</li><li>Custom reports</li></ul><a class="btn btn-ghost" data-magnetic href="mailto:sales@example.com">Talk to us</a></article>
    </div>
  </section>
  <section class="saas-cta wrap" data-reveal>
    <div class="saas-cta-box magic-border"><div><p class="eyebrow">Ready when you are</p><h2>Give your next close a quiet week.</h2></div><div class="saas-cta-actions"><a class="btn btn-primary" data-magnetic href="#pricing">Start free trial</a><a class="btn btn-ghost" data-magnetic href="#top">Back to top</a></div></div>
  </section>
</main>
<footer class="site-footer"><div class="wrap foot-grid"><p class="footer-note">Ledgerline is a sample SaaS landing page template. Replace the product copy, metrics, prices, and links with your own before publishing.</p><p class="stack-note">p5.js 2.4.0 · Three.js r188 · GSAP 3.15.1 · Magic UI patterns · Motion 15</p></div></footer>`,
    css: `
.saas-hero{position:relative;overflow:hidden;padding:92px 0 96px;background:radial-gradient(circle at 82% 38%,color-mix(in srgb,var(--accent) 15%,transparent),transparent 42%),var(--paper)}
.saas-hero .p5-stage{opacity:.66}
.saas-hero-grid{position:relative;z-index:3;display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,.92fr);gap:28px;align-items:center}
.saas-title{font-family:var(--display);font-weight:900;font-size:clamp(48px,7.5vw,112px);line-height:.9;letter-spacing:-.055em;margin:20px 0 24px;max-width:11ch;text-transform:uppercase}
.saas-lede{max-width:48ch;font-size:clamp(16px,1.45vw,19px);line-height:1.65;color:var(--muted)}
.saas-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:28px}
.saas-micro{display:flex;align-items:center;gap:8px;margin-top:20px;font-family:var(--mono);font-size:9.5px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.status-dot{width:7px;height:7px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 4px color-mix(in srgb,var(--accent) 20%,transparent)}
.saas-hero-art{position:relative;min-height:470px;border:1px solid var(--line);border-radius:24px;overflow:hidden;background:linear-gradient(160deg,var(--surface),color-mix(in srgb,var(--accent) 8%,var(--surface)))}
.saas-hero-art .three-fallback{width:min(58%,290px)}
.saas-product{padding:88px 0 70px}
.saas-section-head{max-width:800px;margin-bottom:36px}
.saas-section-head.center{text-align:center;margin-inline:auto}
.saas-section-head h2,.saas-flow-intro h2,.saas-cta-box h2{font-family:var(--display);font-weight:900;font-size:clamp(36px,5vw,70px);line-height:.96;letter-spacing:-.04em;margin:14px 0 16px;text-transform:uppercase;text-wrap:balance}
.saas-section-head p:not(.eyebrow),.saas-flow-intro p:not(.eyebrow){max-width:56ch;font-size:16px;line-height:1.68;color:var(--muted)}
.saas-section-head.center p{margin-inline:auto}
.saas-app{position:relative;border-radius:20px;margin-bottom:18px;background:var(--surface)}
.saas-app-bar{display:flex;align-items:center;gap:14px;padding:13px 18px;border-bottom:1px solid var(--line);font-family:var(--mono);font-size:10px;letter-spacing:.07em;text-transform:uppercase;color:var(--muted)}
.saas-app-bar strong{color:var(--ink)}
.app-dots{display:flex;gap:5px}.app-dots i{width:8px;height:8px;border-radius:50%;background:var(--line);display:block}.app-dots i:first-child{background:var(--accent)}
.app-pill{margin-left:auto;padding:4px 9px;border:1px solid color-mix(in srgb,var(--accent) 40%,transparent);border-radius:999px;color:var(--accent)}
.saas-app-body{display:grid;grid-template-columns:170px minmax(0,1fr);min-height:350px}
.saas-app-side{display:flex;flex-direction:column;gap:4px;padding:18px 12px;border-right:1px solid var(--line)}
.saas-app-side span{padding:8px 10px;border-radius:8px;font-family:var(--mono);font-size:10px;letter-spacing:.05em;color:var(--muted)}
.saas-app-side span.is-active{background:color-mix(in srgb,var(--accent) 14%,transparent);color:var(--accent)}
.saas-app-main{display:flex;flex-direction:column;gap:14px;padding:18px;min-width:0}
.saas-app-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.saas-app-metrics div{display:flex;flex-direction:column;gap:5px;padding:14px;border:1px solid var(--line);border-radius:12px;background:color-mix(in srgb,var(--paper) 55%,transparent);min-width:0}
.saas-app-metrics small{font-family:var(--mono);font-size:8.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.saas-app-metrics strong{font-family:var(--display);font-size:clamp(22px,2.4vw,32px);line-height:1}
.saas-app-metrics em{font-family:var(--mono);font-size:9px;font-style:normal;color:var(--accent)}
.saas-rows{display:grid;gap:6px}
.saas-rows>div{display:flex;align-items:center;gap:11px;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:color-mix(in srgb,var(--paper) 40%,transparent)}
.saas-rows p{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}.saas-rows strong{font-size:13px;font-weight:600}.saas-rows small{font-size:11px;color:var(--muted)}
.saas-rows>div>span:last-child{font-family:var(--mono);font-size:9px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.row-dot{width:8px;height:8px;border-radius:50%;background:var(--line);flex:none}.row-dot.ok{background:var(--accent)}.row-dot.warn{background:var(--accent2)}
.saas-bento .saas-card{grid-column:span 6;padding:28px;border-radius:18px;min-width:0}
.saas-card-kicker{font-family:var(--mono);font-size:9px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}
.saas-card strong{display:block;margin:20px 0 6px;font-family:var(--display);font-size:clamp(42px,5vw,68px);line-height:.9;letter-spacing:-.04em;color:var(--accent)}
.saas-card h3{font-size:19px;font-weight:600;line-height:1.25;margin-bottom:8px}.saas-card p{max-width:40ch;font-size:14px;line-height:1.65;color:var(--muted)}
.saas-flow{padding:96px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:var(--surface)}
.saas-flow-grid{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:44px;align-items:center}
.saas-steps{display:grid;gap:12px;counter-reset:step}
.saas-step{display:grid;grid-template-columns:72px minmax(0,1fr);gap:16px;padding:22px;border-radius:16px;align-items:start}
.saas-step>span{font-family:var(--display);font-size:44px;line-height:1;color:var(--accent)}
.saas-step h3{font-size:19px;font-weight:600;margin-bottom:6px}.saas-step p{font-size:14px;line-height:1.65;color:var(--muted)}
.saas-pricing{padding:88px 0 72px}
.saas-plans{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-items:stretch}
.saas-plan{display:flex;flex-direction:column;gap:14px;padding:26px;border-radius:18px;background:var(--surface);min-width:0}
.saas-plan.is-featured{background:color-mix(in srgb,var(--accent) 9%,var(--surface))}
.saas-plan-name{display:flex;align-items:center;justify-content:space-between;gap:8px;font-family:var(--mono);font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}
.saas-plan-name span{padding:3px 7px;border-radius:999px;background:var(--accent);color:var(--accent-ink);font-size:8px}
.saas-price{font-family:var(--display);font-size:clamp(36px,4vw,52px);line-height:.95;letter-spacing:-.04em}
.saas-price small{font-family:var(--mono);font-size:10px;font-weight:400;letter-spacing:.02em;color:var(--muted);margin-left:4px}
.saas-plan-note{min-height:44px;font-size:13.5px;line-height:1.6;color:var(--muted)}
.saas-plan ul{display:grid;gap:9px;padding:14px 0;border-top:1px solid var(--line);flex:1}
.saas-plan li{position:relative;padding-left:18px;font-size:13.5px;line-height:1.55;color:var(--muted)}
.saas-plan li::before{content:"";position:absolute;left:0;top:6px;width:7px;height:7px;border-radius:2px;background:var(--accent)}
.saas-plan .btn{width:100%}
.saas-cta{padding:28px 0 88px}
.saas-cta-box{display:flex;align-items:center;justify-content:space-between;gap:28px;padding:38px;border-radius:22px;background:linear-gradient(130deg,color-mix(in srgb,var(--accent) 15%,var(--surface)),var(--surface) 62%)}
.saas-cta-box h2{max-width:13ch;margin-bottom:0}
.saas-cta-actions{display:flex;flex-wrap:wrap;gap:10px}
@media (max-width:960px){.saas-hero-grid,.saas-flow-grid{grid-template-columns:1fr;gap:30px}.saas-hero-art{min-height:340px}.saas-plans{grid-template-columns:1fr}.saas-app-body{grid-template-columns:1fr}.saas-app-side{flex-direction:row;overflow-x:auto;border-right:0;border-bottom:1px solid var(--line);padding:10px}.saas-app-side span{flex:none}.saas-cta-box{flex-direction:column;align-items:flex-start}.saas-flow-grid{display:block}.saas-flow-intro{margin-bottom:26px}}
@media (max-width:640px){.saas-hero{padding:54px 0 62px}.saas-app-metrics{grid-template-columns:1fr}.saas-bento .saas-card{grid-column:span 12;padding:22px}.saas-app-bar{flex-wrap:wrap;gap:8px}.app-pill{margin-left:0}.saas-step{grid-template-columns:48px minmax(0,1fr);padding:18px}.saas-step>span{font-size:34px}.saas-product,.saas-pricing,.saas-flow{padding:58px 0}.saas-cta{padding:10px 0 62px}.saas-cta-box{padding:24px 20px}.saas-app-main{padding:12px}}
`,
    js: ""
  },
  {
    id: "resume",
    name: "Interactive Resume",
    tagline: "Editorial resume with a timeline, proof points, and a print-ready view.",
    blurb: "Cobalt on warm cream, structured like a design annual with a live skill matrix.",
    prompt: "Build an interactive resume website for a product designer with an editorial cream and cobalt palette, oversized serif name, experience timeline, proof-point metrics, skill matrix, print button, and contact section. Use the full Proxima 5-part creative and motion stack: p5.js 2.4.0 generative dot-matrix canvas, Three.js r188 WebGPURenderer hero with WebGL 2 fallback, GSAP 3.15.1 ScrollTrigger + SplitText, Magic UI patterns, and Motion v15 micro-interactions with prefers-reduced-motion support and responsive 375px / 768px / 1440px layouts.",
    title: "Aarav Mehta — Product Designer",
    paper: "#F4EFE6",
    ink: "#121A2A",
    accent: "#335CFF",
    accent2: "#F2683C",
    accentInk: "#FFFFFF",
    surface: "#EAE3D7",
    display: "\"Iowan Old Style\", \"Palatino Linotype\", Georgia, serif",
    body: "\"Helvetica Neue\", Helvetica, Arial, sans-serif",
    mono: "ui-monospace, \"SFMono-Regular\", Menlo, Consolas, monospace",
    sketch: "matrix",
    shape: "ring",
    bodyHtml: `
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-nav">
  <a class="brand" href="#top"><span class="brand-dot" aria-hidden="true"></span>Aarav Mehta</a>
  <nav class="nav-links" aria-label="Primary"><a href="#experience">Experience</a><a href="#outcomes">Outcomes</a><a href="#toolkit">Toolkit</a></nav>
  <button class="btn btn-primary nav-cta" type="button" data-print data-magnetic>Print resume</button>
</header>
<main id="main">
  <section class="resume-hero" id="top">
    <div id="p5-stage" class="p5-stage" aria-hidden="true"></div>
    <div class="wrap resume-hero-grid">
      <div class="resume-copy">
        <p class="eyebrow">Product designer · Bengaluru / remote</p>
        <h1 class="resume-title" data-split>Aarav Mehta</h1>
        <p class="resume-role">I make complicated products feel obvious — from first map to shipped system.</p>
        <p class="resume-lede">Eight years across fintech, logistics, and developer tools. I work close to engineering, write the edge cases down, and design the pieces that make a team faster after I leave.</p>
        <div class="resume-actions"><a class="btn btn-primary" data-magnetic href="#experience">View experience</a><a class="btn btn-ghost" data-magnetic href="mailto:your.name@example.com">Contact</a></div>
        <dl class="resume-facts"><div><dt>8+</dt><dd>years shipping</dd></div><div><dt>24</dt><dd>product launches</dd></div><div><dt>4</dt><dd>design systems</dd></div></dl>
      </div>
      <div class="resume-hero-art">
        <div class="three-stage"><canvas id="three-hero" class="three-canvas" aria-hidden="true"></canvas><div class="three-fallback" aria-hidden="true"></div></div>
        <span class="three-label">Ring study · r188</span>
      </div>
    </div>
  </section>
  <div class="magic-marquee" aria-hidden="true"><div class="magic-marquee-track"><span>Product strategy</span><span>Interaction design</span><span>Design systems</span><span>Prototyping</span><span>Research</span></div><div class="magic-marquee-track"><span>Product strategy</span><span>Interaction design</span><span>Design systems</span><span>Prototyping</span><span>Research</span></div></div>
  <section class="resume-section wrap" id="experience">
    <header class="resume-head" data-reveal><p class="eyebrow">Experience</p><h2>Where I have <span class="magic-shimmer">done the work</span>.</h2></header>
    <ol class="resume-timeline">
      <li class="resume-role-card reveal" data-reveal><div class="resume-when"><strong>2023 — Now</strong><span>Lead Product Designer</span></div><div class="resume-what"><h3>Northline Freight</h3><p>Own the visibility platform used by operations teams across three regions. Rebuilt the exception flow, cut onboarding time in half, and shipped a token-based design system with engineering.</p><ul class="resume-tags"><li>B2B SaaS</li><li>Design system</li><li>0 → 1</li></ul></div></li>
      <li class="resume-role-card reveal" data-reveal><div class="resume-when"><strong>2020 — 2023</strong><span>Senior Product Designer</span></div><div class="resume-what"><h3>Ledgerline</h3><p>Designed the month-end close workspace from a messy prototype into a daily tool. Partnered with support to turn the ten loudest complaints into a roadmap.</p><ul class="resume-tags"><li>Fintech</li><li>Research</li><li>Prototyping</li></ul></div></li>
      <li class="resume-role-card reveal" data-reveal><div class="resume-when"><strong>2018 — 2020</strong><span>Product Designer</span></div><div class="resume-what"><h3>Sundial Studio</h3><p>Shipped consumer mobile apps and campaign sites for early-stage teams. Learned to edit hard, test fast, and hand off clean specs.</p><ul class="resume-tags"><li>Agency</li><li>Mobile</li><li>Brand</li></ul></div></li>
    </ol>
  </section>
  <section class="resume-outcomes" id="outcomes">
    <div class="wrap">
      <header class="resume-head" data-reveal><p class="eyebrow">Selected outcomes</p><h2>Numbers from the <span class="magic-shimmer">real work</span>.</h2></header>
      <div class="magic-bento resume-bento">
        <article class="resume-stat magic-border reveal" data-reveal><strong>−52%</strong><h3>Onboarding time</h3><p>Rebuilt the first-run checklist and empty states for Northline's ops portal.</p></article>
        <article class="resume-stat magic-border reveal" data-reveal><strong>4.6 / 5</strong><h3>Usability score</h3><p>Tested the invoice review flow with twelve finance teams over two sprints.</p></article>
        <article class="resume-stat magic-border reveal" data-reveal><strong>38</strong><h3>Reusable components</h3><p>Documented tokens and usage rules adopted by three product squads.</p></article>
      </div>
    </div>
  </section>
  <section class="resume-section wrap" id="toolkit">
    <div class="resume-toolkit-grid">
      <div data-reveal><p class="eyebrow">Toolkit</p><h2>What I bring <span class="magic-shimmer">on day one</span>.</h2><p class="resume-note">Replace this sample resume copy and contact link with your own details before you publish.</p></div>
      <div class="resume-skills" data-reveal><span>Figma</span><span>Design tokens</span><span>Prototyping</span><span>User interviews</span><span>Usability testing</span><span>Information architecture</span><span>HTML &amp; CSS</span><span>Workshop facilitation</span><span>Design systems</span><span>Motion specs</span></div>
    </div>
  </section>
</main>
<footer class="site-footer"><div class="wrap foot-grid"><p class="footer-note">Aarav Mehta is a sample resume template. Swap in your own roles, outcomes, and contact link before publishing.</p><p class="stack-note">p5.js 2.4.0 · Three.js r188 · GSAP 3.15.1 · Magic UI patterns · Motion 15</p></div></footer>`,
    css: `
.resume-hero{position:relative;overflow:hidden;padding:86px 0 90px;background:radial-gradient(circle at 80% 30%,color-mix(in srgb,var(--accent) 12%,var(--paper)),transparent 44%),var(--paper)}
.resume-hero .p5-stage{opacity:.8}
.resume-hero-grid{position:relative;z-index:3;display:grid;grid-template-columns:minmax(0,1.18fr) minmax(0,.82fr);gap:34px;align-items:center}
.resume-title{font-family:var(--display);font-weight:600;font-size:clamp(62px,10vw,148px);line-height:.82;letter-spacing:-.055em;margin:18px 0 24px}
.resume-role{font-family:var(--display);font-size:clamp(23px,2.8vw,36px);line-height:1.18;letter-spacing:-.02em;max-width:22ch;margin-bottom:16px}
.resume-lede{max-width:52ch;font-size:16px;line-height:1.7;color:var(--muted)}
.resume-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}
.resume-facts{display:flex;flex-wrap:wrap;gap:22px 34px;margin-top:38px;padding-top:22px;border-top:1px solid var(--line)}
.resume-facts dt{font-family:var(--display);font-size:30px;line-height:1.05}
.resume-facts dd{margin:4px 0 0;font-family:var(--mono);font-size:9.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.resume-hero-art{position:relative;height:clamp(320px,38vw,480px);min-width:0;border:1px solid var(--line);border-radius:24px 24px 160px 24px;overflow:hidden;background:linear-gradient(145deg,var(--surface),color-mix(in srgb,var(--accent) 16%,var(--paper)))}
.resume-hero-art .three-label{right:16px;bottom:16px}
.resume-section{padding:82px 0 68px}
.resume-head{max-width:740px;margin-bottom:32px}
.resume-head h2,.resume-toolkit-grid h2{font-family:var(--display);font-weight:600;font-size:clamp(36px,4.8vw,68px);line-height:1;letter-spacing:-.035em;margin:14px 0 0;text-wrap:balance}
.resume-timeline{display:grid;border-top:1px solid var(--line)}
.resume-role-card{display:grid;grid-template-columns:220px minmax(0,1fr);gap:28px;padding:28px 0;border-bottom:1px solid var(--line)}
.resume-when{display:flex;flex-direction:column;gap:6px}
.resume-when strong{font-family:var(--mono);font-size:10px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:var(--accent)}
.resume-when span{font-family:var(--mono);font-size:9.5px;letter-spacing:.05em;line-height:1.5;text-transform:uppercase;color:var(--muted)}
.resume-what h3{font-family:var(--display);font-size:clamp(28px,3vw,42px);font-weight:600;line-height:1.05;letter-spacing:-.025em;margin-bottom:10px}
.resume-what p{max-width:68ch;font-size:15.5px;line-height:1.7;color:var(--muted)}
.resume-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:14px}
.resume-tags li{padding:4px 9px;border:1px solid var(--line);border-radius:999px;font-family:var(--mono);font-size:9px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.resume-outcomes{padding:76px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:var(--surface)}
.resume-bento .resume-stat{grid-column:span 4;padding:26px;border-radius:18px;min-width:0}
.resume-stat strong{display:block;font-family:var(--display);font-size:clamp(42px,5vw,68px);line-height:.92;letter-spacing:-.04em;color:var(--accent)}
.resume-stat h3{font-size:17px;font-weight:600;margin:16px 0 8px}
.resume-stat p{font-size:13.5px;line-height:1.65;color:var(--muted)}
.resume-toolkit-grid{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:36px;align-items:start}
.resume-note{max-width:36ch;margin-top:16px;font-size:14px;line-height:1.65;color:var(--muted)}
.resume-skills{display:flex;flex-wrap:wrap;gap:9px}
.resume-skills span{padding:10px 14px;border:1px solid var(--line);border-radius:999px;background:var(--surface);font-family:var(--mono);font-size:10.5px;letter-spacing:.04em;text-transform:uppercase;color:var(--ink)}
.resume-skills span:nth-child(3n+1){border-color:color-mix(in srgb,var(--accent) 45%,var(--line))}
@media (max-width:960px){.resume-hero-grid,.resume-toolkit-grid{grid-template-columns:1fr;gap:28px}.resume-hero-art{height:320px;border-radius:20px 20px 120px 20px}.resume-bento .resume-stat{grid-column:span 12}}
@media (max-width:640px){.resume-hero{padding:48px 0 58px}.resume-role-card{grid-template-columns:1fr;gap:10px;padding:22px 0}.resume-section,.resume-outcomes{padding:56px 0}.resume-title{font-size:clamp(58px,19vw,96px)}.resume-hero-art{height:260px}.resume-facts{gap:18px 24px}.resume-facts dt{font-size:25px}}
`,
    js: ""
  },
  {
    id: "product3d",
    name: "3D Product Showcase",
    tagline: "Cinematic 3D product page with a real-time WebGPU hero and spec story.",
    blurb: "Charcoal stage, lime signal, floating product, and pinned story beats.",
    prompt: "Build a cinematic 3D product showcase website for a field speaker with a charcoal stage, lime signal color, oversized condensed type, a real-time Three.js r188 WebGPURenderer hero with WebGL 2 fallback, pinned story beats, specs grid, and a reserve CTA. Include the full Proxima 5-part creative and motion stack: p5.js 2.4.0 generative orbit canvas, Three.js r188, GSAP 3.15.1 ScrollTrigger + SplitText, Magic UI patterns, and Motion v15 micro-interactions with prefers-reduced-motion support and responsive 375px / 768px / 1440px layouts.",
    title: "Orbital One — Field Speaker",
    paper: "#0C0D0F",
    ink: "#F1F2ED",
    accent: "#B6FF3C",
    accent2: "#57D6FF",
    accentInk: "#0B1205",
    surface: "#14161A",
    display: "\"Arial Narrow\", \"Helvetica Neue\", Impact, sans-serif",
    body: "\"Helvetica Neue\", Helvetica, Arial, sans-serif",
    mono: "ui-monospace, \"SFMono-Regular\", Menlo, Consolas, monospace",
    sketch: "orbit",
    shape: "octa",
    bodyHtml: `
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-nav">
  <a class="brand" href="#top"><span class="brand-dot" aria-hidden="true"></span>Orbital</a>
  <nav class="nav-links" aria-label="Primary"><a href="#product">Product</a><a href="#story">Story</a><a href="#specs">Specs</a></nav>
  <a class="btn btn-primary nav-cta" data-magnetic href="#reserve">Reserve</a>
</header>
<main id="main">
  <section class="pd-hero" id="top">
    <div id="p5-stage" class="p5-stage" aria-hidden="true"></div>
    <div class="wrap pd-hero-grid">
      <div class="pd-copy">
        <p class="eyebrow">Orbital One · Field speaker · Sample launch</p>
        <h1 class="pd-title" data-split>Sound that holds the room.</h1>
        <p class="pd-lede">A portable speaker tuned for open air. One machined body, two opposed drivers, and a battery built for the long way home.</p>
        <div class="pd-actions"><a class="btn btn-primary" data-magnetic href="#reserve">Reserve yours</a><a class="btn btn-ghost" data-magnetic href="#specs">Read the specs</a></div>
        <ul class="pd-pills"><li>360° sound</li><li>32 h battery</li><li>IP67 body</li></ul>
      </div>
      <div class="pd-stage" id="product">
        <div class="three-stage"><canvas id="three-hero" class="three-canvas" aria-hidden="true"></canvas><div class="three-fallback" aria-hidden="true"></div></div>
        <span class="pd-orbit orbit-a" aria-hidden="true"></span><span class="pd-orbit orbit-b" aria-hidden="true"></span>
        <span class="three-label">Live WebGPU · r188</span>
        <span class="pd-hotspot hotspot-a">Dual driver</span><span class="pd-hotspot hotspot-b">Anodized shell</span>
      </div>
    </div>
  </section>
  <div class="magic-marquee" aria-hidden="true"><div class="magic-marquee-track"><span>Machined aluminum</span><span>360° driver array</span><span>32 hour cell</span><span>USB-C fast charge</span><span>IP67 sealed</span></div><div class="magic-marquee-track"><span>Machined aluminum</span><span>360° driver array</span><span>32 hour cell</span><span>USB-C fast charge</span><span>IP67 sealed</span></div></div>
  <section class="pd-story" id="story">
    <div class="wrap pd-story-grid" data-pin>
      <div class="pd-story-intro"><p class="eyebrow">Designed for outside</p><h2>Big room sound. <span class="magic-shimmer">Small bag footprint.</span></h2><p>Every line exists for a reason: grip, airflow, or a clean signal. No app maze. No plastic chrome. Just a tool that sounds good on a table, a tailgate, or a trail.</p></div>
      <div class="pd-story-cards">
        <article class="pd-card magic-border" data-pin-card><span>01</span><h3>Opposed drivers</h3><p>Two full-range drivers fire in opposite directions so the low end stays steady and the room fills evenly.</p></article>
        <article class="pd-card magic-border" data-pin-card><span>02</span><h3>Machined shell</h3><p>A single bead-blasted aluminum body with a grippy silicone base and a lanyard loop that disappears when unused.</p></article>
        <article class="pd-card magic-border" data-pin-card><span>03</span><h3>One dial</h3><p>Power, pair, and volume on one knurled control. Click to play, hold to pair, twist for level.</p></article>
      </div>
    </div>
  </section>
  <section class="pd-specs wrap" id="specs">
    <header class="pd-spec-head" data-reveal><p class="eyebrow">Technical sheet</p><h2>Built to be <span class="magic-shimmer">used hard</span>.</h2></header>
    <dl class="pd-spec-grid" data-reveal>
      <div class="magic-border"><dt>Drivers</dt><dd>2 × 48 mm full-range + passive radiator</dd></div>
      <div class="magic-border"><dt>Output</dt><dd>24 W RMS · 92 dB peak at 1 m</dd></div>
      <div class="magic-border"><dt>Battery</dt><dd>32 h at 50% · 8 h from a 15 min charge</dd></div>
      <div class="magic-border"><dt>Sealing</dt><dd>IP67 dust and water · 1 m for 30 min</dd></div>
      <div class="magic-border"><dt>Wireless</dt><dd>Bluetooth LE Audio · stereo pair · USB-C audio</dd></div>
      <div class="magic-border"><dt>Body</dt><dd>6063 aluminum · silicone base · 690 g</dd></div>
    </dl>
  </section>
  <section class="pd-reserve wrap" id="reserve" data-reveal>
    <div class="pd-reserve-box magic-border"><div><p class="eyebrow">Sample launch copy</p><h2>Bring the room with you.</h2><p>Replace this sample product copy, specs, and reserve link with your real product details before publishing.</p></div><div class="pd-reserve-actions"><a class="btn btn-primary" data-magnetic href="mailto:orders@example.com">Reserve yours</a><a class="btn btn-ghost" data-magnetic href="#top">Back to top</a></div></div>
  </section>
</main>
<footer class="site-footer"><div class="wrap foot-grid"><p class="footer-note">Orbital One is a sample 3D product showcase template. Replace the product copy, specs, and contact link with your own before publishing.</p><p class="stack-note">p5.js 2.4.0 · Three.js r188 · GSAP 3.15.1 · Magic UI patterns · Motion 15</p></div></footer>`,
    css: `
.pd-hero{position:relative;overflow:hidden;padding:70px 0 84px;background:radial-gradient(circle at 74% 46%,color-mix(in srgb,var(--accent) 12%,transparent),transparent 44%),var(--paper)}
.pd-hero .p5-stage{opacity:.8}
.pd-hero-grid{position:relative;z-index:3;display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:30px;align-items:center}
.pd-copy{min-width:0}
.pd-title{font-family:var(--display);font-stretch:condensed;font-weight:900;font-size:clamp(64px,10vw,150px);line-height:.82;letter-spacing:-.035em;margin:18px 0 24px;max-width:8ch;text-transform:uppercase}
.pd-lede{max-width:44ch;font-size:clamp(16px,1.4vw,18px);line-height:1.68;color:var(--muted)}
.pd-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:28px}
.pd-pills{display:flex;flex-wrap:wrap;gap:8px;margin-top:28px}
.pd-pills li{padding:6px 11px;border:1px solid var(--line);border-radius:999px;font-family:var(--mono);font-size:9px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.pd-stage{position:relative;min-width:0;height:clamp(420px,48vw,600px);border:1px solid var(--line);border-radius:26px;overflow:hidden;background:radial-gradient(circle at 50% 48%,color-mix(in srgb,var(--accent) 12%,var(--surface)),var(--surface) 62%)}
.pd-stage .three-fallback{width:min(46%,300px);border-radius:22%;background:linear-gradient(145deg,color-mix(in srgb,var(--accent) 70%,#fff),color-mix(in srgb,var(--surface) 60%,#000) 48%,color-mix(in srgb,var(--accent2) 55%,var(--surface)))}
.pd-orbit{position:absolute;left:50%;top:50%;z-index:0;border:1px solid color-mix(in srgb,var(--ink) 18%,transparent);border-radius:50%;pointer-events:none;animation:wbs-spin 26s linear infinite}
.orbit-a{width:78%;aspect-ratio:1;transform:translate(-50%,-50%) rotate(18deg) scaleY(.42)}
.orbit-b{width:58%;aspect-ratio:1;transform:translate(-50%,-50%) rotate(-32deg) scaleY(.58);animation-direction:reverse;animation-duration:34s}
@keyframes wbs-spin{to{transform:translate(-50%,-50%) rotate(378deg) scaleY(.42)}}
.pd-hotspot{position:absolute;z-index:4;display:inline-flex;align-items:center;gap:7px;padding:6px 10px;border:1px solid var(--line);border-radius:999px;background:color-mix(in srgb,var(--paper) 78%,transparent);font-family:var(--mono);font-size:9px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
.pd-hotspot::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--accent)}
.hotspot-a{left:8%;top:24%}.hotspot-b{right:8%;bottom:26%}
.pd-story{padding:90px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:var(--surface)}
.pd-story-grid{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:42px;align-items:center}
.pd-story-intro h2,.pd-spec-head h2,.pd-reserve-box h2{font-family:var(--display);font-weight:900;font-size:clamp(42px,6vw,86px);line-height:.88;letter-spacing:-.03em;margin:16px 0 18px;text-transform:uppercase;text-wrap:balance}
.pd-story-intro p:not(.eyebrow){max-width:46ch;font-size:16px;line-height:1.7;color:var(--muted)}
.pd-story-cards{display:grid;gap:12px}
.pd-card{padding:22px 24px;border-radius:16px;min-width:0}
.pd-card>span{font-family:var(--mono);font-size:9px;letter-spacing:.14em;color:var(--accent)}
.pd-card h3{font-family:var(--display);font-weight:900;font-size:clamp(24px,2.8vw,34px);line-height:1;letter-spacing:-.01em;margin:8px 0 8px;text-transform:uppercase}
.pd-card p{font-size:14px;line-height:1.65;color:var(--muted)}
.pd-specs{padding:86px 0 70px}
.pd-spec-head{max-width:680px;margin-bottom:30px}
.pd-spec-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:0}
.pd-spec-grid>div{padding:20px;border-radius:14px;min-width:0}
.pd-spec-grid dt{font-family:var(--mono);font-size:9px;letter-spacing:.12em;text-transform:uppercase;color:var(--accent)}
.pd-spec-grid dd{margin:10px 0 0;font-size:14.5px;line-height:1.55;color:var(--ink)}
.pd-reserve{padding:14px 0 84px}
.pd-reserve-box{display:flex;align-items:center;justify-content:space-between;gap:28px;padding:36px;border-radius:22px;background:linear-gradient(130deg,color-mix(in srgb,var(--accent) 14%,var(--surface)),var(--surface) 58%)}
.pd-reserve-box h2{max-width:11ch;margin-bottom:12px}.pd-reserve-box p:not(.eyebrow){max-width:46ch;font-size:14px;line-height:1.65;color:var(--muted)}
.pd-reserve-actions{display:flex;flex-wrap:wrap;gap:10px}
@media (max-width:960px){.pd-hero-grid,.pd-story-grid{grid-template-columns:1fr;gap:30px}.pd-stage{height:400px}.pd-spec-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.pd-reserve-box{flex-direction:column;align-items:flex-start}}
@media (max-width:640px){.pd-hero{padding:46px 0 58px}.pd-title{font-size:clamp(58px,17vw,96px);max-width:9ch}.pd-stage{height:320px;border-radius:18px}.pd-story,.pd-specs{padding:56px 0}.pd-spec-grid{grid-template-columns:1fr}.pd-reserve{padding:8px 0 58px}.pd-reserve-box{padding:24px 20px}.pd-hotspot{font-size:8px;padding:5px 8px}}
`,
    js: ""
  },
  {
    id: "event",
    name: "Event Microsite",
    tagline: "Bold festival microsite with a line-up marquee, day schedule, and pass CTA.",
    blurb: "Burnt orange on near-black, oversized poster type, and a tap-through schedule.",
    prompt: "Build a bold event microsite for a three-night sound and light festival with a near-black and burnt-orange poster palette, oversized display title, line-up grid, day-by-day schedule tabs, practical info cards, and a pass call to action. Use the full Proxima 5-part creative and motion stack: p5.js 2.4.0 generative wave canvas, Three.js r188 WebGPURenderer hero with WebGL 2 fallback, GSAP 3.15.1 ScrollTrigger + SplitText, Magic UI marquee/shimmer/border-beam patterns, and Motion v15 micro-interactions with prefers-reduced-motion support and responsive 375px / 768px / 1440px layouts.",
    title: "Nightshift — Sound & Light Festival",
    paper: "#0F0C0A",
    ink: "#FFF4E6",
    accent: "#FF5A1F",
    accent2: "#FFE14D",
    accentInk: "#1B0902",
    surface: "#1A1410",
    display: "\"Arial Black\", \"Helvetica Neue\", Impact, sans-serif",
    body: "\"Trebuchet MS\", \"Helvetica Neue\", Arial, sans-serif",
    mono: "ui-monospace, \"SFMono-Regular\", Menlo, Consolas, monospace",
    sketch: "wave",
    shape: "ring",
    bodyHtml: `
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-nav">
  <a class="brand" href="#top"><span class="brand-dot" aria-hidden="true"></span>Nightshift</a>
  <nav class="nav-links" aria-label="Primary"><a href="#lineup">Line-up</a><a href="#schedule">Schedule</a><a href="#info">Info</a></nav>
  <a class="btn btn-primary nav-cta" data-magnetic href="#passes">Get passes</a>
</header>
<main id="main">
  <section class="ev-hero" id="top">
    <div id="p5-stage" class="p5-stage" aria-hidden="true"></div>
    <div class="ev-three"><div class="three-stage"><canvas id="three-hero" class="three-canvas" aria-hidden="true"></canvas><div class="three-fallback" aria-hidden="true"></div></div></div>
    <div class="wrap ev-hero-inner">
      <p class="eyebrow">14–16 May · Riverside Docks · Sample edition</p>
      <h1 class="ev-title" data-split>Nightshift</h1>
      <div class="ev-hero-row"><p class="ev-lede">Three nights of sound, light, and food at the river's edge. Twelve live acts, two stages, one late boat home.</p><div class="ev-hero-actions"><a class="btn btn-primary" data-magnetic href="#passes">Get passes</a><a class="btn btn-ghost" data-magnetic href="#schedule">See the schedule</a></div></div>
      <div class="ev-ticker" aria-hidden="true"><span>3 NIGHTS</span><span>2 STAGES</span><span>12 ACTS</span><span>RIVERSIDE DOCKS</span></div>
    </div>
  </section>
  <div class="magic-marquee" aria-hidden="true"><div class="magic-marquee-track"><span>Nightshift</span><span>Live sound</span><span>Light rooms</span><span>River food</span><span>Late sets</span><span>Sample line-up</span></div><div class="magic-marquee-track"><span>Nightshift</span><span>Live sound</span><span>Light rooms</span><span>River food</span><span>Late sets</span><span>Sample line-up</span></div></div>
  <section class="ev-lineup wrap" id="lineup">
    <header class="ev-head" data-reveal><p class="eyebrow">Line-up</p><h2>Twelve acts. <span class="magic-shimmer">Three curfew edges.</span></h2><p>Sample artist names for the template. Swap them for your real programme.</p></header>
    <div class="ev-acts">
      <article class="ev-act reveal" data-reveal><span class="ev-act-num">01</span><h3>Glass Harbor</h3><p>Ambient electronics · Fri · Main stage</p></article>
      <article class="ev-act reveal" data-reveal><span class="ev-act-num">02</span><h3>Mona Vale</h3><p>Art pop · Fri · River room</p></article>
      <article class="ev-act reveal" data-reveal><span class="ev-act-num">03</span><h3>Static Bloom</h3><p>Post-rock · Fri · Main stage</p></article>
      <article class="ev-act reveal" data-reveal><span class="ev-act-num">04</span><h3>Kestrel 9</h3><p>Jazz fusion · Sat · Main stage</p></article>
      <article class="ev-act reveal" data-reveal><span class="ev-act-num">05</span><h3>Low Tide Radio</h3><p>Dub · Sat · River room</p></article>
      <article class="ev-act reveal" data-reveal><span class="ev-act-num">06</span><h3>Paper Satellites</h3><p>Indie folk · Sat · Main stage</p></article>
      <article class="ev-act reveal" data-reveal><span class="ev-act-num">07</span><h3>Prism Youth</h3><p>Synth wave · Sat · River room</p></article>
      <article class="ev-act reveal" data-reveal><span class="ev-act-num">08</span><h3>Harbor Lights</h3><p>Soul revue · Sun · Main stage</p></article>
      <article class="ev-act reveal" data-reveal><span class="ev-act-num">09</span><h3>Odeon Field</h3><p>Minimal techno · Sun · River room</p></article>
    </div>
  </section>
  <section class="ev-schedule" id="schedule">
    <div class="wrap">
      <header class="ev-head" data-reveal><p class="eyebrow">Schedule</p><h2>Pick your <span class="magic-shimmer">night</span>.</h2></header>
      <div class="ev-days" role="tablist" aria-label="Festival days">
        <button class="ev-day" type="button" role="tab" data-day="fri" aria-selected="true">Fri 14</button>
        <button class="ev-day" type="button" role="tab" data-day="sat" aria-selected="false">Sat 15</button>
        <button class="ev-day" type="button" role="tab" data-day="sun" aria-selected="false">Sun 16</button>
      </div>
      <div class="ev-day-panel" data-day-panel="fri" role="tabpanel">
        <div class="ev-slot"><span>17:30</span><div><h3>Doors + river food</h3><p>Food stalls and record market open along the quay.</p></div></div>
        <div class="ev-slot"><span>19:00</span><div><h3>Glass Harbor</h3><p>Ambient electronics · Main stage</p></div></div>
        <div class="ev-slot"><span>20:45</span><div><h3>Mona Vale</h3><p>Art pop · River room</p></div></div>
        <div class="ev-slot"><span>22:15</span><div><h3>Static Bloom</h3><p>Post-rock · Main stage</p></div></div>
      </div>
      <div class="ev-day-panel" data-day-panel="sat" role="tabpanel" hidden>
        <div class="ev-slot"><span>16:00</span><div><h3>Light rooms open</h3><p>Installations and workshops along the west warehouse.</p></div></div>
        <div class="ev-slot"><span>18:30</span><div><h3>Kestrel 9</h3><p>Jazz fusion · Main stage</p></div></div>
        <div class="ev-slot"><span>20:15</span><div><h3>Low Tide Radio</h3><p>Dub · River room</p></div></div>
        <div class="ev-slot"><span>21:15</span><div><h3>Paper Satellites</h3><p>Indie folk · Main stage</p></div></div>
        <div class="ev-slot"><span>23:00</span><div><h3>Prism Youth</h3><p>Synth wave · River room</p></div></div>
      </div>
      <div class="ev-day-panel" data-day-panel="sun" role="tabpanel" hidden>
        <div class="ev-slot"><span>15:00</span><div><h3>Slow brunch session</h3><p>Acoustic sets and coffee on the terrace.</p></div></div>
        <div class="ev-slot"><span>17:30</span><div><h3>Harbor Lights</h3><p>Soul revue · Main stage</p></div></div>
        <div class="ev-slot"><span>19:45</span><div><h3>Odeon Field</h3><p>Minimal techno · River room</p></div></div>
        <div class="ev-slot"><span>21:30</span><div><h3>Closing light show</h3><p>All stages · River's edge</p></div></div>
      </div>
    </div>
  </section>
  <section class="ev-info wrap" id="info">
    <div class="magic-bento ev-info-grid">
      <article class="ev-info-card magic-border reveal" data-reveal><p class="eyebrow">Getting there</p><h3>Riverside Docks</h3><p>Sample venue copy. Add transit, shuttle, and walking directions here.</p></article>
      <article class="ev-info-card magic-border reveal" data-reveal><p class="eyebrow">What to bring</p><h3>Layer up</h3><p>It gets cool by the water. Bring a refillable bottle, ID, and a light jacket.</p></article>
      <article class="ev-info-card magic-border reveal" data-reveal><p class="eyebrow">Access</p><h3>Step-free routes</h3><p>Both stages have level access, a viewing platform, and accessible toilets nearby.</p></article>
    </div>
  </section>
  <section class="ev-passes wrap" id="passes" data-reveal>
    <div class="ev-pass-box magic-border"><div><p class="eyebrow">Sample pass copy</p><h2>Three nights. One wristband.</h2><p>Replace this sample ticket copy and link with your real box office before publishing.</p></div><a class="btn btn-primary" data-magnetic href="mailto:tickets@example.com">Get passes</a></div>
  </section>
</main>
<footer class="site-footer"><div class="wrap foot-grid"><p class="footer-note">Nightshift is a sample event microsite template. Replace the dates, line-up, venue copy, and ticket link with your real event details before publishing.</p><p class="stack-note">p5.js 2.4.0 · Three.js r188 · GSAP 3.15.1 · Magic UI patterns · Motion 15</p></div></footer>`,
    css: `
.ev-hero{position:relative;overflow:hidden;padding:70px 0 62px;background:radial-gradient(circle at 68% 38%,color-mix(in srgb,var(--accent) 18%,transparent),transparent 46%),var(--paper)}
.ev-hero .p5-stage{opacity:.8}
.ev-three{position:absolute;right:4%;top:10%;width:min(42vw,520px);aspect-ratio:1;opacity:.85;pointer-events:none;z-index:1}
.ev-three .three-fallback{width:72%}
.ev-hero-inner{position:relative;z-index:3}
.ev-title{font-family:var(--display);font-weight:900;font-size:clamp(74px,16.5vw,236px);line-height:.78;letter-spacing:-.07em;margin:20px 0 24px;text-transform:uppercase;text-wrap:nowrap}
.ev-hero-row{display:flex;align-items:flex-end;justify-content:space-between;gap:28px;flex-wrap:wrap;max-width:980px}
.ev-lede{max-width:46ch;font-size:clamp(16px,1.5vw,19px);line-height:1.65;color:var(--muted)}
.ev-hero-actions{display:flex;flex-wrap:wrap;gap:10px}
.ev-ticker{display:flex;flex-wrap:wrap;gap:10px 26px;margin-top:38px;padding-top:18px;border-top:1px solid var(--line);font-family:var(--mono);font-size:10px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
.ev-ticker span{display:inline-flex;align-items:center;gap:8px}.ev-ticker span::before{content:"";width:6px;height:6px;background:var(--accent);border-radius:50%}
.ev-head{max-width:760px;margin-bottom:30px}
.ev-head h2,.ev-pass-box h2{font-family:var(--display);font-weight:900;font-size:clamp(40px,5.6vw,82px);line-height:.88;letter-spacing:-.04em;margin:14px 0 14px;text-transform:uppercase;text-wrap:balance}
.ev-head p:not(.eyebrow){max-width:52ch;font-size:15.5px;line-height:1.65;color:var(--muted)}
.ev-lineup{padding:82px 0 68px}
.ev-acts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;border-top:1px solid var(--line);border-left:1px solid var(--line)}
.ev-act{position:relative;padding:22px;border-right:1px solid var(--line);border-bottom:1px solid var(--line);min-width:0;transition:background-color .18s ease}
.ev-act:hover{background:color-mix(in srgb,var(--accent) 10%,transparent)}
.ev-act-num{font-family:var(--mono);font-size:9px;letter-spacing:.12em;color:var(--accent)}
.ev-act h3{font-family:var(--display);font-weight:900;font-size:clamp(22px,2.7vw,34px);line-height:.98;letter-spacing:-.02em;margin:24px 0 8px;text-transform:uppercase;overflow-wrap:anywhere}
.ev-act p{font-family:var(--mono);font-size:9.5px;letter-spacing:.05em;line-height:1.5;text-transform:uppercase;color:var(--muted)}
.ev-schedule{padding:78px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:var(--surface)}
.ev-days{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:22px}
.ev-day{padding:10px 16px;border:1px solid var(--line);border-radius:999px;background:transparent;font-family:var(--mono);font-size:10px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);transition:background-color .15s ease,color .15s ease,border-color .15s ease}
.ev-day[aria-selected="true"]{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.ev-day-panel{display:grid;border-top:1px solid var(--line)}
.ev-slot{display:grid;grid-template-columns:100px minmax(0,1fr);gap:20px;padding:18px 0;border-bottom:1px solid var(--line);align-items:start}
.ev-slot>span{font-family:var(--mono);font-size:11px;font-weight:600;letter-spacing:.08em;color:var(--accent)}
.ev-slot h3{font-family:var(--display);font-size:clamp(22px,2.4vw,30px);font-weight:900;line-height:1;letter-spacing:-.01em;text-transform:uppercase;margin-bottom:6px}
.ev-slot p{font-size:14px;line-height:1.55;color:var(--muted)}
.ev-info{padding:78px 0 60px}
.ev-info-grid .ev-info-card{grid-column:span 4;padding:24px;border-radius:16px;min-width:0}
.ev-info-card h3{font-family:var(--display);font-weight:900;font-size:clamp(24px,2.6vw,32px);line-height:1;letter-spacing:-.01em;text-transform:uppercase;margin:16px 0 8px}
.ev-info-card p:not(.eyebrow){font-size:14px;line-height:1.65;color:var(--muted)}
.ev-passes{padding:16px 0 84px}
.ev-pass-box{display:flex;align-items:center;justify-content:space-between;gap:26px;padding:36px;border-radius:22px;background:linear-gradient(130deg,color-mix(in srgb,var(--accent) 19%,var(--surface)),var(--surface) 62%)}
.ev-pass-box h2{max-width:12ch;margin-bottom:12px}.ev-pass-box p:not(.eyebrow){max-width:46ch;font-size:14px;line-height:1.65;color:var(--muted)}
@media (max-width:960px){.ev-acts{grid-template-columns:repeat(2,minmax(0,1fr))}.ev-info-grid .ev-info-card{grid-column:span 12}.ev-pass-box{flex-direction:column;align-items:flex-start}.ev-three{opacity:.4}}
@media (max-width:640px){.ev-hero{padding:44px 0 46px}.ev-title{font-size:clamp(66px,21vw,116px);letter-spacing:-.055em}.ev-three{width:74vw;right:-18%;top:4%;opacity:.32}.ev-acts{grid-template-columns:1fr}.ev-lineup,.ev-schedule,.ev-info{padding:54px 0}.ev-slot{grid-template-columns:68px minmax(0,1fr);gap:12px}.ev-passes{padding:8px 0 58px}.ev-pass-box{padding:24px 20px}.ev-ticker{gap:8px 16px;font-size:9px}}
`,
    js: `
(function () {
  var buttons = Array.prototype.slice.call(document.querySelectorAll("[data-day]"));
  var panels = Array.prototype.slice.call(document.querySelectorAll("[data-day-panel]"));
  buttons.forEach(function (button) {
    button.addEventListener("click", function () {
      var day = button.getAttribute("data-day");
      buttons.forEach(function (other) { other.setAttribute("aria-selected", other === button ? "true" : "false"); });
      panels.forEach(function (panel) { panel.hidden = panel.getAttribute("data-day-panel") !== day; });
    });
  });
})();`
  }
];
