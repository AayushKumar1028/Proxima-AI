(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root);
  } else {
    root.ProximaMissionReview = factory(root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var FORMAT_VERSION = 1;
  var REVIEW_TITLE = 'Mission Review & Diff Gate';
  var MAX_TIMELINE = 200;

  /* ---- Small helpers ------------------------------------------------------ */

  function cleanText(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function clip(value, max) {
    var text = String(value == null ? '' : value);
    var limit = Number(max) > 0 ? Number(max) : 240;
    return text.length > limit ? text.slice(0, limit - 1).trimEnd() + '…' : text;
  }

  function formatBytes(bytes) {
    var size = Number(bytes || 0);
    if (!isFinite(size) || size <= 0) return '';
    if (size < 1024) return size + ' B';
    if (size < 1024 * 1024) return (size / 1024).toFixed(size < 10 * 1024 ? 1 : 0) + ' KB';
    return (size / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function formatDuration(ms) {
    var totalSeconds = Math.max(0, Math.round(Number(ms || 0) / 1000));
    var seconds = totalSeconds % 60;
    var minutes = Math.floor(totalSeconds / 60) % 60;
    var hours = Math.floor(totalSeconds / 3600);
    function pad(value) { return value < 10 ? '0' + value : String(value); }
    if (hours > 0) return hours + ':' + pad(minutes) + ':' + pad(seconds);
    return pad(minutes) + ':' + pad(seconds);
  }

  function formatOffset(ms) {
    var totalSeconds = Math.max(0, Math.round(Number(ms || 0) / 1000));
    var seconds = totalSeconds % 60;
    var minutes = Math.floor(totalSeconds / 60);
    return '+' + (minutes < 10 ? '0' : '') + minutes + ':' + (seconds < 10 ? '0' : '') + seconds;
  }

  function extensionOf(name) {
    var match = /\.[A-Za-z0-9]+$/.exec(String(name || ''));
    return match ? match[0].toLowerCase() : '';
  }

  function baseName(name) {
    var value = String(name || '').replace(/\\/g, '/').split('/').pop();
    return cleanText(value) || 'artifact';
  }

  function displayName(name) {
    var value = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '');
    var parts = value.split('/').filter(function (part) { return part && part !== '.' && part !== '..'; });
    return cleanText(parts.join('/')) || 'artifact';
  }

  function toolName(toolId) {
    var map = { cad: 'CAD / OpenSCAD', code: 'Code / Repo', pptx: 'Slides / PPTX', docs: 'Docs', web: 'Web', mission: 'Mission' };
    return map[toolId] || cleanText(toolId) || 'Mission';
  }

  function toolCommand(toolId) {
    var map = { cad: '/cad', code: '/chat', pptx: '/pptx', docs: '/chat', web: '/web' };
    return map[toolId] || '/mission';
  }

  /* ---- Artifact classification and built output --------------------------- */

  var CODE_EXTENSIONS = ['.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.sh', '.rs', '.go', '.java', '.c', '.cpp', '.h', '.cs', '.rb', '.php', '.sql', '.yaml', '.yml', '.css'];
  var DOC_EXTENSIONS = ['.md', '.markdown', '.txt', '.pdf', '.docx', '.rtf', '.csv'];

  function classifyArtifact(artifact) {
    var name = String((artifact && artifact.name) || '');
    var ext = extensionOf(name);
    var mime = String((artifact && artifact.mime) || '').toLowerCase();
    var tool = String((artifact && artifact.tool) || '').toLowerCase();
    if (ext === '.stl' || mime.indexOf('model/stl') !== -1) {
      return { kind: 'stl', kindLabel: '3D model', badge: 'STL', previewLabel: 'Open 3D preview', previewable: true };
    }
    if (ext === '.pptx' || mime.indexOf('presentationml') !== -1) {
      return { kind: 'pptx', kindLabel: 'Slide deck', badge: 'PPTX', previewLabel: 'Open deck', previewable: true };
    }
    if (ext === '.html' || ext === '.htm' || mime.indexOf('text/html') !== -1) {
      return { kind: 'web', kindLabel: 'Generated website', badge: 'WEB', previewLabel: 'Preview website', previewable: true };
    }
    if (ext === '.scad') {
      return { kind: 'code', kindLabel: 'OpenSCAD source', badge: 'SCAD', previewLabel: 'View code', previewable: true };
    }
    if (CODE_EXTENSIONS.indexOf(ext) !== -1) {
      return { kind: 'code', kindLabel: 'Code file', badge: 'CODE', previewLabel: 'View code', previewable: true };
    }
    if (DOC_EXTENSIONS.indexOf(ext) !== -1) {
      return { kind: 'document', kindLabel: 'Document', badge: 'DOC', previewLabel: 'View document', previewable: true };
    }
    if (tool === 'web' && !ext) {
      return { kind: 'web', kindLabel: 'Generated website', badge: 'WEB', previewLabel: 'Preview website', previewable: true };
    }
    return { kind: 'file', kindLabel: 'File', badge: 'FILE', previewLabel: 'View details', previewable: false };
  }

  function parseDeckSlides(text) {
    var source = String(text || '').replace(/\r\n?/g, '\n');
    if (!source.trim()) return [];
    var slides = [];
    var lines = source.split('\n');
    var current = null;
    function pushCurrent() {
      if (!current) return;
      var body = cleanText(current.body);
      if (!current.title && !slides.length && /^(?:built|created|generated|made|here(?:'s| is)|deck)\b/i.test(body)) {
        current = null;
        return;
      }
      if (current.title || body) slides.push({ title: cleanText(current.title) || 'Slide ' + (slides.length + 1), body: body });
      current = null;
    }
    lines.forEach(function (line) {
      var trimmed = line.trim();
      if (/^#{1,4}\s+\S/.test(trimmed)) {
        pushCurrent();
        current = { title: trimmed.replace(/^#{1,4}\s+/, ''), body: '' };
        return;
      }
      var slideMatch = /^(?:[-*]\s*)?(?:slide|section)\s*(\d+)\s*[:.)-]?\s*(.*)$/i.exec(trimmed);
      if (slideMatch) {
        pushCurrent();
        current = { title: slideMatch[2] || ('Slide ' + slideMatch[1]), body: '' };
        return;
      }
      if (/^---+$/.test(trimmed)) {
        pushCurrent();
        return;
      }
      if (!trimmed) return;
      if (!current) current = { title: '', body: '' };
      current.body += (current.body ? ' ' : '') + trimmed.replace(/^[-*]\s+/, '');
    });
    pushCurrent();
    if (slides.length <= 1) {
      var numbered = [];
      lines.forEach(function (line) {
        var match = /^\s*(?:slide|section)\s*(\d+)\b/i.exec(line);
        if (match) numbered.push({ title: cleanText(line.replace(/^\s*[-*]?\s*/, '')), body: '' });
      });
      if (numbered.length > 1) return numbered;
    }
    return slides.slice(0, 16);
  }

  function codeFenceFiles(output) {
    var text = String((output && output.text) || '').replace(/\r\n?/g, '\n');
    if (!text || text.indexOf('```') === -1) return [];
    var lines = text.split('\n');
    var files = [];
    var i = 0;
    while (i < lines.length) {
      var fence = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i]);
      if (!fence) { i += 1; continue; }
      var marker = fence[1].charAt(0);
      var len = fence[1].length;
      var lang = cleanText(fence[2]).split(/\s+/)[0].toLowerCase();
      var heading = '';
      for (var back = i - 1; back >= Math.max(0, i - 3); back -= 1) {
        var headingMatch = /^(?:#{1,6}\s+|(?:file|path)\s*[:\-]\s*)(.+)$/i.exec(lines[back].trim());
        if (headingMatch) { heading = cleanText(headingMatch[1]).replace(/`/g, ''); break; }
      }
      i += 1;
      var code = [];
      while (i < lines.length) {
        var close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
        if (close && close[1].charAt(0) === marker && close[1].length >= len) { i += 1; break; }
        code.push(lines[i]);
        i += 1;
      }
      var body = code.join('\n').trim();
      if (body.length < 12) continue;
      var ext = lang === 'python' || lang === 'py' ? '.py' : lang === 'html' ? '.html' : lang === 'scad' ? '.scad' : lang === 'javascript' || lang === 'js' ? '.js' : lang === 'typescript' || lang === 'ts' ? '.ts' : lang === 'markdown' || lang === 'md' ? '.md' : '.txt';
      files.push({ name: displayName(heading) || ('code-' + (files.length + 1) + ext), code: body });
    }
    return files;
  }

  function collectBuiltItems(mission) {
    var items = [];
    var seen = {};
    var outputs = Array.isArray(mission && mission.outputs) ? mission.outputs : [];
    var artifacts = Array.isArray(mission && mission.artifacts) ? mission.artifacts : [];

    function outputForArtifact(artifact) {
      var name = baseName(artifact.name);
      for (var i = outputs.length - 1; i >= 0; i -= 1) {
        var output = outputs[i] || {};
        var list = Array.isArray(output.artifacts) ? output.artifacts : [];
        for (var j = 0; j < list.length; j += 1) {
          if (baseName(list[j] && list[j].name) === name) return output;
        }
      }
      if (artifact.tool) {
        for (var k = outputs.length - 1; k >= 0; k -= 1) {
          if (outputs[k] && outputs[k].tool === artifact.tool) return outputs[k];
        }
      }
      return null;
    }

    function addItem(artifact, output) {
      if (!artifact) return;
      var name = displayName(artifact.name);
      var key = (artifact.url || '') + '|' + name.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      var kindInfo = classifyArtifact(artifact);
      var item = {
        id: 'built-' + (items.length + 1),
        name: name,
        url: artifact.url || '',
        mime: artifact.mime || '',
        size: Number(artifact.size || 0),
        tool: artifact.tool || (output && output.tool) || '',
        toolLabel: toolName(artifact.tool || (output && output.tool) || ''),
        stage: artifact.stage || (output && output.stage) || 'build',
        kind: kindInfo.kind,
        kindLabel: kindInfo.kindLabel,
        badge: kindInfo.badge,
        previewLabel: kindInfo.previewLabel,
        previewable: kindInfo.previewable,
        code: '',
        outputText: output && output.text ? String(output.text) : '',
        slides: []
      };
      if (kindsNeedCode(item.kind) && output && output.text) {
        var fences = codeFenceFiles(output);
        var wanted = baseName(name).toLowerCase();
        var matched = null;
        for (var f = 0; f < fences.length; f += 1) {
          if (baseName(fences[f].name).toLowerCase() === wanted) { matched = fences[f]; break; }
        }
        if (!matched && fences.length === 1) matched = fences[0];
        if (matched) item.code = matched.code;
        if (!item.code && (item.kind === 'web' || item.kind === 'document') && output.text) item.code = String(output.text).trim();
      }
      if (item.kind === 'pptx') {
        item.outputText = output && output.text ? String(output.text) : '';
        item.slides = parseDeckSlides(item.outputText);
        var countMatch = /\b(\d+)[- ]slide\b/i.exec(item.outputText);
        if (countMatch) item.slideCount = Number(countMatch[1]);
      }
      items.push(item);
    }

    artifacts.forEach(function (artifact) {
      if (!artifact || !artifact.name) return;
      addItem(artifact, outputForArtifact(artifact));
    });

    outputs.forEach(function (output, outputIndex) {
      if (!output || output.error) return;
      var text = String(output.text || '');
      if (!text.trim()) return;
      var hasArtifacts = Array.isArray(output.artifacts) && output.artifacts.length > 0;
      var fences = codeFenceFiles(output);
      if (fences.length) {
        fences.forEach(function (file, index) {
          var already = items.some(function (item) {
            return item.name.toLowerCase() === file.name.toLowerCase() || baseName(item.name).toLowerCase() === baseName(file.name).toLowerCase();
          });
          if (already) return;
          addItem({ name: file.name, mime: file.name.toLowerCase().endsWith('.html') ? 'text/html' : 'text/plain', tool: output.tool, stage: output.stage, url: '' }, output);
          var added = items[items.length - 1];
          if (added && !added.code) added.code = file.code;
          if (added && file.name.toLowerCase().endsWith('.html')) {
            added.kind = 'web'; added.kindLabel = 'Generated website'; added.badge = 'WEB'; added.previewLabel = 'Preview website'; added.previewable = true;
          }
        });
      }
      if (!hasArtifacts && output.tool === 'web' && /<!doctype\s+html|<html[\s>]|<body[\s>]|<main[\s>]/i.test(text)) {
        var hasHtml = items.some(function (item) { return item.kind === 'web'; });
        if (!hasHtml) {
          var htmlKey = 'synthetic|web|' + outputIndex;
          if (!seen[htmlKey]) {
            seen[htmlKey] = true;
            items.push({
              id: 'built-' + (items.length + 1),
              name: 'index.html', url: '', mime: 'text/html', size: text.length,
              tool: output.tool || 'web', toolLabel: toolName(output.tool || 'web'), stage: output.stage || 'build',
              kind: 'web', kindLabel: 'Generated website', badge: 'WEB', previewLabel: 'Preview website', previewable: true,
              code: text.trim(), outputText: text, slides: []
            });
          }
        }
      }
      if (!hasArtifacts && output.tool === 'pptx') {
        var slides = parseDeckSlides(text);
        var hasDeck = items.some(function (item) { return item.kind === 'pptx'; });
        if (!hasDeck && slides.length) {
          var deckKey = 'synthetic|pptx|' + outputIndex;
          if (!seen[deckKey]) {
            seen[deckKey] = true;
            var countMatch = /\b(\d+)[- ]slide\b/i.exec(text);
            items.push({
              id: 'built-' + (items.length + 1),
              name: 'mission-deck.pptx', url: '', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 0,
              tool: output.tool || 'pptx', toolLabel: toolName(output.tool || 'pptx'), stage: output.stage || 'build',
              kind: 'pptx', kindLabel: 'Slide deck', badge: 'PPTX', previewLabel: 'Open deck', previewable: true,
              code: '', outputText: text, slides: slides, slideCount: countMatch ? Number(countMatch[1]) : slides.length
            });
          }
        }
      }
    });

    return items;
  }

  function kindsNeedCode(kind) {
    return kind === 'web' || kind === 'code' || kind === 'document';
  }

  /* ---- Warnings, fixed errors, timeline, time ----------------------------- */

  var WARNING_LINE_RE = /\b(?:warning|warnings|warn)\b|\bthin[- ]wall|\boverhang|\bnon[- ]manifold|\bnot watertight|\bopen mesh|\bprintability|\bbridging\b/i;

  function extractOpenWarnings(mission) {
    var warnings = [];
    var seen = {};
    function add(type, label, detail, source) {
      var text = cleanText(detail);
      if (!text) return;
      var key = text.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      warnings.push({ type: type, label: label, detail: clip(text, 220), source: cleanText(source) });
    }

    var unresolved = Array.isArray(mission && mission.unresolvedIssues) ? mission.unresolvedIssues : [];
    unresolved.forEach(function (issue) { add('open-issue', 'Open issue', issue, 'Self-test'); });

    var finalChecks = Array.isArray(mission && mission.testResults) ? mission.testResults : [];
    finalChecks.forEach(function (check) {
      if (!check || check.passed) return;
      add('failed-test', 'Failed check', check.name + ': ' + (check.detail || 'Check did not pass.'), 'Self-test');
    });

    var outputs = Array.isArray(mission && mission.outputs) ? mission.outputs : [];
    var latestByTool = {};
    outputs.forEach(function (output) {
      if (!output || output.error) return;
      latestByTool[output.tool || 'mission'] = output;
    });
    Object.keys(latestByTool).forEach(function (key) {
      var output = latestByTool[key];
      var source = toolName(output.tool || '') + (output.stage === 'fix' ? ' · repair' : '');
      var text = String(output.text || '');
      text.split(/\r?\n/).forEach(function (line) {
        var clean = cleanText(line.replace(/^[\s>*#-]+/, ''));
        if (!clean || clean.length < 8 || !WARNING_LINE_RE.test(clean)) return;
        if (/(?:^|[.:;]\s*)(?:no|zero|0)\s+(?:[a-z-]+\s+){0,3}warnings?\b/i.test(clean) || /\bwarnings?\b\s*[:=-]?\s*(?:none|0|zero)\b(?!\.\d)/i.test(clean)) return;
        var isCad = output.tool === 'cad' || /printab|manifold|watertight|thin[- ]wall|overhang|open mesh|bridging/i.test(clean);
        add(isCad ? 'printability' : 'warning', isCad ? 'OpenSCAD printability warning' : 'Open warning', clean, source);
      });
    });

    var artifacts = Array.isArray(mission && mission.artifacts) ? mission.artifacts : [];
    var names = artifacts.map(function (item) { return String((item && item.name) || '').toLowerCase(); });
    var tools = Array.isArray(mission && mission.plan && mission.plan.targets) ? mission.plan.targets : [];
    if (tools.indexOf('cad') !== -1 && names.some(function (name) { return name.endsWith('.scad'); }) && !names.some(function (name) { return name.endsWith('.stl'); })) {
      add('printability', 'OpenSCAD printability warning', 'OpenSCAD source has no compiled STL yet — printability is unverified.', 'CAD / OpenSCAD');
    }
    return warnings;
  }

  function extractFixedErrors(mission) {
    var fixed = [];
    var seen = {};
    function add(label, detail) {
      var text = cleanText(detail);
      var key = (label + '|' + text).toLowerCase();
      if (seen[key] || !text) return;
      seen[key] = true;
      fixed.push({ label: cleanText(label), detail: clip(text, 220) });
    }
    var history = Array.isArray(mission && mission.testHistory) ? mission.testHistory : [];
    var failedByName = {};
    history.forEach(function (round, roundIndex) {
      var checks = Array.isArray(round && round.checks) ? round.checks : [];
      checks.forEach(function (check) {
        if (!check || !check.name) return;
        var name = String(check.name);
        if (check.passed) {
          if (failedByName[name]) add('Fixed: ' + name, check.detail || 'Passed after repair.');
        } else {
          failedByName[name] = true;
        }
      });
      if (roundIndex > 0 && !checks.length) return;
    });
    outputsFixed(mission, add);
    var unresolved = Array.isArray(mission && mission.unresolvedIssues) ? mission.unresolvedIssues : [];
    var finalChecks = Array.isArray(mission && mission.testResults) ? mission.testResults : [];
    var allPass = finalChecks.length > 0 && finalChecks.every(function (check) { return check && check.passed; });
    if (!fixed.length && mission && mission.fixAttempts > 0 && allPass && !unresolved.length) {
      add('Repairs applied', 'Self-test failures cleared after ' + mission.fixAttempts + ' repair attempt' + (mission.fixAttempts === 1 ? '' : 's') + '.');
    }
    return fixed;
  }

  function outputsFixed(mission, add) {
    var outputs = Array.isArray(mission && mission.outputs) ? mission.outputs : [];
    var failed = {};
    outputs.forEach(function (output) {
      if (!output) return;
      var tool = output.tool || 'mission';
      if (output.error) {
        failed[tool] = output.error;
      } else if (failed[tool] && output.stage === 'fix' && !output.error) {
        add('Build error resolved', failed[tool]);
        delete failed[tool];
      }
    });
  }

  function timelineEventFromLog(log, index, mission) {
    var kind = log.kind || 'info';
    var text = String(log.text || '');
    if (kind === 'test') {
      var pass = /^PASS\b/i.test(text);
      return {
        at: log.at, kind: 'test', status: pass ? 'passed' : 'failed',
        label: pass ? 'Test passed' : 'Test failed',
        detail: text.replace(/^(?:PASS|FAIL)\s*/i, '')
      };
    }
    if (kind === 'command') return { at: log.at, kind: 'command', label: 'Command', detail: text };
    if (kind === 'file') return { at: log.at, kind: 'file', status: 'created', label: 'File', detail: text };
    if (kind === 'safety') return { at: log.at, kind: 'safety', label: 'Pilot safety', detail: text };
    if (kind === 'error') return { at: log.at, kind: 'error', status: 'failed', label: 'Error', detail: text };
    if (kind === 'review') return { at: log.at, kind: 'review', label: 'Review gate', detail: text };
    if (kind === 'mission') return { at: log.at, kind: 'mission', label: 'Mission accepted', detail: text };
    if (kind === 'fix') return { at: log.at, kind: 'fix', label: 'Repair', detail: text };
    if (kind === 'test') return { at: log.at, kind: 'test', detail: text };
    if (kind === 'persona') return { at: log.at, kind: 'note', label: 'Proxima', detail: text };
    return { at: log.at, kind: 'step', label: kind === 'plan' ? 'Plan' : kind === 'build' ? 'Build' : 'Step', detail: text };
  }

  function buildTimeline(mission) {
    var startedAt = Number(mission && mission.startedAt) || 0;
    var events = [];
    var seen = {};
    function add(event) {
      if (!event) return;
      var kind = event.kind || 'step';
      var label = cleanText(event.label || '');
      var detail = cleanText(event.detail || '');
      if (!label && !detail && !event.command && !event.file) return;
      var key = [kind, label, detail, event.command || '', event.file || '', event.status || ''].join('|').toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      var at = Number(event.at);
      if (!isFinite(at)) at = startedAt + events.length * 1000;
      events.push({
        at: at,
        offsetMs: Math.max(0, at - startedAt),
        offsetLabel: formatOffset(at - startedAt),
        kind: kind,
        label: label || kind,
        detail: detail,
        status: event.status || '',
        command: cleanText(event.command || ''),
        file: cleanText(event.file || ''),
        tool: cleanText(event.tool || ''),
        stage: cleanText(event.stage || '')
      });
    }

    var explicit = Array.isArray(mission && mission.timeline) ? mission.timeline : [];
    if (explicit.length) {
      explicit.slice(0, MAX_TIMELINE).forEach(add);
    } else {
      var logs = Array.isArray(mission && mission.logs) ? mission.logs : [];
      logs.forEach(function (log, index) { add(timelineEventFromLog(log || {}, index, mission)); });
      var outputs = Array.isArray(mission && mission.outputs) ? mission.outputs : [];
      outputs.forEach(function (output) {
        if (!output) return;
        var artifacts = Array.isArray(output.artifacts) ? output.artifacts : [];
        if (artifacts.length) {
          artifacts.forEach(function (artifact) {
            if (!artifact || !artifact.name) return;
            add({
              at: output.createdAt, kind: 'file', status: output.stage === 'fix' ? 'edited' : 'created',
              label: output.stage === 'fix' ? 'Edited file' : 'Created file',
              detail: baseName(artifact.name), file: baseName(artifact.name), tool: output.tool
            });
          });
        } else if (!output.error) {
          add({ at: output.createdAt, kind: 'command', label: 'Ran command', detail: toolCommand(output.tool) + ' · ' + toolName(output.tool), command: toolCommand(output.tool), tool: output.tool, stage: output.stage });
        }
      });
      var checks = Array.isArray(mission && mission.testResults) ? mission.testResults : [];
      checks.forEach(function (check) {
        if (!check) return;
        add({ at: mission.finishedAt || mission.startedAt, kind: 'test', status: check.passed ? 'passed' : 'failed', label: check.passed ? 'Test passed' : 'Test failed', detail: check.name + ' — ' + (check.detail || ''), tool: check.tool });
      });
    }
    events.sort(function (left, right) { return left.at - right.at; });
    return events.slice(-MAX_TIMELINE);
  }

  function buildTimeSummary(mission) {
    var startedAt = Number(mission && mission.startedAt) || 0;
    var finishedAt = Number(mission && mission.finishedAt) || 0;
    var elapsedMs = Number(mission && mission.elapsedMs);
    if (!isFinite(elapsedMs) || elapsedMs <= 0) elapsedMs = finishedAt && startedAt ? Math.max(0, finishedAt - startedAt) : 0;
    var budgetMinutes = Number(mission && mission.budgetMinutes);
    if (!isFinite(budgetMinutes) || budgetMinutes <= 0) budgetMinutes = 30;
    var budgetMs = budgetMinutes * 60 * 1000;
    var remainingMs = Math.max(0, budgetMs - elapsedMs);
    var overByMs = Math.max(0, elapsedMs - budgetMs);
    var percent = budgetMs ? Math.min(999, Math.round((elapsedMs / budgetMs) * 100)) : 0;
    var overBudget = elapsedMs > budgetMs;
    var elapsedLabel = formatDuration(elapsedMs);
    var budgetLabel = budgetMinutes + ' min';
    var remainingLabel = overBudget ? '+' + formatDuration(overByMs) + ' over' : formatDuration(remainingMs) + ' left';
    var summary = elapsedLabel + ' elapsed · ' + budgetLabel + ' budget · ' + (overBudget ? formatDuration(overByMs) + ' over budget' : formatDuration(remainingMs) + ' left');
    return {
      elapsedMs: elapsedMs,
      budgetMinutes: budgetMinutes,
      budgetMs: budgetMs,
      remainingMs: remainingMs,
      overByMs: overByMs,
      overBudget: overBudget,
      percentUsed: Math.max(0, percent),
      elapsedLabel: elapsedLabel,
      budgetLabel: budgetLabel,
      remainingLabel: remainingLabel,
      summary: summary
    };
  }

  /* ---- Revision and revert helpers ---------------------------------------- */

  function buildRevisionRequest(mission, notes) {
    var cleanNotes = cleanText(notes);
    if (!mission || !cleanNotes) return null;
    var goal = cleanText(mission.goal) || 'Mission revision';
    var baseSpec = cleanText(mission.spec) || goal;
    var spec = baseSpec + '\n\nRevision notes from reviewer:\n' + cleanNotes;
    return {
      goal: goal,
      spec: spec,
      triggerText: 'Revise: ' + cleanNotes,
      brief: goal + '\n\nRevision notes: ' + cleanNotes,
      budgetMinutes: Number(mission.budgetMinutes) || 30,
      allowedTools: Array.isArray(mission.allowedTools) ? mission.allowedTools.slice() : [],
      safetyLevel: mission.safetyLevel || 'assist',
      revisionOf: mission.id || null,
      revisionNotes: cleanNotes
    };
  }

  function revertMission(mission, options) {
    if (!mission) return null;
    options = options || {};
    var now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    if (mission.status === 'running') return mission;
    mission.status = 'reverted';
    mission.reverted = true;
    mission.revertedAt = now;
    var revertedJobIds = [];
    (Array.isArray(mission.outputs) ? mission.outputs : []).forEach(function (output) {
      if (output && output.jobId && revertedJobIds.indexOf(output.jobId) === -1) revertedJobIds.push(output.jobId);
    });
    if (Array.isArray(mission.revertedJobIds)) {
      mission.revertedJobIds.forEach(function (jobId) { if (jobId && revertedJobIds.indexOf(jobId) === -1) revertedJobIds.push(jobId); });
    }
    mission.revertedJobIds = revertedJobIds;
    mission.revertedCounts = {
      artifacts: Array.isArray(mission.artifacts) ? mission.artifacts.length : 0,
      outputs: Array.isArray(mission.outputs) ? mission.outputs.length : 0
    };
    if (mission.package) {
      mission.package.status = 'reverted';
      if (mission.package.reviewGate) mission.package.reviewGate.status = 'reverted';
    }
    mission.review = mission.review || {};
    mission.review.ready = false;
    mission.review.revertedAt = now;
    mission.artifacts = [];
    mission.outputs = [];
    mission.artifactLog = [];
    if (Array.isArray(mission.timeline)) {
      mission.timeline.push({ at: now, kind: 'review', status: 'reverted', label: 'Changes reverted', detail: 'Generated outputs and artifacts were removed.' });
    }
    if (Array.isArray(mission.logs)) {
      mission.logs.push({ at: now, kind: 'review', text: 'Changes reverted; mission outputs and artifacts were removed.' });
    }
    return mission;
  }

  /* ---- Review model ------------------------------------------------------- */

  function buildReviewModel(mission, options) {
    mission = mission || {};
    var status = mission.status || 'awaiting_review';
    var statusLabel = status === 'completed' ? 'Accepted & kept' : status === 'reverted' ? 'Reverted' : status === 'running' ? 'Running' : 'Ready for review';
    var built = collectBuiltItems(mission);
    var warnings = extractOpenWarnings(mission);
    var fixed = extractFixedErrors(mission);
    var timeline = buildTimeline(mission);
    var time = buildTimeSummary(mission);
    return {
      version: FORMAT_VERSION,
      title: REVIEW_TITLE,
      missionId: mission.id || '',
      goal: cleanText(mission.goal) || 'Untitled mission',
      revisionOf: mission.revisionOf || null,
      revisionNotes: mission.revisionNotes || '',
      status: status,
      statusLabel: statusLabel,
      canAccept: status === 'awaiting_review',
      built: built,
      timeline: timeline,
      errorsFixed: fixed,
      openWarnings: warnings,
      time: time,
      summary: cleanText(mission.review && mission.review.summary) || '',
      packageReady: Boolean(mission.package),
      options: options || {}
    };
  }

  /* ---- DOM controller ----------------------------------------------------- */

  var KIND_LABELS = {
    mission: 'Mission', command: 'Command', file: 'File', test: 'Test', step: 'Step',
    plan: 'Plan', fix: 'Repair', review: 'Review', error: 'Error', safety: 'Pilot safety', note: 'Note'
  };

  function initMissionReviewPanel(options) {
    options = options || {};
    var win = options.window || (typeof window !== 'undefined' ? window : root);
    var doc = options.document || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    function byId(id) { return doc.getElementById(id); }
    var els = {
      screen: byId('mission-review-screen'),
      card: byId('mission-review-card'),
      goal: byId('mission-review-goal'),
      outcome: byId('mission-review-outcome'),
      built: byId('mission-review-built'),
      builtCount: byId('mission-review-built-count'),
      timeline: byId('mission-review-timeline'),
      timelineCount: byId('mission-review-timeline-count'),
      errorsFixed: byId('mission-review-errors-fixed'),
      warnings: byId('mission-review-open-warnings'),
      errorsCount: byId('mission-review-errors-count'),
      time: byId('mission-review-time'),
      status: byId('mission-review-screen-status'),
      close: byId('mission-review-close'),
      accept: byId('mission-review-accept'),
      revise: byId('mission-review-revise'),
      revert: byId('mission-review-revert'),
      openFolder: byId('mission-review-open-folder'),
      revision: byId('mission-review-revision'),
      revisionNotes: byId('mission-review-revision-notes'),
      revisionVoice: byId('mission-review-revision-voice'),
      revisionSend: byId('mission-review-revision-send'),
      revisionCancel: byId('mission-review-revision-cancel'),
      preview: byId('mission-review-preview'),
      previewTitle: byId('mission-review-preview-title'),
      previewKind: byId('mission-review-preview-kind'),
      previewMeta: byId('mission-review-preview-meta'),
      previewBody: byId('mission-review-preview-body'),
      previewStatus: byId('mission-review-preview-status'),
      previewSave: byId('mission-review-preview-save'),
      previewClose: byId('mission-review-preview-close'),
      live: byId('mission-review-live')
    };
    if (!els.screen) return null;

    var currentMission = null;
    var currentModel = null;
    var previewItem = null;
    var previewTrigger = null;
    var previewCleanup = null;
    var previewToken = 0;
    var returnFocus = null;
    var voiceActive = false;
    var recognition = null;

    function el(tag, className, text) {
      var node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = text;
      return node;
    }
    function clear(node) {
      if (!node) return;
      while (node.firstChild) node.removeChild(node.firstChild);
    }
    function announce(message) {
      if (els.live) {
        els.live.textContent = '';
        var value = String(message || '');
        win.setTimeout(function () { if (els.live) els.live.textContent = value; }, 20);
      }
      if (typeof options.onStatus === 'function') {
        try { options.onStatus(message, 'info'); } catch (error) { /* optional */ }
      }
    }
    function setStatus(message, tone) {
      if (!els.status) return;
      els.status.textContent = message || '';
      els.status.hidden = !message;
      if (tone) els.status.dataset.tone = tone;
      else delete els.status.dataset.tone;
    }
    function setPreviewStatus(message, tone) {
      if (!els.previewStatus) return;
      els.previewStatus.textContent = message || '';
      els.previewStatus.hidden = !message;
      if (tone) els.previewStatus.dataset.tone = tone;
      else delete els.previewStatus.dataset.tone;
    }

    function renderBuilt(model) {
      if (!els.built) return;
      clear(els.built);
      if (els.builtCount) {
        els.builtCount.textContent = model.built.length + ' item' + (model.built.length === 1 ? '' : 's');
      }
      if (!model.built.length) {
        els.built.appendChild(el('p', 'mission-review-empty', 'No files or artifacts were produced before the review gate. Use Send Revision Notes to ask for a change.'));
        return;
      }
      model.built.forEach(function (item) {
        var button = el('button', 'mission-review-built-item is-' + item.kind);
        button.type = 'button';
        button.dataset.kind = item.kind;
        button.dataset.artifactName = item.name;
        button.setAttribute('aria-label', item.previewLabel + ': ' + item.name);
        button.appendChild(el('span', 'mission-review-built-badge', item.badge));
        var copy = el('span', 'mission-review-built-copy');
        copy.appendChild(el('strong', 'mission-review-built-name', item.name));
        var meta = [item.kindLabel, item.toolLabel];
        if (item.size) meta.push(formatBytes(item.size));
        copy.appendChild(el('small', 'mission-review-built-meta', meta.filter(Boolean).join(' · ')));
        button.appendChild(copy);
        button.appendChild(el('span', 'mission-review-built-cta', item.previewLabel));
        button.addEventListener('click', function () { openPreview(item, button); });
        els.built.appendChild(button);
      });
    }

    function renderTimeline(model) {
      if (!els.timeline) return;
      clear(els.timeline);
      if (els.timelineCount) els.timelineCount.textContent = model.timeline.length + ' action' + (model.timeline.length === 1 ? '' : 's');
      if (!model.timeline.length) {
        els.timeline.appendChild(el('li', 'mission-review-empty', 'No actions were recorded for this mission.'));
        return;
      }
      model.timeline.forEach(function (event) {
        var item = el('li', 'mission-review-timeline-item is-' + event.kind + (event.status ? ' is-' + event.status : ''));
        item.dataset.kind = event.kind;
        if (event.status) item.dataset.status = event.status;
        item.appendChild(el('span', 'mission-review-timeline-dot'));
        var time = el('span', 'mission-review-timeline-time', event.offsetLabel);
        item.appendChild(time);
        var copy = el('div', 'mission-review-timeline-copy');
        var head = el('div', 'mission-review-timeline-head');
        head.appendChild(el('span', 'mission-review-timeline-kind', KIND_LABELS[event.kind] || event.kind));
        head.appendChild(el('strong', 'mission-review-timeline-label', event.label));
        if (event.status) head.appendChild(el('span', 'mission-review-timeline-status', event.status === 'passed' ? 'PASS' : event.status.toUpperCase()));
        copy.appendChild(head);
        if (event.detail) copy.appendChild(el('p', 'mission-review-timeline-detail', event.detail));
        if (event.command) copy.appendChild(el('code', 'mission-review-timeline-command', event.command));
        item.appendChild(copy);
        els.timeline.appendChild(item);
      });
    }

    function renderErrors(model) {
      if (els.errorsFixed) {
        clear(els.errorsFixed);
        if (!model.errorsFixed.length) {
          els.errorsFixed.appendChild(el('p', 'mission-review-empty', 'No errors needed fixing.'));
        } else {
          model.errorsFixed.forEach(function (entry) {
            var item = el('li', 'mission-review-fixed-item');
            item.appendChild(el('strong', '', entry.label));
            item.appendChild(el('span', '', entry.detail));
            els.errorsFixed.appendChild(item);
          });
        }
      }
      if (els.warnings) {
        clear(els.warnings);
        if (!model.openWarnings.length) {
          els.warnings.appendChild(el('p', 'mission-review-empty', 'No open warnings.'));
        } else {
          model.openWarnings.forEach(function (warning) {
            var item = el('li', 'mission-review-warning-item is-' + warning.type);
            var head = el('div', 'mission-review-warning-head');
            head.appendChild(el('span', 'mission-review-warning-badge', warning.label));
            if (warning.source) head.appendChild(el('small', '', warning.source));
            item.appendChild(head);
            item.appendChild(el('p', '', warning.detail));
            els.warnings.appendChild(item);
          });
        }
      }
      if (els.errorsCount) {
        var parts = [model.errorsFixed.length + ' fixed', model.openWarnings.length + ' open'];
        els.errorsCount.textContent = parts.join(' · ');
      }
    }

    function renderTime(model) {
      if (!els.time) return;
      clear(els.time);
      var time = model.time;
      var grid = el('div', 'mission-review-time-grid');
      function stat(label, value, tone) {
        var box = el('div', 'mission-review-time-stat' + (tone ? ' is-' + tone : ''));
        box.appendChild(el('span', 'mission-review-time-label', label));
        box.appendChild(el('strong', 'mission-review-time-value', value));
        return box;
      }
      grid.appendChild(stat('Elapsed', time.elapsedLabel));
      grid.appendChild(stat('Budget', time.budgetLabel));
      grid.appendChild(stat(time.overBudget ? 'Over budget' : 'Remaining', time.overBudget ? '+' + formatDuration(time.overByMs) : formatDuration(time.remainingMs), time.overBudget ? 'warn' : 'ok'));
      els.time.appendChild(grid);
      var meter = el('div', 'mission-review-time-meter');
      meter.setAttribute('role', 'progressbar');
      meter.setAttribute('aria-label', 'Time budget used');
      meter.setAttribute('aria-valuemin', '0');
      meter.setAttribute('aria-valuemax', '100');
      meter.setAttribute('aria-valuenow', String(Math.min(100, time.percentUsed)));
      var fill = el('span', 'mission-review-time-fill');
      fill.style.width = Math.min(100, time.percentUsed) + '%';
      if (time.overBudget || time.percentUsed >= 90) fill.classList.add('is-warn');
      meter.appendChild(fill);
      els.time.appendChild(meter);
      els.time.appendChild(el('p', 'mission-review-time-summary', time.summary));
    }

    function render(model) {
      if (!els.screen || !model) return;
      els.screen.dataset.status = model.status;
      if (els.goal) els.goal.textContent = model.goal;
      if (els.outcome) {
        els.outcome.textContent = model.statusLabel;
        els.outcome.dataset.status = model.status;
      }
      renderBuilt(model);
      renderTimeline(model);
      renderErrors(model);
      renderTime(model);
      if (els.accept) els.accept.disabled = !model.canAccept;
      if (els.revert) els.revert.disabled = model.status === 'reverted' || model.status === 'running';
      if (els.revise) els.revise.disabled = model.status === 'running';
    }

    function focusScreen() {
      if (!els.screen) return;
      try { els.screen.focus({ preventScroll: true }); } catch (error) { try { els.screen.focus(); } catch (error2) { /* optional */ } }
    }

    function open(mission, pkg) {
      currentMission = mission || null;
      previewCleanup = null;
      previewItem = null;
      voiceCleanup();
      if (els.preview) els.preview.hidden = true;
      if (els.revision) els.revision.hidden = true;
      setStatus('', '');
      setPreviewStatus('', '');
      returnFocus = doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : null;
      currentModel = buildReviewModel(mission || {}, { package: pkg || null });
      render(currentModel);
      els.screen.hidden = false;
      focusScreen();
      announce(REVIEW_TITLE + ' opened for ' + currentModel.goal + '. ' + currentModel.built.length + ' built item' + (currentModel.built.length === 1 ? '' : 's') + ', ' + currentModel.openWarnings.length + ' open warning' + (currentModel.openWarnings.length === 1 ? '' : 's') + '.');
      return currentModel;
    }

    function close() {
      if (!els.screen || els.screen.hidden) return;
      closePreview(true);
      closeRevision();
      voiceCleanup();
      els.screen.hidden = true;
      currentMission = null;
      currentModel = null;
      setStatus('', '');
      var target = returnFocus;
      returnFocus = null;
      if (target && typeof target.focus === 'function') {
        try { target.focus(); } catch (error) { /* optional */ }
      }
      if (typeof options.onClose === 'function') {
        try { options.onClose(); } catch (error) { /* optional */ }
      }
    }

    function closePreview(silent) {
      previewToken += 1;
      if (typeof previewCleanup === 'function') {
        try { previewCleanup(); } catch (error) { /* optional */ }
      }
      previewCleanup = null;
      previewItem = null;
      if (els.previewBody) clear(els.previewBody);
      if (els.preview) els.preview.hidden = true;
      setPreviewStatus('', '');
      if (!silent && previewTrigger && typeof previewTrigger.focus === 'function') {
        try { previewTrigger.focus(); } catch (error) { /* optional */ }
      }
      previewTrigger = null;
    }

    function loadArtifactText(item) {
      if (item && item.code) return Promise.resolve(String(item.code));
      if (item && item.url && typeof options.loadArtifactText === 'function') {
        try {
          return Promise.resolve(options.loadArtifactText(item)).then(function (value) { return String(value == null ? '' : value); });
        } catch (error) { return Promise.reject(error); }
      }
      if (item && item.outputText) return Promise.resolve(String(item.outputText));
      return Promise.reject(new Error('No preview source is available for this file.'));
    }

    function renderPreviewLoading(message) {
      if (!els.previewBody) return;
      clear(els.previewBody);
      els.previewBody.appendChild(el('p', 'mission-review-preview-loading', message || 'Loading preview…'));
    }

    function renderPreviewFallback(item, error) {
      if (!els.previewBody) return;
      clear(els.previewBody);
      var box = el('div', 'mission-review-preview-fallback');
      box.appendChild(el('strong', '', item.name));
      box.appendChild(el('p', '', (error && error.message) ? error.message : 'Preview is not available here. Save the file to open it in its own app.'));
      if (item.kind === 'stl') {
        box.appendChild(el('p', 'mission-review-preview-hint', 'The 3D preview needs an STL viewer. Use Save to open the model in a desktop viewer.'));
      } else if (item.outputText) {
        box.appendChild(el('pre', 'mission-review-code-preview', item.outputText));
      }
      els.previewBody.appendChild(box);
    }

    function renderDeckPreview(item) {
      if (!els.previewBody) return;
      clear(els.previewBody);
      var deck = el('div', 'mission-review-deck');
      var head = el('div', 'mission-review-deck-head');
      head.appendChild(el('span', 'mission-review-deck-kicker', 'PowerPoint deck'));
      head.appendChild(el('h3', 'mission-review-deck-title', item.name));
      var count = item.slideCount || (item.slides && item.slides.length) || 0;
      if (count) head.appendChild(el('p', 'mission-review-deck-meta', count + ' slide' + (count === 1 ? '' : 's') + (item.size ? ' · ' + formatBytes(item.size) : '')));
      deck.appendChild(head);
      if (item.slides && item.slides.length) {
        var grid = el('div', 'mission-review-deck-slides');
        item.slides.forEach(function (slide, index) {
          var card = el('article', 'mission-review-deck-slide');
          card.appendChild(el('span', 'mission-review-deck-slide-num', 'Slide ' + (index + 1)));
          card.appendChild(el('h4', '', slide.title || ('Slide ' + (index + 1))));
          if (slide.body) card.appendChild(el('p', '', slide.body));
          grid.appendChild(card);
        });
        deck.appendChild(grid);
      } else if (item.outputText) {
        deck.appendChild(el('pre', 'mission-review-code-preview', item.outputText));
      } else {
        deck.appendChild(el('p', 'mission-review-empty', 'Deck file is ready. Use Save to open it in PowerPoint, Keynote, or LibreOffice.'));
      }
      els.previewBody.appendChild(deck);
    }

    function renderWebPreview(item, text) {
      if (!els.previewBody) return;
      clear(els.previewBody);
      var html = String(text || '').trim();
      if (!html) {
        renderPreviewFallback(item, new Error('This website did not return HTML source.'));
        return;
      }
      var frame = el('iframe', 'mission-review-web-frame');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.title = item.name + ' website preview';
      frame.setAttribute('srcdoc', html);
      els.previewBody.appendChild(frame);
      els.previewBody.appendChild(el('p', 'mission-review-preview-hint', 'Sandboxed live preview · scripts only, no access to Proxima.'));
    }

    function renderCodePreview(item, text) {
      if (!els.previewBody) return;
      clear(els.previewBody);
      var code = String(text || '');
      if (!code) {
        renderPreviewFallback(item, new Error('No source text is available for this file.'));
        return;
      }
      var pre = el('pre', 'mission-review-code-preview');
      pre.textContent = code;
      els.previewBody.appendChild(pre);
    }

    function openPreview(item, trigger) {
      if (!els.preview || !item) return;
      if (typeof previewCleanup === 'function') {
        try { previewCleanup(); } catch (error) { /* optional */ }
      }
      previewCleanup = null;
      previewItem = item;
      previewTrigger = trigger || doc.activeElement;
      var token = ++previewToken;
      els.preview.hidden = false;
      if (els.previewTitle) els.previewTitle.textContent = item.name;
      if (els.previewKind) els.previewKind.textContent = item.kindLabel;
      var meta = [item.toolLabel, item.mime, item.size ? formatBytes(item.size) : ''].filter(Boolean);
      if (els.previewMeta) els.previewMeta.textContent = meta.join(' · ');
      if (els.previewSave) els.previewSave.disabled = !(item.url || item.code || item.outputText);
      setPreviewStatus('', '');
      if (item.kind === 'pptx') {
        renderDeckPreview(item);
        if (els.preview) els.preview.scrollIntoView && els.preview.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (item.kind === 'stl') {
        renderPreviewLoading('Loading 3D preview…');
        var container = el('div', 'mission-review-stl-preview');
        container.dataset.artifactName = item.name;
        if (els.previewBody) {
          clear(els.previewBody);
          els.previewBody.appendChild(container);
        }
        var previewResult;
        if (typeof options.previewStl === 'function') {
          try { previewResult = options.previewStl(item, container); } catch (error) { previewResult = Promise.reject(error); }
        } else {
          previewResult = Promise.reject(new Error('STL 3D preview is not available in this window.'));
        }
        Promise.resolve(previewResult).then(function (cleanup) {
          if (token !== previewToken) {
            if (typeof cleanup === 'function') { try { cleanup(); } catch (error) { /* optional */ } }
            return;
          }
          previewCleanup = typeof cleanup === 'function' ? cleanup : null;
          if (!container.firstChild) renderPreviewFallback(item, new Error('The 3D viewer returned no preview.'));
        }).catch(function (error) {
          if (token !== previewToken) return;
          renderPreviewFallback(item, error);
        });
        return;
      }
      renderPreviewLoading(item.kind === 'web' ? 'Loading website preview…' : 'Loading file preview…');
      loadArtifactText(item).then(function (text) {
        if (token !== previewToken) return;
        if (item.kind === 'web') renderWebPreview(item, text);
        else renderCodePreview(item, text);
      }).catch(function (error) {
        if (token !== previewToken) return;
        renderPreviewFallback(item, error);
      });
    }

    function savePreviewItem() {
      if (!previewItem) return;
      if (typeof options.saveArtifact === 'function') {
        try {
          var maybe = options.saveArtifact(previewItem, els.previewSave);
          if (maybe !== false) {
            if (maybe && typeof maybe.catch === 'function') {
              maybe.catch(function (error) { setPreviewStatus('Could not save: ' + (error && error.message ? error.message : String(error)), 'error'); });
            }
            return;
          }
        } catch (error) {
          setPreviewStatus('Could not save: ' + (error && error.message ? error.message : String(error)), 'error');
          return;
        }
      }
      if (previewItem.url) {
        try { win.open(previewItem.url, '_blank', 'noopener'); } catch (error) { /* optional */ }
      } else if (previewItem.code || previewItem.outputText) {
        try {
          var blob = new Blob([String(previewItem.code || previewItem.outputText)], { type: previewItem.mime || 'text/plain;charset=utf-8' });
          var url = win.URL.createObjectURL(blob);
          var link = doc.createElement('a');
          link.href = url;
          link.download = previewItem.name;
          doc.body.appendChild(link);
          link.click();
          link.remove();
          win.setTimeout(function () { try { win.URL.revokeObjectURL(url); } catch (error) { /* optional */ } }, 1000);
        } catch (error) { setPreviewStatus('Could not save this file.', 'error'); }
      }
    }

    function openRevision() {
      if (!els.revision) return;
      els.revision.hidden = false;
      if (els.revise) els.revise.setAttribute('aria-expanded', 'true');
      setStatus('Add revision notes. Proxima starts a new mission with the same budget and tools.', 'info');
      if (els.revisionNotes && typeof els.revisionNotes.focus === 'function') {
        try { els.revisionNotes.focus(); } catch (error) { /* optional */ }
      }
    }
    function closeRevision() {
      if (!els.revision) return;
      els.revision.hidden = true;
      if (els.revise) els.revise.setAttribute('aria-expanded', 'false');
      voiceCleanup();
    }
    function voiceCleanup() {
      voiceActive = false;
      if (recognition) {
        var active = recognition;
        recognition = null;
        active.onresult = null;
        active.onerror = null;
        active.onend = null;
        try { active.stop(); } catch (error) { try { active.abort(); } catch (error2) { /* optional */ } }
      }
      if (els.revisionVoice) {
        els.revisionVoice.classList.remove('is-listening');
        els.revisionVoice.setAttribute('aria-pressed', 'false');
        els.revisionVoice.textContent = 'Speak notes';
      }
    }
    function startRevisionVoice() {
      if (voiceActive) { voiceCleanup(); setStatus('Voice notes stopped.', 'info'); return; }
      var Recognition = win && (win.SpeechRecognition || win.webkitSpeechRecognition);
      if (!Recognition) {
        setStatus('Voice notes are not available in this window. Type your revision notes instead.', 'error');
        return;
      }
      var recognizer;
      try { recognizer = new Recognition(); } catch (error) {
        setStatus('Voice notes could not start. Type your revision notes instead.', 'error');
        return;
      }
      recognition = recognizer;
      voiceActive = true;
      if (els.revisionVoice) {
        els.revisionVoice.classList.add('is-listening');
        els.revisionVoice.setAttribute('aria-pressed', 'true');
        els.revisionVoice.textContent = 'Listening…';
      }
      try {
        recognizer.lang = (win.navigator && win.navigator.language) || 'en-US';
        recognizer.continuous = false;
        recognizer.interimResults = false;
        recognizer.maxAlternatives = 1;
      } catch (error) { /* optional */ }
      recognizer.onresult = function (event) {
        var pieces = [];
        try {
          var results = event.results || [];
          for (var i = event.resultIndex || 0; i < results.length; i += 1) {
            var alternative = results[i] && results[i][0];
            if (alternative && alternative.transcript) pieces.push(alternative.transcript);
          }
        } catch (error) { /* ignore */ }
        var transcript = cleanText(pieces.join(' '));
        voiceCleanup();
        if (transcript && els.revisionNotes) {
          var existing = cleanText(els.revisionNotes.value);
          els.revisionNotes.value = existing ? existing + ' ' + transcript : transcript;
          els.revisionNotes.dispatchEvent(new Event('input', { bubbles: true }));
          setStatus('Voice revision notes captured. Review them, then choose Send revision notes.', 'ok');
        } else {
          setStatus('I did not catch revision notes. Try again or type them.', 'error');
        }
      };
      recognizer.onerror = function (event) {
        var code = event && event.error ? String(event.error) : '';
        voiceCleanup();
        setStatus(code === 'not-allowed' || code === 'service-not-allowed'
          ? 'Microphone access is blocked. Allow it or type your revision notes instead.'
          : 'Voice notes did not work. Type your revision notes instead.', 'error');
      };
      recognizer.onend = function () { if (voiceActive) voiceCleanup(); };
      setStatus('Listening for revision notes…', 'info');
      try { recognizer.start(); } catch (error) {
        voiceCleanup();
        setStatus('Voice notes could not start. Type your revision notes instead.', 'error');
      }
    }

    function sendRevision() {
      if (!els.revisionNotes) return;
      var notes = cleanText(els.revisionNotes.value);
      if (!notes) {
        setStatus('Add revision notes before sending.', 'error');
        try { els.revisionNotes.focus(); } catch (error) { /* optional */ }
        return;
      }
      if (!currentMission) return;
      var started = false;
      try {
        if (typeof options.onSendRevision === 'function') started = options.onSendRevision(notes, currentMission);
        else started = false;
      } catch (error) {
        setStatus('Could not start the revision: ' + (error && error.message ? error.message : String(error)), 'error');
        return;
      }
      if (started === false) {
        setStatus('Could not start a revision mission right now.', 'error');
        return;
      }
      els.revisionNotes.value = '';
      closeRevision();
      announce('Revision mission started with your notes.');
      close();
      if (typeof options.onStatus === 'function') {
        try { options.onStatus('Revision mission started with your notes.', 'ok'); } catch (error) { /* optional */ }
      }
    }

    function acceptMission() {
      if (!currentMission || !currentModel || !currentModel.canAccept) return;
      var accepted = false;
      try {
        if (typeof options.onAccept === 'function') accepted = options.onAccept(currentMission);
        else accepted = true;
      } catch (error) {
        setStatus('Could not accept this mission: ' + (error && error.message ? error.message : String(error)), 'error');
        return;
      }
      if (accepted === false) {
        setStatus('Could not accept this mission right now.', 'error');
        return;
      }
      announce('Accepted and kept the mission outputs.');
      close();
      if (typeof options.onStatus === 'function') {
        try { options.onStatus('Accepted & kept. Mission outputs stay in place.', 'ok'); } catch (error) { /* optional */ }
      }
    }

    function requestRevert() {
      if (!currentMission || !currentModel || currentMission.status === 'running' || currentMission.status === 'reverted') return;
      function finish(confirmed) {
        if (!confirmed || !currentMission) return;
        var mission = currentMission;
        var reverted = false;
        try {
          if (typeof options.onRevert === 'function') reverted = options.onRevert(mission);
          else reverted = Boolean(revertMission(mission));
        } catch (error) {
          setStatus('Could not revert the mission: ' + (error && error.message ? error.message : String(error)), 'error');
          return;
        }
        if (reverted === false) {
          setStatus('Could not revert the mission right now.', 'error');
          return;
        }
        announce('Mission changes reverted. Generated outputs were removed.');
        close();
        if (typeof options.onStatus === 'function') {
          try { options.onStatus('Mission changes reverted. Generated outputs were removed.', 'ok'); } catch (error) { /* optional */ }
        }
      }
      var details = {
        title: 'Undo / revert mission changes?',
        detail: 'This removes the generated mission outputs and artifacts. You cannot undo this action.',
        confirmLabel: 'Revert changes'
      };
      if (typeof options.confirmDestructive === 'function') {
        try {
          var maybe = options.confirmDestructive(details);
          if (maybe && typeof maybe.then === 'function') {
            maybe.then(finish, function (error) {
              setStatus('Could not open the confirmation gate: ' + (error && error.message ? error.message : String(error)), 'error');
            });
          } else {
            finish(Boolean(maybe));
          }
          return;
        } catch (error) {
          setStatus('Could not open the confirmation gate: ' + (error && error.message ? error.message : String(error)), 'error');
          return;
        }
      }
      finish(true);
    }

    function openOutputFolder() {
      if (!currentMission) return;
      var result;
      try {
        if (typeof options.openOutputFolder === 'function') result = options.openOutputFolder(currentMission);
        else result = { ok: false, message: 'Open Output Folder is not available in this window.' };
      } catch (error) {
        setStatus('Could not open the output folder: ' + (error && error.message ? error.message : String(error)), 'error');
        return;
      }
      if (els.openFolder) els.openFolder.disabled = true;
      setStatus('Preparing the output folder…', 'info');
      Promise.resolve(result).then(function (value) {
        if (els.openFolder) els.openFolder.disabled = false;
        var ok = value !== false && !(value && value.ok === false);
        var message = value && typeof value === 'object' && value.message
          ? value.message
          : ok ? 'Opened the mission output folder.' : 'Open Output Folder is not available in this window. Use Save on a built item instead.';
        setStatus(message, ok ? 'ok' : 'error');
        if (ok) announce('Opened the mission output folder.');
      }, function (error) {
        if (els.openFolder) els.openFolder.disabled = false;
        setStatus('Could not open the output folder: ' + (error && error.message ? error.message : String(error)), 'error');
      });
    }

    function focusableInScreen() {
      var gate = doc.getElementById('mission-destructive-gate');
      if (gate && !gate.hidden) return [];
      if (els.screen.hidden) return [];
      var nodes = els.screen.querySelectorAll('button, input, textarea, select, [href], [tabindex]:not([tabindex="-1"])');
      return Array.prototype.filter.call(nodes, function (node) {
        if (!node || node.disabled || node.hidden) return false;
        if (node.closest && node.closest('[hidden]')) return false;
        return node.getAttribute('aria-hidden') !== 'true';
      });
    }

    function trapFocus(event) {
      var gate = doc.getElementById('mission-destructive-gate');
      if (gate && !gate.hidden) return;
      var focusable = focusableInScreen();
      if (!focusable.length) { event.preventDefault(); focusScreen(); return; }
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      var active = doc.activeElement;
      if (!els.screen.contains(active) || active === els.screen) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
    }

    function onKeydown(event) {
      if (els.screen.hidden) return;
      var gate = doc.getElementById('mission-destructive-gate');
      if (gate && !gate.hidden) return;
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        if (els.preview && !els.preview.hidden) closePreview(false);
        else if (els.revision && !els.revision.hidden) { closeRevision(); setStatus('', ''); }
        else close();
        return;
      }
      if (event.key === 'Tab') trapFocus(event);
    }

    function onFocusIn(event) {
      if (els.screen.hidden) return;
      var gate = doc.getElementById('mission-destructive-gate');
      if (gate && !gate.hidden) return;
      if (!els.screen.contains(event.target)) focusScreen();
    }

    if (els.close) els.close.addEventListener('click', close);
    if (els.accept) els.accept.addEventListener('click', acceptMission);
    if (els.revise) els.revise.addEventListener('click', function () {
      if (els.revision && !els.revision.hidden) { closeRevision(); setStatus('', ''); }
      else openRevision();
    });
    if (els.revert) els.revert.addEventListener('click', requestRevert);
    if (els.openFolder) els.openFolder.addEventListener('click', openOutputFolder);
    if (els.revisionVoice) els.revisionVoice.addEventListener('click', startRevisionVoice);
    if (els.revisionSend) els.revisionSend.addEventListener('click', sendRevision);
    if (els.revisionCancel) els.revisionCancel.addEventListener('click', function () {
      closeRevision();
      setStatus('', '');
      if (els.revise) { try { els.revise.focus(); } catch (error) { /* optional */ } }
    });
    if (els.revisionNotes) {
      els.revisionNotes.addEventListener('keydown', function (event) {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault();
          sendRevision();
        }
      });
    }
    if (els.previewClose) els.previewClose.addEventListener('click', function () { closePreview(false); });
    if (els.previewSave) els.previewSave.addEventListener('click', savePreviewItem);
    doc.addEventListener('keydown', onKeydown);
    doc.addEventListener('focusin', onFocusIn);

    if (els.screen) els.screen.hidden = true;
    if (els.preview) els.preview.hidden = true;
    if (els.revision) els.revision.hidden = true;

    return {
      elements: els,
      open: open,
      close: close,
      render: render,
      getModel: function () { return currentModel; },
      getMission: function () { return currentMission; },
      isOpen: function () { return Boolean(els.screen && !els.screen.hidden); },
      previewArtifact: openPreview,
      destroy: function () {
        doc.removeEventListener('keydown', onKeydown);
        doc.removeEventListener('focusin', onFocusIn);
        voiceCleanup();
      }
    };
  }

  function initMissionReview(options) {
    var opts = {};
    Object.keys(options || {}).forEach(function (key) { opts[key] = options[key]; });
    return initMissionReviewPanel(opts);
  }

  return {
    FORMAT_VERSION: FORMAT_VERSION,
    REVIEW_TITLE: REVIEW_TITLE,
    classifyArtifact: classifyArtifact,
    collectBuiltItems: collectBuiltItems,
    parseDeckSlides: parseDeckSlides,
    extractOpenWarnings: extractOpenWarnings,
    extractFixedErrors: extractFixedErrors,
    buildTimeline: buildTimeline,
    buildTimeSummary: buildTimeSummary,
    buildReviewModel: buildReviewModel,
    buildRevisionRequest: buildRevisionRequest,
    revertMission: revertMission,
    formatDuration: formatDuration,
    formatBytes: formatBytes,
    initMissionReviewPanel: initMissionReviewPanel,
    initMissionReview: initMissionReview
  };
});
