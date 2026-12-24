import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "../../web/js/context-buffer.js";

const C = globalThis.ProximaContextBuffer;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");

test("shared buffer module exposes the documented surface", () => {
  assert.ok(C);
  for (const name of [
    "createRollingBuffer",
    "createContextEngine",
    "summarizeTranscript",
    "isCatchTrigger",
    "findCatchTrigger",
    "parseEstimatedTime",
    "formatEstimatedTime",
    "buildMissionCommand",
    "initContextBufferPanel",
  ]) {
    assert.equal(typeof C[name], "function", name);
  }
  assert.equal(C.BUFFER_WINDOW_MS, 90000);
  assert.equal(C.BUFFER_WINDOW_SECONDS, 90);
});

test("rolling RAM buffer keeps only the last 90 seconds", () => {
  const buffer = C.createRollingBuffer({ now: () => 0 });
  buffer.push("zero seconds", 0);
  buffer.push("thirty seconds", 30000);
  buffer.push("sixty seconds", 60000);
  buffer.push("eighty-nine seconds", 89000);

  assert.deepEqual(
    buffer.snapshot(90000).map((entry) => entry.text),
    ["zero seconds", "thirty seconds", "sixty seconds", "eighty-nine seconds"]
  );
  assert.deepEqual(
    buffer.snapshot(90001).map((entry) => entry.text),
    ["thirty seconds", "sixty seconds", "eighty-nine seconds"]
  );
  assert.deepEqual(
    buffer.snapshot(120000).map((entry) => entry.text),
    ["thirty seconds", "sixty seconds", "eighty-nine seconds"]
  );
  assert.deepEqual(buffer.snapshot(150000).map((entry) => entry.text), ["sixty seconds", "eighty-nine seconds"]);
  assert.deepEqual(buffer.snapshot(200000), []);

  buffer.push("fresh", 200001);
  buffer.push("newer", 200002);
  assert.deepEqual(buffer.snapshot(200002).map((entry) => entry.text), ["fresh", "newer"]);
  assert.equal(buffer.purge(), 2);
  assert.equal(buffer.size(200002), 0);
});

test("buffer snapshots are copies and never leak mutable entries", () => {
  const buffer = C.createRollingBuffer({ now: () => 1000 });
  const pushed = buffer.push("hold this", 1000);
  pushed.text = "mutated";
  assert.equal(buffer.snapshot(1000)[0].text, "hold this");
  const snapshot = buffer.snapshot(1000);
  snapshot[0].text = "mutated again";
  assert.equal(buffer.snapshot(1000)[0].text, "hold this");
});

test("rolling buffer enforces entry and character caps", () => {
  const buffer = C.createRollingBuffer({ windowMs: 90000, maxEntries: 3, maxChars: 20 });
  buffer.push("aaaa", 1);
  buffer.push("bbbb", 2);
  buffer.push("cccc", 3);
  buffer.push("dddd", 4);
  assert.deepEqual(buffer.snapshot(4).map((entry) => entry.text), ["bbbb", "cccc", "dddd"]);
  const charBuffer = C.createRollingBuffer({ windowMs: 90000, maxChars: 10 });
  charBuffer.push("123456", 1);
  charBuffer.push("abcdef", 2);
  assert.deepEqual(charBuffer.snapshot(2).map((entry) => entry.text), ["abcdef"]);
});

test("trigger detection matches both required wake phrases and common variants", () => {
  for (const phrase of [
    "Hey Prox, did you catch that?",
    "Hey Prox, you catch that?",
    "hey prox did you catch that",
    "Hey, Prox, catch that!",
    "Hey Prox, did you get that?",
    "\u2018Hey Prox, did you catch that?\u2019",
    "Hey Prox, did you grab that?",
  ]) {
    assert.equal(C.isCatchTrigger(phrase), true, phrase);
    const found = C.findCatchTrigger(phrase);
    assert.ok(found);
    assert.equal(found.matched, true);
  }
  for (const phrase of [
    "Hey Proxima, did you catch that?",
    "Hey Prox, build a bracket.",
    "Did you catch that?",
    "We need a bracket.",
    "",
  ]) {
    assert.equal(C.isCatchTrigger(phrase), false, phrase);
  }
});

test("trigger split keeps speech before and after the wake phrase", () => {
  const split = C.splitCatchTrigger("We need a wall bracket. Hey Prox, did you catch that? Use PETG.");
  assert.equal(split.triggered, true);
  assert.equal(split.before, "We need a wall bracket");
  assert.equal(split.after, "Use PETG");
});

