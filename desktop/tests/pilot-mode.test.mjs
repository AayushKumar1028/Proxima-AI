import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Mission = require("../../web/js/mission-mode.js");

function makeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    dump: () => Object.fromEntries(data),
  };
}

test("Pilot Mode exposes Observe Only, Assist, and Auto-Pilot safety levels", () => {
  assert.deepEqual(Mission.PILOT_SAFETY_LEVELS.map((item) => item.label), ["Observe Only", "Assist", "Auto-Pilot"]);
  assert.equal(Mission.PILOT_SAFETY_LEVELS[0].allowBuilds, false);
  assert.equal(Mission.PILOT_SAFETY_LEVELS[1].allowBuilds, true);
  assert.equal(Mission.PILOT_SAFETY_LEVELS[1].confirmReviewedCommands, true);
  assert.equal(Mission.PILOT_SAFETY_LEVELS[2].confirmReviewedCommands, false);
  assert.equal(Mission.normalizeSafetyLevel("observe only"), "observe");
  assert.equal(Mission.normalizeSafetyLevel("Auto Pilot"), "auto-pilot");
  assert.equal(Mission.normalizeSafetyLevel("unknown"), "assist");
  assert.match(Mission.getSafetyOption("observe").description, /No build commands/);
  assert.deepEqual(Mission.PILOT_SAFETY_STORAGE_KEYS, { web: "proxima-pilot-safety", desktop: "proxima.desktop.pilotSafety" });
});

test("Pilot Mode safety preference persists per device and normalizes safely", () => {
  const storage = makeStorage();
  const saved = Mission.savePilotSettings(storage, Mission.PILOT_SAFETY_STORAGE_KEYS.web, "observe");
  assert.deepEqual(saved, { level: "observe" });
  assert.deepEqual(Mission.loadPilotSettings(storage, Mission.PILOT_SAFETY_STORAGE_KEYS.web), { level: "observe" });
  assert.deepEqual(Mission.loadPilotSettings(makeStorage({ [Mission.PILOT_SAFETY_STORAGE_KEYS.web]: "bad json" }), Mission.PILOT_SAFETY_STORAGE_KEYS.web), { level: "assist" });
  assert.deepEqual(Mission.normalizePilotSettings({ safetyLevel: "auto-pilot" }), { level: "auto-pilot" });
});

test("sandboxed command risk classifier separates safe, review, and destructive commands", () => {
  for (const command of ["ls -la", "git status", "git diff --stat", "node --check app.js", "npm run build", "pytest -q"]) {
    const risk = Mission.classifyCommandRisk(command);
    assert.equal(risk.level, "safe", command);
    assert.equal(risk.requiresConfirmation, false, command);
    assert.equal(risk.sandboxed, true, command);
  }
  for (const command of ["npm install left-pad", "pip install requests", "git push origin main", "curl https://example.com", "sudo apt update", "mv old.txt new.txt", "docker build .", "python scripts/build.py"]) {
    const risk = Mission.classifyCommandRisk(command);
    assert.equal(risk.level, "review", command);
    assert.equal(risk.requiresConfirmation, true, command);
  }
  for (const command of ["rm -rf dist", "del old.txt", "git push --force origin main", "git reset --hard HEAD~1", "find . -delete", "chmod -R 777 .", "shutdown -h now"]) {
    const risk = Mission.classifyCommandRisk(command);
    assert.equal(risk.level, "destructive", command);
    assert.equal(risk.requiresConfirmation, true, command);
  }
});

test("mission command analysis extracts fenced and inline shell commands with a risk summary", () => {
  const analysis = Mission.analyzeMissionCommands([
    "Build the release and check it.",
    "```bash",
    "npm run build",
    "npm install left-pad",
    "rm -rf dist",
    "```",
    "Then run `git status`.",
  ].join("\n"));
  assert.equal(analysis.risk, "destructive");
  assert.equal(analysis.destructive.length, 1);
  assert.equal(analysis.review.length, 1);
  assert.equal(analysis.safe.length, 2);
  assert.ok(analysis.commands.every((item) => item.sandboxed === true));
  assert.equal(Mission.analyzeMissionCommands("Plain text without shell commands.").risk, "safe");
});

