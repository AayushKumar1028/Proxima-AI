/*
 * Proxima STEM & Technical Document enhancements.
 * Renders LaTeX with local KaTeX, Mermaid diagrams with zoom/copy/PNG export,
 * and structured chart JSON with local Chart.js, tooltips, and CSV export.
 * Every renderer falls back to the raw fenced source when parsing or loading fails.
 */

const FONT_STACK = 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const MONO_STACK = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const ZOOM_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21M10.5 7.5v6M7.5 10.5h6"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const DOWNLOAD_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7.5 10.5L12 15l4.5-4.5M4 20h16"/></svg>';
const CSV_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h14v16H5zM5 9.5h14M5 14.5h14M10 4v16"/></svg>';
const CLOSE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

const DARK_PALETTE = ['#E68B6E', '#78A6F5', '#6BC79F', '#F0C65A', '#BE9AE6', '#76CBD9', '#EF95B0', '#AEB4BA'];
const LIGHT_PALETTE = ['#C2603F', '#3F6FD1', '#2E8B64', '#B78316', '#7E57B5', '#2C8897', '#B95073', '#5F666D'];

const CHART_TYPE_LABELS = { bar: 'Bar chart', line: 'Line chart', area: 'Area chart', pie: 'Pie chart' };

const state = {
  callbacks: {
    getTheme: function () { return 'light'; },
    copyText: null,
    saveBlob: null,
    announce: null,
    onMermaidReady: null
  },
  katexPromise: null,
  mermaidPromise: null,
  chartPromise: null,
  scriptPromises: {},
  mermaidQueue: Promise.resolve(),
  mermaidSeq: 0,
  mermaidBlocks: new Set(),
  chartBlocks: new Set(),
  zoom: null,
  themeObserver: null,
  themeTimer: 0,
  lastTheme: 'light'
};

/* ---------------------------------------------------------------- utilities */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearEl(node) {
  if (!node) return;
  while (node.firstChild) node.removeChild(node.firstChild);
}

function firstErrorMessage(error) {
  let message = '';
  if (error && typeof error === 'object') message = error.message || error.str || error.toString();
  else message = String(error == null ? '' : error);
  message = String(message || 'Unknown error').replace(/\s+/g, ' ').trim();
  return message.length > 240 ? message.slice(0, 237) + '…' : message;
}

function getTheme(opts) {
  try {
    const getter = (opts && opts.getTheme) || state.callbacks.getTheme;
    const value = typeof getter === 'function' ? getter() : getter;
    return value === 'dark' ? 'dark' : 'light';
  } catch (error) {
    return 'light';
  }
}

function announce(opts, message) {
  const fn = (opts && opts.announce) || state.callbacks.announce;
  if (typeof fn === 'function') {
    try { fn(message); } catch (error) { /* announcement is optional */ }
  }
}

function prefersReducedMotion() {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (error) { return false; }
}

function configureFromOptions(opts) {
  if (!opts || typeof opts !== 'object') return;
  if (opts.getTheme) state.callbacks.getTheme = opts.getTheme;
  if (opts.copyText) state.callbacks.copyText = opts.copyText;
  if (opts.saveBlob) state.callbacks.saveBlob = opts.saveBlob;
  if (opts.announce) state.callbacks.announce = opts.announce;
  if (opts.onMermaidReady) state.callbacks.onMermaidReady = opts.onMermaidReady;
}

function loadScriptOnce(id, src) {
  if (typeof document === 'undefined') return Promise.reject(new Error('No document available.'));
  if (state.scriptPromises[id]) return state.scriptPromises[id];
  state.scriptPromises[id] = new Promise(function (resolve, reject) {
    let script = document.getElementById(id);
    if (script && script.getAttribute('data-stem-loaded') === 'true') {
      resolve();
      return;
    }
    if (script) {
      script.addEventListener('load', function () { resolve(); }, { once: true });
      script.addEventListener('error', function () { delete state.scriptPromises[id]; reject(new Error('Could not load ' + src)); }, { once: true });
      return;
    }
    script = document.createElement('script');
    script.id = id;
    script.src = src;
    script.async = true;
    script.addEventListener('load', function () {
      script.setAttribute('data-stem-loaded', 'true');
      resolve();
    }, { once: true });
    script.addEventListener('error', function () {
      script.remove();
      delete state.scriptPromises[id];
      reject(new Error('Could not load ' + src));
    }, { once: true });
    document.head.appendChild(script);
  });
  return state.scriptPromises[id];
}

function legacyCopy(text) {
  if (typeof document === 'undefined') return false;
  const area = document.createElement('textarea');
  area.value = String(text == null ? '' : text);
  area.setAttribute('readonly', '');
  area.setAttribute('aria-hidden', 'true');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '-9999px';
  area.style.width = '1px';
  area.style.height = '1px';
  area.style.opacity = '0';
  const previous = document.activeElement;
  document.body.appendChild(area);
  let ok = false;
  try {
    area.focus({ preventScroll: true });
    area.select();
    area.setSelectionRange(0, area.value.length);
    ok = document.execCommand('copy');
  } catch (error) { ok = false; }
  area.remove();
  if (previous && typeof previous.focus === 'function') {
    try { previous.focus({ preventScroll: true }); } catch (error) { /* optional */ }
  }
  return ok;
}

function copyTextValue(text, opts) {
  const fn = (opts && opts.copyText) || state.callbacks.copyText;
  if (typeof fn === 'function') {
    try { return Promise.resolve(fn(text)).then(function (ok) { return !!ok; }, function () { return false; }); }
    catch (error) { return Promise.resolve(false); }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
  }
  return Promise.resolve(legacyCopy(text));
}