test("disabled engine ignores speech and stores nothing", () => {
  const engine = C.createContextEngine({ now: () => 1000, timer: false, setInterval: null });
  const ignored = engine.pushTranscript("This must never be stored.", 1000);
  assert.equal(ignored.ignored, true);
  assert.equal(engine.getSnapshot(1000).length, 0);
  assert.equal(engine.getActiveBrief(), null);

  engine.enable();
  engine.disable();
  engine.pushTranscript("This must also never be stored.", 2000);
  assert.equal(engine.getSnapshot(2000).length, 0);
  engine.destroy();
});

test("engine keeps speech in the window, triggers locally, and consumes captured entries", () => {
  let now = 1000;
  let latest = null;
  const engine = C.createContextEngine({
    now: () => now,
    setInterval: null,
    onTrigger: (result) => { latest = result; },
  });
  engine.enable();
  engine.pushTranscript("Hey Prox", now);
  assert.equal(engine.getSnapshot(now).length, 1);
  engine.pushTranscript("We need a wall-mount bracket for the robot arm by Friday.", now);
  now = 4000;
  engine.pushTranscript("It has to hold about 2 kg, fit inside a 120 mm by 80 mm space, and use PETG.", now);
  now = 7000;
  engine.pushTranscript("Keep the weight under 150 grams and add four M4 screw holes.", now);
  now = 10000;
  engine.pushTranscript("You have 20 minutes to build it.", now);
  now = 16000;
  assert.equal(engine.getSnapshot(now).length, 5);

  const result = engine.pushTranscript("Hey Prox, did you catch that?", now);
  assert.equal(result.triggered, true);
  assert.ok(latest);
  assert.equal(latest.brief.goal, "Wall-mount bracket for the robot arm");
  assert.ok(latest.brief.constraints.includes("Hold about 2 kg"));
  assert.ok(latest.brief.constraints.includes("Use PETG"));
  assert.ok(latest.brief.specs.includes("120 mm by 80 mm"));
  assert.ok(latest.brief.specs.includes("four M4 screw holes"));
  assert.equal(latest.brief.estimatedTime.minutes, 20);
  assert.equal(latest.brief.estimatedTime.label, "20 minutes");
  assert.equal(latest.brief.estimatedTime.explicit, true);
  assert.equal(latest.brief.fields.goal, "Wall-mount bracket for the robot arm");
  assert.match(result.brief.fields.constraints, /Deliver by Friday/);
  assert.match(result.brief.fields.specs, /150 grams/);

  assert.equal(engine.getSnapshot(now).length, 0);
  assert.equal(engine.getState().briefOpen, true);
  assert.equal(engine.getState().entryCount, 0);
  assert.equal(engine.getActiveBrief().goal, "Wall-mount bracket for the robot arm");

  engine.discardBrief();
  assert.equal(engine.getActiveBrief(), null);
  assert.equal(engine.getState().briefOpen, false);
  engine.destroy();
});

test("engine handles the 'Hey Prox' / 'you catch that?' split across two transcripts", () => {
  let now = 5000;
  let latest = null;
  const engine = C.createContextEngine({ now: () => now, setInterval: null, onTrigger: (result) => { latest = result; } });
  engine.enable();
  engine.pushTranscript("We need a launch plan for the new robotics kit by Friday.", now);
  now = 8000;
  engine.pushTranscript("Keep it to three slides and focus on schools and clubs.", now);
  now = 9000;
  engine.pushTranscript("Hey Prox", now);
  now = 11000;
  const result = engine.pushTranscript("you catch that?", now);
  assert.equal(result.triggered, true);
  assert.ok(latest);
  assert.equal(latest.brief.goal, "Launch plan for the new robotics kit");
  assert.ok(latest.brief.constraints.includes("Keep it to three slides"));
  assert.ok(latest.brief.constraints.includes("Focus on schools and clubs"));
  assert.ok(latest.brief.specs.includes("three slides"));
  assert.equal(engine.getSnapshot(now).length, 0);
  engine.destroy();
});