test("mission command analysis ignores prose and revision notes that start with command words", () => {
  for (const prose of [
    "Make the bracket 4 mm thicker and add a cable slot.",
    "Find the best mounting positions and make it printable.",
    "Make a launch deck with five slides.",
    "Touch up the styling and deliver the site.",
    "Revision notes from reviewer:\nMake the bracket thicker and add a cable slot",
  ]) {
    const analysis = Mission.analyzeMissionCommands(prose);
    assert.equal(analysis.risk, "safe", prose);
    assert.equal(analysis.commands.length, 0, prose);
  }
  assert.deepEqual(Mission.extractShellCommands("del old.txt"), ["del old.txt"]);
  const plain = Mission.analyzeMissionCommands("npm install left-pad\ngit status\ngit push origin main");
  assert.equal(plain.risk, "review", JSON.stringify(plain));
  assert.ok(plain.review.some((item) => item.command === "npm install left-pad"));
  assert.ok(plain.safe.some((item) => item.command === "git status"));
});

test("mission command analysis ignores inline prose words and commented-out commands", () => {
  const inline = Mission.analyzeMissionCommands("Use `make` and `find` as ordinary words, then run `npm run build`.");
  assert.equal(inline.risk, "safe", JSON.stringify(inline));
  assert.deepEqual(inline.commands.map((item) => item.command), ["npm run build"]);
  const fenced = Mission.analyzeMissionCommands(["```bash", "# rm -rf build", "npm run build", "```"].join("\n"));
  assert.equal(fenced.risk, "safe", JSON.stringify(fenced));
  assert.equal(fenced.destructive.length, 0);
  assert.deepEqual(fenced.commands.map((item) => item.command), ["npm run build"]);
  const real = Mission.analyzeMissionCommands(["```bash", "# clean the dist folder", "rm -rf dist", "```"].join("\n"));
  assert.equal(real.risk, "destructive", JSON.stringify(real));
  assert.deepEqual(real.destructive.map((item) => item.command), ["rm -rf dist"]);
});

test("revision missions preserve the previous mission's safety level", () => {
  const dom = createMissionDom();
  const controller = Mission.initMissionPanel({
    window: makeFakeWindow(),
    document: dom.doc,
    storage: makeStorage(),
    now: () => 9500,
    disableTimer: true,
    speak: () => {},
    notify: () => {},
    generate: () => { throw new Error("Observe Only must not build during a revision"); },
  });
  const select = dom.getEl("mission-safety-level");
  select.value = "observe";
  select.dispatch("change");
  assert.equal(controller.getSafetyLevel(), "observe");
  assert.equal(controller.launchFromTrigger("Build a wall bracket in OpenSCAD in 30 minutes."), true);
  const first = controller.getState();
  assert.equal(first.status, "awaiting_review");
  assert.equal(first.safetyLevel, "observe");
  select.value = "auto-pilot";
  select.dispatch("change");
  assert.equal(controller.getSafetyLevel(), "auto-pilot");
  assert.equal(controller.sendRevisionNotes("Make the bracket thicker"), true);
  const revised = controller.getState();
  assert.equal(revised.status, "awaiting_review");
  assert.equal(revised.safetyLevel, "observe", "revision keeps the original safety level, not the changed preference");
  assert.equal(revised.revisionOf, first.id);
  assert.equal(revised.revisionNotes, "Make the bracket thicker");
  assert.equal(dom.getEl("mission-safety-level").value, "auto-pilot", "the saved preference stays auto-pilot");
});

test("missions and packages carry the selected Pilot Mode safety level", () => {
  const mission = Mission.createMission({ goal: "Build a bracket", allowedTools: ["cad"], budgetMinutes: 15, safetyLevel: "observe" }, { now: 1_760_000_000_000 });
  assert.equal(mission.pilotMode, true);
  assert.equal(mission.safetyLevel, "observe");
  const prompt = Mission.buildMissionPrompt(mission, "build", Mission.MISSION_TOOLS[0]);
  assert.match(prompt, /Pilot Mode safety level: Observe Only/);
  assert.match(prompt, /Never run a destructive command without explicit confirmation/);
  Mission.finalizeMissionAtReview(mission, { now: 1_760_000_060_000, reason: "observe_only" });
  assert.equal(mission.package.pilotMode, true);
  assert.equal(mission.package.safetyLevel, "observe");
  assert.match(mission.package.stopLabel, /Observe Only/);
  assert.equal(Mission.STOP_LABELS.observe_only, "Completed in Observe Only — plan ready, no builds executed.");
});

