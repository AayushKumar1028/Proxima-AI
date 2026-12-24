import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const Mission = require("../../web/js/mission-mode.js");

const htmlDesktop = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const jsDesktop = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const cssDesktop = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const htmlWeb = readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
const swWeb = readFileSync(new URL("../../web/sw.js", import.meta.url), "utf8");
const moduleSource = readFileSync(new URL("../../web/js/mission-mode.js", import.meta.url), "utf8");

const FRIDAY_FINISHED = "I'm finished, boss—ready for your review.";
const EXAMPLE_TRIGGER =
  "Hey Prox, you catch that? You have 30 minutes—build it and let me know when you're done.";
const CAD_TRANSCRIPT = [
  { role: "user", text: "Build a wall-mount phone bracket in OpenSCAD." },
  { role: "assistant", text: "I can model a printable bracket with two screw holes." },
];

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
  };
}

/* ---- Mission trigger parsing -------------------------------------------- */

test("natural voice trigger parses goal, budget, and tools from the recent transcript", () => {
  const parsed = Mission.parseMissionBrief(EXAMPLE_TRIGGER, { transcript: CAD_TRANSCRIPT });
  assert.equal(parsed.trigger, true);
  assert.equal(parsed.budgetMinutes, 30);
  assert.match(parsed.goal, /bracket/i);
  assert.match(parsed.spec, /OpenSCAD/);
  assert.deepEqual(parsed.allowedTools, ["cad"]);
  assert.equal(parsed.usedTranscript, true);
  assert.equal(parsed.source, "recent_transcript");
  assert.equal(parsed.hasGoal, true);
});

test("slash mission command parses explicit goals, budgets, and tool hints", () => {
  const slides = Mission.parseMissionBrief("/mission 15m build a 5-slide deck on solar power");
  assert.equal(slides.trigger, true);
  assert.equal(slides.command, true);
  assert.equal(slides.budgetMinutes, 15);
  assert.match(slides.goal, /deck on solar power/i);
  assert.deepEqual(slides.allowedTools, ["pptx"]);
  assert.equal(slides.explicitTools, true);

  const site = Mission.parseMissionBrief("/mission 60m build a landing page for a bakery");
  assert.equal(site.budgetMinutes, 60);
  assert.deepEqual(site.allowedTools, ["web"]);

  const doc = Mission.parseMissionBrief("You have 45 minutes—prepare a project proposal doc and let me know when it's done.");
  assert.equal(doc.budgetMinutes, 45);
  assert.deepEqual(doc.allowedTools, ["docs"]);
  assert.match(doc.goal, /proposal doc/i);
});

test("pasted brief resolves referential triggers and can override tool selection", () => {
  const parsed = Mission.parseMissionBrief(EXAMPLE_TRIGGER, {
    transcript: CAD_TRANSCRIPT,
    pastedBrief: "Write a Markdown report on sodium-ion battery storage.",
    allowedTools: ["docs", "web"],
  });
  assert.match(parsed.goal, /report on sodium-ion/i);
  assert.match(parsed.spec, /battery storage/);
  assert.deepEqual(parsed.allowedTools, ["docs", "web"]);
  assert.equal(parsed.usedBrief, true);
  assert.equal(parsed.source, "pasted_brief");
  assert.equal(parsed.trigger, true);
});

test("mission triggers are detected without catching normal chat", () => {
  for (const text of [
    EXAMPLE_TRIGGER,
    "You have 30 minutes—build it and let me know when you're done.",
    "/mission 30m make a CAD part",
    "Hey Prox, you have 1 hour—finish the deck and let me know when it's ready.",
    "Build a slide deck and let me know when it's done.",
  ]) {
    assert.equal(Mission.isMissionTrigger(text), true, text);
  }
  for (const text of ["Explain how solar panels work.", "/pptx Make a 6-slide deck.", "", "research this topic"]) {
    assert.equal(Mission.isMissionTrigger(text), false, text);
  }
});