test("trigger accepts an explicit trailing request without prior speech", () => {
  let now = 2000;
  let latest = null;
  const engine = C.createContextEngine({ now: () => now, setInterval: null, onTrigger: (result) => { latest = result; } });
  engine.enable();
  const result = engine.pushTranscript("Hey Prox, you catch that? Build a camera mount with M4 screws and 4 holes. We have 15 minutes.", now);
  assert.equal(result.triggered, true);
  assert.equal(latest.brief.goal, "Build a camera mount with M4 screws and 4 holes");
  assert.ok(latest.brief.specs.includes("M4"));
  assert.ok(latest.brief.specs.includes("4 holes"));
  assert.equal(latest.brief.estimatedTime.minutes, 15);
  assert.equal(latest.explicitRequest, "Build a camera mount with M4 screws and 4 holes. We have 15 minutes");
  engine.destroy();
});

test("trigger keeps speech spoken before the wake phrase in the same transcript", () => {
  let latest = null;
  const engine = C.createContextEngine({ now: () => 3000, setInterval: null, onTrigger: (result) => { latest = result; } });
  engine.enable();
  engine.pushTranscript("We need a sensor enclosure. Must fit inside a 60 x 40 mm space. Hey Prox, did you catch that?", 3000);
  assert.equal(latest.brief.goal, "Sensor enclosure");
  assert.ok(latest.brief.specs.includes("60 x 40 mm"));
  assert.ok(latest.brief.constraints.some((item) => /60 x 40 mm/.test(item)));
  engine.destroy();
});

test("speech older than 90 seconds does not reach the brief", () => {
  let now = 0;
  let latest = null;
  const engine = C.createContextEngine({ now: () => now, setInterval: null, windowMs: 90000, onTrigger: (result) => { latest = result; } });
  engine.enable();
  engine.pushTranscript("Old task: build a rocket.", 0);
  engine.pushTranscript("We need to build a wall bracket.", 100000);
  now = 100001;
  engine.pushTranscript("Hey Prox, did you catch that?", now);
  assert.ok(latest);
  assert.equal(latest.brief.goal, "Build a wall bracket");
  assert.equal(latest.entries.map((entry) => entry.text).join(" ").includes("rocket"), false);
  engine.destroy();
});

test("turning the buffer off immediately purges RAM and the active brief", () => {
  let now = 1000;
  const engine = C.createContextEngine({ now: () => now, setInterval: null });
  engine.enable();
  engine.pushTranscript("We need a camera mount.", now);
  now = 2000;
  engine.pushTranscript("Hey Prox, you catch that?", now);
  assert.equal(engine.getState().briefOpen, true);
  engine.setEnabled(false);
  assert.deepEqual(engine.getSnapshot(now), []);
  assert.equal(engine.getActiveBrief(), null);
  assert.equal(engine.getState().entryCount, 0);
  assert.equal(engine.getState().briefOpen, false);
  engine.destroy();
});

test("timer trims old entries even without new speech or a read", () => {
  let now = 0;
  let tick = null;
  const cleared = [];
  const removed = [];
  const engine = C.createContextEngine({
    now: () => now,
    setInterval: (fn) => { tick = fn; return { unref() {} }; },
    clearInterval: (handle) => { cleared.push(handle); },
    trimIntervalMs: 1000,
    onBufferChange: (stats) => removed.push(stats.count),
  });
  engine.enable();
  engine.pushTranscript("first", 0);
  now = 60000;
  engine.pushTranscript("second", now);
  assert.equal(engine.getSnapshot(now).length, 2);
  now = 91000;
  assert.equal(typeof tick, "function");
  removed.length = 0;
  tick();
  assert.deepEqual(removed, [1]);
  assert.deepEqual(engine.getSnapshot(now).map((entry) => entry.text), ["second"]);
  engine.destroy();
  assert.equal(cleared.length, 1);
});

test("destroy and purge release all memory and stop the timer", () => {
  let cleared = 0;
  const engine = C.createContextEngine({
    now: () => 1000,
    setInterval: () => ({ unref() {} }),
    clearInterval: () => { cleared += 1; },
  });
  engine.enable();
  engine.pushTranscript("Hold in RAM only.", 1000);
  assert.equal(engine.purge("test"), 1);
  assert.equal(engine.getState().charCount, 0);
  engine.pushTranscript("Hold again.", 1000);
  engine.destroy();
  assert.equal(engine.isEnabled(), false);
  assert.equal(engine.getState().entryCount, 0);
  assert.equal(cleared, 1);
});

