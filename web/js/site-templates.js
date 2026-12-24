/* Pure Website Builder document, split, and ZIP helpers (no DOM or network required). */
import { SITE_CDN, SITE_IMPORT_MAP, SITE_TEMPLATE_DEFS, SITE_BASE_CSS, SITE_BASE_JS } from "./site-template-defs.js";

export { SITE_CDN, SITE_IMPORT_MAP, SITE_TEMPLATE_DEFS, SITE_BASE_CSS, SITE_BASE_JS };
export const SITE_STUDIO_FORMAT = "website-studio/v1";
export const SITE_STACK_LABEL = "p5.js 2.4.0 · Three.js r188 · GSAP 3.15.1 · Magic UI · Motion v15";

export const SITE_BREAKPOINTS = [
  { id: "mobile", label: "Mobile", width: 375, height: 812 },
  { id: "tablet", label: "Tablet", width: 768, height: 1024 },
  { id: "desktop", label: "Desktop", width: 1440, height: 900 },
];

export const SITE_BREAKPOINT_MAP = Object.fromEntries(SITE_BREAKPOINTS.map((item) => [item.id, item]));

export function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function slugify(value, fallback = "website") {
  const slug = String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || fallback;
}

export function getSiteTemplateList() {
  return SITE_TEMPLATE_DEFS.map((def) => ({ id: def.id, name: def.name, tagline: def.tagline, blurb: def.blurb, prompt: def.prompt }));
}

export function getSiteTemplate(id) {
  return SITE_TEMPLATE_DEFS.find((item) => item.id === id) || SITE_TEMPLATE_DEFS[0];
}

export function resolveSiteTemplateId(value) {
  const raw = String(value || "").trim().toLowerCase();
  const match = SITE_TEMPLATE_DEFS.find((item) => item.id === raw || item.name.toLowerCase() === raw);
  return match ? match.id : SITE_TEMPLATE_DEFS[0].id;
}

function buildSiteCss(def) {
  const rootVars = [
    `--paper:${def.paper}`,
    `--ink:${def.ink}`,
    `--accent:${def.accent}`,
    `--accent-2:${def.accent2}`,
    `--accent-ink:${def.accentInk}`,
    `--surface:${def.surface}`,
    `--muted:color-mix(in srgb,var(--ink) 64%,transparent)`,
    `--line:color-mix(in srgb,var(--ink) 17%,transparent)`,
    `--display:${def.display}`,
    `--body:${def.body}`,
    `--mono:${def.mono}`,
  ].join(";");
  return `:root{${rootVars}}\n${SITE_BASE_CSS}\n${def.css}\n`;
}

function buildSiteJs(def) {
  return `${SITE_BASE_JS}\n${def.js || ""}\n`;
}

const P5_LOCALE_SEED = '<script>try{localStorage.setItem(navigator.language+"-2.4.0","{}")}catch(e){}</script>';

function buildCdnTags(indent = "  ") {
  return [
    P5_LOCALE_SEED,
    `<script src="${SITE_CDN.p5}"></script>`,
    `<script src="${SITE_CDN.gsap}"></script>`,
    `<script src="${SITE_CDN.scrollTrigger}"></script>`,
    `<script src="${SITE_CDN.splitText}"></script>`,
    `<script src="${SITE_CDN.motion}"></script>`,
  ].map((line) => indent + line).join("\n");
}

export function buildTemplateReadme(def, options = {}) {
  const title = options.title || def.title;
  return [
    `# ${def.name} — ${title}`,
    "",
    `${def.tagline} A ready-to-run starter from the Proxima Website Builder.`,
    "",
    "## Run locally",
    "",
    "No build step or framework is needed. Keep `index.html`, `styles.css`, and `app.js` in the same folder.",
    "",
    "```bash",
    "python3 -m http.server 8080",
    "```",
    "",
    "Open `http://localhost:8080` in a modern browser. You can also open `index.html` directly, though a local server gives the cleanest results.",
    "",
    "## Files",
    "",
    "- `index.html` — semantic page markup, the Three.js import map, and the pinned CDN script tags.",
    "- `styles.css` — editorial layout, Magic UI CSS patterns, live breakpoints at 375px / 768px / 1440px, print rules, and `prefers-reduced-motion` fallbacks.",
    "- `app.js` — p5.js 2.4.0 generative canvas, Three.js r188 WebGPURenderer hero with WebGL 2 fallback, GSAP 3.15.1 ScrollTrigger + SplitText choreography, Motion 15 micro-interactions, and IntersectionObserver pause logic.",
    "- `README.md` — this guide.",
    "",
    "## Performance and motion",
    "",
    "- Canvas resolution is capped with `Math.min(window.devicePixelRatio || 1, 2)`.",
    "- p5.js and Three.js pause offscreen with `IntersectionObserver`; Three.js also pauses when `document.hidden` and disposes resources on `pagehide`.",
    "- `prefers-reduced-motion: reduce` draws static p5/Three frames, skips GSAP timelines and pins, and leaves content readable if a CDN fails.",
    "- GSAP owns scroll timelines and pins. Motion owns hover, tap, and micro-interactions. They never animate the same CSS property on the same element.",
    "",
    "## Pinned stack",
    "",
    "- p5.js 2.4.0 (with the locale seed before the script tag to avoid a 404 fetch)",
    "- Three.js 0.188.0 (r188): `three/webgpu` `WebGPURenderer` with explicit `forceWebGL: true` WebGL 2 fallback and a CSS fallback",
    "- GSAP 3.15.1 with ScrollTrigger and SplitText",
    "- Magic UI patterns recreated in scoped CSS (marquee, shimmer, border beam, bento)",
    "- Motion 15.0.3 (`window.Motion`)",
    "",
    "Replace the sample copy, links, and colors before you publish.",
    "",
  ].join("\n");
}