test("time budget parser supports minutes, hours, labels, and ignores millimetres", () => {
  assert.equal(Mission.parseTimeBudget("You have 15m.", null), 15);
  assert.equal(Mission.parseTimeBudget("You have 30 minutes.", null), 30);
  assert.equal(Mission.parseTimeBudget("60 min budget", null), 60);
  assert.equal(Mission.parseTimeBudget("You have 1 hour.", null), 60);
  assert.equal(Mission.parseTimeBudget("in 90m", null), 90);
  assert.equal(Mission.parseTimeBudget("A 40 mm cube edge.", null), null);
  assert.equal(Mission.parseTimeBudget("No budget here.", null), null);
  assert.equal(Mission.parseTimeBudget("No budget here.", 30), 30);
  const fallback = Mission.parseMissionBrief("Build a small report on tides.");
  assert.equal(fallback.budgetMinutes, 30);
  assert.equal(fallback.trigger, false);
});

test("tool detection covers all five allowed tools with exact labels", () => {
  assert.deepEqual(
    Mission.MISSION_TOOLS.map((tool) => tool.label),
    ["CAD / OpenSCAD", "Code / Repo", "Slides / PPTX", "Docs", "Web"],
  );
  const detected = Mission.detectMissionTools(
    "Make an OpenSCAD bracket, a Python repo script, a 10-slide deck, a Markdown report, and a landing page.",
  );
  assert.deepEqual(detected, ["cad", "code", "pptx", "docs", "web"]);
  const none = Mission.parseMissionBrief("/mission 30m build it");
  assert.deepEqual(none.allowedTools, ["cad", "code", "pptx", "docs", "web"]);
  assert.equal(none.trigger, true);
});

/* ---- Persona ------------------------------------------------------------- */

test("persona styles expose Professional, Concise, and FRIDAY-Style with required phrases", () => {
  assert.deepEqual(
    Mission.PERSONA_STYLES.map((style) => style.label),
    ["Professional", "Concise", "FRIDAY-Style"],
  );
  assert.deepEqual(
    Mission.PERSONA_STYLES.map((style) => style.id),
    ["professional", "concise", "friday"],
  );
  const friday = Mission.PERSONA_PHRASES.friday;
  assert.ok(friday.start.includes("Yes, boss."));
  assert.ok(friday.start.includes("On it—I'll notify you when it's ready for review."));
  assert.ok(friday.build.includes("Working on it."));
  assert.ok(friday.done.includes("Done—take a look."));
  assert.ok(friday.review.includes(FRIDAY_FINISHED));
  assert.equal(Mission.completionAlert("friday"), FRIDAY_FINISHED);
  assert.equal(Mission.completionAlert("friday-style"), FRIDAY_FINISHED);
  assert.match(Mission.completionAlert("professional"), /review/i);
  assert.ok(Mission.completionAlert("concise").length > 0);
  assert.equal(Mission.personaSample("friday"), "Yes, boss.");
  assert.equal(Mission.personaSample("concise"), "On it.");
});

test("persona phrases rotate and never repeat back to back", () => {
  const state = Mission.createPersonaState();
  const starts = [1, 2, 3, 4].map(() => Mission.pickPersonaPhrase("friday", "start", state));
  for (let i = 1; i < starts.length; i += 1) {
    assert.notEqual(starts[i], starts[i - 1]);
  }
  assert.ok(new Set(starts).size >= 3);
  const builds = [1, 2, 3].map(() => Mission.pickPersonaPhrase("concise", "build", state));
  for (let i = 1; i < builds.length; i += 1) {
    assert.notEqual(builds[i], builds[i - 1]);
  }
  assert.equal(Mission.pickPersonaPhrase("unknown-style", "start", state).length > 0, true);
  assert.equal(Mission.pickPersonaPhrase("friday", "time_limit", state).length > 0, true);
});

test("persona preference helpers persist, normalize, and fall back safely", () => {
  const storage = memoryStorage();
  assert.deepEqual(Mission.PERSONA_STORAGE_KEYS, { web: "proxima-persona", desktop: "proxima.desktop.persona" });
  assert.deepEqual(Mission.loadPersonaSettings(storage, "proxima-persona"), { style: "friday", voiceEnabled: true });
  Mission.savePersonaSettings(storage, "proxima-persona", { style: "concise", voiceEnabled: false });
  assert.deepEqual(Mission.loadPersonaSettings(storage, "proxima-persona"), { style: "concise", voiceEnabled: false });
  assert.deepEqual(
    Mission.loadPersonaSettings(memoryStorage({ "proxima.desktop.persona": "professional" }), "proxima.desktop.persona"),
    { style: "professional", voiceEnabled: true },
  );
  assert.deepEqual(Mission.normalizePersonaSettings({ style: "bogus" }), { style: "friday", voiceEnabled: true });
  assert.deepEqual(Mission.normalizePersonaSettings("concise"), { style: "concise", voiceEnabled: true });
});

