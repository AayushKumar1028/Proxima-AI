import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Voice = require("../../web/js/voice-wake.js");

function makeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    dump: () => Object.fromEntries(data),
  };
}

test("local wake-phrase detection accepts Hey Prox variants and trims the command", () => {
  for (const phrase of [
    "Hey Prox, open my project",
    "hey prox open my project",
    "Hey, Prox — open my project",
    "HEY  PROX: open my project",
    "hey prox... open my project",
  ]) {
    const result = Voice.detectWakePhrase(phrase);
    assert.equal(result.detected, true, phrase);
    assert.equal(result.command, "open my project", phrase);
  }
  assert.deepEqual(Voice.detectWakePhrase("Hey Prox"), { detected: true, wakePhrase: "hey prox", command: "", raw: "Hey Prox", index: 0 });
  assert.equal(Voice.detectWakePhrase("They probably prox it").detected, false);
  assert.equal(Voice.detectWakePhrase("Hey Proxima, open it").detected, false);
  assert.equal(Voice.detectWakePhrase("").detected, false);
  assert.equal(Voice.detectWakePhrase("hello", "computer").detected, false);
  assert.deepEqual(Voice.detectWakePhrase("Computer, build a bracket", "computer"), {
    detected: true, wakePhrase: "computer", command: "build a bracket", raw: "Computer, build a bracket", index: 0,
  });
});

test("VAD noise gate filters steady background noise and detects speech above the adaptive floor", () => {
  const gate = Voice.createVadGate({ sensitivity: "balanced", initialNoiseFloor: 0.015 });
  const noise = new Float32Array(256).fill(0.004);
  let result;
  for (let i = 0; i < 30; i += 1) result = gate.process(noise, 20);
  assert.equal(result.speaking, false);
  assert.equal(result.active, false);
  assert.equal(result.filtered, true);
  assert.ok(result.noiseFloor < 0.015, "quiet noise lowers the noise floor");
  const threshold = result.threshold;

  const speech = new Float32Array(256).fill(0.24);
  for (let i = 0; i < 5; i += 1) result = gate.process(speech, 20);
  assert.equal(result.active, true);
  assert.equal(result.speaking, false, "short clicks do not pass the minimum speech duration");
  result = gate.process(speech, 20);
  assert.equal(result.speaking, true);
  assert.equal(result.filtered, false);
  assert.ok(result.energy > threshold);

  const silence = new Float32Array(256);
  result = gate.process(silence, 20);
  assert.equal(result.speaking, true, "hangover keeps the voice tail");
  for (let i = 0; i < 60; i += 1) result = gate.process(silence, 20);
  assert.equal(result.speaking, false);
  assert.equal(result.filtered, true);
  assert.ok(result.noiseFloor <= 0.0041, "silence settles the noise floor toward zero");

  const high = Voice.createVadGate({ sensitivity: "high" });
  const low = Voice.createVadGate({ sensitivity: "low" });
  assert.ok(high.getState().multiplier < low.getState().multiplier);
});

test("VAD transcript gate rejects silent or steady-noise results until recent voice is detected", () => {
  assert.equal(Voice.VAD_TRANSCRIPT_GRACE_MS, 2500);
  assert.equal(Voice.shouldAcceptTranscript({ vadReady: false, vadSpeaking: false, msSinceVoice: Infinity }), true);
  assert.equal(Voice.shouldAcceptTranscript({ vadReady: true, vadEnabled: false, vadSpeaking: false, msSinceVoice: Infinity }), true);
  assert.equal(Voice.shouldAcceptTranscript({ vadReady: true, vadSpeaking: true, msSinceVoice: Infinity }), true);
  assert.equal(Voice.shouldAcceptTranscript({ vadReady: true, vadSpeaking: false, msSinceVoice: Infinity }), false);
  assert.equal(Voice.shouldAcceptTranscript({ vadReady: true, vadSpeaking: false, msSinceVoice: 9000 }), false);
  assert.equal(Voice.shouldAcceptTranscript({ vadReady: true, vadSpeaking: false, msSinceVoice: 500 }), true);
  assert.equal(Voice.shouldAcceptTranscript({ vadReady: true, vadSpeaking: false, msSinceVoice: 3000, graceMs: 4000 }), true);
});

test("voice settings normalize, persist, and default to off", () => {
  assert.deepEqual(Voice.normalizeVoiceSettings(null), { wakeEnabled: false, vadEnabled: true, vadSensitivity: "balanced" });
  assert.deepEqual(Voice.normalizeVoiceSettings({ enabled: true, sensitivity: "high" }), { wakeEnabled: true, vadEnabled: true, vadSensitivity: "high" });
  assert.deepEqual(Voice.normalizeVoiceSettings({ wakeEnabled: "yes", vadEnabled: 0, vadSensitivity: "bad" }), { wakeEnabled: false, vadEnabled: true, vadSensitivity: "balanced" });
  const storage = makeStorage();
  const saved = Voice.saveVoiceSettings(storage, Voice.VOICE_STORAGE_KEYS.web, { wakeEnabled: true, vadEnabled: false, vadSensitivity: "low" });
  assert.equal(saved.wakeEnabled, true);
  assert.deepEqual(Voice.loadVoiceSettings(storage, Voice.VOICE_STORAGE_KEYS.web), { wakeEnabled: true, vadEnabled: false, vadSensitivity: "low" });
  assert.equal(Voice.loadVoiceSettings(makeStorage({ [Voice.VOICE_STORAGE_KEYS.web]: "not-json" }), Voice.VOICE_STORAGE_KEYS.web).wakeEnabled, false);
  assert.equal(Voice.VOICE_STORAGE_KEYS.desktop, "proxima.desktop.voiceWake");
});