export function buildProjectFiles(templateId, options = {}) {
  const def = getSiteTemplate(resolveSiteTemplateId(templateId));
  const title = String(options.title || def.title);
  const css = buildSiteCss(def);
  const js = buildSiteJs(def);
  const indexHtml = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    `  <title>${escapeHtml(title)}</title>`,
    `  <meta name="description" content="${escapeHtml(def.tagline)}">`,
    `  <script type="importmap">${JSON.stringify(SITE_IMPORT_MAP)}</script>`,
    '  <link rel="stylesheet" href="styles.css">',
    "</head>",
    `<body data-template="${def.id}" data-sketch="${def.sketch}" data-shape="${def.shape}">`,
    def.bodyHtml.trim(),
    buildCdnTags("  "),
    '  <script src="app.js" defer></script>',
    "</body>",
    "</html>",
    "",
  ].join("\n");
  const readme = buildTemplateReadme(def, { title });
  const baseName = `proxima-${def.id}`;
  return {
    format: SITE_STUDIO_FORMAT,
    id: def.id,
    name: def.name,
    title,
    tagline: def.tagline,
    prompt: def.prompt,
    baseName,
    fileName: baseName + ".zip",
    html: indexHtml,
    css,
    js,
    readme,
    files: {
      "index.html": indexHtml,
      "styles.css": css,
      "app.js": js,
      "README.md": readme,
    },
  };
}

export function buildSiteDocument(templateId, options = {}) {
  const def = getSiteTemplate(resolveSiteTemplateId(templateId));
  const project = buildProjectFiles(def.id, options);
  const singleHtml = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    `  <title>${escapeHtml(project.title)}</title>`,
    `  <meta name="description" content="${escapeHtml(def.tagline)}">`,
    `  <script type="importmap">${JSON.stringify(SITE_IMPORT_MAP)}</script>`,
    "  <style>",
    project.css.trimEnd(),
    "  </style>",
    "</head>",
    `<body data-template="${def.id}" data-sketch="${def.sketch}" data-shape="${def.shape}">`,
    def.bodyHtml.trim(),
    buildCdnTags("  "),
    "  <script>",
    project.js.trimEnd(),
    "  </script>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
  return {
    ...project,
    singleHtml,
    singleFileName: project.baseName + ".html",
  };
}