function deliverBlob(blob, filename, opts) {
  const fn = (opts && opts.saveBlob) || state.callbacks.saveBlob;
  if (typeof fn === 'function') {
    try { return Promise.resolve(fn(blob, filename)).then(function () { return true; }); }
    catch (error) { return Promise.reject(error); }
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return Promise.reject(new Error('File downloads are not available.'));
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  return Promise.resolve(true);
}

function setActionLabel(button, text) {
  if (!button) return;
  const span = button.querySelector('span');
  if (span) span.textContent = text;
  else button.textContent = text;
}

function actionFeedback(button, ok, message, restoreLabel) {
  if (!button) return;
  clearTimeout(button.__stemTimer);
  button.classList.toggle('is-copied', !!ok);
  button.classList.toggle('is-failed', !ok);
  setActionLabel(button, message);
  button.__stemTimer = setTimeout(function () {
    button.classList.remove('is-copied', 'is-failed');
    setActionLabel(button, restoreLabel);
  }, 1800);
}

function makeActionButton(action, icon, label) {
  const button = el('button', 'stem-action');
  button.type = 'button';
  button.setAttribute('data-stem-action', action);
  button.innerHTML = icon + '<span>' + label + '</span>';
  return button;
}

/* ------------------------------------------------------------- main entry */

export function enhanceStemTree(root, options) {
  if (!root || typeof root.querySelectorAll !== 'function' || typeof document === 'undefined') return Promise.resolve([]);
  configureFromOptions(options);
  ensureThemeObserver();
  const opts = options || {};
  const token = opts.token;
  const stale = function () { return token !== undefined && root.__stemToken !== token; };

  const mathEls = Array.from(root.querySelectorAll('[data-stem-math]')).filter(function (node) {
    return !node.classList.contains('is-rendered') && node.getAttribute('data-stem-state') !== 'fallback' && node.getAttribute('data-stem-state') !== 'loading';
  });
  const mermaidEls = Array.from(root.querySelectorAll('[data-stem-diagram="mermaid"]')).filter(function (node) {
    return node.getAttribute('data-stem-state') === 'pending';
  });
  const chartEls = Array.from(root.querySelectorAll('[data-stem-chart="chart"]')).filter(function (node) {
    return node.getAttribute('data-stem-state') === 'pending';
  });

  mathEls.forEach(function (node) { node.setAttribute('data-stem-state', 'loading'); });
  mermaidEls.forEach(function (node) { node.setAttribute('data-stem-state', 'loading'); });
  chartEls.forEach(function (node) { node.setAttribute('data-stem-state', 'loading'); });

  const jobs = [];
  if (mathEls.length) jobs.push(renderMathGroup(mathEls, stale));
  mermaidEls.forEach(function (block) { jobs.push(renderMermaidBlock(block, opts, stale)); });
  chartEls.forEach(function (block) { jobs.push(renderChartBlock(block, opts, stale)); });
  return Promise.all(jobs.map(function (job) { return job.catch(function () { return null; }); }));
}

/* ------------------------------------------------------------------- math */

function ensureKatexCss() {
  if (typeof document === 'undefined' || document.getElementById('stem-katex-css')) return;
  const link = document.createElement('link');
  link.id = 'stem-katex-css';
  link.rel = 'stylesheet';
  link.href = '/vendor/katex/katex.min.css';
  document.head.appendChild(link);
}

function ensureKatex() {
  ensureKatexCss();
  if (typeof window !== 'undefined' && window.katex && typeof window.katex.renderToString === 'function') {
    return Promise.resolve(window.katex);
  }
  if (state.katexPromise) return state.katexPromise;
  state.katexPromise = loadScriptOnce('stem-katex-script', '/vendor/katex/katex.min.js').then(function () {
    if (!window.katex || typeof window.katex.renderToString !== 'function') throw new Error('KaTeX did not initialize.');
    return window.katex;
  }).catch(function (error) {
    state.katexPromise = null;
    throw error;
  });
  return state.katexPromise;
}

function mathFallbackNote(node, text) {
  let note = node.querySelector(':scope > .stem-fallback-note');
  if (!note) {
    note = el('p', 'stem-fallback-note');
    node.insertBefore(note, node.firstChild);
  }
  note.textContent = text;
}

function renderMathElement(node, katex) {
  const tex = node.getAttribute('data-stem-tex') || '';
  const isBlock = node.getAttribute('data-stem-math') === 'display';
  const displayMode = isBlock || node.getAttribute('data-stem-display') === 'true';
  try {
    if (!tex.trim()) throw new Error('Empty math expression.');
    const html = katex.renderToString(tex, {
      displayMode: displayMode,
      throwOnError: true,
      strict: 'ignore',
      trust: false,
      output: 'htmlAndMathml'
    });
    if (isBlock) {
      clearEl(node);
      const holder = el('div', 'stem-math-rendered');
      holder.innerHTML = html;
      node.appendChild(holder);
    } else {
      node.innerHTML = html;
    }
    node.classList.add('is-rendered');
    node.classList.remove('is-fallback');
    node.removeAttribute('data-stem-state');
    node.removeAttribute('title');
  } catch (error) {
    node.classList.add('is-fallback');
    node.classList.remove('is-rendered');
    node.setAttribute('data-stem-state', 'fallback');
    const message = firstErrorMessage(error);
    node.setAttribute('title', 'LaTeX error: ' + message);
    if (isBlock) mathFallbackNote(node, 'LaTeX could not be rendered: ' + message);
  }
}

function renderMathGroup(mathEls, stale) {
  return ensureKatex().then(function (katex) {
    if (stale()) return;
    mathEls.forEach(function (node) { renderMathElement(node, katex); });
  }).catch(function (error) {
    if (stale()) return;
    const message = firstErrorMessage(error);
    mathEls.forEach(function (node) {
      node.classList.add('is-fallback');
      node.setAttribute('data-stem-state', 'fallback');
      if (node.getAttribute('data-stem-math') === 'display') mathFallbackNote(node, 'LaTeX could not be rendered: ' + message);
    });
  });
}

/* ---------------------------------------------------------------- mermaid */

export function detectMermaidKind(source) {
  const lines = String(source == null ? '' : source).replace(/\r\n?/g, '\n').split('\n');
  let first = '';
  let inFrontMatter = false;
  let frontLines = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    if (inFrontMatter) {
      if (line === '---') { inFrontMatter = false; continue; }
      continue;
    }
    if (line === '---' && frontLines === 0) { inFrontMatter = true; frontLines += 1; continue; }
    if (line.indexOf('%%') === 0) continue;
    first = line;
    break;
  }
  const table = [
    [/^(flowchart|graph)\b/i, 'flowchart', 'Flowchart'],
    [/^sequenceDiagram\b/i, 'sequence', 'Sequence diagram'],
    [/^erDiagram\b/i, 'er', 'ER diagram'],
    [/^timeline\b/i, 'timeline', 'Timeline'],
    [/^classDiagram(-v2)?\b/i, 'class', 'Class diagram'],
    [/^stateDiagram(-v2)?\b/i, 'state', 'State diagram'],
    [/^gantt\b/i, 'gantt', 'Gantt chart'],
    [/^pie\b/i, 'pie', 'Pie chart'],
    [/^journey\b/i, 'journey', 'User journey'],
    [/^mindmap\b/i, 'mindmap', 'Mind map'],
    [/^gitGraph\b/i, 'gitgraph', 'Git graph'],
    [/^quadrantChart\b/i, 'quadrant', 'Quadrant chart'],
    [/^requirementDiagram\b/i, 'requirement', 'Requirement diagram'],
    [/^C4(Context|Container|Component|Dynamic|Deployment)\b/i, 'c4', 'C4 diagram'],
    [/^sankey-beta\b/i, 'sankey', 'Sankey diagram'],
    [/^xychart-beta\b/i, 'xychart', 'XY chart'],
    [/^block-beta\b/i, 'block', 'Block diagram'],
    [/^packet-beta\b/i, 'packet', 'Packet diagram'],
    [/^architecture-beta\b/i, 'architecture', 'Architecture diagram'],
    [/^kanban\b/i, 'kanban', 'Kanban board'],
    [/^radar-beta\b/i, 'radar', 'Radar chart'],
    [/^treemap-beta\b/i, 'treemap', 'Treemap']
  ];
  for (let i = 0; i < table.length; i += 1) {
    if (table[i][0].test(first)) return { key: table[i][1], label: table[i][2] };
  }
  return { key: 'diagram', label: 'Diagram' };
}

function ensureMermaid() {
  if (typeof window !== 'undefined' && window.mermaid && typeof window.mermaid.render === 'function') {
    return Promise.resolve(window.mermaid);
  }
  if (state.mermaidPromise) return state.mermaidPromise;
  state.mermaidPromise = loadScriptOnce('stem-mermaid-script', '/vendor/mermaid/mermaid.min.js').then(function () {
    if (!window.mermaid || typeof window.mermaid.render !== 'function') throw new Error('Mermaid did not initialize.');
    return window.mermaid;
  }).catch(function (error) {
    state.mermaidPromise = null;
    throw error;
  });
  return state.mermaidPromise;
}