/* ---- Budget, loop, packaging --------------------------------------------- */

test("time budget stops at exactly 90 percent", () => {
  const budgetMs = 30 * 60 * 1000;
  const before = Mission.getBudgetStatus(1000, 1000 + budgetMs * 0.899, 30);
  assert.equal(before.shouldStop, false);
  assert.equal(before.expired, false);
  const atLimit = Mission.getBudgetStatus(1000, 1000 + budgetMs * 0.9, 30);
  assert.equal(atLimit.shouldStop, true);
  assert.equal(atLimit.expired, false);
  assert.equal(Math.round(atLimit.percent), 90);
  assert.equal(atLimit.remainingMs, 3 * 60 * 1000);
  assert.equal(Mission.shouldStopForBudget(1000, 1000 + budgetMs * 0.9, 30), true);
  assert.equal(Mission.getBudgetStatus(0, budgetMs * 1.2, 30).expired, true);
  assert.equal(Mission.getBudgetStatus(0, 90 * 1000, 30).percent, 5);
  assert.equal(Mission.formatDuration(90 * 1000), "01:30");
  assert.equal(Mission.formatDuration(60 * 60 * 1000), "1:00:00");
});

test("mission creation builds the five-stage loop and a deliverable plan", () => {
  const mission = Mission.createMission(
    {
      goal: "Build a 3D printable bracket and a 5-slide deck about it",
      spec: "Build a wall bracket in OpenSCAD and a short slide deck.",
      budgetMinutes: 30,
      allowedTools: ["cad", "pptx"],
      personaStyle: "friday",
    },
    { now: 5000, id: "mission-test" },
  );
  assert.equal(mission.status, "running");
  assert.equal(mission.startedAt, 5000);
  assert.equal(mission.budgetMinutes, 30);
  assert.deepEqual(mission.allowedTools, ["cad", "pptx"]);
  assert.equal(mission.id, "mission-test");
  assert.deepEqual(
    mission.stages.map((stage) => stage.label),
    ["Break down spec", "Draft & build artifacts", "Self-test/compile", "Fix errors", "Pause at Review Gate"],
  );
  assert.deepEqual(
    mission.stages.map((stage) => stage.id),
    ["plan", "build", "test", "fix", "review"],
  );
  assert.equal(mission.stages[0].status, "active");
  assert.deepEqual(mission.plan.targets, ["cad", "pptx"]);
  assert.deepEqual(
    mission.plan.deliverables.map((item) => item.label),
    ["CAD / OpenSCAD", "Slides / PPTX"],
  );
  assert.match(mission.plan.summary, /CAD/);
  assert.ok(mission.logs.some((entry) => entry.text.includes("Mission accepted")));
  const fallback = Mission.createMission({ goal: "Build it", allowedTools: ["web", "docs"] }, { now: 6000 });
  assert.deepEqual(fallback.plan.targets, ["docs", "web"]);
  assert.equal(Mission.selectBuildTargets("Build it", Mission.TOOL_IDS).includes("docs"), true);
});

test("mission prompts use the right slash commands and include goal plus context", () => {
  const mission = Mission.createMission(
    {
      goal: "Build a phone stand",
      spec: "A printable phone stand with a 60 degree viewing angle.",
      budgetMinutes: 15,
      allowedTools: ["cad", "pptx", "docs", "web", "code"],
    },
    { now: 1000 },
  );
  assert.match(Mission.buildMissionPrompt(mission, "build", "cad"), /^\/cad Build a phone stand/);
  assert.match(Mission.buildMissionPrompt(mission, "build", "pptx"), /^\/pptx Build a phone stand/);
  assert.match(Mission.buildMissionPrompt(mission, "build", "web"), /^\/web Build a phone stand/);
  assert.match(Mission.buildMissionPrompt(mission, "build", "docs"), /^\/chat Build a phone stand/);
  assert.match(Mission.buildMissionPrompt(mission, "build", "code"), /^\/chat Build a phone stand/);
  const fixPrompt = Mission.buildMissionPrompt(mission, "fix", "cad", {
    issues: ["CAD / OpenSCAD self-test / compile: missing STL"],
    priorText: "old output",
  });
  assert.match(fixPrompt, /^\/cad Fix and complete: Build a phone stand/);
  assert.match(fixPrompt, /missing STL/);
  assert.match(fixPrompt, /old output/);
  assert.match(fixPrompt, /Brief context: A printable phone stand/);
});