function buildGenericReadme(title, source) {
  const detected = [];
  if (/p5(?:\.min)?\.js|new p5\s*\(/i.test(source)) detected.push("p5.js 2.4.0 generative canvas");
  if (/three(?:\.module|\.webgpu)?|WebGPURenderer/i.test(source)) detected.push("Three.js r188 3D layer");
  if (/gsap|ScrollTrigger|SplitText/i.test(source)) detected.push("GSAP 3.15.1 scroll and text choreography");
  if (/magic-|Magic UI/i.test(source)) detected.push("Magic UI CSS patterns");
  if (/window\.Motion|motion\.js|MotionLib/i.test(source)) detected.push("Motion v15 interactions");
  const stackLines = detected.length
    ? detected.map((item) => `- ${item}`).join("\n")
    : "- Static HTML, CSS, and JavaScript (no framework required)";
  return [
    `# ${title}`,
    "",
    "Exported from the Proxima Website Builder as a ready-to-run static project.",
    "",
    "## Run locally",
    "",
    "Keep `index.html`, `styles.css`, and `app.js` in the same folder, then run:",
    "",
    "```bash",
    "python3 -m http.server 8080",
    "```",
    "",
    "Open `http://localhost:8080` in a browser. You can also open `index.html` directly.",
    "",
    "## Files",
    "",
    "- `index.html` — page markup, external CDN script tags, and any module import map.",
    "- `styles.css` — all extracted styles, responsive breakpoints at 375px / 768px / 1440px, and `prefers-reduced-motion` rules.",
    "- `app.js` — extracted page scripts including canvas, scroll, and interaction logic.",
    "- `README.md` — this guide.",
    "",
    "## Stack detected",
    "",
    stackLines,
    "",
    "## Motion and performance notes",
    "",
    "- Keep canvas device pixel ratio capped at 2 for smooth mobile rendering.",
    "- Pause offscreen animation loops with `IntersectionObserver` and honor `prefers-reduced-motion`.",
    "- Review sample copy, links, and asset URLs before publishing.",
    "",
  ].join("\n");
}

/** Split a single HTML document into index.html, styles.css, app.js, and README.md. */
export function splitHtmlDocument(html, options = {}) {
  let source = String(html == null ? "" : html);
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(source);
  const title = String(options.title || (titleMatch && titleMatch[1].replace(/<[^>]+>/g, "")) || "Proxima Website").trim() || "Proxima Website";
  const styles = [];
  const scripts = [];
  let needsModule = false;
  source = source.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (match, attrs, body) => {
    if (/\bsrc\s*=/i.test(attrs)) return match;
    if (body.trim()) styles.push(body.trim());
    return "";
  });
  source = source.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (match, attrs, body) => {
    if (/\bsrc\s*=/i.test(attrs)) return match;
    if (/type\s*=\s*["'](?:importmap|application\/(?:ld\+)?json)["']/i.test(attrs)) return match;
    if (/localStorage\.setItem\([^)]*-2\.4\.0/.test(body)) return match;
    if (!body.trim()) return "";
    if (/type\s*=\s*["']module["']/i.test(attrs)) needsModule = true;
    scripts.push(body.trim());
    return "";
  });
  const css = styles.join("\n\n") + (styles.length ? "\n" : "");
  const js = scripts.join("\n\n") + (scripts.length ? "\n" : "");
  let indexHtml = source.replace(/\n{3,}/g, "\n\n");
  if (!/rel\s*=\s*["']stylesheet["'][^>]*href\s*=\s*["']styles\.css["']/i.test(indexHtml)) {
    const link = '  <link rel="stylesheet" href="styles.css">\n';
    if (/<\/head>/i.test(indexHtml)) indexHtml = indexHtml.replace(/<\/head>/i, (m) => link + m);
    else indexHtml = link + indexHtml;
  }
  if (!/src\s*=\s*["']app\.js["']/i.test(indexHtml)) {
    const tag = needsModule ? '  <script type="module" src="app.js"></script>\n' : '  <script src="app.js" defer></script>\n';
    if (/<\/body>/i.test(indexHtml)) indexHtml = indexHtml.replace(/<\/body>/i, (m) => tag + m);
    else indexHtml += "\n" + tag;
  }
  const readme = buildGenericReadme(title, indexHtml + "\n" + css + "\n" + js);
  const baseName = slugify(options.baseName || title, "website");
  return {
    title,
    baseName,
    fileName: baseName + ".zip",
    html: indexHtml,
    css,
    js,
    readme,
    module: needsModule,
    files: {
      "index.html": indexHtml,
      "styles.css": css,
      "app.js": js,
      "README.md": readme,
    },
  };
}

let CRC_TABLE = null;
function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  CRC_TABLE = table;
  return table;
}

export function crc32(bytes) {
  const table = crcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Build a valid store-method ZIP archive (no external dependency) from a name -> text map. */
export function createZipBytes(files) {
  const encoder = new TextEncoder();
  const names = Object.keys(files || {});
  const entries = names.map((name) => {
    const raw = files[name];
    const data = raw instanceof Uint8Array ? raw : encoder.encode(String(raw == null ? "" : raw));
    return { nameBytes: encoder.encode(name), data, crc: crc32(data), offset: 0 };
  });
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  entries.forEach((entry) => {
    entry.offset = offset;
    const local = new Uint8Array(30 + entry.nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x0021, true);
    lv.setUint32(14, entry.crc, true);
    lv.setUint32(18, entry.data.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, entry.nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(entry.nameBytes, 30);
    localParts.push(local, entry.data);
    offset += local.length + entry.data.length;
  });
  const centralStart = offset;
  entries.forEach((entry) => {
    const central = new Uint8Array(46 + entry.nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x0021, true);
    cv.setUint32(16, entry.crc, true);
    cv.setUint32(20, entry.data.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, entry.nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, entry.offset, true);
    central.set(entry.nameBytes, 46);
    centralParts.push(central);
    offset += central.length;
  });
  const centralSize = offset - centralStart;
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralStart, true);
  ev.setUint16(20, 0, true);
  const total = offset + end.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  [...localParts, ...centralParts, end].forEach((part) => {
    out.set(part, cursor);
    cursor += part.length;
  });
  return out;
}

export default {
  SITE_STUDIO_FORMAT,
  SITE_BREAKPOINTS,
  getSiteTemplateList,
  getSiteTemplate,
  buildProjectFiles,
  buildSiteDocument,
  splitHtmlDocument,
  createZipBytes,
};