function mermaidConfig(theme) {
  const dark = theme === 'dark';
  const themeVariables = dark ? {
    background: '#161616',
    primaryColor: '#211c19',
    primaryTextColor: '#f4f4f0',
    primaryBorderColor: '#D97757',
    lineColor: '#b0aaa2',
    secondaryColor: '#23211f',
    tertiaryColor: '#1a1a1a',
    textColor: '#f4f4f0',
    titleColor: '#f4f4f0',
    edgeLabelBackground: '#161616',
    clusterBkg: '#141414',
    clusterBorder: '#3d3a37',
    actorBkg: '#211c19',
    actorBorder: '#D97757',
    actorTextColor: '#f4f4f0',
    actorLineColor: '#5f5b56',
    signalColor: '#d9d9d2',
    signalTextColor: '#f4f4f0',
    labelBoxBkgColor: '#211c19',
    labelBoxBorderColor: '#D97757',
    labelTextColor: '#f4f4f0',
    loopTextColor: '#f4f4f0',
    noteBkgColor: '#2a2822',
    noteTextColor: '#ece9e2',
    noteBorderColor: '#6c6a63',
    attributeBackgroundColorOdd: '#1b1a19',
    attributeBackgroundColorEven: '#161616',
    fontFamily: FONT_STACK,
    fontSize: '14px'
  } : {
    background: '#ffffff',
    primaryColor: '#fbf1ec',
    primaryTextColor: '#1b1a18',
    primaryBorderColor: '#c2603f',
    lineColor: '#5d5852',
    secondaryColor: '#f2efe9',
    tertiaryColor: '#faf9f6',
    textColor: '#1b1a18',
    titleColor: '#1b1a18',
    edgeLabelBackground: '#ffffff',
    clusterBkg: '#faf9f6',
    clusterBorder: '#d9d5cc',
    actorBkg: '#fbf1ec',
    actorBorder: '#c2603f',
    actorTextColor: '#1b1a18',
    actorLineColor: '#8d8880',
    signalColor: '#3b3b37',
    signalTextColor: '#1b1a18',
    labelBoxBkgColor: '#fbf1ec',
    labelBoxBorderColor: '#c2603f',
    labelTextColor: '#1b1a18',
    loopTextColor: '#1b1a18',
    noteBkgColor: '#f3f0e8',
    noteTextColor: '#2b2a26',
    noteBorderColor: '#b9b4a9',
    attributeBackgroundColorOdd: '#faf9f6',
    attributeBackgroundColorEven: '#ffffff',
    fontFamily: FONT_STACK,
    fontSize: '14px'
  };
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: dark ? 'dark' : 'default',
    fontFamily: FONT_STACK,
    themeVariables: themeVariables,
    flowchart: { htmlLabels: false, useMaxWidth: true, curve: 'basis' },
    sequence: { useMaxWidth: true, wrap: true },
    er: { useMaxWidth: true },
    timeline: { useMaxWidth: true, disableMulticolor: false },
    gantt: { useMaxWidth: true },
    class: { useMaxWidth: true },
    state: { useMaxWidth: true }
  };
}

function queueMermaid(task) {
  const next = state.mermaidQueue.then(task, task);
  state.mermaidQueue = next.catch(function () {});
  return next;
}

function cleanupMermaidTemp(id) {
  if (typeof document === 'undefined') return;
  ['d' + id, id].forEach(function (candidate) {
    const node = document.getElementById(candidate);
    if (node && node.parentNode) node.parentNode.removeChild(node);
  });
}

function parseSvgDocument(svgText) {
  if (typeof DOMParser === 'undefined') throw new Error('SVG parsing is not available.');
  const doc = new DOMParser().parseFromString(String(svgText || ''), 'image/svg+xml');
  const parserError = doc.querySelector('parsererror');
  const root = doc.documentElement;
  if (parserError || !root || String(root.nodeName).toLowerCase() !== 'svg') throw new Error('Invalid SVG markup.');
  return doc;
}

function sanitizeSvgMarkup(rawSvg) {
  const doc = parseSvgDocument(rawSvg);
  const root = doc.documentElement;
  root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const forbidden = { script: true, iframe: true, object: true, embed: true, link: true, meta: true, base: true };
  const all = Array.from(root.querySelectorAll('*'));
  all.forEach(function (node) {
    const tag = String(node.tagName || '').toLowerCase();
    if (forbidden[tag]) { node.remove(); return; }
    Array.from(node.attributes || []).forEach(function (attr) {
      const name = String(attr.name || '').toLowerCase();
      const value = String(attr.value || '');
      if (name.indexOf('on') === 0) node.removeAttribute(attr.name);
      else if ((name === 'href' || name === 'xlink:href') && /^\s*(javascript|vbscript|data:text\/html)/i.test(value)) node.removeAttribute(attr.name);
    });
  });
  if (root.querySelector('parsererror')) throw new Error('Invalid SVG markup.');
  return new XMLSerializer().serializeToString(root);
}

function readBlockSource(block) {
  if (block.__stemSource !== undefined) return String(block.__stemSource);
  const code = block.querySelector('pre code');
  const source = code ? code.textContent : '';
  block.__stemSource = source;
  return source;
}

function showLoading(block, message, badge, kindLabel, familyClass) {
  clearEl(block);
  block.className = 'stem-block ' + (familyClass || '');
  block.setAttribute('data-stem-state', 'loading');
  const head = el('div', 'stem-head');
  const lead = el('div', 'stem-head-lead');
  lead.appendChild(el('span', 'stem-badge', badge));
  if (kindLabel) lead.appendChild(el('span', 'stem-kind', kindLabel));
  head.appendChild(lead);
  block.appendChild(head);
  const body = el('div', 'stem-loading');
  body.setAttribute('role', 'status');
  const spinner = el('span', 'stem-loading-spinner');
  spinner.setAttribute('aria-hidden', 'true');
  body.appendChild(spinner);
  body.appendChild(el('span', '', message));
  block.appendChild(body);
}

function showFallback(block, info, familyClass) {
  if (block.__stemChart && block.__stemChart.chart) {
    try { block.__stemChart.chart.destroy(); } catch (error) { /* chart may already be gone */ }
  }
  block.__stemChart = null;
  clearEl(block);
  block.className = 'stem-block stem-fallback-block ' + (familyClass || '');
  block.setAttribute('data-stem-state', 'fallback');
  block.setAttribute('data-stem-fallback', 'true');
  const head = el('div', 'stem-head');
  const lead = el('div', 'stem-head-lead');
  lead.appendChild(el('span', 'stem-badge', info.badge || 'Code'));
  lead.appendChild(el('span', 'stem-kind', 'Raw code'));
  head.appendChild(lead);
  const actions = el('div', 'stem-actions');
  const copyButton = makeActionButton('copy-source', COPY_ICON, 'Copy');
  actions.appendChild(copyButton);
  head.appendChild(actions);
  block.appendChild(head);
  if (info.note) block.appendChild(el('p', 'stem-fallback-note', info.note));
  const pre = el('pre', 'stem-pre');
  pre.tabIndex = 0;
  pre.setAttribute('aria-label', (info.badge || 'Code') + ' raw source');
  const code = el('code', 'language-' + (info.lang || 'text'), info.code);
  pre.appendChild(code);
  block.appendChild(pre);
  copyButton.addEventListener('click', function () {
    copyTextValue(info.code, state.callbacks).then(function (ok) {
      actionFeedback(copyButton, ok, ok ? 'Copied!' : 'Copy failed', 'Copy');
      announce(state.callbacks, ok ? 'Raw code copied to clipboard.' : 'Copy failed. Select the code and copy it manually.');
    });
  });
}

function renderMermaidBlock(block, options, stale) {
  const opts = options || state.callbacks;
  const source = readBlockSource(block);
  block.__stemSource = source;
  const kind = detectMermaidKind(source);
  block.__stemKind = kind;
  state.mermaidBlocks.add(block);
  if (!source.trim()) {
    showFallback(block, { badge: 'Mermaid', lang: 'mermaid', code: source, note: 'Could not render Mermaid diagram: the source is empty.' }, 'stem-mermaid');
    return Promise.resolve();
  }
  showLoading(block, 'Rendering Mermaid diagram…', 'Mermaid', kind.label, 'stem-mermaid');
  return ensureMermaid().then(function (mermaid) {
    return queueMermaid(function () {
      if (stale && stale()) return null;
      const theme = getTheme(opts);
      mermaid.initialize(mermaidConfig(theme));
      state.mermaidSeq += 1;
      const id = 'stemMermaid' + state.mermaidSeq;
      let parsed;
      try {
        parsed = mermaid.parse(source, { suppressErrors: true });
      } catch (error) {
        cleanupMermaidTemp(id);
        throw error;
      }
      return Promise.resolve(parsed).then(function (parseResult) {
        if (parseResult === false) throw new Error('Invalid Mermaid syntax.');
        return mermaid.render(id, source);
      }).then(function (result) {
        cleanupMermaidTemp(id);
        return { result: result, theme: theme };
      }, function (error) {
        cleanupMermaidTemp(id);
        throw error;
      });
    });
  }).then(function (out) {
    if (!out || (stale && stale())) return;
    const rawSvg = out.result && out.result.svg;
    if (!rawSvg || typeof rawSvg !== 'string') throw new Error('Mermaid returned no SVG.');
    const svgText = sanitizeSvgMarkup(rawSvg);
    buildMermaidCard(block, source, kind, svgText, out.theme);
  }).catch(function (error) {
    if (stale && stale()) return;
    showFallback(block, { badge: 'Mermaid', lang: 'mermaid', code: source, note: 'Could not render Mermaid diagram: ' + firstErrorMessage(error) }, 'stem-mermaid');
  });
}

