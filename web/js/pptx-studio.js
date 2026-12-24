/* Proxima interactive slide preview and theme builder.
 *
 * Shared by the web chat card, the desktop PowerPoint tab, and desktop chat
 * cards. The module has no server dependency: it edits a PptxGenJS deck model
 * in memory and renders real 16:9 slide previews with the selected theme.
 */

import {
  PPTX_SLIDE_LAYOUTS,
  PPTX_THEME_LIST,
  PPTX_THEMES,
  buildPptxBlob,
  deckToEditorModel,
  exportPptxFile,
  normalizeEditorDeck,
  pptxFileName,
  resolvePptxThemeKey,
} from "./local-pptx.js";

const CANVAS_W = 1280;
const CANVAS_H = 720;
const STYLE_ID = "pps-studio-styles";
let slideIdCounter = 0;

const LAYOUT_LABELS = {};
PPTX_SLIDE_LAYOUTS.forEach((layout) => {
  LAYOUT_LABELS[layout.key] = layout.label;
});

const CONTENT_LAYOUTS = new Set(["bullets", "section", "twocolumn", "table", "timeline", "stat", "summary"]);

const FONT_STACKS = {
  "Segoe UI Semibold": "'Segoe UI Semibold', 'Segoe UI', system-ui, -apple-system, sans-serif",
  "Segoe UI": "'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif",
  "Palatino Linotype": "'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif",
  Calibri: "Calibri, Candara, 'Segoe UI', Arial, sans-serif",
  Georgia: "Georgia, Cambria, 'Times New Roman', serif",
  Arial: "Arial, 'Helvetica Neue', Helvetica, sans-serif",
  "Trebuchet MS": "'Trebuchet MS', 'Segoe UI', Tahoma, sans-serif",
  Verdana: "Verdana, Tahoma, Geneva, sans-serif",
  "Arial Black": "'Arial Black', Arial, 'Helvetica Neue', sans-serif",
};

const BULLET_HINTS = {
  table: "One row per line. Separate cells with |.",
  timeline: "One step per line.",
  summary: "One takeaway per line.",
  twocolumn: "Use | to split left and right columns.",
  section: "One supporting line per bullet.",
  stat: "One supporting bullet per line.",
  bullets: "One bullet per line.",
};

const BULLET_PLACEHOLDERS = {
  table: "Foundations | Core terms and limits | Write a glossary",
  timeline: "Pick one question\nCollect two sources\nTest a small version",
  summary: "Reliable ideas earn trust\nSmall steps build progress",
  twocolumn: "Faster feedback | Hype can outrun evidence",
  bullets: "Add the first key point\nAdd the second key point",
};