test("self-tests pass for completed outputs and fail when output is empty", () => {
  const mission = Mission.createMission(
    {
      goal: "Build a 3D printable bracket in OpenSCAD",
      spec: "Wall bracket with two screw holes.",
      allowedTools: ["cad"],
    },
    { now: 1000 },
  );
  Mission.recordOutput(mission, {
    stage: "build",
    tool: "cad",
    text: "OpenSCAD model compiled to STL.",
    artifacts: [{ name: "bracket.stl", mime: "model/stl", size: 2048, url: "/api/chat/job1/artifacts/0" }],
    provider: "local",
    jobId: "job1",
    createdAt: 1500,
  });
  let checks = Mission.runMissionSelfTest(mission);
  assert.equal(checks.every((check) => check.passed), true, JSON.stringify(checks));
  assert.equal(mission.artifacts.length, 1);
  assert.equal(mission.artifacts[0].tool, "cad");

  const empty = Mission.createMission({ goal: "Build a landing page", allowedTools: ["web"] }, { now: 1000 });
  Mission.recordOutput(empty, { stage: "build", tool: "web", text: "ok", artifacts: [], createdAt: 1200 });
  let failed = Mission.runMissionSelfTest(empty);
  assert.equal(failed.some((check) => !check.passed), true);
  Mission.recordOutput(empty, {
    stage: "fix",
    tool: "web",
    text: "<!DOCTYPE html><html><body><h1>Fresh site</h1></body></html>",
    artifacts: [{ name: "site.html", mime: "text/html", size: 512, url: "/api/chat/job2/artifacts/0" }],
    createdAt: 1300,
  });
  failed = Mission.runMissionSelfTest(empty);
  assert.equal(failed.every((check) => check.passed), true, JSON.stringify(failed));
});

