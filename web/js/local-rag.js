/*
 * Proxima Local Document RAG core.
 *
 * Pure local chunking, BM25 keyword retrieval, citation parsing, and private
 * Knowledge Shelf storage. Shared by the desktop app and Node tests.
 * Persistence is owned by the host: AppData/proxima/knowledge.json.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.ProximaLocalRag = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var FORMAT = 'proxima-knowledge';
  var VERSION = 1;
  var MAX_FILE_BYTES = 10 * 1024 * 1024;
  var MAX_DOC_CHARS = 600000;
  var MAX_SHELF_DOCS = 40;
  var MAX_CHAT_DOCS = 8;
  var MAX_TOTAL_DOCS = 120;
  var MAX_SHELF_CHARS = 2000000;
  var MAX_STORED_CHARS = 4000000;
  var CHUNK_TARGET = 1200;
  var CHUNK_MAX = 1600;
  var CHUNK_OVERLAP = 200;
  var MAX_CHUNK_CHARS = 2000;
  var MAX_CHUNKS_PER_DOC = 600;
  var TOP_K = 6;
  var MAX_EVIDENCE_CHARS = 9000;
  var MAX_SOURCES = 12;
  var DOC_ID_RE = /^doc-[a-z0-9][a-z0-9-]{0,79}$/;
  var CHAT_ID_RE = /^chat-[a-z0-9][a-z0-9-]{0,79}$/;
  var CHUNK_ID_RE = /^[a-z0-9][a-z0-9-]{0,110}$/;

  var KIND_BY_EXTENSION = {
    pdf: 'pdf',
    docx: 'docx',
    txt: 'text',
    md: 'markdown',
    markdown: 'markdown',
    csv: 'csv',
    tsv: 'csv',
    py: 'code',
    js: 'code',
    mjs: 'code',
    cjs: 'code',
    jsx: 'code',
    ts: 'code',
    tsx: 'code',
    json: 'code',
    html: 'code',
    htm: 'code',
    css: 'code',
    scss: 'code',
    less: 'code',
    xml: 'code',
    yaml: 'code',
    yml: 'code',
    toml: 'code',
    ini: 'code',
    cfg: 'code',
    conf: 'code',
    sh: 'code',
    bash: 'code',
    zsh: 'code',
    ps1: 'code',
    bat: 'code',
    cmd: 'code',
    c: 'code',
    h: 'code',
    cc: 'code',
    cpp: 'code',
    cxx: 'code',
    hpp: 'code',
    hh: 'code',
    cs: 'code',
    java: 'code',
    kt: 'code',
    kts: 'code',
    go: 'code',
    rs: 'code',
    rb: 'code',
    php: 'code',
    swift: 'code',
    sql: 'code',
    r: 'code',
    lua: 'code',
    vue: 'code',
    svelte: 'code',
    astro: 'code',
    pl: 'code',
    scala: 'code',
    dart: 'code',
    ex: 'code',
    exs: 'code',
    hs: 'code',
    ml: 'code',
    clj: 'code',
    gradle: 'code',
    properties: 'code',
    tex: 'text',
    rst: 'text',
    log: 'text'
  };

  var SUPPORTED_EXTENSIONS = Object.keys(KIND_BY_EXTENSION);

  var STOPWORDS = {};
  (
    'a an the and or but if then else of to in on at by for with from into onto over under about as is are was were be been being am ' +
    'do does did doing done has have had having can could should would will shall may might must ' +
    'i me my mine we us our ours you your yours he him his she her hers it its they them their theirs this that these those ' +
    'what which who whom whose when where why how there here than too very just also only some any all each every few more most other ' +
    'not no nor so such own same both either neither please tell show explain give find need wants want using use used'
  )
    .split(/\s+/)
    .forEach(function (word) {
      if (word) STOPWORDS[word] = true;
    });

  var WORD_RE;
  try {
    WORD_RE = new RegExp('[\\p{L}\\p{N}]+', 'gu');
  } catch (error) {
    WORD_RE = /[A-Za-z0-9]+/g;
  }

  function cleanText(value, max) {
    var text = String(value == null ? '' : value)
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
    if (max && text.length > max) return text.slice(0, max);
    return text;
  }

  function cleanLine(value, max) {
    var text = cleanText(value).replace(/\s+/g, ' ').trim();
    if (max && text.length > max) text = text.slice(0, max).trim();
    return text;
  }

  function normalizeDocumentText(value) {
    return cleanText(value)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function sanitizeName(raw) {
    var text = String(raw == null ? '' : raw).replace(/\\/g, '/');
    var name = text.split('/').pop() || '';
    try {
      name = name.normalize('NFC');
    } catch (error) {
      /* keep raw name */
    }
    name = name
      .split('')
      .filter(function (ch) {
        var code = ch.charCodeAt(0);
        return code >= 32 && code !== 127 && ch !== '\r' && ch !== '\n' && ch !== '\t';
      })
      .join('')
      .trim();
    if (!name) return '';
    if (name.length > 160) {
      var ext = extensionOf(name);
      var suffix = ext ? '.' + ext : '';
      name = name.slice(0, Math.max(1, 160 - suffix.length)) + suffix;
    }
    return name;
  }

  function extensionOf(name) {
    var clean = String(name == null ? '' : name).replace(/\\/g, '/').split('/').pop() || '';
    var match = /\.([A-Za-z0-9]+)$/.exec(clean);
    return match ? match[1].toLowerCase() : '';
  }

  function isSupportedFile(name) {
    return Boolean(KIND_BY_EXTENSION[extensionOf(name)]);
  }

  function kindForName(name) {
    return KIND_BY_EXTENSION[extensionOf(name)] || 'text';
  }

  function fileKind(ext) {
    return KIND_BY_EXTENSION[String(ext || '').toLowerCase().replace(/^\./, '')] || 'text';
  }

  function formatBytes(bytes) {
    var value = Math.max(0, Number(bytes) || 0);
    if (value < 1024) return value + ' B';
    if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB';
    return (value / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function randomToken() {
    return Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function idSet(existingIds) {
    var set = {};
    if (!existingIds) return set;
    if (Array.isArray(existingIds)) {
      existingIds.forEach(function (id) {
        if (typeof id === 'string') set[id] = true;
      });
    } else if (typeof existingIds === 'object') {
      Object.keys(existingIds).forEach(function (id) {
        set[id] = true;
      });
    }
    return set;
  }

  function newDocId(existingIds) {
    var taken = idSet(existingIds);
    var base = 'doc-' + Date.now().toString(36) + '-' + randomToken();
    var candidate = base;
    var guard = 0;
    while (taken[candidate] && guard < 20) {
      candidate = base + '-' + guard;
      guard += 1;
    }
    return candidate;
  }

  function citationLabelText(name, location) {
    return name + ', ' + location;
  }

  function locationFor(kind, page, lineStart, lineEnd) {
    if (kind === 'pdf') return 'p. ' + page;
    if (lineStart && lineEnd && lineEnd > lineStart) return 'L' + lineStart + '-L' + lineEnd;
    return 'L' + (lineStart || 1);
  }

  function isLowSurrogate(code) {
    return code >= 0xdc00 && code <= 0xdfff;
  }

  function findBreakPoint(text, start, limit) {
    var minimum = start + Math.floor(CHUNK_TARGET * 0.55);
    var slice = text.slice(start, limit);
    var probes = ['\n\n', '\n', '. ', '? ', '! ', '; ', ', ', ' '];
    for (var i = 0; i < probes.length; i += 1) {
      var index = slice.lastIndexOf(probes[i]);
      if (index < 0) continue;
      var cut = start + index + probes[i].length;
      if (cut > minimum && cut <= limit) return cut;
    }
    return limit;
  }

  function splitPlainText(value) {
    var text = normalizeDocumentText(value);
    if (!text) return [];
    if (text.length <= CHUNK_TARGET) return [text];
    var pieces = [];
    var pos = 0;
    var guard = 0;
    while (pos < text.length && guard < 5000) {
      guard += 1;
      var end = Math.min(text.length, pos + CHUNK_TARGET);
      if (end < text.length) {
        end = findBreakPoint(text, pos, end);
        if (end <= pos) end = Math.min(text.length, pos + CHUNK_TARGET);
        if (end < text.length && isLowSurrogate(text.charCodeAt(end))) end -= 1;
      }
      var piece = text.slice(pos, end).trim();
      if (piece) pieces.push(piece);
      if (end >= text.length) break;
      var next = Math.max(pos + 1, end - CHUNK_OVERLAP);
      if (next > 0 && next < text.length && !/\s/.test(text.charAt(next - 1))) {
        var limit = Math.min(text.length, next + 80);
        var space = text.indexOf(' ', next);
        var newline = text.indexOf('\n', next);
        var candidates = [space, newline].filter(function (index) {
          return index >= 0 && index <= limit;
        });
        if (candidates.length) next = Math.min.apply(null, candidates) + 1;
      }
      if (next <= pos || next >= end) next = end;
      pos = next;
    }
    return pieces;
  }

  function tailOverlap(lines) {
    if (!lines || !lines.length) return [];
    var tail = [];
    var total = 0;
    for (var i = lines.length - 1; i >= 0 && tail.length < 3; i -= 1) {
      var line = lines[i];
      if (!line || !String(line.text || '').trim()) continue;
      var length = String(line.text).length;
      if (length > CHUNK_OVERLAP) break;
      if (total + length + 1 > CHUNK_OVERLAP && tail.length) break;
      tail.unshift({ no: line.no, text: line.text });
      total += length + 1;
    }
    if (!tail.length) {
      // Long lines (Markdown paragraphs, CSV rows, code lines) still need overlap:
      // carry a trailing character slice from the last line into the next chunk.
      var last = lines[lines.length - 1];
      var raw = String(last && last.text ? last.text : '');
      if (raw.trim().length > CHUNK_OVERLAP) {
        var start = raw.length - CHUNK_OVERLAP;
        var before = raw.lastIndexOf(' ', start);
        if (before >= 0 && start - before <= 24) start = before + 1;
        var slice = raw.slice(start).trim();
        if (slice) tail.push({ no: last.no, text: slice, partial: true });
      }
    } else if (tail.length >= lines.length && !tail[0].partial) {
      tail.shift();
    }
    return tail;
  }

  function joinedLength(lines) {
    if (!lines || !lines.length) return 0;
    var total = 0;
    for (var i = 0; i < lines.length; i += 1) total += String(lines[i].text || '').length;
    return total + Math.max(0, lines.length - 1);
  }

  function chunkLines(value) {
    var text = cleanText(value);
    var lines = text.split('\n');
    var out = [];
    var current = [];
    var currentLen = 0;
    var currentFromOverlap = false;
    var pendingOverlap = [];

    function emitCurrent() {
      if (!current.length) return [];
      var tail = tailOverlap(current);
      var body = normalizeDocumentText(
        current
          .map(function (line) {
            return line.text;
          })
          .join('\n')
      );
      if (body) {
        out.push({
          text: body.slice(0, MAX_CHUNK_CHARS),
          lineStart: current[0].no,
          lineEnd: current[current.length - 1].no,
        });
      }
      current = [];
      currentLen = 0;
      currentFromOverlap = false;
      return tail;
    }

    for (var i = 0; i < lines.length; i += 1) {
      var rawLine = lines[i].replace(/[ \t]+$/, '');
      var lineNo = i + 1;
      if (rawLine.length > CHUNK_TARGET) {
        var carry = null;
        if (current.length) {
          if (currentFromOverlap) {
            carry = {
              no: current[0].no,
              text: current
                .map(function (item) { return item.text; })
                .filter(function (item) { return item && item.trim(); })
                .join('\n'),
            };
            current = [];
            currentLen = 0;
            currentFromOverlap = false;
          } else {
            pendingOverlap = emitCurrent();
            if (pendingOverlap.length) {
              carry = {
                no: pendingOverlap[0].no,
                text: pendingOverlap
                  .map(function (item) { return item.text; })
                  .filter(function (item) { return item && item.trim(); })
                  .join('\n'),
              };
            }
          }
        } else if (pendingOverlap.length) {
          carry = {
            no: pendingOverlap[0].no,
            text: pendingOverlap
              .map(function (item) { return item.text; })
              .filter(function (item) { return item && item.trim(); })
              .join('\n'),
          };
        }
        pendingOverlap = [];
        currentFromOverlap = false;
        var pieces = splitPlainText(rawLine);
        for (var p = 0; p < pieces.length; p += 1) {
          if (!pieces[p]) continue;
          var pieceText = pieces[p];
          var startNo = lineNo;
          if (p === 0 && carry && carry.text) {
            var bridged = carry.text + '\n' + pieceText;
            if (bridged.length <= MAX_CHUNK_CHARS) {
              pieceText = bridged;
              startNo = carry.no;
            }
          }
          out.push({ text: pieceText.slice(0, MAX_CHUNK_CHARS), lineStart: startNo, lineEnd: lineNo });
        }
        if (pieces.length) {
          var tailText = pieces[pieces.length - 1].slice(-CHUNK_OVERLAP).trim();
          if (tailText) pendingOverlap = [{ no: lineNo, text: tailText, partial: true }];
        }
        continue;
      }
      if (!rawLine.trim()) {
        if (current.length && currentLen + 1 <= CHUNK_TARGET) {
          current.push({ no: lineNo, text: '' });
          currentLen += 1;
        }
        continue;
      }
      if (!current.length && pendingOverlap.length) {
        current = pendingOverlap.slice();
        pendingOverlap = [];
        currentLen = joinedLength(current);
        currentFromOverlap = true;
      }
      var fitLimit = currentFromOverlap ? CHUNK_MAX : CHUNK_TARGET;
      if (current.length && currentLen + 1 + rawLine.length > fitLimit) {
        if (currentFromOverlap) {
          while (current.length && currentLen + 1 + rawLine.length > CHUNK_MAX) {
            current.shift();
            currentLen = joinedLength(current);
          }
        } else {
          pendingOverlap = emitCurrent();
          current = pendingOverlap.slice();
          pendingOverlap = [];
          currentLen = joinedLength(current);
          currentFromOverlap = current.length > 0;
          while (current.length && currentLen + 1 + rawLine.length > CHUNK_MAX) {
            current.shift();
            currentLen = joinedLength(current);
          }
        }
      }
      current.push({ no: lineNo, text: rawLine });
      currentLen = joinedLength(current);
      currentFromOverlap = false;
      if (currentLen >= CHUNK_TARGET) {
        pendingOverlap = emitCurrent();
      }
    }
    if (current.length) emitCurrent();
    return out.filter(function (item) {
      return item && item.text && item.text.trim();
    });
  }

  function chunkPdfPages(pages, name) {
    var rawChunks = [];
    var list = Array.isArray(pages) ? pages : [];
    list.forEach(function (entry, index) {
      if (!entry || typeof entry !== 'object') return;
      var page = Math.max(1, Math.floor(Number(entry.page) || index + 1));
      var text = normalizeDocumentText(entry.text);
      if (!text) return;
      var pieces = splitPlainText(text);
      pieces.forEach(function (piece) {
        rawChunks.push({ text: piece, page: page });
      });
    });
    return rawChunks;
  }

  function buildChunks(docId, name, kind, rawChunks) {
    var chunks = [];
    var truncatedChunks = false;
    (Array.isArray(rawChunks) ? rawChunks : []).forEach(function (raw) {
      if (!raw || !raw.text) return;
      if (chunks.length >= MAX_CHUNKS_PER_DOC) {
        truncatedChunks = true;
        return;
      }
      var text = normalizeDocumentText(raw.text).slice(0, MAX_CHUNK_CHARS);
      if (!text) return;
      var page = kind === 'pdf' ? Math.max(1, Math.floor(Number(raw.page) || 1)) : null;
      var lineStart = kind === 'pdf' ? null : Math.max(1, Math.floor(Number(raw.lineStart) || 1));
      var lineEnd = kind === 'pdf' ? null : Math.max(lineStart, Math.floor(Number(raw.lineEnd) || lineStart));
      var location = locationFor(kind, page, lineStart, lineEnd);
      chunks.push({
        id: docId + '-c' + (chunks.length + 1),
        index: chunks.length,
        text: text,
        page: page,
        lineStart: lineStart,
        lineEnd: lineEnd,
        location: location,
        label: citationLabelText(name, location),
        chars: text.length,
      });
    });
    return { chunks: chunks, truncatedChunks: truncatedChunks };
  }

  function buildDocument(raw, existingIds) {
    if (!raw || typeof raw !== 'object') return null;
    var name = sanitizeName(raw.name);
    if (!name) return null;
    var kind = KIND_BY_EXTENSION[String(raw.kind || '').toLowerCase()] || kindForName(name);
    kind = KIND_BY_EXTENSION[kind] || kind;
    var taken = idSet(existingIds);
    var docId = typeof raw.id === 'string' && DOC_ID_RE.test(raw.id) && !taken[raw.id] ? raw.id : newDocId(existingIds);
    var scope = raw.scope === 'chat' ? 'chat' : 'shelf';
    var chatId = scope === 'chat' && typeof raw.chatId === 'string' && CHAT_ID_RE.test(raw.chatId) ? raw.chatId : null;
    if (scope === 'chat' && !chatId) scope = 'shelf';
    var rawChunks;
    if (kind === 'pdf') {
      rawChunks = chunkPdfPages(raw.pages, name);
    } else {
      rawChunks = chunkLines(raw.text);
    }
    var built = buildChunks(docId, name, kind, rawChunks);
    if (!built.chunks.length) return null;
    var totalChars = 0;
    built.chunks.forEach(function (chunk) {
      totalChars += chunk.chars;
    });
    var reportedChars = Number.isFinite(Number(raw.chars)) ? Math.max(0, Math.floor(Number(raw.chars))) : totalChars;
    if (reportedChars > MAX_DOC_CHARS) reportedChars = MAX_DOC_CHARS;
    var pages = Array.isArray(raw.pages) ? raw.pages.filter(function (item) { return item && typeof item === 'object'; }).length : 0;
    var stamp = typeof raw.addedAt === 'string' && raw.addedAt ? raw.addedAt : nowIso();
    return {
      id: docId,
      scope: scope,
      chatId: chatId,
      name: name,
      extension: extensionOf(name),
      kind: kind,
      mime: cleanLine(raw.mime || '', 120),
      size: Math.max(0, Math.min(MAX_FILE_BYTES, Math.floor(Number(raw.size) || 0))),
      chars: reportedChars || totalChars,
      truncated: raw.truncated === true || built.truncatedChunks,
      pageCount: Math.max(1, Math.floor(Number(raw.pageCount) || pages || 1)),
      chunkCount: built.chunks.length,
      chunks: built.chunks,
      addedAt: stamp,
      updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : stamp,
    };
  }

  function normalizeChunk(raw, docId, docName, kind, fallbackIndex) {
    if (!raw || typeof raw !== 'object' || typeof raw.text !== 'string') return null;
    var text = normalizeDocumentText(raw.text).slice(0, MAX_CHUNK_CHARS);
    if (!text) return null;
    var page = kind === 'pdf' ? Math.max(1, Math.floor(Number(raw.page) || 1)) : null;
    var lineStart = kind === 'pdf' ? null : Math.max(1, Math.floor(Number(raw.lineStart) || 1));
    var lineEnd = kind === 'pdf' ? null : Math.max(lineStart, Math.floor(Number(raw.lineEnd) || lineStart));
    var location = locationFor(kind, page, lineStart, lineEnd);
    var id = typeof raw.id === 'string' && CHUNK_ID_RE.test(raw.id) ? raw.id : docId + '-c' + (fallbackIndex + 1);
    return {
      id: id,
      index: fallbackIndex,
      text: text,
      page: page,
      lineStart: lineStart,
      lineEnd: lineEnd,
      location: location,
      label: citationLabelText(docName, location),
      chars: text.length,
    };
  }

  function normalizeDocument(raw, existingIds) {
    if (!raw || typeof raw !== 'object') return null;
    var name = sanitizeName(raw.name);
    if (!name) return null;
    var kind = KIND_BY_EXTENSION[String(raw.kind || '').toLowerCase()] || kindForName(name);
    kind = KIND_BY_EXTENSION[kind] || kind;
    var taken = idSet(existingIds);
    var docId = typeof raw.id === 'string' && DOC_ID_RE.test(raw.id) && !taken[raw.id] ? raw.id : newDocId(existingIds);
    var scope = raw.scope === 'chat' ? 'chat' : 'shelf';
    var chatId = scope === 'chat' && typeof raw.chatId === 'string' && CHAT_ID_RE.test(raw.chatId) ? raw.chatId : null;
    if (scope === 'chat' && !chatId) scope = 'shelf';
    var chunks = [];
    var seenChunkIds = {};
    (Array.isArray(raw.chunks) ? raw.chunks : []).forEach(function (item) {
      if (chunks.length >= MAX_CHUNKS_PER_DOC) return;
      var chunk = normalizeChunk(item, docId, name, kind, chunks.length);
      if (!chunk) return;
      if (seenChunkIds[chunk.id]) chunk.id = docId + '-c' + (chunks.length + 1);
      seenChunkIds[chunk.id] = true;
      chunk.index = chunks.length;
      chunks.push(chunk);
    });
    if (!chunks.length) return null;
    var totalChars = 0;
    chunks.forEach(function (chunk) {
      totalChars += chunk.chars;
    });
    var reportedChars = Number.isFinite(Number(raw.chars)) ? Math.max(0, Math.floor(Number(raw.chars))) : totalChars;
    if (reportedChars > MAX_DOC_CHARS) reportedChars = MAX_DOC_CHARS;
    var stamp = typeof raw.addedAt === 'string' && raw.addedAt ? raw.addedAt : nowIso();
    return {
      id: docId,
      scope: scope,
      chatId: chatId,
      name: name,
      extension: extensionOf(name),
      kind: kind,
      mime: cleanLine(raw.mime || '', 120),
      size: Math.max(0, Math.min(MAX_FILE_BYTES, Math.floor(Number(raw.size) || 0))),
      chars: reportedChars || totalChars,
      truncated: raw.truncated === true || (Array.isArray(raw.chunks) && raw.chunks.length > MAX_CHUNKS_PER_DOC),
      pageCount: Math.max(1, Math.floor(Number(raw.pageCount) || 1)),
      chunkCount: chunks.length,
      chunks: chunks,
      addedAt: stamp,
      updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : stamp,
    };
  }

  function buildKnowledgeStore(documents) {
    var clean = [];
    var taken = {};
    var list = Array.isArray(documents) ? documents : [];
    list.slice(-MAX_TOTAL_DOCS).forEach(function (item) {
      var normalized = normalizeDocument(item, Object.keys(taken));
      if (!normalized) return;
      taken[normalized.id] = true;
      clean.push(normalized);
    });
    return { format: FORMAT, version: VERSION, documents: clean };
  }

  function parseKnowledgeStore(text) {
    var parsed;
    try {
      parsed = JSON.parse(String(text == null ? '' : text));
    } catch (error) {
      return { ok: false, documents: [], error: 'The saved knowledge.json file is not valid JSON.' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, documents: [], error: 'The saved knowledge.json file has an unknown shape.' };
    }
    if (parsed.format !== FORMAT || parsed.version !== VERSION || !Array.isArray(parsed.documents)) {
      return { ok: false, documents: [], error: 'The saved knowledge.json file is not a supported Proxima knowledge store.' };
    }
    var store = buildKnowledgeStore(parsed.documents);
    return { ok: true, documents: store.documents, error: '' };
  }

  function canStoreDocument(doc, documents, scope, chatId) {
    if (!doc) return { ok: false, error: 'No readable text was found in this document.' };
    var list = Array.isArray(documents) ? documents : [];
    if (list.length >= MAX_TOTAL_DOCS) {
      return { ok: false, error: 'Knowledge storage is full (' + MAX_TOTAL_DOCS + ' documents). Remove a document first.' };
    }
    var totalChars = list.reduce(function (sum, item) {
      return sum + (item && Number.isFinite(Number(item.chars)) ? Number(item.chars) : 0);
    }, 0);
    if (totalChars + doc.chars > MAX_STORED_CHARS) {
      return { ok: false, error: 'Knowledge storage is full (4,000,000 extracted characters). Remove a document first.' };
    }
    if (scope === 'shelf') {
      var shelfDocs = list.filter(function (item) {
        return item && item.scope === 'shelf';
      });
      if (shelfDocs.length >= MAX_SHELF_DOCS) {
        return { ok: false, error: 'The Knowledge Shelf holds up to ' + MAX_SHELF_DOCS + ' documents. Remove one first.' };
      }
      var shelfChars = shelfDocs.reduce(function (sum, item) {
        return sum + (Number.isFinite(Number(item.chars)) ? Number(item.chars) : 0);
      }, 0);
      if (shelfChars + doc.chars > MAX_SHELF_CHARS) {
        return { ok: false, error: 'The Knowledge Shelf is full (2,000,000 extracted characters). Remove a document first.' };
      }
    } else {
      var chatDocs = list.filter(function (item) {
        return item && item.scope === 'chat' && item.chatId === chatId;
      });
      if (chatDocs.length >= MAX_CHAT_DOCS) {
        return { ok: false, error: 'This chat holds up to ' + MAX_CHAT_DOCS + ' documents. Remove one first.' };
      }
    }
    return { ok: true, error: '' };
  }

  function tokenize(value) {
    var source = String(value == null ? '' : value);
    try {
      source = source.normalize('NFKC');
    } catch (error) {
      /* keep raw text */
    }
    source = source.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    var tokens = [];
    WORD_RE.lastIndex = 0;
    var match;
    while ((match = WORD_RE.exec(source))) {
      var token = match[0].toLowerCase();
      if (!token) continue;
      if (STOPWORDS[token]) continue;
      if (token.length < 2 && !/\d/.test(token)) continue;
      tokens.push(token);
    }
    return tokens;
  }

  function normalizePhrase(value) {
    return String(value == null ? '' : value)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  var chunkCache = new WeakMap();
  var docNameCache = new WeakMap();

  function chunkFeatures(chunk) {
    var cached = chunkCache.get(chunk);
    if (cached) return cached;
    var tokens = tokenize(chunk.text);
    var tf = Object.create(null);
    var length = 0;
    tokens.forEach(function (token) {
      tf[token] = (tf[token] || 0) + 1;
      length += 1;
    });
    var lower = String(chunk.text || '').toLowerCase();
    var phrase = '';
    try {
      phrase = normalizePhrase(chunk.text);
    } catch (error) {
      phrase = lower.replace(/[^a-z0-9]+/g, ' ').trim();
    }
    cached = { tf: tf, len: length, lower: lower, phrase: phrase };
    chunkCache.set(chunk, cached);
    return cached;
  }

  function nameFeatures(doc) {
    var cached = docNameCache.get(doc);
    if (cached) return cached;
    var tf = Object.create(null);
    tokenize(doc.name || '').forEach(function (token) {
      tf[token] = true;
    });
    docNameCache.set(doc, tf);
    return tf;
  }

  function retrieve(documents, query, options) {
    var opts = options || {};
    var topK = Math.max(1, Math.min(12, Math.floor(Number(opts.topK) || TOP_K)));
    var maxChars = Math.max(400, Math.floor(Number(opts.maxChars) || MAX_EVIDENCE_CHARS));
    var minScore = Number.isFinite(Number(opts.minScore)) ? Number(opts.minScore) : 0.05;
    var docs = (Array.isArray(documents) ? documents : []).filter(function (doc) {
      return doc && Array.isArray(doc.chunks) && doc.chunks.length;
    });
    var entries = [];
    var df = Object.create(null);
    var totalLen = 0;
    docs.forEach(function (doc) {
      doc.chunks.forEach(function (chunk) {
        if (!chunk || typeof chunk.text !== 'string' || !chunk.text.trim()) return;
        var features = chunkFeatures(chunk);
        entries.push({ doc: doc, chunk: chunk, features: features });
        totalLen += features.len;
        Object.keys(features.tf).forEach(function (term) {
          df[term] = (df[term] || 0) + 1;
        });
      });
    });
    var count = entries.length;
    if (!count) return [];
    var queryTokens = tokenize(query);
    if (!queryTokens.length) return [];
    var uniqueTerms = [];
    var seenTerms = Object.create(null);
    queryTokens.forEach(function (term) {
      if (!seenTerms[term]) {
        seenTerms[term] = true;
        uniqueTerms.push(term);
      }
    });
    var pairs = [];
    var seenPairs = Object.create(null);
    for (var i = 0; i + 1 < uniqueTerms.length; i += 1) {
      var pairKey = uniqueTerms[i] + '\u0000' + uniqueTerms[i + 1];
      if (!seenPairs[pairKey]) {
        seenPairs[pairKey] = true;
        pairs.push([uniqueTerms[i], uniqueTerms[i + 1]]);
      }
    }
    var avgdl = totalLen / count || 1;
    var k1 = 1.5;
    var b = 0.75;
    var queryLower = String(query == null ? '' : query).toLowerCase().replace(/\s+/g, ' ').trim();
    var queryPhrase = '';
    try {
      queryPhrase = normalizePhrase(query);
    } catch (error) {
      queryPhrase = queryLower.replace(/[^a-z0-9]+/g, ' ').trim();
    }
    var matches = [];
    entries.forEach(function (entry) {
      var features = entry.features;
      var nameTokens = nameFeatures(entry.doc);
      var score = 0;
      var matched = 0;
      uniqueTerms.forEach(function (term) {
        var tf = features.tf[term] || 0;
        if (!tf) return;
        var docFreq = df[term] || 0;
        var idf = Math.log(1 + (count - docFreq + 0.5) / (docFreq + 0.5));
        var denom = tf + k1 * (1 - b + b * (features.len / avgdl));
        score += idf * ((tf * (k1 + 1)) / denom);
        if (nameTokens[term]) score += idf * 0.45;
        matched += 1;
      });
      if (!matched) return;
      score += 0.35 * (matched / uniqueTerms.length);
      if (pairs.length) {
        var pairHits = 0;
        pairs.forEach(function (pair) {
          if (features.tf[pair[0]] && features.tf[pair[1]]) {
            pairHits += 1;
            if (features.phrase.indexOf(pair[0] + ' ' + pair[1]) !== -1 || features.lower.indexOf(pair[0] + ' ' + pair[1]) !== -1) {
              score += 0.3;
            }
          }
        });
        if (pairs.length) score += 0.25 * (pairHits / pairs.length);
      }
      if (queryPhrase.length >= 4 && features.phrase.indexOf(queryPhrase) !== -1) score += 2.5;
      if (score >= minScore) matches.push({ entry: entry, score: score });
    });
    matches.sort(function (a, bItem) {
      if (bItem.score !== a.score) return bItem.score - a.score;
      var docA = String(a.entry.doc.id || '');
      var docB = String(bItem.entry.doc.id || '');
      if (docA !== docB) return docA.localeCompare(docB);
      return (a.entry.chunk.index || 0) - (bItem.entry.chunk.index || 0);
    });
    var results = [];
    var usedChars = 0;
    var usedLabels = Object.create(null);
    var labelCounts = Object.create(null);
    for (var m = 0; m < matches.length && results.length < topK; m += 1) {
      var item = matches[m];
      var chunk = item.entry.chunk;
      var doc = item.entry.doc;
      if (results.length && usedChars + chunk.text.length > maxChars) break;
      var baseLabel = chunk.label || citationLabelText(doc.name, chunk.location);
      var label = baseLabel;
      if (usedLabels[label]) {
        var suffix = 2;
        while (usedLabels[baseLabel + ' (' + suffix + ')']) suffix += 1;
        label = baseLabel + ' (' + suffix + ')';
      }
      usedLabels[label] = true;
      labelCounts[label] = (labelCounts[label] || 0) + 1;
      results.push({
        docId: doc.id,
        chunkId: chunk.id,
        name: doc.name,
        location: chunk.location,
        label: label,
        kind: doc.kind,
        scope: doc.scope,
        chatId: doc.chatId || null,
        page: chunk.page == null ? null : chunk.page,
        lineStart: chunk.lineStart == null ? null : chunk.lineStart,
        lineEnd: chunk.lineEnd == null ? null : chunk.lineEnd,
        score: Math.round(item.score * 10000) / 10000,
        text: chunk.text,
      });
      usedChars += chunk.text.length;
    }
    return results;
  }

  function normalizeCitationLabel(value) {
    var text = String(value == null ? '' : value).trim();
    if (text.charAt(0) === '[' && text.charAt(text.length - 1) === ']') text = text.slice(1, -1);
    return text
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function splitCitations(text, sources) {
    var raw = String(text == null ? '' : text);
    var map = {};
    (Array.isArray(sources) ? sources : []).forEach(function (source) {
      if (!source || typeof source !== 'object') return;
      var label = typeof source.label === 'string' && source.label.trim()
        ? source.label.trim()
        : citationLabelText(source.name || 'source', source.location || 'document');
      var key = normalizeCitationLabel(label);
      if (key && !map[key]) map[key] = source;
    });
    var segments = [];
    var regex = /\[([^\[\]\n]{1,240})\]/g;
    var last = 0;
    var match;
    function pushText(value) {
      if (!value) return;
      var previous = segments[segments.length - 1];
      if (previous && previous.type === 'text') previous.text += value;
      else segments.push({ type: 'text', text: value });
    }
    while ((match = regex.exec(raw))) {
      var key = normalizeCitationLabel(match[1]);
      var source = map[key];
      if (!source) continue;
      if (match.index > last) pushText(raw.slice(last, match.index));
      var label = typeof source.label === 'string' && source.label.trim()
        ? source.label.trim()
        : match[1].trim();
      segments.push({ type: 'citation', text: '[' + label + ']', label: label, source: source });
      last = match.index + match[0].length;
    }
    if (last < raw.length) pushText(raw.slice(last));
    if (!segments.length) segments.push({ type: 'text', text: raw });
    return segments;
  }

  function sourceFromResult(result) {
    if (!result || typeof result !== 'object') return null;
    var name = sanitizeName(result.name);
    if (!name) return null;
    var location = cleanLine(result.location || 'document', 48) || 'document';
    return {
      docId: cleanLine(result.docId || result.doc_id || '', 100),
      chunkId: cleanLine(result.chunkId || result.chunk_id || '', 120),
      name: name,
      location: location,
      label: cleanLine(result.label || citationLabelText(name, location), 224),
      kind: cleanLine(result.kind || '', 24),
      page: Number.isFinite(Number(result.page)) && Number(result.page) > 0 ? Math.floor(Number(result.page)) : null,
      lineStart: Number.isFinite(Number(result.lineStart != null ? result.lineStart : result.line_start)) ? Math.max(1, Math.floor(Number(result.lineStart != null ? result.lineStart : result.line_start))) : null,
      lineEnd: Number.isFinite(Number(result.lineEnd != null ? result.lineEnd : result.line_end)) ? Math.max(1, Math.floor(Number(result.lineEnd != null ? result.lineEnd : result.line_end))) : null,
      score: Number.isFinite(Number(result.score)) ? Number(result.score) : null,
      text: String(result.text || '').slice(0, MAX_CHUNK_CHARS),
    };
  }

  function normalizeSource(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var name = sanitizeName(raw.name);
    if (!name) return null;
    var location = cleanLine(raw.location || 'document', 48) || 'document';
    var text = cleanText(raw.text == null ? '' : raw.text, MAX_CHUNK_CHARS).trim();
    return {
      docId: cleanLine(raw.docId || raw.doc_id || '', 100),
      chunkId: cleanLine(raw.chunkId || raw.chunk_id || '', 120),
      name: name,
      location: location,
      label: cleanLine(raw.label || citationLabelText(name, location), 224),
      kind: cleanLine(raw.kind || '', 24),
      page: Number.isFinite(Number(raw.page)) && Number(raw.page) > 0 ? Math.floor(Number(raw.page)) : null,
      lineStart: Number.isFinite(Number(raw.lineStart != null ? raw.lineStart : raw.line_start)) ? Math.max(1, Math.floor(Number(raw.lineStart != null ? raw.lineStart : raw.line_start))) : null,
      lineEnd: Number.isFinite(Number(raw.lineEnd != null ? raw.lineEnd : raw.line_end)) ? Math.max(1, Math.floor(Number(raw.lineEnd != null ? raw.lineEnd : raw.line_end))) : null,
      score: Number.isFinite(Number(raw.score)) ? Number(raw.score) : null,
      text: text,
    };
  }

  function normalizeSources(list) {
    return (Array.isArray(list) ? list : [])
      .map(normalizeSource)
      .filter(Boolean)
      .slice(0, MAX_SOURCES);
  }

  return {
    FORMAT: FORMAT,
    VERSION: VERSION,
    MAX_FILE_BYTES: MAX_FILE_BYTES,
    MAX_DOC_CHARS: MAX_DOC_CHARS,
    MAX_SHELF_DOCS: MAX_SHELF_DOCS,
    MAX_CHAT_DOCS: MAX_CHAT_DOCS,
    MAX_TOTAL_DOCS: MAX_TOTAL_DOCS,
    MAX_SHELF_CHARS: MAX_SHELF_CHARS,
    MAX_STORED_CHARS: MAX_STORED_CHARS,
    CHUNK_TARGET: CHUNK_TARGET,
    CHUNK_MAX: CHUNK_MAX,
    CHUNK_OVERLAP: CHUNK_OVERLAP,
    MAX_CHUNK_CHARS: MAX_CHUNK_CHARS,
    MAX_CHUNKS_PER_DOC: MAX_CHUNKS_PER_DOC,
    TOP_K: TOP_K,
    MAX_EVIDENCE_CHARS: MAX_EVIDENCE_CHARS,
    MAX_SOURCES: MAX_SOURCES,
    SUPPORTED_EXTENSIONS: SUPPORTED_EXTENSIONS,
    KIND_BY_EXTENSION: KIND_BY_EXTENSION,
    sanitizeName: sanitizeName,
    extensionOf: extensionOf,
    isSupportedFile: isSupportedFile,
    kindForName: kindForName,
    fileKind: fileKind,
    formatBytes: formatBytes,
    citationLabelText: citationLabelText,
    normalizeDocumentText: normalizeDocumentText,
    splitPlainText: splitPlainText,
    chunkLines: chunkLines,
    buildDocument: buildDocument,
    normalizeDocument: normalizeDocument,
    buildKnowledgeStore: buildKnowledgeStore,
    parseKnowledgeStore: parseKnowledgeStore,
    canStoreDocument: canStoreDocument,
    tokenize: tokenize,
    retrieve: retrieve,
    splitCitations: splitCitations,
    sourceFromResult: sourceFromResult,
    normalizeSources: normalizeSources,
  };
});