function createMissionDom() {
  class FakeClassList {
    constructor() { this.names = new Set(); }
    add(name) { this.names.add(name); }
    remove(name) { this.names.delete(name); }
    toggle(name, force) {
      if (force === undefined) {
        if (this.names.has(name)) { this.names.delete(name); return false; }
        this.names.add(name); return true;
      }
      if (force) this.names.add(name); else this.names.delete(name);
      return Boolean(force);
    }
    contains(name) { return this.names.has(name); }
  }
  class FakeElement {
    constructor(tag, id = "") {
      this.tagName = String(tag || "div").toUpperCase();
      this.id = id;
      this.hidden = false;
      this.disabled = false;
      this.checked = false;
      this.value = "";
      this.children = [];
      this.parentNode = null;
      this.listeners = {};
      this.attrs = {};
      this.dataset = {};
      this.style = {};
      this.classList = new FakeClassList();
      this._text = "";
      this.clientWidth = 360;
      this.clientHeight = 64;
      this.width = 0;
      this.height = 0;
    }
    get firstChild() { return this.children[0] || null; }
    get textContent() { return this._text; }
    set textContent(value) {
      this._text = String(value == null ? "" : value);
      if (this._text === "") { this.children = []; }
    }
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const index = this.children.indexOf(child);
      if (index !== -1) this.children.splice(index, 1);
      child.parentNode = null;
      return child;
    }
    setAttribute(name, value) { this.attrs[name] = String(value); }
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; }
    removeAttribute(name) { delete this.attrs[name]; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    dispatch(type, event = {}) { (this.listeners[type] || []).slice().forEach((fn) => fn(event)); }
    focus() {}
    blur() {}
    scrollIntoView() {}
    contains() { return false; }
    querySelector(selector) {
      const option = /^option\[value="([^"]+)"\]$/.exec(selector);
      if (option) {
        const match = this.children.find((child) => child.tagName === "OPTION" && child.value === option[1]);
        if (match) return match;
        if (this.tagName === "SELECT") {
          const fallback = new FakeElement("option");
          fallback.value = option[1];
          fallback.selected = true;
          this.children.push(fallback);
          return fallback;
        }
        return null;
      }
      return null;
    }
    querySelectorAll() { return []; }
    getContext() { return null; }
  }
  const elements = new Map();
  function getEl(id) {
    if (!elements.has(id)) elements.set(id, new FakeElement("div", id));
    return elements.get(id);
  }
  const toolInputs = ["cad", "code", "pptx", "docs", "web"].map((value) => {
    const input = new FakeElement("input", `mission-tool-${value}`);
    input.value = value;
    input.checked = true;
    return input;
  });
  const panel = getEl("mission-panel");
  panel.querySelectorAll = (selector) => (selector === 'input[name="mission-tool"]' ? toolInputs : []);
  getEl("mission-brief").value = "Build a wall bracket in OpenSCAD in 30 minutes.";
  getEl("mission-budget").value = "30";
  getEl("mission-safety-level").value = "assist";
  const body = new FakeElement("body");
  const documentElement = new FakeElement("html");
  const docListeners = {};
  const doc = {
    body,
    documentElement,
    hidden: false,
    activeElement: body,
    getElementById: getEl,
    createElement: (tag) => new FakeElement(tag),
    addEventListener(type, fn, capture) { (docListeners[type] ||= []).push({ fn, capture: Boolean(capture) }); },
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  return { doc, elements, getEl, toolInputs, body, documentElement, docListeners };
}

function makeFakeWindow() {
  return {
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => 0 },
  };
}

