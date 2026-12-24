/*
 * Proxima Autonomous Mission Mode + Persona Voice Responses core.
 * Shared by the web app, the desktop app, and Node tests.
 *
 * The module owns:
 * - Mission trigger parsing (goal/spec from a trigger, pasted brief, or recent transcript)
 * - Time budget parsing and the 90% stop rule
 * - Allowed tool selection (CAD / OpenSCAD, Code / Repo, Slides / PPTX, Docs, Web)
 * - The autonomous stage loop and Review Gate packaging
 * - Persona phrase rotation (Professional, Concise, FRIDAY-Style)
 * - Persona preference persistence helpers
 * - A DOM controller that both hosts mount with identical element IDs
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (root) root.ProximaMissionMode = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var FORMAT = 'proxima-mission-package';
  var FORMAT_VERSION = 1;
  var STOP_RATIO = 0.9;
  var DEFAULT_BUDGET_MINUTES = 30;
  var MAX_BUDGET_MINUTES = 720;
  var MAX_FIX_ATTEMPTS = 2;
  var MAX_OUTPUT_TEXT = 6000;
  var MAX_SPEC_CHARS = 8000;
  var MAX_GOAL_CHARS = 1200;
  var ESCAPE_KILL_WINDOW_MS = 900;
  var DESTRUCTIVE_COMMAND_PATTERNS = [
    { label: 'rm / rm -r / rm -rf', re: /\brm\s+(?:-[a-zA-Z]+|--[a-z-]+|[^\s\n]+)/i },
    { label: 'del / erase', re: /\b(?:del|erase)\s+(?![^\n]*\b(?:help|\/?\?)\b)[^\s\n]+/i },
    { label: 'rmdir / Remove-Item', re: /\brmdir\s+(?:\/s\b|[^\s\n]+)|\bremove-item\b[^\n]*/i },
    { label: 'find -delete', re: /\bfind\b[^\n]*-delete\b/i },
    { label: 'format drive', re: /\bformat\s+[a-z]:/i },
    { label: 'mkfs', re: /\bmkfs(?:\.[a-z0-9]+)?\b/i },
    { label: 'dd write', re: /\bdd\s+(?:if|of)=/i },
    { label: 'git reset --hard', re: /\bgit\s+reset\s+--hard\b/i },
    { label: 'git clean -f', re: /\bgit\s+clean\s+-[a-z]*f/i },
    { label: 'git checkout -- / restore', re: /\bgit\s+(?:checkout\s+(?:--\s+)?\.(?:\s|$)|restore\s+\.(?:\s|$))/i },
    { label: 'git push --force', re: /\bgit\s+push\b[^\n]*\s(?:--force|-f)\b/i },
    { label: 'terraform destroy', re: /\bterraform\s+destroy\b/i },
    { label: 'chmod -R', re: /\bchmod\s+(?:-[a-zA-Z]*R[a-zA-Z]*|--recursive)\b/i },
    { label: 'kill -9', re: /\bkill\s+-9\b/i },
    { label: 'drop database/table', re: /\bdrop\s+(?:database|schema|table)\b/i },
    { label: 'truncate', re: /\btruncate\s+-s\b/i },
    { label: 'shutdown / reboot', re: /\b(?:shutdown|reboot|poweroff)\b/i }
  ];

  var KILL_SWITCH_LATENCY_BUDGET_MS = 250;
  var PILOT_SAFETY_LEVELS = [
    {
      id: 'observe',
      label: 'Observe Only',
      description: 'Plan and monitor only. No build commands, shell commands, or self-tests run.',
      allowBuilds: false,
      confirmReviewedCommands: true
    },
    {
      id: 'assist',
      label: 'Assist',
      description: 'Build with allowed tools. Pilot Mode asks before reviewed shell commands and every destructive command.',
      allowBuilds: true,
      confirmReviewedCommands: true
    },
    {
      id: 'auto-pilot',
      label: 'Auto-Pilot',
      description: 'Build and test autonomously. Every destructive command still asks for confirmation.',
      allowBuilds: true,
      confirmReviewedCommands: false
    }
  ];
  var PILOT_SAFETY_LABELS = {};
  PILOT_SAFETY_LEVELS.forEach(function (item) { PILOT_SAFETY_LABELS[item.id] = item.label; });
  var PILOT_SAFETY_STORAGE_KEYS = {
    web: 'proxima-pilot-safety',
    desktop: 'proxima.desktop.pilotSafety'
  };
  var PILOT_DEFAULTS = { level: 'assist' };
  var SHELL_COMMAND_PREFIX_RE = /^(?:rm|del|erase|rmdir|remove-item|find|git|npm|pnpm|yarn|pip|pip3|python|python3|node|npx|deno|curl|wget|ssh|scp|sftp|rsync|docker|kubectl|terraform|chmod|chown|kill|taskkill|shutdown|reboot|poweroff|touch|mkdir|cp|mv|cat|ls|pwd|echo|printf|rg|grep|pytest|cargo|make|cmake|openscad|bash|sh|powershell|pwsh|cmd|sudo|tee|tar|zip|unzip|sed|awk)\b/i;
  var SAFE_COMMAND_PATTERNS = [
    { label: 'Read-only shell command', re: /^(?:ls|pwd|cat|head|tail|wc|which|whereis|echo|printf|date|uname|whoami|df|du|rg|grep|find(?!.*-delete)\b)\b/i },
    { label: 'Read-only git command', re: /^git\s+(?:status|diff|log|show|branch(?:\s|$)|remote(?:\s+-v)?|rev-parse|ls-files)\b/i },
    { label: 'Local check or build command', re: /^(?:node\s+--check\b|npm\s+(?:test|run\s+(?:build|test|lint|check))\b|pnpm\s+(?:test|run\s+(?:build|test|lint|check))\b|pytest\b|python3?\s+-m\s+pytest\b|cargo\s+(?:check|test|build|fmt|clippy)\b|make\s+(?:test|check|build)\b)/i }
  ];
  var REVIEW_COMMAND_PATTERNS = [
    { label: 'package install or removal', re: /\b(?:npm|pnpm|yarn)\s+(?:install|i|add|remove|uninstall|update|upgrade)\b|\bpip3?\s+(?:install|uninstall|download)\b|\bcargo\s+(?:install|add|remove|publish)\b/i },
    { label: 'network access', re: /\b(?:curl|wget|ssh|scp|sftp|rsync|telnet|netcat)\b/i },
    { label: 'git history or remote change', re: /\bgit\s+(?:push|commit|merge|rebase|tag|cherry-pick|apply|stash|branch\s+-[dD])\b/i },
    { label: 'privilege elevation', re: /\bsudo\b|\brunas\b|\bStart-Process\b[^\n]*-Verb\s+RunAs/i },
    { label: 'file or archive change', re: /\b(?:mv|cp|mkdir|touch|tee|ln|tar|zip|unzip)\b|\bsed\s+-i\b|(?:^|\s)(?:>|>>)\s*[^&\s]/i },
    { label: 'container or cloud command', re: /\b(?:docker|kubectl|podman|helm|terraform\s+(?:apply|plan|import|state))\b/i },
    { label: 'runs a local script or interpreter', re: /\b(?:python3?|node|bash|sh|powershell|pwsh)\s+(?!-m\s+pytest\b|--check\b)\S+/i }
  ];

  var FRIDAY_FINISHED = "I'm finished, boss—ready for your review.";

  var MISSION_TOOLS = [
    {
      id: 'cad',
      label: 'CAD / OpenSCAD',
      shortLabel: 'CAD',
      command: '/cad',
      keywords: ['cad', 'openscad', 'open scad', 'open-scad', '3d print', '3d-print', '3d model', '3d part', 'stl', 'scad', 'bracket', 'enclosure', 'phone stand', 'wall mount', 'cable clip', 'printable part', 'parametric model'],
      buildInstruction: 'Design the requested 3D part as OpenSCAD source and compile it to an STL file when possible. Include the SCAD source, STL output, and short print notes.',
      keywordsRegex: /\b(cad|openscad|open[\s-]?scad|3d|3d[\s-]?print(?:able|ed|ing)?|3d[\s-]?(?:model|part|design|object)|stl|scad|bracket|enclosure|phone stand|wall mount|cable clip|printable|parametric)\b/i
    },
    {
      id: 'code',
      label: 'Code / Repo',
      shortLabel: 'Code',
      command: '/chat',
      keywords: ['code', 'repo', 'repository', 'github', 'script', 'function', 'refactor', 'bug', 'debug', 'pull request', 'commit'],
      buildInstruction: 'Write the complete working code or repository changes. Present every file as its own fenced code block with a heading naming the file path (for example ### src/app.js), include setup and run steps, and add a short self-test.',
      keywordsRegex: /\b(code|coding|repo|repository|github|script|function|refactor|debug|bug|pull request|commit|api client|webhook|algorithm)\b/i
    },
    {
      id: 'pptx',
      label: 'Slides / PPTX',
      shortLabel: 'Slides',
      command: '/pptx',
      keywords: ['pptx', 'powerpoint', 'slide', 'slides', 'deck', 'presentation'],
      buildInstruction: 'Build the requested PowerPoint deck (.pptx) with clear slide titles, concise body copy, and a logical flow.',
      keywordsRegex: /\b(pptx|powerpoint|ppt|slides?|slide deck|deck|presentation|keynote)\b/i
    },
    {
      id: 'docs',
      label: 'Docs',
      shortLabel: 'Docs',
      command: '/chat',
      keywords: ['doc', 'docs', 'document', 'documentation', 'report', 'markdown', 'write-up', 'proposal', 'memo', 'guide'],
      buildInstruction: 'Write the requested document in clean Markdown with headings, concrete details, and clear next steps.',
      keywordsRegex: /\b(docs?|documents?|documentation|reports?|markdown|write[\s-]?up|proposal|memo|guide|manual|whitepaper)\b/i
    },
    {
      id: 'web',
      label: 'Web',
      shortLabel: 'Web',
      command: '/web',
      keywords: ['web', 'website', 'site', 'landing page', 'html', 'web app'],
      buildInstruction: 'Build the requested website as a self-contained HTML artifact with responsive styling, accessible markup, and polished copy.',
      keywordsRegex: /\b(web|website|web[\s-]?app|site|landing page|html|homepage|microsite|portfolio page)\b/i
    }
  ];

  var TOOL_IDS = MISSION_TOOLS.map(function (tool) { return tool.id; });

  var MISSION_STAGES = [
    { id: 'plan', label: 'Break down spec', detail: 'Turn the brief into clear deliverables and checks.' },
    { id: 'build', label: 'Draft & build artifacts', detail: 'Create the deliverables with the allowed tools.' },
    { id: 'test', label: 'Self-test/compile', detail: 'Check outputs and compile results.' },
    { id: 'fix', label: 'Fix errors', detail: 'Repair failed checks and retest.' },
    { id: 'review', label: 'Pause at Review Gate', detail: 'Package the outputs and wait for review.' }
  ];

  var STOP_LABELS = {
    completed_early: 'Build finished early — outputs packaged for review.',
    time_budget_90_percent: 'Stopped at 90% of the time budget — outputs packaged for review.',
    build_failed: 'Build needs attention — packaged for review with open issues.',
    manual_stop: 'Stopped by you — outputs packaged for review.',
    pilot_kill_switch: 'Stopped by the Pilot Mode kill-switch — outputs packaged for review.',
    observe_only: 'Completed in Observe Only — plan ready, no builds executed.'
  };

  var PERSONA_STORAGE_KEYS = {
    web: 'proxima-persona',
    desktop: 'proxima.desktop.persona'
  };

  var PERSONA_DEFAULTS = {
    style: 'friday',
    voiceEnabled: true
  };

  var PERSONA_STYLES = [
    {
      id: 'professional',
      label: 'Professional',
      description: 'Clear, calm status updates with a formal tone.',
      sample: 'Understood. I will begin the mission and notify you when it is ready for review.'
    },
    {
      id: 'concise',
      label: 'Concise',
      description: 'Brief, direct acknowledgments with no extra words.',
      sample: 'On it.'
    },
    {
      id: 'friday',
      label: 'FRIDAY-Style',
      description: 'Short, calm acknowledgments with a warm assistant voice.',
      sample: 'Yes, boss.'
    }
  ];

  var PERSONA_LABELS = {};
  PERSONA_STYLES.forEach(function (item) { PERSONA_LABELS[item.id] = item.label; });

  var PERSONA_PHRASES = {
    professional: {
      start: [
        'Understood. I will begin the mission and notify you when it is ready for review.',
        'Starting the mission now. You will get a notification at the Review Gate.',
        'Mission accepted. I will work through the plan and pause for your review.'
      ],
      plan: [
        'Breaking down the specification.',
        'Building a structured plan.',
        'Plan drafted. Starting the build.'
      ],
      build: [
        'Building the requested artifacts.',
        'Drafting the deliverables now.',
        'Working through the build stage.'
      ],
      test: [
        'Running self-tests and compile checks.',
        'Validating the outputs.',
        'Checking the artifacts for errors.'
      ],
      fix: [
        'Correcting the reported errors.',
        'Applying fixes and re-running checks.',
        'Addressing the issues now.'
      ],
      review: [
        'Mission complete. The outputs are ready for your review.',
        'The mission has reached the Review Gate. Please review the outputs.',
        'All steps are complete and packaged for review.'
      ],
      timeLimit: [
        'The time budget is nearly spent. I am packaging the outputs for review.',
        'I have reached the 90% time limit and will package the work now.',
        'Time limit reached. Packaging everything for your review.'
      ],
      error: [
        'The build reported an issue. I am packaging the outputs for review.',
        'A step failed, so I am saving what is ready for your review.'
      ],
      approved: [
        'Approved. The mission is complete.',
        'Review recorded. The mission is closed.',
        'Thank you. The mission is complete.'
      ],
      done: [
        'Completed. Please review the outputs.',
        'Finished. The package is ready.',
        'All work is complete.'
      ]
    },
    concise: {
      start: [
        'On it.',
        'Started.',
        'Got it.'
      ],
      plan: [
        'Planning.',
        'Plan ready.',
        'Plan set.'
      ],
      build: [
        'Building.',
        'Drafting.',
        'On it.'
      ],
      test: [
        'Testing.',
        'Checking.',
        'Validating.'
      ],
      fix: [
        'Fixing.',
        'Patching.',
        'Retesting.'
      ],
      review: [
        'Done. Review ready.',
        'Ready for review.',
        'Finished. Take a look.'
      ],
      timeLimit: [
        'Time nearly up. Packaging.',
        'Wrapping up.',
        '90% reached. Packaging.'
      ],
      error: [
        'Issue found. Packaging.',
        'Build needs attention. Packaged.'
      ],
      approved: [
        'Approved. Done.',
        'Closed.',
        'Done.'
      ],
      done: [
        'Done.',
        'Finished.',
        'Complete.'
      ]
    },
    friday: {
      start: [
        'Yes, boss.',
        "On it—I'll notify you when it's ready for review.",
        "Got it, boss. I'll take it from here."
      ],
      plan: [
        'Mapping out the plan.',
        'Breaking it down now, boss.',
        'I have the plan.'
      ],
      build: [
        'Working on it.',
        'Building it now, boss.',
        'Drafting the outputs.'
      ],
      test: [
        'Checking the work.',
        'Running the self-test now.',
        'Testing it before I hand it over.'
      ],
      fix: [
        'Fixing that now.',
        'On it—patching the errors.',
        'I found a snag. Correcting it now.'
      ],
      review: [
        FRIDAY_FINISHED,
        'Ready for your review, boss.',
        'All set, boss—take a look.'
      ],
      timeLimit: [
        "Time's nearly up, boss—packaging what's ready.",
        "I'm wrapping up and packing the outputs.",
        "Time check—I'm packaging the results for you."
      ],
      error: [
        "I hit a snag, boss—packaging what I have.",
        "That did not finish cleanly. I saved what I have."
      ],
      approved: [
        'Approved—closing the mission.',
        'All wrapped up, boss.',
        'Done—take a look next time you need me.'
      ],
      done: [
        'Done—take a look.',
        'All done, boss.',
        'Ready when you are.'
      ]
    }
  };

  var PERSONA_COMPLETION_ALERTS = {
    professional: 'Mission complete. The outputs are ready for your review.',
    concise: 'Done. Review ready.',
    friday: FRIDAY_FINISHED
  };

  /* ---- Small helpers ------------------------------------------------------ */

  function cleanText(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function clip(value, max) {
    var text = String(value == null ? '' : value);
    if (text.length <= max) return text;
    return text.slice(0, Math.max(1, max - 1)).trimEnd() + '…';
  }

  function toInt(value, fallback) {
    var number = typeof value === 'number' ? value : parseInt(String(value == null ? '' : value), 10);
    return isFinite(number) ? Math.round(number) : fallback;
  }

  function unique(list) {
    var seen = {};
    var out = [];
    (list || []).forEach(function (item) {
      var key = String(item);
      if (seen[key]) return;
      seen[key] = true;
      out.push(item);
    });
    return out;
  }

  function normalizeBudgetMinutes(value, fallback) {
    var minutes = toInt(value, NaN);
    if (!isFinite(minutes) || minutes <= 0) minutes = toInt(fallback, DEFAULT_BUDGET_MINUTES);
    if (!isFinite(minutes) || minutes <= 0) minutes = DEFAULT_BUDGET_MINUTES;
    return Math.min(MAX_BUDGET_MINUTES, Math.max(1, minutes));
  }

  function allToolIds() {
    return TOOL_IDS.slice();
  }

  function getTool(id) {
    for (var i = 0; i < MISSION_TOOLS.length; i += 1) {
      if (MISSION_TOOLS[i].id === id) return MISSION_TOOLS[i];
    }
    return null;
  }

  function toolLabel(id) {
    var tool = getTool(id);
    return tool ? tool.label : String(id || '');
  }

  function sanitizeToolIds(list) {
    if (!Array.isArray(list)) return [];
    var wanted = {};
    list.forEach(function (item) {
      var value = String(item == null ? '' : item).trim().toLowerCase();
      if (!value) return;
      var tool = getTool(value);
      if (tool) {
        wanted[tool.id] = true;
        return;
      }
      for (var i = 0; i < MISSION_TOOLS.length; i += 1) {
        if (cleanText(MISSION_TOOLS[i].label).toLowerCase() === value) {
          wanted[MISSION_TOOLS[i].id] = true;
          return;
        }
      }
      if (value === 'slides' || value === 'slide' || value === 'powerpoint' || value === 'deck') wanted.pptx = true;
      else if (value === 'model' || value === 'openscad' || value === 'stl') wanted.cad = true;
      else if (value === 'repository' || value === 'repo') wanted.code = true;
      else if (value === 'document' || value === 'documentation') wanted.docs = true;
      else if (value === 'website' || value === 'site') wanted.web = true;
    });
    return TOOL_IDS.filter(function (id) { return wanted[id]; });
  }

  function normalizeTranscript(transcript) {
    var entries = [];
    if (Array.isArray(transcript)) {
      transcript.forEach(function (item) {
        if (item == null) return;
        if (typeof item === 'string') {
          var textOnly = cleanText(item);
          if (textOnly) entries.push({ role: '', text: textOnly });
          return;
        }
        if (typeof item === 'object') {
          var text = cleanText(item.text != null ? item.text : (item.content != null ? item.content : ''));
          if (!text) return;
          var role = cleanText(item.role || item.author || '').toLowerCase();
          if (role && role !== 'user' && role !== 'assistant' && role !== 'system') role = '';
          entries.push({ role: role, text: text });
        }
      });
    } else if (typeof transcript === 'string') {
      var raw = String(transcript).replace(/\r\n?/g, '\n').trim();
      if (raw) {
        entries.push({ role: '', text: cleanText(raw) });
      }
    }
    if (!entries.length) return '';
    var recent = entries.slice(-8).map(function (entry) {
      var prefix = entry.role ? (entry.role.charAt(0).toUpperCase() + entry.role.slice(1) + ': ') : '';
      return prefix + clip(entry.text, 900);
    });
    return clip(recent.join('\n'), 5000);
  }

  function goalFromTranscript(transcript) {
    if (Array.isArray(transcript)) {
      for (var i = transcript.length - 1; i >= 0; i -= 1) {
        var item = transcript[i];
        if (!item) continue;
        var text = cleanText(typeof item === 'string' ? item : (item.text != null ? item.text : item.content));
        if (!text) continue;
        if (typeof item === 'object' && String(item.role || '').toLowerCase() === 'assistant') continue;
        if (isMissionTrigger(text)) continue;
        return clip(text, 260);
      }
      for (var j = transcript.length - 1; j >= 0; j -= 1) {
        var fallbackItem = transcript[j];
        if (!fallbackItem) continue;
        var fallbackText = cleanText(typeof fallbackItem === 'string' ? fallbackItem : (fallbackItem.text != null ? fallbackItem.text : fallbackItem.content));
        if (fallbackText) return clip(fallbackText, 260);
      }
      return '';
    }
    var normalized = normalizeTranscript(transcript);
    if (!normalized) return '';
    return clip(normalized.split('\n').pop() || normalized, 260);
  }

  /* ---- Time budget + trigger parsing -------------------------------------- */

  function normalizeApostrophes(text) {
    return String(text == null ? '' : text).replace(/[\u2018\u2019\u02BC]/g, "'");
  }

  var MINUTES_RE = /\b(\d{1,3})\s*[- ]?\s*(minutes?|mins?|min|m)\b/i;
  var HOURS_RE = /\b(\d+(?:\.\d+)?)\s*[- ]?\s*(hours?|hrs?|hr|h)\b/i;

  function timeBudgetInText(text) {
    var raw = String(text == null ? '' : text);
    var hours = HOURS_RE.exec(raw);
    if (hours) return Math.round(parseFloat(hours[1]) * 60);
    var minutes = MINUTES_RE.exec(raw);
    if (minutes) return parseInt(minutes[1], 10);
    return null;
  }

  function parseTimeBudget(text, fallback) {
    var parsed = timeBudgetInText(text);
    if (parsed != null && isFinite(parsed) && parsed > 0) return Math.min(MAX_BUDGET_MINUTES, Math.max(1, Math.round(parsed)));
    if (fallback === undefined || fallback === null) return null;
    return normalizeBudgetMinutes(fallback, DEFAULT_BUDGET_MINUTES);
  }

  function detectMissionTools(text) {
    var raw = String(text == null ? '' : text);
    var found = [];
    MISSION_TOOLS.forEach(function (tool) {
      if (tool.keywordsRegex.test(raw)) found.push(tool.id);
    });
    return found;
  }

  function isMissionTrigger(text) {
    var raw = normalizeApostrophes(String(text == null ? '' : text)).trim();
    if (!raw) return false;
    if (/^\/mission\b/i.test(raw)) return true;
    if (/\bautonomous mission\b/i.test(raw)) return true;
    var hasTime = timeBudgetInText(raw) != null;
    var hasHeyProx = /\bhey,?\s+prox\b/i.test(raw);
    var hasYouHave = /\byou have\b/i.test(raw) && hasTime;
    var asksToBuild = /\b(build|make|create|finish|prepare|produce|assemble|complete|write|design|handle|work on)\b/i.test(raw);
    var asksToNotify = /\b(let me know|notify me|report back|ping me)\b/i.test(raw) && /\b(when|once|after|done|ready|finished)\b/i.test(raw);
    if (/^\/mission\b/i.test(raw)) return true;
    if (hasHeyProx && hasTime && (asksToBuild || asksToNotify)) return true;
    if (hasYouHave && (asksToBuild || asksToNotify || /\b(it|that|this)\b/i.test(raw))) return true;
    if (asksToBuild && /\blet me know when\b/i.test(raw)) return true;
    if (asksToBuild && asksToNotify && /\b(mission|autonomous)\b/i.test(raw)) return true;
    return false;
  }

  function stripMissionTrigger(text) {
    var raw = normalizeApostrophes(String(text == null ? '' : text));
    var stripped = raw
      .replace(/^\s*\/mission(?:\s+\d+(?:\.\d+)?\s*(?:minutes?|mins?|min|m|hours?|hrs?|hr|h))?\b/i, ' ')
      .replace(/\bhey,?\s+prox\b[,.!?]?/gi, ' ')
      .replace(/\byou\s+catch\s+that\??/gi, ' ')
      .replace(/\b(?:you\s+have|you've\s+got)\s+\d+(?:\.\d+)?\s*(?:minutes?|mins?|min|m|hours?|hrs?|hr|h)\b/gi, ' ')
      .replace(/\b(?:in|within|for|over|during)\s+(?:the\s+next\s+)?\d+(?:\.\d+)?\s*(?:minutes?|mins?|min|m|hours?|hrs?|hr|h)\b/gi, ' ')
      .replace(/\b(?:and\s+)?(?:let\s+me\s+know|notify\s+me|report\s+back|ping\s+me)\s+when\s+(?:you(?:'re|\s+are)\s+(?:done|finished)|it(?:'s|\s+is)\s+(?:done|ready)|(?:you(?:'re|\s+are)\s+ready)|(?:it's|its)\s+ready)\b/gi, ' ')
      .replace(/\b(?:and\s+)?(?:let\s+me\s+know|notify\s+me|report\s+back|ping\s+me)\b/gi, ' ')
      .replace(/\bautonomous\s+mission(?:\s+mode)?\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s,;:.!?—–-]+|[\s,;:.!?—–-]+$/g, '')
      .trim();
    var previous = '';
    while (stripped !== previous) {
      previous = stripped;
      stripped = stripped
        .replace(/^(?:and|then|so|please|to)\b[\s,;:.!?—–-]*/i, '')
        .replace(/^(?:can you|could you|would you)\b[\s,;:.!?—–-]*/i, '')
        .replace(/^[\s,;:.!?—–-]+|[\s,;:.!?—–-]+$/g, '')
        .trim();
    }
    return stripped;
  }

  function isReferentialGoal(text) {
    var stripped = cleanText(normalizeApostrophes(text)).replace(/^[\s,;:.!?—–-]+|[\s,;:.!?—–-]+$/g, '');
    if (!stripped) return true;
    if (/^(?:build|make|create|do|finish|handle|complete|prepare|work on|take care of)$/i.test(stripped)) return true;
    if (/^(?:(?:please\s+)?(?:can you\s+|could you\s+)?(?:build|make|create|do|finish|handle|complete|prepare|work on|take care of)\s+)?(?:it|that|this|them|those|these)(?:\s+(?:for me|please|and[\s\S]*))?[\s.!?,]*$/i.test(stripped)) return true;
    return false;
  }

  function extractGoalInfo(text, options) {
    options = options || {};
    var raw = String(text == null ? '' : text).trim();
    var stripped = stripMissionTrigger(raw);
    var passedBrief = cleanText(options.pastedBrief != null ? options.pastedBrief : (options.brief != null ? options.brief : ''));
    if (passedBrief && stripped && cleanText(stripped).toLowerCase() === passedBrief.toLowerCase()) passedBrief = '';
    var transcriptText = normalizeTranscript(options.transcript != null ? options.transcript : options.messages);
    var transcriptGoal = goalFromTranscript(options.transcript != null ? options.transcript : options.messages);
    var referential = isReferentialGoal(stripped);
    var goal = '';
    var spec = '';
    var usedContext = false;
    var usedTranscript = false;
    var usedBrief = false;
    var source = 'message';

    if (referential) {
      if (passedBrief) {
        usedBrief = true;
        usedContext = true;
        goal = clip(passedBrief, MAX_GOAL_CHARS);
        spec = clip(passedBrief, MAX_SPEC_CHARS);
        source = 'pasted_brief';
      } else if (transcriptText) {
        usedTranscript = true;
        usedContext = true;
        goal = clip(transcriptGoal || transcriptText, MAX_GOAL_CHARS);
        spec = clip(transcriptText, MAX_SPEC_CHARS);
        source = 'recent_transcript';
      } else {
        goal = '';
        spec = raw;
        source = 'message';
      }
    } else {
      goal = clip(stripped, MAX_GOAL_CHARS);
      spec = goal;
      if (passedBrief) {
        usedBrief = true;
        spec = clip(stripped + '\n\n' + passedBrief, MAX_SPEC_CHARS);
      }
    }

    return {
      goal: cleanText(goal),
      spec: String(spec || '').trim(),
      referential: referential,
      usedContext: usedContext,
      usedTranscript: usedTranscript,
      usedBrief: usedBrief,
      source: source,
      triggerText: raw
    };
  }

  function parseMissionBrief(text, options) {
    options = options || {};
    var raw = String(text == null ? '' : text).trim();
    var transcriptInput = options.transcript != null ? options.transcript : options.messages;
    var transcriptText = normalizeTranscript(transcriptInput);
    var pastedBrief = cleanText(options.pastedBrief != null ? options.pastedBrief : (options.brief != null ? options.brief : ''));
    var goalInfo = extractGoalInfo(raw, { transcript: transcriptInput, pastedBrief: pastedBrief });
    var textBudget = parseTimeBudget(raw, null);
    var budget;
    if (options.budgetMinutes !== undefined && options.budgetMinutes !== null && options.budgetMinutes !== '') {
      budget = normalizeBudgetMinutes(options.budgetMinutes, textBudget || DEFAULT_BUDGET_MINUTES);
    } else if (textBudget != null) {
      budget = textBudget;
    } else {
      budget = DEFAULT_BUDGET_MINUTES;
    }
    var explicitOptionTools = options.allowedTools !== undefined && options.allowedTools !== null
      ? sanitizeToolIds(options.allowedTools)
      : null;
    var toolDetectionText = [raw, goalInfo.goal, goalInfo.spec].join(' ');
    var detected = detectMissionTools(toolDetectionText);
    var allowed;
    var toolsSource;
    if (explicitOptionTools && explicitOptionTools.length) {
      allowed = explicitOptionTools;
      toolsSource = 'explicit';
    } else if (options.allowedTools !== undefined && Array.isArray(options.allowedTools) && options.allowedTools.length === 0) {
      allowed = [];
      toolsSource = 'none';
    } else if (detected.length) {
      allowed = detected;
      toolsSource = 'parsed';
    } else {
      allowed = allToolIds();
      toolsSource = 'default';
    }
    var goal = goalInfo.goal;
    var spec = goalInfo.spec || raw || transcriptText || pastedBrief;
    return {
      trigger: isMissionTrigger(raw),
      command: /^\/mission\b/i.test(raw),
      brief: raw,
      goal: goal,
      spec: spec,
      budgetMinutes: budget,
      allowedTools: allowed,
      explicitTools: toolsSource === 'explicit' || toolsSource === 'parsed',
      detectedTools: detected,
      toolsSource: toolsSource,
      usedTranscript: goalInfo.usedTranscript,
      usedBrief: goalInfo.usedBrief,
      usedContext: goalInfo.usedContext,
      source: goalInfo.source,
      hasGoal: goal.length >= 2 && !/^(it|that|this|them|those|these)\.?$/i.test(goal)
    };
  }

  /* ---- Persona ------------------------------------------------------------ */

  function normalizePersonaStyle(style) {
    var value = String(style == null ? '' : style).trim().toLowerCase();
    if (value === 'friday-style' || value === 'friday style' || value === 'friday_style') value = 'friday';
    if (PERSONA_PHRASES[value]) return value;
    return PERSONA_DEFAULTS.style;
  }

  function getPersonaStyle(style) {
    return normalizePersonaStyle(style);
  }

  function getPersonaOption(style) {
    var id = normalizePersonaStyle(style);
    for (var i = 0; i < PERSONA_STYLES.length; i += 1) {
      if (PERSONA_STYLES[i].id === id) return PERSONA_STYLES[i];
    }
    return PERSONA_STYLES[PERSONA_STYLES.length - 1];
  }

  function normalizePersonaSettings(value) {
    var settings = { style: PERSONA_DEFAULTS.style, voiceEnabled: PERSONA_DEFAULTS.voiceEnabled };
    if (typeof value === 'string') {
      settings.style = normalizePersonaStyle(value);
      return settings;
    }
    if (!value || typeof value !== 'object') return settings;
    settings.style = normalizePersonaStyle(value.style || value.persona || value.personaStyle);
    if (typeof value.voiceEnabled === 'boolean') settings.voiceEnabled = value.voiceEnabled;
    else if (typeof value.voice === 'boolean') settings.voiceEnabled = value.voice;
    else if (typeof value.voiceEnabled === 'string') settings.voiceEnabled = value.voiceEnabled !== '0' && value.voiceEnabled !== 'false';
    return settings;
  }

  function loadPersonaSettings(storage, key) {
    var target = storage;
    if (!target) {
      try {
        target = root && root.localStorage ? root.localStorage : null;
      } catch (error) {
        target = null;
      }
    }
    if (!target) return normalizePersonaSettings(null);
    try {
      var raw = target.getItem(key || PERSONA_STORAGE_KEYS.web);
      if (!raw) return normalizePersonaSettings(null);
      var parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        parsed = raw;
      }
      return normalizePersonaSettings(parsed);
    } catch (error) {
      return normalizePersonaSettings(null);
    }
  }

  function savePersonaSettings(storage, key, value) {
    var target = storage;
    if (!target) {
      try {
        target = root && root.localStorage ? root.localStorage : null;
      } catch (error) {
        target = null;
      }
    }
    var settings = normalizePersonaSettings(value);
    if (!target) return settings;
    try {
      target.setItem(key || PERSONA_STORAGE_KEYS.web, JSON.stringify(settings));
    } catch (error) {
      /* storage is optional */
    }
    return settings;
  }

  function normalizePersonaEvent(event) {
    var value = String(event == null ? '' : event).trim();
    var aliases = {
      time_limit: 'timeLimit',
      timeLimit: 'timeLimit',
      timelimit: 'timeLimit',
      finish: 'review',
      finished: 'review',
      complete: 'review',
      done: 'done',
      working: 'build',
      error: 'error',
      blocked: 'error',
      approved: 'approved'
    };
    return aliases[value] || value;
  }

  function createPersonaState() {
    return { lastByEvent: {}, lastAny: '', cursor: {} };
  }

  function pickPersonaPhrase(style, event, state) {
    var id = normalizePersonaStyle(style);
    var key = normalizePersonaEvent(event);
    var bankRoot = PERSONA_PHRASES[id] || PERSONA_PHRASES.friday;
    var bank = bankRoot[key] || bankRoot.done || bankRoot.build;
    if (!Array.isArray(bank) || !bank.length) return '';
    if (!state || typeof state !== 'object') return bank[0];
    if (!state.lastByEvent) state.lastByEvent = {};
    if (!state.cursor) state.cursor = {};
    var cursor = typeof state.cursor[key] === 'number' ? state.cursor[key] : 0;
    var phrase = bank[cursor % bank.length];
    var attempts = 0;
    while (bank.length > 1 && (phrase === state.lastByEvent[key] || phrase === state.lastAny) && attempts < bank.length) {
      cursor += 1;
      phrase = bank[cursor % bank.length];
      attempts += 1;
    }
    if (bank.length > 1 && (phrase === state.lastByEvent[key] || phrase === state.lastAny)) {
      cursor += 1;
      phrase = bank[cursor % bank.length];
    }
    state.lastByEvent[key] = phrase;
    state.lastAny = phrase;
    state.cursor[key] = (cursor + 1) % bank.length;
    return phrase;
  }

  function completionAlert(style, state) {
    var id = normalizePersonaStyle(style);
    return PERSONA_COMPLETION_ALERTS[id] || FRIDAY_FINISHED;
  }

  function personaSample(style) {
    return getPersonaOption(style).sample;
  }

  /* ---- Time budget status ------------------------------------------------- */

  function formatDuration(ms) {
    var totalSeconds = Math.max(0, Math.floor(Number(ms || 0) / 1000));
    var hours = Math.floor(totalSeconds / 3600);
    var minutes = Math.floor((totalSeconds % 3600) / 60);
    var seconds = totalSeconds % 60;
    function pad(value) { return value < 10 ? '0' + value : String(value); }
    if (hours > 0) return hours + ':' + pad(minutes) + ':' + pad(seconds);
    return pad(minutes) + ':' + pad(seconds);
  }

  function getBudgetStatus(startedAt, now, budgetMinutes) {
    var budget = normalizeBudgetMinutes(budgetMinutes, DEFAULT_BUDGET_MINUTES);
    var budgetMs = budget * 60 * 1000;
    var start = Number(startedAt);
    var current = Number(now);
    if (!isFinite(start)) start = isFinite(current) ? current : Date.now();
    if (!isFinite(current)) current = Date.now();
    var elapsedMs = Math.max(0, current - start);
    var ratio = budgetMs > 0 ? elapsedMs / budgetMs : 1;
    var shouldStop = ratio + 1e-9 >= STOP_RATIO;
    return {
      budgetMinutes: budget,
      budgetMs: budgetMs,
      elapsedMs: elapsedMs,
      remainingMs: Math.max(0, budgetMs - elapsedMs),
      ratio: ratio,
      percent: Math.min(100, Math.max(0, ratio * 100)),
      stopRatio: STOP_RATIO,
      shouldStop: shouldStop,
      expired: ratio >= 1
    };
  }

  function shouldStopForBudget(startedAt, now, budgetMinutes) {
    return getBudgetStatus(startedAt, now, budgetMinutes).shouldStop;
  }

  /* ---- Mission model, plan, self-tests, packaging ------------------------- */

  function makeMissionId(now) {
    var stamp = Number(now || Date.now()).toString(36);
    var suffix = Math.random().toString(36).slice(2, 7);
    return 'mission-' + stamp + '-' + suffix;
  }

  function selectBuildTargets(goal, allowedTools) {
    var allowed = sanitizeToolIds(allowedTools);
    if (!allowed.length) allowed = allToolIds();
    var hits = detectMissionTools(goal).filter(function (id) { return allowed.indexOf(id) !== -1; });
    if (hits.length) return hits;
    if (allowed.length <= 2) return allowed.slice();
    if (allowed.indexOf('docs') !== -1) return ['docs'];
    return [allowed[0]];
  }

  function disallowedMissionTools(parsed) {
    var detected = sanitizeToolIds(parsed && parsed.detectedTools);
    var allowed = sanitizeToolIds(parsed && parsed.allowedTools);
    if (!detected.length) return [];
    var usable = detected.filter(function (id) { return allowed.indexOf(id) !== -1; });
    return usable.length ? [] : detected;
  }

  function createMissionPlan(mission) {
    var targets = selectBuildTargets(mission.goal, mission.allowedTools);
    var deliverables = targets.map(function (toolId) {
      var tool = getTool(toolId);
      return {
        tool: toolId,
        label: tool ? tool.label : toolId,
        command: tool ? tool.command : '/chat',
        title: 'Build ' + (tool ? tool.label : toolId) + ' deliverable',
        instruction: tool ? tool.buildInstruction : 'Complete the requested deliverable.'
      };
    });
    var steps = MISSION_STAGES.map(function (stage) {
      var detail = stage.detail;
      if (stage.id === 'plan') {
        detail = 'Break "' + clip(mission.goal, 140) + '" into ' + deliverables.length + ' deliverable' + (deliverables.length === 1 ? '' : 's') + '.';
      } else if (stage.id === 'build') {
        detail = 'Create with: ' + deliverables.map(function (item) { return item.label; }).join(', ') + '.';
      } else if (stage.id === 'review') {
        detail = 'Pause, package all outputs, and wait for approval.';
      }
      return { id: stage.id, label: stage.label, detail: detail };
    });
    return {
      goal: mission.goal,
      targets: targets,
      deliverables: deliverables,
      allowedTools: mission.allowedTools.slice(),
      checks: targets.map(function (toolId) {
        return { id: toolId + '-self-test', tool: toolId, name: toolLabel(toolId) + ' self-test / compile' };
      }),
      steps: steps,
      summary: 'Plan: ' + deliverables.map(function (item) { return item.title; }).join('; ') + '.'
    };
  }

  function createMission(input, options) {
    input = input || {};
    options = options || {};
    var now = typeof options.now === 'function' ? Number(options.now()) : (Number.isFinite(options.now) ? Number(options.now) : (Number.isFinite(input.startedAt) ? Number(input.startedAt) : Date.now()));
    if (!isFinite(now)) now = Date.now();
    var allowed = sanitizeToolIds(input.allowedTools);
    if (!allowed.length) allowed = allToolIds();
    var rawGoal = cleanText(input.goal || input.brief || input.spec || '') || 'Untitled mission';
    var goal = clip(rawGoal, MAX_GOAL_CHARS);
    var spec = String(input.spec || input.goal || input.brief || goal).trim();
    if (!spec) spec = goal;
    spec = clip(spec, MAX_SPEC_CHARS);
    var budget = normalizeBudgetMinutes(input.budgetMinutes != null ? input.budgetMinutes : input.budget, DEFAULT_BUDGET_MINUTES);
    var personaStyle = normalizePersonaStyle(input.personaStyle || input.persona);
    var safetyLevel = normalizeSafetyLevel(input.safetyLevel || input.pilotLevel || input.pilot);
    var stages = MISSION_STAGES.map(function (stage) {
      return { id: stage.id, label: stage.label, status: 'pending', detail: '', startedAt: null, finishedAt: null };
    });
    stages[0].status = 'active';
    stages[0].startedAt = now;
    var mission = {
      format: FORMAT,
      id: input.id || options.id || makeMissionId(now),
      goal: goal,
      spec: spec,
      triggerText: String(input.triggerText || input.brief || input.text || '').trim(),
      budgetMinutes: budget,
      allowedTools: allowed,
      personaStyle: personaStyle,
      pilotMode: true,
      safetyLevel: safetyLevel,
      status: 'running',
      stopReason: null,
      createdAt: new Date(now).toISOString(),
      startedAt: now,
      finishedAt: null,
      elapsedMs: 0,
      currentStage: 'plan',
      stages: stages,
      plan: null,
      outputs: [],
      artifacts: [],
      logs: [],
      timeline: [],
      revisionOf: input.revisionOf || null,
      revisionNotes: cleanText(input.revisionNotes || ''),
      reverted: false,
      revertedAt: null,
      testResults: [],
      testHistory: [],
      fixAttempts: 0,
      unresolvedIssues: [],
      review: { ready: false, reason: null, packagedAt: null, approvedAt: null, summary: '' },
      package: null,
      notification: null,
      lastAck: '',
      killSwitchLatencyMs: null
    };
    mission.plan = createMissionPlan(mission);
    addMissionLog(mission, 'Mission accepted: ' + goal, { kind: 'mission', at: now });
    addTimelineEvent(mission, { at: now, kind: 'mission', label: 'Mission accepted', detail: goal });
    return mission;
  }

  function findStage(mission, stageId) {
    if (!mission || !Array.isArray(mission.stages)) return null;
    for (var i = 0; i < mission.stages.length; i += 1) {
      if (mission.stages[i].id === stageId) return mission.stages[i];
    }
    return null;
  }

  function updateStage(mission, stageId, status, detail, now) {
    var stage = findStage(mission, stageId);
    if (!stage) return null;
    var at = now != null ? now : Date.now();
    stage.status = status;
    if (detail !== undefined && detail !== null) stage.detail = String(detail);
    if (status === 'active') {
      if (!stage.startedAt) stage.startedAt = at;
      mission.currentStage = stageId;
    } else if (status === 'done' || status === 'error' || status === 'skipped') {
      stage.finishedAt = at;
      if (stage.status !== 'active' && stage.status !== 'skipped') stage.startedAt = stage.startedAt || at;
    }
    return stage;
  }

  function addMissionLog(mission, message, meta) {
    if (!mission || !Array.isArray(mission.logs)) return;
    meta = meta || {};
    var text = clip(cleanText(message), 500);
    if (!text) return;
    mission.logs.push({
      at: meta.at != null ? meta.at : Date.now(),
      kind: meta.kind || 'info',
      text: text
    });
    if (mission.logs.length > 80) mission.logs = mission.logs.slice(-80);
  }

  function addTimelineEvent(mission, event) {
    if (!mission || !event) return null;
    if (!Array.isArray(mission.timeline)) mission.timeline = [];
    var at = event.at != null ? Number(event.at) : Date.now();
    if (!isFinite(at)) at = Date.now();
    var entry = {
      at: at,
      kind: event.kind || 'step',
      label: clip(cleanText(event.label || ''), 160),
      detail: clip(cleanText(event.detail || ''), 320),
      status: cleanText(event.status || ''),
      command: clip(cleanText(event.command || ''), 240),
      file: clip(cleanText(event.file || event.artifact || ''), 160),
      tool: event.tool || '',
      stage: event.stage || ''
    };
    if (!entry.label && !entry.detail) return null;
    mission.timeline.push(entry);
    if (mission.timeline.length > 200) mission.timeline = mission.timeline.slice(-200);
    return entry;
  }

  function findDestructiveCommands(text) {
    var source = String(text == null ? '' : text);
    if (!source.trim()) return [];
    var matches = [];
    var seen = {};
    DESTRUCTIVE_COMMAND_PATTERNS.forEach(function (pattern) {
      var result = pattern.re.exec(source);
      if (!result) return;
      if (seen[pattern.label]) return;
      seen[pattern.label] = true;
      var index = typeof result.index === 'number' ? result.index : 0;
      var lineStart = source.lastIndexOf('\n', index);
      var lineEnd = source.indexOf('\n', index + result[0].length);
      var line = cleanText(source.slice(lineStart + 1, lineEnd === -1 ? source.length : lineEnd));
      var context = '';
      if (line && line.length <= 120) {
        context = line;
      } else if (line) {
        var offset = Math.max(0, index - (lineStart + 1));
        var before = line.slice(Math.max(0, offset - 36), offset);
        var after = line.slice(offset + result[0].length, offset + result[0].length + 48);
        context = cleanText(before + result[0] + after);
      } else {
        context = cleanText(result[0]);
      }
      matches.push(clip(context || cleanText(result[0]), 120) + ' — ' + pattern.label);
    });
    return matches;
  }

  function isDestructiveCommand(text) {
    return findDestructiveCommands(text).length > 0;
  }

  function normalizeSafetyLevel(value) {
    var key = cleanText(value).toLowerCase();
    if (key === 'observe-only' || key === 'observe only' || key === 'observe_only') key = 'observe';
    if (key === 'autopilot' || key === 'auto pilot' || key === 'auto_pilot') key = 'auto-pilot';
    return PILOT_SAFETY_LABELS[key] ? key : PILOT_DEFAULTS.level;
  }

  function getSafetyOption(value) {
    var id = normalizeSafetyLevel(value);
    for (var i = 0; i < PILOT_SAFETY_LEVELS.length; i += 1) {
      if (PILOT_SAFETY_LEVELS[i].id === id) return PILOT_SAFETY_LEVELS[i];
    }
    return PILOT_SAFETY_LEVELS[1];
  }

  function normalizePilotSettings(value) {
    if (typeof value === 'string') return { level: normalizeSafetyLevel(value) };
    if (!value || typeof value !== 'object') return { level: PILOT_DEFAULTS.level };
    return { level: normalizeSafetyLevel(value.level || value.safetyLevel || value.pilot) };
  }

  function loadPilotSettings(storage, key) {
    if (!storage) return normalizePilotSettings(null);
    try {
      var raw = storage.getItem(key || PILOT_SAFETY_STORAGE_KEYS.web);
      if (!raw) return normalizePilotSettings(null);
      return normalizePilotSettings(JSON.parse(raw));
    } catch (error) {
      return normalizePilotSettings(null);
    }
  }

  function savePilotSettings(storage, key, value) {
    var settings = normalizePilotSettings(value);
    if (!storage) return settings;
    try { storage.setItem(key || PILOT_SAFETY_STORAGE_KEYS.web, JSON.stringify(settings)); } catch (error) { /* optional */ }
    return settings;
  }

  var SHELL_FENCE_LANG_RE = /^(?:sh|bash|zsh|fish|shell|console|terminal|powershell|ps1|pwsh|cmd|bat|batch|nushell)$/i;
  var COMMAND_SYNTAX_RE = /(?:\s--?[A-Za-z0-9]|[|&;<>]|https?:\/\/|\s(?:~|\.{1,2})?[\\/]\S|\s\S+\.\w{1,8}\b|\s['"][^'"]+['"])/;
  var PLAIN_KNOWN_COMMAND_RE = /^(?:(?:npm|pnpm|yarn)\s+(?:install|i|add|remove|uninstall|update|upgrade|test|ci|exec|init|create)\b|(?:npm|pnpm|yarn)\s+run\s+[\w:-]+|pip3?\s+(?:install|uninstall|download|list|show|freeze)\b|pytest(?:\s+-|\s+\S+\.py\b|$)|(?:make|cmake)\s+(?:test|check|build|install|clean|all)\b|(?:python3?|node)\s+(?:-m\s+[\w.]+|--?[\w-]+|\S+\.(?:py|js|mjs|cjs|ts)\b)|git\s+(?:status|diff|log|show|branch|remote|rev-parse|ls-files|push|pull|fetch|commit|merge|rebase|tag|cherry-pick|apply|stash|clone|checkout|reset|clean|restore|add|init|rm|mv)\b|(?:docker\s+(?:build|run|compose|ps|pull|push|exec|images)\b|kubectl\s+(?:get|apply|delete|describe|logs|create|rollout)\b|terraform\s+(?:plan|apply|destroy|init|validate|state|import|output)\b)|openscad\s+-|(?:curl|wget)\s+(?:--?\w|https?:\/\/|\S+\.\S+|\S+\/\S+)?)/i;

  function stripCommandLine(value) {
    return cleanText(value).replace(/^[\s>*#-]+/, '').replace(/^[$%]\s+/, '').trim();
  }

  function cleanCommandLine(value, options) {
    options = options || {};
    var raw = cleanText(value);
    if (/^\s*#/.test(raw)) return '';
    var prompted = /^(?:[$%]|>)\s+\S/.test(raw);
    var line = stripCommandLine(value);
    if (!line || line.length < 2 || line.length > 240) return '';
    if (!SHELL_COMMAND_PREFIX_RE.test(line)) return '';
    if (options.allowArbitrary) return line;
    if (prompted) return line;
    if (findDestructiveCommands(line).length) return line;
    if (COMMAND_SYNTAX_RE.test(line)) return line;
    if (PLAIN_KNOWN_COMMAND_RE.test(line)) return line;
    return '';
  }

  function extractShellCommands(text) {
    var source = String(text == null ? '' : text);
    if (!source.trim()) return [];
    var found = [];
    var seen = {};
    function push(value, options) {
      var line = cleanCommandLine(value, options);
      if (!line) return;
      var key = line.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      found.push(clip(line, 180));
    }
    var fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
    var match;
    while ((match = fenceRe.exec(source))) {
      var lang = cleanText(match[1]).split(/\s+/)[0].toLowerCase();
      var shellFence = SHELL_FENCE_LANG_RE.test(lang);
      String(match[2] || '').split(/\r?\n/).forEach(function (line) {
        push(line, { allowArbitrary: shellFence });
      });
    }
    var inlineRe = /`([^`\n]{2,180})`/g;
    while ((match = inlineRe.exec(source))) push(match[1]);
    source.split(/\r?\n/).forEach(function (line) { push(line); });
    return found.slice(0, 40);
  }

  function classifyCommandRisk(command) {
    var text = cleanCommandLine(command) || cleanText(command);
    if (!text) return { command: '', level: 'safe', label: 'No command', reason: 'No shell command detected.', requiresConfirmation: false, sandboxed: true };
    var destructive = findDestructiveCommands(text);
    if (destructive.length) {
      return {
        command: clip(text, 180), level: 'destructive', label: 'Destructive',
        reason: destructive[0], requiresConfirmation: true, sandboxed: true
      };
    }
    for (var i = 0; i < SAFE_COMMAND_PATTERNS.length; i += 1) {
      if (SAFE_COMMAND_PATTERNS[i].re.test(text)) {
        return {
          command: clip(text, 180), level: 'safe', label: 'Safe',
          reason: SAFE_COMMAND_PATTERNS[i].label, requiresConfirmation: false, sandboxed: true
        };
      }
    }
    for (var j = 0; j < REVIEW_COMMAND_PATTERNS.length; j += 1) {
      if (REVIEW_COMMAND_PATTERNS[j].re.test(text)) {
        return {
          command: clip(text, 180), level: 'review', label: 'Review',
          reason: REVIEW_COMMAND_PATTERNS[j].label, requiresConfirmation: true, sandboxed: true
        };
      }
    }
    return {
      command: clip(text, 180), level: 'review', label: 'Review',
      reason: 'Unclassified shell command', requiresConfirmation: true, sandboxed: true
    };
  }

  function analyzeMissionCommands(text) {
    var source = String(text == null ? '' : text);
    var commands = [];
    var seen = {};
    function add(command) {
      var risk = classifyCommandRisk(command);
      var key = (risk.command || '').toLowerCase();
      if (key && !seen[key]) {
        seen[key] = true;
        commands.push(risk);
      }
    }
    extractShellCommands(source).forEach(add);
    var destructiveSource = source.split(/\r?\n/).filter(function (line) { return !/^\s*#/.test(line); }).join('\n');
    findDestructiveCommands(destructiveSource).forEach(function (item) {
      if (!commands.some(function (command) { return command.level === 'destructive'; })) add(item);
    });
    var rank = { safe: 0, review: 1, destructive: 2 };
    var highest = 'safe';
    var counts = { safe: 0, review: 0, destructive: 0 };
    commands.forEach(function (item) {
      counts[item.level] = (counts[item.level] || 0) + 1;
      if ((rank[item.level] || 0) > (rank[highest] || 0)) highest = item.level;
    });
    return {
      commands: commands,
      risk: highest,
      counts: counts,
      destructive: commands.filter(function (item) { return item.level === 'destructive'; }),
      review: commands.filter(function (item) { return item.level === 'review'; }),
      safe: commands.filter(function (item) { return item.level === 'safe'; })
    };
  }

  function normalizeArtifact(item, fallbackTool, fallbackStage) {
    if (!item) return null;
    if (typeof item === 'string') {
      var nameOnly = cleanText(item);
      if (!nameOnly) return null;
      return { name: nameOnly, mime: '', size: 0, url: '', tool: fallbackTool || '', stage: fallbackStage || '' };
    }
    if (typeof item !== 'object') return null;
    var name = cleanText(item.name || item.filename || item.fileName || 'artifact');
    if (!name) return null;
    var url = typeof item.url === 'string' && item.url.trim() ? item.url.trim() : '';
    var mime = cleanText(item.mime || item.type || '');
    var size = Number(item.size || 0);
    if (!isFinite(size) || size < 0) size = 0;
    return {
      name: name,
      mime: mime,
      size: size,
      url: url,
      tool: item.tool || fallbackTool || '',
      stage: item.stage || fallbackStage || ''
    };
  }

  function extractJobText(job) {
    if (!job) return '';
    if (typeof job === 'string') return job;
    if (typeof job.text === 'string' && job.text.trim()) return job.text;
    var result = job.result;
    if (typeof result === 'string' && result.trim()) return result;
    if (result && typeof result === 'object') {
      var keys = ['markdown', 'reply', 'final', 'message', 'summary', 'text', 'output', 'answer'];
      for (var i = 0; i < keys.length; i += 1) {
        if (typeof result[keys[i]] === 'string' && result[keys[i]].trim()) return result[keys[i]];
      }
      if (typeof result.filename === 'string' && result.filename.trim()) return 'Generated ' + result.filename.trim() + '.';
      if (typeof result.title === 'string' && result.title.trim()) return result.title.trim();
    }
    var artifacts = Array.isArray(job.artifacts) ? job.artifacts : [];
    if (artifacts.length) {
      return 'Generated ' + artifacts.map(function (item) { return (item && (item.name || item.filename)) || 'artifact'; }).join(', ') + '.';
    }
    return '';
  }

  function normalizeBackendJob(job, toolId) {
    if (!job || typeof job !== 'object') return { text: '', artifacts: [], provider: '', jobId: '', error: '' };
    var text = extractJobText(job);
    var rawArtifacts = Array.isArray(job.artifacts) ? job.artifacts : [];
    var artifacts = rawArtifacts.map(function (item) { return normalizeArtifact(item, toolId, 'build'); }).filter(Boolean);
    return {
      text: String(text || '').trim(),
      artifacts: artifacts,
      provider: job.provider || '',
      jobId: job.job_id || job.id || '',
      error: job.error || ''
    };
  }

  function normalizeGenerateResult(result, toolId, stage) {
    if (result == null) return { text: '', artifacts: [], provider: '', jobId: '', error: '' };
    if (typeof result === 'string') return { text: result.trim(), artifacts: [], provider: '', jobId: '', error: '' };
    var source = result.job && typeof result.job === 'object' ? result.job : result;
    var text = result.text != null ? String(result.text) : extractJobText(source);
    if (!text && source !== result) text = extractJobText(result);
    var rawArtifacts = Array.isArray(result.artifacts) ? result.artifacts : (Array.isArray(source.artifacts) ? source.artifacts : []);
    var artifacts = rawArtifacts.map(function (item) { return normalizeArtifact(item, toolId, stage || 'build'); }).filter(Boolean);
    return {
      text: String(text || '').trim(),
      artifacts: artifacts,
      provider: result.provider || source.provider || '',
      jobId: result.jobId || result.job_id || source.job_id || source.id || '',
      error: result.error || source.error || ''
    };
  }

  function syntheticOutputFileNames(output) {
    if (!output || output.error) return [];
    var text = String(output.text || '');
    if (!text.trim()) return [];
    var names = [];
    function add(name) {
      var clean = cleanText(name).replace(/\\/g, '/').replace(/^\.?\//, '').replace(/[`*]/g, '').trim();
      var base = clean.split('/').pop();
      if (!clean || !base || clean.indexOf('..') !== -1) return;
      if (names.indexOf(clean) === -1) names.push(clean);
    }
    if (output.tool === 'web' && /<!doctype\s+html|<html[\s>]|<body[\s>]|<main[\s>]/i.test(text)) add('index.html');
    var lines = text.replace(/\r\n?/g, '\n').split('\n');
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
      while (i < lines.length) {
        var close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
        if (close && close[1].charAt(0) === marker && close[1].length >= len) { i += 1; break; }
        i += 1;
      }
      var ext = lang === 'python' || lang === 'py' ? '.py' : lang === 'html' ? '.html' : lang === 'scad' ? '.scad' : lang === 'javascript' || lang === 'js' ? '.js' : lang === 'typescript' || lang === 'ts' ? '.ts' : lang === 'markdown' || lang === 'md' ? '.md' : '.txt';
      add(heading || ('code-' + (names.length + 1) + ext));
    }
    if (output.tool === 'pptx' && !(Array.isArray(output.artifacts) && output.artifacts.length) && ((text.match(/(?:^|\n)\s*(?:#{1,4}\s*)?(?:slide|section)\s*\d+\b/gi) || []).length >= 2 || /\bslide deck\b|\bpresentation\b/i.test(text))) add('mission-deck.pptx');
    if (output.tool === 'docs' && !(Array.isArray(output.artifacts) && output.artifacts.length) && cleanText(text).length >= 20) add('mission-notes.md');
    return names;
  }

  function recordOutput(mission, output) {
    if (!mission || !output) return null;
    output = output || {};
    var toolId = output.tool || '';
    var stage = output.stage || 'build';
    var normalizedArtifacts = (Array.isArray(output.artifacts) ? output.artifacts : [])
      .map(function (item) { return normalizeArtifact(item, toolId, stage); })
      .filter(Boolean);
    var entry = {
      id: 'out-' + (mission.outputs.length + 1),
      tool: toolId,
      stage: stage,
      text: clip(String(output.text == null ? '' : output.text), MAX_OUTPUT_TEXT),
      artifacts: normalizedArtifacts,
      provider: output.provider || '',
      jobId: output.jobId || '',
      error: cleanText(output.error || ''),
      createdAt: output.createdAt != null ? output.createdAt : Date.now()
    };
    mission.outputs.push(entry);
    normalizedArtifacts.forEach(function (artifact) {
      var key = (artifact.url || '') + '|' + artifact.name;
      var exists = mission.artifacts.some(function (item) {
        return ((item.url || '') + '|' + item.name) === key;
      });
      if (!exists) mission.artifacts.push(artifact);
    });
    if (entry.error) {
      addTimelineEvent(mission, { at: entry.createdAt, kind: 'error', status: 'failed', label: toolLabel(toolId) + ' failed', detail: entry.error, tool: toolId, stage: stage });
    }
    normalizedArtifacts.forEach(function (artifact) {
      addTimelineEvent(mission, {
        at: entry.createdAt, kind: 'file', status: stage === 'fix' ? 'edited' : 'created',
        label: (stage === 'fix' ? 'Edited ' : 'Created ') + artifact.name,
        detail: toolLabel(toolId) + (stage === 'fix' ? ' repair file' : ' build file'),
        file: artifact.name, tool: toolId, stage: stage
      });
    });
    if (!normalizedArtifacts.length) {
      syntheticOutputFileNames(entry).forEach(function (name) {
        addTimelineEvent(mission, {
          at: entry.createdAt, kind: 'file', status: stage === 'fix' ? 'edited' : 'created',
          label: (stage === 'fix' ? 'Edited ' : 'Created ') + name,
          detail: toolLabel(toolId) + (stage === 'fix' ? ' repair file' : ' build file'),
          file: name, tool: toolId, stage: stage
        });
      });
    }
    return entry;
  }

  function latestOutputForTool(mission, toolId, stage) {
    if (!mission || !Array.isArray(mission.outputs)) return null;
    for (var i = mission.outputs.length - 1; i >= 0; i -= 1) {
      var item = mission.outputs[i];
      if (item.tool !== toolId) continue;
      if (stage && item.stage !== stage) continue;
      return item;
    }
    return null;
  }

  function hasExtension(artifacts, extensions) {
    if (!Array.isArray(artifacts)) return false;
    return artifacts.some(function (artifact) {
      var name = String((artifact && artifact.name) || '').toLowerCase();
      return extensions.some(function (ext) { return name.slice(-ext.length) === ext; });
    });
  }

  function outputLooksFailed(text) {
    var lower = normalizeApostrophes(String(text == null ? '' : text)).toLowerCase();
    return /\b(?:i(?:'m| am)?\s+sorry|sorry\s*[,.!]|i\s+(?:could not|cannot|can't|was unable)|unable to\s+(?:complete|finish|build|create|generate|compile)|could(?: not|n't)\s+(?:finish|complete|build|create|generate|compile)|failed to\s+(?:build|create|generate|compile)|not able to\s+(?:finish|complete|build|create))\b/i.test(lower);
  }

  function runMissionSelfTest(mission) {
    var checks = [];
    var targets = mission && mission.plan && Array.isArray(mission.plan.targets) && mission.plan.targets.length
      ? mission.plan.targets
      : selectBuildTargets(mission ? mission.goal : '', mission ? mission.allowedTools : []);
    var anyOutput = mission && Array.isArray(mission.outputs) && mission.outputs.length > 0;
    checks.push({
      id: 'output-present',
      tool: 'mission',
      name: 'Artifacts present',
      passed: anyOutput,
      detail: anyOutput ? 'Build output captured for review.' : 'No build output was returned.'
    });
    targets.forEach(function (toolId) {
      var tool = getTool(toolId);
      var label = tool ? tool.label : toolId;
      var output = latestOutputForTool(mission, toolId);
      if (!output) {
        checks.push({
          id: toolId + '-self-test',
          tool: toolId,
          name: label + ' self-test / compile',
          passed: false,
          detail: 'No output was produced for ' + label + '.'
        });
        return;
      }
      if (output.error) {
        checks.push({
          id: toolId + '-self-test',
          tool: toolId,
          name: label + ' self-test / compile',
          passed: false,
          detail: output.error
        });
        return;
      }
      var text = String(output.text || '');
      var lower = text.toLowerCase();
      var compact = cleanText(text);
      var artifacts = output.artifacts || [];
      var failure = outputLooksFailed(text);
      var passed = false;
      var detail = '';
      if (toolId === 'cad') {
        var cadArtifact = hasExtension(artifacts, ['.stl', '.scad']);
        var cadSource = /(?:^|\n)\s*module\s+[a-z_]\w*\s*\(|\b(?:cube|cylinder|sphere|polyhedron|linear_extrude|rotate_extrude|difference|union|intersection|translate|rotate|scale|hull|minkowski|offset)\s*\(|\b(?:include|use)\s*<[^>]+>|\$fn\s*=/i.test(text);
        var cadCompileSummary = /\b[a-z0-9._-]+\.(?:stl|scad)\b/i.test(text) && /\b(?:compiled|generated|exported|saved|built|created|ready|triangles?|manifold|watertight)\b/i.test(text);
        passed = cadArtifact || (!failure && compact.length >= 12 && (cadSource || cadCompileSummary));
        detail = passed
          ? (cadArtifact ? 'STL or SCAD artifact is ready.' : (cadSource ? 'OpenSCAD source is ready.' : 'CAD compile summary is ready.'))
          : (failure ? 'CAD output reported a failure; a working model is needed.' : 'No compile-ready CAD source, STL artifact, or compile summary yet.');
      } else if (toolId === 'pptx') {
        var pptxArtifact = hasExtension(artifacts, ['.pptx']);
        var slideMarkers = (text.match(/(?:^|\n)\s*(?:#{1,4}\s*)?(?:slide|section)\s*\d+\b/gi) || []).length;
        var headingMarkers = (text.match(/(?:^|\n)\s*#{1,4}\s+\S/g) || []).length;
        var separators = (text.match(/(?:^|\n)\s*---+\s*(?:\n|$)/g) || []).length;
        var mentionsSlides = /\.pptx\b|\bslide deck\b|\bpresentation\b|\bslides?\b/i.test(text);
        var deckStructure = slideMarkers >= 2 || separators >= 2 || (headingMarkers >= 2 && mentionsSlides);
        passed = pptxArtifact || (!failure && compact.length >= 40 && deckStructure);
        detail = passed
          ? (pptxArtifact ? 'PPTX artifact is ready.' : 'Slide deck outline is ready for review.')
          : (failure ? 'Slide output reported a failure; a working deck is needed.' : 'No PPTX artifact or slide-by-slide deck outline yet.');
      } else if (toolId === 'web') {
        var webArtifact = hasExtension(artifacts, ['.html', '.htm', '.zip']);
        var webTags = (lower.match(/<(?:section|header|nav|main|div|article|h1|h2|style|script)\b/g) || []).length;
        var webDoc = /<!doctype\s+html|<html[\s>]|<body[\s>]|<main[\s>]/.test(lower) || (webTags >= 2 && /<\/[a-z][^>]*>/.test(lower));
        passed = webArtifact || (!failure && compact.length >= 30 && webDoc);
        detail = passed
          ? (webArtifact ? 'Website artifact is ready.' : 'Website HTML is ready for review.')
          : (failure ? 'Web output reported a failure; a working page is needed.' : 'No HTML artifact or complete page markup yet.');
      } else if (toolId === 'code') {
        var codeArtifact = hasExtension(artifacts, ['.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.sh', '.rs', '.go', '.java', '.c', '.cpp', '.h', '.cs', '.rb', '.php', '.sql', '.yaml', '.yml', '.html', '.css', '.zip']);
        var codeBlocks = (text.match(/```[\s\S]*?```/g) || []).filter(function (block) { return compactBlock(block).length >= 20; });
        passed = codeArtifact || (!failure && codeBlocks.length > 0);
        detail = passed
          ? (codeArtifact ? 'Code artifact is ready.' : 'Fenced code output is ready for review.')
          : (failure ? 'Code output reported a failure; working code is needed.' : 'No code artifact or fenced code file yet.');
      } else {
        var docsArtifact = hasExtension(artifacts, ['.md', '.txt', '.pdf', '.docx', '.rtf']);
        var docsWords = (compact.match(/\b\w+\b/g) || []).length;
        passed = docsArtifact || (!failure && compact.length >= 20 && docsWords >= 4);
        detail = passed
          ? (docsArtifact ? 'Document artifact is ready.' : 'Document output is ready.')
          : (failure ? 'Document output reported a failure; finished copy is needed.' : 'No finished document output yet.');
      }
      checks.push({
        id: toolId + '-self-test',
        tool: toolId,
        name: label + ' self-test / compile',
        passed: passed,
        detail: detail
      });
    });
    return checks;
  }

  function compactBlock(block) {
    return String(block || '').replace(/```[a-z0-9_-]*/gi, '').trim();
  }

  function buildMissionPrompt(mission, stage, toolId, options) {
    options = options || {};
    var tool = getTool(toolId);
    if (!tool) tool = MISSION_TOOLS[MISSION_TOOLS.length - 1];
    var goal = clip(cleanText(mission.goal), 600);
    var specText = String(mission.spec || mission.goal || '').trim();
    if (specText.length > 1800) specText = specText.slice(0, 1800) + '…';
    var issues = Array.isArray(options.issues) ? options.issues : [];
    var priorText = options.priorText ? String(options.priorText).slice(0, 800) : '';
    var header = stage === 'fix' ? 'Fix and complete: ' + goal : goal;
    var lines = [];
    lines.push(header + '.');
    lines.push('Autonomous Mission Mode — ' + (stage === 'fix' ? 'repair step' : 'build step') + '.');
    if (stage === 'fix' && issues.length) {
      lines.push('Self-test failures to fix:');
      issues.slice(0, 6).forEach(function (issue) { lines.push('- ' + clip(issue, 260)); });
      if (priorText) lines.push('Previous output excerpt: ' + clip(priorText, 800));
    }
    lines.push('Deliverable (' + tool.label + '): ' + tool.buildInstruction);
    lines.push('Pilot Mode safety level: ' + getSafetyOption(mission.safetyLevel).label + '. Never run a destructive command without explicit confirmation.');
    if (stage !== 'fix') {
      lines.push('Allowed tools: ' + (mission.allowedTools || []).map(toolLabel).join(', ') + '.');
    }
    if (specText && cleanText(specText) !== goal) lines.push('Brief context: ' + specText);
    lines.push('Complete the deliverable now and self-check it before replying.');
    return tool.command + ' ' + clip(lines.join('\n'), 3700);
  }

  function packageMissionOutputs(mission, options) {
    options = options || {};
    var now = options.now != null ? options.now : Date.now();
    var reason = options.reason || mission.stopReason || 'completed_early';
    var stopLabel = STOP_LABELS[reason] || STOP_LABELS.completed_early;
    var styleId = normalizePersonaStyle(mission.personaStyle);
    var styleLabel = PERSONA_LABELS[styleId] || styleId;
    var elapsedMs = Math.max(0, now - mission.startedAt);
    var stageSummary = (mission.stages || []).map(function (stage) {
      return { id: stage.id, label: stage.label, status: stage.status, detail: stage.detail || '' };
    });
    var outputs = (mission.outputs || []).map(function (output) {
      return {
        id: output.id,
        tool: output.tool,
        toolLabel: toolLabel(output.tool),
        stage: output.stage,
        text: output.text,
        error: output.error || '',
        provider: output.provider || '',
        jobId: output.jobId || '',
        artifacts: (output.artifacts || []).map(function (artifact) {
          return { name: artifact.name, mime: artifact.mime, size: artifact.size, url: artifact.url, tool: artifact.tool };
        })
      };
    });
    var artifacts = (mission.artifacts || []).map(function (artifact) {
      return { name: artifact.name, mime: artifact.mime, size: artifact.size, url: artifact.url, tool: artifact.tool, stage: artifact.stage };
    });
    var tests = (mission.testResults || []).map(function (check) {
      return { id: check.id, tool: check.tool, name: check.name, passed: Boolean(check.passed), detail: check.detail || '' };
    });
    var lines = [];
    lines.push('# Autonomous Mission Package');
    lines.push('');
    lines.push('**Goal:** ' + mission.goal);
    lines.push('**Status:** ' + (mission.status === 'completed' ? 'Approved' : 'Awaiting review'));
    lines.push('**Stop reason:** ' + stopLabel);
    lines.push('**Time budget:** ' + mission.budgetMinutes + ' minutes · elapsed ' + formatDuration(elapsedMs));
    lines.push('**Allowed tools:** ' + (mission.allowedTools || []).map(toolLabel).join(', '));
    lines.push('**Persona:** ' + styleLabel);
    lines.push('**Mission ID:** ' + mission.id);
    lines.push('');
    lines.push('## Plan');
    ((mission.plan && mission.plan.deliverables) || []).forEach(function (item) {
      lines.push('- ' + item.title + ' (' + item.label + ')');
    });
    if (!mission.plan || !mission.plan.deliverables || !mission.plan.deliverables.length) lines.push('- No deliverables were planned.');
    lines.push('');
    lines.push('## Stages');
    stageSummary.forEach(function (stage) {
      lines.push('- [' + stage.status + '] ' + stage.label + (stage.detail ? ' — ' + stage.detail : ''));
    });
    lines.push('');
    lines.push('## Outputs');
    if (!outputs.length) {
      lines.push('No outputs were returned before the Review Gate.');
    } else {
      outputs.forEach(function (output) {
        lines.push('### ' + output.toolLabel + ' · ' + output.stage);
        if (output.error) lines.push('**Error:** ' + output.error);
        if (output.text) {
          lines.push('');
          lines.push(clip(output.text, 1800));
        }
        output.artifacts.forEach(function (artifact) {
          lines.push('- Artifact: `' + artifact.name + '`' + (artifact.url ? ' — ' + artifact.url : ''));
        });
        lines.push('');
      });
    }
    lines.push('## Self-tests / compile checks');
    if (!tests.length) {
      lines.push('- Not run before the Review Gate.');
    } else {
      tests.forEach(function (check) {
        lines.push('- [' + (check.passed ? 'PASS' : 'FAIL') + '] ' + check.name + ' — ' + check.detail);
      });
    }
    if (mission.unresolvedIssues && mission.unresolvedIssues.length) {
      lines.push('');
      lines.push('## Open issues');
      mission.unresolvedIssues.forEach(function (issue) { lines.push('- ' + issue); });
    }
    lines.push('');
    lines.push('## Review Gate');
    lines.push(mission.status === 'completed'
      ? 'Approved by the reviewer at ' + new Date(mission.review && mission.review.approvedAt ? mission.review.approvedAt : now).toISOString() + '.'
      : 'Paused at the Review Gate. Approve the package or start another mission with changes.');
    lines.push('');
    lines.push('_Packaged by Proxima Autonomous Mission Mode._');
    var summary = lines.join('\n');
    var pkg = {
      format: FORMAT,
      version: FORMAT_VERSION,
      missionId: mission.id,
      goal: mission.goal,
      spec: mission.spec,
      status: mission.status === 'completed' ? 'approved' : 'awaiting_review',
      createdAt: mission.createdAt,
      packagedAt: new Date(now).toISOString(),
      elapsedMs: elapsedMs,
      budgetMinutes: mission.budgetMinutes,
      allowedTools: mission.allowedTools.slice(),
      personaStyle: styleId,
      pilotMode: true,
      safetyLevel: normalizeSafetyLevel(mission.safetyLevel),
      stopReason: reason,
      stopLabel: stopLabel,
      stages: stageSummary,
      plan: mission.plan ? { targets: mission.plan.targets.slice(), deliverables: mission.plan.deliverables.slice(), summary: mission.plan.summary } : null,
      outputs: outputs,
      artifacts: artifacts,
      tests: tests,
      fixAttempts: mission.fixAttempts || 0,
      unresolvedIssues: (mission.unresolvedIssues || []).slice(),
      reviewGate: {
        requiresReview: true,
        status: mission.status === 'completed' ? 'approved' : 'awaiting_review',
        reason: reason,
        label: stopLabel
      },
      summary: summary
    };
    mission.package = pkg;
    mission.review = {
      ready: true,
      reason: reason,
      packagedAt: now,
      approvedAt: mission.review && mission.review.approvedAt ? mission.review.approvedAt : null,
      summary: summary
    };
    return pkg;
  }

  function finalizeMissionAtReview(mission, options) {
    options = options || {};
    var now = options.now != null ? options.now : Date.now();
    var reason = options.reason || mission.stopReason || 'completed_early';
    var stopLabel = STOP_LABELS[reason] || STOP_LABELS.completed_early;
    mission.stages.forEach(function (stage) {
      if (stage.id === 'review') return;
      if (stage.status === 'active') {
        stage.status = 'skipped';
        stage.detail = stopLabel;
        stage.finishedAt = now;
      }
    });
    var reviewStage = findStage(mission, 'review');
    if (reviewStage) {
      reviewStage.status = 'active';
      reviewStage.startedAt = reviewStage.startedAt || now;
      reviewStage.detail = stopLabel;
    }
    mission.stopReason = reason;
    mission.status = 'awaiting_review';
    mission.finishedAt = now;
    mission.elapsedMs = Math.max(0, now - mission.startedAt);
    mission.currentStage = 'review';
    var pkg = packageMissionOutputs(mission, { now: now, reason: reason });
    var alert = completionAlert(mission.personaStyle, options.personaState);
    var notification = {
      title: 'Proxima · Mission ready for review',
      body: alert,
      spoken: alert,
      goal: mission.goal,
      missionId: mission.id,
      reason: reason
    };
    mission.notification = notification;
    mission.lastAck = alert;
    addMissionLog(mission, 'Review Gate open — ' + stopLabel, { kind: 'review', at: now });
    return { mission: mission, package: pkg, alert: alert, notification: notification };
  }

  function approveMission(mission, options) {
    options = options || {};
    if (!mission || mission.status !== 'awaiting_review') {
      return { mission: mission, phrase: '', alert: '' };
    }
    var now = options.now != null ? options.now : Date.now();
    mission.status = 'completed';
    mission.finishedAt = now;
    mission.elapsedMs = Math.max(0, now - mission.startedAt);
    var stage = findStage(mission, 'review');
    if (stage) {
      stage.status = 'done';
      stage.detail = 'Approved at the Review Gate.';
      stage.finishedAt = now;
    }
    mission.review = mission.review || {};
    mission.review.approvedAt = now;
    mission.review.ready = true;
    var pkg = packageMissionOutputs(mission, { now: now, reason: mission.stopReason || 'completed_early' });
    pkg.status = 'approved';
    pkg.reviewGate.status = 'approved';
    mission.package = pkg;
    mission.review.summary = pkg.summary;
    var phrase = pickPersonaPhrase(mission.personaStyle, 'approved', options.personaState);
    mission.lastAck = phrase;
    addMissionLog(mission, 'Approved at the Review Gate.', { kind: 'review', at: now });
    addMissionLog(mission, 'Proxima: ' + phrase, { kind: 'persona', at: now });
    return { mission: mission, phrase: phrase, alert: phrase };
  }

  function buildRevisionRequest(mission, notes) {
    if (!mission) return null;
    var cleanNotes = cleanText(notes);
    if (!cleanNotes) return null;
    var goal = cleanText(mission.goal) || 'Mission revision';
    var baseSpec = cleanText(mission.spec) || goal;
    var spec = (baseSpec.length > 5200 ? baseSpec.slice(0, 5200) + '…' : baseSpec) + '\n\nRevision notes from reviewer:\n' + cleanNotes;
    return {
      goal: goal,
      spec: clip(spec, MAX_SPEC_CHARS),
      triggerText: 'Revise: ' + clip(cleanNotes, 500),
      brief: clip(goal + '\n\nRevision notes: ' + cleanNotes, 2000),
      budgetMinutes: Number(mission.budgetMinutes) || DEFAULT_BUDGET_MINUTES,
      allowedTools: Array.isArray(mission.allowedTools) ? mission.allowedTools.slice() : [],
      safetyLevel: normalizeSafetyLevel(mission.safetyLevel),
      revisionOf: mission.id || null,
      revisionNotes: cleanNotes
    };
  }

  function revertMission(mission, options) {
    if (!mission) return null;
    options = options || {};
    var now = options.now != null ? Number(options.now) : Date.now();
    if (!isFinite(now)) now = Date.now();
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
    addTimelineEvent(mission, { at: now, kind: 'review', status: 'reverted', label: 'Changes reverted', detail: 'Generated outputs and artifacts were removed.' });
    addMissionLog(mission, 'Changes reverted; mission outputs and artifacts were removed.', { kind: 'review', at: now });
    return mission;
  }

  function missionPackageFilename(mission, extension) {
    var slug = cleanText(mission && mission.goal ? mission.goal : 'mission').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'mission';
    return 'proxima-mission-' + slug + (extension || '.md');
  }

  function missionPackageMarkdown(mission) {
    if (!mission) return '';
    if (!mission.package || mission.package.status !== (mission.status === 'completed' ? 'approved' : 'awaiting_review')) {
      packageMissionOutputs(mission);
    }
    return mission.package.summary;
  }

  function missionPackageJson(mission) {
    if (!mission) return '';
    if (!mission.package) packageMissionOutputs(mission);
    return JSON.stringify(mission.package, null, 2);
  }

  /* ---- Browser speech helpers --------------------------------------------- */

  function speakWithBrowser(win, text) {
    var target = win || root;
    if (!target || !text) return false;
    try {
      var synth = target.speechSynthesis;
      if (!synth || typeof target.SpeechSynthesisUtterance === 'undefined') return false;
      try { synth.cancel(); } catch (error) { /* ignore */ }
      var utterance = new target.SpeechSynthesisUtterance(String(text));
      utterance.lang = 'en-US';
      utterance.rate = 1.02;
      utterance.pitch = 1;
      synth.speak(utterance);
      return true;
    } catch (error) {
      return false;
    }
  }

  function defaultNotify(win, payload) {
    try {
      var NotificationCtor = win && win.Notification;
      if (!NotificationCtor) return false;
      if (NotificationCtor.permission === 'granted') {
        new NotificationCtor(payload.title || 'Proxima', { body: payload.body || '', icon: '/icon-192.png' });
        return true;
      }
    } catch (error) {
      /* notifications are optional */
    }
    return false;
  }

  function safeStorage(options, win) {
    if (options && options.storage) return options.storage;
    try {
      return win && win.localStorage ? win.localStorage : null;
    } catch (error) {
      return null;
    }
  }

  /* ---- DOM controller ----------------------------------------------------- */

  function initMissionPanel(options) {
    options = options || {};
    var win = options.window || (typeof window !== 'undefined' ? window : root);
    var doc = options.document || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    function byId(id) { return doc.getElementById(id); }
    var els = {
      panel: byId('mission-panel'),
      trigger: byId('mission-button'),
      close: byId('mission-close'),
      setup: byId('mission-setup'),
      brief: byId('mission-brief'),
      budget: byId('mission-budget'),
      voice: byId('mission-voice-button'),
      start: byId('mission-start-button'),
      setupStatus: byId('mission-setup-status'),
      run: byId('mission-run'),
      runGoal: byId('mission-run-goal'),
      timeLabel: byId('mission-time-label'),
      progress: byId('mission-progress'),
      progressBar: byId('mission-progress-bar'),
      statusBadge: byId('mission-status-badge'),
      ack: byId('mission-persona-ack'),
      stages: byId('mission-stages'),
      outputs: byId('mission-outputs'),
      log: byId('mission-log'),
      artifacts: byId('mission-artifacts'),
      reviewGate: byId('mission-review-gate'),
      reviewTitle: byId('mission-review-title'),
      reviewSummary: byId('mission-review-summary'),
      reviewIssues: byId('mission-review-issues'),
      approve: byId('mission-approve-button'),
      download: byId('mission-download-button'),
      copy: byId('mission-copy-button'),
      newButton: byId('mission-new-button'),
      stop: byId('mission-stop-button'),
      reopenReview: byId('mission-open-review-screen'),
      pilotStatus: byId('mission-pilot-status'),
      screenBorder: byId('pilot-screen-border'),
      safetyLevel: byId('mission-safety-level'),
      destructiveGate: byId('mission-destructive-gate'),
      destructiveTitle: byId('mission-destructive-title'),
      destructiveDetail: byId('mission-destructive-detail'),
      destructiveCommand: byId('mission-destructive-command'),
      destructiveConfirm: byId('mission-destructive-confirm'),
      destructiveCancel: byId('mission-destructive-cancel'),
      live: byId('mission-live')
    };
    if (!els.panel) return null;
    var toolInputs = Array.prototype.slice.call(els.panel.querySelectorAll('input[name="mission-tool"]'));
    if (els.budget && !els.budget.querySelector('option[value="30"]')) {
      // The static markup carries 15, 30, and 60; keep a safe fallback.
      var option = doc.createElement('option');
      option.value = '30';
      option.textContent = '30 minutes';
      els.budget.appendChild(option);
    }

    var nowFn = typeof options.now === 'function' ? options.now : function () { return Date.now(); };
    var personaStorageKey = options.personaStorageKey || PERSONA_STORAGE_KEYS.web;
    var storage = safeStorage(options, win);
    var personaState = createPersonaState();
    var safetyStorageKey = options.pilotStorageKey || PILOT_SAFETY_STORAGE_KEYS.web;
    var pilotSettings = loadPilotSettings(storage, safetyStorageKey);
    var activeMission = null;
    var lastKillSwitchLatencyMs = null;
    var perfNow = typeof options.perfNow === 'function' ? options.perfNow : function () {
      return win && win.performance && typeof win.performance.now === 'function' ? win.performance.now() : nowFn();
    };
    var runToken = 0;
    var runAbort = null;
    var timerId = null;
    var timerEvery = options.tickIntervalMs || 1000;
    var touched = { budget: false, tools: false };
    var voiceActive = false;
    var recognition = null;
    var finalizedForToken = -1;
    var setupStatusTimer = null;
    var escapeKillAt = 0;
    var pendingDestructive = null;

    function getPersona() {
      if (typeof options.getPersonaSettings === 'function') {
        try { return normalizePersonaSettings(options.getPersonaSettings()); } catch (error) { /* fall through */ }
      }
      var fallback = loadPersonaSettings(storage, personaStorageKey);
      if (options.defaultPersonaStyle) fallback.style = normalizePersonaStyle(options.defaultPersonaStyle);
      return fallback;
    }

    function getTranscript() {
      if (typeof options.getTranscript !== 'function') return '';
      try { return options.getTranscript(); } catch (error) { return ''; }
    }

    function speak(text, force) {
      if (!text) return false;
      var persona = getPersona();
      if (!force && !persona.voiceEnabled) return false;
      if (typeof options.speak === 'function') {
        try { options.speak(text); return true; } catch (error) { /* fall through */ }
      }
      return speakWithBrowser(win, text);
    }

    function notify(payload) {
      if (typeof options.notify === 'function') {
        try {
          var maybe = options.notify(payload);
          if (maybe && typeof maybe.catch === 'function') maybe.catch(function () {});
          return;
        } catch (error) { /* fall through */ }
      }
      defaultNotify(win, payload);
    }

    function announce(text) {
      if (els.live) {
        els.live.textContent = '';
        var value = String(text || '');
        win.setTimeout(function () { if (els.live) els.live.textContent = value; }, 20);
      }
      if (typeof options.announce === 'function') {
        try { options.announce(text); } catch (error) { /* ignore */ }
      }
    }

    function setSetupStatus(message, tone) {
      if (!els.setupStatus) return;
      if (setupStatusTimer) { win.clearTimeout(setupStatusTimer); setupStatusTimer = null; }
      els.setupStatus.textContent = message || '';
      els.setupStatus.hidden = !message;
      if (tone) els.setupStatus.dataset.tone = tone;
      else delete els.setupStatus.dataset.tone;
    }

    function setComposerStatus(message, tone) {
      if (typeof options.onStatus === 'function') {
        try { options.onStatus(message, tone || 'info'); } catch (error) { /* ignore */ }
      }
    }

    function getSelectedTools() {
      return toolInputs.filter(function (input) { return input.checked; }).map(function (input) { return input.value; });
    }

    function setSelectedTools(toolIds) {
      var ids = sanitizeToolIds(toolIds);
      if (!ids.length) ids = allToolIds();
      toolInputs.forEach(function (input) { input.checked = ids.indexOf(input.value) !== -1; });
    }

    function setBudgetSelect(minutes) {
      if (!els.budget) return;
      var budget = normalizeBudgetMinutes(minutes, DEFAULT_BUDGET_MINUTES);
      var value = String(budget);
      if (!els.budget.querySelector('option[value="' + value + '"]')) {
        var option = doc.createElement('option');
        option.value = value;
        option.textContent = budget + ' minutes';
        els.budget.appendChild(option);
      }
      els.budget.value = value;
    }

    function selectedBudget() {
      return normalizeBudgetMinutes(els.budget ? els.budget.value : DEFAULT_BUDGET_MINUTES, DEFAULT_BUDGET_MINUTES);
    }

    function clear(element) {
      if (!element) return;
      while (element.firstChild) element.removeChild(element.firstChild);
    }

    function el(tag, className, text) {
      var node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    }

    function stageStatusLabel(status) {
      if (status === 'active') return 'Active';
      if (status === 'done') return 'Done';
      if (status === 'error') return 'Needs attention';
      if (status === 'skipped') return 'Skipped';
      return 'Pending';
    }

    function statusBadgeText(status) {
      if (status === 'running') return 'Running';
      if (status === 'awaiting_review') return 'Review Gate';
      if (status === 'completed') return 'Approved';
      return 'Idle';
    }

    function renderSetupVisibility() {
      var hasMission = Boolean(activeMission);
      if (els.setup) els.setup.hidden = hasMission;
      if (els.run) els.run.hidden = !hasMission;
    }

    function renderTimer() {
      if (!activeMission) return;
      var mission = activeMission;
      var status = getBudgetStatus(mission.startedAt, nowFn(), mission.budgetMinutes);
      var label = 'Time budget: ' + formatDuration(status.remainingMs) + ' left · ' + Math.round(status.percent) + '% used';
      if (els.timeLabel) els.timeLabel.textContent = label;
      if (els.progressBar) els.progressBar.style.width = Math.min(100, Math.max(0, status.percent)) + '%';
      if (els.progress) {
        els.progress.setAttribute('aria-valuenow', String(Math.round(status.percent)));
        els.progress.classList.toggle('is-warning', mission.status === 'running' && status.shouldStop);
        els.progress.classList.toggle('is-review', mission.status !== 'running');
      }
      if (mission.status === 'running' && status.shouldStop) {
        finalizeCurrent('time_budget_90_percent');
      }
    }

    function renderStages(mission) {
      if (!els.stages) return;
      clear(els.stages);
      (mission.stages || []).forEach(function (stage, index) {
        var item = el('li', 'mission-stage is-' + stage.status);
        item.dataset.stage = stage.id;
        item.dataset.status = stage.status;
        var marker = el('span', 'mission-stage-marker', String(index + 1));
        marker.setAttribute('aria-hidden', 'true');
        var copy = el('div', 'mission-stage-copy');
        copy.appendChild(el('strong', 'mission-stage-title', stage.label));
        if (stage.detail) copy.appendChild(el('span', 'mission-stage-detail', stage.detail));
        item.appendChild(marker);
        item.appendChild(copy);
        item.appendChild(el('span', 'mission-stage-status', stageStatusLabel(stage.status)));
        els.stages.appendChild(item);
      });
    }

    function renderOutputs(mission) {
      if (!els.outputs) return;
      clear(els.outputs);
      if (!mission.outputs.length) {
        els.outputs.appendChild(el('p', 'mission-empty', mission.status === 'running' ? 'Outputs appear here as each stage finishes.' : 'No outputs were returned before the Review Gate.'));
        return;
      }
      mission.outputs.forEach(function (output) {
        var details = el('details', 'mission-output' + (output.error ? ' is-error' : ''));
        details.open = mission.outputs.length <= 2;
        var summary = el('summary', 'mission-output-summary');
        summary.appendChild(el('span', 'mission-output-tool', toolLabel(output.tool)));
        summary.appendChild(el('span', 'mission-output-stage', output.stage === 'fix' ? 'Fix' : 'Build'));
        if (output.error) summary.appendChild(el('span', 'mission-output-badge', 'Error'));
        else if (output.artifacts.length) summary.appendChild(el('span', 'mission-output-badge', output.artifacts.length + ' file' + (output.artifacts.length === 1 ? '' : 's')));
        details.appendChild(summary);
        var body = el('div', 'mission-output-body');
        if (output.error) body.appendChild(el('pre', 'mission-output-text', output.error));
        else if (output.text) body.appendChild(el('pre', 'mission-output-text', output.text));
        if (output.artifacts.length) {
          var list = el('ul', 'mission-output-files');
          output.artifacts.forEach(function (artifact) {
            list.appendChild(el('li', '', artifact.name + (artifact.mime ? ' · ' + artifact.mime : '')));
          });
          body.appendChild(list);
        }
        details.appendChild(body);
        els.outputs.appendChild(details);
      });
    }

    function renderArtifacts(mission) {
      if (!els.artifacts) return;
      clear(els.artifacts);
      if (!mission.artifacts.length) {
        els.artifacts.appendChild(el('p', 'mission-empty', mission.status === 'running' ? 'Artifacts will be packaged here.' : 'No downloadable artifacts were returned.'));
        return;
      }
      var list = el('ul', 'mission-artifact-list');
      mission.artifacts.forEach(function (artifact) {
        var item = el('li', 'mission-artifact');
        var copy = el('div', 'mission-artifact-copy');
        copy.appendChild(el('strong', '', artifact.name));
        var meta = [];
        if (artifact.tool) meta.push(toolLabel(artifact.tool));
        if (artifact.mime) meta.push(artifact.mime);
        if (artifact.size) meta.push(formatBytes(artifact.size));
        copy.appendChild(el('small', '', meta.join(' · ') || 'Artifact'));
        item.appendChild(copy);
        if (artifact.url) {
          var button = el('button', 'btn btn-secondary btn-small mission-artifact-save', 'Save');
          button.type = 'button';
          button.addEventListener('click', function () {
            if (typeof options.saveArtifact === 'function') {
              try {
                var result = options.saveArtifact(artifact, button);
                if (result && typeof result.catch === 'function') result.catch(function () {});
              } catch (error) {
                button.textContent = 'Save failed';
              }
            } else {
              try {
                win.open(artifact.url, '_blank', 'noopener');
              } catch (error) { /* ignore */ }
            }
          });
          item.appendChild(button);
        }
        list.appendChild(item);
      });
      els.artifacts.appendChild(list);
    }

    function renderLog(mission) {
      if (!els.log) return;
      clear(els.log);
      var logs = mission.logs.slice(-30);
      if (!logs.length) {
        els.log.appendChild(el('li', 'mission-log-empty', 'No activity yet.'));
        return;
      }
      logs.forEach(function (entry) {
        var item = el('li', 'mission-log-item is-' + (entry.kind || 'info'));
        item.appendChild(el('span', 'mission-log-text', entry.text));
        els.log.appendChild(item);
      });
      els.log.scrollTop = els.log.scrollHeight;
    }

    function renderReview(mission) {
      if (!els.reviewGate) return;
      var ready = mission.status === 'awaiting_review' || mission.status === 'completed';
      els.reviewGate.hidden = !ready;
      if (!ready) return;
      var approved = mission.status === 'completed';
      if (els.reviewTitle) els.reviewTitle.textContent = approved ? 'Review Gate · Approved' : 'Review Gate';
      var pkg = mission.package;
      var summary = pkg ? pkg.stopLabel : (STOP_LABELS[mission.stopReason] || '');
      if (els.reviewSummary) {
        els.reviewSummary.textContent = summary + ' ' + (mission.artifacts.length ? mission.artifacts.length + ' artifact' + (mission.artifacts.length === 1 ? '' : 's') + ' packaged.' : 'Summary package ready to download.');
      }
      if (els.reviewIssues) {
        clear(els.reviewIssues);
        var issues = mission.unresolvedIssues || [];
        els.reviewIssues.hidden = !issues.length;
        issues.forEach(function (issue) {
          els.reviewIssues.appendChild(el('li', '', issue));
        });
      }
      if (els.approve) {
        els.approve.disabled = approved;
        els.approve.textContent = approved ? 'Approved' : 'Approve & finish';
      }
      if (els.stop) els.stop.hidden = true;
    }

    function syncSafetySelect() {
      if (els.safetyLevel) els.safetyLevel.value = pilotSettings.level;
    }

    function setPilotActive(active, level) {
      var safety = getSafetyOption(level || pilotSettings.level);
      if (els.screenBorder) {
        els.screenBorder.hidden = !active;
        els.screenBorder.dataset.level = safety.id;
        els.screenBorder.classList.toggle('is-active', active);
      }
      if (doc && doc.body && doc.body.classList) {
        doc.body.classList.toggle('pilot-mode-active', Boolean(active));
        PILOT_SAFETY_LEVELS.forEach(function (item) {
          doc.body.classList.toggle('pilot-level-' + item.id, Boolean(active) && item.id === safety.id);
        });
      }
      if (doc && doc.documentElement && doc.documentElement.classList) {
        doc.documentElement.classList.toggle('pilot-mode-active', Boolean(active));
        doc.documentElement.dataset.pilotLevel = active ? safety.id : '';
      }
    }

    function renderRun() {
      var mission = activeMission;
      if (!mission) return;
      if (els.runGoal) els.runGoal.textContent = mission.goal;
      if (els.statusBadge) {
        els.statusBadge.textContent = statusBadgeText(mission.status);
        els.statusBadge.dataset.status = mission.status;
      }
      if (els.ack) {
        var persona = getPersona();
        var style = normalizePersonaStyle(mission.personaStyle || persona.style);
        els.ack.textContent = (PERSONA_LABELS[style] || style) + ' · ' + (mission.lastAck || '');
        els.ack.hidden = !mission.lastAck;
      }
      if (els.stop) els.stop.hidden = mission.status !== 'running';
      var safety = getSafetyOption(mission.safetyLevel);
      if (els.pilotStatus) {
        els.pilotStatus.hidden = mission.status !== 'running';
        els.pilotStatus.dataset.level = safety.id;
        els.pilotStatus.textContent = 'Pilot Mode · ' + safety.label + ' · Kill switch: Ctrl+Shift+X or double Esc';
        if (mission.status !== 'running') els.pilotStatus.classList.remove('is-armed');
      }
      setPilotActive(mission.status === 'running', safety.id);
      renderStages(mission);
      renderOutputs(mission);
      renderArtifacts(mission);
      renderLog(mission);
      renderReview(mission);
      renderTimer();
    }

    function renderAll() {
      renderSetupVisibility();
      if (activeMission) renderRun();
      else setPilotActive(false, pilotSettings.level);
    }

    function openPanel(focusTarget) {
      var wasHidden = els.panel.hidden;
      els.panel.hidden = false;
      if (wasHidden) els.panel.scrollTop = 0;
      if (els.trigger) els.trigger.setAttribute('aria-expanded', 'true');
      renderAll();
      var target = focusTarget || (activeMission ? null : els.brief);
      if (target && typeof target.focus === 'function') {
        win.setTimeout(function () { try { target.focus(); } catch (error) { /* ignore */ } }, 20);
      }
    }

    function revealReviewGate() {
      if (els.panel.hidden) return;
      var schedule = typeof win.requestAnimationFrame === 'function'
        ? win.requestAnimationFrame.bind(win)
        : function (fn) { return win.setTimeout(fn, 0); };
      schedule(function () {
        if (els.panel.hidden) return;
        if (els.panel.scrollHeight > els.panel.clientHeight + 2) {
          els.panel.scrollTop = els.panel.scrollHeight;
        }
        if (els.reviewGate && typeof els.reviewGate.scrollIntoView === 'function') {
          try { els.reviewGate.scrollIntoView({ block: 'nearest' }); } catch (error) { /* ignore */ }
        }
      });
    }

    function closePanel() {
      els.panel.hidden = true;
      if (els.trigger) els.trigger.setAttribute('aria-expanded', 'false');
      if (els.trigger && typeof els.trigger.focus === 'function') {
        try { els.trigger.focus(); } catch (error) { /* ignore */ }
      }
    }

    function stopTimer() {
      if (timerId != null) {
        win.clearInterval(timerId);
        timerId = null;
      }
    }

    function startTimer() {
      stopTimer();
      if (options.disableTimer) return;
      timerId = win.setInterval(function () {
        if (!activeMission) return;
        renderTimer();
      }, timerEvery);
    }

    function fillSetupFromParsed(rawText, parsed) {
      if (els.brief) els.brief.value = rawText != null ? rawText : (parsed.brief || '');
      if (!touched.budget) setBudgetSelect(parsed.budgetMinutes);
      if (!touched.tools) setSelectedTools(parsed.allowedTools);
    }

    function syncControlsFromText(showMessage) {
      if (!els.brief) return;
      var raw = els.brief.value.trim();
      if (!raw) return;
      var parsed = parseMissionBrief(raw, { transcript: getTranscript() });
      if (!touched.budget && timeBudgetInText(raw) != null) setBudgetSelect(parsed.budgetMinutes);
      if (!touched.tools && parsed.detectedTools.length) setSelectedTools(parsed.detectedTools);
      if (showMessage) {
        var hints = [];
        if (parsed.budgetMinutes) hints.push(parsed.budgetMinutes + ' minute budget');
        if (parsed.detectedTools.length) hints.push(parsed.detectedTools.map(toolLabel).join(', '));
        if (parsed.usedTranscript) hints.push('recent chat used as the brief');
        if (hints.length) setSetupStatus('Parsed: ' + hints.join(' · ') + '.', 'info');
      }
    }

    function startMission(parsed) {
      if (activeMission && activeMission.status === 'running') {
        setSetupStatus('A mission is already running. Wait for the Review Gate or stop it first.', 'error');
        return false;
      }
      var persona = getPersona();
      var mission = createMission({
        goal: parsed.goal,
        spec: parsed.spec,
        budgetMinutes: parsed.budgetMinutes,
        allowedTools: parsed.allowedTools,
        triggerText: parsed.brief || parsed.goal,
        personaStyle: persona.style,
        safetyLevel: normalizeSafetyLevel(parsed.safetyLevel || pilotSettings.level),
        revisionOf: parsed.revisionOf || null,
        revisionNotes: parsed.revisionNotes || ''
      }, { now: nowFn() });
      activeMission = mission;
      runToken += 1;
      var token = runToken;
      finalizedForToken = -1;
      if (runAbort) { try { runAbort.abort(); } catch (error) { /* ignore */ } }
      runAbort = typeof AbortController !== 'undefined' ? new AbortController() : { aborted: false, abort: function () { this.aborted = true; } };
      if (typeof options.prepareNotifications === 'function') {
        try {
          var prep = options.prepareNotifications();
          if (prep && typeof prep.catch === 'function') prep.catch(function () {});
        } catch (error) { /* ignore */ }
      }
      var ack = pickPersonaPhrase(mission.personaStyle, 'start', personaState);
      mission.lastAck = ack;
      addMissionLog(mission, 'Proxima: ' + ack, { kind: 'persona', at: nowFn() });
      addMissionLog(mission, 'Pilot Mode active · ' + getSafetyOption(mission.safetyLevel).label + ' · Kill switch: Ctrl+Shift+X or double Esc.', { kind: 'safety', at: nowFn() });
      addTimelineEvent(mission, { at: nowFn(), kind: 'safety', status: 'passed', label: 'Pilot Mode active', detail: getSafetyOption(mission.safetyLevel).label + ' · screen border and status pill on.' });
      setSetupStatus('', 'info');
      renderAll();
      announce(mission.goal + '. ' + ack);
      if (persona.voiceEnabled) speak(ack, true);
      setComposerStatus(ack, 'info');
      startTimer();
      runMission(mission, token, runAbort).catch(function (error) {
        if (activeMission !== mission || mission.status !== 'running') return;
        addMissionLog(mission, 'Mission loop stopped unexpectedly: ' + errorMessage(error), { kind: 'error', at: nowFn() });
        mission.unresolvedIssues = ['Mission loop stopped: ' + errorMessage(error)];
        finalizeCurrent('build_failed', token);
      });
      return true;
    }

    function finalizeCurrent(reason, token) {
      if (!activeMission || activeMission.status !== 'running') return null;
      if (token != null && token !== runToken) return null;
      if (finalizedForToken === runToken) return null;
      finalizedForToken = runToken;
      var mission = activeMission;
      stopTimer();
      if (runAbort) {
        try { runAbort.abort(); } catch (error) { /* ignore */ }
      }
      var persona = getPersona();
      if (pendingDestructive) resolveDestructiveGate(false, 'mission-finalized');
      escapeKillAt = 0;
      var result = finalizeMissionAtReview(mission, { now: nowFn(), reason: reason, personaState: personaState });
      addTimelineEvent(mission, {
        at: mission.finishedAt, kind: 'review',
        status: reason === 'build_failed' ? 'failed' : 'passed',
        label: reason === 'pilot_kill_switch' ? 'Review Gate opened after kill-switch' : 'Review Gate opened',
        detail: result.package && result.package.stopLabel ? result.package.stopLabel : (STOP_LABELS[reason] || '')
      });
      mission.lastAck = result.alert;
      mission.personaStyle = normalizePersonaStyle(mission.personaStyle);
      addMissionLog(mission, 'Proxima: ' + result.alert, { kind: 'persona', at: nowFn() });
      renderAll();
      revealReviewGate();
      announce(result.alert);
      notify(result.notification);
      if (persona.voiceEnabled) speak(result.alert, true);
      setComposerStatus(result.alert, mission.unresolvedIssues.length ? 'error' : 'ok');
      if (typeof options.onMissionFinished === 'function') {
        try { options.onMissionFinished(mission, result.package); } catch (error) { /* ignore */ }
      }
      return result;
    }

    function errorMessage(error) {
      return error && error.message ? error.message : String(error || 'Unknown error');
    }

    function isAbortError(error) {
      return Boolean(error && (error.name === 'AbortError' || /aborted|abort/i.test(String(error.message || ''))));
    }

    function delay(ms) {
      return new Promise(function (resolve) {
        var settled = false;
        var timer = win.setTimeout(function () {
          if (settled) return;
          settled = true;
          resolve();
        }, ms);
        if (runAbort && runAbort.signal) {
          if (runAbort.signal.aborted) {
            win.clearTimeout(timer);
            settled = true;
            resolve();
            return;
          }
          try {
            runAbort.signal.addEventListener('abort', function () {
              if (settled) return;
              settled = true;
              win.clearTimeout(timer);
              resolve();
            }, { once: true });
          } catch (error) { /* old event target */ }
        }
      });
    }

    async function httpDetail(response) {
      try {
        var contentType = String((response.headers && response.headers.get && response.headers.get('content-type')) || '').toLowerCase();
        if (contentType.indexOf('json') !== -1) {
          var data = await response.json();
          var detail = data && (data.detail || data.error || data.message);
          if (typeof detail === 'string' && detail.trim()) return detail.trim();
        } else if (typeof response.text === 'function') {
          var text = String(await response.text()).trim();
          if (text && text.length <= 300) return text;
        }
      } catch (error) { /* ignore */ }
      return response && response.status ? 'The backend answered HTTP ' + response.status + '.' : 'The backend request failed.';
    }

    async function postChatAndPoll(prompt, token, mission) {
      if (typeof options.apiFetch !== 'function') throw new Error('Mission Mode needs a backend connection.');
      var signal = runAbort ? runAbort.signal : null;
      function alive() {
        return token === runToken && activeMission === mission && mission.status === 'running';
      }
      function checkAborted() {
        if (!alive() || (signal && signal.aborted)) {
          var abortError = new Error('Mission step stopped.');
          abortError.name = 'AbortError';
          throw abortError;
        }
      }
      checkAborted();
      var response = await options.apiFetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ message: prompt }),
        signal: signal
      });
      if (response && response.ok === false) throw new Error(await httpDetail(response));
      var job = await response.json();
      var jobId = job && (job.job_id || job.id);
      if (!jobId) throw new Error('The backend did not return a job id.');
      var deadline = mission.startedAt + mission.budgetMinutes * 60 * 1000 + 60 * 1000;
      var failures = 0;
      while (true) {
        if (job && job.status === 'done') return job;
        if (job && job.status === 'error') throw new Error(job.error || 'The mission step failed on the backend.');
        if (job && job.status === 'cancelled') throw new Error('The mission step was cancelled.');
        if (Date.now() > deadline) throw new Error('The mission step took too long.');
        await delay(700);
        checkAborted();
        try {
          var poll = await options.apiFetch('/api/chat/' + encodeURIComponent(jobId), { cache: 'no-store', signal: signal });
          if (poll && poll.ok === false) throw new Error('The backend answered HTTP ' + poll.status + '.');
          job = await poll.json();
          failures = 0;
        } catch (error) {
          checkAborted();
          failures += 1;
          if (failures >= 3) throw error;
        }
      }
    }

    async function produce(mission, stage, tool, token) {
      var prompt = buildMissionPrompt(mission, stage, tool.id, {
        issues: stage === 'fix' ? mission._pendingIssues || [] : [],
        priorText: stage === 'fix' && mission._pendingPriorText ? mission._pendingPriorText : ''
      });
      var safety = getSafetyOption(mission.safetyLevel);
      var risk = analyzeMissionCommands(prompt + '\n' + (mission.spec || ''));
      var destructiveMatches = risk.destructive.map(function (item) { return item.command; });
      var reviewedMatches = risk.review.map(function (item) { return item.command; });
      var unconfirmed = destructiveMatches.slice();
      var gateKind = destructiveMatches.length ? 'destructive' : 'review';
      if (!unconfirmed.length && safety.confirmReviewedCommands && reviewedMatches.length) unconfirmed = reviewedMatches.slice();
      if (risk.commands.length) {
        var riskDetail = 'Sandboxed command risk: ' + risk.risk + ' (' + risk.counts.safe + ' safe, ' + risk.counts.review + ' review, ' + risk.counts.destructive + ' destructive).';
        addMissionLog(mission, 'Pilot Mode risk classifier — ' + riskDetail, { kind: 'safety', at: nowFn() });
        addTimelineEvent(mission, { at: nowFn(), kind: 'safety', status: risk.destructive.length ? 'pending' : 'passed', label: 'Command risk classified', detail: riskDetail, tool: tool.id, stage: stage });
      }
      if (unconfirmed.length) {
        var isDestructiveGate = gateKind === 'destructive';
        addMissionLog(mission, isDestructiveGate
          ? 'Pilot Mode gate: destructive command needs confirmation — ' + unconfirmed[0]
          : 'Pilot Mode Assist gate: reviewed command needs confirmation — ' + unconfirmed[0], { kind: 'safety', at: nowFn() });
        addTimelineEvent(mission, {
          at: nowFn(), kind: 'safety', status: 'pending',
          label: isDestructiveGate ? 'Destructive command gate' : 'Assist command gate',
          detail: 'Waiting for confirmation: ' + unconfirmed.join(' · '), command: unconfirmed.join(' · '), tool: tool.id, stage: stage
        });
        renderRun();
        var allowed = await confirmDestructive({
          title: isDestructiveGate ? 'Confirm destructive command' : 'Confirm reviewed command (Assist)',
          detail: isDestructiveGate
            ? 'Pilot Mode found a destructive command in this mission step. Review it before Proxima continues.'
            : 'Assist mode asks for confirmation before commands classified as review. Auto-Pilot runs these automatically.',
          command: unconfirmed.join(' · '),
          confirmLabel: isDestructiveGate ? 'Run destructive command' : 'Run reviewed command'
        });
        if (!alive()) return null;
        if (!allowed) {
          addMissionLog(mission, (isDestructiveGate ? 'Destructive command blocked by Pilot Mode gate: ' : 'Reviewed command blocked by Pilot Mode Assist gate: ') + unconfirmed[0], { kind: 'safety', at: nowFn() });
          addTimelineEvent(mission, { at: nowFn(), kind: 'safety', status: 'failed', label: isDestructiveGate ? 'Destructive command blocked' : 'Reviewed command blocked', detail: unconfirmed.join(' · '), tool: tool.id, stage: stage });
          recordOutput(mission, { stage: stage, tool: tool.id, text: '', artifacts: [], error: (isDestructiveGate ? 'Blocked by Pilot Mode destructive-command confirmation gate: ' : 'Blocked by Pilot Mode Assist confirmation gate: ') + unconfirmed[0], createdAt: nowFn() });
          return null;
        }
        addMissionLog(mission, 'Pilot Mode gate confirmed: ' + unconfirmed[0], { kind: 'safety', at: nowFn() });
        addTimelineEvent(mission, { at: nowFn(), kind: 'safety', status: 'passed', label: isDestructiveGate ? 'Destructive command confirmed' : 'Reviewed command confirmed', detail: unconfirmed.join(' · '), tool: tool.id, stage: stage });
      }
      addMissionLog(mission, (stage === 'fix' ? 'Fix request' : 'Build request') + ' sent for ' + tool.label + '.', { kind: stage });
      addTimelineEvent(mission, {
        at: nowFn(), kind: stage === 'fix' ? 'fix' : 'command', status: stage === 'fix' ? 'started' : '',
        label: stage === 'fix' ? 'Repair request' : 'Command run',
        detail: tool.command + ' · ' + tool.label,
        command: tool.command + ' (' + tool.label + ')',
        tool: tool.id, stage: stage
      });
      renderRun();
      function alive() {
        return token === runToken && activeMission === mission && mission.status === 'running';
      }
      try {
        var result;
        if (typeof options.generate === 'function') {
          result = await options.generate({
            mission: mission,
            stage: stage,
            tool: tool,
            prompt: prompt,
            signal: runAbort ? runAbort.signal : null,
            isActive: alive
          });
        } else {
          result = await postChatAndPoll(prompt, token, mission);
        }
        if (!alive()) return null;
        var normalized = normalizeGenerateResult(result, tool.id, stage);
        if (normalized.error) throw new Error(normalized.error);
        recordOutput(mission, {
          stage: stage,
          tool: tool.id,
          text: normalized.text,
          artifacts: normalized.artifacts,
          provider: normalized.provider,
          jobId: normalized.jobId,
          createdAt: nowFn()
        });
        addMissionLog(mission, (stage === 'fix' ? 'Fix' : 'Build') + ' returned for ' + tool.label + (normalized.artifacts.length ? ' with ' + normalized.artifacts.length + ' artifact' + (normalized.artifacts.length === 1 ? '' : 's') : '') + '.', { kind: stage });
        return normalized;
      } catch (error) {
        if (!alive() || isAbortError(error)) return null;
        var message = errorMessage(error);
        addMissionLog(mission, tool.label + ' ' + stage + ' failed: ' + message, { kind: 'error' });
        recordOutput(mission, {
          stage: stage,
          tool: tool.id,
          text: '',
          artifacts: [],
          error: message,
          createdAt: nowFn()
        });
        return null;
      } finally {
        if (activeMission === mission) renderRun();
      }
    }

    function setAck(mission, event, shouldSpeak) {
      var persona = getPersona();
      var style = normalizePersonaStyle(mission.personaStyle || persona.style);
      var phrase = pickPersonaPhrase(style, event, personaState);
      mission.lastAck = phrase;
      addMissionLog(mission, 'Proxima: ' + phrase, { kind: 'persona', at: nowFn() });
      if (shouldSpeak && getPersona().voiceEnabled) speak(phrase, true);
      return phrase;
    }

    async function runMission(mission, token, abortRef) {
      function alive() {
        return token === runToken && activeMission === mission && mission.status === 'running';
      }
      function budgetHit() {
        if (!alive()) return true;
        var status = getBudgetStatus(mission.startedAt, nowFn(), mission.budgetMinutes);
        if (status.shouldStop) {
          finalizeCurrent('time_budget_90_percent', token);
          return true;
        }
        return false;
      }

      // 1) Plan
      addMissionLog(mission, 'Planning: ' + mission.plan.deliverables.map(function (item) { return item.label; }).join(', ') + '.', { kind: 'plan' });
      addTimelineEvent(mission, { at: nowFn(), kind: 'plan', label: 'Plan ready', detail: 'Deliverables: ' + mission.plan.deliverables.map(function (item) { return item.label; }).join(', ') + '.' });
      updateStage(mission, 'plan', 'done', 'Plan ready: ' + mission.plan.deliverables.length + ' deliverable' + (mission.plan.deliverables.length === 1 ? '' : 's') + '.', nowFn());
      setAck(mission, 'plan', false);
      renderRun();
      if (!alive() || budgetHit()) return;

      if (!getSafetyOption(mission.safetyLevel).allowBuilds) {
        var observedPlan = mission.plan.deliverables.map(function (item) { return item.label; }).join(', ');
        addMissionLog(mission, 'Pilot Mode (Observe Only): build, self-test, and repair steps skipped. No commands were executed.', { kind: 'safety', at: nowFn() });
        addTimelineEvent(mission, { at: nowFn(), kind: 'safety', status: 'passed', label: 'Pilot Mode observed plan', detail: 'Observe Only kept the mission read-only. Planned deliverables: ' + observedPlan });
        updateStage(mission, 'build', 'skipped', 'Observe Only — no build commands executed.', nowFn());
        updateStage(mission, 'test', 'skipped', 'Observe Only — no self-tests executed.', nowFn());
        updateStage(mission, 'fix', 'skipped', 'Observe Only — no repair commands executed.', nowFn());
        renderRun();
        finalizeCurrent('observe_only', token);
        return;
      }

      // 2) Build
      updateStage(mission, 'build', 'active', 'Drafting: ' + mission.plan.deliverables.map(function (item) { return item.label; }).join(', ') + '.', nowFn());
      setAck(mission, 'build', false);
      renderRun();
      var deliverables = mission.plan.deliverables.slice();
      for (var i = 0; i < deliverables.length; i += 1) {
        if (!alive() || budgetHit()) return;
        var tool = getTool(deliverables[i].tool);
        if (!tool) continue;
        addMissionLog(mission, 'Building ' + tool.label + ' deliverable.', { kind: 'build' });
        renderRun();
        await produce(mission, 'build', tool, token);
        if (!alive() || budgetHit()) return;
      }
      var anyBuild = mission.outputs.some(function (output) { return output.stage === 'build' && !output.error; });
      updateStage(mission, 'build', anyBuild ? 'done' : 'error', anyBuild ? 'Build drafted.' : 'Build did not return an output.', nowFn());
      if (!alive() || budgetHit()) return;
      renderRun();

      // 3) Self-test / compile
      updateStage(mission, 'test', 'active', 'Running self-tests and compile checks.', nowFn());
      setAck(mission, 'test', false);
      renderRun();
      var checks = runMissionSelfTest(mission);
      mission.testResults = checks;
      mission.testHistory.push({ at: nowFn(), round: 0, checks: checks.map(function (item) { return { id: item.id, tool: item.tool, name: item.name, passed: item.passed, detail: item.detail }; }) });
      checks.forEach(function (check) {
        addMissionLog(mission, (check.passed ? 'PASS ' : 'FAIL ') + check.name + ' — ' + check.detail, { kind: 'test' });
        addTimelineEvent(mission, { at: nowFn(), kind: 'test', status: check.passed ? 'passed' : 'failed', label: check.name, detail: check.detail, tool: check.tool });
      });
      var failures = checks.filter(function (check) { return !check.passed; });
      updateStage(mission, 'test', 'done', failures.length ? failures.length + ' check' + (failures.length === 1 ? '' : 's') + ' failed.' : 'All self-tests passed.', nowFn());
      if (!alive() || budgetHit()) return;
      renderRun();

      // 4) Fix errors
      if (!failures.length) {
        updateStage(mission, 'fix', 'skipped', 'No errors to fix.', nowFn());
      } else {
        mission.fixAttempts = 0;
        while (failures.length && mission.fixAttempts < MAX_FIX_ATTEMPTS && alive()) {
          if (budgetHit()) return;
          mission.fixAttempts += 1;
          var attempt = mission.fixAttempts;
          updateStage(mission, 'fix', 'active', 'Fixing ' + failures.length + ' issue' + (failures.length === 1 ? '' : 's') + ' — attempt ' + attempt + ' of ' + MAX_FIX_ATTEMPTS + '.', nowFn());
          setAck(mission, 'fix', attempt === 1);
          renderRun();
          var failingTools = unique(failures.map(function (check) { return check.tool; })).filter(function (id) { return id && id !== 'mission'; });
          var targetsToFix = failingTools.length ? failingTools : mission.plan.deliverables.map(function (item) { return item.tool; });
          for (var j = 0; j < targetsToFix.length; j += 1) {
            if (!alive() || budgetHit()) return;
            var fixTool = getTool(targetsToFix[j]);
            if (!fixTool) continue;
            var specificIssues = failures.filter(function (check) { return check.tool === fixTool.id || check.tool === 'mission'; }).map(function (check) { return check.name + ': ' + check.detail; });
            if (!specificIssues.length) specificIssues = failures.map(function (check) { return check.name + ': ' + check.detail; });
            var prior = latestOutputForTool(mission, fixTool.id);
            mission._pendingIssues = specificIssues;
            mission._pendingPriorText = prior && prior.text ? prior.text : '';
            addMissionLog(mission, 'Repairing ' + fixTool.label + ' (attempt ' + attempt + ' of ' + MAX_FIX_ATTEMPTS + ').', { kind: 'fix' });
            renderRun();
            await produce(mission, 'fix', fixTool, token);
            mission._pendingIssues = [];
            mission._pendingPriorText = '';
            if (!alive() || budgetHit()) return;
          }
          checks = runMissionSelfTest(mission);
          mission.testResults = checks;
          mission.testHistory.push({ at: nowFn(), round: attempt, checks: checks.map(function (item) { return { id: item.id, tool: item.tool, name: item.name, passed: item.passed, detail: item.detail }; }) });
          failures = checks.filter(function (check) { return !check.passed; });
          checks.forEach(function (check) {
            addMissionLog(mission, (check.passed ? 'PASS ' : 'FAIL ') + check.name + ' — ' + check.detail, { kind: 'test' });
            addTimelineEvent(mission, { at: nowFn(), kind: 'test', status: check.passed ? 'passed' : 'failed', label: check.name, detail: check.detail, tool: check.tool });
          });
          renderRun();
        }
        if (failures.length) {
          mission.unresolvedIssues = failures.map(function (check) { return check.name + ': ' + check.detail; });
          updateStage(mission, 'fix', 'error', 'Still failing after ' + mission.fixAttempts + ' fix attempt' + (mission.fixAttempts === 1 ? '' : 's') + '.', nowFn());
        } else {
          updateStage(mission, 'fix', 'done', 'Errors fixed; checks now pass.', nowFn());
        }
      }
      if (!alive() || budgetHit()) return;
      renderRun();

      // 5) Pause at Review Gate (early build completion)
      finalizeCurrent(failures.length ? 'build_failed' : 'completed_early', token);
    }

    function startFromForm() {
      if (activeMission && activeMission.status === 'running') {
        setSetupStatus('A mission is already running. Wait for the Review Gate or stop it first.', 'error');
        openPanel();
        return;
      }
      var raw = els.brief ? els.brief.value.trim() : '';
      var selectedTools = getSelectedTools();
      if (touched.tools && !selectedTools.length) {
        setSetupStatus('Pick at least one allowed tool.', 'error');
        if (els.brief) els.brief.focus();
        return;
      }
      var parseOptions = { transcript: getTranscript() };
      if (touched.tools) parseOptions.allowedTools = selectedTools;
      if (touched.budget) parseOptions.budgetMinutes = selectedBudget();
      var parsed = parseMissionBrief(raw, parseOptions);
      if (!parsed.allowedTools.length) {
        setSetupStatus('Pick at least one allowed tool.', 'error');
        return;
      }
      if (!parsed.goal || !parsed.hasGoal) {
        setSetupStatus(raw ? 'Describe the goal or paste a brief before starting.' : 'Type, paste, or speak a brief to start the mission.', 'error');
        if (els.brief) els.brief.focus();
        return;
      }
      var blockedTools = disallowedMissionTools(parsed);
      if (blockedTools.length) {
        setSetupStatus('This brief needs ' + blockedTools.map(toolLabel).join(', ') + ', which is not in Allowed tools. Enable ' + (blockedTools.length === 1 ? 'it' : 'them') + ' or change the brief.', 'error');
        if (els.brief) els.brief.focus();
        return;
      }
      if (!touched.budget) setBudgetSelect(parsed.budgetMinutes);
      if (!touched.tools) setSelectedTools(parsed.allowedTools);
      activeMission = null;
      startMission(parsed);
    }

    function handleVoiceBrief(transcriptText) {
      var text = cleanText(transcriptText);
      if (!text) {
        setSetupStatus('I did not catch a mission brief. Try again or type it.', 'error');
        return;
      }
      if (els.brief) els.brief.value = text;
      touched = { budget: false, tools: false };
      var parsed = parseMissionBrief(text, { transcript: getTranscript() });
      setBudgetSelect(parsed.budgetMinutes);
      setSelectedTools(parsed.allowedTools);
      if (!parsed.hasGoal) {
        openPanel(els.brief);
        setSetupStatus('I heard "' + clip(text, 140) + '". Add a goal or paste a brief, then start.', 'info');
        return;
      }
      if (activeMission && activeMission.status === 'running') {
        openPanel();
        setSetupStatus('A mission is already running. Wait for the Review Gate or stop it first.', 'error');
        return;
      }
      activeMission = null;
      startMission(parsed);
    }

    function resetVoiceButton() {
      voiceActive = false;
      recognition = null;
      if (!els.voice) return;
      els.voice.classList.remove('is-listening');
      els.voice.setAttribute('aria-pressed', 'false');
      var label = els.voice.querySelector('.mission-voice-label');
      if (label) label.textContent = 'Speak brief';
    }

    function startVoiceBrief() {
      if (voiceActive && recognition) {
        try { recognition.stop(); } catch (error) { /* ignore */ }
        resetVoiceButton();
        return;
      }
      var Recognition = win && (win.SpeechRecognition || win.webkitSpeechRecognition);
      if (!Recognition) {
        setSetupStatus('Voice input is not available in this window. Type the mission brief instead.', 'error');
        return;
      }
      var recognizer;
      try {
        recognizer = new Recognition();
      } catch (error) {
        setSetupStatus('Voice input could not start. Type the mission brief instead.', 'error');
        return;
      }
      recognition = recognizer;
      voiceActive = true;
      if (els.voice) {
        els.voice.classList.add('is-listening');
        els.voice.setAttribute('aria-pressed', 'true');
        var label = els.voice.querySelector('.mission-voice-label');
        if (label) label.textContent = 'Listening…';
      }
      try {
        recognizer.lang = (win.navigator && win.navigator.language) || 'en-US';
        recognizer.continuous = false;
        recognizer.interimResults = false;
        recognizer.maxAlternatives = 1;
      } catch (error) { /* ignore */ }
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
        resetVoiceButton();
        handleVoiceBrief(transcript);
      };
      recognizer.onerror = function (event) {
        var code = event && event.error ? String(event.error) : '';
        var message = 'Voice input did not work. Type the mission brief instead.';
        if (code === 'not-allowed' || code === 'service-not-allowed') message = 'Microphone access is blocked. Allow it or type the mission brief instead.';
        else if (code === 'no-speech') message = 'I did not hear anything. Press Speak brief and try again.';
        else if (code === 'audio-capture') message = 'No microphone was found. Type the mission brief instead.';
        resetVoiceButton();
        setSetupStatus(message, 'error');
      };
      recognizer.onend = function () {
        if (voiceActive) resetVoiceButton();
      };
      setSetupStatus('Listening for your mission brief…', 'info');
      try {
        recognizer.start();
      } catch (error) {
        resetVoiceButton();
        setSetupStatus('Voice input could not start. Type the mission brief instead.', 'error');
      }
    }

    function launchFromTrigger(text, extra) {
      var raw = String(text == null ? '' : text).trim();
      if (!raw) return false;
      extra = extra || {};
      if (activeMission && activeMission.status === 'running') {
        openPanel();
        setSetupStatus('A mission is already running. Wait for the Review Gate or stop it first.', 'error');
        return true;
      }
      var parsed = parseMissionBrief(raw, { transcript: getTranscript(), pastedBrief: extra.pastedBrief });
      touched = { budget: false, tools: false };
      fillSetupFromParsed(raw, parsed);
      activeMission = null;
      renderAll();
      openPanel();
      if (parsed.hasGoal) {
        startMission(parsed);
      } else {
        setSetupStatus('Add a goal or paste a brief, then start the mission.', 'info');
        if (els.brief) els.brief.value = raw;
        if (els.brief) els.brief.focus();
      }
      return true;
    }

    function stopActiveMission() {
      if (!activeMission || activeMission.status !== 'running') return;
      finalizeCurrent('manual_stop', runToken);
    }

    function approveActiveMission() {
      if (!activeMission || activeMission.status !== 'awaiting_review') return;
      var result = approveMission(activeMission, { now: nowFn(), personaState: personaState });
      renderAll();
      if (result.phrase) {
        announce(result.phrase);
        if (getPersona().voiceEnabled) speak(result.phrase, true);
        setComposerStatus(result.phrase, 'ok');
      }
    }

    function downloadPackage() {
      if (!activeMission) return;
      var markdown = missionPackageMarkdown(activeMission);
      var filename = missionPackageFilename(activeMission, '.md');
      if (typeof options.download === 'function') {
        try {
          var maybe = options.download(filename, markdown, 'text/markdown');
          if (maybe && typeof maybe.catch === 'function') maybe.catch(function () {});
          return;
        } catch (error) { /* fall through */ }
      }
      try {
        var blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
        var url = win.URL.createObjectURL(blob);
        var link = doc.createElement('a');
        link.href = url;
        link.download = filename;
        doc.body.appendChild(link);
        link.click();
        link.remove();
        win.setTimeout(function () { try { win.URL.revokeObjectURL(url); } catch (error) { /* ignore */ } }, 1200);
      } catch (error) { /* ignore */ }
    }

    function copySummary() {
      if (!activeMission) return;
      var markdown = missionPackageMarkdown(activeMission);
      function done(ok) {
        var message = ok ? 'Package summary copied.' : 'Could not copy the package summary.';
        announce(message);
        setComposerStatus(message, ok ? 'ok' : 'error');
        if (els.copy) {
          var original = 'Copy summary';
          els.copy.textContent = ok ? 'Copied' : 'Copy failed';
          win.setTimeout(function () { if (els.copy) els.copy.textContent = original; }, 1600);
        }
      }
      try {
        if (win.navigator && win.navigator.clipboard && typeof win.navigator.clipboard.writeText === 'function') {
          win.navigator.clipboard.writeText(markdown).then(function () { done(true); }, function () { done(false); });
        } else {
          done(false);
        }
      } catch (error) {
        done(false);
      }
    }

    function resolveDestructiveGate(ok, reason) {
      if (!pendingDestructive) return false;
      var pending = pendingDestructive;
      pendingDestructive = null;
      if (els.destructiveGate) els.destructiveGate.hidden = true;
      if (els.destructiveConfirm) els.destructiveConfirm.disabled = false;
      if (els.destructiveCancel) els.destructiveCancel.disabled = false;
      var target = pending.returnFocus;
      if (target && typeof target.focus === 'function') {
        try { target.focus(); } catch (error) { /* optional */ }
      }
      pending.resolve(Boolean(ok));
      return true;
    }

    function confirmDestructive(details) {
      details = details || {};
      if (!els.destructiveGate) return Promise.resolve(false);
      if (pendingDestructive) {
        var previous = pendingDestructive;
        pendingDestructive = null;
        previous.resolve(false);
      }
      return new Promise(function (resolve) {
        pendingDestructive = {
          resolve: resolve,
          details: details,
          returnFocus: doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : els.panel
        };
        if (els.destructiveTitle) els.destructiveTitle.textContent = details.title || 'Confirm destructive command';
        if (els.destructiveDetail) els.destructiveDetail.textContent = details.detail || 'Pilot Mode paused the mission for confirmation.';
        if (els.destructiveCommand) {
          els.destructiveCommand.textContent = details.command || '';
          els.destructiveCommand.hidden = !details.command;
        }
        if (els.destructiveConfirm) {
          els.destructiveConfirm.textContent = details.confirmLabel || 'Confirm and continue';
          els.destructiveConfirm.disabled = false;
        }
        if (els.destructiveCancel) els.destructiveCancel.disabled = false;
        els.destructiveGate.hidden = false;
        if (els.destructiveCancel && typeof els.destructiveCancel.focus === 'function') {
          try { els.destructiveCancel.focus(); } catch (error) { /* optional */ }
        }
      });
    }

    function triggerKillSwitch(triggerLabel) {
      if (!activeMission || activeMission.status !== 'running') return false;
      var startedAt = perfNow();
      escapeKillAt = 0;
      if (els.pilotStatus) els.pilotStatus.classList.remove('is-armed');
      addMissionLog(activeMission, 'Pilot Mode kill-switch pressed (' + triggerLabel + '). Stopping mission.', { kind: 'safety', at: nowFn() });
      addTimelineEvent(activeMission, { at: nowFn(), kind: 'safety', status: 'failed', label: 'Pilot Mode kill-switch', detail: 'Mission stopped with ' + triggerLabel + '.' });
      if (pendingDestructive) resolveDestructiveGate(false, 'kill_switch');
      if (runAbort) { try { runAbort.abort(); } catch (error) { /* optional */ } }
      finalizeCurrent('pilot_kill_switch', runToken);
      var latency = Math.max(0, Math.round((perfNow() - startedAt) * 100) / 100);
      lastKillSwitchLatencyMs = latency;
      if (activeMission) {
        activeMission.killSwitchLatencyMs = latency;
        addMissionLog(activeMission, 'Pilot Mode kill-switch completed in ' + latency + ' ms (budget ' + KILL_SWITCH_LATENCY_BUDGET_MS + ' ms).', { kind: 'safety', at: nowFn() });
        addTimelineEvent(activeMission, { at: nowFn(), kind: 'safety', status: latency <= KILL_SWITCH_LATENCY_BUDGET_MS ? 'passed' : 'failed', label: 'Kill-switch latency', detail: latency + ' ms · budget ' + KILL_SWITCH_LATENCY_BUDGET_MS + ' ms' });
      }
      return true;
    }

    function sendRevisionNotes(notes) {
      if (!activeMission || activeMission.status === 'running') return false;
      var input = buildRevisionRequest(activeMission, notes);
      if (!input) return false;
      var previousId = activeMission.id;
      if (runAbort) { try { runAbort.abort(); } catch (error) { /* optional */ } }
      runToken += 1;
      finalizedForToken = -1;
      stopTimer();
      escapeKillAt = 0;
      activeMission = null;
      touched = { budget: true, tools: true };
      var parsed = {
        goal: input.goal,
        spec: input.spec,
        brief: input.brief,
        budgetMinutes: input.budgetMinutes,
        allowedTools: input.allowedTools,
        safetyLevel: input.safetyLevel,
        hasGoal: true,
        revisionOf: input.revisionOf,
        revisionNotes: input.revisionNotes
      };
      if (els.brief) els.brief.value = input.brief;
      setBudgetSelect(input.budgetMinutes);
      setSelectedTools(input.allowedTools);
      var started = startMission(parsed);
      if (started && activeMission) {
        addMissionLog(activeMission, 'Revision notes applied: ' + clip(input.revisionNotes, 240), { kind: 'plan' });
        addTimelineEvent(activeMission, { kind: 'mission', label: 'Revision requested', detail: clip(input.revisionNotes, 240) + (previousId ? ' (from mission ' + previousId + ')' : '') });
        renderAll();
      }
      return started;
    }

    function revertActiveMission(mission) {
      var target = mission || activeMission;
      if (!target || target.status === 'running' || target.status === 'reverted') return false;
      var wasActive = target === activeMission;
      var oldGoal = target.goal;
      var oldBudget = target.budgetMinutes;
      var oldTools = Array.isArray(target.allowedTools) ? target.allowedTools.slice() : [];
      revertMission(target, { now: nowFn() });
      if (wasActive) {
        if (runAbort) { try { runAbort.abort(); } catch (error) { /* optional */ } }
        runToken += 1;
        finalizedForToken = -1;
        stopTimer();
        escapeKillAt = 0;
        activeMission = null;
        if (els.brief) els.brief.value = oldGoal || '';
        setBudgetSelect(oldBudget);
        setSelectedTools(oldTools);
        touched = { budget: false, tools: false };
        setSetupStatus('Changes reverted. Generated outputs and artifacts were removed.', 'info');
        renderAll();
        openPanel(els.brief);
        els.panel.scrollTop = 0;
      }
      setComposerStatus('Mission changes reverted. Generated outputs and artifacts were removed.', 'ok');
      if (typeof options.revertOutputs === 'function') {
        try {
          var cleanup = options.revertOutputs(target);
          if (cleanup && typeof cleanup.catch === 'function') cleanup.catch(function () {});
        } catch (error) { /* optional cleanup failure */ }
      }
      return true;
    }

    function openReviewScreen(mission) {
      var target = mission || activeMission;
      if (!target || (target.status !== 'awaiting_review' && target.status !== 'completed' && target.status !== 'reverted')) return false;
      if (typeof options.onOpenReview === 'function') {
        try { options.onOpenReview(target, target.package); return true; } catch (error) { return false; }
      }
      return false;
    }

    function onGlobalKeydown(event) {
      var key = event.key || '';
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && (key === 'x' || key === 'X')) {
        if (activeMission && activeMission.status === 'running') {
          event.preventDefault();
          event.stopPropagation();
          triggerKillSwitch(event.ctrlKey ? 'Ctrl+Shift+X' : 'Cmd+Shift+X');
        }
        return;
      }
      if (key === 'Escape') {
        if (els.destructiveGate && !els.destructiveGate.hidden) {
          event.preventDefault();
          event.stopPropagation();
          resolveDestructiveGate(false, 'escape');
          return;
        }
        var reviewScreen = doc.getElementById('mission-review-screen');
        if (reviewScreen && !reviewScreen.hidden) return;
        if (activeMission && activeMission.status === 'running') {
          event.preventDefault();
          event.stopPropagation();
          var now = nowFn();
          if (escapeKillAt && now - escapeKillAt <= ESCAPE_KILL_WINDOW_MS) {
            triggerKillSwitch('double Esc');
          } else {
            escapeKillAt = now;
            if (els.pilotStatus) els.pilotStatus.classList.add('is-armed');
            setComposerStatus('Pilot Mode: press Esc again quickly to trigger the kill-switch.', 'info');
            announce('Press Escape again quickly to trigger the Pilot Mode kill-switch.');
          }
          return;
        }
        if (!els.panel.hidden) {
          if (doc.activeElement && doc.activeElement.tagName === 'TEXTAREA') return;
          event.preventDefault();
          closePanel();
        }
      }
    }

    function startAnotherMission() {
      if (activeMission && activeMission.status === 'running') return;
      escapeKillAt = 0;
      if (pendingDestructive) resolveDestructiveGate(false, 'new_mission');
      if (runAbort) { try { runAbort.abort(); } catch (error) { /* ignore */ } }
      runToken += 1;
      stopTimer();
      activeMission = null;
      touched = { budget: false, tools: false };
      if (els.brief) els.brief.value = '';
      setSetupStatus('', 'info');
      renderAll();
      openPanel(els.brief);
      els.panel.scrollTop = 0;
    }

    // Events
    if (els.trigger) {
      els.trigger.addEventListener('click', function () {
        if (els.panel.hidden) openPanel();
        else closePanel();
      });
    }
    if (els.close) els.close.addEventListener('click', closePanel);
    if (els.setup) {
      els.setup.addEventListener('submit', function (event) {
        event.preventDefault();
        startFromForm();
      });
    }
    if (els.brief) {
      // Keep the setup layout stable while the Start button is clicked; the
      // parsed budget/tools still sync live as the brief changes.
      els.brief.addEventListener('blur', function () { syncControlsFromText(false); });
      els.brief.addEventListener('input', function () { syncControlsFromText(false); });
    }
    if (els.budget) {
      els.budget.addEventListener('change', function () { touched.budget = true; });
    }
    toolInputs.forEach(function (input) {
      input.addEventListener('change', function () { touched.tools = true; });
    });
    if (els.voice) els.voice.addEventListener('click', startVoiceBrief);
    if (els.stop) els.stop.addEventListener('click', stopActiveMission);
    if (els.approve) els.approve.addEventListener('click', approveActiveMission);
    if (els.download) els.download.addEventListener('click', downloadPackage);
    if (els.copy) els.copy.addEventListener('click', copySummary);
    if (els.newButton) els.newButton.addEventListener('click', startAnotherMission);
    if (els.reopenReview) els.reopenReview.addEventListener('click', function () { openReviewScreen(activeMission); });
    if (els.destructiveConfirm) els.destructiveConfirm.addEventListener('click', function () { resolveDestructiveGate(true, 'confirmed'); });
    if (els.destructiveCancel) els.destructiveCancel.addEventListener('click', function () { resolveDestructiveGate(false, 'cancelled'); });
    doc.addEventListener('keydown', onGlobalKeydown, true);
    if (els.trigger) els.trigger.setAttribute('aria-expanded', 'false');
    if (els.safetyLevel) {
      if (!els.safetyLevel.querySelector('option[value="observe"]')) {
        PILOT_SAFETY_LEVELS.forEach(function (item) {
          var option = doc.createElement('option');
          option.value = item.id;
          option.textContent = item.label;
          els.safetyLevel.appendChild(option);
        });
      }
      syncSafetySelect();
      els.safetyLevel.addEventListener('change', function () {
        pilotSettings = savePilotSettings(storage, safetyStorageKey, { level: els.safetyLevel.value });
        syncSafetySelect();
        if (!activeMission) setPilotActive(false, pilotSettings.level);
        setSetupStatus('Pilot Mode safety level: ' + getSafetyOption(pilotSettings.level).label + '.', 'info');
      });
    }

    renderAll();

    return {
      open: openPanel,
      close: closePanel,
      launchFromTrigger: launchFromTrigger,
      startFromForm: startFromForm,
      voiceBrief: startVoiceBrief,
      stop: stopActiveMission,
      approve: approveActiveMission,
      downloadPackage: downloadPackage,
      copySummary: copySummary,
      newMission: startAnotherMission,
      sendRevisionNotes: sendRevisionNotes,
      revertMission: revertActiveMission,
      confirmDestructive: confirmDestructive,
      killSwitch: triggerKillSwitch,
      openReview: openReviewScreen,
      addTimelineEvent: function (event) { return activeMission ? addTimelineEvent(activeMission, event) : null; },
      getState: function () { return activeMission; },
      getLastKillSwitchLatency: function () { return lastKillSwitchLatencyMs; },
      getSafetyLevel: function () { return pilotSettings.level; },
      isOpen: function () { return !els.panel.hidden; },
      elements: els
    };
  }

  function formatBytes(bytes) {
    var size = Number(bytes || 0);
    if (!isFinite(size) || size <= 0) return '';
    if (size < 1024) return size + ' B';
    if (size < 1024 * 1024) return (size / 1024).toFixed(size < 10 * 1024 ? 1 : 0) + ' KB';
    return (size / (1024 * 1024)).toFixed(1) + ' MB';
  }

  /* ---- Public API --------------------------------------------------------- */

  return {
    FORMAT: FORMAT,
    VERSION: FORMAT_VERSION,
    STOP_RATIO: STOP_RATIO,
    DEFAULT_BUDGET_MINUTES: DEFAULT_BUDGET_MINUTES,
    MAX_FIX_ATTEMPTS: MAX_FIX_ATTEMPTS,
    ESCAPE_KILL_WINDOW_MS: ESCAPE_KILL_WINDOW_MS,
    KILL_SWITCH_LATENCY_BUDGET_MS: KILL_SWITCH_LATENCY_BUDGET_MS,
    FRIDAY_FINISHED: FRIDAY_FINISHED,
    MISSION_TOOLS: MISSION_TOOLS,
    TOOL_IDS: TOOL_IDS,
    MISSION_STAGES: MISSION_STAGES,
    STOP_LABELS: STOP_LABELS,
    PERSONA_STYLES: PERSONA_STYLES,
    PERSONA_LABELS: PERSONA_LABELS,
    PERSONA_PHRASES: PERSONA_PHRASES,
    PERSONA_COMPLETION_ALERTS: PERSONA_COMPLETION_ALERTS,
    PERSONA_STORAGE_KEYS: PERSONA_STORAGE_KEYS,
    PERSONA_DEFAULTS: PERSONA_DEFAULTS,
    PILOT_SAFETY_LEVELS: PILOT_SAFETY_LEVELS,
    PILOT_SAFETY_LABELS: PILOT_SAFETY_LABELS,
    PILOT_SAFETY_STORAGE_KEYS: PILOT_SAFETY_STORAGE_KEYS,
    PILOT_DEFAULTS: PILOT_DEFAULTS,
    normalizeSafetyLevel: normalizeSafetyLevel,
    getSafetyOption: getSafetyOption,
    normalizePilotSettings: normalizePilotSettings,
    loadPilotSettings: loadPilotSettings,
    savePilotSettings: savePilotSettings,
    extractShellCommands: extractShellCommands,
    classifyCommandRisk: classifyCommandRisk,
    analyzeMissionCommands: analyzeMissionCommands,
    parseTimeBudget: parseTimeBudget,
    timeBudgetInText: timeBudgetInText,
    detectMissionTools: detectMissionTools,
    sanitizeToolIds: sanitizeToolIds,
    isMissionTrigger: isMissionTrigger,
    stripMissionTrigger: stripMissionTrigger,
    normalizeTranscript: normalizeTranscript,
    goalFromTranscript: goalFromTranscript,
    MISSION_TOOL_OPTIONS: MISSION_TOOLS,
    parseMissionBrief: parseMissionBrief,
    parseMissionTrigger: parseMissionBrief,
    parseMissionInput: parseMissionBrief,
    parseBudgetMinutes: parseTimeBudget,
    normalizePersonaStyle: normalizePersonaStyle,
    getPersonaStyle: getPersonaStyle,
    getPersonaOption: getPersonaOption,
    normalizePersonaSettings: normalizePersonaSettings,
    loadPersonaSettings: loadPersonaSettings,
    savePersonaSettings: savePersonaSettings,
    createPersonaState: createPersonaState,
    pickPersonaPhrase: pickPersonaPhrase,
    nextPersonaPhrase: pickPersonaPhrase,
    getPersonaPhrase: pickPersonaPhrase,
    completionAlert: completionAlert,
    personaSample: personaSample,
    formatDuration: formatDuration,
    getBudgetStatus: getBudgetStatus,
    getTimeBudgetStatus: getBudgetStatus,
    shouldStopForBudget: shouldStopForBudget,
    selectBuildTargets: selectBuildTargets,
    disallowedMissionTools: disallowedMissionTools,
    createMissionPlan: createMissionPlan,
    buildMissionPlan: createMissionPlan,
    createMission: createMission,
    findStage: findStage,
    updateStage: updateStage,
    addMissionLog: addMissionLog,
    addTimelineEvent: addTimelineEvent,
    findDestructiveCommands: findDestructiveCommands,
    isDestructiveCommand: isDestructiveCommand,
    buildRevisionRequest: buildRevisionRequest,
    revertMission: revertMission,
    normalizeArtifact: normalizeArtifact,
    extractJobText: extractJobText,
    normalizeBackendJob: normalizeBackendJob,
    normalizeGenerateResult: normalizeGenerateResult,
    recordOutput: recordOutput,
    latestOutputForTool: latestOutputForTool,
    runMissionSelfTest: runMissionSelfTest,
    selfTestMission: runMissionSelfTest,
    buildMissionPrompt: buildMissionPrompt,
    packageMissionOutputs: packageMissionOutputs,
    finalizeMissionAtReview: finalizeMissionAtReview,
    approveMission: approveMission,
    missionPackageFilename: missionPackageFilename,
    missionPackageMarkdown: missionPackageMarkdown,
    missionPackageJson: missionPackageJson,
    speakWithBrowser: speakWithBrowser,
    initMissionPanel: initMissionPanel,
    createMissionController: initMissionPanel
  };
});