function themeSurface(theme) {
  return theme === 'dark' ? '#161616' : '#ffffff';
}

function svgDimensions(svg) {
  let width = 0;
  let height = 0;
  let vbW = 0;
  let vbH = 0;
  const viewBox = String(svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (viewBox.length === 4 && isFinite(viewBox[2]) && isFinite(viewBox[3]) && viewBox[2] > 0 && viewBox[3] > 0) {
    vbW = viewBox[2];
    vbH = viewBox[3];
  }
  const wAttr = String(svg.getAttribute('width') || '').trim();
  const hAttr = String(svg.getAttribute('height') || '').trim();
  if (wAttr && wAttr.indexOf('%') === -1) { const n = parseFloat(wAttr); if (isFinite(n) && n > 0) width = n; }
  if (hAttr && hAttr.indexOf('%') === -1) { const n = parseFloat(hAttr); if (isFinite(n) && n > 0) height = n; }
  if (vbW > 0 && vbH > 0) {
    if (!width && !height) { width = vbW; height = vbH; }
    else if (width && !height) height = width * (vbH / vbW);
    else if (!width && height) width = height * (vbW / vbH);
    else if (Math.abs((width / height) - (vbW / vbH)) > 0.05) { width = vbW; height = vbH; }
  }
  if (!(width > 0)) width = 800;
  if (!(height > 0)) height = 600;
  return { width: Math.round(width), height: Math.round(height) };
}

function prefixSvgIds(svg, prefix) {
  const nodes = [svg].concat(Array.from(svg.querySelectorAll('*')));
  const map = {};
  nodes.forEach(function (node) {
    const id = node.getAttribute && node.getAttribute('id');
    if (id) map[id] = prefix + id;
  });
  const keys = Object.keys(map);
  if (!keys.length) return svg;
  nodes.forEach(function (node) {
    if (!node.attributes) return;
    Array.from(node.attributes).forEach(function (attr) {
      const name = String(attr.name || '').toLowerCase();
      let value = String(attr.value || '');
      if (name === 'id' && map[value]) { node.setAttribute(attr.name, map[value]); return; }
      if (name === 'href' || name === 'xlink:href') {
        if (value.charAt(0) === '#' && map[value.slice(1)]) node.setAttribute(attr.name, '#' + map[value.slice(1)]);
        return;
      }
      if (name === 'aria-labelledby' || name === 'aria-describedby') {
        node.setAttribute(attr.name, value.split(/\s+/).map(function (token) { return map[token] || token; }).join(' '));
        return;
      }
      if (value.indexOf('url(') !== -1) {
        value = value.replace(/url\((['"]?)#([^)'"]+)\1\)/g, function (match, quote, ref) {
          return map[ref] ? 'url(#' + map[ref] + ')' : match;
        });
        if (value !== attr.value) node.setAttribute(attr.name, value);
      }
    });
  });
  return svg;
}

function buildMermaidCard(block, source, kind, svgText, theme) {
  clearEl(block);
  block.className = 'stem-block stem-mermaid';
  block.setAttribute('data-stem-state', 'ready');
  block.setAttribute('data-stem-kind', kind.key);
  block.removeAttribute('data-stem-fallback');
  block.__stem = { source: source, kind: kind, svgText: svgText, theme: theme };

  const head = el('div', 'stem-head');
  const lead = el('div', 'stem-head-lead');
  lead.appendChild(el('span', 'stem-badge', 'Mermaid'));
  lead.appendChild(el('span', 'stem-kind', kind.label));
  head.appendChild(lead);

  const actions = el('div', 'stem-actions');
  const zoomButton = makeActionButton('zoom', ZOOM_ICON, 'Zoom');
  const copyButton = makeActionButton('copy-svg', COPY_ICON, 'Copy SVG');
  const pngButton = makeActionButton('download-png', DOWNLOAD_ICON, 'Download PNG');
  actions.appendChild(zoomButton);
  actions.appendChild(copyButton);
  actions.appendChild(pngButton);
  head.appendChild(actions);
  block.appendChild(head);

  const stage = el('div', 'stem-mermaid-stage');
  stage.setAttribute('data-stem-mermaid-stage', 'true');
  stage.innerHTML = svgText;
  const svg = stage.querySelector('svg');
  if (!svg) {
    showFallback(block, { badge: 'Mermaid', lang: 'mermaid', code: source, note: 'Could not render Mermaid diagram: no SVG was produced.' }, 'stem-mermaid');
    return;
  }
  svg.setAttribute('role', 'img');
  if (!svg.getAttribute('aria-label')) svg.setAttribute('aria-label', kind.label + ' diagram');
  block.appendChild(stage);
  if (typeof state.callbacks.onMermaidReady === 'function') {
    try { state.callbacks.onMermaidReady(block, source); } catch (error) { /* host actions are optional */ }
  }

  zoomButton.addEventListener('click', function () {
    const info = block.__stem;
    if (info) openMermaidZoom(info);
  });
  copyButton.addEventListener('click', function () {
    const info = block.__stem;
    if (!info) return;
    copyTextValue(info.svgText, state.callbacks).then(function (ok) {
      actionFeedback(copyButton, ok, ok ? 'Copied!' : 'Copy failed', 'Copy SVG');
      announce(state.callbacks, ok ? 'Mermaid SVG copied to clipboard.' : 'Copy failed. Open the zoom view and copy the SVG again.');
    });
  });
  pngButton.addEventListener('click', function () {
    const info = block.__stem;
    if (!info) return;
    downloadMermaidPng(pngButton, info, state.callbacks);
  });
}

function svgToPngBlob(svgText, background) {
  return new Promise(function (resolve, reject) {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      reject(new Error('PNG export is not available.'));
      return;
    }
    let doc;
    try { doc = parseSvgDocument(svgText); } catch (error) { reject(error); return; }
    const source = doc.documentElement;
    const dims = svgDimensions(source);
    const clone = source.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(dims.width));
    clone.setAttribute('height', String(dims.height));
    clone.style.maxWidth = 'none';
    clone.style.width = dims.width + 'px';
    clone.style.height = dims.height + 'px';
    const xml = new XMLSerializer().serializeToString(clone);
    // A data URL avoids blob: CSP restrictions and works in both the browser and Tauri.
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
    const img = new Image();
    img.decoding = 'async';
    img.onload = function () {
      try {
        const scale = Math.max(1, Math.min(2, 4096 / Math.max(dims.width, dims.height)));
        const width = Math.max(1, Math.round(dims.width * scale));
        const height = Math.max(1, Math.round(dims.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D is not available.');
        ctx.fillStyle = background || '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob(function (blob) {
            if (blob) resolve(blob);
            else reject(new Error('PNG encoding failed.'));
          }, 'image/png');
        } else {
          const dataUrl = canvas.toDataURL('image/png');
          const binary = atob(dataUrl.split(',')[1] || '');
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
          resolve(new Blob([bytes], { type: 'image/png' }));
        }
      } catch (error) {
        reject(error);
      }
    };
    img.onerror = function () {
      reject(new Error('The diagram SVG could not be rasterized.'));
    };
    img.src = url;
  });
}

function mermaidFileName(kind, ext) {
  const key = String((kind && kind.key) || 'diagram').replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  return 'proxima-' + key + '-diagram.' + ext;
}