test("early build completion pauses at the Review Gate with a packaged summary and FRIDAY alert", () => {
  const mission = Mission.createMission(
    {
      goal: "Build a 3D printable bracket in OpenSCAD",
      spec: "Wall bracket with two screw holes.",
      budgetMinutes: 30,
      allowedTools: ["cad"],
      personaStyle: "friday",
    },
    { now: 1000, id: "mission-early" },
  );
  mission.plan = Mission.createMissionPlan(mission);
  Mission.updateStage(mission, "plan", "done", "Plan ready: 1 deliverable.", 1100);
  Mission.updateStage(mission, "build", "active", "Drafting.", 1200);
  Mission.recordOutput(mission, {
    stage: "build",
    tool: "cad",
    text: "Compiled bracket STL and SCAD source.",
    artifacts: [{ name: "bracket.stl", mime: "model/stl", size: 4096, url: "/api/chat/job1/artifacts/0" }],
    createdAt: 1300,
  });
  Mission.updateStage(mission, "build", "done", "Build drafted.", 1400);
  mission.testResults = Mission.runMissionSelfTest(mission);
  Mission.updateStage(mission, "test", "done", "All self-tests passed.", 1500);
  Mission.updateStage(mission, "fix", "skipped", "No errors to fix.", 1500);

  const result = Mission.finalizeMissionAtReview(mission, { now: 1000 + 2 * 60 * 1000, reason: "completed_early" });
  assert.equal(mission.status, "awaiting_review");
  assert.equal(mission.stopReason, "completed_early");
  assert.equal(Mission.findStage(mission, "review").status, "active");
  assert.equal(Mission.findStage(mission, "review").label, "Pause at Review Gate");
  assert.equal(result.alert, FRIDAY_FINISHED);
  assert.equal(result.notification.body, FRIDAY_FINISHED);
  assert.equal(result.notification.title, "Proxima · Mission ready for review");
  assert.equal(result.package.format, "proxima-mission-package");
  assert.equal(result.package.artifacts.length, 1);
  assert.equal(result.package.artifacts[0].name, "bracket.stl");
  assert.equal(result.package.reviewGate.requiresReview, true);
  assert.equal(result.package.reviewGate.status, "awaiting_review");
  assert.match(result.package.stopLabel, /finished early/i);
  assert.match(result.package.summary, /^# Autonomous Mission Package/);
  assert.match(result.package.summary, /Review Gate/);
  assert.match(result.package.summary, /\[PASS\]/);
  assert.match(Mission.missionPackageMarkdown(mission), /bracket\.stl/);
  const parsedJson = JSON.parse(Mission.missionPackageJson(mission));
  assert.equal(parsedJson.missionId, "mission-early");
  assert.match(Mission.missionPackageFilename(mission), /^proxima-mission-.*\.md$/);

  const approval = Mission.approveMission(mission, { now: 2000, personaState: Mission.createPersonaState() });
  assert.equal(mission.status, "completed");
  assert.equal(Mission.findStage(mission, "review").status, "done");
  assert.equal(mission.package.status, "approved");
  assert.equal(mission.package.reviewGate.status, "approved");
  assert.match(approval.phrase, /approved|wrapped|done/i);
  assert.match(mission.package.summary, /\*\*Status:\*\* Approved/);
  assert.match(mission.package.summary, /Approved by the reviewer/);
});

test("hitting 90 percent of the budget stops cleanly and packages outputs", () => {
  const mission = Mission.createMission(
    {
      goal: "Build a 3D bracket",
      spec: "Printable bracket",
      budgetMinutes: 30,
      allowedTools: ["cad"],
      personaStyle: "friday",
    },
    { now: 0, id: "mission-budget" },
  );
  Mission.updateStage(mission, "plan", "done", "Plan ready.", 100);
  Mission.updateStage(mission, "build", "active", "Drafting.", 200);
  Mission.recordOutput(mission, {
    stage: "build",
    tool: "cad",
    text: "Partial SCAD source",
    artifacts: [],
    createdAt: 1000,
  });
  const at90 = 30 * 60 * 1000 * 0.9;
  assert.equal(Mission.shouldStopForBudget(mission.startedAt, at90, mission.budgetMinutes), true);
  const result = Mission.finalizeMissionAtReview(mission, { now: at90, reason: "time_budget_90_percent" });
  assert.equal(mission.status, "awaiting_review");
  assert.equal(result.package.stopReason, "time_budget_90_percent");
  assert.match(result.package.stopLabel, /90%/);
  assert.equal(Mission.findStage(mission, "build").status, "skipped");
  assert.equal(Math.round(result.package.elapsedMs / 1000), Math.round(at90 / 1000));
  assert.equal(result.notification.body, FRIDAY_FINISHED);
  // The package includes the outputs collected before the clock stopped the loop.
  assert.equal(result.package.outputs.length, 1);
  assert.equal(result.package.outputs[0].text, "Partial SCAD source");
  assert.equal(mission.fixAttempts, 0);
});

test("other persona styles use their own completion alerts", () => {
  for (const style of ["professional", "concise"]) {
    const mission = Mission.createMission(
      { goal: "Write a report", allowedTools: ["docs"], personaStyle: style, budgetMinutes: 15 },
      { now: 0 },
    );
    const result = Mission.finalizeMissionAtReview(mission, { now: 1000, reason: "completed_early" });
    assert.equal(result.alert, Mission.completionAlert(style));
    assert.notEqual(result.alert, FRIDAY_FINISHED);
    assert.equal(result.notification.body, result.alert);
  }
});

test("curly apostrophes in natural triggers still resolve the transcript goal", () => {
  const curly = "Hey Prox, you have 30 minutes—build it and let me know when you’re done.";
  const parsed = Mission.parseMissionBrief(curly, { transcript: CAD_TRANSCRIPT });
  assert.equal(parsed.trigger, true);
  assert.equal(parsed.usedTranscript, true);
  assert.match(parsed.goal, /bracket/i);
  assert.equal(parsed.budgetMinutes, 30);
  assert.deepEqual(parsed.allowedTools, ["cad"]);

  const explicit = Mission.parseMissionBrief(
    "Hey Prox, you have 15 minutes—build a landing page for a bakery and let me know when you’re done.",
  );
  assert.equal(explicit.goal, "build a landing page for a bakery");
  assert.deepEqual(explicit.allowedTools, ["web"]);
});

test("blocked mission tools are flagged instead of silently routing to another tool", () => {
  const parsed = Mission.parseMissionBrief("write a project proposal", {
    allowedTools: ["cad", "pptx", "web"],
  });
  assert.deepEqual(parsed.detectedTools, ["docs"]);
  assert.deepEqual(Mission.disallowedMissionTools(parsed), ["docs"]);

  const allowed = Mission.parseMissionBrief("write a project proposal and build a bracket", {
    allowedTools: ["cad", "pptx", "web"],
  });
  assert.deepEqual(Mission.disallowedMissionTools(allowed), []);

  const matched = Mission.parseMissionBrief("write a project proposal", { allowedTools: ["docs", "web"] });
  assert.deepEqual(Mission.disallowedMissionTools(matched), []);
});

test("self-tests reject failure prose and prose-only outputs, then pass with real build evidence", () => {
  function run(tool, goal, text, artifacts = []) {
    const mission = Mission.createMission({ goal, allowedTools: [tool] }, { now: 1000 });
    Mission.recordOutput(mission, { stage: "build", tool, text, artifacts, createdAt: 1100 });
    return Mission.runMissionSelfTest(mission).find((check) => check.tool === tool);
  }

  const cadFailure = run(
    "cad",
    "Build a 3D printable bracket in OpenSCAD",
    "Hello, I could not finish the bracket, sorry about that!",
  );
  assert.equal(cadFailure.passed, false);
  assert.match(cadFailure.detail, /failure/i);
  const cadSource = run(
    "cad",
    "Build a 3D printable bracket in OpenSCAD",
    "```scad\nmodule bracket() { cube([20, 10, 5]); }\n```",
  );
  assert.equal(cadSource.passed, true);

  const webProse = run("web", "Build a landing page", "Here is a nice description of a bakery landing page with warm colors.");
  assert.equal(webProse.passed, false);
  const webHtml = run("web", "Build a landing page", "<!DOCTYPE html><html><body><h1>Bakery</h1></body></html>");
  assert.equal(webHtml.passed, true);

  const pptxProse = run("pptx", "Build a slide deck", "This presentation talks about solar power and why it matters for the future.");
  assert.equal(pptxProse.passed, false);
  const pptxOutline = run(
    "pptx",
    "Build a slide deck",
    "## Slide 1: Solar Power\n- Sunlight is abundant.\n## Slide 2: Benefits\n- Lower bills and cleaner air.",
  );
  assert.equal(pptxOutline.passed, true);

  const codeProse = run("code", "Write a script", "Here are notes about the script you should write for the project.");
  assert.equal(codeProse.passed, false);
  const codeFence = run(
    "code",
    "Write a script",
    "### app.js\n```js\nfunction add(a, b) { return a + b; }\nconsole.log(add(2, 3));\n```",
  );
  assert.equal(codeFence.passed, true);

  const docsFailure = run("docs", "Write a proposal", "Sorry, I could not finish the proposal for you today.");
  assert.equal(docsFailure.passed, false);
});

/* ---- Host contracts ------------------------------------------------------ */

test("desktop shell exposes Voice & Persona settings and Mission Mode controls", () => {
  for (const token of [
    'id="settings-tab-persona"',
    'data-settings-tab="persona"',
    'aria-controls="settings-pane-persona"',
    'Voice &amp; Persona',
    'id="settings-pane-persona"',
    'name="persona-style"',
    'id="persona-style-professional"',
    'id="persona-style-concise"',
    'id="persona-style-friday"',
    'value="professional"',
    'value="concise"',
    'value="friday" checked',
    'id="persona-voice-enabled"',
    'id="persona-preview-button"',
    'id="mission-panel"',
    'id="mission-button"',
    'id="mission-brief"',
    'id="mission-budget"',
    'option value="15"',
    'option value="30" selected',
    'option value="60"',
    'name="mission-tool" value="cad"',
    'name="mission-tool" value="code"',
    'name="mission-tool" value="pptx"',
    'name="mission-tool" value="docs"',
    'name="mission-tool" value="web"',
    'CAD / OpenSCAD',
    'Code / Repo',
    'Slides / PPTX',
    'id="mission-voice-button"',
    'id="mission-start-button"',
    'id="mission-review-gate"',
    'id="mission-approve-button"',
    'id="mission-download-button"',
    'id="mission-stop-button"',
  ]) {
    assert.ok(htmlDesktop.includes(token), token);
  }
  for (const token of [
    'import "../../web/js/mission-mode.js";',
    "const MissionLib = globalThis.ProximaMissionMode;",
    "settingsPanePersona",
    'targets.has(name)',
    'targets.add("persona");',
    "initPersonaSettings();",
    "initMissionMode();",
    "MissionLib.isMissionTrigger(message)",
    "missionController.launchFromTrigger(message)",
    "notifyMissionFinished",
    "sendNotification({ title, body })",
    "speakWithBrowser(window, text)",
    "loadPersonaSettings(missionPersonaStorage(), MissionLib.PERSONA_STORAGE_KEYS.desktop)",
    "savePersonaSettings(",
    "getRecentMissionTranscript",
    'id="mission-panel"',
  ]) {
    assert.ok(jsDesktop.includes(token) || htmlDesktop.includes(token), token);
  }
  assert.ok(cssDesktop.includes(".mission-panel {"));
  assert.ok(cssDesktop.includes(".persona-options {"));
  assert.ok(cssDesktop.includes(".mission-review-gate {"));
});

test("web shell loads the shared Mission Mode module and wires settings, triggers, and loop", () => {
  for (const token of [
    '<script src="/js/mission-mode.js"></script>',
    '<script src="/js/project-spaces.js"></script>\n<script src="/js/mission-mode.js"></script>',
    'id="settings-tab-persona"',
    'data-settings-tab="persona"',
    'aria-controls="settings-panel-persona"',
    'Voice &amp; Persona',
    'id="settings-panel-persona"',
    'name="persona-style"',
    'id="persona-style-professional"',
    'id="persona-style-concise"',
    'id="persona-style-friday"',
    'id="persona-voice-enabled"',
    'id="persona-preview-button"',
    'id="mission-panel"',
    'id="mission-button"',
    'id="mission-brief"',
    'id="mission-budget"',
    'name="mission-tool" value="cad"',
    'name="mission-tool" value="code"',
    'name="mission-tool" value="pptx"',
    'name="mission-tool" value="docs"',
    'name="mission-tool" value="web"',
    'id="mission-voice-button"',
    'id="mission-review-gate"',
    'id="mission-approve-button"',
    'id="mission-download-button"',
  ]) {
    assert.ok(htmlWeb.includes(token), token);
  }
  for (const token of [
    "var MissionLib = window.ProximaMissionMode || null;",
    "var settingsPanels = ['general', 'appearance', 'persona', 'templates', 'memory', 'local', 'system'];",
    "if (tab === 'persona' && typeof syncPersonaSettings === 'function') syncPersonaSettings();",
    "missionController.launchFromTrigger(text)",
    "MissionLib.isMissionTrigger(text)",
    "function initPersonaSettings()",
    "function syncPersonaSettings()",
    "function initMissionMode()",
    "function getRecentMissionTranscript()",
    "function notifyMissionReady(payload)",
    "function prepareMissionNotifications()",
    "MissionLib.speakWithBrowser(window, text)",
    "initPersonaSettings();\n  initMissionMode();",
    "personaStorageKey: MissionLib.PERSONA_STORAGE_KEYS.web",
    "notify: notifyMissionReady",
    "speak: speakMissionText",
  ]) {
    assert.ok(htmlWeb.includes(token), token);
  }
  assert.ok(swWeb.includes("'/js/mission-mode.js'"));
});

test("shared module source carries the exact UX copy and safety contracts", () => {
  for (const token of [
    "I'm finished, boss—ready for your review.",
    "Yes, boss.",
    "On it—I'll notify you when it's ready for review.",
    "Working on it.",
    "Done—take a look.",
    "Break down spec",
    "Draft & build artifacts",
    "Self-test/compile",
    "Fix errors",
    "Pause at Review Gate",
    "proxima.desktop.persona",
    "proxima-persona",
    "time_budget_90_percent",
    "Review Gate",
  ]) {
    assert.ok(moduleSource.includes(token), token);
  }
  assert.ok(!/\beval\s*\(/.test(moduleSource));
  assert.ok(!/innerHTML\s*=/.test(moduleSource));
});