test("Pilot Mode controller shows the active screen border and status pill, and stops on kill-switch within the latency budget", () => {
  const dom = createMissionDom();
  const storage = makeStorage();
  let clock = 5000;
  let perf = 1000;
  let generateCalls = 0;
  let aborted = 0;
  const controller = Mission.initMissionPanel({
    window: makeFakeWindow(),
    document: dom.doc,
    storage,
    pilotStorageKey: Mission.PILOT_SAFETY_STORAGE_KEYS.desktop,
    now: () => clock,
    perfNow: () => perf,
    disableTimer: true,
    speak: () => {},
    notify: () => {},
    generate: ({ signal }) => {
      generateCalls += 1;
      return new Promise((resolve, reject) => {
        if (signal) signal.addEventListener("abort", () => {
          aborted += 1;
          const error = new Error("Aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    },
  });
  assert.ok(controller);
  assert.equal(controller.getSafetyLevel(), "assist");
  assert.equal(dom.getEl("mission-safety-level").value, "assist");
  assert.equal(controller.launchFromTrigger("Build a wall bracket in OpenSCAD in 30 minutes."), true);
  const running = controller.getState();
  assert.equal(running.status, "running");
  assert.equal(running.safetyLevel, "assist");
  assert.equal(dom.getEl("pilot-screen-border").hidden, false);
  assert.equal(dom.getEl("pilot-screen-border").dataset.level, "assist");
  assert.equal(dom.getEl("mission-pilot-status").hidden, false);
  assert.match(dom.getEl("mission-pilot-status").textContent, /Pilot Mode · Assist · Kill switch: Ctrl\+Shift\+X or double Esc/);
  assert.equal(dom.body.classList.contains("pilot-mode-active"), true);
  assert.equal(dom.body.classList.contains("pilot-level-assist"), true);
  assert.ok(generateCalls >= 1);

  assert.equal(controller.killSwitch("test cleanup"), true);
  assert.equal(dom.getEl("pilot-screen-border").hidden, true);
  assert.equal(dom.getEl("mission-pilot-status").hidden, true);

  // Ctrl+Shift+X through the real global capture keydown handler.
  let perfCalls = 0;
  const dom2 = createMissionDom();
  const controller2 = Mission.initMissionPanel({
    window: makeFakeWindow(),
    document: dom2.doc,
    storage: makeStorage(),
    now: () => clock,
    perfNow: () => {
      perfCalls += 1;
      return perfCalls === 1 ? 2000 : 2012;
    },
    disableTimer: true,
    speak: () => {},
    notify: () => {},
    generate: () => new Promise(() => {}),
  });
  assert.equal(controller2.launchFromTrigger("Build a wall bracket in OpenSCAD in 30 minutes."), true);
  const keydown = dom2.docListeners.keydown.find((entry) => entry.capture);
  assert.ok(keydown, "global capture keydown handler is registered");
  keydown.fn({ key: "X", code: "KeyX", ctrlKey: true, shiftKey: true, metaKey: false, altKey: false, preventDefault() {}, stopPropagation() {} });
  assert.equal(controller2.getLastKillSwitchLatency(), 12);
  assert.ok(controller2.getLastKillSwitchLatency() <= Mission.KILL_SWITCH_LATENCY_BUDGET_MS);
  assert.equal(controller2.getState().status, "awaiting_review");
  assert.equal(controller2.getState().stopReason, "pilot_kill_switch");
  assert.equal(controller2.getState().killSwitchLatencyMs, 12);
});

test("double Escape kill-switch stops within budget and clears the active Pilot chrome", () => {
  const dom = createMissionDom();
  dom.getEl("mission-destructive-gate").hidden = true;
  dom.getEl("mission-review-screen").hidden = true;
  const storage = makeStorage();
  let clock = 9000;
  let perfCalls = 0;
  const controller = Mission.initMissionPanel({
    window: makeFakeWindow(),
    document: dom.doc,
    storage,
    now: () => clock,
    perfNow: () => {
      perfCalls += 1;
      return perfCalls === 1 ? 4000 : 4009;
    },
    disableTimer: true,
    speak: () => {},
    notify: () => {},
    generate: () => new Promise(() => {}),
  });
  assert.equal(controller.launchFromTrigger("Build a wall bracket in OpenSCAD in 30 minutes."), true);
  const keydown = dom.docListeners.keydown.find((entry) => entry.capture);
  assert.ok(keydown, "global capture keydown handler is registered");
  function pressEscape() {
    keydown.fn({ key: "Escape", code: "Escape", ctrlKey: false, shiftKey: false, metaKey: false, altKey: false, preventDefault() {}, stopPropagation() {} });
  }
  pressEscape();
  assert.equal(controller.getState().status, "running", "one Escape only arms the kill-switch");
  assert.equal(dom.getEl("mission-pilot-status").classList.contains("is-armed"), true);
  clock += 150;
  pressEscape();
  assert.equal(controller.getState().status, "awaiting_review");
  assert.equal(controller.getState().stopReason, "pilot_kill_switch");
  assert.equal(controller.getLastKillSwitchLatency(), 9);
  assert.ok(controller.getLastKillSwitchLatency() <= Mission.KILL_SWITCH_LATENCY_BUDGET_MS);
  assert.equal(dom.getEl("pilot-screen-border").hidden, true);
  assert.equal(dom.getEl("mission-pilot-status").hidden, true);
  assert.equal(dom.body.classList.contains("pilot-mode-active"), false);
});

test("Observe Only finishes at the review gate without calling the build generator", () => {
  const dom = createMissionDom();
  let generateCalls = 0;
  const controller = Mission.initMissionPanel({
    window: makeFakeWindow(),
    document: dom.doc,
    storage: makeStorage(),
    now: () => 7000,
    disableTimer: true,
    speak: () => {},
    notify: () => {},
    generate: () => { generateCalls += 1; return Promise.resolve({ text: "", artifacts: [] }); },
  });
  dom.getEl("mission-safety-level").value = "observe";
  dom.getEl("mission-safety-level").dispatch("change");
  assert.equal(controller.getSafetyLevel(), "observe");
  controller.launchFromTrigger("Build a wall bracket in OpenSCAD in 30 minutes.");
  const mission = controller.getState();
  assert.equal(mission.status, "awaiting_review");
  assert.equal(mission.stopReason, "observe_only");
  assert.equal(mission.safetyLevel, "observe");
  assert.equal(generateCalls, 0, "Observe Only never runs build commands");
  assert.equal(mission.stages.find((stage) => stage.id === "build").status, "skipped");
  assert.equal(mission.stages.find((stage) => stage.id === "test").status, "skipped");
  assert.equal(dom.getEl("pilot-screen-border").hidden, true, "the active border goes away at review");
  assert.equal(dom.body.classList.contains("pilot-mode-active"), false);
});

test("Assist blocks a destructive command when the reviewer cancels the gate", async () => {
  const dom = createMissionDom();
  let generateCalls = 0;
  const controller = Mission.initMissionPanel({
    window: makeFakeWindow(),
    document: dom.doc,
    storage: makeStorage(),
    now: () => 9000,
    disableTimer: true,
    speak: () => {},
    notify: () => {},
    generate: () => { generateCalls += 1; return Promise.resolve({ text: "", artifacts: [] }); },
  });
  const started = controller.launchFromTrigger("Build a wall bracket in OpenSCAD in 30 minutes. Run `rm -rf dist` in the build step.");
  assert.equal(started, true);
  const gate = dom.getEl("mission-destructive-gate");
  assert.equal(gate.hidden, false);
  assert.match(dom.getEl("mission-destructive-command").textContent, /rm -rf dist/);
  assert.match(dom.getEl("mission-destructive-title").textContent, /Confirm destructive command/);
  assert.equal(generateCalls, 0, "the build does not start before confirmation");
  dom.getEl("mission-destructive-cancel").dispatch("click");
  await new Promise((resolve) => setImmediate(resolve));
  const mission = controller.getState();
  assert.ok(mission.outputs.length >= 1);
  assert.match(mission.outputs[0].error, /Blocked by Pilot Mode destructive-command confirmation gate: rm -rf dist/);
  assert.equal(generateCalls, 0, "a canceled destructive command is never sent to the generator");
  controller.killSwitch("Ctrl+Shift+X");
  assert.equal(gate.hidden, true, "cancel or kill-switch closes the gate");
  assert.equal(controller.getState().status, "awaiting_review");
});