function downloadMermaidPng(button, info, opts) {
  if (button) {
    button.disabled = true;
    clearTimeout(button.__stemTimer);
    button.classList.remove('is-copied', 'is-failed');
    setActionLabel(button, 'Exporting…');
  }
  const background = themeSurface(getTheme(opts));
  svgToPngBlob(info.svgText, background).then(function (blob) {
    return deliverBlob(blob, mermaidFileName(info.kind, 'png'), opts).then(function () {
      if (button) {
        button.disabled = false;
        actionFeedback(button, true, 'Downloaded', 'Download PNG');
      }
      announce(opts, 'Mermaid diagram downloaded as PNG.');
    });
  }).catch(function (error) {
    if (button) {
      button.disabled = false;
      actionFeedback(button, false, 'Export failed', 'Download PNG');
    }
    announce(opts, 'PNG export failed: ' + firstErrorMessage(error));
  });
}

/* ------------------------------------------------------------- zoom modal */

function ensureZoomModal() {
  if (state.zoom) return state.zoom;
  const overlay = el('div', 'stem-zoom-overlay');
  overlay.id = 'stem-zoom-overlay';
  overlay.hidden = true;
  const dialog = el('div', 'stem-zoom-dialog');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'stem-zoom-title');
  const head = el('div', 'stem-zoom-head');
  const heading = el('div', 'stem-zoom-heading');
  heading.appendChild(el('span', 'stem-badge', 'Mermaid'));
  const title = el('h2', 'stem-zoom-title');
  title.id = 'stem-zoom-title';
  heading.appendChild(title);
  head.appendChild(heading);
  const actions = el('div', 'stem-zoom-actions');
  const copyButton = makeActionButton('copy-svg', COPY_ICON, 'Copy SVG');
  copyButton.setAttribute('data-stem-zoom-action', 'copy');
  const pngButton = makeActionButton('download-png', DOWNLOAD_ICON, 'Download PNG');
  pngButton.setAttribute('data-stem-zoom-action', 'png');
  const closeButton = el('button', 'stem-action stem-zoom-close');
  closeButton.type = 'button';
  closeButton.setAttribute('data-stem-zoom-action', 'close');
  closeButton.innerHTML = CLOSE_ICON + '<span class="sr-only">Close</span>';
  actions.appendChild(copyButton);
  actions.appendChild(pngButton);
  actions.appendChild(closeButton);
  head.appendChild(actions);
  dialog.appendChild(head);
  const stage = el('div', 'stem-zoom-stage');
  stage.tabIndex = 0;
  stage.setAttribute('aria-label', 'Zoomed diagram. Scroll to pan.');
  dialog.appendChild(stage);
  overlay.appendChild(dialog);
  document.body.appendChild(overlay);

  overlay.addEventListener('click', function (event) {
    if (event.target === overlay) closeMermaidZoom();
  });
  closeButton.addEventListener('click', closeMermaidZoom);
  copyButton.addEventListener('click', function () {
    const zoom = state.zoom;
    if (!zoom || !zoom.info) return;
    copyTextValue(zoom.info.svgText, state.callbacks).then(function (ok) {
      actionFeedback(copyButton, ok, ok ? 'Copied!' : 'Copy failed', 'Copy SVG');
      announce(state.callbacks, ok ? 'Mermaid SVG copied to clipboard.' : 'Copy failed. Select the SVG and copy it again.');
    });
  });
  pngButton.addEventListener('click', function () {
    const zoom = state.zoom;
    if (!zoom || !zoom.info) return;
    downloadMermaidPng(pngButton, zoom.info, state.callbacks);
  });
  document.addEventListener('keydown', onZoomKeydown, true);
  document.addEventListener('focusin', onZoomFocusIn, true);
  state.zoom = {
    overlay: overlay,
    dialog: dialog,
    title: title,
    stage: stage,
    copyButton: copyButton,
    pngButton: pngButton,
    closeButton: closeButton,
    open: false,
    info: null,
    previousFocus: null,
    inertNodes: []
  };
  return state.zoom;
}

function setZoomBackgroundInert(on) {
  const zoom = state.zoom;
  if (!zoom || !document.body) return;
  if (on) {
    const nodes = [];
    Array.from(document.body.children).forEach(function (node) {
      if (node === zoom.overlay || node.tagName === 'SCRIPT' || node.tagName === 'STYLE' || node.tagName === 'LINK') return;
      if (!node.hasAttribute('inert')) {
        node.setAttribute('inert', '');
        nodes.push(node);
      }
    });
    zoom.inertNodes = nodes;
    return;
  }
  (zoom.inertNodes || []).forEach(function (node) { node.removeAttribute('inert'); });
  zoom.inertNodes = [];
}

function onZoomFocusIn(event) {
  const zoom = state.zoom;
  if (!zoom || !zoom.open) return;
  if (zoom.overlay.contains(event.target)) return;
  event.stopPropagation();
  zoom.closeButton.focus({ preventScroll: true });
}