test("summarizer extracts goal, constraints, dimensions, specs, and explicit time", () => {
  const brief = C.summarizeTranscript(
    "Okay team, we need a wall-mount bracket for the robot arm by Friday. " +
    "It has to hold about 2 kg, fit inside a 120 mm by 80 mm space, and use PETG. " +
    "Keep the weight under 150 grams and add four M4 screw holes. You have 20 minutes to build it."
  );
  assert.equal(brief.goal, "Wall-mount bracket for the robot arm");
  assert.ok(brief.constraints.includes("Deliver by Friday"));
  assert.ok(brief.constraints.includes("Hold about 2 kg"));
  assert.ok(brief.constraints.includes("Fit inside a 120 mm by 80 mm space"));
  assert.ok(brief.constraints.includes("Use PETG"));
  assert.ok(brief.constraints.includes("Keep the weight under 150 grams"));
  assert.ok(brief.constraints.includes("Add four M4 screw holes"));
  assert.deepEqual(brief.specs, ["2 kg", "120 mm by 80 mm", "PETG", "150 grams", "four M4 screw holes"]);
  assert.equal(brief.estimatedTime.minutes, 20);
  assert.equal(brief.estimatedTime.label, "20 minutes");
  assert.equal(brief.estimatedTime.explicit, true);
  assert.equal(brief.deadline, "by Friday");
  assert.equal(brief.isEmpty, false);
  assert.match(C.buildMissionCommand(brief), /^\/mission 20m Wall-mount bracket for the robot arm\nConstraints: .*Hold about 2 kg/);
  assert.match(C.buildMissionCommand(brief), /Dimensions\/specs: .*120 mm by 80 mm/);
});

test("summarizer handles launch-plan and non-hardware examples locally", () => {
  const brief = C.summarizeTranscript(
    "Hey Prox, did you catch that? We need a launch plan for the new robotics kit by Friday. " +
    "Keep it to three slides and focus on schools and clubs."
  );
  assert.equal(brief.goal, "Launch plan for the new robotics kit");
  assert.ok(brief.constraints.includes("Deliver by Friday"));
  assert.ok(brief.constraints.includes("Keep it to three slides"));
  assert.ok(brief.constraints.includes("Focus on schools and clubs"));
  assert.deepEqual(brief.specs, ["three slides"]);
  assert.equal(brief.estimatedTime.minutes, 30);
  assert.equal(brief.estimatedTime.explicit, false);
  assert.equal(brief.estimatedTime.label, "30 minutes (estimated)");
  assert.equal(brief.fields.estimatedTime, "30 minutes (estimated)");

  const timeFirst = C.summarizeTranscript("We've got 15 minutes to design a camera mount. Use M4 screws and 4 holes.");
  assert.equal(timeFirst.goal, "Design a camera mount");
  assert.equal(timeFirst.estimatedTime.minutes, 15);
  assert.equal(timeFirst.estimatedTime.explicit, true);
  assert.ok(timeFirst.specs.includes("M4"));
  assert.ok(timeFirst.specs.includes("4 holes"));

  const empty = C.summarizeTranscript("");
  assert.equal(empty.goal, "");
  assert.deepEqual(empty.constraints, []);
  assert.deepEqual(empty.specs, []);
  assert.equal(empty.isEmpty, true);
  assert.equal(empty.estimatedTime.minutes, 30);
});

test("estimated time parser handles explicit budgets and ignores non-budget durations", () => {
  const cases = [
    ["20 minutes", 20],
    ["we have 45 mins", 45],
    ["30m", 30],
    ["half an hour", 30],
    ["an hour", 60],
    ["one hour", 60],
    ["2 hours", 120],
    ["1.5 hours", 90],
    ["you've got 25 minutes", 25],
    ["finish it in 40 minutes", 40],
    ["twenty minutes", 20],
  ];
  for (const [text, minutes] of cases) {
    const parsed = C.parseEstimatedTime(text);
    assert.equal(parsed.explicit, true, text);
    assert.equal(parsed.minutes, minutes, text);
    assert.equal(parsed.label, C.formatEstimatedTime(minutes), text);
  }
  for (const text of ["no time given", "every 5 minutes", "temperature 20 degrees", ""]) {
    const parsed = C.parseEstimatedTime(text);
    assert.equal(parsed.explicit, false, text);
    assert.equal(parsed.minutes, null, text);
    assert.equal(parsed.label, "", text);
  }
  assert.equal(C.formatEstimatedTime(1), "1 minute");
  assert.equal(C.formatEstimatedTime(60), "1 hour");
  assert.equal(C.formatEstimatedTime(90), "1 hour 30 minutes");
  assert.equal(C.formatEstimatedTime(120), "2 hours");
});

