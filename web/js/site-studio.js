/* Proxima Website Builder studio: Template Gallery, live preview, Performance & Motion Inspector,
 * and one-click single-file / project ZIP export. Shared by web and desktop; zero backend.
 */
import { getSiteTemplate, getSiteTemplateList, resolveSiteTemplateId, buildSiteDocument, buildProjectFiles, splitHtmlDocument, createZipBytes, escapeHtml, slugify, SITE_BREAKPOINTS, SITE_BREAKPOINT_MAP, SITE_STUDIO_FORMAT, SITE_STACK_LABEL, SITE_TEMPLATE_DEFS } from "./site-templates.js";

export * from "./site-templates.js";

const STUDIO_STYLE_ID = "site-studio-styles";
export const SITE_GALLERY_LABEL = "Template Gallery";
export const SITE_BREAKPOINT_LABELS = ["Mobile 375px", "Tablet 768px", "Desktop 1440px"];

const STUDIO_CSS = `
.site-template-gallery{margin:0 0 10px;padding:14px;border:1px solid var(--line);border-radius:18px;background:var(--surface,var(--panel,#14151b));box-shadow:0 18px 48px rgba(0,0,0,.22);color:var(--ink,#f4f4ef)}
.site-gallery-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:10px}
.site-gallery-title{font-family:var(--mono,ui-monospace,monospace);font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;margin:0 0 3px}
.site-gallery-sub{font-size:12px;line-height:1.45;color:var(--muted,#9b9da6);margin:0;max-width:52ch}
.site-gallery-close{flex:none;width:30px;height:30px;border:1px solid var(--line);border-radius:9px;background:transparent;color:inherit;font-size:17px;line-height:1;display:inline-flex;align-items:center;justify-content:center}
.site-gallery-close:hover{border-color:var(--accent);color:var(--accent)}
.site-gallery-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(114px,1fr));gap:7px}
.site-template-card{display:flex;flex-direction:column;gap:0;width:100%;min-width:0;padding:0;border:1px solid var(--line);border-radius:13px;overflow:hidden;text-align:left;background:var(--surface-2,#181a20);color:inherit;transition:transform .16s ease,border-color .16s ease,box-shadow .16s ease}
.site-template-card:hover{transform:translateY(-2px);border-color:var(--accent,#ff6a3d);box-shadow:0 12px 26px rgba(0,0,0,.28)}
.site-template-thumb{position:relative;display:block;width:100%;aspect-ratio:16/10;overflow:hidden;background:var(--thumb-paper,#111);color:var(--thumb-ink,#fff)}
.site-template-thumb::before{content:"";position:absolute;left:10%;top:14%;width:44%;height:9%;border-radius:99px;background:var(--thumb-ink,#fff);opacity:.9;box-shadow:0 18px 0 -1px var(--thumb-accent,#ff6a3d),0 34px 0 -1px var(--thumb-ink,#fff);opacity:.8}
.site-template-thumb::after{content:"";position:absolute;right:-8%;bottom:-16%;width:56%;aspect-ratio:1;border-radius:50%;background:radial-gradient(circle at 36% 32%,var(--thumb-accent,#ff6a3d),transparent 68%),var(--thumb-surface,transparent);opacity:.95}
.site-template-thumb b{position:absolute;right:9px;bottom:7px;z-index:2;font-family:inherit;font-size:9px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;opacity:.72}
.site-template-card[data-site-template="portfolio"] .site-template-thumb::before{width:58%;height:14%;top:26%;border-radius:2px;box-shadow:0 16px 0 -2px var(--thumb-accent,#e24b2d),0 30px 0 -1px var(--thumb-ink,#17130f)}
.site-template-card[data-site-template="saas"] .site-template-thumb::after{border-radius:16px;width:46%;aspect-ratio:1.4;right:8%;bottom:12%;background:linear-gradient(140deg,var(--thumb-accent,#d8ff4a),transparent 75%)}
.site-template-card[data-site-template="resume"] .site-template-thumb::before{width:70%;height:12%;border-radius:3px;top:22%;box-shadow:0 18px 0 -3px var(--thumb-ink,#121a2a),0 30px 0 -4px var(--thumb-accent,#335cff)}
.site-template-card[data-site-template="product3d"] .site-template-thumb::after{right:22%;bottom:8%;width:42%;box-shadow:0 0 0 8px color-mix(in srgb,var(--thumb-accent,#b6ff3c) 22%,transparent)}
.site-template-card[data-site-template="event"] .site-template-thumb::before{width:78%;height:18%;top:32%;border-radius:2px;box-shadow:0 20px 0 -2px var(--thumb-accent,#ff5a1f)}
.site-template-copy{display:flex;flex-direction:column;gap:2px;padding:9px 9px 10px;min-width:0}
.site-template-name{font-size:12px;font-weight:700;letter-spacing:-.01em;line-height:1.28}
.site-template-blurb{font-size:10px;line-height:1.4;color:var(--muted,#9b9da6)}
.site-template-open{margin-top:4px;font-family:var(--mono,monospace);font-size:8px;letter-spacing:.07em;text-transform:uppercase;color:var(--accent,#ff6a3d)}
body.site-studio-open{overflow:hidden}
.site-studio-overlay{position:fixed;inset:0;z-index:1900;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(5,6,8,.74);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;color:#f2f3ed}
.site-studio-overlay[hidden]{display:none}
.site-studio-dialog{display:flex;flex-direction:column;width:min(1320px,96vw);height:min(900px,94vh);min-height:0;overflow:hidden;border:1px solid rgba(255,255,255,.12);border-radius:20px;background:#0d0f12;box-shadow:0 40px 120px rgba(0,0,0,.64)}
.site-studio-head{display:flex;align-items:center;gap:14px;padding:14px 16px;border-bottom:1px solid rgba(255,255,255,.09);background:#12151a;min-width:0}
.site-studio-brand{display:flex;align-items:center;gap:10px;min-width:0;flex:1}
.site-studio-dot{flex:none;width:11px;height:11px;border-radius:4px;background:#ff6a3d;box-shadow:0 0 0 4px rgba(255,106,61,.18)}
.site-studio-titles{min-width:0}
.site-studio-kicker{display:block;font-family:var(--mono,ui-monospace,monospace);font-size:9px;letter-spacing:.14em;text-transform:uppercase;color:#8b909b;margin-bottom:2px}
.site-studio-title{margin:0;font-size:15px;font-weight:700;letter-spacing:-.01em;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.site-studio-stack{flex:none;display:inline-flex;align-items:center;gap:6px;max-width:38vw;padding:6px 10px;border:1px solid rgba(255,255,255,.1);border-radius:999px;font-family:var(--mono,ui-monospace,monospace);font-size:9px;letter-spacing:.04em;color:#a6abb5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.site-studio-close{flex:none;width:34px;height:34px;border:1px solid rgba(255,255,255,.14);border-radius:10px;background:transparent;color:#f2f3ed;font-size:19px;line-height:1;display:inline-flex;align-items:center;justify-content:center}
.site-studio-close:hover{border-color:#ff6a3d;color:#ff6a3d}
.site-studio-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border-bottom:1px solid rgba(255,255,255,.09);background:#0f1216}
.site-studio-group{display:flex;align-items:center;gap:4px;padding:3px;border:1px solid rgba(255,255,255,.1);border-radius:11px;background:#151920;min-width:0;flex-wrap:wrap}
.site-studio-label{font-family:var(--mono,ui-monospace,monospace);font-size:8.5px;letter-spacing:.1em;text-transform:uppercase;color:#7f8590;padding:0 5px}
.site-vp-btn{display:inline-flex;align-items:center;gap:5px;min-height:30px;padding:5px 9px;border:0;border-radius:8px;background:transparent;color:#aeb3bd;font-family:var(--mono,ui-monospace,monospace);font-size:9.5px;font-weight:600;letter-spacing:.02em;white-space:nowrap}
.site-vp-btn b{font-weight:600;color:#7f8590}
.site-vp-btn:hover{color:#fff}
.site-vp-btn[aria-pressed="true"]{background:#ff6a3d;color:#170802}
.site-vp-btn[aria-pressed="true"] b{color:#421605}
.site-inspector-btn{display:inline-flex;align-items:center;gap:7px;min-height:36px;padding:7px 11px;border:1px solid rgba(255,255,255,.14);border-radius:10px;background:#151920;color:#e7e9e4;font-family:var(--mono,ui-monospace,monospace);font-size:9.5px;font-weight:600;letter-spacing:.03em}
.site-inspector-btn::before{content:"";width:7px;height:7px;border-radius:50%;background:#64e08a}
.site-inspector-btn[aria-pressed="true"]{border-color:#ff6a3d;background:rgba(255,106,61,.14);color:#ffd9c9}
.site-inspector-btn[aria-pressed="true"]::before{background:#ff6a3d}
.site-studio-actions{display:flex;align-items:center;gap:6px;margin-left:auto;flex-wrap:wrap}
.site-export-btn{min-height:36px;padding:7px 12px;border:1px solid rgba(255,255,255,.14);border-radius:10px;background:#151920;color:#f2f3ed;font-family:var(--mono,ui-monospace,monospace);font-size:9.5px;font-weight:600;letter-spacing:.02em;white-space:nowrap}
.site-export-btn:hover{border-color:#ff6a3d;color:#ffd9c9}
.site-export-btn.is-primary{background:#ff6a3d;border-color:#ff6a3d;color:#1a0802}
.site-export-btn.is-primary:hover{filter:brightness(1.07);color:#1a0802}
.site-studio-status{font-family:var(--mono,ui-monospace,monospace);font-size:9px;letter-spacing:.03em;color:#8bd99e;min-height:0;max-width:36ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.site-studio-body{display:flex;flex:1;min-height:0;min-width:0}
.site-studio-main{position:relative;display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;background:radial-gradient(circle at 50% 0,rgba(255,106,61,.07),transparent 46%),#090b0e}
.site-stage-meta{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:9px 14px;border-bottom:1px solid rgba(255,255,255,.07);background:#0d1014}
.site-stage-url{display:inline-flex;align-items:center;gap:7px;min-width:0;padding:5px 10px;border:1px solid rgba(255,255,255,.08);border-radius:999px;background:#14181e;font-family:var(--mono,ui-monospace,monospace);font-size:9px;color:#8f95a0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.site-stage-url::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:#64e08a}
.site-stage-device{font-family:var(--mono,ui-monospace,monospace);font-size:9px;letter-spacing:.06em;text-transform:uppercase;color:#aeb3bd;white-space:nowrap}
.site-studio-stage{position:relative;flex:1;min-height:0;overflow:auto;display:flex;align-items:flex-start;justify-content:center;padding:22px 18px 30px}
.site-stage-sizer{position:relative;flex:none;margin:0 auto;transition:width .22s ease,height .22s ease}
.site-studio-frame{position:absolute;left:0;top:0;border:0;outline:1px solid rgba(255,255,255,.14);border-radius:12px;background:#fff;transform-origin:top left;box-shadow:0 28px 80px rgba(0,0,0,.5);transition:width .22s ease,height .22s ease}
.site-inspector-panel{flex:none;width:292px;max-width:42vw;overflow-y:auto;border-left:1px solid rgba(255,255,255,.09);background:#111419;padding:16px}
.site-inspector-panel[hidden]{display:none}
.site-inspector-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px}
.site-inspector-title{margin:0;font-size:12px;font-weight:700;letter-spacing:.01em}
.site-inspector-badge{padding:3px 7px;border-radius:999px;background:rgba(100,224,138,.14);color:#8be6a6;font-family:var(--mono,ui-monospace,monospace);font-size:8px;letter-spacing:.08em;text-transform:uppercase}
.site-metric-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px}
.site-metric{padding:11px;border:1px solid rgba(255,255,255,.09);border-radius:12px;background:#151920;min-width:0}
.site-metric.is-wide{grid-column:1/-1}
.site-metric-label{display:block;margin-bottom:6px;font-family:var(--mono,ui-monospace,monospace);font-size:8px;letter-spacing:.09em;text-transform:uppercase;color:#7f8590}
.site-metric-value{display:flex;align-items:baseline;gap:4px;font-family:var(--mono,ui-monospace,monospace);font-size:24px;font-weight:700;line-height:1;letter-spacing:-.03em;color:#f2f3ed;min-width:0}
.site-metric-value small{font-size:9px;font-weight:500;letter-spacing:.04em;color:#8f95a0}
.site-metric-value.is-low{color:#ff9b6f}
.site-metric-value.is-good{color:#8be6a6}
.site-metric-sub{margin-top:6px;font-size:9.5px;line-height:1.4;color:#7f8590}
.site-fps-bars{display:flex;align-items:flex-end;gap:2px;height:22px;margin-top:8px}
.site-fps-bars i{flex:1;min-width:2px;height:4px;border-radius:2px;background:#3a404b;transition:height .2s ease,background-color .2s ease}
.site-fps-bars i.is-on{background:#64e08a}
.site-inspector-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px;margin-top:8px;border:1px solid rgba(255,255,255,.09);border-radius:12px;background:#151920}
.site-inspector-row p{margin:0;font-size:11px;font-weight:600;line-height:1.35}
.site-inspector-row small{display:block;margin-top:2px;font-size:9.5px;line-height:1.4;color:#7f8590;font-weight:400}
.site-switch{position:relative;flex:none;width:38px;height:22px;border:0;border-radius:999px;background:#2a303a;padding:0;transition:background-color .15s ease}
.site-switch::after{content:"";position:absolute;left:3px;top:3px;width:16px;height:16px;border-radius:50%;background:#dfe2dc;transition:transform .15s ease}
.site-switch[aria-checked="true"]{background:#ff6a3d}
.site-switch[aria-checked="true"]::after{transform:translateX(16px);background:#1a0802}
.site-inspector-note{margin:12px 0 0;padding-top:12px;border-top:1px solid rgba(255,255,255,.08);font-size:10.5px;line-height:1.55;color:#8f95a0}
.site-vp-list{display:grid;gap:5px;margin-top:8px}
.site-vp-state{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border:1px solid rgba(255,255,255,.07);border-radius:8px;font-family:var(--mono,ui-monospace,monospace);font-size:9px;color:#8f95a0;background:#0f1216}
.site-vp-state b{font-weight:600;color:#dfe2dc}
.site-vp-state.is-active{border-color:rgba(255,106,61,.5);color:#ffd0bd}
.site-vp-state.is-active b{color:#ff8a5c}
.site-studio-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:9px 14px;border-top:1px solid rgba(255,255,255,.09);background:#0f1216;font-family:var(--mono,ui-monospace,monospace);font-size:9px;letter-spacing:.03em;color:#7f8590}
.site-studio-foot strong{font-weight:600;color:#c5c9d1}
.site-studio-toast{position:absolute;left:50%;bottom:18px;z-index:5;transform:translateX(-50%) translateY(8px);padding:9px 13px;border:1px solid rgba(255,255,255,.14);border-radius:10px;background:#1b2028;color:#f2f3ed;font-size:11px;box-shadow:0 14px 32px rgba(0,0,0,.4);opacity:0;pointer-events:none;transition:opacity .2s ease,transform .2s ease;max-width:calc(100% - 32px);text-align:center}
.site-studio-toast.is-on{opacity:1;transform:translateX(-50%) translateY(0)}
@media (max-width:900px){.site-studio-overlay{padding:0}.site-studio-dialog{width:100vw;height:100dvh;max-height:100dvh;border-radius:0;border-left:0;border-right:0}.site-studio-stack{display:none}.site-studio-body{flex-direction:column;position:relative}.site-inspector-panel{position:absolute;left:0;right:0;bottom:0;z-index:4;width:100%;max-width:none;max-height:min(48vh,360px);border-left:0;border-top:1px solid rgba(255,255,255,.09);border-radius:14px 14px 0 0;box-shadow:0 -20px 50px rgba(0,0,0,.55);background:#111419}.site-studio-actions{width:100%;margin-left:0}.site-studio-bar{padding:8px 10px;gap:7px}.site-studio-group{padding:2px}.site-export-btn{flex:1;justify-content:center;text-align:center}.site-studio-stage{padding:14px 10px 24px}}
@media (max-width:560px){.site-studio-head{padding:11px 12px}.site-studio-title{font-size:13px}.site-studio-dialog{font-family:inherit}.site-vp-btn{padding:5px 7px;font-size:9px}.site-export-btn{font-size:9px;padding:7px 9px}.site-studio-foot{padding:8px 12px;font-size:8.5px}.site-template-gallery{padding:11px}.site-gallery-grid{grid-template-columns:repeat(auto-fit,minmax(112px,1fr))}.site-metric-value{font-size:21px}}
@media (prefers-reduced-motion:reduce){.site-template-card,.site-stage-sizer,.site-studio-frame,.site-switch,.site-switch::after,.site-studio-toast{transition:none!important}.site-template-card:hover{transform:none}}
`;

