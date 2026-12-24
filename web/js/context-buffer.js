/*
 * Proxima Opt-In Rolling Local Context Buffer.
 * Shared by the desktop app, the web app, the Quick-Launch HUD, and Node tests.
 *
 * Privacy contract:
 * - Captured speech lives in a closure array in volatile RAM only.
 * - Nothing here writes to disk or browser storage, and nothing here sends data
 *   to a backend. The buffer only feeds a local Mission Brief card after an
 *   explicit "Hey Prox, did you catch that?" / "Hey Prox, you catch that?" trigger.
 * - Turning the buffer off, closing the page, or quitting clears the array and
 *   any active brief immediately.
 *
 * The module owns:
 * - The 90-second rolling RAM window and strict age trimming
 * - Local wake-phrase detection for "Hey Prox, did you catch that?" variants
 * - Local Mission Brief summarization (Goal, Constraints, Dimensions/Specs, Time)
 * - A DOM controller for the toggle, indicator pill, HUD pill state, and brief card
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (root) root.ProximaContextBuffer = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var FORMAT_VERSION = 1;
  var BUFFER_WINDOW_MS = 90 * 1000;
  var BUFFER_WINDOW_SECONDS = 90;
  var MAX_ENTRIES = 200;
  var MAX_TRANSCRIPT_CHARS = 24000;
  var MAX_GOAL_CHARS = 240;
  var MAX_CONSTRAINTS = 6;
  var MAX_SPECS = 8;
  var MIN_BUDGET_MINUTES = 1;
  var MAX_BUDGET_MINUTES = 720;
  var RECOGNITION_RETRY_MS = 600;
  var RECOGNITION_NETWORK_RETRY_MS = 2400;

  var TRIGGER_PHRASES = [
    'Hey Prox, did you catch that?',
    "Hey Prox, you catch that?",
    'Hey Prox, catch that?',
    'Hey Prox, did you get that?'
  ];

  var CATCH_TRIGGER_SOURCE = "\\bhey,?\\s+prox\\b[\\s,.:;!?\\u2014\\u2013-]*(?:(?:did\\s+you|do\\s+you|you)\\s+)?(?:catch|get|grab|hear)\\s+(?:that|this)\\b";

  function normalizeApostrophes(text) {
    return String(text == null ? '' : text).replace(/[\u2018\u2019\u02BC]/g, "'");
  }

  function cleanText(text) {
    return normalizeApostrophes(text).replace(/\s+/g, ' ').trim();
  }

  function clip(text, maxLength) {
    var value = String(text == null ? '' : text);
    if (!maxLength || value.length <= maxLength) return value;
    return value.slice(0, Math.max(0, maxLength - 1)).trimEnd() + '…';
  }

  function capitalize(text) {
    var value = String(text == null ? '' : text).trim();
    if (!value) return '';
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  function cloneEntry(entry) {
    return { id: entry.id, text: entry.text, at: entry.at, source: entry.source };
  }

  function cloneBrief(brief) {
    if (!brief) return null;
    return {
      goal: brief.goal || '',
      constraints: (brief.constraints || []).slice(),
      specs: (brief.specs || []).slice(),
      dimensions: (brief.specs || brief.dimensions || []).slice(),
      deadline: brief.deadline || '',
      estimatedTime: brief.estimatedTime ? {
        minutes: brief.estimatedTime.minutes,
        label: brief.estimatedTime.label,
        explicit: Boolean(brief.estimatedTime.explicit),
        seconds: brief.estimatedTime.seconds
      } : { minutes: 30, label: '30 minutes (estimated)', explicit: false, seconds: 1800 },
      estimatedMinutes: brief.estimatedMinutes,
      estimatedLabel: brief.estimatedLabel,
      fields: brief.fields ? {
        goal: brief.fields.goal || '',
        constraints: brief.fields.constraints || '',
        specs: brief.fields.specs || '',
        estimatedTime: brief.fields.estimatedTime || ''
      } : { goal: '', constraints: '', specs: '', estimatedTime: '' },
      sourceCharacters: brief.sourceCharacters || 0,
      isEmpty: Boolean(brief.isEmpty)
    };
  }

  /* ---- Trigger phrase detection ------------------------------------------- */

  function triggerRegex() {
    return new RegExp(CATCH_TRIGGER_SOURCE, 'i');
  }

  function globalTriggerRegex() {
    return new RegExp(CATCH_TRIGGER_SOURCE, 'gi');
  }

  function findCatchTrigger(text) {
    var raw = normalizeApostrophes(text);
    var regex = triggerRegex();
    var match = regex.exec(raw);
    if (!match) return null;
    return {
      matched: true,
      raw: match[0],
      index: match.index,
      before: raw.slice(0, match.index),
      after: raw.slice(match.index + match[0].length)
    };
  }

  function isCatchTrigger(text) {
    return Boolean(findCatchTrigger(text));
  }

  function splitCatchTrigger(text) {
    var found = findCatchTrigger(text);
    if (!found) return { triggered: false, before: cleanText(text), after: '', trigger: '' };
    return {
      triggered: true,
      before: cleanText(found.before).replace(/^[\s,;:.!?-]+|[\s,;:.!?-]+$/g, ''),
      after: cleanText(found.after).replace(/^[\s,;:.!?+-]+|[\s,;:.!?+-]+$/g, ''),
      trigger: found.raw
    };
  }

  /* ---- Formatting helpers -------------------------------------------------- */

  function pluralize(value, singular, plural) {
    return value + ' ' + (value === 1 ? singular : (plural || singular + 's'));
  }

  function formatEstimatedTime(minutes) {
    var total = Math.max(0, Math.round(Number(minutes) || 0));
    if (total === 0) return '0 minutes';
    var hours = Math.floor(total / 60);
    var mins = total % 60;
    if (!hours) return pluralize(total, 'minute');
    if (!mins) return pluralize(hours, 'hour');
    return pluralize(hours, 'hour') + ' ' + pluralize(mins, 'minute');
  }

  function clampBudget(minutes) {
    var value = Number(minutes);
    if (!isFinite(value) || value <= 0) return null;
    return Math.min(MAX_BUDGET_MINUTES, Math.max(MIN_BUDGET_MINUTES, Math.round(value)));
  }

  /* ---- Local time estimate parsing ---------------------------------------- */

  var WORD_NUMBERS = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, twentyfive: 25,
    thirty: 30, forty: 40, fortyfive: 45, fifty: 50, sixty: 60, ninety: 90
  };

  function unitToMinutes(value, unit) {
    var lower = String(unit || '').toLowerCase();
    if (/^h/.test(lower) || lower === 'hour' || lower === 'hours' || lower === 'hr' || lower === 'hrs') {
      return value * 60;
    }
    return value;
  }

  function isNonBudgetTimeContext(lower, index) {
    var before = lower.slice(Math.max(0, index - 18), index);
    return /\b(?:every|each|per|ago|after)\s*$/.test(before) || /\b(?:every|each)\s+\w*\s*$/.test(before);
  }

  function numericValue(raw) {
    var key = String(raw || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!key) return null;
    if (/^\d+(?:\.\d+)?$/.test(key)) return parseFloat(key);
    if (key === 'a' || key === 'an') return 1;
    if (WORD_NUMBERS[key] != null) return WORD_NUMBERS[key];
    var compact = key.replace(/[\s-]+/g, '');
    if (WORD_NUMBERS[compact] != null) return WORD_NUMBERS[compact];
    return null;
  }

  function isLengthMeters(lower, index, end, raw, unit) {
    if (String(unit || '').toLowerCase() !== 'm') return false;
    var after = lower.slice(end, end + 24);
    if (/^\s*(?:tall|high|wide|long|deep|thick|across|apart|spaced|diameter|radius|clearance|from|above|below)\b/.test(after)) return true;
    var before = lower.slice(Math.max(0, index - 18), index);
    if (/\b(?:under|over|within|inside|fit|fits|height|width|length|diameter|radius|max|min|at\s+most|at\s+least)\s*$/.test(before)) return true;
    if (/^\d+\s+m$/i.test(raw)) return true;
    return false;
  }

  function parseEstimatedTime(text) {
    var lower = cleanText(text).toLowerCase();
    if (!lower) return { minutes: null, explicit: false, label: '', raw: '' };

    var combined = /\b(\d+(?:\.\d+)?|an|a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(?:hours?|hrs?|hr|h)\s*(?:and\s+)?(\d+(?:\.\d+)?|five|ten|fifteen|twenty|thirty|forty|fifty|sixty)\s*(?:minutes?|mins?|min)\b/i.exec(lower);
    if (combined) {
      var combinedHours = numericValue(combined[1]);
      var combinedMins = numericValue(combined[2]);
      if (combinedHours != null && combinedMins != null) {
        var combinedTotal = clampBudget(combinedHours * 60 + combinedMins);
        if (combinedTotal) return { minutes: combinedTotal, explicit: true, label: formatEstimatedTime(combinedTotal), raw: combined[0] };
      }
    }
    var hourHalf = /\b(\d+(?:\.\d+)?|an|a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(?:hours?|hrs?|hr|h)\s+and\s+a\s+half\b/i.exec(lower);
    if (hourHalf) {
      var baseHours = numericValue(hourHalf[1]);
      if (baseHours != null) {
        var halfTotal = clampBudget((baseHours + 0.5) * 60);
        if (halfTotal) return { minutes: halfTotal, explicit: true, label: formatEstimatedTime(halfTotal), raw: hourHalf[0] };
      }
    }
    var halfHours = /\b(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\s+and\s+a\s+half\s+hours?\b/i.exec(lower);
    if (halfHours) {
      var andHalfHours = numericValue(halfHours[1]);
      if (andHalfHours != null) {
        var andHalfTotal = clampBudget((andHalfHours + 0.5) * 60);
        if (andHalfTotal) return { minutes: andHalfTotal, explicit: true, label: formatEstimatedTime(andHalfTotal), raw: halfHours[0] };
      }
    }

    if (/\bhalf\s+an?\s+hour\b/.test(lower)) {
      return { minutes: 30, explicit: true, label: formatEstimatedTime(30), raw: 'half an hour' };
    }
    if (/\b(?:an?|one)\s+hour\b/.test(lower) && !/\b(?:one|1)\s+hours\b/.test(lower)) {
      return { minutes: 60, explicit: true, label: formatEstimatedTime(60), raw: 'an hour' };
    }

    var candidates = [];
    var match;
    var cueRegex = /\b(?:you|we|i)(?:\s+have(?:\s+got)?|'ve(?:\s+got)?|\s+got)?\s+(?:about\s+|roughly\s+|around\s+|only\s+|just\s+|still\s+)?(\d+(?:\.\d+)?)\s*(minutes?|mins?|min|m|hours?|hrs?|hr|h)\b/gi;
    while ((match = cueRegex.exec(lower)) !== null) {
      if (isLengthMeters(lower, match.index, match.index + match[0].length, match[0], match[2])) continue;
      candidates.push({ minutes: unitToMinutes(parseFloat(match[1]), match[2]), index: match.index, raw: match[0], cue: true });
    }
    var cueWindowRegex = /\b(?:within|in|under|for|next|take|takes|spend|budget(?:\s+of)?|time\s+limit(?:\s+of)?|finish(?:\s+it)?\s+in|done\s+in|send(?:\s+it)?\s+in|ready\s+in|give\s+me)\s+(?:the\s+next\s+|about\s+|roughly\s+|around\s+|under\s+|up\s+to\s+)?(\d+(?:\.\d+)?)\s*(minutes?|mins?|min|m|hours?|hrs?|hr|h)\b/gi;
    while ((match = cueWindowRegex.exec(lower)) !== null) {
      if (isNonBudgetTimeContext(lower, match.index)) continue;
      if (isLengthMeters(lower, match.index, match.index + match[0].length, match[0], match[2])) continue;
      candidates.push({ minutes: unitToMinutes(parseFloat(match[1]), match[2]), index: match.index, raw: match[0], cue: true });
    }
    var compactRegex = /\b(\d{1,3})m\b/gi;
    while ((match = compactRegex.exec(lower)) !== null) {
      if (isLengthMeters(lower, match.index, match.index + match[0].length, match[0], 'm')) continue;
      candidates.push({ minutes: parseFloat(match[1]), index: match.index, raw: match[0], cue: false });
    }

    var wordRegex = /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety|half\s+an?\s+hour)\s*(minutes?|mins?|min|hours?|hrs?|hr)\b/gi;
    while ((match = wordRegex.exec(lower)) !== null) {
      var word = match[1].replace(/\s+/g, ' ');
      var amount = word === 'half an hour' || word === 'half a hour' ? 30 : (WORD_NUMBERS[word] || 0);
      if (amount) candidates.push({ minutes: unitToMinutes(amount, match[2] === 'half an hour' ? 'minutes' : match[2]), index: match.index, raw: match[0], cue: false });
    }

    if (!candidates.length) {
      var hourRegex = /\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|hr|h)\b/gi;
      while ((match = hourRegex.exec(lower)) !== null) {
        if (isNonBudgetTimeContext(lower, match.index)) continue;
        candidates.push({ minutes: parseFloat(match[1]) * 60, index: match.index, raw: match[0], cue: false });
      }
      var minuteRegex = /\b(\d+(?:\.\d+)?)\s*(minutes?|mins?|min)\b/gi;
      while ((match = minuteRegex.exec(lower)) !== null) {
        if (isNonBudgetTimeContext(lower, match.index)) continue;
        candidates.push({ minutes: parseFloat(match[1]), index: match.index, raw: match[0], cue: false });
      }
    }

    if (!candidates.length) return { minutes: null, explicit: false, label: '', raw: '' };
    candidates.sort(function (left, right) {
      if (left.cue !== right.cue) return left.cue ? -1 : 1;
      return left.index - right.index;
    });
    var winner = candidates[0];
    var minutes = clampBudget(winner.minutes);
    if (!minutes) return { minutes: null, explicit: false, label: '', raw: '' };
    return { minutes: minutes, explicit: true, label: formatEstimatedTime(minutes), raw: cleanText(winner.raw) };
  }

  /* ---- Local Mission Brief summarization ----------------------------------- */

  var FILLER_PREFIX_RE = /^(?:(?:okay|ok|so|alright|all right|right|well|now|basically|actually|um+|uh+|erm+|yeah|yep|hey|hi|hello|thanks|thank you|please|team|everyone|everybody|guys|folks|buddy|boss)[,:;\s-]+)+/i;
  var DEADLINE_SOURCE = "\\b(?:by|before|due)\\s+((?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|end\\s+of\\s+(?:the\\s+)?(?:day|week|month)|eod|cob|next\\s+week|noon|midnight|\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)|\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?))\\b";
  var CONSTRAINT_RE = /\b(?:must|have to|has to|had to|needs? to|should(?:n't| not)?|cannot|can't|can not|do not|don't|avoid|only|no more than|no less than|at least|at most|under|over|within|inside|fits?|holds?|supports?|weighs?|weight|keep|use|using|made of|material|budget|cost|max(?:imum)?|min(?:imum)?|limit|requires?|includes?|including|add|adds|exclude|without|compatible|durable|waterproof|tolerance|focus on|target(?:ed|s|ing)?|by (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|noon|midnight|next week)|due (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|next week))\b/i;

  function stripFillers(text) {
    var value = cleanText(text);
    var previous = '';
    while (value !== previous) {
      previous = value;
      value = value.replace(FILLER_PREFIX_RE, '').trim();
    }
    return value.replace(/^(?:and|but)\s+/i, '').trim();
  }

  function stripWakeWords(text) {
    var value = cleanText(text).replace(globalTriggerRegex(), ' ');
    value = value.replace(/\bhey,?\s+prox\b[\s,.:;!?-]*/gi, ' ');
    return cleanText(value);
  }

  function splitSentences(text) {
    var raw = cleanText(text);
    var sentences = [];
    var buffer = '';
    for (var i = 0; i < raw.length; i += 1) {
      var ch = raw.charAt(i);
      if (ch === ';' || ch === '\n') {
        if (buffer.trim()) sentences.push(buffer.trim());
        buffer = '';
        continue;
      }
      buffer += ch;
      if (ch === '.' || ch === '!' || ch === '?') {
        var prev = raw.charAt(i - 1);
        var next = raw.charAt(i + 1);
        if (ch === '.' && /\d/.test(prev) && /\d/.test(next)) continue;
        if (next === '' || /\s/.test(next) || next === '"' || next === "'") {
          if (buffer.trim()) sentences.push(buffer.trim());
          buffer = '';
        }
      }
    }
    if (buffer.trim()) sentences.push(buffer.trim());
    return sentences;
  }

  function extractDeadline(text) {
    var regex = new RegExp(DEADLINE_SOURCE, 'i');
    var match = regex.exec(cleanText(text));
    if (!match) return { phrase: '', constraint: '', raw: '' };
    var phrase = cleanText(match[0]);
    return { phrase: phrase, constraint: capitalize('Deliver ' + phrase), raw: phrase };
  }

  function removeDeadline(text) {
    return cleanText(String(text || '').replace(new RegExp(DEADLINE_SOURCE, 'gi'), ' ')).replace(/\s+([.!?])/g, '$1');
  }

  var TIME_NUMBER_SOURCE = "(?:\\d+(?:\\.\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
  var TIME_UNIT_SOURCE = "(?:hours?|hrs?|hr|h|minutes?|mins?|min|m)";
  var TIME_PHRASE_SOURCE = TIME_NUMBER_SOURCE + "\\s*" + TIME_UNIT_SOURCE + "(?:\\s*(?:and\\s+)?" + TIME_NUMBER_SOURCE + "\\s*" + TIME_UNIT_SOURCE + ")?(?:\\s+and\\s+a\\s+half)?";

  function leadingBudgetMatch(value) {
    var pattern = new RegExp("^(?:you|we|i)(?:\\s+have(?:\\s+got)?|'ve(?:\\s+got)?|\\s+got)?\\s+(?:about\\s+|roughly\\s+|around\\s+|only\\s+|just\\s+)?(" + TIME_PHRASE_SOURCE + ")\\b\\s+(?:to|for)\\s+(.+)$", "i");
    return pattern.exec(value);
  }

  function isTimeBudgetSentence(sentence) {
    var value = stripFillers(sentence);
    if (!value) return false;
    if (leadingBudgetMatch(value)) return true;
    var prefix = new RegExp("^(?:you|we|i)(?:\\s+have(?:\\s+got)?|'ve(?:\\s+got)?|\\s+got)?\\s+(?:about\\s+|roughly\\s+|around\\s+|only\\s+|just\\s+)?" + TIME_PHRASE_SOURCE + "(?:\\b|\\s|$)", "i");
    return prefix.test(value);
  }

  function isPureConstraintSentence(sentence) {
    var s = stripFillers(sentence);
    if (!s) return false;
    return /^(?:it|this|that|they|these|those|the\s+[a-z0-9-]+)\s+(?:also\s+)?(?:has to|have to|needs? to|must|should|shouldn't|should not|can't|cannot|will need to|will have to)\b/i.test(s)
      || /^(?:use|using|keep|make sure|ensure|avoid|don't|do not|must|should|include|includes|add|exclude|no more than|no less than|at least|at most|only|fit|fits|hold|holds|support|supports|target|focus on|deliver|leave|stay|set|apply|follow|remember)\b/i.test(s);
  }

  function goalFromSentence(sentence) {
    var s = stripFillers(sentence);
    s = removeDeadline(s);
    s = s.replace(/[.!?]+$/, '').trim();
    s = s.replace(/^(?:please\s+)?(?:can|could|would)\s+you\s+(?:please\s+)?/i, '');
    s = s.replace(/^(?:i|we)\s+(?:really\s+)?(?:need|want)\s+you\s+to\s+/i, '');
    var match = /^(?:we|i|they|you)\s+(?:really\s+)?(?:need|want|are\s+looking\s+for|are\s+building|'re\s+building|are\s+designing|'re\s+designing|are\s+planning|'re\s+planning|are\s+working\s+on|'re\s+working\s+on)\s+(?:to\s+)?(.+)$/i.exec(s);
    if (match) s = match[1].trim();
    s = s.replace(/^(?:the\s+)?(?:current\s+|new\s+|next\s+)?(?:task|goal|job|objective)\s*(?:is|:)\s*/i, '');
    s = s.replace(/^to\s+/i, '');
    s = s.replace(/^(?:a|an|the)\s+/i, '');
    s = s.replace(/\s+(?:for me|please)$/i, '').trim();
    s = s.replace(/[.!?]+$/, '').trim();
    return clip(capitalize(s), MAX_GOAL_CHARS);
  }

  function goalFromTimeBudgetSentence(sentence) {
    var value = stripFillers(sentence);
    var match = leadingBudgetMatch(value);
    if (!match) return '';
    var remainder = removeDeadline(match[2]).replace(/[.!?]+$/, '').trim();
    if (!remainder) return '';
    if (/^(?:build|make|do|finish|complete|prepare|create|design|write|handle)\s+(?:it|that|this)\b/i.test(remainder)) return '';
    return goalFromSentence(remainder);
  }

  function extractGoal(sentences) {
    for (var i = 0; i < sentences.length; i += 1) {
      var sentence = stripFillers(sentences[i]);
      if (!sentence) continue;
      if (isTimeBudgetSentence(sentence)) {
        var timeGoal = goalFromTimeBudgetSentence(sentence);
        if (timeGoal) return clip(timeGoal, MAX_GOAL_CHARS);
        continue;
      }
      if (!removeDeadline(sentence).replace(/[.!?]+$/, '').trim()) continue;
      if (isPureConstraintSentence(sentence)) continue;
      var candidate = goalFromSentence(sentence);
      if (candidate && !/^(?:it|that|this|them|those|these)$/i.test(candidate)) return candidate;
    }
    return '';
  }

  function splitClauses(sentence) {
    var value = stripFillers(sentence);
    value = value.replace(/\s+\b(?:that|which)\s+(?=(?:must|has to|have to|needs? to|should|can|cannot|fits?|holds?|supports?|weighs?|is made)\b)/gi, ', ');
    var commaParts = value.split(/\s*(?:;|,)\s*/);
    var clauses = [];
    commaParts.forEach(function (part) {
      var pieces = part.split(/\s+and\s+(?=(?:it|this|that|they|we|you|i|keep|use|add|include|exclude|avoid|fit|fits|hold|holds|support|support|focus|target|ensure|make|don't|do not|no|not|under|over|within|only|must|should|has|have|needs?|can|cannot|deliver|leave|stay|be|make sure)\b)/i);
      pieces.forEach(function (piece) {
        var cleaned = stripFillers(piece).replace(/[.!?]+$/, '').trim();
        if (cleaned) clauses.push(cleaned);
      });
    });
    return clauses;
  }

  function normalizeConstraint(clause) {
    var s = stripFillers(clause).replace(/[.!?]+$/, '').trim();
    s = s.replace(/^(?:it|this|that|they|these|those)\s+(?:also\s+)?(?:has to|have to|needs? to|must|should|will need to|will have to|can|could|would)\s+/i, '');
    s = s.replace(/^(?:must|should|has to|have to|needs? to|need to|also)\s+/i, '');
    s = s.replace(/^(?:please\s+)/i, '');
    s = s.replace(/^(?:and)\s+/i, '');
    s = s.replace(/\s+/g, ' ').trim();
    return clip(capitalize(s), 160);
  }

  function extractConstraints(sentences, goalSentence, deadline) {
    var constraints = [];
    var seen = {};
    function pushConstraint(value) {
      var cleaned = clip(cleanText(value), 160);
      if (!cleaned) return;
      var key = cleaned.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      constraints.push(cleaned);
    }
    if (deadline && deadline.constraint) pushConstraint(deadline.constraint);

    sentences.forEach(function (sentence) {
      if (isTimeBudgetSentence(sentence)) return;
      var isGoalSentence = goalSentence && sentence === goalSentence;
      var clauses = splitClauses(sentence);
      clauses.forEach(function (clause) {
        if (!clause) return;
        if (isTimeBudgetSentence(clause)) return;
        var matchesConstraint = CONSTRAINT_RE.test(clause);
        if (!matchesConstraint) return;
        if (isGoalSentence) {
          var strippedSentence = stripFillers(sentence).replace(/[.!?]+$/, '').trim();
          var strippedClause = stripFillers(clause).replace(/[.!?]+$/, '').trim();
          if (strippedClause.toLowerCase() === strippedSentence.toLowerCase()) return;
          if (deadline && new RegExp('^' + DEADLINE_SOURCE.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') + '$', 'i').test(strippedClause)) return;
        }
        pushConstraint(normalizeConstraint(clause));
      });
    });
    return constraints.slice(0, MAX_CONSTRAINTS);
  }

  function collectSpecMatches(text, regex, collected) {
    var pattern = new RegExp(regex.source, regex.flags.indexOf('g') === -1 ? regex.flags + 'g' : regex.flags);
    var match;
    while ((match = pattern.exec(text)) !== null) {
      if (!match[0]) {
        pattern.lastIndex += 1;
        continue;
      }
      var value = cleanText(match[0]);
      if (value) collected.push({ text: value, index: match.index, end: match.index + match[0].length });
    }
  }

  function extractSpecs(text) {
    var source = cleanText(text);
    var found = [];
    collectSpecMatches(source, /\b\d+(?:\.\d+)?\s*(?:mm|cm|m|in(?:ch(?:es)?)?|ft)(?:\s*(?:by|x|\u00d7|\*)\s*\d+(?:\.\d+)?\s*(?:mm|cm|m|in(?:ch(?:es)?)?|ft)){1,2}\b/gi, found);
    collectSpecMatches(source, /\b\d+(?:\.\d+)?\s*(?:mm|cm|m|in(?:ch(?:es)?)?|ft)\s*(?:by|x|\u00d7|\*)\s*\d+(?:\.\d+)?(?:\s*(?:by|x|\u00d7|\*)\s*\d+(?:\.\d+)?)?\s*(?:mm|cm|m|in(?:ch(?:es)?)?|ft)\b/gi, found);
    collectSpecMatches(source, /\b\d+(?:\.\d+)?\s*(?:x|\u00d7|\*)\s*\d+(?:\.\d+)?(?:\s*(?:x|\u00d7|\*)\s*\d+(?:\.\d+)?)?\s*(?:mm|cm|m|in(?:ch(?:es)?)?|ft)\b/gi, found);
    collectSpecMatches(source, /\b\d+(?:\.\d+)?\s*(?:mm|cm|m|inch(?:es)?|in|ft|kg|grams?|mg|g|lbs?|oz|volts?|v|amps?|a|watts?|w|khz|mhz|ghz|hz|\u00b0c|\u00b0f|degrees?|deg|%|rpm|nm|bar|psi|mpa|kpa|ml|liters?|l)\b/gi, found);
    collectSpecMatches(source, /\b(?:M(?:[2-9]|1[0-6])(?:\s*[x\u00d7]\s*\d+(?:\.\d+)?)?|USB(?:\s*[- ]?\s*[AC]|\s*\d(?:\.\d)?)?|HDMI|Wi-?Fi(?:\s*\d(?:\.\d)?)?|Bluetooth(?:\s*\d(?:\.\d)?)?|BLE|IP\d{2}|NEMA\s*\d+|I2C|SPI|UART|GPIO|PWM|ESP32|Arduino|Raspberry\s+Pi(?:\s*\d)?|ROS(?:\s*2)?|PETG|PLA|ABS|TPU|ASA|Nylon)\b/gi, found);
    collectSpecMatches(source, /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:(?:M\d+|USB-C?|[A-Z]\d+)\s+)?(?:screw\s+)?(?:holes?|slots?|mounts?|ports?|pins?|layers?|slides?|pages?|sections?|cells?|batter(?:y|ies)|wheels?|motors?|servos?|legs?|arms?|joints?|sensors?|screws?)\b/gi, found);

    found.sort(function (left, right) {
      if (left.index !== right.index) return left.index - right.index;
      return (right.end - right.index) - (left.end - left.index);
    });
    var chosen = [];
    found.forEach(function (candidate) {
      var overlaps = chosen.some(function (item) {
        return candidate.index < item.end && candidate.end > item.index;
      });
      if (!overlaps) chosen.push(candidate);
    });
    chosen.sort(function (left, right) { return left.index - right.index; });
    var specs = [];
    var seen = {};
    chosen.forEach(function (item) {
      var key = item.text.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      specs.push(item.text);
    });
    return specs.slice(0, MAX_SPECS);
  }

  function autoEstimateMinutes(text, constraints, specs) {
    var lower = cleanText(text).toLowerCase();
    var words = (lower.match(/[a-z0-9'-]+/g) || []).length;
    var minutes = 30;
    var domainMatched = false;
    if (/\b(?:slides?|deck|presentation|powerpoint|pptx)\b/.test(lower)) { minutes = 30; domainMatched = true; }
    if (/\b(?:code|script|app|api|repo|repository|website|web app|landing page|html)\b/.test(lower)) { minutes = 45; domainMatched = true; }
    if (/\b(?:cad|openscad|stl|3d print|3d-print|bracket|enclosure|robot|pcb|firmware|assembly)\b/.test(lower)) { minutes = 45; domainMatched = true; }
    if ((constraints.length + specs.length) >= 5 || words > 80) { minutes = 60; domainMatched = true; }
    if (!domainMatched && words > 0 && words < 18 && (constraints.length + specs.length) <= 1) minutes = 15;
    if (!words) minutes = 30;
    return clampBudget(minutes) || 30;
  }

  function summarizeTranscript(transcript, options) {
    options = options || {};
    var speech = stripWakeWords(transcript);
    var sentences = splitSentences(speech);
    var deadline = extractDeadline(speech);
    var goal = extractGoal(sentences);
    var goalSentence = '';
    for (var i = 0; i < sentences.length; i += 1) {
      if (goalFromSentence(sentences[i]).toLowerCase() === (goal || '').toLowerCase()) {
        goalSentence = sentences[i];
        break;
      }
    }
    var constraints = extractConstraints(sentences, goalSentence, deadline);
    var specs = extractSpecs(speech);
    var explicitTime = parseEstimatedTime(speech);
    var minutes = explicitTime.minutes || autoEstimateMinutes(speech, constraints, specs);
    var label = explicitTime.explicit ? formatEstimatedTime(minutes) : formatEstimatedTime(minutes) + ' (estimated)';
    var brief = {
      goal: goal,
      constraints: constraints,
      specs: specs,
      dimensions: specs.slice(),
      deadline: deadline.phrase || '',
      estimatedTime: {
        minutes: minutes,
        label: label,
        explicit: Boolean(explicitTime.explicit),
        seconds: minutes * 60
      },
      estimatedMinutes: minutes,
      estimatedLabel: label,
      fields: {
        goal: goal,
        constraints: constraints.join('; '),
        specs: specs.join('; '),
        estimatedTime: label
      },
      sourceCharacters: speech.length,
      isEmpty: !speech || (!goal && !constraints.length && !specs.length)
    };
    return brief;
  }

  function splitListInput(value) {
    return String(value == null ? '' : value)
      .split(/\n|;/)
      .map(function (item) { return cleanText(item).replace(/[.;]+$/, ''); })
      .filter(Boolean);
  }

  function briefFromFields(fields, fallbackMinutes) {
    fields = fields || {};
    var goal = cleanText(fields.goal || '').replace(/[.]+$/, '');
    var constraints = splitListInput(fields.constraints).slice(0, MAX_CONSTRAINTS);
    var specs = splitListInput(fields.specs).slice(0, MAX_SPECS);
    var minutes = clampBudget(fields.minutes != null ? fields.minutes : fields.estimatedMinutes);
    if (!minutes) minutes = clampBudget(fallbackMinutes) || 30;
    var label = formatEstimatedTime(minutes);
    return {
      goal: clip(goal, MAX_GOAL_CHARS),
      constraints: constraints,
      specs: specs,
      dimensions: specs.slice(),
      deadline: '',
      estimatedTime: { minutes: minutes, label: label, explicit: true, seconds: minutes * 60 },
      estimatedMinutes: minutes,
      estimatedLabel: label,
      fields: {
        goal: clip(goal, MAX_GOAL_CHARS),
        constraints: constraints.join('; '),
        specs: specs.join('; '),
        estimatedTime: label
      },
      sourceCharacters: 0,
      isEmpty: !goal && !constraints.length && !specs.length
    };
  }

  function buildMissionCommand(brief, minutesOverride) {
    if (!brief) return '';
    var goal = cleanText(brief.goal || (brief.fields && brief.fields.goal) || '');
    if (!goal) return '';
    var constraints = Array.isArray(brief.constraints) ? brief.constraints.slice() : splitListInput(brief.fields && brief.fields.constraints);
    var specs = Array.isArray(brief.specs) ? brief.specs.slice() : splitListInput(brief.fields && brief.fields.specs);
    var minutes = clampBudget(minutesOverride) || clampBudget(brief.estimatedMinutes) || (brief.estimatedTime && clampBudget(brief.estimatedTime.minutes)) || 30;
    var lines = [goal];
    if (constraints.length) lines.push('Constraints: ' + constraints.join('; '));
    if (specs.length) lines.push('Dimensions/specs: ' + specs.join('; '));
    return '/mission ' + minutes + 'm ' + clip(lines.join('\n'), 3500);
  }

  /* ---- Strictly volatile rolling RAM buffer ------------------------------- */

  function createRollingBuffer(options) {
    options = options || {};
    var windowMs = Number(options.windowMs) > 0 ? Number(options.windowMs) : BUFFER_WINDOW_MS;
    var maxEntries = Number(options.maxEntries) > 0 ? Number(options.maxEntries) : MAX_ENTRIES;
    var maxChars = Number(options.maxChars) > 0 ? Number(options.maxChars) : MAX_TRANSCRIPT_CHARS;
    var nowFn = typeof options.now === 'function' ? options.now : function () { return Date.now(); };
    var entries = [];
    var nextId = 1;

    function stampFor(at) {
      var value = at != null && isFinite(Number(at)) ? Number(at) : Number(nowFn());
      return isFinite(value) ? value : 0;
    }

    function trim(at) {
      var now = stampFor(at);
      var cutoff = now - windowMs;
      var removed = 0;
      while (entries.length && entries[0].at < cutoff) {
        entries.shift();
        removed += 1;
      }
      while (entries.length > maxEntries) {
        entries.shift();
        removed += 1;
      }
      var chars = 0;
      entries.forEach(function (entry) { chars += entry.text.length; });
      while (chars > maxChars && entries.length > 1) {
        chars -= entries.shift().text.length;
        removed += 1;
      }
      return removed;
    }

    function add(text, at, meta) {
      var value = cleanText(text);
      if (!value) return null;
      var stamp = stampFor(at);
      trim(stamp);
      var entry = {
        id: 'ctx-' + (nextId++),
        text: value,
        at: stamp,
        source: (meta && meta.source) || 'speech'
      };
      var insertAt = entries.length;
      while (insertAt > 0 && entries[insertAt - 1].at > stamp) insertAt -= 1;
      entries.splice(insertAt, 0, entry);
      trim(stamp);
      return cloneEntry(entry);
    }

    function snapshot(at) {
      trim(at);
      return entries.map(cloneEntry);
    }

    function popLast() {
      if (!entries.length) return null;
      var entry = entries.pop();
      return entry ? cloneEntry(entry) : null;
    }

    function peekLast() {
      if (!entries.length) return null;
      return cloneEntry(entries[entries.length - 1]);
    }

    function purge() {
      var removed = entries.length;
      entries.length = 0;
      return removed;
    }

    function stats(at) {
      trim(at);
      var now = stampFor(at);
      var chars = 0;
      entries.forEach(function (entry) { chars += entry.text.length; });
      return {
        count: entries.length,
        charCount: chars,
        windowMs: windowMs,
        windowSeconds: Math.round(windowMs / 1000),
        durationMs: entries.length ? Math.max(0, now - entries[0].at) : 0
      };
    }

    return {
      push: add,
      add: add,
      snapshot: snapshot,
      trim: trim,
      popLast: popLast,
      peekLast: peekLast,
      purge: purge,
      clear: purge,
      size: function (at) { trim(at); return entries.length; },
      stats: stats,
      getWindowMs: function () { return windowMs; }
    };
  }

  /* ---- Buffer engine (RAM only, wake-phrase trigger, local summary) -------- */

  function createContextEngine(options) {
    options = options || {};
    var nowFn = typeof options.now === 'function' ? options.now : function () { return Date.now(); };
    var windowMs = Number(options.windowMs) > 0 ? Number(options.windowMs) : BUFFER_WINDOW_MS;
    var buffer = createRollingBuffer({ windowMs: windowMs, now: nowFn, maxEntries: options.maxEntries, maxChars: options.maxChars });
    var summarizer = typeof options.summarize === 'function' ? options.summarize : summarizeTranscript;
    var setIntervalFn = options.setInterval || (root && typeof root.setInterval === 'function' ? root.setInterval.bind(root) : null);
    var clearIntervalFn = options.clearInterval || (root && typeof root.clearInterval === 'function' ? root.clearInterval.bind(root) : null);
    var timerMs = Number(options.trimIntervalMs) > 0 ? Number(options.trimIntervalMs) : 1000;
    var enabled = false;
    var timer = null;
    var activeBrief = null;
    var lastTrigger = null;
    var triggerCount = 0;
    var destroyed = false;

    function now() {
      var value = Number(nowFn());
      return isFinite(value) ? value : Date.now();
    }

    function emitState(reason) {
      if (typeof options.onStateChange === 'function') {
        try { options.onStateChange(getState(), reason || ''); } catch (error) { /* state listeners are optional */ }
      }
    }

    function startTimer() {
      stopTimer();
      if (!setIntervalFn || timerMs <= 0) return;
      timer = setIntervalFn(function () {
        if (!enabled) return;
        var removed = buffer.trim(now());
        if (removed > 0) {
          emitState('trim');
          if (typeof options.onBufferChange === 'function') {
            try { options.onBufferChange(buffer.stats(now())); } catch (error) { /* optional */ }
          }
        }
      }, timerMs);
      if (timer && typeof timer.unref === 'function') timer.unref();
    }

    function stopTimer() {
      if (timer != null && clearIntervalFn) clearIntervalFn(timer);
      timer = null;
    }

    function setEnabled(next) {
      enabled = Boolean(next);
      if (!enabled) {
        stopTimer();
        buffer.purge();
        activeBrief = null;
        lastTrigger = null;
        emitState('disabled');
        return getState();
      }
      startTimer();
      emitState('enabled');
      return getState();
    }

    function joinTranscript(entries, explicit) {
      var texts = entries.map(function (entry) { return entry.text; });
      if (explicit) texts.push(explicit);
      return clip(cleanText(texts.join(' ')), MAX_TRANSCRIPT_CHARS);
    }

    function handleTrigger(triggerText, explicit, at, beforeText) {
      if (beforeText) buffer.push(beforeText, at);
      var entries = buffer.snapshot(at);
      var transcript = joinTranscript(entries, explicit);
      buffer.purge();
      var brief = cloneBrief(summarizer(transcript, { now: at, triggerText: triggerText }));
      activeBrief = brief;
      lastTrigger = { at: at, triggerText: triggerText, entryCount: entries.length, transcriptChars: transcript.length };
      triggerCount += 1;
      var triggerResult = {
        triggered: true,
        type: 'mission-brief',
        brief: brief,
        transcript: transcript,
        entries: entries,
        capturedAt: at,
        windowMs: windowMs,
        windowSeconds: Math.round(windowMs / 1000),
        triggerText: triggerText,
        explicitRequest: explicit
      };
      emitState('trigger');
      if (typeof options.onTrigger === 'function') {
        try { options.onTrigger(triggerResult); } catch (error) { /* trigger listeners are optional */ }
      }
      return triggerResult;
    }

    function pushTranscript(text, at) {
      if (!enabled || destroyed) return { triggered: false, ignored: true };
      var raw = cleanText(text);
      if (!raw) return { triggered: false, ignored: true };
      var stamp = at != null && isFinite(Number(at)) ? Number(at) : now();
      buffer.trim(stamp);

      // Handle a natural pause between "Hey Prox" and "did you catch that?".
      var found = findCatchTrigger(raw);
      if (!found) {
        var tail = /^(?:(?:did|do)\s+you\s+|you\s+)?(?:catch|get|grab|hear)\s+(?:that|this)\b/i.exec(raw);
        var last = buffer.peekLast();
        var wakeTail = last ? /^([\s\S]*?)\bhey,?\s+prox\s*[,.!?:;-]*$/i.exec(last.text) : null;
        if (tail && last && wakeTail && (stamp - last.at) <= 5000) {
          buffer.popLast();
          var prior = cleanText(wakeTail[1]).replace(/^[\s,;:.!?-]+|[\s,;:.!?-]+$/g, '');
          if (prior) buffer.push(prior, last.at);
          var explicitTail = cleanText(raw.slice(tail[0].length)).replace(/^[\s,;:.!?-]+|[\s,;:.!?+-]+$/g, '');
          return handleTrigger('Hey Prox, ' + tail[0], explicitTail, stamp, '');
        }
      }

      if (found) {
        var before = cleanText(found.before).replace(/^[\s,;:.!?-]+|[\s,;:.!?-]+$/g, '');
        var after = cleanText(found.after).replace(/^[\s,;:.!?-]+|[\s,;:.!?+-]+$/g, '');
        return handleTrigger(found.raw, after, stamp, before);
      }

      var entry = buffer.push(raw, stamp);
      emitState('push');
      if (typeof options.onBufferChange === 'function') {
        try { options.onBufferChange(buffer.stats(stamp)); } catch (error) { /* optional */ }
      }
      return { triggered: false, entry: entry };
    }

    function setActiveBrief(brief) {
      if (!brief) return null;
      activeBrief = cloneBrief(brief);
      emitState('brief-edit');
      return cloneBrief(activeBrief);
    }

    function discardBrief() {
      activeBrief = null;
      lastTrigger = null;
      emitState('discard');
    }

    function purge(reason) {
      var removed = buffer.purge();
      activeBrief = null;
      lastTrigger = null;
      emitState(reason || 'purge');
      return removed;
    }

    function getState() {
      var stats = buffer.stats(now());
      return {
        enabled: enabled,
        entryCount: stats.count,
        charCount: stats.charCount,
        windowMs: windowMs,
        windowSeconds: Math.round(windowMs / 1000),
        durationMs: stats.durationMs,
        briefOpen: Boolean(activeBrief),
        triggerCount: triggerCount,
        lastTriggerAt: lastTrigger ? lastTrigger.at : null,
        activeBrief: cloneBrief(activeBrief)
      };
    }

    function destroy() {
      destroyed = true;
      enabled = false;
      stopTimer();
      buffer.purge();
      activeBrief = null;
      lastTrigger = null;
      emitState('destroy');
    }

    return {
      isEnabled: function () { return enabled; },
      setEnabled: setEnabled,
      enable: function () { return setEnabled(true); },
      disable: function () { return setEnabled(false); },
      pushTranscript: pushTranscript,
      acceptTranscript: pushTranscript,
      getSnapshot: function (at) { return buffer.snapshot(at); },
      getEntries: function (at) { return buffer.snapshot(at); },
      getStats: function (at) { return buffer.stats(at); },
      getActiveBrief: function () { return cloneBrief(activeBrief); },
      setActiveBrief: setActiveBrief,
      updateBrief: setActiveBrief,
      discardBrief: discardBrief,
      purge: purge,
      getState: getState,
      destroy: destroy,
      _buffer: buffer
    };
  }

  /* ---- DOM controller ------------------------------------------------------ */

  function initContextBuffer(options) {
    options = options || {};
    var win = options.window || (typeof window !== 'undefined' ? window : root);
    var doc = options.document || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    function byId(id) { return doc.getElementById(id); }
    var els = {
      toggle: byId('context-buffer-enabled'),
      pill: byId('context-buffer-pill'),
      settingsStatus: byId('context-buffer-settings-status'),
      card: byId('context-brief-card'),
      source: byId('context-brief-source'),
      goal: byId('context-brief-goal'),
      constraints: byId('context-brief-constraints'),
      specs: byId('context-brief-specs'),
      time: byId('context-brief-time'),
      goalInput: byId('context-brief-goal-input'),
      constraintsInput: byId('context-brief-constraints-input'),
      specsInput: byId('context-brief-specs-input'),
      timeInput: byId('context-brief-time-input'),
      approve: byId('context-brief-approve'),
      edit: byId('context-brief-edit'),
      discard: byId('context-brief-discard'),
      status: byId('context-brief-status'),
      live: byId('context-buffer-live'),
      editor: byId('context-brief-editor'),
      view: byId('context-brief-view')
    };
    if (!els.toggle && !els.pill && !els.card) return null;

    var nowFn = typeof options.now === 'function' ? options.now : function () { return Date.now(); };
    var enabled = Boolean(options.initialEnabled);
    var editing = false;
    var settingsMessage = '';
    var statusTone = '';
    var recognition = null;
    var recognitionActive = false;
    var recognitionGeneration = 0;
    var restartTimer = null;
    var lastRecognitionError = '';
    var destroyed = false;

    var engine = createContextEngine({
      now: nowFn,
      windowMs: options.windowMs,
      summarize: options.summarize,
      onTrigger: handleTrigger,
      onStateChange: function () { /* rendered explicitly after actions */ }
    });

    function announce(text) {
      if (els.live) {
        els.live.textContent = '';
        win.setTimeout(function () { if (els.live) els.live.textContent = String(text || ''); }, 20);
      }
      if (typeof options.announce === 'function') {
        try { options.announce(text); } catch (error) { /* optional */ }
      }
    }

    function setCardStatus(message, tone) {
      if (!els.status) return;
      els.status.textContent = message || '';
      els.status.hidden = !message;
      if (tone) els.status.dataset.tone = tone;
      else delete els.status.dataset.tone;
    }

    function setSettingsStatus(message, tone) {
      settingsMessage = message || '';
      statusTone = tone || '';
      if (els.settingsStatus) {
        els.settingsStatus.textContent = settingsMessage;
        if (tone) els.settingsStatus.dataset.tone = tone;
        else delete els.settingsStatus.dataset.tone;
      }
    }

    function defaultSettingsMessage() {
      if (!enabled) return 'Off · No speech is stored.';
      if (lastRecognitionError === 'unavailable') {
        return 'On · Buffer ready · 90 seconds in RAM only. Local speech recognition is unavailable in this window.';
      }
      if (lastRecognitionError && lastRecognitionError !== 'on') {
        return 'On · Reconnecting local speech · 90 seconds in RAM only. ' + lastRecognitionError;
      }
      return 'On · Listening locally · last 90 seconds stay in RAM only.';
    }

    function refreshSettingsStatus() {
      if (!enabled) setSettingsStatus(settingsMessage && statusTone === 'error' && !engine.isEnabled() ? settingsMessage : 'Off · No speech is stored.');
      else setSettingsStatus(settingsMessage || defaultSettingsMessage(), statusTone);
    }

    function renderState() {
      if (els.toggle) els.toggle.checked = enabled;
      if (els.pill) {
        els.pill.hidden = !enabled;
        els.pill.setAttribute('aria-pressed', enabled ? 'true' : 'false');
        els.pill.dataset.state = enabled ? 'on' : 'off';
        els.pill.title = enabled ? 'Local context buffer is on · last 90s in RAM only. Open Voice & Persona settings.' : 'Local context buffer is off';
      }
      if (els.settingsStatus) refreshSettingsStatus();
    }

    function clearCardContent() {
      [els.goal, els.constraints, els.specs, els.time].forEach(function (node) { if (node) node.textContent = ''; });
      [els.goalInput, els.constraintsInput, els.specsInput, els.timeInput].forEach(function (node) { if (node) node.value = ''; });
      setCardStatus('', '');
    }

    function setEditing(next) {
      editing = Boolean(next);
      if (els.card) els.card.dataset.editing = editing ? 'true' : 'false';
      if (els.editor) els.editor.hidden = !editing;
      if (els.view) els.view.hidden = editing;
      if (els.edit) {
        els.edit.textContent = editing ? 'Done editing' : 'Edit Brief';
        els.edit.setAttribute('aria-pressed', editing ? 'true' : 'false');
      }
    }

    function hideCard() {
      if (els.card) els.card.hidden = true;
      setEditing(false);
      clearCardContent();
      engine.discardBrief();
    }

    function populateCard(brief) {
      var value = brief || summarizeTranscript('');
      if (els.goal) els.goal.textContent = value.goal || 'No goal captured — choose Edit Brief to add one.';
      if (els.constraints) els.constraints.textContent = value.constraints && value.constraints.length ? value.constraints.join('; ') : 'None mentioned.';
      if (els.specs) els.specs.textContent = value.specs && value.specs.length ? value.specs.join('; ') : 'None mentioned.';
      if (els.time) els.time.textContent = value.estimatedLabel || (value.estimatedTime && value.estimatedTime.label) || formatEstimatedTime(value.estimatedMinutes || 30);
      if (els.goalInput) els.goalInput.value = value.goal || '';
      if (els.constraintsInput) els.constraintsInput.value = (value.constraints || []).join('; ');
      if (els.specsInput) els.specsInput.value = (value.specs || []).join('; ');
      if (els.timeInput) els.timeInput.value = String(value.estimatedMinutes || 30);
      if (els.approve) els.approve.disabled = !value.goal;
    }

    function focusCard() {
      if (!els.card || typeof els.card.focus !== 'function') return;
      try { els.card.focus({ preventScroll: true }); } catch (error) { try { els.card.focus(); } catch (error2) { /* optional */ } }
    }

    function focusableInCard() {
      if (!els.card) return [];
      var nodes = els.card.querySelectorAll('button, input, textarea, select, [href], [tabindex]:not([tabindex="-1"])');
      return Array.prototype.filter.call(nodes, function (node) {
        if (!node || node.disabled || node.hidden) return false;
        if (node.closest && node.closest('[hidden]')) return false;
        return node.getAttribute('aria-hidden') !== 'true';
      });
    }

    function trapCardFocus(event) {
      if (!els.card || els.card.hidden) return;
      var focusable = focusableInCard();
      if (!focusable.length) {
        event.preventDefault();
        focusCard();
        return;
      }
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      var active = doc.activeElement;
      if (!els.card.contains(active) || active === els.card) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    function onDocumentKeydown(event) {
      if (!els.card || els.card.hidden) return;
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        discard();
        return;
      }
      if (event.key === 'Tab') trapCardFocus(event);
    }

    function onDocumentFocusIn(event) {
      if (!els.card || els.card.hidden) return;
      if (!els.card.contains(event.target)) focusCard();
    }

    function handleTrigger(result) {
      if (!enabled || !result) return;
      editing = false;
      setEditing(false);
      populateCard(result.brief);
      if (els.source) {
        els.source.textContent = 'Last ' + (result.windowSeconds || BUFFER_WINDOW_SECONDS) + 's · RAM only';
      }
      if (els.card) {
        els.card.hidden = false;
        els.card.dataset.state = 'open';
      }
      setCardStatus('Captured locally. Nothing was saved to disk.', 'info');
      setSettingsStatus(enabled ? 'Brief ready for review.' : 'Off · No speech is stored.', enabled ? '' : '');
      announce('Mission Brief ready: ' + (result.brief.goal || 'captured request'));
      if (typeof options.onFocusApp === 'function') {
        try {
          var maybe = options.onFocusApp(result);
          if (maybe && typeof maybe.catch === 'function') maybe.catch(function () {});
        } catch (error) { /* optional */ }
      }
      if (typeof options.onTrigger === 'function') {
        try { options.onTrigger(result); } catch (error) { /* optional */ }
      }
      focusCard();
    }

    function readEditorIntoBrief() {
      var current = engine.getActiveBrief();
      if (!current) return null;
      var rawGoal = els.goalInput ? cleanText(els.goalInput.value) : current.goal;
      var constraints = splitListInput(els.constraintsInput ? els.constraintsInput.value : current.fields.constraints);
      var specs = splitListInput(els.specsInput ? els.specsInput.value : current.fields.specs);
      var minutes = clampBudget(els.timeInput ? els.timeInput.value : current.estimatedMinutes) || current.estimatedMinutes || 30;
      var edited = briefFromFields({
        goal: rawGoal,
        constraints: constraints.join('; '),
        specs: specs.join('; '),
        minutes: minutes
      }, minutes);
      current.goal = edited.goal;
      current.constraints = edited.constraints;
      current.specs = edited.specs;
      current.dimensions = edited.specs.slice();
      current.estimatedMinutes = edited.estimatedMinutes;
      current.estimatedTime = edited.estimatedTime;
      current.estimatedLabel = edited.estimatedLabel;
      current.fields = edited.fields;
      current.isEmpty = edited.isEmpty;
      var saved = engine.setActiveBrief(current) || current;
      if (els.goal && rawGoal) els.goal.textContent = saved.goal;
      if (els.constraints) els.constraints.textContent = saved.constraints.length ? saved.constraints.join('; ') : 'None mentioned.';
      if (els.specs) els.specs.textContent = saved.specs.length ? saved.specs.join('; ') : 'None mentioned.';
      if (els.time) els.time.textContent = saved.estimatedLabel;
      if (els.approve) els.approve.disabled = !saved.goal;
      return saved;
    }

    function toggleEditing() {
      if (!engine.getActiveBrief()) return;
      if (!editing) {
        setEditing(true);
        setCardStatus('Edit the fields, then choose Approve & Start.', 'info');
        if (els.goalInput && typeof els.goalInput.focus === 'function') {
          try { els.goalInput.focus(); els.goalInput.select(); } catch (error) { /* optional */ }
        }
        return;
      }
      var updated = readEditorIntoBrief();
      setEditing(false);
      setCardStatus(updated && updated.goal ? 'Brief updated. Ready when you are.' : 'Add a goal before starting the mission.', updated && updated.goal ? 'info' : 'error');
      focusCard();
    }

    function approve() {
      if (editing) readEditorIntoBrief();
      var brief = engine.getActiveBrief();
      if (!brief || !brief.goal) {
        setCardStatus('Add a goal before starting the mission.', 'error');
        if (!editing) setEditing(true);
        if (els.goalInput && typeof els.goalInput.focus === 'function') {
          try { els.goalInput.focus(); } catch (error) { /* optional */ }
        }
        return false;
      }
      var missionText = buildMissionCommand(brief, brief.estimatedMinutes);
      if (!missionText) {
        setCardStatus('Add a goal before starting the mission.', 'error');
        return false;
      }
      var handled = false;
      try {
        if (typeof options.onApproveStart === 'function') {
          var result = options.onApproveStart(missionText, cloneBrief(brief));
          if (result && typeof result.catch === 'function') result.catch(function () {});
          handled = true;
        }
      } catch (error) {
        setCardStatus('Could not start the mission: ' + (error && error.message ? error.message : String(error)), 'error');
        return false;
      }
      if (!handled) {
        try {
          win.dispatchEvent(new CustomEvent('proxima:context-mission-brief', { detail: { brief: cloneBrief(brief), missionText: missionText } }));
        } catch (error) {
          var event = doc.createEvent('CustomEvent');
          event.initCustomEvent('proxima:context-mission-brief', false, false, { brief: cloneBrief(brief), missionText: missionText });
          win.dispatchEvent(event);
        }
      }
      hideCard();
      setSettingsStatus(defaultSettingsMessage(), statusTone);
      announce('Mission started from the captured brief.');
      if (typeof options.onStatus === 'function') {
        try { options.onStatus('Mission started from the captured brief.', 'ok'); } catch (error) { /* optional */ }
      }
      return true;
    }

    function discard() {
      hideCard();
      setSettingsStatus(enabled ? defaultSettingsMessage() : 'Off · No speech is stored.', '');
      announce('Mission Brief discarded.');
      if (typeof options.onStatus === 'function') {
        try { options.onStatus('Mission Brief discarded.', 'info'); } catch (error) { /* optional */ }
      }
      if (els.pill && enabled && typeof els.pill.focus === 'function') {
        try { els.pill.focus(); } catch (error) { /* optional */ }
      }
    }

    /* ---- Local speech recognition (opt-in, RAM only) ---------------------- */

    function getRecognitionCtor() {
      if (typeof options.SpeechRecognition === 'function') return options.SpeechRecognition;
      if (typeof options.createRecognition === 'function') return options.createRecognition;
      return win && (win.SpeechRecognition || win.webkitSpeechRecognition);
    }

    function clearRestartTimer() {
      if (restartTimer != null) {
        win.clearTimeout(restartTimer);
        restartTimer = null;
      }
    }

    function stopRecognition() {
      recognitionGeneration += 1;
      clearRestartTimer();
      var active = recognition;
      recognition = null;
      recognitionActive = false;
      if (active) {
        active.onresult = null;
        active.onerror = null;
        active.onend = null;
        try { active.stop(); } catch (error) { try { active.abort(); } catch (error2) { /* optional */ } }
      }
    }

    function scheduleRestart(delay) {
      if (!enabled || destroyed || restartTimer != null) return;
      restartTimer = win.setTimeout(function () {
        restartTimer = null;
        if (enabled && !destroyed) startRecognition();
      }, delay == null ? RECOGNITION_RETRY_MS : delay);
    }

    function handleRecognitionError(code) {
      var error = code ? String(code) : 'unknown';
      lastRecognitionError = '';
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        setEnabled(false, { reason: 'microphone-blocked', errorMessage: 'Microphone access was blocked. Buffer turned off; no speech was stored.' });
        return;
      }
      if (error === 'audio-capture') {
        setEnabled(false, { reason: 'no-microphone', errorMessage: 'No microphone was found. Buffer turned off; no speech was stored.' });
        return;
      }
      if (error === 'no-speech' || error === 'aborted') {
        lastRecognitionError = '';
        return;
      }
      if (error === 'network') {
        lastRecognitionError = 'Voice input is offline. Retrying.';
        scheduleRestart(RECOGNITION_NETWORK_RETRY_MS);
        return;
      }
      lastRecognitionError = 'Voice input paused. Retrying.';
      scheduleRestart(RECOGNITION_RETRY_MS);
    }

    function startRecognition() {
      if (!enabled || destroyed) return false;
      var factory = getRecognitionCtor();
      if (!factory) {
        lastRecognitionError = 'unavailable';
        if (els.settingsStatus) setSettingsStatus(defaultSettingsMessage(), '');
        return false;
      }
      stopRecognition();
      var generation = ++recognitionGeneration;
      var recognizer;
      try {
        recognizer = typeof options.createRecognition === 'function' ? factory() : new factory();
      } catch (error) {
        lastRecognitionError = 'unavailable';
        if (els.settingsStatus) setSettingsStatus(defaultSettingsMessage(), '');
        return false;
      }
      if (!recognizer) {
        lastRecognitionError = 'unavailable';
        return false;
      }
      recognition = recognizer;
      try {
        recognizer.continuous = true;
        recognizer.interimResults = false;
        recognizer.maxAlternatives = 1;
        recognizer.lang = options.lang || (win.navigator && win.navigator.language) || 'en-US';
        if ('processLocally' in recognizer) recognizer.processLocally = true;
      } catch (error) { /* optional recognizer settings */ }
      recognizer.onresult = function (event) {
        if (generation !== recognitionGeneration || !enabled) return;
        var pieces = [];
        try {
          var results = event && event.results ? event.results : [];
          for (var i = (event && event.resultIndex) || 0; i < results.length; i += 1) {
            var result = results[i];
            if (!result) continue;
            if (result.isFinal === false) continue;
            var alternative = result[0];
            if (alternative && alternative.transcript) pieces.push(alternative.transcript);
          }
        } catch (error) { /* ignore malformed events */ }
        var text = cleanText(pieces.join(' '));
        if (text) engine.pushTranscript(text, nowFn());
      };
      recognizer.onerror = function (event) {
        if (generation !== recognitionGeneration) return;
        var code = event && event.error ? event.error : '';
        handleRecognitionError(code);
      };
      recognizer.onend = function () {
        if (generation !== recognitionGeneration) return;
        recognitionActive = false;
        recognition = null;
        if (enabled) scheduleRestart(RECOGNITION_RETRY_MS);
      };
      try {
        recognizer.start();
        recognitionActive = true;
        lastRecognitionError = '';
        setSettingsStatus(defaultSettingsMessage(), statusTone === 'error' ? '' : statusTone);
        return true;
      } catch (error) {
        recognition = null;
        recognitionActive = false;
        lastRecognitionError = 'Voice input could not start. Retrying.';
        scheduleRestart(RECOGNITION_RETRY_MS);
        return false;
      }
    }

    function setEnabled(next, meta) {
      meta = meta || {};
      enabled = Boolean(next);
      editing = false;
      setEditing(false);
      if (enabled) {
        lastRecognitionError = '';
        statusTone = '';
        engine.setEnabled(true);
        settingsMessage = '';
        if (els.card) els.card.hidden = true;
        clearCardContent();
        renderState();
        startRecognition();
        setSettingsStatus(defaultSettingsMessage(), '');
        announce('Local context buffer on. Keeping the last 90 seconds in RAM only.');
      } else {
        stopRecognition();
        engine.setEnabled(false);
        if (els.card) els.card.hidden = true;
        clearCardContent();
        settingsMessage = meta.errorMessage || '';
        statusTone = meta.errorMessage ? 'error' : '';
        renderState();
        if (!meta.errorMessage) setSettingsStatus('Off · No speech is stored.', '');
        announce(meta.errorMessage || 'Local context buffer off. Buffer cleared.');
      }
      if (typeof options.onEnabledChange === 'function') {
        try { options.onEnabledChange(enabled, meta.reason || 'user'); } catch (error) { /* optional */ }
      }
      return getState();
    }

    function purge(reason) {
      var wasEnabled = enabled;
      stopRecognition();
      engine.setEnabled(false);
      engine.discardBrief();
      enabled = false;
      editing = false;
      setEditing(false);
      if (els.card) els.card.hidden = true;
      clearCardContent();
      settingsMessage = '';
      statusTone = '';
      renderState();
      if (wasEnabled) {
        setSettingsStatus('Off · Buffer cleared for this session.', '');
        announce('Local context buffer purged from memory.');
        if (typeof options.onEnabledChange === 'function') {
          try { options.onEnabledChange(false, reason || 'purge'); } catch (error) { /* optional */ }
        }
      }
      return getState();
    }

    function getState() {
      var state = engine.getState();
      state.enabled = enabled;
      state.recognitionActive = Boolean(recognitionActive);
      state.recognitionUnavailable = lastRecognitionError === 'unavailable';
      state.editing = editing;
      return state;
    }

    function pushTranscript(text, at) {
      if (!enabled) return { triggered: false, ignored: true };
      return engine.pushTranscript(text, at);
    }

    /* ---- Events and initialization --------------------------------------- */

    if (els.toggle) {
      els.toggle.addEventListener('change', function () {
        setEnabled(Boolean(els.toggle.checked), { reason: 'toggle' });
      });
    }
    if (els.pill) {
      els.pill.addEventListener('click', function () {
        if (typeof options.onPillClick === 'function') {
          try { options.onPillClick(); } catch (error) { /* optional */ }
          return;
        }
        var target = doc.getElementById('settings-toggle');
        if (target && typeof target.click === 'function') target.click();
      });
    }
    if (els.edit) els.edit.addEventListener('click', toggleEditing);
    if (els.approve) els.approve.addEventListener('click', approve);
    if (els.discard) els.discard.addEventListener('click', discard);
    if (els.goalInput) {
      els.goalInput.addEventListener('input', function () {
        if (els.approve) els.approve.disabled = !cleanText(els.goalInput.value);
      });
    }
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('keydown', onDocumentKeydown);
      doc.addEventListener('focusin', onDocumentFocusIn);
    }

    var unloadHandler = function () { purge('quit'); };
    try {
      win.addEventListener('pagehide', unloadHandler);
      win.addEventListener('beforeunload', unloadHandler);
    } catch (error) { /* optional */ }

    renderState();
    if (enabled) {
      engine.setEnabled(true);
      startRecognition();
      setSettingsStatus(defaultSettingsMessage(), '');
    } else {
      setSettingsStatus('Off · No speech is stored.', '');
    }
    if (els.card) els.card.hidden = true;
    setEditing(false);

    return {
      engine: engine,
      window: win,
      document: doc,
      elements: els,
      isEnabled: function () { return enabled; },
      setEnabled: setEnabled,
      enable: function () { return setEnabled(true, { reason: 'enable' }); },
      disable: function () { return setEnabled(false, { reason: 'disable' }); },
      toggle: function (force) { return setEnabled(force == null ? !enabled : Boolean(force), { reason: 'toggle' }); },
      pushTranscript: pushTranscript,
      getBufferSnapshot: function (at) { return engine.getSnapshot(at); },
      getSnapshot: function (at) { return engine.getSnapshot(at); },
      getEntries: function (at) { return engine.getEntries(at); },
      getState: getState,
      getActiveBrief: function () { return engine.getActiveBrief(); },
      getBrief: function () { return engine.getActiveBrief(); },
      approve: approve,
      discard: discard,
      editBrief: toggleEditing,
      toggleEditing: toggleEditing,
      beginEdit: function () { if (!editing) toggleEditing(); },
      endEdit: function () { if (editing) toggleEditing(); },
      purge: purge,
      destroy: function () {
        destroyed = true;
        purge('destroy');
        try {
          win.removeEventListener('pagehide', unloadHandler);
          win.removeEventListener('beforeunload', unloadHandler);
        } catch (error) { /* optional */ }
        try {
          if (doc && typeof doc.removeEventListener === 'function') {
            doc.removeEventListener('keydown', onDocumentKeydown);
            doc.removeEventListener('focusin', onDocumentFocusIn);
          }
        } catch (error) { /* optional */ }
      }
    };
  }

  function initContextBufferPanel(options) {
    options = options || {};
    var win = options.window || (typeof window !== 'undefined' ? window : root);
    var doc = options.document || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    var hostOptions = {};
    Object.keys(options).forEach(function (key) { hostOptions[key] = options[key]; });
    hostOptions.window = win;
    hostOptions.document = doc;
    return initContextBuffer(hostOptions);
  }

  return {
    FORMAT_VERSION: FORMAT_VERSION,
    BUFFER_WINDOW_MS: BUFFER_WINDOW_MS,
    BUFFER_WINDOW_SECONDS: BUFFER_WINDOW_SECONDS,
    MAX_ENTRIES: MAX_ENTRIES,
    MAX_TRANSCRIPT_CHARS: MAX_TRANSCRIPT_CHARS,
    TRIGGER_PHRASES: TRIGGER_PHRASES,
    findCatchTrigger: findCatchTrigger,
    isCatchTrigger: isCatchTrigger,
    splitCatchTrigger: splitCatchTrigger,
    detectCatchTrigger: isCatchTrigger,
    parseEstimatedTime: parseEstimatedTime,
    formatEstimatedTime: formatEstimatedTime,
    summarizeTranscript: summarizeTranscript,
    summarizeCapturedRequest: summarizeTranscript,
    buildMissionBrief: summarizeTranscript,
    createMissionBrief: summarizeTranscript,
    briefFromFields: briefFromFields,
    buildMissionCommand: buildMissionCommand,
    briefToMissionText: buildMissionCommand,
    createRollingBuffer: createRollingBuffer,
    createContextEngine: createContextEngine,
    createBufferEngine: createContextEngine,
    initContextBuffer: initContextBuffer,
    initContextBufferPanel: initContextBufferPanel,
    clampBudget: clampBudget
  };
});