function onZoomKeydown(event) {
  const zoom = state.zoom;
  if (!zoom || !zoom.open) return;
  if (event.key === 'Escape' || event.key === 'Esc') {
    event.preventDefault();
    event.stopPropagation();
    closeMermaidZoom();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusables = Array.from(zoom.overlay.querySelectorAll('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')).filter(function (node) {
    return node.offsetParent !== null;
  });
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (!zoom.overlay.contains(active)) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function openMermaidZoom(info) {
  ensureZoomModal();
  const zoom = state.zoom;
  zoom.info = info;
  zoom.previousFocus = document.activeElement;
  zoom.title.textContent = info.kind.label + ' diagram';
  clearEl(zoom.stage);
  const doc = parseSvgDocument(info.svgText);
  const svg = document.importNode(doc.documentElement, true);
  prefixSvgIds(svg, 'stemzoom' + (++state.mermaidSeq) + '-');
  const dims = svgDimensions(svg);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', info.kind.label + ' diagram, zoomed view');
  zoom.stage.appendChild(svg);
  zoom.stage.scrollTop = 0;
  zoom.stage.scrollLeft = 0;
  zoom.overlay.hidden = false;
  zoom.open = true;
  setZoomBackgroundInert(true);
  document.body.classList.add('stem-zoom-open');
  // Fill the desktop modal when it fits; keep a larger panning canvas on narrow screens.
  let targetWidth = Math.round(Math.max(640, Math.min(2200, dims.width * 1.6)));
  const stageInner = zoom.stage.clientWidth - 44;
  if (stageInner >= 720 && targetWidth > stageInner - 2) targetWidth = Math.max(480, Math.floor(stageInner - 2));
  const targetHeight = Math.max(1, Math.round(targetWidth * (dims.height / dims.width)));
  svg.setAttribute('width', String(targetWidth));
  svg.setAttribute('height', String(targetHeight));
  svg.style.maxWidth = 'none';
  svg.style.width = targetWidth + 'px';
  svg.style.height = 'auto';
  zoom.closeButton.focus({ preventScroll: true });
}

function closeMermaidZoom() {
  const zoom = state.zoom;
  if (!zoom || !zoom.open) return;
  zoom.open = false;
  zoom.info = null;
  zoom.overlay.hidden = true;
  clearEl(zoom.stage);
  setZoomBackgroundInert(false);
  document.body.classList.remove('stem-zoom-open');
  const previous = zoom.previousFocus;
  zoom.previousFocus = null;
  if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
    try { previous.focus({ preventScroll: true }); } catch (error) { /* optional */ }
  }
}

/* ------------------------------------------------------------------ charts */

function csvEscape(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function normalizeChartSpec(input) {
  let raw = input;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch (error) { return { ok: false, error: 'Invalid chart JSON: ' + firstErrorMessage(error) }; }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Chart JSON must be an object.' };
  let spec = raw;
  if (raw.chart && typeof raw.chart === 'object' && !Array.isArray(raw.chart)) spec = Object.assign({}, raw, raw.chart);
  let type = String(spec.type || spec.chartType || spec.chart_type || spec.kind || '').trim().toLowerCase();
  if (type === 'chart') type = String(spec.chartType || spec.chart_type || '').trim().toLowerCase();
  if (type === 'horizontalbar' || type === 'column') type = 'bar';
  if (!CHART_TYPE_LABELS[type]) {
    return { ok: false, error: type ? 'Unsupported chart type "' + type + '". Use bar, line, area, or pie.' : 'Chart JSON needs a "type" of bar, line, area, or pie.' };
  }
  let labels = spec.labels;
  if ((labels === undefined || labels === null) && spec.data && !Array.isArray(spec.data) && typeof spec.data === 'object') labels = spec.data.labels;
  if (labels === undefined) labels = spec.categories !== undefined ? spec.categories : spec.x;
  if (labels !== undefined && labels !== null && !Array.isArray(labels)) return { ok: false, error: '"labels" must be an array.' };
  labels = Array.isArray(labels) ? labels.map(function (item) { return item === null || item === undefined ? '' : String(item); }) : [];

  let rawSeries = [];
  const seriesValue = spec.series !== undefined ? spec.series : (spec.datasets !== undefined ? spec.datasets : undefined);
  if (seriesValue !== undefined) {
    if (Array.isArray(seriesValue)) {
      if (seriesValue.length && seriesValue.every(function (item) { return item == null || typeof item !== 'object'; })) rawSeries = [{ label: spec.name || spec.valueLabel || '', values: seriesValue }];
      else rawSeries = seriesValue;
    } else if (seriesValue && typeof seriesValue === 'object') {
      rawSeries = [seriesValue];
    } else {
      return { ok: false, error: '"series" must be an array.' };
    }
  } else if (spec.data !== undefined) {
    if (Array.isArray(spec.data)) {
      if (!spec.data.length) rawSeries = [];
      else if (spec.data.every(function (item) { return item == null || typeof item !== 'object'; })) rawSeries = [{ label: spec.name || spec.valueLabel || '', values: spec.data }];
      else if (spec.data.every(function (item) { return item && typeof item === 'object' && (Array.isArray(item.values) || Array.isArray(item.data)); })) rawSeries = spec.data;
      else if (spec.data.every(function (item) { return item && typeof item === 'object' && ('x' in item) && ('y' in item); })) {
        labels = spec.data.map(function (item) { return item.x === null || item.x === undefined ? '' : String(item.x); });
        rawSeries = [{ label: spec.name || spec.valueLabel || '', values: spec.data.map(function (item) { return item.y; }) }];
      } else if (spec.data.every(function (item) { return item && typeof item === 'object' && (('value' in item) || ('y' in item)); })) {
        labels = spec.data.map(function (item, index) { return String(item.label !== undefined ? item.label : (item.name !== undefined ? item.name : (item.x !== undefined ? item.x : index + 1))); });
        rawSeries = [{ label: spec.name || spec.valueLabel || '', values: spec.data.map(function (item) { return item.value !== undefined ? item.value : item.y; }) }];
      } else {
        rawSeries = [{ label: spec.name || spec.valueLabel || '', values: spec.data }];
      }
    } else if (spec.data && typeof spec.data === 'object') {
      if (Array.isArray(spec.data.datasets)) rawSeries = spec.data.datasets;
      else if (Array.isArray(spec.data.values) || Array.isArray(spec.data.data)) rawSeries = [{ label: spec.data.name || spec.data.label || spec.name || '', values: spec.data.values || spec.data.data }];
      else return { ok: false, error: 'Chart "data" must contain labels and datasets or values.' };
    } else {
      return { ok: false, error: 'Chart "data" must be an array or object.' };
    }
  } else if (Array.isArray(spec.values)) {
    rawSeries = [{ label: spec.name || spec.valueLabel || spec.seriesName || '', values: spec.values }];
  } else if (Array.isArray(spec.y)) {
    rawSeries = [{ label: spec.name || spec.valueLabel || '', values: spec.y }];
  }
  if (!rawSeries.length) return { ok: false, error: 'Chart JSON needs at least one data series.' };
  if (rawSeries.length > 12) return { ok: false, error: 'Charts support up to 12 series.' };

  const datasets = [];
  for (let s = 0; s < rawSeries.length; s += 1) {
    const entry = rawSeries[s];
    let values;
    let label = '';
    if (Array.isArray(entry)) {
      values = entry;
    } else if (entry && typeof entry === 'object') {
      label = String(entry.label !== undefined ? entry.label : (entry.name !== undefined ? entry.name : (entry.title !== undefined ? entry.title : ''))).trim();
      values = entry.values !== undefined ? entry.values : (entry.data !== undefined ? entry.data : entry.points);
      if (values && !Array.isArray(values) && Array.isArray(values.data)) values = values.data;
    }
    if (!Array.isArray(values)) return { ok: false, error: 'Each chart series needs a numeric values array.' };
    if (!values.length) return { ok: false, error: 'Chart series cannot be empty.' };
    if (values.length > 5000) return { ok: false, error: 'Charts support up to 5,000 points per series.' };
    const normalized = values.map(function (value) {
      if (value === null || value === undefined || value === '') return null;
      if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
      if (typeof value === 'string' && value.trim() !== '') { const n = Number(value); return Number.isFinite(n) ? n : NaN; }
      return NaN;
    });
    if (normalized.some(function (value) { return typeof value === 'number' && !Number.isFinite(value); })) {
      return { ok: false, error: 'Series values must be finite numbers (or null for gaps).' };
    }
    if (type === 'pie') {
      if (normalized.some(function (value) { return value !== null && value < 0; })) return { ok: false, error: 'Pie chart values cannot be negative.' };
      if (normalized.every(function (value) { return value === null || value === 0; })) return { ok: false, error: 'Pie chart values cannot all be zero.' };
    }
    if (!label) label = spec.valueLabel || spec.name || spec.yLabel || (rawSeries.length === 1 ? 'Value' : 'Series ' + (s + 1));
    datasets.push({ label: String(label), values: normalized });
  }

  let maxLen = labels.length;
  datasets.forEach(function (ds) { if (ds.values.length > maxLen) maxLen = ds.values.length; });
  if (!maxLen) return { ok: false, error: 'Chart JSON needs labels or values.' };
  if (maxLen > 5000) return { ok: false, error: 'Charts support up to 5,000 labels.' };
  const finalLabels = [];
  for (let i = 0; i < maxLen; i += 1) {
    finalLabels.push(i < labels.length && labels[i] !== '' ? labels[i] : (i < labels.length ? '' : 'Item ' + (i + 1)));
  }
  datasets.forEach(function (ds) {
    while (ds.values.length < maxLen) ds.values.push(null);
    if (type === 'pie') ds.values = ds.values.map(function (value) { return value === null ? 0 : value; });
  });

  const title = spec.title !== undefined ? String(spec.title).trim() : '';
  const xLabel = String(spec.xLabel || spec.x_axis || spec.xAxis || spec.xlabel || '').trim();
  const yLabel = String(spec.yLabel || spec.y_axis || spec.yAxis || spec.ylabel || '').trim();
  const unit = String(spec.unit || spec.units || spec.valueUnit || '').trim();
  const colors = Array.isArray(spec.colors) ? spec.colors.filter(function (value) { return typeof value === 'string' && value.trim(); }).slice(0, 24) : [];
  const beginAtZero = typeof spec.beginAtZero === 'boolean' ? spec.beginAtZero : undefined;
  return {
    ok: true,
    spec: {
      type: type,
      title: title.slice(0, 180),
      labels: finalLabels,
      datasets: datasets,
      xLabel: xLabel.slice(0, 80),
      yLabel: yLabel.slice(0, 80),
      unit: unit.slice(0, 24),
      stacked: spec.stacked === true || spec.stack === true,
      colors: colors,
      beginAtZero: beginAtZero
    }
  };
}

export function parseChartJson(text) {
  let parsed;
  try { parsed = JSON.parse(String(text == null ? '' : text)); }
  catch (error) { return { ok: false, error: 'Invalid chart JSON: ' + firstErrorMessage(error) }; }
  return normalizeChartSpec(parsed);
}

function isChartLikeJson(text) {
  let raw;
  try { raw = JSON.parse(String(text == null ? '' : text)); }
  catch (error) { return false; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  let spec = raw;
  if (raw.chart && typeof raw.chart === 'object' && !Array.isArray(raw.chart)) spec = Object.assign({}, raw, raw.chart);
  let type = String(spec.type || spec.chartType || spec.chart_type || '').trim().toLowerCase();
  if (type === 'chart') type = String(spec.chartType || spec.chart_type || '').trim().toLowerCase();
  if (type === 'horizontalbar' || type === 'column') type = 'bar';
  return Boolean(CHART_TYPE_LABELS[type]) && (spec.labels !== undefined || spec.values !== undefined || spec.series !== undefined || spec.datasets !== undefined || spec.data !== undefined);
}

export function chartsToCsv(input) {
  let candidate = input && input.ok && input.spec ? input.spec : input;
  if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
    const hasType = candidate.type || candidate.chartType || candidate.chart_type || candidate.kind || (candidate.chart && (candidate.chart.type || candidate.chart.chartType));
    if (!hasType && Array.isArray(candidate.labels) && Array.isArray(candidate.datasets)) {
      candidate = Object.assign({ type: 'bar' }, candidate);
    }
  }
  const normalized = normalizeChartSpec(candidate);
  if (!normalized.ok) throw new Error(normalized.error);
  const spec = normalized.spec;
  const header = [spec.xLabel || 'Label'].concat(spec.datasets.map(function (ds, index) {
    return ds.label || (spec.datasets.length === 1 ? 'Value' : 'Series ' + (index + 1));
  }));
  const rows = [header.map(csvEscape).join(',')];
  spec.labels.forEach(function (label, index) {
    const row = [label];
    spec.datasets.forEach(function (ds) {
      const value = ds.values[index];
      row.push(value === null || value === undefined ? '' : value);
    });
    rows.push(row.map(csvEscape).join(','));
  });
  return rows.join('\n') + '\n';
}

function ensureChartJs() {
  if (typeof window !== 'undefined' && typeof window.Chart === 'function') return Promise.resolve(window.Chart);
  if (state.chartPromise) return state.chartPromise;
  state.chartPromise = loadScriptOnce('stem-chartjs-script', '/vendor/chartjs/chart.umd.min.js').then(function () {
    if (typeof window.Chart !== 'function') throw new Error('Chart.js did not initialize.');
    return window.Chart;
  }).catch(function (error) {
    state.chartPromise = null;
    throw error;
  });
  return state.chartPromise;
}

function withAlpha(color, alpha) {
  const text = String(color || '').trim();
  let match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (match) {
    let hex = match[1];
    if (hex.length === 3) hex = hex.split('').map(function (ch) { return ch + ch; }).join('');
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  }
  match = /^rgba?\(([^)]+)\)$/i.exec(text);
  if (match) {
    const parts = match[1].split(',').map(function (part) { return part.trim(); });
    if (parts.length >= 3) return 'rgba(' + parts[0] + ', ' + parts[1] + ', ' + parts[2] + ', ' + alpha + ')';
  }
  return text;
}

function formatChartValue(value, unit) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const digits = Math.abs(number) >= 1000 || Number.isInteger(number) ? 2 : 4;
  let formatted;
  try { formatted = number.toLocaleString(undefined, { maximumFractionDigits: digits }); }
  catch (error) { formatted = String(number); }
  if (!unit) return formatted;
  return formatted + (/^[%°]/.test(unit) ? unit : ' ' + unit);
}