test("time parser combines hour/minute phrases and ignores metre measurements", () => {
  for (const [text, minutes] of [
    ["We have 1 hour and 30 minutes.", 90],
    ["We have an hour and a half.", 90],
    ["one and a half hours", 90],
    ["2 hours and 15 minutes", 135],
  ]) {
    const parsed = C.parseEstimatedTime(text);
    assert.equal(parsed.explicit, true, text);
    assert.equal(parsed.minutes, minutes, text);
  }
  const bracket = C.summarizeTranscript("The bracket must be under 2m tall. You have 45 minutes.");
  assert.equal(bracket.estimatedTime.minutes, 45);
  assert.equal(bracket.estimatedTime.explicit, true);
  assert.equal(C.parseEstimatedTime("The bracket must be under 2m tall.").explicit, false);
  const half = C.summarizeTranscript("We have an hour and a half to design a camera mount.");
  assert.equal(half.goal, "Design a camera mount");
  assert.equal(half.estimatedTime.minutes, 90);
});

test("summarizer avoids goal-sentence constraint duplication and keeps 3-axis specs", () => {
  const brief = C.summarizeTranscript("We need to build a wall-mount bracket for the robot arm by Friday. We have 45 minutes.");
  assert.equal(brief.goal, "Build a wall-mount bracket for the robot arm");
  assert.ok(brief.constraints.some((item) => /Deliver by Friday/.test(item)));
  assert.equal(brief.constraints.some((item) => /We need to build/i.test(item)), false);

  const dimensions = C.summarizeTranscript("We need a sensor mount. The enclosure must fit 100mm x 50mm x 25mm. Use PETG.");
  assert.ok(dimensions.specs.includes("100mm x 50mm x 25mm"));
  assert.equal(dimensions.specs.includes("25mm"), false);
});

test("split trigger keeps speech before 'Hey Prox' in the same entry", () => {
  let now = 5000;
  let latest = null;
  const engine = C.createContextEngine({ now: () => now, setInterval: null, onTrigger: (result) => { latest = result; } });
  engine.enable();
  engine.pushTranscript("We need a bracket for the robot arm, Hey Prox", now);
  assert.equal(engine.getSnapshot(now).length, 1);
  now = 7000;
  const result = engine.pushTranscript("did you catch that?", now);
  assert.equal(result.triggered, true);
  assert.ok(latest);
  assert.ok(latest.transcript.includes("We need a bracket for the robot arm"));
  assert.equal(latest.brief.goal, "Bracket for the robot arm");
  assert.equal(engine.getSnapshot(now).length, 0);
  engine.destroy();
});

test("edited brief fields build the mission command and keep 1..12 hour bounds", () => {
  const edited = C.briefFromFields({
    goal: "Build a camera mount",
    constraints: "Use PETG; Keep weight under 80 grams",
    specs: "M4; 60 x 40 mm",
    minutes: 999,
  });
  assert.equal(edited.goal, "Build a camera mount");
  assert.deepEqual(edited.constraints, ["Use PETG", "Keep weight under 80 grams"]);
  assert.deepEqual(edited.specs, ["M4", "60 x 40 mm"]);
  assert.equal(edited.estimatedMinutes, 720);
  assert.equal(edited.estimatedTime.label, "12 hours");
  const command = C.buildMissionCommand(edited, 30);
  assert.equal(
    command,
    "/mission 30m Build a camera mount\nConstraints: Use PETG; Keep weight under 80 grams\nDimensions/specs: M4; 60 x 40 mm"
  );
  assert.equal(C.buildMissionCommand({ goal: "" }), "");
  assert.equal(C.clampBudget(0), null);
  assert.equal(C.clampBudget("bad"), null);
});

test("buffer module contains no disk, storage, or network calls", () => {
  const source = fs.readFileSync(path.join(ROOT, "web/js/context-buffer.js"), "utf8");
  for (const token of [
    "fetch(",
    "XMLHttpRequest",
    "WebSocket",
    "sendBeacon",
    "localStorage",
    "sessionStorage",
    "indexedDB",
    "document.cookie",
    "writeFile",
    "readTextFile",
    "invoke(",
    "innerHTML",
    "eval(",
  ]) {
    assert.equal(source.includes(token), false, `unexpected token: ${token}`);
  }
  assert.match(source, /BUFFER_WINDOW_MS = 90 \* 1000/);
  assert.match(source, /TRIGGER_PHRASES/);
});