const STYLES = `
.pps-studio{--pps-ui-bg:var(--surface-2,var(--panel-2,#151a22));--pps-ui-panel:var(--surface,var(--panel,#11151b));--pps-ui-input:var(--input,#090c11);--pps-ui-ink:var(--ink,#f2f4f0);--pps-ui-muted:var(--muted,#9aa4af);--pps-ui-line:var(--line,rgba(255,255,255,.11));--pps-ui-line-strong:var(--line-strong,rgba(255,255,255,.2));--pps-ui-accent:var(--accent,#D97757);--pps-ui-accent-text:var(--accent-text,var(--accent-hi,#e89175));--pps-ui-on-accent:var(--on-accent,var(--accent-ink,#180c07));--pps-ui-danger:var(--danger,#ff9d8a);--pps-ui-ok:var(--ok,#7fe0a5);--pps-ui-mono:var(--mono,ui-monospace,'SFMono-Regular',Menlo,Consolas,monospace);--pps-ui-sans:var(--sans,Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif);--pps-thumb-w:176px;--pps-thumb-h:99px;--pps-thumb-scale:0.1375;display:flex;flex-direction:column;gap:12px;min-width:0;color:var(--pps-ui-ink);font-family:var(--pps-ui-sans);font-size:13px;line-height:1.45;box-sizing:border-box}
.pps-studio *,.pps-studio *::before,.pps-studio *::after{box-sizing:border-box}
.pps-studio [hidden]{display:none!important}
.pps-top{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;min-width:0}
.pps-top-compact{align-items:center}
.pps-kicker{display:block;font-family:var(--pps-ui-mono);font-size:9.5px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:var(--pps-ui-accent-text)}
.pps-heading{margin:3px 0 0;font-family:var(--display,var(--pps-ui-sans));font-size:17px;line-height:1.2;font-weight:700;letter-spacing:-.01em;color:var(--pps-ui-ink)}
.pps-top-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.pps-pill{display:inline-flex;align-items:center;min-height:24px;padding:3px 8px;border:1px solid var(--pps-ui-line);border-radius:999px;background:var(--pps-ui-bg);color:var(--pps-ui-muted);font-family:var(--pps-ui-mono);font-size:9.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap}
.pps-bar-row{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:6px}
.pps-bar-label{font-family:var(--pps-ui-mono);font-size:9.5px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:var(--pps-ui-muted)}
.pps-hint{font-size:11px;line-height:1.4;color:var(--pps-ui-muted)}
.pps-themes{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:7px}
.pps-theme{appearance:none;display:flex;align-items:center;gap:8px;min-width:0;min-height:42px;padding:6px 8px;border:1px solid var(--pps-ui-line);border-radius:9px;background:var(--pps-ui-panel);color:var(--pps-ui-ink);font:inherit;text-align:left;cursor:pointer;transition:border-color .15s ease,background .15s ease,box-shadow .15s ease}
.pps-theme:hover{border-color:var(--pps-ui-line-strong);background:var(--pps-ui-bg)}
.pps-theme[aria-pressed="true"]{border-color:var(--pps-ui-accent);background:var(--pps-ui-bg);box-shadow:0 0 0 1px var(--pps-ui-accent)}
.pps-swatch{position:relative;flex:none;width:34px;height:26px;border-radius:5px;border:1px solid rgba(255,255,255,.18);overflow:hidden;box-shadow:inset 0 0 0 1px rgba(0,0,0,.15)}
.pps-swatch::before{content:"";position:absolute;right:0;top:0;bottom:0;width:38%;background:var(--sw-surface)}
.pps-swatch::after{content:"";position:absolute;left:4px;bottom:4px;width:12px;height:3px;border-radius:2px;background:var(--sw-accent)}
.pps-theme-name{min-width:0;font-size:11.5px;font-weight:600;line-height:1.22;overflow-wrap:anywhere}
.pps-theme-desc{margin-top:6px;min-height:16px;font-size:11px;color:var(--pps-ui-muted)}
.pps-filmstrip{display:flex;gap:10px;overflow-x:auto;padding:3px 3px 10px;margin:0 -3px;scroll-snap-type:x proximity;scrollbar-width:thin;overscroll-behavior-x:contain}
.pps-filmstrip::-webkit-scrollbar{height:8px}
.pps-filmstrip::-webkit-scrollbar-thumb{background:var(--pps-ui-line-strong);border-radius:99px}
.pps-thumb{position:relative;flex:0 0 auto;width:var(--pps-thumb-w);padding:0;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;cursor:grab;user-select:none;-webkit-user-select:none;scroll-snap-align:start;touch-action:pan-x}
.pps-thumb:active{cursor:grabbing}
.pps-thumb:focus-visible,.pps-btn:focus-visible,.pps-theme:focus-visible,.pps-add-thumb:focus-visible{outline:2px solid var(--pps-ui-accent);outline-offset:2px}
.pps-thumb-frame{position:relative;width:var(--pps-thumb-w);height:var(--pps-thumb-h);overflow:hidden;border:2px solid var(--pps-ui-line);border-radius:7px;background:#050505;box-shadow:0 2px 8px rgba(0,0,0,.25);transition:border-color .15s ease,box-shadow .15s ease,transform .15s ease}
.pps-thumb:hover .pps-thumb-frame{border-color:var(--pps-ui-line-strong);transform:translateY(-1px)}
.pps-thumb[aria-current="true"] .pps-thumb-frame{border-color:var(--pps-ui-accent);box-shadow:0 0 0 3px var(--accent-soft,rgba(217,119,87,.22))}
.pps-thumb-canvas{width:${CANVAS_W}px;height:${CANVAS_H}px;transform:scale(var(--pps-thumb-scale));transform-origin:top left;pointer-events:none}
.pps-thumb-meta{display:flex;align-items:center;gap:5px;min-width:0;margin-top:4px;padding:0 1px}
.pps-thumb-num{flex:none;font-family:var(--pps-ui-mono);font-size:10px;font-weight:600;color:var(--pps-ui-muted)}
.pps-layout-badge{display:inline-flex;align-items:center;min-width:0;padding:1px 5px;border:1px solid var(--pps-ui-line);border-radius:99px;color:var(--pps-ui-muted);font-family:var(--pps-ui-mono);font-size:8.5px;letter-spacing:.04em;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pps-thumb-del{appearance:none;flex:none;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;margin-left:auto;padding:0;border:1px solid transparent;border-radius:5px;background:transparent;color:var(--pps-ui-muted);font:inherit;font-size:14px;line-height:1;cursor:pointer}
.pps-thumb-del:hover:not(:disabled){border-color:var(--danger-border,rgba(255,110,85,.32));background:var(--danger-soft,rgba(255,110,85,.11));color:var(--pps-ui-danger)}
.pps-thumb-del:disabled{opacity:.3;cursor:not-allowed}
.pps-drag-handle{position:absolute;left:5px;top:5px;z-index:2;padding:1px 5px;border-radius:4px;background:rgba(0,0,0,.68);color:#fff;font-family:var(--pps-ui-mono);font-size:9px;line-height:1.45;letter-spacing:-1px;pointer-events:auto;touch-action:none;cursor:grab;opacity:.78;transition:opacity .15s ease}
.pps-thumb:hover .pps-drag-handle,.pps-thumb[aria-current="true"] .pps-drag-handle{opacity:1}
.pps-thumb.pps-dragging{opacity:.34}
.pps-thumb.pps-drop-before::before,.pps-thumb.pps-drop-after::after{content:"";position:absolute;top:2px;width:3px;height:calc(var(--pps-thumb-h) - 4px);border-radius:2px;background:var(--pps-ui-accent);z-index:4;box-shadow:0 0 10px var(--pps-ui-accent)}
.pps-thumb.pps-drop-before::before{left:-7px}
.pps-thumb.pps-drop-after::after{right:-7px}
.pps-add-thumb{appearance:none;flex:0 0 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;align-self:flex-start;width:132px;height:var(--pps-thumb-h);border:1.5px dashed var(--pps-ui-line-strong);border-radius:7px;background:transparent;color:var(--pps-ui-muted);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;transition:border-color .15s ease,color .15s ease,background .15s ease}
.pps-add-thumb span:first-child{font-size:20px;line-height:1;font-weight:400}
.pps-add-thumb:hover{border-color:var(--pps-ui-accent);background:var(--pps-ui-panel);color:var(--pps-ui-ink)}
.pps-work{display:grid;grid-template-columns:minmax(0,1.65fr) minmax(238px,.85fr);gap:12px;align-items:start}
.pps-stage-col{display:flex;flex-direction:column;gap:7px;min-width:0}
.pps-stage{position:relative;overflow:hidden;border:1px solid var(--pps-ui-line);border-radius:11px;background:var(--pps-ui-input);box-shadow:0 8px 26px rgba(0,0,0,.22)}
.pps-stage-canvas{position:relative;width:100%;aspect-ratio:16/9;overflow:hidden}
.pps-stage-canvas .pps-canvas{position:absolute;left:0;top:0;transform-origin:top left}
.pps-stage-bar{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;color:var(--pps-ui-muted);min-width:0}
.pps-stage-meta{display:flex;align-items:center;gap:6px;min-width:0;font-family:var(--pps-ui-mono);font-size:9.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase}
.pps-move-group{display:flex;gap:6px;flex-wrap:wrap}
.pps-inspector{display:flex;flex-direction:column;gap:9px;min-width:0;padding:11px;border:1px solid var(--pps-ui-line);border-radius:11px;background:var(--pps-ui-panel)}
.pps-insp-head{display:flex;justify-content:space-between;align-items:center;gap:8px}
.pps-layout-chip{display:inline-flex;align-items:center;padding:2px 7px;border:1px solid var(--pps-ui-line);border-radius:99px;color:var(--pps-ui-muted);font-family:var(--pps-ui-mono);font-size:8.5px;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap}
.pps-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.pps-field>span{display:flex;justify-content:space-between;align-items:baseline;gap:8px;min-width:0;font-family:var(--pps-ui-mono);font-size:9.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--pps-ui-muted)}
.pps-field>span small{font:inherit;font-size:9.5px;font-weight:500;letter-spacing:0;text-transform:none;text-align:right;color:var(--pps-ui-muted);opacity:.88}
.pps-field input,.pps-field textarea{width:100%;min-width:0;padding:8px 9px;border:1px solid var(--pps-ui-line-strong);border-radius:8px;background:var(--pps-ui-input);color:var(--pps-ui-ink);font-family:var(--pps-ui-sans);font-size:13px;line-height:1.45;outline:none;transition:border-color .15s ease,box-shadow .15s ease}
.pps-field input{min-height:36px}
.pps-field textarea{min-height:68px;resize:vertical}
.pps-field input::placeholder,.pps-field textarea::placeholder{color:var(--pps-ui-muted);opacity:.7}
.pps-field input:focus,.pps-field textarea:focus{border-color:var(--pps-ui-accent);box-shadow:0 0 0 3px var(--accent-soft,rgba(217,119,87,.16))}
.pps-field-pair{display:grid;grid-template-columns:minmax(0,.85fr) minmax(0,1.5fr);gap:8px}
.pps-insp-actions{display:flex;justify-content:space-between;gap:7px;flex-wrap:wrap;margin-top:1px}
.pps-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;min-width:0}
.pps-foot-actions{display:flex;gap:7px;flex-wrap:wrap}
.pps-status{flex:1 1 220px;min-width:0;margin:0;font-size:11.5px;line-height:1.45;color:var(--pps-ui-muted)}
.pps-status[data-state="ok"]{color:var(--pps-ui-ok)}
.pps-status[data-state="error"]{color:var(--pps-ui-danger)}
.pps-status[data-state="loading"]{color:var(--pps-ui-accent-text)}
.pps-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:6px 11px;border:1px solid var(--pps-ui-line-strong);border-radius:8px;background:var(--pps-ui-panel);color:var(--pps-ui-ink);font:inherit;font-size:11.5px;font-weight:600;line-height:1.2;white-space:nowrap;cursor:pointer;transition:background .15s ease,border-color .15s ease,transform .15s ease,opacity .15s ease}
.pps-btn:hover:not(:disabled){border-color:var(--pps-ui-muted);background:var(--pps-ui-bg)}
.pps-btn:active:not(:disabled){transform:translateY(1px)}
.pps-btn:disabled{opacity:.42;cursor:not-allowed}
.pps-btn-sm{min-height:28px;padding:4px 9px;font-size:11px}
.pps-btn-ghost{background:transparent}
.pps-btn-primary{border-color:var(--pps-ui-accent);background:var(--pps-ui-accent);color:var(--pps-ui-on-accent)}
.pps-btn-primary:hover:not(:disabled){border-color:var(--pps-ui-accent);background:var(--pps-ui-accent);filter:brightness(1.08)}
.pps-btn-danger{border-color:var(--danger-border,rgba(255,110,85,.32));background:var(--danger-soft,rgba(255,110,85,.09));color:var(--pps-ui-danger)}
.pps-btn-danger:hover:not(:disabled){border-color:var(--pps-ui-danger);background:var(--danger-soft,rgba(255,110,85,.16))}
@media (max-width:840px){.pps-work{grid-template-columns:minmax(0,1fr)}.pps-inspector{padding:10px}}
@media (max-width:520px){.pps-studio{--pps-thumb-w:150px;--pps-thumb-h:84.375px;--pps-thumb-scale:0.1171875;gap:10px}.pps-themes{grid-template-columns:repeat(2,minmax(0,1fr))}.pps-add-thumb{width:112px}.pps-field-pair{grid-template-columns:minmax(0,1fr)}.pps-foot-actions,.pps-foot-actions .pps-btn{width:100%}.pps-move-group{width:100%}.pps-move-group .pps-btn{flex:1 1 0}}
@media (prefers-reduced-motion:reduce){.pps-studio *,.pps-studio *::before,.pps-studio *::after{transition:none!important;animation:none!important}}

/* ---- 16:9 slide preview canvas (fixed 1280 x 720; scaled by the host) ---- */
.pps-canvas{position:relative;width:1280px;height:720px;overflow:hidden;background:var(--pps-bg);color:var(--pps-ink);font-family:var(--pps-body);font-size:24px;line-height:1.25;text-align:left;letter-spacing:normal;transform-origin:top left;box-sizing:border-box}
.pps-canvas *,.pps-canvas *::before,.pps-canvas *::after{box-sizing:border-box}
.pps-c-kicker{position:absolute;left:59.5px;top:40.3px;width:672px;height:27px;overflow:hidden;font-family:var(--pps-body);font-size:12.5px;font-weight:700;letter-spacing:1.6px;line-height:1.2;text-transform:uppercase;white-space:nowrap;color:var(--pps-accent)}
.pps-c-title{position:absolute;left:59.5px;top:74.9px;width:1132.8px;height:78.7px;overflow:hidden;font-family:var(--pps-display);font-size:38.7px;font-weight:700;line-height:1.1;color:var(--pps-ink);overflow-wrap:anywhere}
.pps-c-rule{position:absolute;left:59.5px;top:163.2px;width:110.4px;height:2.4px;background:var(--pps-accent)}
.pps-c-footer-line{position:absolute;left:59.5px;top:679.7px;width:1160.6px;height:2.4px;background:var(--pps-line)}
.pps-c-footer-topic{position:absolute;left:59.5px;top:688.3px;width:825.6px;height:24px;overflow:hidden;font-family:var(--pps-body);font-size:11.3px;letter-spacing:1.2px;line-height:1.3;text-transform:uppercase;white-space:nowrap;text-overflow:ellipsis;color:var(--pps-muted)}
.pps-c-footer-page{position:absolute;right:59.5px;top:688.3px;width:192px;height:24px;font-family:var(--pps-body);font-size:11.3px;letter-spacing:.4px;line-height:1.3;text-align:right;color:var(--pps-muted)}
.pps-c-bullet-row{position:absolute;left:59.5px;width:1154px}
.pps-c-bullet-dot{position:absolute;left:2px;top:6px;width:13.4px;height:13.4px;background:var(--pps-accent)}
.pps-c-bullet-text{position:absolute;left:35px;top:0;right:0;font-family:var(--pps-body);font-size:24px;font-weight:400;line-height:1.25;color:var(--pps-ink);overflow-wrap:anywhere}
.pps-c-section-panel{position:absolute;left:0;top:0;width:417.6px;height:720px;background:var(--pps-surface)}
.pps-c-section-bar{position:absolute;left:74.9px;top:192px;width:11.5px;height:254.4px;background:var(--pps-accent)}
.pps-c-section-num{position:absolute;left:91.2px;top:182px;width:297.6px;height:211.2px;overflow:hidden;font-family:var(--pps-display);font-size:122.7px;font-weight:700;line-height:1;color:var(--pps-accent)}
.pps-c-section-kicker{position:absolute;left:484.8px;top:153.6px;width:691px;height:31px;overflow:hidden;font-family:var(--pps-body);font-size:14px;font-weight:700;letter-spacing:1.8px;line-height:1.2;text-transform:uppercase;white-space:nowrap;color:var(--pps-accent)}
.pps-c-section-title{position:absolute;left:484.8px;top:196.8px;width:676.8px;height:158.4px;overflow:hidden;font-family:var(--pps-display);font-weight:700;line-height:1.08;color:var(--pps-ink);overflow-wrap:anywhere}
.pps-c-section-rule{position:absolute;left:484.8px;top:374.4px;width:115.2px;height:2.4px;background:var(--pps-accent)}
.pps-c-section-body{position:absolute;left:484.8px;top:405.1px;width:676.8px;height:216px;overflow:hidden;font-family:var(--pps-body);font-size:20.7px;line-height:1.5;color:var(--pps-muted)}
.pps-c-sec-item{position:relative;padding-left:25px;margin-bottom:8px;overflow-wrap:anywhere}
.pps-c-sec-item::before{content:"•";position:absolute;left:2px;top:0;color:var(--pps-muted)}
.pps-c-col{position:absolute;top:192px;width:554.9px;height:443.5px;overflow:hidden;border:1px solid var(--pps-line);background:var(--pps-surface)}
.pps-c-col-rule{position:absolute;left:0;top:0;width:100%;height:7.7px}
.pps-c-col-head{position:absolute;left:30.7px;top:26.9px;width:493.5px;height:32.6px;overflow:hidden;font-family:var(--pps-body);font-size:14.7px;font-weight:700;letter-spacing:1.3px;line-height:1.2;text-transform:uppercase;white-space:nowrap}
.pps-c-col-dot{position:absolute;left:30.7px;width:9.6px;height:9.6px}
.pps-c-col-item{position:absolute;left:55.7px;width:466.6px;height:65.3px;overflow:hidden;font-family:var(--pps-body);font-size:19.3px;font-weight:400;line-height:1.2;color:var(--pps-ink);overflow-wrap:anywhere}
.pps-c-table{position:absolute;left:59.5px;top:193.9px;width:1138.6px;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--pps-line)}
.pps-c-tr{display:grid;min-width:0;border-bottom:1px solid var(--pps-line)}
.pps-c-tr:last-child{border-bottom:0}
.pps-c-tr-head{background:var(--pps-accent);color:var(--pps-on-accent);font-weight:700}
.pps-c-td{min-width:0;padding:8px 9px;overflow:hidden;font-family:var(--pps-body);font-size:16.7px;line-height:1.24;overflow-wrap:anywhere}
.pps-c-table-empty{position:absolute;left:59.5px;top:604.8px;width:1132.8px;font-family:var(--pps-body);font-size:17.3px;color:var(--pps-muted)}
.pps-c-step-row{position:absolute;left:59.5px;width:1160px}
.pps-c-step-box{position:absolute;left:1.9px;top:0;display:flex;align-items:center;justify-content:center;width:63.4px;height:63.4px;background:var(--pps-accent);color:var(--pps-on-accent);font-family:var(--pps-display);font-size:25.3px;font-weight:700;line-height:1}
.pps-c-step-text{position:absolute;left:96px;top:5.8px;width:1018px;overflow:hidden;font-family:var(--pps-body);font-size:23.3px;font-weight:400;line-height:1.22;color:var(--pps-ink);overflow-wrap:anywhere}
.pps-c-step-line{position:absolute;left:33.6px;width:3.8px;background:var(--pps-line)}
.pps-c-stat-card{position:absolute;left:59.5px;top:192px;width:408px;height:436.8px;border:1px solid var(--pps-line);background:var(--pps-surface)}
.pps-c-stat-value{position:absolute;left:88.3px;top:235.2px;display:flex;align-items:center;width:350.4px;height:148.8px;overflow:hidden;font-family:var(--pps-display);font-size:82.7px;font-weight:700;line-height:1.06;color:var(--pps-accent);overflow-wrap:anywhere}
.pps-c-stat-rule{position:absolute;left:88.3px;top:405.1px;width:105.6px;height:2.4px;background:var(--pps-accent)}
.pps-c-stat-label{position:absolute;left:88.3px;top:430.1px;width:350.4px;height:139.2px;overflow:hidden;font-family:var(--pps-body);font-size:20.7px;line-height:1.32;color:var(--pps-ink);overflow-wrap:anywhere}
.pps-c-stat-bullets{position:absolute;left:513.6px;top:206.4px;width:681.6px;height:369.6px;overflow:hidden;font-family:var(--pps-body);font-size:23.3px;line-height:1.3;color:var(--pps-ink)}
.pps-c-stat-item{position:relative;padding-left:27px;margin-bottom:19px;overflow-wrap:anywhere}
.pps-c-stat-item::before{content:"•";position:absolute;left:2px;top:0;color:var(--pps-ink)}
.pps-c-sum-card{position:absolute;height:178.6px;overflow:hidden;border:1px solid var(--pps-line);background:var(--pps-surface)}
.pps-c-sum-bar{position:absolute;left:0;top:0;width:7.7px;height:100%;background:var(--pps-accent)}
.pps-c-sum-num{position:absolute;left:28.8px;top:23px;width:76.8px;height:28.8px;font-family:var(--pps-body);font-size:14px;font-weight:700;letter-spacing:1.2px;color:var(--pps-accent)}
.pps-c-sum-text{position:absolute;left:28.8px;top:61.4px;width:calc(100% - 55.7px);height:96px;overflow:hidden;font-family:var(--pps-body);font-size:21.3px;line-height:1.24;color:var(--pps-ink);overflow-wrap:anywhere}
.pps-cover-bar{position:absolute;left:0;top:0;width:15.4px;height:720px;background:var(--pps-accent)}
.pps-cover-panel{position:absolute;left:854.4px;top:0;width:425.3px;height:720px;background:var(--pps-surface)}
.pps-cover-panel-rule{position:absolute;left:907.2px;top:96px;width:312px;height:3.8px;background:var(--pps-accent)}
.pps-cover-kicker{position:absolute;left:81.6px;top:72px;width:652.8px;height:30px;overflow:hidden;font-family:var(--pps-body);font-size:13.3px;font-weight:700;letter-spacing:1.8px;line-height:1.2;text-transform:uppercase;white-space:nowrap;color:var(--pps-accent)}
.pps-cover-title{position:absolute;left:81.6px;top:148.8px;width:700.8px;height:240px;overflow:hidden;font-family:var(--pps-display);font-weight:700;line-height:1.08;color:var(--pps-ink);overflow-wrap:anywhere}
.pps-cover-subtitle{position:absolute;left:81.6px;top:417.6px;width:662.4px;height:110.4px;overflow:hidden;font-family:var(--pps-body);font-size:24px;font-weight:400;line-height:1.32;color:var(--pps-muted);overflow-wrap:anywhere}
.pps-cover-rule{position:absolute;left:81.6px;top:571.2px;width:211.2px;height:2.4px;background:var(--pps-accent)}
.pps-cover-meta{position:absolute;left:81.6px;top:595.2px;width:652.8px;height:29px;overflow:hidden;font-family:var(--pps-body);font-size:12px;letter-spacing:1.1px;line-height:1.2;white-space:nowrap;color:var(--pps-muted)}
.pps-cover-card{position:absolute;left:916.8px;top:302.4px;width:278.4px;height:129.6px;overflow:hidden;border:1px solid var(--pps-line);background:var(--pps-bg)}
.pps-cover-card-strip{position:absolute;left:0;top:0;width:100%;height:15.4px;background:var(--pps-accent)}
.pps-cover-card-text{position:absolute;left:19.2px;top:36px;display:flex;align-items:center;justify-content:center;width:238px;height:67.2px;overflow:hidden;font-family:var(--pps-body);font-size:15.3px;font-weight:700;line-height:1.22;text-align:center;color:var(--pps-ink);overflow-wrap:anywhere}
`;

function injectStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = STYLES;
  (document.head || document.documentElement).appendChild(style);
}

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => {
    if (ch === "&") return "&amp;";
    if (ch === "<") return "&lt;";
    if (ch === ">") return "&gt;";
    if (ch === '"') return "&quot;";
    return "&#39;";
  });
}

function cleanText(value, limit) {
  const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  return limit ? text.slice(0, limit) : text;
}

function fontStack(name) {
  return FONT_STACKS[name] || `'${String(name || "Arial").replace(/['"\\]/g, "")}', Arial, sans-serif`;
}

function layoutKey(slide) {
  const raw = cleanText(slide && slide.layout, 30).toLowerCase().replace(/[\s-]+/g, "_");
  return raw === "cover" ? "title" : raw;
}

function layoutLabel(layout) {
  return LAYOUT_LABELS[layout] || "Bullets";
}

function nextSlideId() {
  slideIdCounter += 1;
  return `pps-slide-${slideIdCounter}`;
}

/* ---- Slide preview renderer --------------------------------------------- */

function previewHeader(slide, layout, ctx) {
  const rawTitle = cleanText(slide.title, 110);
  const titleSize = rawTitle.length > 78 ? 30 : rawTitle.length > 54 ? 34.5 : 38.7;
  const defaultKicker = layout === "summary" ? "CLOSING" : `Slide ${ctx.page}`;
  const kicker = cleanText(slide.kicker || defaultKicker, 50).toUpperCase();
  return `<div class="pps-c-kicker">${escapeHtml(kicker)}</div><div class="pps-c-title" style="font-size:${titleSize}px">${escapeHtml(rawTitle)}</div><div class="pps-c-rule"></div>`;
}