function formatAxisValue(value, unit) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  if (Math.abs(number) >= 10000) {
    try { return number.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 1 }); }
    catch (error) { return String(number); }
  }
  return String(Math.round(number * 1000) / 1000) + (unit && /^[%°]$/.test(unit) ? unit : '');
}

function chartCsvFileName(spec) {
  const base = String((spec && spec.title) || 'chart').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'chart';
  return 'proxima-' + base + '.csv';
}

function buildChartTable(spec) {
  const table = el('table', 'stem-chart-table');
  const thead = el('thead');
  const headRow = el('tr');
  headRow.appendChild(el('th', '', spec.xLabel || 'Label'));
  spec.datasets.forEach(function (ds, index) {
    const th = el('th', '', ds.label || (spec.datasets.length === 1 ? 'Value' : 'Series ' + (index + 1)));
    th.scope = 'col';
    headRow.appendChild(th);
  });
  const labelTh = headRow.querySelector('th');
  if (labelTh) labelTh.scope = 'col';
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = el('tbody');
  spec.labels.forEach(function (label, rowIndex) {
    const row = el('tr');
    row.appendChild(el('td', '', label));
    spec.datasets.forEach(function (ds) {
      const value = ds.values[rowIndex];
      row.appendChild(el('td', 'is-num', value === null || value === undefined ? '—' : formatChartValue(value, spec.unit)));
    });
    tbody.appendChild(row);
  });
  table.appendChild(tbody);
  return table;
}

function buildChartConfig(spec, theme) {
  const dark = theme === 'dark';
  const palette = spec.colors.length ? spec.colors : (dark ? DARK_PALETTE : LIGHT_PALETTE);
  const text = dark ? '#d9d9d2' : '#3b3b37';
  const muted = dark ? '#918f89' : '#62625d';
  const grid = dark ? 'rgba(255,255,255,.08)' : 'rgba(14,14,14,.08)';
  const surface = dark ? '#161616' : '#ffffff';
  const isPie = spec.type === 'pie';
  const isArea = spec.type === 'area';
  const chartType = isPie ? 'pie' : (isArea ? 'line' : spec.type);
  const datasets = spec.datasets.map(function (ds, index) {
    const color = palette[index % palette.length];
    const base = {
      label: ds.label,
      data: ds.values,
      borderColor: isPie ? surface : color,
      backgroundColor: isPie ? ds.values.map(function (_, valueIndex) { return palette[valueIndex % palette.length]; }) : (isArea ? withAlpha(color, dark ? 0.22 : 0.16) : color),
      borderWidth: isPie ? 2 : 2.25
    };
    if (spec.type === 'bar') {
      base.borderRadius = 6;
      base.borderSkipped = false;
      base.maxBarThickness = 46;
      base.hoverBackgroundColor = withAlpha(color, 0.86);
    } else if (spec.type === 'line' || isArea) {
      base.tension = 0.32;
      base.pointRadius = isArea ? 2.5 : 3;
      base.pointHoverRadius = 5;
      base.pointBackgroundColor = color;
      base.pointBorderColor = surface;
      base.pointBorderWidth = 1.5;
      base.fill = isArea;
      base.spanGaps = false;
    } else if (isPie) {
      base.hoverOffset = 8;
      base.hoverBorderColor = surface;
      base.hoverBorderWidth = 2;
    }
    return base;
  });
  const options = {
    responsive: true,
    maintainAspectRatio: false,
    devicePixelRatio: Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2),
    animation: prefersReducedMotion() ? false : { duration: 420 },
    interaction: isPie ? { intersect: true, mode: 'nearest' } : { intersect: false, mode: 'index' },
    layout: { padding: { top: 4, right: 6, bottom: 0, left: 2 } },
    plugins: {
      legend: {
        display: isPie || spec.datasets.length > 1,
        position: 'bottom',
        labels: {
          color: text,
          usePointStyle: true,
          pointStyle: 'rectRounded',
          boxWidth: 10,
          boxHeight: 10,
          padding: 14,
          font: { family: FONT_STACK, size: 11.5, weight: '500' }
        }
      },
      tooltip: {
        enabled: true,
        backgroundColor: dark ? '#232323' : '#141414',
        titleColor: '#f4f4f0',
        bodyColor: '#f4f4f0',
        borderColor: dark ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.1)',
        borderWidth: 1,
        padding: 10,
        cornerRadius: 8,
        displayColors: true,
        boxWidth: 8,
        boxHeight: 8,
        boxPadding: 4,
        titleFont: { family: FONT_STACK, size: 12, weight: '600' },
        bodyFont: { family: FONT_STACK, size: 12, weight: '500' },
        callbacks: {
          title: function (items) {
            if (!items || !items.length) return '';
            const index = items[0].dataIndex;
            return spec.labels[index] !== undefined ? String(spec.labels[index]) : '';
          },
          label: function (context) {
            const raw = isPie ? context.parsed : (context.parsed && typeof context.parsed === 'object' ? context.parsed.y : context.parsed);
            const value = formatChartValue(raw, spec.unit);
            if (isPie) return (spec.datasets.length > 1 && context.dataset.label ? context.dataset.label + ' · ' : '') + value;
            return (context.dataset.label ? context.dataset.label + ': ' : '') + value;
          }
        }
      }
    }
  };
  if (!isPie) {
    const axisTitle = function (label) {
      return label ? { display: true, text: label, color: muted, font: { family: FONT_STACK, size: 11, weight: '600' }, padding: { top: 6, bottom: 2 } } : { display: false };
    };
    options.scales = {
      x: {
        stacked: spec.stacked,
        grid: { display: false, drawTicks: false },
        border: { color: grid },
        ticks: { color: muted, font: { family: FONT_STACK, size: 11 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 10, padding: 6 },
        title: axisTitle(spec.xLabel)
      },
      y: {
        stacked: spec.stacked,
        beginAtZero: spec.beginAtZero !== undefined ? spec.beginAtZero : spec.type === 'bar',
        grid: { color: grid, drawTicks: false },
        border: { display: false },
        ticks: { color: muted, font: { family: FONT_STACK, size: 11 }, padding: 6, callback: function (value) { return formatAxisValue(value, spec.unit); } },
        title: axisTitle(spec.yLabel)
      }
    };
  }
  return {
    type: chartType,
    data: { labels: spec.labels, datasets: datasets },
    options: options
  };
}

