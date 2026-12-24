/*
 * Proxima Prompt Library & Slash Command Manager core.
 * Shared by the web app, the desktop app, and Node tests.
 * Persistence is owned by each host: browser localStorage on web and
 * AppData/proxima/prompt-library.json on desktop.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.ProximaPromptLibrary = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var FORMAT = 'proxima-prompt-library';
  var VERSION = 1;
  var MAX_PROMPTS = 100;
  var TITLE_MAX = 80;
  var BODY_MAX = 4000;
  var CATEGORY_MAX = 32;
  var DEFAULT_CATEGORY = 'General';
  var ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
  var VARIABLE_RE = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;

  var DEFAULT_CATEGORIES = ['General', 'Writing', 'Learning', 'Coding', 'Study', 'Research', 'CAD', 'Website'];

  var BUILTIN_COMMANDS = [
    { cmd: 'pptx', tool: 'pptx', label: 'PowerPoint', desc: 'Build a slide deck (.pptx)', aliases: ['slides', 'deck', 'powerpoint'] },
    { cmd: 'cad', tool: 'model', label: '3D CAD', desc: 'Design and compile a 3D STL part', aliases: ['model', '3d', 'stl', 'openscad'] },
    { cmd: 'study', tool: 'study', label: 'Study kit', desc: 'Make a study kit with flashcards and a quiz', aliases: ['flashcards', 'flashcard', 'quiz'] },
    { cmd: 'web', tool: 'web', label: 'Website', desc: 'Build a website with the Proxima web stack', aliases: ['website', 'site', 'html'] },
    { cmd: 'research', tool: 'research', label: 'Deep Research', desc: 'Run a transparent, multi-step research report', aliases: ['brief', 'deep'], secondary: true },
    { cmd: 'python', tool: 'python', label: 'Python', desc: 'Run a Python snippet in the local sandbox', aliases: ['py', 'code'], secondary: true },
    { cmd: 'chat', tool: 'chat', label: 'Chat', desc: 'Plain chat reply, no tool', aliases: ['ask'], secondary: true }
  ];

  var DEFAULT_PROMPTS = [
    {
      id: 'explain-simply',
      title: 'Explain Simply',
      category: 'Learning',
      body: 'Explain {{topic}} clearly for a high-school student using one concrete analogy and a 3-bullet summary.',
      builtIn: true,
      pinned: false
    },
    {
      id: 'debug-traceback',
      title: 'Debug Traceback',
      category: 'Coding',
      body: 'Analyze this error traceback, identify the exact root cause, and give the minimal fix:\n\n```\n{{error}}\n```',
      builtIn: true,
      pinned: false
    },
    {
      id: 'study-kit-from-notes',
      title: 'Study Kit from Notes',
      category: 'Study',
      body: '/study Turn these notes into a concise summary, 8 flashcards, and a 5-question quiz:\n\n{{notes}}',
      builtIn: true,
      pinned: false
    },
    {
      id: '3d-print-bracket',
      title: '3D Print Bracket',
      category: 'CAD',
      body: '/cad Design a parametric OpenSCAD part for {{part}} with wall thickness {{thickness}}mm and clean mounting holes.',
      builtIn: true,
      pinned: false
    },
    {
      id: 'compare-options',
      title: 'Compare Options',
      category: 'Research',
      body: '/research Compare {{option_a}} vs {{option_b}} in a concise table covering pros, cons, cost, and best use case.',
      builtIn: true,
      pinned: false
    },
    {
      id: 'build-website',
      title: 'Build Website',
      category: 'Website',
      body: "Build a complete, responsive website for {{brand_or_product}} with the main goal: {{goal}}. Automatically include the full Proxima 5-part creative & motion stack: p5.js 2.4.0 generative canvas background, Three.js r188+ WebGPURenderer hero with WebGL 2 fallback, GSAP 3.15.1 ScrollTrigger + SplitText choreography, Magic UI component patterns, and Motion v15 micro-interactions. Add the prefers-reduced-motion guard, cap devicePixelRatio at 2, pause offscreen loops with IntersectionObserver, keep GSAP on scroll/timelines and Motion on component state/gestures with no same-property conflicts, and return complete working single-file HTML (or React + Tailwind with real Magic UI components if requested) using verified CDN URLs and zero console errors.",
      builtIn: true,
      pinned: false
    }
  ];

  var DEFAULT_CATEGORY_BY_ID = {
    'explain-simply': 'Learning',
    'debug-traceback': 'Coding',
    'study-kit-from-notes': 'Study',
    '3d-print-bracket': 'CAD',
    'compare-options': 'Research',
    'build-website': 'Website'
  };

  function copyPrompt(item) {
    return {
      id: item.id,
      title: item.title,
      body: item.body,
      category: item.category || DEFAULT_CATEGORY,
      builtIn: item.builtIn === true,
      pinned: item.pinned === true
    };
  }

  function defaultPrompts() {
    return DEFAULT_PROMPTS.map(copyPrompt);
  }

  function hasControlChars(text, allowNewlines) {
    var value = String(text == null ? '' : text);
    for (var i = 0; i < value.length; i += 1) {
      var code = value.charCodeAt(i);
      if (code < 32 || code === 127) {
        if (allowNewlines && (code === 9 || code === 10)) continue;
        return true;
      }
    }
    return false;
  }

  function cleanCategory(value) {
    var text = String(value == null ? '' : value)
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return (text || DEFAULT_CATEGORY).slice(0, CATEGORY_MAX).trim() || DEFAULT_CATEGORY;
  }

  function existingIdSet(existingIds) {
    var set = {};
    if (!existingIds) return set;
    if (Array.isArray(existingIds)) {
      existingIds.forEach(function (id) { if (typeof id === 'string') set[id] = true; });
    } else if (typeof existingIds === 'object') {
      Object.keys(existingIds).forEach(function (id) { set[id] = true; });
    }
    return set;
  }

  function slugifyTitle(title) {
    var text = String(title == null ? '' : title);
    try {
      text = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    } catch (error) { /* older runtimes keep the raw letters */ }
    return text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36)
      .replace(/-+$/g, '');
  }

  function newPromptId(title, existingIds) {
    var ids = existingIdSet(existingIds);
    var base = ('prompt-' + (slugifyTitle(title) || 'custom')).slice(0, 56).replace(/-+$/g, '');
    if (!ids[base]) return base;
    for (var n = 2; n < 1000; n += 1) {
      var candidate = (base + '-' + n).slice(0, 64).replace(/-+$/g, '');
      if (!ids[candidate]) return candidate;
    }
    return ('prompt-' + Date.now().toString(36)).slice(0, 64);
  }

  function extractVariables(body) {
    var vars = [];
    var seen = {};
    var text = String(body == null ? '' : body);
    var re = new RegExp(VARIABLE_RE.source, 'g');
    var match;
    while ((match = re.exec(text)) !== null) {
      var name = match[1];
      if (!Object.prototype.hasOwnProperty.call(seen, name)) {
        seen[name] = true;
        vars.push(name);
      }
    }
    return vars;
  }

  function renderPrompt(body, values) {
    var source = String(body == null ? '' : body);
    var map = values && typeof values === 'object' ? values : {};
    return source.replace(new RegExp(VARIABLE_RE.source, 'g'), function (token, name) {
      if (!Object.prototype.hasOwnProperty.call(map, name)) return token;
      return map[name] == null ? '' : String(map[name]);
    });
  }

  function normalizePrompt(entry, existingIds) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    if (typeof entry.title !== 'string' || typeof entry.body !== 'string') return null;
    var title = entry.title.replace(/\s+/g, ' ').trim();
    var body = entry.body.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!title || title.length > TITLE_MAX || hasControlChars(title, false)) return null;
    if (!body || body.length > BODY_MAX || hasControlChars(body, true)) return null;
    var category = cleanCategory(entry.category || DEFAULT_CATEGORY_BY_ID[entry.id] || DEFAULT_CATEGORY);
    if (entry.category && typeof entry.category !== 'string') return null;
    var id = typeof entry.id === 'string' && ID_RE.test(entry.id) ? entry.id : newPromptId(title, existingIds);
    return {
      id: id,
      title: title,
      body: body,
      category: category,
      builtIn: entry.builtIn === true,
      pinned: entry.pinned === true
    };
  }

  function normalizePromptList(raw, options) {
    var allowBuiltIn = !options || options.allowBuiltIn !== false;
    var incomingBuiltIn = !options || options.keepImportedAsBuiltIn !== false;
    var list = [];
    var seen = {};
    var source = Array.isArray(raw) ? raw : [];
    for (var i = 0; i < source.length; i += 1) {
      var normalized = normalizePrompt(source[i], Object.keys(seen));
      if (!normalized) continue;
      if (allowBuiltIn && !incomingBuiltIn) normalized.builtIn = false;
      if (seen[normalized.id]) {
        normalized.id = newPromptId(normalized.title, Object.keys(seen));
      }
      if (seen[normalized.id]) continue;
      seen[normalized.id] = true;
      list.push(normalized);
      if (list.length >= MAX_PROMPTS) break;
    }
    return list;
  }

  function mergeDefaultPrompts(raw) {
    var clean = normalizePromptList(raw);
    if (!clean.length) return defaultPrompts();
    var hasBuiltIn = clean.some(function (item) { return item.builtIn === true; });
    if (hasBuiltIn) {
      var seen = {};
      clean.forEach(function (item) { seen[item.id] = true; });
      defaultPrompts().forEach(function (item) {
        if (clean.length >= MAX_PROMPTS) return;
        if (!seen[item.id]) {
          clean.push(item);
          seen[item.id] = true;
        }
      });
    }
    return clean.slice(0, MAX_PROMPTS);
  }

  function listCategories(prompts) {
    var seen = {};
    var out = [];
    (Array.isArray(prompts) ? prompts : []).forEach(function (item) {
      var category = cleanCategory(item && item.category);
      if (!seen[category]) {
        seen[category] = true;
        out.push(category);
      }
    });
    return out.sort(function (a, b) { return a.localeCompare(b); });
  }

  function promptHaystack(item) {
    if (!item || typeof item !== 'object') return '';
    return (String(item.title || '') + ' ' + String(item.category || '') + ' ' +
      String(item.body || '') + ' ' + extractVariables(item.body).join(' ')).toLowerCase();
  }

  function promptMatchesQuery(item, query) {
    var tokens = String(query == null ? '' : query).toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return true;
    var haystack = promptHaystack(item);
    return tokens.every(function (token) { return haystack.indexOf(token) !== -1; });
  }

  function filterPrompts(prompts, query, category) {
    var cat = String(category == null ? '' : category).trim().toLowerCase();
    return (Array.isArray(prompts) ? prompts : []).filter(function (item) {
      if (!item) return false;
      if (cat && cat !== 'all' && cat !== '*' && String(item.category || DEFAULT_CATEGORY).toLowerCase() !== cat) return false;
      return promptMatchesQuery(item, query);
    });
  }

  function sortPrompts(prompts) {
    return (Array.isArray(prompts) ? prompts : []).map(function (item, index) {
      return { item: item, index: index };
    }).sort(function (a, b) {
      return ((b.item.pinned ? 1 : 0) - (a.item.pinned ? 1 : 0)) || (a.index - b.index);
    }).map(function (entry) { return entry.item; });
  }

  function filterBuiltinCommands(query) {
    var q = String(query == null ? '' : query).replace(/^\//, '').toLowerCase().trim();
    if (!q) return BUILTIN_COMMANDS.slice();
    var named = BUILTIN_COMMANDS.filter(function (item) {
      if (item.cmd.indexOf(q) === 0) return true;
      return item.aliases.some(function (alias) { return alias.indexOf(q) === 0; });
    });
    if (named.length) return named;
    return BUILTIN_COMMANDS.filter(function (item) {
      return item.desc.toLowerCase().indexOf(q) !== -1 || item.label.toLowerCase().indexOf(q) !== -1;
    });
  }

  function startsWithWord(text, needle) {
    var words = String(text == null ? '' : text).toLowerCase().split(/[^a-z0-9]+/);
    for (var i = 0; i < words.length; i += 1) {
      if (words[i] && words[i].indexOf(needle) === 0) return true;
    }
    return false;
  }

  function filterSlashPrompts(prompts, prefix) {
    var q = String(prefix == null ? '' : prefix).replace(/^\//, '').toLowerCase().trim();
    var list = sortPrompts(prompts);
    if (!q) return list;
    var named = list.filter(function (item) {
      if (startsWithWord(item.title, q)) return true;
      return extractVariables(item.body).some(function (name) { return name.toLowerCase().indexOf(q) === 0; });
    });
    if (named.length) return named;
    if (q.length < 2) return [];
    return list.filter(function (item) {
      var vars = extractVariables(item.body).join(' ');
      var haystack = (item.title + ' ' + vars + ' ' + item.category + ' ' + item.body).toLowerCase();
      return haystack.indexOf(q) !== -1;
    });
  }

  function parseJsonInput(input) {
    if (typeof input === 'string') {
      return { ok: true, value: JSON.parse(input.replace(/^\uFEFF/, '')) };
    }
    if (!input || typeof input !== 'object') return { ok: false, error: 'Import needs a JSON object or array.' };
    return { ok: true, value: input };
  }

  function parsePromptStore(input) {
    var parsed;
    try {
      parsed = parseJsonInput(input);
    } catch (error) {
      return { ok: false, error: 'Invalid JSON: ' + (error && error.message ? error.message : 'syntax error'), prompts: [] };
    }
    if (!parsed.ok) return { ok: false, error: parsed.error, prompts: [] };
    var raw = parsed.value;
    var list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.prompts) ? raw.prompts : (raw && Array.isArray(raw.templates) ? raw.templates : null));
    if (!list) return { ok: false, error: 'Prompt library JSON needs a "prompts" array.', prompts: [] };
    var prompts = normalizePromptList(list);
    return { ok: true, prompts: prompts, format: raw && raw.format ? String(raw.format) : '' };
  }

  function parsePromptImport(input) {
    var parsed;
    try {
      parsed = parseJsonInput(input);
    } catch (error) {
      return { ok: false, error: 'Invalid JSON: ' + (error && error.message ? error.message : 'syntax error'), prompts: [], skipped: 0 };
    }
    if (!parsed.ok) return { ok: false, error: parsed.error, prompts: [], skipped: 0 };
    var raw = parsed.value;
    var list;
    if (Array.isArray(raw)) list = raw;
    else if (raw && typeof raw === 'object') {
      if (Array.isArray(raw.prompts)) list = raw.prompts;
      else if (Array.isArray(raw.templates)) list = raw.templates;
      else if (typeof raw.title === 'string' && typeof raw.body === 'string') list = [raw];
      else list = null;
    } else list = null;
    if (!list) return { ok: false, error: 'Prompt pack JSON needs a "prompts" array or a single prompt with title and body.', prompts: [], skipped: 0 };
    var prompts = [];
    var skipped = 0;
    var ids = {};
    list.forEach(function (entry) {
      var normalized = normalizePrompt(entry, Object.keys(ids));
      if (!normalized) {
        skipped += 1;
        return;
      }
      normalized.builtIn = false;
      if (ids[normalized.id]) normalized.id = newPromptId(normalized.title, Object.keys(ids));
      if (ids[normalized.id]) {
        skipped += 1;
        return;
      }
      ids[normalized.id] = true;
      prompts.push(normalized);
    });
    if (!prompts.length) return { ok: false, error: 'No valid prompts were found in that JSON file.', prompts: [], skipped: skipped };
    return { ok: true, prompts: prompts, skipped: skipped, format: raw && raw.format ? String(raw.format) : '' };
  }

  function mergeImportedPrompts(existing, imported, options) {
    var limit = options && Number.isFinite(options.max) ? Math.max(1, Math.floor(options.max)) : MAX_PROMPTS;
    var merged = normalizePromptList(existing).slice(0, limit);
    var ids = {};
    var identities = {};
    merged.forEach(function (item) {
      ids[item.id] = true;
      identities[(item.title + '\u0000' + item.body).toLowerCase()] = true;
    });
    var added = 0;
    var skipped = 0;
    var full = false;
    (Array.isArray(imported) ? imported : []).forEach(function (raw) {
      var item = normalizePrompt(raw);
      if (!item) {
        skipped += 1;
        return;
      }
      item.builtIn = false;
      var identity = (item.title + '\u0000' + item.body).toLowerCase();
      if (identities[identity]) {
        skipped += 1;
        return;
      }
      if (merged.length >= limit) {
        full = true;
        skipped += 1;
        return;
      }
      if (ids[item.id]) item.id = newPromptId(item.title, Object.keys(ids));
      ids[item.id] = true;
      identities[identity] = true;
      merged.push(item);
      added += 1;
    });
    return { prompts: merged, added: added, skipped: skipped, full: full };
  }

  function buildPromptStore(prompts) {
    return { format: FORMAT, version: VERSION, prompts: normalizePromptList(prompts) };
  }

  function buildPromptExport(prompts, options) {
    var exportedAt = options && options.exportedAt ? options.exportedAt : new Date().toISOString();
    return JSON.stringify({
      format: FORMAT,
      version: VERSION,
      app: 'Proxima',
      exportedAt: exportedAt,
      prompts: normalizePromptList(prompts).map(function (item) {
        return {
          id: item.id,
          title: item.title,
          category: item.category,
          body: item.body,
          pinned: item.pinned,
          variables: extractVariables(item.body)
        };
      })
    }, null, 2) + '\n';
  }

  return {
    FORMAT: FORMAT,
    VERSION: VERSION,
    MAX_PROMPTS: MAX_PROMPTS,
    TITLE_MAX: TITLE_MAX,
    BODY_MAX: BODY_MAX,
    CATEGORY_MAX: CATEGORY_MAX,
    DEFAULT_CATEGORY: DEFAULT_CATEGORY,
    DEFAULT_CATEGORIES: DEFAULT_CATEGORIES,
    BUILTIN_COMMANDS: BUILTIN_COMMANDS,
    DEFAULT_PROMPTS: DEFAULT_PROMPTS,
    defaultPrompts: defaultPrompts,
    normalizePrompt: normalizePrompt,
    normalizePromptList: normalizePromptList,
    mergeDefaultPrompts: mergeDefaultPrompts,
    newPromptId: newPromptId,
    extractVariables: extractVariables,
    renderPrompt: renderPrompt,
    listCategories: listCategories,
    promptMatchesQuery: promptMatchesQuery,
    filterPrompts: filterPrompts,
    sortPrompts: sortPrompts,
    filterBuiltinCommands: filterBuiltinCommands,
    filterSlashPrompts: filterSlashPrompts,
    parsePromptStore: parsePromptStore,
    parsePromptImport: parsePromptImport,
    mergeImportedPrompts: mergeImportedPrompts,
    buildPromptStore: buildPromptStore,
    buildPromptExport: buildPromptExport,
    cleanCategory: cleanCategory
  };
});