function previewFooter(ctx) {
  return `<div class="pps-c-footer-line"></div><div class="pps-c-footer-topic">${escapeHtml(cleanText(ctx.topic, 70).toUpperCase())}</div><div class="pps-c-footer-page">${String(ctx.page).padStart(2, "0")} / ${String(ctx.total).padStart(2, "0")}</div>`;
}

function previewCover(slide, ctx) {
  const title = cleanText(slide.title, 120);
  const subtitle = cleanText(slide.subtitle, 180);
  const titleSize = title.length > 82 ? 42 : title.length > 56 ? 48 : 56;
  const notesKicker = cleanText(slide.kicker || "PROXIMA · LOCAL DECK", 60).toUpperCase();
  return `<div class="pps-cover-bar"></div><div class="pps-cover-panel"></div><div class="pps-cover-panel-rule"></div><div class="pps-cover-kicker">${escapeHtml(notesKicker)}</div><div class="pps-cover-title" style="font-size:${titleSize}px">${escapeHtml(title)}</div><div class="pps-cover-subtitle">${escapeHtml(subtitle)}</div><div class="pps-cover-rule"></div><div class="pps-cover-meta">${String(ctx.total).padStart(2, "0")} SLIDES · EXPORTED ON THIS DEVICE</div><div class="pps-cover-card"><div class="pps-cover-card-strip"></div><div class="pps-cover-card-text">${escapeHtml(cleanText(ctx.topic || title, 50))}</div></div>`;
}

function textBlockItems(items, cls) {
  return (items || []).map((item) => `<div class="${cls}">${escapeHtml(cleanText(item, 190))}</div>`).join("");
}

function previewBullets(slide) {
  const bullets = (Array.isArray(slide.bullets) && slide.bullets.length
    ? slide.bullets
    : ["Add the first key point", "Add the second key point"])
    .slice(0, 6)
    .map((item) => cleanText(item, 200));
  const rowH = Math.min(96, 436.8 / Math.max(1, bullets.length));
  const rows = bullets.map((item, index) => {
    const top = 199.7 + index * rowH;
    const height = Math.min(74.9, rowH - 7.7);
    return `<div class="pps-c-bullet-row" style="top:${top.toFixed(1)}px;height:${height.toFixed(1)}px"><span class="pps-c-bullet-dot"></span><span class="pps-c-bullet-text">${escapeHtml(item)}</span></div>`;
  }).join("");
  return rows;
}

function previewSection(slide, ctx) {
  const title = cleanText(slide.title, 110);
  const titleSize = title.length > 78 ? 30 : title.length > 54 ? 33 : 36;
  const kicker = cleanText(slide.kicker || "SECTION", 50).toUpperCase();
  const bullets = (slide.bullets || []).map((item) => `<div class="pps-c-sec-item">${escapeHtml(cleanText(item, 190))}</div>`).join("");
  return `<div class="pps-c-section-panel"></div><div class="pps-c-section-bar"></div><div class="pps-c-section-num">${String(ctx.page).padStart(2, "0")}</div><div class="pps-c-section-kicker">${escapeHtml(kicker)}</div><div class="pps-c-section-title" style="font-size:${titleSize}px">${escapeHtml(title)}</div><div class="pps-c-section-rule"></div><div class="pps-c-section-body">${bullets}</div>`;
}

function previewTwocolumn(slide) {
  const headers = Array.isArray(slide.headers) && slide.headers.length >= 2 ? slide.headers : ["One side", "Other side"];
  const bullets = Array.isArray(slide.bullets) ? slide.bullets : [];
  let pairs = bullets.map((line) => {
    const parts = String(line).split(/\s*\|\s*/);
    return [cleanText(parts[0] || "", 140), cleanText(parts.slice(1).join(" — ") || "", 140)];
  });
  if (!pairs.some((pair) => pair[1])) {
    const clean = bullets.map((line) => cleanText(line, 190));
    const half = Math.ceil(clean.length / 2);
    const left = clean.slice(0, half);
    const right = clean.slice(half);
    pairs = Array.from({ length: Math.max(left.length, right.length) }, (_, index) => [cleanText(left[index] || "", 140), cleanText(right[index] || "", 140)]);
  }
  return [0, 1].map((col) => {
    const x = 59.5 + col * (554.9 + 40.3);
    const items = pairs.map((pair) => pair[col]).filter(Boolean).slice(0, 4);
    const head = cleanText(headers[col], 70).toUpperCase();
    const color = col === 0 ? "var(--pps-accent)" : "var(--pps-muted)";
    const content = items.map((item, index) => {
      const dotTop = 91.2 + index * 78.7;
      const textTop = 81.7 + index * 78.7;
      return `<span class="pps-c-col-dot" style="top:${dotTop.toFixed(1)}px;background:${color}"></span><div class="pps-c-col-item" style="top:${textTop.toFixed(1)}px">${escapeHtml(item)}</div>`;
    }).join("");
    return `<div class="pps-c-col" style="left:${x.toFixed(1)}px"><div class="pps-c-col-rule" style="background:${color}"></div><div class="pps-c-col-head" style="color:${color}">${escapeHtml(head)}</div>${content}</div>`;
  }).join("");
}