export function ensureSiteStudioStyles(doc = document) {
  if (!doc || !doc.head || doc.getElementById(STUDIO_STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STUDIO_STYLE_ID;
  style.textContent = STUDIO_CSS;
  doc.head.appendChild(style);
}

export function siteTemplateThumbStyle(def) {
  return `--thumb-paper:${def.paper};--thumb-ink:${def.ink};--thumb-accent:${def.accent};--thumb-surface:${def.surface};background:linear-gradient(135deg,${def.paper} 0 52%,${def.surface} 52% 100%)`;
}

/** Render the Template Gallery into a composer container. */
export function mountSiteGallery(container, options = {}) {
  if (!container || !container.ownerDocument) return null;
  ensureSiteStudioStyles(container.ownerDocument);
  const list = getSiteTemplateList();
  const cards = list.map((item) => {
    const def = getSiteTemplate(item.id);
    return `<button class="site-template-card" type="button" data-site-template="${item.id}" aria-label="Open ${escapeHtml(item.name)} in Website Builder">
      <span class="site-template-thumb" style="${siteTemplateThumbStyle(def)}" aria-hidden="true"><b>${escapeHtml(item.name.split(" ")[0])}</b></span>
      <span class="site-template-copy"><span class="site-template-name">${escapeHtml(item.name)}</span><span class="site-template-blurb">${escapeHtml(item.blurb)}</span><span class="site-template-open">Open in studio →</span></span>
    </button>`;
  }).join("");
  container.innerHTML = `<div class="site-template-gallery" data-site-gallery>
    <div class="site-gallery-head"><div><p class="site-gallery-title">${escapeHtml(SITE_GALLERY_LABEL)}</p><p class="site-gallery-sub">Five starter sites on the Proxima stack. Pick one to open the live Website Builder studio.</p></div>${options.onClose ? '<button class="site-gallery-close" type="button" data-site-gallery-close aria-label="Close Template Gallery">×</button>' : ""}</div>
    <div class="site-gallery-grid" role="list">${cards}</div>
  </div>`;
  container.hidden = false;
  const closeBtn = container.querySelector("[data-site-gallery-close]");
  if (closeBtn && typeof options.onClose === "function") {
    closeBtn.addEventListener("click", () => options.onClose());
  }
  container.querySelectorAll("[data-site-template]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = button.getAttribute("data-site-template");
      if (typeof options.onSelect === "function") options.onSelect(id, getSiteTemplate(id));
    });
  });
  return {
    element: container.firstElementChild,
    close() { container.hidden = true; },
  };
}