test("barge-in classification requires active speech plus a wake or follow-up phrase", () => {
  assert.equal(Voice.classifyBargeIn(true, true, false), true);
  assert.equal(Voice.classifyBargeIn(true, false, true), true);
  assert.equal(Voice.classifyBargeIn(false, true, true), false);
  assert.equal(Voice.classifyBargeIn(true, false, false), false);
});

test("wake controller shows Voice HUD, handles wake + follow-up, barges in, and purges on stop", () => {
  function makeEl(id) {
    const listeners = {};
    return {
      id,
      hidden: id === "voice-hud",
      textContent: "",
      dataset: {},
      checked: false,
      value: id === "voice-vad-sensitivity" ? "balanced" : "",
      attrs: {},
      listeners,
      classList: { classes: new Set(), toggle(name, force) { if (force) this.classes.add(name); else this.classes.delete(name); }, remove(name) { this.classes.delete(name); }, add(name) { this.classes.add(name); } },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      dispatch(type, event = {}) { (listeners[type] || []).forEach((fn) => fn(event)); },
      setAttribute(name, value) { this.attrs[name] = String(value); },
      focus() {},
      getContext() { return null; },
      clientWidth: 360,
      clientHeight: 62,
      width: 0,
      height: 0,
    };
  }
  const ids = ["voice-wake-button", "voice-hud", "voice-hud-state", "voice-hud-vad", "voice-hud-hint", "voice-hud-close", "voice-hud-waveform", "voice-wake-enabled", "voice-vad-sensitivity"];
  const elements = Object.fromEntries(ids.map((id) => [id, makeEl(id)]));
  const docListeners = {};
  const doc = {
    documentElement: { dataset: {} },
    hidden: false,
    getElementById: (id) => elements[id] || null,
    addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
  };
  const win = { devicePixelRatio: 1 };
  const storage = makeStorage();
  const commands = [];
  const spoken = [];
  const recognizers = [];
  let speaking = false;
  let cancelled = 0;
  class FakeRecognition {
    constructor() { this.aborted = false; this.processLocally = false; recognizers.push(this); }
    start() { this.started = true; if (this.onstart) this.onstart(); }
    abort() { this.aborted = true; }
  }
  const controller = Voice.initVoiceWakePanel({
    window: win,
    document: doc,
    storage,
    createRecognition: () => new FakeRecognition(),
    isSpeaking: () => speaking,
    cancelSpeech: () => { cancelled += 1; speaking = false; },
    onCommand: (text, payload) => commands.push({ text, payload }),
    onStatus: (message) => spoken.push(message),
  });
  assert.ok(controller);
  assert.equal(controller.isActive(), false);
  assert.equal(elements["voice-hud"].hidden, true);

  assert.equal(controller.start(), true);
  assert.equal(controller.isActive(), true);
  assert.equal(elements["voice-hud"].hidden, false);
  assert.equal(elements["voice-wake-button"].attrs["aria-pressed"], "true");
  assert.equal(elements["voice-wake-enabled"].checked, true);
  assert.match(elements["voice-hud-state"].textContent, /Listening/);
  assert.equal(recognizers.length, 1);
  assert.equal(recognizers[0].continuous, true);
  assert.equal(recognizers[0].processLocally, true, "wake recognition requests on-device speech processing when the recognizer exposes it");

  controller.handleTranscript("Hey Prox", true);
  assert.equal(controller.getState().awaitingCommand, true);
  assert.equal(elements["voice-hud-state"].textContent, "Listening for your request…");
  controller.handleTranscript("build a bracket", true);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].text, "build a bracket");
  assert.equal(commands[0].payload.wake, false);
  assert.equal(commands[0].payload.bargeIn, false);

  speaking = true;
  controller.handleTranscript("Hey Prox, stop and open settings", true);
  assert.equal(cancelled, 1);
  assert.equal(commands.length, 2);
  assert.equal(commands[1].text, "stop and open settings");
  assert.equal(commands[1].payload.bargeIn, true);
  assert.equal(controller.getState().bargeInCount, 1);
  assert.equal(controller.isActive(), true, "barge-in keeps the listener active");

  assert.equal(controller.setSensitivity("high"), "high");
  assert.equal(elements["voice-vad-sensitivity"].value, "high");
  assert.equal(controller.getSettings().vadSensitivity, "high");
  assert.equal(JSON.parse(storage.dump()["proxima-voice-wake"]).vadSensitivity, "high");

  elements["voice-hud-close"].dispatch("click");
  assert.equal(controller.isActive(), false);
  assert.equal(elements["voice-hud"].hidden, true);
  assert.equal(elements["voice-wake-button"].attrs["aria-pressed"], "false");
  assert.equal(elements["voice-wake-enabled"].checked, false);
  assert.equal(JSON.parse(storage.dump()["proxima-voice-wake"]).wakeEnabled, false);
  assert.equal(controller.handleTranscript("Hey Prox, ignored", true), null);
});

test("wake controller reports unavailable speech recognition without leaving a stuck HUD", () => {
  const toggle = { checked: false, addEventListener() {}, focus() {} };
  const state = { textContent: "", dataset: {} };
  const hud = { hidden: true, dataset: {} };
  const doc = { documentElement: { dataset: {} }, getElementById: (id) => ({ "voice-wake-enabled": toggle, "voice-hud-state": state, "voice-hud": hud }[id] || null) };
  const controller = Voice.initVoiceWakePanel({ window: {}, document: doc, storage: makeStorage(), createRecognition: null });
  assert.ok(controller);
  assert.equal(controller.start(), false);
  assert.equal(controller.isActive(), false);
  assert.match(state.textContent, /speech recognition support/i);
  assert.equal(hud.hidden, true);
});