function previewTable(slide) {
  const rawHeaders = Array.isArray(slide.headers) && slide.headers.length ? slide.headers : ["Item", "Detail"];
  let rows = Array.isArray(slide.rows) && slide.rows.length
    ? slide.rows
    : (slide.bullets || []).map((line, index) => [`Point ${index + 1}`, cleanText(line, 100)]);
  const colCount = Math.max(2, Math.min(4, Math.max(rawHeaders.length, ...rows.map((row) => (Array.isArray(row) ? row.length : 0)))));
  const headers = Array.from({ length: colCount }, (_, index) => cleanText(rawHeaders[index] || "", 70));
  const bodyRows = rows.slice(0, 6).map((row) => Array.from({ length: colCount }, (_, index) => cleanText((row && row[index]) || "", 90)));
  const totalW = 1138.6;
  const firstW = colCount >= 3 ? 249.6 : totalW * 0.36;
  const otherW = (totalW - firstW) / (colCount - 1);
  const widths = [firstW, ...Array.from({ length: colCount - 1 }, () => otherW)];
  const gridStyle = `grid-template-columns:${widths.map((w) => `${w.toFixed(1)}px`).join(" ")};`;
  const rowH = bodyRows.length > 4 ? 65.3 : 78.7;
  const head = `<div class="pps-c-tr pps-c-tr-head" style="${gridStyle}height:${rowH}px">${headers.map((cell) => `<div class="pps-c-td">${escapeHtml(cell)}</div>`).join("")}</div>`;
  const body = bodyRows.map((row, rowIndex) => `<div class="pps-c-tr" style="${gridStyle}height:${rowH}px;background:${rowIndex % 2 === 0 ? "var(--pps-surface)" : "var(--pps-bg)"}">${row.map((cell) => `<div class="pps-c-td">${escapeHtml(cell)}</div>`).join("")}</div>`).join("");
  const empty = bodyRows.length ? "" : `<div class="pps-c-table-empty">Add rows to this table to compare options or data.</div>`;
  return `<div class="pps-c-table">${head}${body}</div>${empty}`;
}

function previewTimeline(slide) {
  const steps = (Array.isArray(slide.steps) && slide.steps.length ? slide.steps : slide.bullets || []).slice(0, 5).map((step) => cleanText(step, 160));
  const rowH = Math.min(86.4, 427.2 / Math.max(1, steps.length));
  return steps.map((step, index) => {
    const top = 196.8 + index * rowH;
    const line = index < steps.length - 1
      ? `<div class="pps-c-step-line" style="top:64px;height:${Math.max(0, rowH - 64).toFixed(1)}px"></div>`
      : "";
    return `<div class="pps-c-step-row" style="top:${top.toFixed(1)}px;height:${rowH.toFixed(1)}px"><div class="pps-c-step-box">${index + 1}</div><div class="pps-c-step-text">${escapeHtml(step)}</div>${line}</div>`;
  }).join("");
}

function previewStat(slide) {
  const stat = cleanText(slide.stat || "1 / 3", 140);
  const label = cleanText(slide.statLabel || "One clear idea to remember", 140);
  const statSize = stat.length > 28 ? 26 : stat.length > 16 ? 34 : stat.length > 9 ? 50 : 82.7;
  return `<div class="pps-c-stat-card"></div><div class="pps-c-stat-value" style="font-size:${statSize}px">${escapeHtml(stat)}</div><div class="pps-c-stat-rule"></div><div class="pps-c-stat-label">${escapeHtml(label)}</div><div class="pps-c-stat-bullets">${textBlockItems(slide.bullets, "pps-c-stat-item")}</div>`;
}

function previewSummary(slide) {
  const items = (Array.isArray(slide.takeaways) && slide.takeaways.length ? slide.takeaways : slide.bullets || []).slice(0, 4);
  const many = items.length > 2;
  const cardW = many ? 362.9 : 554.9;
  return items.map((item, index) => {
    const col = many ? index % 2 : index;
    const row = many ? Math.floor(index / 2) : 0;
    const x = 59.5 + col * (cardW + 25);
    const y = 196.8 + row * 205.4;
    return `<div class="pps-c-sum-card" style="left:${x.toFixed(1)}px;top:${y.toFixed(1)}px;width:${cardW.toFixed(1)}px"><div class="pps-c-sum-bar"></div><div class="pps-c-sum-num">${String(index + 1).padStart(2, "0")}</div><div class="pps-c-sum-text">${escapeHtml(cleanText(item, 160))}</div></div>`;
  }).join("");
}

function renderSlideCanvas(slide, ctx) {
  const theme = ctx.theme;
  const layout = layoutKey(slide);
  const vars = [
    `--pps-bg:${theme.background}`,
    `--pps-surface:${theme.surface}`,
    `--pps-ink:${theme.ink}`,
    `--pps-muted:${theme.muted}`,
    `--pps-accent:${theme.accent}`,
    `--pps-on-accent:${theme.onAccent}`,
    `--pps-line:${theme.line}`,
    `--pps-display:${fontStack(theme.displayFont)}`,
    `--pps-body:${fontStack(theme.bodyFont)}`,
  ].join(";");
  let body;
  if (layout === "title") {
    body = previewCover(slide, ctx);
  } else if (layout === "section") {
    body = previewSection(slide, ctx) + previewFooter(ctx);
  } else {
    const renderers = {
      bullets: () => previewBullets(slide),
      twocolumn: () => previewTwocolumn(slide),
      table: () => previewTable(slide),
      timeline: () => previewTimeline(slide),
      stat: () => previewStat(slide),
      summary: () => previewSummary(slide),
    };
    body = previewHeader(slide, layout, ctx) + (renderers[layout] || renderers.bullets)() + previewFooter(ctx);
  }
  return `<div class="pps-canvas pps-layout-${escapeHtml(layout)}" style="${vars}" aria-hidden="true">${body}</div>`;
}

/* ---- Studio factory ------------------------------------------------------ */

function closestElement(target, selector) {
  return target && typeof target.closest === "function" ? target.closest(selector) : null;
}