function buildChartCard(block, source, spec, theme) {
  if (block.__stemChart && block.__stemChart.chart) {
    try { block.__stemChart.chart.destroy(); } catch (error) { /* already destroyed */ }
  }
  clearEl(block);
  block.className = 'stem-block stem-chart';
  block.setAttribute('data-stem-state', 'ready');
  block.setAttribute('data-stem-chart-type', spec.type);
  block.removeAttribute('data-stem-fallback');

  const head = el('div', 'stem-head');
  const lead = el('div', 'stem-head-lead');
  lead.appendChild(el('span', 'stem-badge', 'Chart'));
  lead.appendChild(el('span', 'stem-kind', CHART_TYPE_LABELS[spec.type]));
  if (spec.title) lead.appendChild(el('span', 'stem-title', spec.title));
  head.appendChild(lead);
  const actions = el('div', 'stem-actions');
  const csvButton = makeActionButton('export-csv', CSV_ICON, 'Export CSV');
  actions.appendChild(csvButton);
  head.appendChild(actions);
  block.appendChild(head);

  const body = el('div', 'stem-chart-body');
  const canvasWrap = el('div', 'stem-chart-canvas');
  const canvas = el('canvas');
  const ariaTitle = spec.title || (CHART_TYPE_LABELS[spec.type] + ' of ' + spec.datasets.map(function (ds) { return ds.label; }).join(', '));
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', ariaTitle + ', ' + spec.labels.length + ' data points. Use the data table below or Export CSV for exact values.');
  canvas.textContent = 'Chart preview needs JavaScript.';
  canvasWrap.appendChild(canvas);
  body.appendChild(canvasWrap);

  const details = el('details', 'stem-chart-details');
  const summary = el('summary', 'stem-chart-summary', 'Data table');
  details.appendChild(summary);
  const tableWrap = el('div', 'stem-chart-table-wrap');
  tableWrap.appendChild(buildChartTable(spec));
  details.appendChild(tableWrap);
  body.appendChild(details);
  block.appendChild(body);

  const ChartCtor = window.Chart;
  const chart = new ChartCtor(canvas, buildChartConfig(spec, theme));
  block.__stemChart = { chart: chart, spec: spec, source: source, theme: theme };
  block.__stemSource = source;

  csvButton.addEventListener('click', function () {
    const current = block.__stemChart && block.__stemChart.spec ? block.__stemChart.spec : spec;
    try {
      const csv = chartsToCsv(current);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      deliverBlob(blob, chartCsvFileName(current), state.callbacks).then(function () {
        actionFeedback(csvButton, true, 'CSV saved', 'Export CSV');
        announce(state.callbacks, 'Chart data exported as CSV.');
      }).catch(function (error) {
        actionFeedback(csvButton, false, 'Export failed', 'Export CSV');
        announce(state.callbacks, 'CSV export failed: ' + firstErrorMessage(error));
      });
    } catch (error) {
      actionFeedback(csvButton, false, 'Export failed', 'Export CSV');
      announce(state.callbacks, 'CSV export failed: ' + firstErrorMessage(error));
    }
  });
}

function renderChartBlock(block, options, stale) {
  const opts = options || state.callbacks;
  const source = readBlockSource(block);
  block.__stemSource = source;
  state.chartBlocks.add(block);
  const parsed = parseChartJson(source);
  if (!parsed.ok) {
    showFallback(block, { badge: 'Chart', lang: 'chart', code: source, note: 'Could not render chart: ' + parsed.error }, 'stem-chart');
    return Promise.resolve();
  }
  showLoading(block, 'Rendering chart…', 'Chart', CHART_TYPE_LABELS[parsed.spec.type], 'stem-chart');
  return ensureChartJs().then(function () {
    if (stale && stale()) return;
    buildChartCard(block, source, parsed.spec, getTheme(opts));
  }).catch(function (error) {
    if (stale && stale()) return;
    showFallback(block, { badge: 'Chart', lang: 'chart', code: source, note: 'Could not render chart: ' + firstErrorMessage(error) }, 'stem-chart');
  });
}

/* --------------------------------------------------------- theme handling */

function refreshStemTheme() {
  if (typeof document === 'undefined') return;
  const theme = getTheme(state.callbacks);
  state.lastTheme = theme;
  const mermaidBlocks = Array.from(state.mermaidBlocks);
  mermaidBlocks.forEach(function (block) {
    if (!block.isConnected) { state.mermaidBlocks.delete(block); return; }
    if (block.getAttribute('data-stem-state') !== 'ready' || !block.__stemSource) return;
    block.setAttribute('data-stem-state', 'pending');
    renderMermaidBlock(block, state.callbacks, null);
  });
  const chartBlocks = Array.from(state.chartBlocks);
  chartBlocks.forEach(function (block) {
    if (!block.isConnected) { state.chartBlocks.delete(block); return; }
    if (block.getAttribute('data-stem-state') !== 'ready' || !block.__stemSource) return;
    block.setAttribute('data-stem-state', 'pending');
    renderChartBlock(block, state.callbacks, null);
  });
}

function ensureThemeObserver() {
  if (state.themeObserver || typeof MutationObserver === 'undefined' || typeof document === 'undefined') return;
  state.lastTheme = getTheme(state.callbacks);
  state.themeObserver = new MutationObserver(function () {
    const theme = getTheme(state.callbacks);
    if (theme === state.lastTheme) return;
    state.lastTheme = theme;
    clearTimeout(state.themeTimer);
    state.themeTimer = setTimeout(refreshStemTheme, 40);
  });
  state.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

/* Used by the markdown parser to decide whether a ```json fence is a chart spec. */
export function looksLikeChartJson(text) {
  return isChartLikeJson(text);
}

export default {
  enhanceStemTree: enhanceStemTree,
  detectMermaidKind: detectMermaidKind,
  normalizeChartSpec: normalizeChartSpec,
  parseChartJson: parseChartJson,
  chartsToCsv: chartsToCsv,
  looksLikeChartJson: looksLikeChartJson
};