const METRICS_TYPE = "proxima-site-metrics";

const REDUCED_MOTION_BRIDGE = `<script>window.__PROXIMA_REDUCED_MOTION__=true;(function(){var nativeMatch=window.matchMedia?window.matchMedia.bind(window):null;if(!nativeMatch)return;window.matchMedia=function(query){var result=nativeMatch(query);if(/prefers-reduced-motion/i.test(String(query))){try{Object.defineProperty(result,"matches",{value:/reduce/i.test(String(query)),configurable:true});}catch(e){}}return result;};})();</script>`;

const PREVIEW_PROBE = `<script>(function(){if(window.__proximaSiteProbe)return;window.__proximaSiteProbe=true;var frames=0;var last=performance.now();function emit(now){frames+=1;if(now-last>=500){var fps=Math.round(frames*1000/(now-last));frames=0;last=now;var reduced=false;try{reduced=window.__PROXIMA_REDUCED_MOTION__===true||(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches);}catch(e){}try{window.parent.postMessage({type:"proxima-site-metrics",fps:fps,width:window.innerWidth,height:window.innerHeight,clientWidth:document.documentElement.clientWidth,dpr:window.devicePixelRatio||1,canvases:document.querySelectorAll("canvas").length,reduced:reduced,visibility:document.visibilityState},"*");}catch(e){}}requestAnimationFrame(emit);}requestAnimationFrame(emit);document.addEventListener("keydown",function(event){if(event.key==="Escape"||event.key==="Esc"){try{window.parent.postMessage({type:"proxima-site-escape"},"*");}catch(error){}}},true);})();</script>`;