export function createPptxStudio(host, options = {}) {
  if (!host) throw new Error("A host element is required for the slide studio.");
  injectStyles();

  const initial = options.model
    ? normalizeEditorDeck(options.model, { topic: options.topic, theme: options.theme })
    : deckToEditorModel(options.input == null ? options.topic || "A practical overview" : options.input, {
        topic: options.topic,
        slideCount: options.slideCount,
        theme: options.theme,
      });

  const state = {
    topic: initial.topic || options.topic || "Proxima deck",
    title: initial.title || options.topic || "Proxima deck",
    subtitle: initial.subtitle || "",
    theme: resolvePptxThemeKey(options.theme || initial.theme, initial.topic || initial.title),
    slides: initial.slides.map((slide) => ({ ...slide, _id: nextSlideId() })),
    selectedId: null,
  };
  if (!state.slides.length) {
    state.slides.push({
      _id: nextSlideId(),
      layout: "bullets",
      title: "New slide",
      subtitle: "",
      kicker: "",
      bullets: ["Add your first point"],
      steps: [],
      takeaways: [],
      headers: [],
      rows: [],
      stat: "",
      statLabel: "",
      notes: "",
    });
  }
  state.selectedId = state.slides[0]._id;

  const showHeader = options.showHeader !== false;
  const showExport = options.showExport !== false;
  const exportLabel = options.exportLabel || "Download .pptx";

  const root = document.createElement("section");
  root.className = "pps-studio";
  root.setAttribute("aria-label", "Interactive slide preview and theme builder");
  root.innerHTML = `
    <div class="pps-top${showHeader ? "" : " pps-top-compact"}">
      ${showHeader ? `<div><span class="pps-kicker">LOCAL · PPTXGENJS · SLIDE STUDIO</span><h3 class="pps-heading">Interactive Slide Preview &amp; Theme Builder</h3></div>` : `<span class="pps-kicker">Slide Studio</span>`}
      <div class="pps-top-meta" data-meta-slot><span class="pps-pill" data-live-count></span><span class="pps-pill" data-live-theme></span></div>
    </div>
    <div class="pps-theme-block">
      <div class="pps-bar-row"><span class="pps-bar-label">Theme</span><span class="pps-hint" data-theme-desc></span></div>
      <div class="pps-themes" role="group" aria-label="Slide theme" data-themes></div>
    </div>
    <div class="pps-filmstrip-block">
      <div class="pps-bar-row"><span class="pps-bar-label">Slides</span><span class="pps-hint">Drag to reorder · click to edit</span></div>
      <div class="pps-filmstrip" role="list" aria-label="Slide thumbnails" data-strip></div>
    </div>
    <div class="pps-work">
      <div class="pps-stage-col">
        <div class="pps-stage"><div class="pps-stage-canvas" data-stage-canvas></div></div>
        <div class="pps-stage-bar">
          <div class="pps-stage-meta"><span data-stage-index></span><span class="pps-layout-badge" data-layout-badge></span></div>
          <div class="pps-move-group">
            <button type="button" class="pps-btn pps-btn-ghost pps-btn-sm" data-move-prev aria-label="Move slide earlier">← Move earlier</button>
            <button type="button" class="pps-btn pps-btn-ghost pps-btn-sm" data-move-next aria-label="Move slide later">Move later →</button>
          </div>
        </div>
      </div>
      <aside class="pps-inspector" aria-label="Edit selected slide">
        <div class="pps-insp-head"><span class="pps-bar-label">Edit slide</span><span class="pps-layout-chip" data-insp-layout></span></div>
        <label class="pps-field"><span>Title</span><input type="text" data-field="title" maxlength="110" autocomplete="off" spellcheck="true" /></label>
        <label class="pps-field" data-extra="subtitle" hidden><span>Subtitle</span><input type="text" data-field="subtitle" maxlength="180" autocomplete="off" spellcheck="true" /></label>
        <label class="pps-field" data-extra="headers" hidden><span>Column headers <small>separate with |</small></span><input type="text" data-field="headers" maxlength="280" autocomplete="off" /></label>
        <div class="pps-field-pair" data-extra="stat" hidden>
          <label class="pps-field"><span>Big number / quote</span><input type="text" data-field="stat" maxlength="140" autocomplete="off" /></label>
          <label class="pps-field"><span>Caption / attribution</span><input type="text" data-field="statLabel" maxlength="140" autocomplete="off" /></label>
        </div>
        <label class="pps-field" data-extra="bullets"><span>Bullets <small data-bullets-hint></small></span><textarea data-field="bullets" rows="5" spellcheck="true"></textarea></label>
        <label class="pps-field"><span>Speaker notes</span><textarea data-field="notes" rows="3" maxlength="800" placeholder="Notes for the presenter. They stay out of the slide body."></textarea></label>
        <div class="pps-insp-actions">
          <button type="button" class="pps-btn pps-btn-danger pps-btn-sm" data-delete-slide>Delete slide</button>
          <button type="button" class="pps-btn pps-btn-ghost pps-btn-sm" data-add-slide>+ Add slide</button>
        </div>
      </aside>
    </div>
    <div class="pps-foot">
      <p class="pps-status" role="status" aria-live="polite" data-status></p>
      <div class="pps-foot-actions">${showExport ? `<button type="button" class="pps-btn pps-btn-primary" data-export>${escapeHtml(exportLabel)}</button>` : ""}</div>
    </div>
  `;

  const refs = {
    metaCount: root.querySelector("[data-live-count]"),
    metaTheme: root.querySelector("[data-live-theme]"),
    themeDesc: root.querySelector("[data-theme-desc]"),
    themes: root.querySelector("[data-themes]"),
    strip: root.querySelector("[data-strip]"),
    stageCanvas: root.querySelector("[data-stage-canvas]"),
    stageIndex: root.querySelector("[data-stage-index]"),
    layoutBadge: root.querySelector("[data-layout-badge]"),
    movePrev: root.querySelector("[data-move-prev]"),
    moveNext: root.querySelector("[data-move-next]"),
    inspector: root.querySelector(".pps-inspector"),
    inspLayout: root.querySelector("[data-insp-layout]"),
    fields: {
      title: root.querySelector('[data-field="title"]'),
      subtitle: root.querySelector('[data-field="subtitle"]'),
      headers: root.querySelector('[data-field="headers"]'),
      stat: root.querySelector('[data-field="stat"]'),
      statLabel: root.querySelector('[data-field="statLabel"]'),
      bullets: root.querySelector('[data-field="bullets"]'),
      notes: root.querySelector('[data-field="notes"]'),
    },
    extraSubtitle: root.querySelector('[data-extra="subtitle"]'),
    extraHeaders: root.querySelector('[data-extra="headers"]'),
    extraStat: root.querySelector('[data-extra="stat"]'),
    extraBullets: root.querySelector('[data-extra="bullets"]'),
    bulletsHint: root.querySelector("[data-bullets-hint]"),
    deleteSlide: root.querySelector("[data-delete-slide]"),
    status: root.querySelector("[data-status]"),
    exportBtn: root.querySelector("[data-export]"),
  };

  refs.themes.innerHTML = PPTX_THEME_LIST.map((theme) => (
    `<button type="button" class="pps-theme" data-theme="${escapeHtml(theme.key)}" aria-pressed="false" title="${escapeHtml(theme.description)}"><span class="pps-swatch" style="background:${theme.background};--sw-surface:${theme.surface};--sw-accent:${theme.accent}" aria-hidden="true"></span><span class="pps-theme-name">${escapeHtml(theme.name)}</span></button>`
  )).join("");

  let exporting = false;
  let destroyed = false;
  let dragFromIndex = null;
  let dragTarget = null;
  let resizeObserver = null;
  let resizeFrame = 0;

  function selectedRaw() {
    return state.slides.find((slide) => slide._id === state.selectedId) || null;
  }

  function selectedIndex() {
    const index = state.slides.findIndex((slide) => slide._id === state.selectedId);
    return index >= 0 ? index : 0;
  }

  function currentTheme() {
    return PPTX_THEMES[state.theme] || PPTX_THEMES.minimal_dark;
  }

  function currentModel() {
    return normalizeEditorDeck({
      format: "pptx-studio/v1",
      topic: state.topic,
      title: state.title,
      subtitle: state.subtitle,
      theme: state.theme,
      slides: state.slides,
    }, { topic: state.topic, theme: state.theme });
  }

  function fileNameFor(model) {
    if (typeof options.fileName === "function") return options.fileName(model);
    if (typeof options.fileName === "string" && options.fileName) return options.fileName;
    return pptxFileName(model.title || state.topic || "Proxima deck");
  }

  function notifyModelChange() {
    if (destroyed || typeof options.onModelChange !== "function") return;
    try {
      options.onModelChange(currentModel());
    } catch (error) {
      // Persisting a draft is best effort and must never block editing.
    }
  }

  async function resolvePptxGenJS() {
    if (typeof options.getPptxGenJS === "function") {
      return options.getPptxGenJS();
    }
    if (options.PptxGenJS) return options.PptxGenJS;
    if (typeof window !== "undefined" && typeof window.PptxGenJS === "function") {
      return window.PptxGenJS;
    }
    return null;
  }

  function setStatus(message, stateName) {
    const text = message || "";
    refs.status.textContent = text;
    if (stateName) refs.status.dataset.state = stateName;
    else delete refs.status.dataset.state;
    if (typeof options.onStatus === "function") {
      try {
        options.onStatus(text, stateName);
      } catch (error) {
        // Status hooks are optional and must never break editing.
      }
    }
  }

  function updateThemeButtons() {
    const theme = currentTheme();
    refs.themes.querySelectorAll("[data-theme]").forEach((button) => {
      button.setAttribute("aria-pressed", button.dataset.theme === state.theme ? "true" : "false");
    });
    refs.themeDesc.textContent = theme.description;
    refs.metaTheme.textContent = theme.name;
  }

  function updateMeta() {
    const model = currentModel();
    const count = model.slides.length;
    refs.metaCount.textContent = `${count} slide${count === 1 ? "" : "s"}`;
    refs.metaTheme.textContent = (PPTX_THEMES[model.theme] || currentTheme()).name;
    if (typeof options.onChange === "function") {
      try {
        options.onChange({
          slideCount: count,
          theme: model.theme,
          themeName: (PPTX_THEMES[model.theme] || currentTheme()).name,
          title: model.title,
        });
      } catch (error) {
        // Host summaries are optional.
      }
    }
  }

  function renderThumbs() {
    const model = currentModel();
    const theme = PPTX_THEMES[model.theme] || currentTheme();
    const total = model.slides.length;
    const thumbs = model.slides.map((slide, index) => {
      const raw = state.slides[index] || slide;
      const selected = raw._id === state.selectedId;
      const layout = layoutKey(slide);
      const title = cleanText(slide.title, 110) || "Untitled slide";
      const canvas = renderSlideCanvas(slide, { theme, page: index + 1, total, topic: model.topic });
      return `<article class="pps-thumb" role="listitem" tabindex="0" draggable="true" data-thumb-index="${index}" data-slide-id="${escapeHtml(raw._id)}" aria-label="Slide ${index + 1}: ${escapeHtml(title)}" aria-current="${selected ? "true" : "false"}"><span class="pps-drag-handle" aria-hidden="true">⋮⋮</span><div class="pps-thumb-frame"><div class="pps-thumb-canvas">${canvas}</div></div><div class="pps-thumb-meta"><span class="pps-thumb-num">${String(index + 1).padStart(2, "0")}</span><span class="pps-layout-badge">${escapeHtml(layoutLabel(layout))}</span><button type="button" class="pps-thumb-del" data-thumb-delete="${index}" aria-label="Delete slide ${index + 1}" title="Delete slide"${total <= 1 ? " disabled" : ""}>×</button></div></article>`;
    }).join("");
    refs.strip.innerHTML = `${thumbs}<button type="button" class="pps-add-thumb" data-add-slide aria-label="Add slide"><span aria-hidden="true">+</span><span>Add slide</span></button>`;
  }

  function fitStage() {
    if (destroyed || !refs.stageCanvas) return;
    const width = refs.stageCanvas.clientWidth;
    if (!width) return;
    const canvas = refs.stageCanvas.querySelector(".pps-canvas");
    if (canvas) canvas.style.transform = `scale(${width / CANVAS_W})`;
  }

  function scheduleFit() {
    if (typeof requestAnimationFrame !== "function") {
      fitStage();
      return;
    }
    if (resizeFrame) cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      fitStage();
    });
  }

  function renderStage() {
    const model = currentModel();
    const slides = model.slides;
    const index = Math.min(slides.length - 1, Math.max(0, selectedIndex()));
    const theme = PPTX_THEMES[model.theme] || currentTheme();
    const slide = slides[index];
    refs.stageCanvas.innerHTML = renderSlideCanvas(slide, {
      theme,
      page: index + 1,
      total: slides.length,
      topic: model.topic,
    });
    const layout = layoutKey(slide);
    refs.stageIndex.textContent = `Slide ${String(index + 1).padStart(2, "0")} / ${String(slides.length).padStart(2, "0")}`;
    refs.layoutBadge.textContent = layoutLabel(layout);
    refs.movePrev.disabled = index <= 0;
    refs.moveNext.disabled = index >= slides.length - 1;
    scheduleFit();
  }

  function syncInspector() {
    const raw = selectedRaw();
    if (!raw) return;
    const layout = layoutKey(raw);
    const isTitle = layout === "title";
    const maxBullets = layout === "timeline" ? 5 : layout === "summary" ? 4 : layout === "twocolumn" ? 4 : 6;
    refs.inspLayout.textContent = layoutLabel(layout);
    refs.fields.title.value = raw.title || "";
    refs.fields.subtitle.value = raw.subtitle || "";
    refs.fields.headers.value = Array.isArray(raw.headers) ? raw.headers.join(" | ") : "";
    refs.fields.stat.value = raw.stat || "";
    refs.fields.statLabel.value = raw.statLabel || "";
    refs.fields.bullets.value = Array.isArray(raw.bullets) ? raw.bullets.join("\n") : "";
    refs.fields.notes.value = raw.notes || "";
    refs.extraSubtitle.hidden = !isTitle;
    refs.extraBullets.hidden = isTitle;
    refs.extraHeaders.hidden = !(layout === "table" || layout === "twocolumn");
    refs.extraStat.hidden = layout !== "stat";
    refs.fields.headers.placeholder = layout === "table" ? "Area | What to track | Quick win" : "Left heading | Right heading";
    refs.fields.stat.placeholder = "87% or a short quote";
    refs.fields.statLabel.placeholder = "One clear idea to remember";
    refs.bulletsHint.textContent = `${BULLET_HINTS[layout] || "One bullet per line."} Up to ${maxBullets} lines.`;
    refs.fields.bullets.placeholder = BULLET_PLACEHOLDERS[layout] || "Add the first key point\nAdd the second key point";
    refs.deleteSlide.disabled = state.slides.length <= 1;
    const index = selectedIndex();
    const prev = root.querySelector("[data-move-prev]");
    const next = root.querySelector("[data-move-next]");
    if (prev) prev.disabled = index <= 0;
    if (next) next.disabled = index >= state.slides.length - 1;
  }

  function revealSelectedThumb() {
    const thumb = refs.strip.querySelector('.pps-thumb[aria-current="true"]');
    if (!thumb) return;
    const stripRect = refs.strip.getBoundingClientRect();
    const thumbRect = thumb.getBoundingClientRect();
    if (!stripRect.width) return;
    if (thumbRect.left < stripRect.left) refs.strip.scrollLeft -= stripRect.left - thumbRect.left + 6;
    else if (thumbRect.right > stripRect.right) refs.strip.scrollLeft += thumbRect.right - stripRect.right + 6;
  }

  function refreshLive() {
    renderStage();
    renderThumbs();
    updateMeta();
    notifyModelChange();
  }

  function rebuildAll() {
    renderThumbs();
    syncInspector();
    revealSelectedThumb();
    renderStage();
    updateMeta();
    notifyModelChange();
  }

  function selectSlide(index) {
    if (index < 0 || index >= state.slides.length) return;
    const slide = state.slides[index];
    if (!slide || slide._id === state.selectedId) return;
    state.selectedId = slide._id;
    renderThumbs();
    syncInspector();
    revealSelectedThumb();
    renderStage();
    setStatus(`Editing slide ${index + 1} of ${state.slides.length}.`, "info");
  }

  function addSlide() {
    const after = Math.min(state.slides.length - 1, selectedIndex());
    const slide = {
      _id: nextSlideId(),
      layout: "bullets",
      title: "New slide",
      subtitle: "",
      kicker: "",
      bullets: ["Add your first point"],
      steps: [],
      takeaways: [],
      headers: [],
      rows: [],
      stat: "",
      statLabel: "",
      notes: "",
    };
    state.slides.splice(after + 1, 0, slide);
    state.selectedId = slide._id;
    rebuildAll();
    setStatus(`Added slide ${after + 2} of ${state.slides.length}.`, "ok");
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (destroyed) return;
        refs.fields.title.focus();
        refs.fields.title.select();
      });
    }
  }

  function deleteSlideAt(index) {
    if (state.slides.length <= 1) {
      setStatus("Keep at least one slide in the deck.", "error");
      return;
    }
    if (index < 0 || index >= state.slides.length) return;
    const removedSelected = state.slides[index]._id === state.selectedId;
    state.slides.splice(index, 1);
    if (removedSelected) {
      state.selectedId = state.slides[Math.min(index, state.slides.length - 1)]._id;
    }
    rebuildAll();
    setStatus(`Deleted slide ${index + 1}. ${state.slides.length} slide${state.slides.length === 1 ? "" : "s"} remain.`, "ok");
  }

  function cleanupDrag() {
    dragFromIndex = null;
    dragTarget = null;
    root.classList.remove("pps-is-dragging");
    refs.strip.querySelectorAll(".pps-thumb").forEach((thumb) => {
      thumb.classList.remove("pps-dragging", "pps-drop-before", "pps-drop-after");
    });
  }

  function dropTargetFromPoint(clientX) {
    const thumbs = Array.from(refs.strip.querySelectorAll(".pps-thumb"));
    if (!thumbs.length) return { index: 0, after: false };
    for (let i = 0; i < thumbs.length; i += 1) {
      const rect = thumbs[i].getBoundingClientRect();
      if (clientX < rect.left + rect.width / 2) return { index: i, after: false };
    }
    return { index: thumbs.length - 1, after: true };
  }

  function highlightDrop(clientX) {
    const target = dropTargetFromPoint(clientX);
    dragTarget = target;
    refs.strip.querySelectorAll(".pps-thumb").forEach((thumb) => {
      thumb.classList.remove("pps-drop-before", "pps-drop-after");
    });
    const thumb = refs.strip.querySelector(`.pps-thumb[data-thumb-index="${target.index}"]`);
    if (thumb && dragFromIndex != null) {
      thumb.classList.add(target.after ? "pps-drop-after" : "pps-drop-before");
    }
  }

  function moveSlide(fromIndex, insertIndex, focusThumb) {
    if (fromIndex == null || fromIndex < 0 || fromIndex >= state.slides.length) {
      cleanupDrag();
      return;
    }
    let to = insertIndex;
    if (to > fromIndex) to -= 1;
    if (to < 0) to = 0;
    const maxIndex = state.slides.length - 1;
    if (to > maxIndex) to = maxIndex;
    if (to === fromIndex) {
      cleanupDrag();
      return;
    }
    const [item] = state.slides.splice(fromIndex, 1);
    state.slides.splice(to, 0, item);
    state.selectedId = item._id;
    cleanupDrag();
    rebuildAll();
    setStatus(`Moved slide ${fromIndex + 1} to position ${to + 1}.`, "ok");
    if (focusThumb) {
      const nextThumb = refs.strip.querySelector('.pps-thumb[aria-current="true"]');
      if (nextThumb) nextThumb.focus();
    }
  }

  function moveSelectedBy(delta) {
    const index = selectedIndex();
    const target = index + delta;
    if (target < 0 || target >= state.slides.length) return;
    const [item] = state.slides.splice(index, 1);
    state.slides.splice(target, 0, item);
    state.selectedId = item._id;
    rebuildAll();
    setStatus(`Moved slide ${index + 1} to position ${target + 1}.`, "ok");
  }

  async function runExport() {
    if (exporting) return null;
    exporting = true;
    if (refs.exportBtn) {
      refs.exportBtn.disabled = true;
      refs.exportBtn.textContent = "Building .pptx…";
    }
    setStatus("Rendering the edited deck locally with PptxGenJS…", "loading");
    try {
      const model = currentModel();
      const fileName = fileNameFor(model);
      let result;
      if (typeof options.onExport === "function") {
        result = await options.onExport(model, { fileName });
      } else {
        const PptxGenJS = await resolvePptxGenJS();
        if (typeof PptxGenJS !== "function") {
          throw new Error("PptxGenJS did not load. Reload the page or rebuild the app.");
        }
        result = await exportPptxFile(PptxGenJS, model, { fileName, topic: state.topic });
      }
      const finalName = (result && result.fileName) || fileName;
      const count = (result && result.slideCount) || model.slides.length;
      const message = result && result.message;
      setStatus(message || `Exported ${finalName} (${count} slide${count === 1 ? "" : "s"}) with your edits and the ${currentTheme().name} theme.`, "ok");
      return result || { fileName: finalName, slideCount: count };
    } catch (error) {
      setStatus((error && error.message) || "Could not export the deck.", "error");
      return null;
    } finally {
      exporting = false;
      if (refs.exportBtn) {
        refs.exportBtn.disabled = false;
        refs.exportBtn.textContent = exportLabel;
      }
    }
  }

  async function buildBlob() {
    const model = currentModel();
    const fileName = fileNameFor(model);
    const PptxGenJS = await resolvePptxGenJS();
    if (typeof PptxGenJS !== "function") {
      throw new Error("PptxGenJS did not load. Reload the page or rebuild the app.");
    }
    return buildPptxBlob(PptxGenJS, model, { fileName, topic: state.topic });
  }

  /* Event wiring */
  const fieldSetters = {
    title: (value, slide) => {
      slide.title = value;
    },
    subtitle: (value, slide) => {
      slide.subtitle = value;
    },
    headers: (value, slide) => {
      slide.headers = value.split("|").map((part) => part.trim());
    },
    stat: (value, slide) => {
      slide.stat = value;
    },
    statLabel: (value, slide) => {
      slide.statLabel = value;
    },
    bullets: (value, slide) => {
      slide.bullets = value.split(/\r?\n/);
    },
    notes: (value, slide) => {
      slide.notes = value;
    },
  };

  const onFieldInput = (event) => {
    const field = event.target && event.target.dataset ? event.target.dataset.field : "";
    const slide = selectedRaw();
    if (!slide || !field || !fieldSetters[field]) return;
    fieldSetters[field](event.target.value, slide);
    refreshLive();
  };
  Object.values(refs.fields).forEach((field) => field.addEventListener("input", onFieldInput));

  const onRootClick = (event) => {
    const themeButton = closestElement(event.target, "[data-theme]");
    if (themeButton && refs.themes.contains(themeButton)) {
      const key = themeButton.dataset.theme;
      if (!PPTX_THEMES[key]) return;
      state.theme = key;
      updateThemeButtons();
      refreshLive();
      setStatus(`${currentTheme().name} theme selected.`, "ok");
      return;
    }
    const addButton = closestElement(event.target, "[data-add-slide]");
    if (addButton) {
      event.preventDefault();
      addSlide();
      return;
    }
    const deleteSelected = closestElement(event.target, "[data-delete-slide]");
    if (deleteSelected) {
      event.preventDefault();
      deleteSlideAt(selectedIndex());
      return;
    }
    const thumbDelete = closestElement(event.target, "[data-thumb-delete]");
    if (thumbDelete) {
      event.preventDefault();
      event.stopPropagation();
      deleteSlideAt(Number(thumbDelete.dataset.thumbDelete));
      return;
    }
    const prevButton = closestElement(event.target, "[data-move-prev]");
    if (prevButton) {
      event.preventDefault();
      moveSelectedBy(-1);
      return;
    }
    const nextButton = closestElement(event.target, "[data-move-next]");
    if (nextButton) {
      event.preventDefault();
      moveSelectedBy(1);
      return;
    }
    const exportButton = closestElement(event.target, "[data-export]");
    if (exportButton) {
      event.preventDefault();
      runExport();
      return;
    }
    const thumb = closestElement(event.target, ".pps-thumb");
    if (thumb && refs.strip.contains(thumb)) {
      selectSlide(Number(thumb.dataset.thumbIndex));
    }
  };
  root.addEventListener("click", onRootClick);

  const onStripKeydown = (event) => {
    if (closestElement(event.target, "button")) return;
    const thumb = closestElement(event.target, ".pps-thumb");
    if (!thumb) return;
    const index = Number(thumb.dataset.thumbIndex);
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectSlide(index);
      return;
    }
    if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      moveSlide(index, event.key === "ArrowLeft" ? index - 1 : index + 2, true);
    }
  };
  refs.strip.addEventListener("keydown", onStripKeydown);

  const onDragStart = (event) => {
    const thumb = closestElement(event.target, ".pps-thumb");
    if (!thumb) return;
    if (closestElement(event.target, "button")) {
      event.preventDefault();
      return;
    }
    dragFromIndex = Number(thumb.dataset.thumbIndex);
    root.classList.add("pps-is-dragging");
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      try {
        event.dataTransfer.setData("text/plain", String(dragFromIndex + 1));
      } catch (error) {
        // Some embedded browsers restrict dataTransfer writes.
      }
    }
    window.setTimeout(() => {
      if (destroyed) return;
      const current = refs.strip.querySelector(`.pps-thumb[data-thumb-index="${dragFromIndex}"]`);
      if (current) current.classList.add("pps-dragging");
    }, 0);
  };

  const onDragOver = (event) => {
    if (dragFromIndex == null) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    highlightDrop(event.clientX);
  };

  const onDrop = (event) => {
    if (dragFromIndex == null) return;
    event.preventDefault();
    const target = dragTarget || dropTargetFromPoint(event.clientX);
    const insertion = target.after ? target.index + 1 : target.index;
    const from = dragFromIndex;
    cleanupDrag();
    moveSlide(from, insertion);
  };

  const onDragEnd = () => {
    cleanupDrag();
  };

  const onStripPointerDown = (event) => {
    if (event.pointerType !== "touch") return;
    const handle = closestElement(event.target, ".pps-drag-handle");
    if (!handle) return;
    const thumb = closestElement(handle, ".pps-thumb");
    if (!thumb || !refs.strip.contains(thumb)) return;
    event.preventDefault();
    dragFromIndex = Number(thumb.dataset.thumbIndex);
    dragTarget = null;
    root.classList.add("pps-is-dragging");
    thumb.classList.add("pps-dragging");
    try {
      refs.strip.setPointerCapture(event.pointerId);
    } catch (error) {
      // Pointer capture is optional in older embedded webviews.
    }
  };
  const onStripPointerMove = (event) => {
    if (dragFromIndex == null || event.pointerType !== "touch") return;
    event.preventDefault();
    highlightDrop(event.clientX);
  };
  const onStripPointerUp = (event) => {
    if (dragFromIndex == null || event.pointerType !== "touch") return;
    event.preventDefault();
    const target = dragTarget || dropTargetFromPoint(event.clientX);
    const insertion = target.after ? target.index + 1 : target.index;
    const from = dragFromIndex;
    cleanupDrag();
    moveSlide(from, insertion);
  };
  const onStripPointerCancel = (event) => {
    if (dragFromIndex == null || event.pointerType !== "touch") return;
    cleanupDrag();
  };
  refs.strip.addEventListener("pointerdown", onStripPointerDown);
  refs.strip.addEventListener("pointermove", onStripPointerMove);
  refs.strip.addEventListener("pointerup", onStripPointerUp);
  refs.strip.addEventListener("pointercancel", onStripPointerCancel);

  refs.strip.addEventListener("dragstart", onDragStart);
  refs.strip.addEventListener("dragover", onDragOver);
  refs.strip.addEventListener("drop", onDrop);
  refs.strip.addEventListener("dragend", onDragEnd);
  refs.strip.addEventListener("dragleave", (event) => {
    if (dragFromIndex == null) return;
    if (!event.relatedTarget || !refs.strip.contains(event.relatedTarget)) {
      refs.strip.querySelectorAll(".pps-thumb").forEach((thumb) => {
        thumb.classList.remove("pps-drop-before", "pps-drop-after");
      });
    }
  });

  const onWindowResize = () => scheduleFit();
  window.addEventListener("resize", onWindowResize);
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => scheduleFit());
    resizeObserver.observe(refs.stageCanvas);
  }

  host.replaceChildren(root);
  updateThemeButtons();
  rebuildAll();
  setStatus("Edit slides, drag to reorder, or pick a theme. Export uses this exact deck.", "info");

  return {
    root,
    getModel: currentModel,
    getSelectedIndex: selectedIndex,
    getThemeKey: () => state.theme,
    buildBlob,
    exportDeck: runExport,
    setStatus,
    destroy() {
      destroyed = true;
      if (resizeFrame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(resizeFrame);
      if (resizeObserver) resizeObserver.disconnect();
      window.removeEventListener("resize", onWindowResize);
      root.removeEventListener("click", onRootClick);
      if (host && root.parentNode === host) host.replaceChildren();
    },
  };
}

export default createPptxStudio;
