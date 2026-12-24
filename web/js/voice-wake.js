/*
 * Proxima Voice Wake + VAD + Voice HUD
 * ------------------------------------
 * Shared by the desktop app, the web app, and Node tests.
 *
 * - Local "Hey Prox" wake-phrase detection on transcript text (no network call)
 * - Energy-based VAD noise gate with adaptive noise floor and hangover
 * - Live Voice HUD waveform overlay with VAD state and stop control
 * - Barge-in continuity: cancels Proxima speech and keeps listening
 * - Opt-in settings persisted per device; no audio recording is stored
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  if (root) root.ProximaVoiceWake = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var FORMAT_VERSION = 1;
  var DEFAULT_WAKE_PHRASE = 'hey prox';
  var RECOGNITION_RETRY_MS = 600;
  var AWAITING_COMMAND_TIMEOUT_MS = 9000;
  var VAD_TRANSCRIPT_GRACE_MS = 2500;
  var VOICE_STORAGE_KEYS = {
    web: 'proxima-voice-wake',
    desktop: 'proxima.desktop.voiceWake'
  };
  var VAD_SENSITIVITIES = {
    low: { id: 'low', label: 'Low', multiplier: 2.8, minThreshold: 0.032 },
    balanced: { id: 'balanced', label: 'Balanced', multiplier: 2.1, minThreshold: 0.02 },
    high: { id: 'high', label: 'High', multiplier: 1.6, minThreshold: 0.012 }
  };
  var VAD_DEFAULTS = {
    sensitivity: 'balanced',
    initialNoiseFloor: 0.012,
    maxNoiseFloor: 0.18,
    minSpeechMs: 120,
    hangoverMs: 420
  };
  var VOICE_DEFAULTS = {
    wakeEnabled: false,
    vadEnabled: true,
    vadSensitivity: 'balanced'
  };

  function cleanText(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function normalizeWakePhrase(value) {
    var text = cleanText(value).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
    return text || DEFAULT_WAKE_PHRASE;
  }

  function normalizeSensitivity(value) {
    var key = cleanText(value).toLowerCase();
    return VAD_SENSITIVITIES[key] ? key : VOICE_DEFAULTS.vadSensitivity;
  }

  function normalizeVoiceSettings(value) {
    var settings = {
      wakeEnabled: VOICE_DEFAULTS.wakeEnabled,
      vadEnabled: VOICE_DEFAULTS.vadEnabled,
      vadSensitivity: VOICE_DEFAULTS.vadSensitivity
    };
    if (typeof value === 'boolean') {
      settings.wakeEnabled = value;
      return settings;
    }
    if (!value || typeof value !== 'object') return settings;
    if (typeof value.wakeEnabled === 'boolean') settings.wakeEnabled = value.wakeEnabled;
    else if (typeof value.enabled === 'boolean') settings.wakeEnabled = value.enabled;
    if (typeof value.vadEnabled === 'boolean') settings.vadEnabled = value.vadEnabled;
    settings.vadSensitivity = normalizeSensitivity(value.vadSensitivity || value.sensitivity);
    return settings;
  }

  function safeStorage(storage) {
    if (storage) return storage;
    try {
      return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
    } catch (error) {
      return null;
    }
  }

  function loadVoiceSettings(storage, key) {
    var target = safeStorage(storage);
    if (!target) return normalizeVoiceSettings(null);
    try {
      var raw = target.getItem(key || VOICE_STORAGE_KEYS.web);
      if (!raw) return normalizeVoiceSettings(null);
      return normalizeVoiceSettings(JSON.parse(raw));
    } catch (error) {
      return normalizeVoiceSettings(null);
    }
  }

  function saveVoiceSettings(storage, key, value) {
    var target = safeStorage(storage);
    var settings = normalizeVoiceSettings(value);
    if (!target) return settings;
    try {
      target.setItem(key || VOICE_STORAGE_KEYS.web, JSON.stringify(settings));
    } catch (error) {
      /* Storage may be unavailable or full; the listener still works for this session. */
    }
    return settings;
  }

  function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function wakeRegex(phrase) {
    var words = normalizeWakePhrase(phrase).split(/\s+/).filter(Boolean);
    var body = words.map(escapeRegex).join('[\\s,.-]+');
    return new RegExp('(?:^|[^a-z0-9])(' + body + ')(?=$|[^a-z0-9])([\\s,.:;!?\\u2014\\u2013-]*)', 'i');
  }

  function detectWakePhrase(transcript, phrase) {
    var raw = cleanText(transcript);
    var wake = normalizeWakePhrase(phrase);
    if (!raw) return { detected: false, wakePhrase: wake, command: '', raw: '', index: -1 };
    var match = wakeRegex(wake).exec(raw);
    if (!match) return { detected: false, wakePhrase: wake, command: '', raw: raw, index: -1 };
    var start = match.index + (match[0].length - match[1].length - match[2].length);
    var command = raw.slice(start + match[1].length).replace(/^[\s,.:;!?\u2014\u2013-]+/, '').trim();
    return {
      detected: true,
      wakePhrase: wake,
      command: command,
      raw: raw,
      index: start
    };
  }

  function computeRms(samples) {
    if (!samples || !samples.length) return 0;
    var sum = 0;
    for (var i = 0; i < samples.length; i += 1) {
      var value = Number(samples[i]);
      if (!isFinite(value)) value = 0;
      sum += value * value;
    }
    return Math.sqrt(sum / samples.length);
  }

  function createVadGate(options) {
    options = options || {};
    var sensitivity = VAD_SENSITIVITIES[normalizeSensitivity(options.sensitivity)];
    var noiseFloor = typeof options.initialNoiseFloor === 'number' && isFinite(options.initialNoiseFloor)
      ? Math.max(0, Math.min(VAD_DEFAULTS.maxNoiseFloor, options.initialNoiseFloor))
      : VAD_DEFAULTS.initialNoiseFloor;
    var multiplier = typeof options.multiplier === 'number' && options.multiplier > 1 ? options.multiplier : sensitivity.multiplier;
    var minThreshold = typeof options.minThreshold === 'number' && options.minThreshold > 0 ? options.minThreshold : sensitivity.minThreshold;
    var minSpeechMs = typeof options.minSpeechMs === 'number' && options.minSpeechMs >= 0 ? options.minSpeechMs : VAD_DEFAULTS.minSpeechMs;
    var hangoverMs = typeof options.hangoverMs === 'number' && options.hangoverMs >= 0 ? options.hangoverMs : VAD_DEFAULTS.hangoverMs;
    var maxNoiseFloor = typeof options.maxNoiseFloor === 'number' ? options.maxNoiseFloor : VAD_DEFAULTS.maxNoiseFloor;
    var voicedMs = 0;
    var holdMs = 0;
    var lastEnergy = 0;
    var lastThreshold = minThreshold;

    function reset() {
      noiseFloor = VAD_DEFAULTS.initialNoiseFloor;
      voicedMs = 0;
      holdMs = 0;
      lastEnergy = 0;
      lastThreshold = minThreshold;
    }

    function process(samples, dtMs) {
      var dt = typeof dtMs === 'number' && isFinite(dtMs) && dtMs > 0 ? Math.min(dtMs, 500) : 20;
      var energy = computeRms(samples);
      lastEnergy = energy;
      var threshold = Math.max(minThreshold, noiseFloor * multiplier);
      lastThreshold = threshold;
      var isSpeech = energy >= threshold;
      if (!isSpeech && holdMs <= 0) {
        noiseFloor = Math.max(0, Math.min(maxNoiseFloor, noiseFloor * 0.96 + energy * 0.04));
        threshold = Math.max(minThreshold, noiseFloor * multiplier);
        lastThreshold = threshold;
        isSpeech = energy >= threshold;
      }
      if (isSpeech) {
        voicedMs += dt;
        holdMs = hangoverMs;
      } else {
        holdMs = Math.max(0, holdMs - dt);
        if (holdMs <= 0) voicedMs = 0;
      }
      var speaking = holdMs > 0 && voicedMs >= minSpeechMs;
      return {
        speaking: speaking,
        active: isSpeech,
        filtered: !speaking,
        energy: energy,
        noiseFloor: noiseFloor,
        threshold: lastThreshold,
        voicedMs: voicedMs
      };
    }

    return {
      process: process,
      reset: reset,
      getState: function () {
        return {
          sensitivity: sensitivity.id,
          noiseFloor: noiseFloor,
          threshold: lastThreshold,
          lastEnergy: lastEnergy,
          voicedMs: voicedMs,
          holdMs: holdMs,
          multiplier: multiplier,
          minThreshold: minThreshold
        };
      }
    };
  }

  function shouldAcceptTranscript(input) {
    input = input || {};
    if (input.vadEnabled === false) return true;
    if (!input.vadReady) return true;
    if (input.vadSpeaking) return true;
    var grace = typeof input.graceMs === 'number' && input.graceMs >= 0 ? input.graceMs : VAD_TRANSCRIPT_GRACE_MS;
    var age = Number(input.msSinceVoice);
    return isFinite(age) && age >= 0 && age <= grace;
  }

  function classifyBargeIn(isSpeaking, wakeDetected, awaitingCommand) {
    return Boolean(isSpeaking && (wakeDetected || awaitingCommand));
  }

  /* ---- DOM controller ------------------------------------------------------ */

  function initVoiceWakePanel(options) {
    options = options || {};
    var win = options.window || (typeof window !== 'undefined' ? window : null);
    var doc = options.document || (win && win.document) || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    function byId(id) { return doc.getElementById(id); }
    var els = {
      button: byId('voice-wake-button'),
      hud: byId('voice-hud'),
      state: byId('voice-hud-state'),
      vad: byId('voice-hud-vad'),
      hint: byId('voice-hud-hint'),
      close: byId('voice-hud-close'),
      canvas: byId('voice-hud-waveform'),
      toggle: byId('voice-wake-enabled'),
      sensitivity: byId('voice-vad-sensitivity'),
      live: byId('voice-hud-live')
    };
    if (!els.button && !els.hud && !els.toggle) return null;

    var nowFn = typeof options.now === 'function' ? options.now : function () { return Date.now(); };
    var storage = safeStorage(options.storage || (win && win.localStorage));
    var storageKey = options.storageKey || VOICE_STORAGE_KEYS.web;
    var wakePhrase = normalizeWakePhrase(options.wakePhrase || DEFAULT_WAKE_PHRASE);
    var settings = loadVoiceSettings(storage, storageKey);
    if (options.initialSettings) settings = normalizeVoiceSettings(Object.assign({}, settings, options.initialSettings));

    var active = false;
    var destroyed = false;
    var recognition = null;
    var recognitionActive = false;
    var recognitionGeneration = 0;
    var restartTimer = null;
    var awaitingCommand = false;
    var awaitingAt = 0;
    var lastPreview = '';
    var lastCommand = '';
    var bargeInCount = 0;
    var audioContext = null;
    var mediaStream = null;
    var analyser = null;
    var waveformData = null;
    var vadGate = null;
    var vadReady = false;
    var vadSpeaking = false;
    var lastVadVoiceAt = -Infinity;
    var vadFilteredCount = 0;
    var frameHandle = null;
    var frameIsRaf = false;
    var audioStarting = false;
    var lastErrorMessage = '';
    var state = {
      active: false,
      recognitionActive: false,
      awaitingCommand: false,
      vadReady: false,
      vadSpeaking: false,
      bargeInCount: 0,
      vadFilteredCount: 0,
      lastCommand: '',
      error: ''
    };

    function announce(message) {
      if (els.live) {
        els.live.textContent = '';
        var text = String(message || '');
        if (win && typeof win.setTimeout === 'function') {
          win.setTimeout(function () { if (els.live) els.live.textContent = text; }, 20);
        } else {
          els.live.textContent = text;
        }
      }
      if (typeof options.onStatus === 'function') {
        try { options.onStatus(String(message || ''), state.error ? 'error' : 'info'); } catch (error) { /* optional */ }
      }
    }

    function setStateText(message, tone) {
      if (els.state) {
        els.state.textContent = message || '';
        if (tone) els.state.dataset.tone = tone;
        else delete els.state.dataset.tone;
      }
      if (els.hud) els.hud.dataset.state = tone || 'idle';
    }

    function setVadText(message) {
      if (!els.vad) return;
      els.vad.textContent = message;
    }

    function prefersReducedMotion() {
      try {
        if (doc.documentElement && doc.documentElement.dataset && doc.documentElement.dataset.reducedMotion === 'true') return true;
        return Boolean(win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (error) {
        return false;
      }
    }

    function syncUi() {
      state.active = active;
      state.recognitionActive = recognitionActive;
      state.awaitingCommand = awaitingCommand;
      state.vadReady = vadReady;
      state.vadSpeaking = vadSpeaking;
      state.vadFilteredCount = vadFilteredCount;
      state.bargeInCount = bargeInCount;
      state.lastCommand = lastCommand;
      state.error = lastErrorMessage;
      if (els.button) {
        els.button.setAttribute('aria-pressed', active ? 'true' : 'false');
        els.button.classList.toggle('is-listening', active);
        els.button.title = active
          ? 'Hey Prox wake-word listener is on. Open Voice HUD or press to stop.'
          : 'Start the local “Hey Prox” wake-word listener';
      }
      if (els.hud) {
        els.hud.hidden = !active;
        els.hud.dataset.vad = vadReady ? (vadSpeaking ? 'speech' : 'quiet') : 'off';
        els.hud.dataset.bargein = bargeInCount > 0 ? 'true' : 'false';
      }
      if (els.toggle) els.toggle.checked = Boolean(active);
      if (els.sensitivity) els.sensitivity.value = settings.vadSensitivity;
      if (els.hint) {
        els.hint.textContent = 'Say “Hey Prox” then your request. Wake-phrase detection runs locally in this window. Barge-in stops Proxima speech and keeps listening.';
      }
      if (els.vad) {
        if (!settings.vadEnabled) setVadText('VAD off');
        else if (!vadReady) setVadText('VAD noise filter ready');
        else setVadText(vadSpeaking ? 'Voice detected' : 'Noise filtered');
      }
    }

    function persist() {
      saveVoiceSettings(storage, storageKey, settings);
    }

    function getRecognizerCtor() {
      if (typeof options.SpeechRecognition === 'function') return options.SpeechRecognition;
      return win && (win.SpeechRecognition || win.webkitSpeechRecognition);
    }

    function isSpeaking() {
      if (typeof options.isSpeaking === 'function') {
        try { return Boolean(options.isSpeaking()); } catch (error) { /* ignore */ }
      }
      if (!win || !win.speechSynthesis) return false;
      try { return Boolean(win.speechSynthesis.speaking || win.speechSynthesis.pending); } catch (error) { return false; }
    }

    function cancelSpeech() {
      if (typeof options.cancelSpeech === 'function') {
        try { options.cancelSpeech(); return true; } catch (error) { /* fall through */ }
      }
      if (win && win.speechSynthesis && typeof win.speechSynthesis.cancel === 'function') {
        try { win.speechSynthesis.cancel(); return true; } catch (error) { /* ignore */ }
      }
      return false;
    }

    function handleBargeIn(reason) {
      if (!isSpeaking()) return false;
      cancelSpeech();
      bargeInCount += 1;
      setStateText('Barge-in — go ahead, listening…', 'bargein');
      announce('Barge-in. Proxima stopped speaking and is still listening.');
      if (typeof options.onBargeIn === 'function') {
        try { options.onBargeIn({ count: bargeInCount, reason: reason || 'voice' }); } catch (error) { /* optional */ }
      }
      return true;
    }

    function emitCommand(command, details) {
      var text = cleanText(command);
      if (!text) return null;
      lastCommand = text;
      awaitingCommand = false;
      awaitingAt = 0;
      setStateText('Heard: ' + text, 'heard');
      announce('Heard command: ' + text);
      syncUi();
      var payload = {
        text: text,
        wake: Boolean(details && details.wake),
        bargeIn: Boolean(details && details.bargeIn),
        transcript: details && details.transcript ? details.transcript : text,
        at: nowFn()
      };
      if (typeof options.onCommand === 'function') {
        try { options.onCommand(text, payload); } catch (error) {
          lastErrorMessage = error && error.message ? error.message : 'The voice command could not be handled.';
          setStateText(lastErrorMessage, 'error');
        }
      }
      if (win && typeof win.setTimeout === 'function') {
        win.setTimeout(function () {
          if (active && els.state && els.state.dataset.tone === 'heard') {
            setStateText('Listening for “Hey Prox”…', 'listening');
          }
        }, 1600);
      }
      return payload;
    }

    function handleTranscript(transcript, isFinal) {
      if (!active || destroyed) return null;
      var text = cleanText(transcript);
      if (!text) return null;
      var now = nowFn();
      var voiceAge = lastVadVoiceAt > 0 ? now - lastVadVoiceAt : Infinity;
      if (!shouldAcceptTranscript({ vadReady: vadReady, vadEnabled: settings.vadEnabled, vadSpeaking: vadSpeaking, msSinceVoice: voiceAge })) {
        vadFilteredCount += 1;
        if (els.vad) setVadText('Noise filtered');
        syncUi();
        return { detected: false, command: '', bargeIn: false, filtered: true };
      }
      if (awaitingCommand && awaitingAt && now - awaitingAt > AWAITING_COMMAND_TIMEOUT_MS) {
        awaitingCommand = false;
        awaitingAt = 0;
      }
      var wake = detectWakePhrase(text, wakePhrase);
      var bargeIn = false;
      if (!isSpeaking()) {
        /* No active speech; regular wake handling below. */
      } else if (wake.detected || awaitingCommand) {
        bargeIn = handleBargeIn(wake.detected ? 'wake-phrase' : 'follow-up');
      }
      if (wake.detected) {
        if (wake.command) {
          if (isFinal) return emitCommand(wake.command, { wake: true, bargeIn: bargeIn, transcript: text });
          setStateText('Hearing: ' + wake.command, 'preview');
          lastPreview = wake.command;
          return { detected: true, command: '', preview: wake.command, bargeIn: bargeIn };
        }
        if (isFinal) {
          awaitingCommand = true;
          awaitingAt = now;
          setStateText('Listening for your request…', 'awaiting');
          announce('Listening for your request.');
          syncUi();
          return { detected: true, command: '', awaiting: true, bargeIn: bargeIn };
        }
        setStateText('Hey Prox — listening…', 'wake');
        return { detected: true, command: '', awaiting: true, bargeIn: bargeIn };
      }
      if (awaitingCommand) {
        if (isFinal) return emitCommand(text, { wake: false, bargeIn: bargeIn, transcript: text });
        setStateText('Hearing: ' + text, 'preview');
        lastPreview = text;
        return { detected: false, command: '', preview: text, bargeIn: bargeIn };
      }
      return { detected: false, command: '', bargeIn: false };
    }

    function handleRecognitionError(code) {
      var error = String(code || '');
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        lastErrorMessage = 'Microphone access was blocked. Voice wake was turned off.';
        stopInternal('error');
        return;
      }
      if (error === 'audio-capture') {
        lastErrorMessage = 'No microphone was found. Voice wake was turned off.';
        stopInternal('error');
        return;
      }
      if (error === 'no-speech' || error === 'aborted') return;
      if (error === 'network') {
        setStateText('Speech recognition is offline. Retrying…', 'error');
      } else {
        setStateText('Voice input paused. Retrying…', 'error');
      }
    }

    function scheduleRestart(delay) {
      if (!active || destroyed) return;
      if (restartTimer) win.clearTimeout(restartTimer);
      restartTimer = win.setTimeout(function () {
        restartTimer = null;
        if (active && !destroyed && !recognitionActive) startRecognition();
      }, delay == null ? RECOGNITION_RETRY_MS : delay);
    }

    function stopRecognition() {
      recognitionGeneration += 1;
      var current = recognition;
      recognition = null;
      recognitionActive = false;
      if (restartTimer && win && typeof win.clearTimeout === 'function') {
        win.clearTimeout(restartTimer);
        restartTimer = null;
      }
      if (current && typeof current.abort === 'function') {
        try { current.abort(); } catch (error) { /* optional */ }
      } else if (current && typeof current.stop === 'function') {
        try { current.stop(); } catch (error) { /* optional */ }
      }
    }

    function startRecognition() {
      if (!active || destroyed) return false;
      var factory = getRecognizerCtor();
      if (!factory && typeof options.createRecognition !== 'function') {
        lastErrorMessage = 'Local speech recognition is not available in this window.';
        setStateText(lastErrorMessage, 'error');
        syncUi();
        return false;
      }
      stopRecognition();
      var generation = ++recognitionGeneration;
      var recognizer;
      try {
        recognizer = typeof options.createRecognition === 'function' ? options.createRecognition() : new factory();
      } catch (error) {
        lastErrorMessage = 'Local speech recognition could not start.';
        setStateText(lastErrorMessage, 'error');
        syncUi();
        return false;
      }
      if (!recognizer) return false;
      recognition = recognizer;
      try {
        recognizer.lang = options.lang || 'en-US';
        recognizer.continuous = true;
        recognizer.interimResults = true;
        recognizer.maxAlternatives = 1;
        if ('processLocally' in recognizer) recognizer.processLocally = true;
      } catch (error) { /* Some recognizers use read-only properties. */ }
      recognizer.onstart = function () {
        if (generation !== recognitionGeneration || !active) return;
        recognitionActive = true;
        lastErrorMessage = '';
        setStateText('Listening for “Hey Prox”…', 'listening');
        syncUi();
      };
      recognizer.onresult = function (event) {
        if (generation !== recognitionGeneration || !active) return;
        var results = event && event.results ? event.results : [];
        var from = typeof event.resultIndex === 'number' ? event.resultIndex : 0;
        var transcript = '';
        var isFinal = false;
        for (var i = from; i < results.length; i += 1) {
          var result = results[i];
          var alternative = result && result[0] ? result[0] : result;
          var piece = alternative && typeof alternative.transcript === 'string' ? alternative.transcript : '';
          if (piece) transcript += (transcript ? ' ' : '') + piece;
          if (result && result.isFinal) isFinal = true;
        }
        if (!transcript.trim() && event && typeof event.transcript === 'string') {
          transcript = event.transcript;
          isFinal = event.isFinal !== false;
        }
        if (transcript.trim()) handleTranscript(transcript, isFinal);
      };
      recognizer.onerror = function (event) {
        if (generation !== recognitionGeneration) return;
        handleRecognitionError(event && (event.error || event.code));
      };
      recognizer.onend = function () {
        if (generation !== recognitionGeneration) return;
        recognitionActive = false;
        recognition = null;
        if (active && !destroyed) scheduleRestart(RECOGNITION_RETRY_MS);
        syncUi();
      };
      try {
        recognizer.start();
        recognitionActive = true;
        return true;
      } catch (error) {
        if (error && /already started/i.test(String(error.message || ''))) return true;
        recognition = null;
        recognitionActive = false;
        lastErrorMessage = 'Voice input could not start. Retrying…';
        setStateText(lastErrorMessage, 'error');
        scheduleRestart(RECOGNITION_RETRY_MS);
        syncUi();
        return false;
      }
    }

    function stopAudioAnalysis() {
      if (audioContext && typeof audioContext.close === 'function') {
        try { audioContext.close(); } catch (error) { /* optional */ }
      }
      audioContext = null;
      analyser = null;
      waveformData = null;
      if (mediaStream && typeof mediaStream.getTracks === 'function') {
        try {
          mediaStream.getTracks().forEach(function (track) { if (track && typeof track.stop === 'function') track.stop(); });
        } catch (error) { /* optional */ }
      }
      mediaStream = null;
      vadGate = null;
      vadReady = false;
      vadSpeaking = false;
      lastVadVoiceAt = -Infinity;
      audioStarting = false;
    }

    async function startAudioAnalysis() {
      if (!active || destroyed || !settings.vadEnabled || audioStarting || audioContext) return false;
      var mediaDevices = options.mediaDevices || (win && win.navigator && win.navigator.mediaDevices);
      var Ctx = options.AudioContext || (win && (win.AudioContext || win.webkitAudioContext));
      if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function' || typeof Ctx !== 'function') return false;
      audioStarting = true;
      try {
        var stream = await mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false }
        });
        if (!active || destroyed) {
          if (stream && typeof stream.getTracks === 'function') stream.getTracks().forEach(function (track) { try { track.stop(); } catch (error) { /* optional */ } });
          return false;
        }
        mediaStream = stream;
        audioContext = new Ctx();
        if (audioContext.state === 'suspended' && typeof audioContext.resume === 'function') {
          try { await audioContext.resume(); } catch (error) { /* optional */ }
        }
        var source = audioContext.createMediaStreamSource(stream);
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.7;
        source.connect(analyser);
        waveformData = new Uint8Array(analyser.fftSize);
        vadGate = createVadGate({ sensitivity: settings.vadSensitivity });
        vadReady = true;
        syncUi();
        return true;
      } catch (error) {
        stopAudioAnalysis();
        if (els.vad) setVadText('VAD unavailable');
        return false;
      } finally {
        audioStarting = false;
      }
    }

    function readWaveform(now) {
      var values = [];
      var count = 28;
      if (analyser && waveformData) {
        try {
          if (typeof analyser.getByteTimeDomainData === 'function') analyser.getByteTimeDomainData(waveformData);
          else if (typeof analyser.getByteFrequencyData === 'function') analyser.getByteFrequencyData(waveformData);
        } catch (error) { /* keep idle wave */ }
        for (var i = 0; i < count; i += 1) {
          var index = Math.floor((i / count) * waveformData.length);
          values.push((Number(waveformData[index] || 128) - 128) / 128);
        }
      } else {
        var phase = prefersReducedMotion() ? 0 : (now || 0) / 420;
        for (var j = 0; j < count; j += 1) {
          values.push(Math.sin(phase + j * 0.55) * (active ? 0.18 : 0.05) + Math.sin(phase * 0.6 + j * 0.21) * 0.08);
        }
      }
      return values;
    }

    function drawWaveform(now) {
      if (!els.canvas || !active) return;
      var ctx = els.canvas && typeof els.canvas.getContext === 'function' ? els.canvas.getContext('2d') : null;
      if (!ctx) return;
      var ratio = Math.min(2, Math.max(1, Number(win && win.devicePixelRatio) || 1));
      var width = Math.max(220, Math.round((els.canvas.clientWidth || 360) * ratio));
      var height = Math.max(48, Math.round((els.canvas.clientHeight || 64) * ratio));
      if (els.canvas.width !== width) els.canvas.width = width;
      if (els.canvas.height !== height) els.canvas.height = height;
      ctx.clearRect(0, 0, width, height);
      var values = readWaveform(now);
      var style = typeof win.getComputedStyle === 'function' ? win.getComputedStyle(els.hud || els.canvas) : null;
      var accent = (style && style.getPropertyValue('--accent')) || '#D97757';
      var muted = (style && style.getPropertyValue('--line-strong')) || 'rgba(255,255,255,0.2)';
      ctx.strokeStyle = muted;
      ctx.lineWidth = ratio;
      ctx.beginPath();
      ctx.moveTo(0, height / 2);
      ctx.lineTo(width, height / 2);
      ctx.stroke();
      var barWidth = width / values.length;
      ctx.fillStyle = accent;
      values.forEach(function (value, index) {
        var magnitude = Math.min(1, Math.abs(value) * (vadSpeaking ? 2.8 : 1.4));
        var barHeight = Math.max(3 * ratio, magnitude * height * 0.86);
        var x = index * barWidth + barWidth * 0.22;
        var w = Math.max(1.5 * ratio, barWidth * 0.56);
        ctx.globalAlpha = vadReady && !vadSpeaking ? 0.42 : 0.9;
        ctx.fillRect(x, (height - barHeight) / 2, w, barHeight);
      });
      ctx.globalAlpha = 1;
    }

    function stopFrameLoop() {
      if (frameHandle == null) return;
      if (frameIsRaf && win && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(frameHandle);
      else if (win && typeof win.clearTimeout === 'function') win.clearTimeout(frameHandle);
      frameHandle = null;
    }

    function applyVadResult(result) {
      if (!result) return;
      vadSpeaking = Boolean(result.speaking);
      if (vadSpeaking) lastVadVoiceAt = nowFn();
      if (els.hud) els.hud.dataset.vad = vadSpeaking ? 'speech' : 'quiet';
      if (els.vad) setVadText(vadSpeaking ? 'Voice detected' : 'Noise filtered');
    }

    function frameLoop(now) {
      if (!active || destroyed) return;
      if (analyser && waveformData) {
        var dt = 20;
        try {
          if (analyser.getFloatTimeDomainData) {
            var floatData = new Float32Array(analyser.fftSize || 1024);
            analyser.getFloatTimeDomainData(floatData);
            applyVadResult(vadGate ? vadGate.process(floatData, dt) : null);
          } else {
            if (typeof analyser.getByteTimeDomainData === 'function') analyser.getByteTimeDomainData(waveformData);
            var normalized = new Float32Array(waveformData.length);
            for (var i = 0; i < waveformData.length; i += 1) normalized[i] = (waveformData[i] - 128) / 128;
            applyVadResult(vadGate ? vadGate.process(normalized, dt) : null);
          }
        } catch (error) { /* waveform still draws */ }
      }
      drawWaveform(typeof now === 'number' ? now : nowFn());
      if (win && typeof win.requestAnimationFrame === 'function') {
        frameIsRaf = true;
        frameHandle = win.requestAnimationFrame(frameLoop);
      } else if (win && typeof win.setTimeout === 'function') {
        frameIsRaf = false;
        frameHandle = win.setTimeout(function () { frameLoop(nowFn()); }, 66);
      }
    }

    function startFrameLoop() {
      stopFrameLoop();
      drawWaveform(nowFn());
      if (win && typeof win.requestAnimationFrame === 'function') {
        frameIsRaf = true;
        frameHandle = win.requestAnimationFrame(frameLoop);
      } else if (win && typeof win.setTimeout === 'function') {
        frameIsRaf = false;
        frameHandle = win.setTimeout(function () { frameLoop(nowFn()); }, 66);
      }
    }

    function start() {
      if (destroyed) return false;
      if (active) return true;
      var factory = getRecognizerCtor();
      if (!factory && typeof options.createRecognition !== 'function') {
        lastErrorMessage = 'Voice wake needs local speech recognition support in this window.';
        setStateText(lastErrorMessage, 'error');
        announce(lastErrorMessage);
        syncUi();
        return false;
      }
      active = true;
      lastErrorMessage = '';
      awaitingCommand = false;
      awaitingAt = 0;
      lastPreview = '';
      bargeInCount = 0;
      vadFilteredCount = 0;
      lastVadVoiceAt = -Infinity;
      settings.wakeEnabled = true;
      persist();
      setStateText('Starting local wake-word listener…', 'starting');
      syncUi();
      startFrameLoop();
      startRecognition();
      if (settings.vadEnabled) startAudioAnalysis();
      announce('Hey Prox wake-word listener is on.');
      return true;
    }

    function stopInternal(reason) {
      if (!active) {
        syncUi();
        return;
      }
      active = false;
      awaitingCommand = false;
      awaitingAt = 0;
      stopRecognition();
      stopAudioAnalysis();
      stopFrameLoop();
      settings.wakeEnabled = false;
      persist();
      syncUi();
      if (els.hud) els.hud.hidden = true;
      if (reason === 'error') {
        if (lastErrorMessage) {
          setStateText(lastErrorMessage, 'error');
          announce(lastErrorMessage);
        }
      } else if (reason !== 'destroy' && reason !== 'quit') {
        announce('Voice wake listener stopped.');
      }
      if (typeof options.onActiveChange === 'function') {
        try { options.onActiveChange(false, reason || 'stop'); } catch (error) { /* optional */ }
      }
    }

    function stop(reason) {
      stopInternal(reason || 'stop');
    }

    function toggle() {
      if (active) {
        stop('toggle');
        return false;
      }
      return start();
    }

    function setSensitivity(value) {
      settings.vadSensitivity = normalizeSensitivity(value);
      saveVoiceSettings(storage, storageKey, settings);
      if (active && settings.vadEnabled) {
        stopAudioAnalysis();
        startAudioAnalysis();
      }
      syncUi();
      return settings.vadSensitivity;
    }

    /* ---- Event wiring ---------------------------------------------------- */

    if (els.button) {
      els.button.addEventListener('click', function () { toggle(); });
    }
    if (els.close) {
      els.close.addEventListener('click', function () { stop('closed'); if (els.button && els.button.focus) { try { els.button.focus(); } catch (error) { /* optional */ } } });
    }
    if (els.toggle) {
      els.toggle.addEventListener('change', function () {
        if (els.toggle.checked) start();
        else stop('settings');
      });
    }
    if (els.sensitivity) {
      els.sensitivity.value = settings.vadSensitivity;
      els.sensitivity.addEventListener('change', function () { setSensitivity(els.sensitivity.value); });
    }
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', function () {
        if (doc.hidden && active && recognitionActive) {
          /* Keep the session active; recognition restarts on return if the browser paused it. */
        }
      });
    }

    if (options.autoStart || settings.wakeEnabled) {
      /* Opt-in only: stored preference restores the listener, but never starts when off. */
      if (settings.wakeEnabled && !options.disableAutoStart) start();
    }
    syncUi();

    return {
      start: start,
      stop: stop,
      toggle: toggle,
      destroy: function () { destroyed = true; stopInternal('destroy'); },
      purge: stop,
      isActive: function () { return active; },
      isListening: function () { return active; },
      getSettings: function () { return normalizeVoiceSettings(settings); },
      setSensitivity: setSensitivity,
      handleTranscript: handleTranscript,
      pushTranscript: handleTranscript,
      handleBargeIn: handleBargeIn,
      detectWakePhrase: function (text) { return detectWakePhrase(text, wakePhrase); },
      getState: function () { return Object.assign({}, state); },
      elements: els
    };
  }

  return {
    FORMAT: FORMAT_VERSION,
    VERSION: FORMAT_VERSION,
    DEFAULT_WAKE_PHRASE: DEFAULT_WAKE_PHRASE,
    RECOGNITION_RETRY_MS: RECOGNITION_RETRY_MS,
    AWAITING_COMMAND_TIMEOUT_MS: AWAITING_COMMAND_TIMEOUT_MS,
    VOICE_STORAGE_KEYS: VOICE_STORAGE_KEYS,
    VAD_SENSITIVITIES: VAD_SENSITIVITIES,
    VAD_DEFAULTS: VAD_DEFAULTS,
    VOICE_DEFAULTS: VOICE_DEFAULTS,
    normalizeWakePhrase: normalizeWakePhrase,
    normalizeSensitivity: normalizeSensitivity,
    normalizeVoiceSettings: normalizeVoiceSettings,
    loadVoiceSettings: loadVoiceSettings,
    saveVoiceSettings: saveVoiceSettings,
    detectWakePhrase: detectWakePhrase,
    computeRms: computeRms,
    createVadGate: createVadGate,
    shouldAcceptTranscript: shouldAcceptTranscript,
    VAD_TRANSCRIPT_GRACE_MS: VAD_TRANSCRIPT_GRACE_MS,
    classifyBargeIn: classifyBargeIn,
    initVoiceWakePanel: initVoiceWakePanel,
    createVoiceWakeController: initVoiceWakePanel
  };
});