/** Inject the metrics probe and optional reduced-motion override into a preview document. */
export function injectPreviewBridge(html, options = {}) {
  let out = String(html == null ? "" : html);
  const bridge = (options.reduced ? REDUCED_MOTION_BRIDGE : "") + PREVIEW_PROBE;
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (match) => match + "\n" + bridge);
  } else if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b[^>]*>/i, (match) => match + "\n<head>" + bridge + "</head>");
  } else {
    out = bridge + "\n" + out;
  }
  return out;
}

function asFullHtmlDocument(html, title) {
  const source = String(html == null ? "" : html).trim();
  if (/<html\b[\s>]/i.test(source)) return source + (source.endsWith("\n") ? "" : "\n");
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(title)}</title>\n</head>\n<body>\n${source}\n</body>\n</html>\n`;
}

export function downloadBytes(bytes, filename, mime = "application/octet-stream") {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { filename, bytes: bytes instanceof Blob ? null : bytes, blob };
}

function formatBytes(count) {
  const n = Number(count) || 0;
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";
  return (n / (1024 * 1024)).toFixed(2) + " MB";
}

function previewText(text) {
  return String(text == null ? "" : text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

let activeStudio = null;

/**
 * Open the shared Website Builder studio.
 * Template mode: openSiteStudio({ templateId: "portfolio" })
 * Artifact mode: openSiteStudio({ html, title, baseName, getHtml })
 * Optional saveBytes(filename, bytes, mime) lets desktop save through its own helper.
 */
export function openSiteStudio(options = {}) {
  if (activeStudio) activeStudio.close();
  ensureSiteStudioStyles();
  const mode = options.html != null ? "artifact" : "template";
  const templateId = resolveSiteTemplateId(options.templateId || options.id || "portfolio");
  const def = getSiteTemplate(templateId);
  const initialHtml = mode === "artifact" ? asFullHtmlDocument(options.html, options.title || "Proxima Website") : "";
  const title = String(options.title || (mode === "artifact" ? "Imported HTML" : def.title));
  const baseName = slugify(options.baseName || (mode === "artifact" ? title : "proxima-" + def.id), "website");
  const singleFileName = options.singleFileName || baseName + ".html";
  const zipFileName = options.zipFileName || baseName + ".zip";
  let viewportId = SITE_BREAKPOINT_MAP[options.viewport] ? options.viewport : "desktop";
  let inspectorOpen = Boolean(options.inspector);
  let reducedMotion = Boolean(options.reducedMotion);
  let fpsSamples = [];
  let statusTimer = 0;
  let toastTimer = 0;
  const previousFocus = document.activeElement;

  function currentSourceHtml() {
    if (mode === "template") return buildSiteDocument(templateId, { title }).singleHtml;
    if (typeof options.getHtml === "function") {
      const latest = options.getHtml();
      if (typeof latest === "string" && latest.trim()) return asFullHtmlDocument(latest, title);
    }
    return initialHtml;
  }

  const overlay = document.createElement("div");
  overlay.id = "site-studio-overlay";
  overlay.className = "site-studio-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", `${mode === "artifact" ? "Website export studio" : "Website Builder studio"} — ${title}`);
  overlay.innerHTML = `<div class="site-studio-dialog" role="document">
    <header class="site-studio-head">
      <div class="site-studio-brand"><span class="site-studio-dot" aria-hidden="true"></span><div class="site-studio-titles"><span class="site-studio-kicker">${mode === "artifact" ? "Website export studio" : "Website Builder · Template Gallery"}</span><p class="site-studio-title">${escapeHtml(title)}</p></div></div>
      <span class="site-studio-stack" title="Pinned Proxima website stack">${escapeHtml(SITE_STACK_LABEL)}</span>
      <button class="site-studio-close" id="site-studio-close" type="button" aria-label="Close Website Builder">×</button>
    </header>
    <div class="site-studio-bar">
      <div class="site-studio-group" role="group" aria-label="Live breakpoints"><span class="site-studio-label">Breakpoints</span>${SITE_BREAKPOINTS.map((bp, index) => `<button class="site-vp-btn" type="button" data-site-width="${bp.id}" data-width="${bp.width}" aria-pressed="false" aria-label="${SITE_BREAKPOINT_LABELS[index]} viewport" title="Preview at ${SITE_BREAKPOINT_LABELS[index]} wide">${bp.label} <b>${bp.width}px</b></button>`).join("")}</div>
      <button class="site-inspector-btn" id="site-inspector-toggle" type="button" aria-pressed="false" aria-controls="site-inspector-panel">Performance & Motion Inspector</button>
      <div class="site-studio-actions"><button class="site-export-btn" id="site-export-html" type="button">Export as Single .html</button><button class="site-export-btn is-primary" id="site-export-zip" type="button">Export as Project .zip</button></div>
    </div>
    <div class="site-studio-body">
      <div class="site-studio-main">
        <div class="site-stage-meta"><span class="site-stage-url">${escapeHtml(mode === "artifact" ? "artifact · local preview" : "proxima.local/" + def.id)}</span><span class="site-stage-device" id="site-stage-device"></span></div>
        <div class="site-studio-stage" id="site-studio-stage">
          <div class="site-stage-sizer" id="site-stage-sizer"><iframe class="site-studio-frame" id="site-studio-frame" title="Website preview" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe></div>
        </div>
        <div class="site-studio-toast" id="site-studio-toast" role="status" aria-live="polite"></div>
      </div>
      <aside class="site-inspector-panel" id="site-inspector-panel" aria-label="Performance and Motion Inspector"${inspectorOpen ? "" : " hidden"}>
        <div class="site-inspector-head"><h3 class="site-inspector-title">Performance & Motion</h3><span class="site-inspector-badge">Live preview</span></div>
        <div class="site-metric-grid">
          <div class="site-metric is-wide"><span class="site-metric-label">Active canvas FPS</span><div class="site-metric-value" id="site-fps-value">—<small>fps</small></div><div class="site-fps-bars" id="site-fps-bars" aria-hidden="true">${'<i></i>'.repeat(12)}</div><div class="site-metric-sub" id="site-fps-note">Waiting for preview frames…</div></div>
          <div class="site-metric"><span class="site-metric-label">Canvases</span><div class="site-metric-value" id="site-canvas-value">0</div><div class="site-metric-sub">p5 + Three.js</div></div>
          <div class="site-metric"><span class="site-metric-label">DPR cap</span><div class="site-metric-value" id="site-dpr-value">2×</div><div class="site-metric-sub">max device ratio</div></div>
        </div>
        <div class="site-inspector-row"><div><p>Reduced-motion preview</p><small>Static canvas frames, no pins or animation loops</small></div><button class="site-switch" id="site-reduced-toggle" type="button" role="switch" aria-checked="false" aria-label="Reduced-motion preview"></button></div>
        <div class="site-metric is-wide"><span class="site-metric-label">Live breakpoints</span><div class="site-vp-list" id="site-vp-list">${SITE_BREAKPOINTS.map((bp) => `<div class="site-vp-state" data-vp-state="${bp.id}"><span>${bp.label} <b>${bp.width}px</b></span><span>${bp.height}px</span></div>`).join("")}</div><div class="site-metric-sub" id="site-viewport-live">Waiting for preview size…</div></div>
        <p class="site-inspector-note">FPS comes from the preview's live requestAnimationFrame loop. Reduced-motion preview reloads the sandboxed iframe with prefers-reduced-motion active so p5.js, Three.js, GSAP, and Motion settle into static states.</p>
      </aside>
    </div>
    <footer class="site-studio-foot"><span><strong>${escapeHtml(mode === "artifact" ? "Project export" : def.name)}</strong> · ${escapeHtml(mode === "artifact" ? "index.html + styles.css + app.js + README.md" : SITE_STACK_LABEL)}</span><span class="site-studio-status" id="site-studio-status" role="status" aria-live="polite"></span><span id="site-studio-foot-meta">${formatBytes(currentSourceHtml().length)} source</span></footer>
  </div>`;

  document.body.appendChild(overlay);
  document.body.classList.add("site-studio-open");
  overlay.hidden = false;

  const $ = (selector) => overlay.querySelector(selector);
  const frame = $("#site-studio-frame");
  const stage = $("#site-studio-stage");
  const sizer = $("#site-stage-sizer");
  const inspectorPanel = $("#site-inspector-panel");
  const inspectorToggle = $("#site-inspector-toggle");
  const reducedToggle = $("#site-reduced-toggle");
  const deviceLabel = $("#site-stage-device");
  const fpsValue = $("#site-fps-value");
  const fpsNote = $("#site-fps-note");
  const canvasValue = $("#site-canvas-value");
  const dprValue = $("#site-dpr-value");
  const viewportLive = $("#site-viewport-live");
  const footMeta = $("#site-studio-foot-meta");
  const statusEl = $("#site-studio-status");
  const toastEl = $("#site-studio-toast");
  const fpsBars = Array.from(overlay.querySelectorAll("#site-fps-bars i"));

  function setToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add("is-on");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove("is-on"), 2400);
  }

  function setStatus(message) {
    if (statusEl) statusEl.textContent = message;
    window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => { if (statusEl) statusEl.textContent = ""; }, 3200);
  }

  function resetMetrics() {
    fpsSamples = [];
    fpsValue.innerHTML = "—<small>fps</small>";
    fpsValue.classList.remove("is-low", "is-good");
    fpsNote.textContent = reducedMotion ? "Reduced-motion preview active · waiting for frames…" : "Waiting for preview frames…";
    canvasValue.textContent = "—";
    fpsBars.forEach((bar) => { bar.style.height = "4px"; bar.classList.remove("is-on"); });
    viewportLive.textContent = "Waiting for preview size…";
    overlay.querySelectorAll("[data-vp-state]").forEach((row) => row.classList.remove("is-active"));
  }

  function applyViewport() {
    const bp = SITE_BREAKPOINT_MAP[viewportId];
    frame.style.width = bp.width + "px";
    frame.style.height = bp.height + "px";
    const styles = window.getComputedStyle(stage);
    const padX = (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0);
    const available = Math.max(180, stage.clientWidth - padX);
    const scale = Math.min(1, available / bp.width);
    frame.style.transform = `scale(${scale})`;
    sizer.style.width = Math.round(bp.width * scale) + "px";
    sizer.style.height = Math.round(bp.height * scale) + "px";
    overlay.querySelectorAll("[data-site-width]").forEach((button) => {
      button.setAttribute("aria-pressed", button.getAttribute("data-site-width") === viewportId ? "true" : "false");
    });
    overlay.querySelectorAll("[data-vp-state]").forEach((row) => {
      row.classList.toggle("is-active", row.getAttribute("data-vp-state") === viewportId);
    });
    deviceLabel.textContent = `${bp.label} · ${bp.width} × ${bp.height}px${scale < 0.995 ? " · " + Math.round(scale * 100) + "% scale" : " · 1:1 live layout"}`;
  }

  function setViewport(id) {
    if (!SITE_BREAKPOINT_MAP[id]) return;
    viewportId = id;
    applyViewport();
    const bp = SITE_BREAKPOINT_MAP[id];
    setToast(`Live breakpoint · ${bp.label} ${bp.width}px`);
  }

  function setInspector(open) {
    inspectorOpen = Boolean(open);
    inspectorPanel.hidden = !inspectorOpen;
    inspectorToggle.setAttribute("aria-pressed", inspectorOpen ? "true" : "false");
    window.requestAnimationFrame(() => applyViewport());
  }

  function previewDocument() {
    return injectPreviewBridge(currentSourceHtml(), { reduced: reducedMotion });
  }

  function loadPreview() {
    resetMetrics();
    applyViewport();
    const source = previewDocument();
    footMeta.textContent = formatBytes(currentSourceHtml().length) + " source";
    frame.srcdoc = source;
  }

  function setReducedMotion(on) {
    reducedMotion = Boolean(on);
    reducedToggle.setAttribute("aria-checked", reducedMotion ? "true" : "false");
    loadPreview();
    setToast(reducedMotion ? "Reduced-motion preview on · static canvas frames" : "Reduced-motion preview off · motion restored");
  }

  function updateMetrics(data) {
    const measuredFps = Math.max(0, Math.round(Number(data.fps) || 0));
    const fps = reducedMotion ? 0 : measuredFps;
    const canvases = Math.max(0, Number(data.canvases) || 0);
    fpsValue.innerHTML = `${fps}<small>fps</small>`;
    fpsValue.classList.toggle("is-low", !reducedMotion && fps < 30);
    fpsValue.classList.toggle("is-good", !reducedMotion && fps >= 30 && fps <= 144);
    fpsSamples.push(reducedMotion ? 0 : Math.min(120, fps));
    if (fpsSamples.length > 12) fpsSamples.shift();
    fpsBars.forEach((bar, index) => {
      const sample = fpsSamples[index];
      if (sample == null || reducedMotion) {
        bar.style.height = "4px";
        bar.classList.remove("is-on");
      } else {
        bar.style.height = Math.max(4, Math.round((Math.min(60, sample) / 60) * 22)) + "px";
        bar.classList.toggle("is-on", sample >= 30);
      }
    });
    canvasValue.textContent = String(canvases);
    const dpr = Math.max(1, Number(data.dpr) || 1);
    dprValue.textContent = (Number.isInteger(dpr) ? dpr : dpr.toFixed(2)) + "×";
    fpsNote.textContent = reducedMotion
      ? `Reduced motion · ${canvases} canvas${canvases === 1 ? "" : "es"} paused at 0 fps`
      : `Live render loop · ${canvases} canvas${canvases === 1 ? "" : "es"} in the DOM`;
    const width = Math.round(Number(data.width) || 0);
    const height = Math.round(Number(data.height) || 0);
    if (width) viewportLive.textContent = `Preview inner width: ${width}px · inner height: ${height}px`;
  }

  function onMessage(event) {
    if (!frame || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (data && typeof data === "object" && data.type === "proxima-site-escape") {
      close();
      return;
    }
    if (!data || typeof data !== "object" || data.type !== METRICS_TYPE) return;
    updateMetrics(data);
  }

  async function saveExport(bytes, filename, mime) {
    if (typeof options.saveBytes === "function") {
      await options.saveBytes(filename, bytes, mime);
      return;
    }
    downloadBytes(bytes, filename, mime);
  }

  function prepareTemplateExport() {
    return buildSiteDocument(templateId, { title });
  }

  function prepareProjectExport() {
    if (mode === "template") {
      const project = buildProjectFiles(templateId, { title });
      return { files: project.files, zipName: options.zipFileName || project.fileName, html: project.html };
    }
    const htmlSource = currentSourceHtml();
    const split = splitHtmlDocument(htmlSource, { title, baseName });
    return { files: split.files, zipName: options.zipFileName || split.fileName, html: split.html };
  }

  async function exportSingle() {
    try {
      let html;
      let fileName;
      if (mode === "artifact") {
        html = currentSourceHtml();
        fileName = singleFileName;
      } else {
        const doc = prepareTemplateExport();
        html = doc.singleHtml;
        fileName = options.singleFileName || doc.singleFileName;
      }
      const bytes = new TextEncoder().encode(html);
      await saveExport(bytes, fileName, "text/html;charset=utf-8");
      setStatus(`Exported ${fileName}`);
      setToast(`Exported ${fileName} · single .html`);
      return { fileName, bytes };
    } catch (error) {
      setStatus("Single-file export failed");
      setToast("Export failed: " + (error && error.message ? error.message : "unknown error"));
      return null;
    }
  }

  async function exportZip() {
    try {
      const project = prepareProjectExport();
      const bytes = createZipBytes(project.files);
      await saveExport(bytes, project.zipName, "application/zip");
      setStatus(`Exported ${project.zipName}`);
      setToast(`Exported ${project.zipName} · index.html + styles.css + app.js + README.md`);
      return { fileName: project.zipName, bytes, files: project.files };
    } catch (error) {
      setStatus("Project ZIP export failed");
      setToast("Export failed: " + (error && error.message ? error.message : "unknown error"));
      return null;
    }
  }

  function close() {
    window.removeEventListener("message", onMessage);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("keydown", onKeydown, true);
    document.removeEventListener("focusin", onFocusIn, true);
    if (resizeObserver) resizeObserver.disconnect();
    window.clearTimeout(statusTimer);
    window.clearTimeout(toastTimer);
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    document.body.classList.remove("site-studio-open");
    if (activeStudio === controller) activeStudio = null;
    if (previousFocus && typeof previousFocus.focus === "function") {
      try { previousFocus.focus(); } catch (error) {}
    }
    if (typeof options.onClose === "function") options.onClose();
  }

  function onResize() { applyViewport(); }
  function onFocusIn(event) {
    if (!overlay.isConnected) return;
    if (event.target && overlay.contains(event.target)) return;
    const fallback = overlay.querySelector("#site-studio-close");
    if (fallback) fallback.focus({ preventScroll: true });
  }
  function onKeydown(event) {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key !== "Tab") return;
    const focusables = Array.from(overlay.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    const inFrame = active && active.tagName === "IFRAME";
    if (inFrame || !overlay.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  let resizeObserver = null;
  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(() => applyViewport());
    resizeObserver.observe(stage);
  }

  overlay.querySelector("#site-studio-close").addEventListener("click", close);
  overlay.addEventListener("mousedown", (event) => { if (event.target === overlay) { event.stopPropagation(); close(); } });
  overlay.querySelectorAll("[data-site-width]").forEach((button) => {
    button.addEventListener("click", () => setViewport(button.getAttribute("data-site-width")));
  });
  inspectorToggle.addEventListener("click", () => setInspector(!inspectorOpen));
  reducedToggle.addEventListener("click", () => setReducedMotion(!reducedMotion));
  overlay.querySelector("#site-export-html").addEventListener("click", () => { void exportSingle(); });
  overlay.querySelector("#site-export-zip").addEventListener("click", () => { void exportZip(); });
  window.addEventListener("message", onMessage);
  window.addEventListener("resize", onResize);
  window.addEventListener("keydown", onKeydown, true);
  document.addEventListener("focusin", onFocusIn, true);

  const controller = {
    overlay,
    close,
    setViewport,
    setInspector,
    setReducedMotion,
    exportSingle,
    exportZip,
    getState() { return { mode, templateId, title, viewportId, inspectorOpen, reducedMotion, fpsSamples: fpsSamples.slice() }; },
  };
  activeStudio = controller;
  setInspector(inspectorOpen);
  reducedToggle.setAttribute("aria-checked", reducedMotion ? "true" : "false");
  loadPreview();
  window.requestAnimationFrame(() => {
    applyViewport();
    const closeBtn = overlay.querySelector("#site-studio-close");
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  });
  return controller;
}

export function closeSiteStudio() {
  if (activeStudio) activeStudio.close();
}

/** Open the studio for an arbitrary HTML artifact draft; exports split it into project files. */
export function openArtifactSiteStudio(html, options = {}) {
  return openSiteStudio({ ...options, html, mode: "artifact" });
}

export default {
  mountSiteGallery,
  openSiteStudio,
  openArtifactSiteStudio,
  closeSiteStudio,
  ensureSiteStudioStyles,
  injectPreviewBridge,
  downloadBytes,
};
