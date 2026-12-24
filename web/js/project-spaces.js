/*
 * Proxima Projects / Spaces core.
 * Shared by the desktop app and Node tests. Persistence is owned by the host:
 * AppData/proxima/projects.json on desktop.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.ProximaProjectSpaces = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var FORMAT = 'proxima-projects';
  var VERSION = 1;
  var MAX_PROJECTS = 50;
  var NAME_MAX = 60;
  var INSTRUCTIONS_MAX = 8000;
  var MAX_REFERENCES = 6;
  var REFERENCE_CHARS = 12000;
  var TOTAL_REFERENCE_CHARS = 40000;
  var MAX_CHATS = 200;
  var CHAT_MESSAGES_LIMIT = 400;
  var CHAT_TITLE_MAX = 72;
  var PROJECT_ID_RE = /^project-[a-z0-9][a-z0-9-]{0,63}$/;
  var CHAT_ID_RE = /^chat-[a-z0-9][a-z0-9-]{0,79}$/;
  var REFERENCE_ID_RE = /^ref-[a-z0-9][a-z0-9-]{0,63}$/;

  var REFERENCE_EXTENSIONS = [
    'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml',
    'html', 'htm', 'css', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py',
    'sql', 'log', 'rst', 'tex', 'ini', 'toml', 'sh', 'rb', 'go', 'rs',
    'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'vue', 'svelte'
  ];

  var ICONS = [
    { glyph: '📁', label: 'Folder' },
    { glyph: '🚀', label: 'Rocket' },
    { glyph: '📚', label: 'Books' },
    { glyph: '💼', label: 'Briefcase' },
    { glyph: '🧪', label: 'Flask' },
    { glyph: '🎨', label: 'Palette' },
    { glyph: '🧭', label: 'Compass' },
    { glyph: '🛠️', label: 'Tools' },
    { glyph: '📊', label: 'Chart' },
    { glyph: '🧠', label: 'Brain' },
    { glyph: '⚡', label: 'Bolt' },
    { glyph: '✍️', label: 'Writing' },
    { glyph: '🌱', label: 'Seedling' },
    { glyph: '🌍', label: 'Globe' },
    { glyph: '💻', label: 'Code' },
    { glyph: '📷', label: 'Camera' }
  ];

  var MODELS = [
    { id: 'auto', label: 'Auto · best available' },
    { id: 'claude', label: 'Claude' },
    { id: 'gemini', label: 'Gemini' },
    { id: 'openai', label: 'ChatGPT' },
    { id: 'copilot', label: 'GitHub Copilot' },
    { id: 'perplexity', label: 'Perplexity' },
    { id: 'grok', label: 'Grok' },
    { id: 'ollama', label: 'Ollama · local' }
  ];

  var SKILLS = [
    { id: 'auto', label: 'Auto · smart route' },
    { id: 'general', label: 'General chat' },
    { id: 'code', label: 'Code' },
    { id: 'research', label: 'Research brief' },
    { id: 'web', label: 'Website builder' },
    { id: 'pptx', label: 'PowerPoint deck' },
    { id: 'study', label: 'Study kit' },
    { id: 'cad', label: '3D CAD' }
  ];

  function listIds(items) {
    return items.map(function (item) { return item.id; });
  }

  function idSet(existingIds) {
    var set = {};
    if (!existingIds) return set;
    if (Array.isArray(existingIds)) {
      existingIds.forEach(function (id) { if (typeof id === 'string') set[id] = true; });
    } else if (typeof existingIds === 'object') {
      Object.keys(existingIds).forEach(function (id) { set[id] = true; });
    }
    return set;
  }

  function cleanText(value, max) {
    var text = String(value == null ? '' : value)
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
    if (max && text.length > max) return text.slice(0, max);
    return text;
  }

  function cleanLine(value, max) {
    var text = cleanText(value)
      .replace(/\s+/g, ' ')
      .trim();
    if (max && text.length > max) return text.slice(0, max).trim();
    return text;
  }

  function slug(value) {
    var text = String(value == null ? '' : value);
    try {
      text = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    } catch (error) { /* older runtimes keep raw letters */ }
    return text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28)
      .replace(/-+$/g, '');
  }

  function randomToken() {
    return Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function normalizeIso(value, fallback) {
    if (typeof value === 'string' && value.trim()) {
      var time = Date.parse(value);
      if (!Number.isNaN(time)) return new Date(time).toISOString();
    }
    return fallback || nowIso();
  }

  function normalizeIcon(value) {
    var raw = String(value == null ? '' : value).trim();
    for (var i = 0; i < ICONS.length; i += 1) {
      if (ICONS[i].glyph === raw) return ICONS[i].glyph;
    }
    var lower = raw.toLowerCase();
    for (var j = 0; j < ICONS.length; j += 1) {
      if (ICONS[j].label.toLowerCase() === lower) return ICONS[j].glyph;
    }
    var alias = { book: '📚', work: '💼', science: '🧪', art: '🎨', design: '🎨', tool: '🛠️', data: '📊', write: '✍️', code: '💻', web: '🌍' };
    return alias[lower] || ICONS[0].glyph;
  }

  function iconLabel(glyph) {
    for (var i = 0; i < ICONS.length; i += 1) {
      if (ICONS[i].glyph === normalizeIcon(glyph)) return ICONS[i].label;
    }
    return ICONS[0].label;
  }

  function modelOption(id) {
    var value = String(id == null ? '' : id);
    for (var i = 0; i < MODELS.length; i += 1) {
      if (MODELS[i].id === value) return MODELS[i];
    }
    return MODELS[0];
  }

  function skillOption(id) {
    var value = String(id == null ? '' : id);
    for (var i = 0; i < SKILLS.length; i += 1) {
      if (SKILLS[i].id === value) return SKILLS[i];
    }
    return SKILLS[0];
  }

  function baseName(value) {
    var text = String(value == null ? '' : value).replace(/\\/g, '/');
    var parts = text.split('/');
    return parts[parts.length - 1] || '';
  }

  function importDialogExtensions() {
    return REFERENCE_EXTENSIONS.slice();
  }

  function supportedReferenceFile(name) {
    var lower = String(name == null ? '' : name).trim().toLowerCase();
    var dot = lower.lastIndexOf('.');
    if (dot <= 0 || dot === lower.length - 1) return false;
    return REFERENCE_EXTENSIONS.indexOf(lower.slice(dot + 1)) !== -1;
  }

  function cleanReferenceName(value) {
    var name = baseName(cleanLine(value, 160))
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim();
    if (!name || name === '.' || name === '..') return '';
    return name.slice(0, 120).trim();
  }

  function newRefId(takenIds) {
    var taken = idSet(takenIds);
    var candidate = 'ref-' + randomToken();
    var guard = 0;
    while (taken[candidate] && guard < 12) {
      candidate = 'ref-' + randomToken();
      guard += 1;
    }
    return candidate;
  }

  function normalizeReferenceFile(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var name = cleanReferenceName(raw.name || raw.filename);
    if (!name || !supportedReferenceFile(name)) return null;
    var content = cleanText(raw.content == null ? '' : raw.content).trim();
    if (!content) return null;
    var truncated = raw.truncated === true;
    if (content.length > REFERENCE_CHARS) {
      content = content.slice(0, REFERENCE_CHARS).trimEnd();
      truncated = true;
    }
    var id = typeof raw.id === 'string' && REFERENCE_ID_RE.test(raw.id) ? raw.id : newRefId([]);
    return {
      id: id,
      name: name,
      content: content,
      chars: content.length,
      truncated: truncated,
      addedAt: normalizeIso(raw.addedAt)
    };
  }

  function normalizeReferences(list) {
    if (!Array.isArray(list)) return [];
    var result = [];
    var seenNames = {};
    var seenIds = {};
    var total = 0;
    for (var i = 0; i < list.length && result.length < MAX_REFERENCES; i += 1) {
      var item = normalizeReferenceFile(list[i]);
      if (!item) continue;
      var nameKey = item.name.toLowerCase();
      if (seenNames[nameKey]) continue;
      var remaining = TOTAL_REFERENCE_CHARS - total;
      if (remaining < 80) break;
      if (item.content.length > remaining) {
        item.content = item.content.slice(0, remaining).trimEnd();
        item.chars = item.content.length;
        item.truncated = true;
      }
      if (!item.content) break;
      if (seenIds[item.id]) item.id = newRefId(Object.keys(seenIds));
      seenNames[nameKey] = true;
      seenIds[item.id] = true;
      total += item.content.length;
      result.push(item);
    }
    return result;
  }

  function newProjectId(name, existingIds) {
    var taken = idSet(existingIds);
    var base = 'project-' + (slug(name) || 'space');
    if (!taken[base]) return base;
    for (var n = 2; n < 1000; n += 1) {
      var numbered = base + '-' + n;
      if (!taken[numbered]) return numbered;
    }
    var suffix = randomToken();
    while (taken[base + '-' + suffix]) suffix = randomToken();
    return base + '-' + suffix;
  }

  function normalizeProject(raw, existingIds) {
    if (!raw || typeof raw !== 'object') return null;
    var name = cleanLine(raw.name, NAME_MAX + 1);
    if (!name || name.length > NAME_MAX) return null;
    var instructions = cleanText(raw.instructions == null ? '' : raw.instructions).trim();
    if (instructions.length > INSTRUCTIONS_MAX) return null;
    var taken = idSet(existingIds);
    var id = typeof raw.id === 'string' && PROJECT_ID_RE.test(raw.id) && !taken[raw.id]
      ? raw.id
      : newProjectId(name, existingIds);
    var created = normalizeIso(raw.createdAt);
    return {
      id: id,
      name: name,
      icon: normalizeIcon(raw.icon),
      instructions: instructions,
      references: normalizeReferences(raw.references),
      defaultModel: modelOption(raw.defaultModel).id,
      defaultSkill: skillOption(raw.defaultSkill).id,
      createdAt: created,
      updatedAt: normalizeIso(raw.updatedAt, created)
    };
  }

  function normalizeChatSources(list) {
    return (Array.isArray(list) ? list : [])
      .filter(function (item) { return item && typeof item === 'object' && typeof item.name === 'string' && item.name.trim(); })
      .map(function (item) {
        var name = cleanLine(item.name, 180);
        var location = cleanLine(item.location || 'document', 48) || 'document';
        return {
          docId: typeof item.docId === 'string' ? item.docId.slice(0, 100) : '',
          chunkId: typeof item.chunkId === 'string' ? item.chunkId.slice(0, 120) : '',
          name: name,
          location: location,
          label: cleanLine(item.label || '', 224) || (name + ', ' + location),
          kind: cleanLine(item.kind || '', 24),
          page: Number.isFinite(Number(item.page)) && Number(item.page) > 0 ? Math.floor(Number(item.page)) : null,
          lineStart: Number.isFinite(Number(item.lineStart)) ? Math.max(1, Math.floor(Number(item.lineStart))) : null,
          lineEnd: Number.isFinite(Number(item.lineEnd)) ? Math.max(1, Math.floor(Number(item.lineEnd))) : null,
          score: Number.isFinite(Number(item.score)) ? Number(item.score) : null,
          text: cleanText(item.text || '', 2000).trim()
        };
      })
      .filter(function (item) { return Boolean(item.name); })
      .slice(0, 12);
  }

  function normalizeRoutingMeta(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    var pill = cleanLine(raw.pill || '', 140);
    if (!pill) return null;
    var targets = [];
    (Array.isArray(raw.retry_targets) ? raw.retry_targets : []).slice(0, 12).forEach(function (item) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.trim()) return;
      targets.push({
        id: cleanLine(item.id, 40),
        label: cleanLine(item.label || item.id, 80),
        kind: cleanLine(item.kind || '', 24),
        available: item.available === true,
        current: item.current === true
      });
    });
    return {
      pill: pill,
      intent: cleanLine(raw.intent || '', 40),
      intent_label: cleanLine(raw.intent_label || '', 60),
      best_for: cleanLine(raw.best_for || '', 60),
      matched: cleanLine(raw.matched || '', 160),
      category: cleanLine(raw.category || '', 30),
      provider: cleanLine(raw.provider || '', 48),
      target: cleanLine(raw.target || '', 48),
      target_label: cleanLine(raw.target_label || '', 80),
      local_only: raw.local_only === true,
      retryable: raw.retryable === true,
      retry_targets: targets
    };
  }

  function normalizeResearchSources(list) {
    var sources = [];
    var seenIds = {};
    (Array.isArray(list) ? list : []).slice(0, 12).forEach(function (item, index) {
      if (!item || typeof item !== 'object') return;
      var url = cleanLine(item.url || '', 600);
      if (!/^https?:\/\//i.test(url)) return;
      var numeric = Number(item.id);
      var id = Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : index + 1;
      if (seenIds[id]) id = sources.length + 1;
      seenIds[id] = true;
      sources.push({
        id: id,
        title: cleanLine(item.title || '', 180) || cleanLine(item.domain || '', 90) || ('Source ' + id),
        url: url,
        domain: cleanLine(item.domain || '', 90),
        snippet: cleanLine(item.snippet || '', 320),
        query: cleanLine(item.query || '', 160)
      });
    });
    return sources;
  }

  function normalizeResearchState(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    var stages = [];
    (Array.isArray(raw.stages) ? raw.stages : []).slice(0, 4).forEach(function (stage) {
      if (!stage || typeof stage !== 'object') return;
      var id = cleanLine(stage.id || '', 32);
      var label = cleanLine(stage.label || '', 80);
      if (!id || !label) return;
      stages.push({
        id: id,
        label: label,
        status: ['pending', 'active', 'done', 'error'].indexOf(stage.status) !== -1 ? stage.status : 'pending',
        detail: cleanLine(stage.detail || '', 300)
      });
    });
    if (!stages.length) return null;
    var queries = [];
    (Array.isArray(raw.queries) ? raw.queries : []).slice(0, 6).forEach(function (query, index) {
      if (!query || typeof query !== 'object') return;
      var text = cleanLine(query.text || '', 220);
      if (!text) return;
      queries.push({
        id: cleanLine(query.id || ('q' + (index + 1)), 16),
        text: text,
        status: ['pending', 'active', 'done'].indexOf(query.status) !== -1 ? query.status : 'pending'
      });
    });
    var checks = [];
    (Array.isArray(raw.cross_checks) ? raw.cross_checks : []).slice(0, 10).forEach(function (check, index) {
      if (!check || typeof check !== 'object') return;
      checks.push({
        id: cleanLine(check.id || ('check-' + (index + 1)), 32),
        label: cleanLine(check.label || 'Check', 80),
        status: ['pass', 'warn', 'corrected'].indexOf(check.status) !== -1 ? check.status : 'warn',
        detail: cleanLine(check.detail || '', 220)
      });
    });
    var rawStats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
    var stats = {};
    ['queries_total', 'queries_done', 'sources', 'checks', 'findings', 'citations'].forEach(function (key) {
      var value = Number(rawStats[key]);
      stats[key] = Number.isFinite(value) && value > 0 ? Math.min(999, Math.floor(value)) : 0;
    });
    return {
      mode: 'deep',
      question: cleanLine(raw.question || '', 400),
      status: ['running', 'done', 'error', 'cancelled'].indexOf(raw.status) !== -1 ? raw.status : 'running',
      current_stage: cleanLine(raw.current_stage || 'planning', 32),
      stages: stages,
      queries: queries,
      sources: normalizeResearchSources(raw.sources),
      cross_checks: checks,
      last_event: cleanLine(raw.last_event || '', 220),
      error: raw.error ? cleanLine(raw.error, 240) : null,
      stats: stats,
      started_at: typeof raw.started_at === 'string' ? raw.started_at.slice(0, 40) : '',
      updated_at: typeof raw.updated_at === 'string' ? raw.updated_at.slice(0, 40) : ''
    };
  }

  function normalizeResearchReport(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    var title = cleanLine(raw.title || '', 180);
    var summary = cleanText(raw.executive_summary || '', 4000).trim();
    var findings = [];
    (Array.isArray(raw.key_findings) ? raw.key_findings : []).slice(0, 8).forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      var text = cleanLine(item.text || item.finding || '', 600);
      if (!text) return;
      var citations = [];
      (Array.isArray(item.citations) ? item.citations : []).slice(0, 12).forEach(function (value) {
        var number = Number(value);
        if (Number.isFinite(number) && number > 0 && number < 100) {
          number = Math.floor(number);
          if (citations.indexOf(number) === -1) citations.push(number);
        }
      });
      var confidence = String(item.confidence || '').toLowerCase();
      findings.push({
        text: text,
        citations: citations,
        confidence: ['high', 'medium', 'low'].indexOf(confidence) !== -1 ? confidence : ''
      });
    });
    var rawTable = raw.comparison_table && typeof raw.comparison_table === 'object' ? raw.comparison_table : {};
    var columns = [];
    (Array.isArray(rawTable.columns) ? rawTable.columns : []).slice(0, 4).forEach(function (cell) {
      columns.push(cleanLine(cell, 80));
    });
    var rows = [];
    (Array.isArray(rawTable.rows) ? rawTable.rows : []).slice(0, 6).forEach(function (row) {
      if (!Array.isArray(row)) return;
      var cells = [];
      for (var index = 0; index < columns.length; index += 1) cells.push(cleanLine(row[index] || '', 240));
      if (cells.some(Boolean)) rows.push(cells);
    });
    var comparison = columns.length >= 2 && rows.length
      ? {
          title: cleanLine(rawTable.title || 'Comparison table', 120) || 'Comparison table',
          columns: columns,
          rows: rows
        }
      : {
          title: 'Comparison table',
          columns: ['Aspect', 'What the research shows', 'Sources'],
          rows: [['Summary', cleanLine(summary, 120) || 'See full report.', '—']]
        };
    if (!title && !summary && !findings.length) return null;
    return {
      title: title || 'Deep Research report',
      question: cleanLine(raw.question || '', 400),
      generated_at: cleanLine(raw.generated_at || '', 40),
      executive_summary: summary || 'No summary was returned.',
      key_findings: findings,
      comparison_table: comparison,
      sources: normalizeResearchSources(raw.sources),
      word_count: Number.isFinite(Number(raw.word_count)) ? Math.max(0, Math.floor(Number(raw.word_count))) : 0
    };
  }

  function normalizeChatMessage(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.text !== 'string') return null;
    var message = {
      role: raw.role === 'user' ? 'user' : 'assistant',
      text: raw.text,
      badge: typeof raw.badge === 'string' ? raw.badge : '',
      provider: typeof raw.provider === 'string' ? raw.provider : '',
      artifacts: Array.isArray(raw.artifacts)
        ? raw.artifacts.filter(function (art) { return art && typeof art.name === 'string' && typeof art.url === 'string'; })
        : [],
      scad: typeof raw.scad === 'string' ? raw.scad : '',
      deck: raw.deck && typeof raw.deck === 'object' && !Array.isArray(raw.deck) ? raw.deck : null,
      error: raw.error === true,
      attachments: Array.isArray(raw.attachments)
        ? raw.attachments.filter(function (att) { return att && typeof att.name === 'string'; }).slice(0, 8)
        : []
    };
    if (typeof raw.pptxStudioKey === 'string' && raw.pptxStudioKey) message.pptxStudioKey = raw.pptxStudioKey;
    var sources = normalizeChatSources(raw.sources);
    if (sources.length) message.sources = sources;
    var routing = normalizeRoutingMeta(raw.routing);
    if (routing) message.routing = routing;
    var report = normalizeResearchReport(raw.report);
    if (report) message.report = report;
    var research = normalizeResearchState(raw.research);
    if (research) message.research = research;
    if (raw.researchCollapsed === true) message.researchCollapsed = true;
    return message;
  }

  function normalizeChat(raw, projectIds) {
    if (!raw || typeof raw !== 'object') return null;
    var id = typeof raw.id === 'string' && CHAT_ID_RE.test(raw.id) ? raw.id : newChatId([]);
    var projectId = typeof raw.projectId === 'string' && raw.projectId ? raw.projectId : null;
    if (projectId && projectIds && !idSet(projectIds)[projectId]) projectId = null;
    var messages = Array.isArray(raw.messages)
      ? raw.messages.map(normalizeChatMessage).filter(Boolean).slice(-CHAT_MESSAGES_LIMIT)
      : [];
    var title = cleanLine(raw.title, CHAT_TITLE_MAX + 1);
    if (!title || title.length > CHAT_TITLE_MAX) title = newChatTitle(messages, 'New chat');
    var created = normalizeIso(raw.createdAt);
    return {
      id: id,
      projectId: projectId,
      title: title,
      messages: messages,
      createdAt: created,
      updatedAt: normalizeIso(raw.updatedAt, created)
    };
  }

  function newChatId(existingIds) {
    var taken = idSet(existingIds);
    var base = 'chat-' + Date.now().toString(36) + '-' + randomToken();
    var candidate = base;
    var guard = 0;
    while (taken[candidate] && guard < 12) {
      candidate = base + '-' + guard;
      guard += 1;
    }
    return candidate;
  }

  function newChatTitle(messages, fallback) {
    var value = Array.isArray(messages) ? messages : [];
    for (var i = 0; i < value.length; i += 1) {
      var item = value[i];
      if (item && item.role === 'user' && typeof item.text === 'string' && item.text.trim()) {
        var line = cleanLine(item.text, CHAT_TITLE_MAX + 1);
        if (line.length > CHAT_TITLE_MAX) line = line.slice(0, CHAT_TITLE_MAX - 1).trimEnd() + '…';
        if (line) return line;
      }
    }
    return fallback || 'New chat';
  }

  function createChatRecord(projectId, now) {
    var stamp = normalizeIso(now);
    return {
      id: newChatId([]),
      projectId: projectId || null,
      title: 'New chat',
      messages: [],
      createdAt: stamp,
      updatedAt: stamp
    };
  }

  function buildProjectStore(projects, chats) {
    var cleanProjects = [];
    var takenIds = {};
    (Array.isArray(projects) ? projects : []).slice(0, MAX_PROJECTS).forEach(function (item) {
      var normalized = normalizeProject(item, Object.keys(takenIds));
      if (!normalized) return;
      takenIds[normalized.id] = true;
      cleanProjects.push(normalized);
    });
    var projectIds = Object.keys(takenIds);
    var cleanChats = [];
    (Array.isArray(chats) ? chats : []).slice(-MAX_CHATS).forEach(function (item) {
      var normalized = normalizeChat(item, projectIds);
      if (normalized) cleanChats.push(normalized);
    });
    return {
      format: FORMAT,
      version: VERSION,
      projects: cleanProjects,
      chats: cleanChats
    };
  }

  function parseProjectStore(text) {
    var parsed;
    try {
      parsed = JSON.parse(String(text == null ? '' : text));
    } catch (error) {
      return { ok: false, projects: [], chats: [], error: 'The saved projects.json file is not valid JSON.' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, projects: [], chats: [], error: 'The saved projects.json file has an unknown shape.' };
    }
    if (parsed.format !== FORMAT || parsed.version !== VERSION) {
      return { ok: false, projects: [], chats: [], error: 'The saved projects.json file is not a supported Proxima projects store.' };
    }
    var store = buildProjectStore(parsed.projects, parsed.chats);
    return { ok: true, projects: store.projects, chats: store.chats, error: '' };
  }

  function filterChats(chats, projectId) {
    var target = projectId || null;
    return (Array.isArray(chats) ? chats : [])
      .filter(function (chat) { return chat && (chat.projectId || null) === target; })
      .sort(function (a, b) {
        var diff = Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0);
        if (diff) return diff;
        return String(b.id).localeCompare(String(a.id));
      });
  }

  function countChats(chats, projectId) {
    return filterChats(chats, projectId).length;
  }

  function buildProjectContext(project) {
    if (!project || typeof project !== 'object') return null;
    var name = cleanLine(project.name, NAME_MAX + 1);
    if (!name || name.length > NAME_MAX) return null;
    var instructions = cleanText(project.instructions == null ? '' : project.instructions).trim();
    if (instructions.length > INSTRUCTIONS_MAX) instructions = instructions.slice(0, INSTRUCTIONS_MAX);
    var references = normalizeReferences(project.references).map(function (ref) {
      return { name: ref.name, content: ref.content };
    });
    return { name: name, instructions: instructions, references: references };
  }

  function relativeTime(value, now) {
    var time = Date.parse(value || '');
    if (!time) return '';
    var current = now instanceof Date ? now.getTime() : (typeof now === 'number' ? now : Date.now());
    var diff = Math.max(0, current - time);
    var minute = 60000;
    var hour = 3600000;
    var day = 86400000;
    if (diff < minute) return 'Just now';
    if (diff < hour) return Math.floor(diff / minute) + 'm ago';
    if (diff < day) return Math.floor(diff / hour) + 'h ago';
    if (diff < day * 7) return Math.floor(diff / day) + 'd ago';
    var date = new Date(time);
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  return {
    FORMAT: FORMAT,
    VERSION: VERSION,
    MAX_PROJECTS: MAX_PROJECTS,
    NAME_MAX: NAME_MAX,
    INSTRUCTIONS_MAX: INSTRUCTIONS_MAX,
    MAX_REFERENCES: MAX_REFERENCES,
    REFERENCE_CHARS: REFERENCE_CHARS,
    TOTAL_REFERENCE_CHARS: TOTAL_REFERENCE_CHARS,
    MAX_CHATS: MAX_CHATS,
    CHAT_MESSAGES_LIMIT: CHAT_MESSAGES_LIMIT,
    CHAT_TITLE_MAX: CHAT_TITLE_MAX,
    REFERENCE_EXTENSIONS: REFERENCE_EXTENSIONS,
    ICONS: ICONS,
    MODELS: MODELS,
    SKILLS: SKILLS,
    modelIds: listIds(MODELS),
    skillIds: listIds(SKILLS),
    normalizeIcon: normalizeIcon,
    iconLabel: iconLabel,
    modelOption: modelOption,
    skillOption: skillOption,
    supportedReferenceFile: supportedReferenceFile,
    importDialogExtensions: importDialogExtensions,
    normalizeReferenceFile: normalizeReferenceFile,
    normalizeReferences: normalizeReferences,
    newProjectId: newProjectId,
    normalizeProject: normalizeProject,
    newChatId: newChatId,
    newChatTitle: newChatTitle,
    createChatRecord: createChatRecord,
    normalizeChatMessage: normalizeChatMessage,
    normalizeRoutingMeta: normalizeRoutingMeta,
    normalizeResearchState: normalizeResearchState,
    normalizeResearchReport: normalizeResearchReport,
    normalizeChat: normalizeChat,
    buildProjectStore: buildProjectStore,
    parseProjectStore: parseProjectStore,
    filterChats: filterChats,
    countChats: countChats,
    buildProjectContext: buildProjectContext,
    relativeTime: relativeTime
  };
});
