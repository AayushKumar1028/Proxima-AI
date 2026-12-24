import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const Mission = require("../../web/js/mission-mode.js");
const Review = require("../../web/js/mission-review.js");

const htmlDesktop = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const htmlWeb = readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");
const cssDesktop = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const jsDesktop = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const swWeb = readFileSync(new URL("../../web/sw.js", import.meta.url), "utf8");
const moduleSource = readFileSync(new URL("../../web/js/mission-review.js", import.meta.url), "utf8");
const missionSource = readFileSync(new URL("../../web/js/mission-mode.js", import.meta.url), "utf8");
const rustSource = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
const serverSource = readFileSync(new URL("../../backend/server.py", import.meta.url), "utf8");
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const NOW = 1_760_000_000_000;

function sampleMission(extra = {}) {
  return {
    id: "mission-review-test",
    goal: "Build a wall bracket and launch page",
    spec: "Wall bracket in OpenSCAD plus launch page",
    budgetMinutes: 30,
    allowedTools: ["cad", "code", "pptx", "web"],
    status: "awaiting_review",
    startedAt: NOW,
    finishedAt: NOW + 5 * 60 * 1000,
    elapsedMs: 5 * 60 * 1000,
    outputs: [],
    artifacts: [],
    logs: [],
    timeline: [],
    testResults: [],
    testHistory: [],
    unresolvedIssues: [],
    ...extra,
  };
}

test("destructive command detection covers shell, git, database, and PowerShell hazards", () => {
  for (const command of [
    "rm -rf build",
    "rm -r ./dist",
    "rm -f old.txt",
    "del /s /q old-files",
    "del old.txt",
    "erase old.txt",
    "rmdir /s /q temp",
    "Remove-Item old.txt",
    "Remove-Item -Recurse -Force .\\cache",
    "find . -name '*.tmp' -delete",
    "git reset --hard HEAD~2",
    "git clean -fd",
    "git checkout -- .",
    "git restore .",
    "git push origin main --force",
    "terraform destroy -auto-approve",
    "chmod -R 755 ./dist",
    "kill -9 1234",
    "DROP TABLE users;",
    "format C:",
    "mkfs.ext4 /dev/sda1",
    "dd if=/dev/zero of=/dev/sda",
    "dd of=/dev/sda",
    "shutdown -h now",
  ]) {
    assert.equal(Mission.isDestructiveCommand(command), true, command);
  }
  for (const benign of ["format the report nicely", "remove duplicate rows", "update the wall bracket", "git push origin main"]) {
    assert.equal(Mission.isDestructiveCommand(benign), false, benign);
  }
});

test("destructive confirmation is not cached for a later mission step", () => {
  assert.ok(!missionSource.includes("confirmedDestructive"));
});

test("missions record a structured timeline and revision metadata", () => {
  const mission = Mission.createMission({
    goal: "Design a bracket",
    allowedTools: ["cad"],
    revisionOf: "mission-old",
    revisionNotes: "Make it 4 mm thicker",
  }, { now: NOW });
  assert.equal(mission.revisionOf, "mission-old");
  assert.equal(mission.revisionNotes, "Make it 4 mm thicker");
  assert.equal(mission.timeline.length, 1);
  assert.equal(mission.timeline[0].kind, "mission");
  Mission.addTimelineEvent(mission, { kind: "command", label: "Command run", detail: "/cad", command: "/cad" });
  assert.equal(mission.timeline.length, 2);
  assert.equal(mission.timeline[1].command, "/cad");
});

test("buildRevisionRequest keeps goal, budget, and tools and appends reviewer notes", () => {
  const mission = Mission.createMission({ goal: "Design a bracket", budgetMinutes: 15, allowedTools: ["cad", "code"] }, { now: NOW });
  const request = Mission.buildRevisionRequest(mission, "Add two screw holes and make it thicker");
  assert.equal(request.goal, "Design a bracket");
  assert.equal(request.budgetMinutes, 15);
  assert.deepEqual(request.allowedTools, ["cad", "code"]);
  assert.equal(request.revisionOf, mission.id);
  assert.equal(request.safetyLevel, mission.safetyLevel);
  assert.match(request.spec, /Revision notes from reviewer/);
  assert.match(request.spec, /two screw holes/);
  assert.equal(Mission.buildRevisionRequest(mission, "   "), null);
  const reviewRequest = Review.buildRevisionRequest(mission, "Round the corners");
  assert.equal(reviewRequest.budgetMinutes, 15);
  assert.equal(reviewRequest.safetyLevel, mission.safetyLevel);
  assert.match(reviewRequest.spec, /Round the corners/);
});

test("revertMission clears generated outputs and refuses running missions", () => {
  const mission = sampleMission({
    artifacts: [{ name: "bracket.stl", url: "/a/0" }],
    outputs: [{ tool: "cad", text: "ok", artifacts: [{ name: "bracket.stl" }], jobId: "job-revert-1" }],
    package: { status: "awaiting_review", reviewGate: { status: "awaiting_review" } },
  });
  Mission.revertMission(mission, { now: NOW + 99 });
  assert.equal(mission.status, "reverted");
  assert.equal(mission.reverted, true);
  assert.equal(mission.revertedAt, NOW + 99);
  assert.deepEqual(mission.artifacts, []);
  assert.deepEqual(mission.outputs, []);
  assert.equal(mission.package.status, "reverted");
  assert.equal(mission.package.reviewGate.status, "reverted");
  assert.equal(mission.timeline.at(-1).kind, "review");
  assert.deepEqual(mission.revertedJobIds, ["job-revert-1"]);

  const running = sampleMission({ status: "running", artifacts: [{ name: "a.stl" }] });
  Mission.revertMission(running);
  assert.equal(running.status, "running");
  assert.equal(running.artifacts.length, 1);
});

test("review model classifies STL, PPTX, website, and code built items", () => {
  const mission = sampleMission({
    outputs: [
      {
        tool: "cad", stage: "build", text: "Compiled bracket.stl with 12 triangles.\nWarning: thin wall near the screw hole.",
        artifacts: [{ name: "bracket.stl", mime: "model/stl", size: 1200, url: "/api/chat/job/artifacts/0" }],
      },
      {
        tool: "pptx", stage: "build", text: "Built a 2-slide deck.\n## Launch Plan\nShip the page.\n## Measurements\nWidth 45 mm.",
        artifacts: [{ name: "deck.pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", size: 4500, url: "/api/chat/job/artifacts/1" }],
      },
      {
        tool: "web", stage: "build", text: "<!doctype html><html><body><h1>Launch</h1></body></html>",
        artifacts: [{ name: "index.html", mime: "text/html", size: 80, url: "/api/chat/job/artifacts/2" }],
      },
      {
        tool: "code", stage: "build", text: "### src/app.py\n```python\nprint('hello from app')\n```",
        artifacts: [{ name: "app.py", mime: "text/x-python", size: 40, url: "/api/chat/job/artifacts/3" }],
      },
    ],
    artifacts: [
      { name: "bracket.stl", mime: "model/stl", size: 1200, url: "/api/chat/job/artifacts/0", tool: "cad" },
      { name: "deck.pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", size: 4500, url: "/api/chat/job/artifacts/1", tool: "pptx" },
      { name: "index.html", mime: "text/html", size: 80, url: "/api/chat/job/artifacts/2", tool: "web" },
      { name: "app.py", mime: "text/x-python", size: 40, url: "/api/chat/job/artifacts/3", tool: "code" },
    ],
  });
  const model = Review.buildReviewModel(mission);
  assert.deepEqual(model.built.map((item) => item.kind), ["stl", "pptx", "web", "code"]);
  assert.equal(model.built[0].previewLabel, "Open 3D preview");
  assert.equal(model.built[0].name, "bracket.stl");
  assert.equal(model.built[1].slides.length, 2);
  assert.match(model.built[1].slides[0].title, /Launch Plan/);
  assert.equal(model.built[2].kindLabel, "Generated website");
  assert.equal(model.built[3].kindLabel, "Code file");
  assert.match(model.built[3].code, /print\('hello from app'\)/);
});

test("review model builds synthetic websites, fenced code files, and decks from text", () => {
  const mission = sampleMission({
    outputs: [
      { tool: "web", stage: "build", text: "<!doctype html><html><body><main><h1>Hello</h1></main></body></html>", artifacts: [] },
      { tool: "code", stage: "build", text: "### src/server.js\n```javascript\nconst http = require('http');\n```", artifacts: [] },
      { tool: "pptx", stage: "build", text: "Slide 1: Intro\nHello world.\nSlide 2: Next\nDo the thing.", artifacts: [] },
    ],
  });
  const model = Review.buildReviewModel(mission);
  assert.equal(model.built.length, 3);
  assert.equal(model.built[0].kind, "web");
  assert.match(model.built[0].code, /Hello/);
  assert.equal(model.built[1].kind, "code");
  assert.equal(model.built[1].name, "src/server.js");
  assert.match(model.built[1].code, /require\('http'\)/);
  assert.equal(model.built[2].kind, "pptx");
  assert.equal(model.built[2].slides.length, 2);
});

test("open warnings surface printability warnings, failed checks, and unresolved issues", () => {
  const mission = sampleMission({
    outputs: [
      { tool: "cad", stage: "build", text: "Compiled bracket.stl.\nWarning: thin wall 0.6 mm near the hole.\nNo printability warnings for the base.", artifacts: [] },
    ],
    unresolvedIssues: ["Wall thickness: below minimum 0.8 mm"],
    testResults: [{ tool: "cad", name: "CAD self-test", passed: false, detail: "OpenSCAD compile failed." }],
  });
  const model = Review.buildReviewModel(mission);
  const labels = model.openWarnings.map((item) => item.label);
  assert.ok(labels.includes("OpenSCAD printability warning"));
  assert.ok(labels.includes("Failed check"));
  assert.ok(labels.includes("Open issue"));
  assert.ok(model.openWarnings.some((item) => /thin wall 0\.6/.test(item.detail)));
  assert.ok(!model.openWarnings.some((item) => /No printability warnings/.test(item.detail)));
  assert.equal(model.openWarnings.filter((item) => item.type === "failed-test").length, 1);
  assert.equal(model.openWarnings.filter((item) => item.type === "open-issue").length, 1);
});

test("OpenSCAD source without a compiled STL adds a printability warning", () => {
  const mission = sampleMission({
    artifacts: [{ name: "bracket.scad", mime: "text/plain", url: "/a/0", tool: "cad" }],
    plan: { targets: ["cad"] },
    outputs: [{ tool: "cad", text: "module bracket() { cube([40, 20, 4]); }", artifacts: [{ name: "bracket.scad" }] }],
  });
  const model = Review.buildReviewModel(mission);
  assert.ok(model.openWarnings.some((item) => item.type === "printability" && /no compiled STL/.test(item.detail)));
});

test("fixed errors show self-test recoveries and build errors that repair", () => {
  const mission = sampleMission({
    fixAttempts: 1,
    outputs: [
      { tool: "cad", stage: "build", text: "", artifacts: [], error: "OpenSCAD compile failed: syntax error" },
      { tool: "cad", stage: "fix", text: "Compiled bracket.stl with 12 triangles.", artifacts: [{ name: "bracket.stl" }] },
    ],
    testResults: [{ tool: "cad", name: "CAD self-test / compile", passed: true, detail: "STL artifact is ready." }],
    testHistory: [
      { round: 0, checks: [{ name: "CAD self-test / compile", passed: false, detail: "No output." }] },
      { round: 1, checks: [{ name: "CAD self-test / compile", passed: true, detail: "STL artifact is ready." }] },
    ],
  });
  const model = Review.buildReviewModel(mission);
  assert.ok(model.errorsFixed.some((item) => /Fixed: CAD self-test/.test(item.label)));
  assert.ok(model.errorsFixed.some((item) => item.label === "Build error resolved" && /syntax error/.test(item.detail)));
});

test("synthetic outputs add file events for code fences, websites, and decks", () => {
  const mission = Mission.createMission({ goal: "Build a helper and site", allowedTools: ["code", "web", "pptx"] }, { now: NOW });
  Mission.recordOutput(mission, {
    tool: "code", stage: "build", text: "### src/app.py\n```python\ndef add(a, b):\n    return a + b\n```", artifacts: [], createdAt: NOW + 1000,
  });
  Mission.recordOutput(mission, {
    tool: "web", stage: "build", text: "<!doctype html><html><body><h1>Hello</h1></body></html>", artifacts: [], createdAt: NOW + 2000,
  });
  Mission.recordOutput(mission, {
    tool: "pptx", stage: "build", text: "Slide 1: Intro\nHello\nSlide 2: Next\nDo it", artifacts: [], createdAt: NOW + 3000,
  });
  const labels = Review.buildReviewModel(mission).timeline.map((event) => event.label);
  assert.ok(labels.includes("Created src/app.py"));
  assert.ok(labels.includes("Created index.html"));
  assert.ok(labels.includes("Created mission-deck.pptx"));
});

test("warnings come from the latest successful output per tool and ignore negations", () => {
  const mission = sampleMission({
    outputs: [
      { tool: "cad", stage: "build", text: "Compiled bracket.stl.\nWarning: thin wall 0.6 mm near the hole.", artifacts: [], createdAt: NOW + 1000 },
      { tool: "cad", stage: "fix", text: "Compiled bracket.stl. No printability warnings. Wall 1.2 mm.", artifacts: [], createdAt: NOW + 2000 },
    ],
  });
  const model = Review.buildReviewModel(mission);
  assert.equal(model.openWarnings.length, 0, model.openWarnings);
});

test("artifact code preview matches the fence by file name, not the first fence", () => {
  const mission = sampleMission({
    outputs: [{
      tool: "code", stage: "build",
      text: "### README.md\n```markdown\n# Project docs and setup instructions.\n```\n### app.py\n```python\ndef add(a, b):\n    return a + b\n```",
      artifacts: [{ name: "app.py", url: "/api/chat/job/artifacts/0" }],
      createdAt: NOW + 1000,
    }],
    artifacts: [{ name: "app.py", mime: "text/x-python", url: "/api/chat/job/artifacts/0", tool: "code" }],
  });
  const model = Review.buildReviewModel(mission);
  const app = model.built.find((item) => item.name === "app.py");
  assert.ok(app);
  assert.match(app.code, /def add\(a, b\)/);
  assert.doesNotMatch(app.code, /Project docs/);
});

test("timeline includes commands, files, tests, safety gates, and review open", () => {
  const mission = Mission.createMission({ goal: "Build a bracket", allowedTools: ["cad"], budgetMinutes: 30 }, { now: NOW });
  mission.outputs = [];
  Mission.recordOutput(mission, {
    tool: "cad", stage: "build", text: "Compiled bracket.stl.", artifacts: [{ name: "bracket.stl", url: "/a/0" }], createdAt: NOW + 1000,
  });
  Mission.recordOutput(mission, {
    tool: "cad", stage: "fix", text: "Compiled bracket.stl after repair.", artifacts: [{ name: "bracket.stl", url: "/a/1" }], createdAt: NOW + 2000,
  });
  Mission.recordOutput(mission, { tool: "cad", stage: "build", text: "", artifacts: [], error: "Compile failed", createdAt: NOW + 3000 });
  Mission.addTimelineEvent(mission, { at: NOW + 4000, kind: "command", label: "Command run", command: "/cad", tool: "cad" });
  Mission.addTimelineEvent(mission, { at: NOW + 5000, kind: "test", status: "failed", label: "CAD self-test", detail: "No output." });
  Mission.addTimelineEvent(mission, { at: NOW + 6000, kind: "safety", status: "pending", label: "Destructive command gate", detail: "rm -rf build" });
  Mission.addTimelineEvent(mission, { at: NOW + 7000, kind: "review", status: "passed", label: "Review Gate opened", detail: "Ready" });
  const result = Mission.finalizeMissionAtReview(mission, { now: NOW + 8000, reason: "completed_early" });
  Mission.addTimelineEvent(mission, { at: mission.finishedAt, kind: "review", status: "passed", label: "Review Gate opened", detail: result.package.stopLabel });
  const model = Review.buildReviewModel(mission);
  const kinds = model.timeline.map((event) => event.kind);
  assert.ok(kinds.includes("command"));
  assert.ok(kinds.includes("file"));
  assert.ok(kinds.includes("test"));
  assert.ok(kinds.includes("error"));
  assert.ok(kinds.includes("safety"));
  assert.ok(kinds.includes("review"));
  assert.equal(model.timeline[0].offsetLabel, "+00:00");
  assert.ok(model.timeline.some((event) => event.status === "edited" && event.label === "Edited bracket.stl"));
  assert.ok(model.timeline.some((event) => event.offsetLabel === "+00:08"));
});

test("timeline falls back to logs, outputs, and test checks for legacy missions", () => {
  const mission = sampleMission({
    logs: [
      { at: NOW, kind: "mission", text: "Mission accepted: Build" },
      { at: NOW + 1000, kind: "test", text: "FAIL CAD self-test — No output." },
      { at: NOW + 2000, kind: "test", text: "PASS CAD self-test — STL ready." },
    ],
    outputs: [{ tool: "cad", stage: "build", text: "ok", artifacts: [{ name: "bracket.stl" }], createdAt: NOW + 500 }],
    testResults: [{ tool: "cad", name: "CAD self-test", passed: true, detail: "STL ready." }],
  });
  delete mission.timeline;
  const timeline = Review.buildTimeline(mission);
  assert.ok(timeline.some((event) => event.kind === "file" && event.label === "Created file"));
  assert.ok(timeline.some((event) => event.kind === "test" && event.status === "failed"));
  assert.ok(timeline.some((event) => event.kind === "test" && event.status === "passed"));
  const times = timeline.map((event) => event.at);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
});

test("time summary compares elapsed time with the mission budget", () => {
  const within = Review.buildReviewModel(sampleMission({ elapsedMs: 5 * 60 * 1000, budgetMinutes: 30 }));
  assert.equal(within.time.elapsedLabel, "05:00");
  assert.equal(within.time.budgetLabel, "30 min");
  assert.equal(within.time.overBudget, false);
  assert.equal(within.time.percentUsed, 17);
  assert.match(within.time.summary, /05:00 elapsed · 30 min budget · 25:00 left/);

  const over = Review.buildReviewModel(sampleMission({ elapsedMs: 33 * 60 * 1000, budgetMinutes: 30 }));
  assert.equal(over.time.overBudget, true);
  assert.equal(over.time.overByMs, 3 * 60 * 1000);
  assert.match(over.time.summary, /33:00 elapsed · 30 min budget · 03:00 over budget/);
});

test("review model labels accepted, reverted, and ready states", () => {
  assert.equal(Review.buildReviewModel(sampleMission()).statusLabel, "Ready for review");
  assert.equal(Review.buildReviewModel(sampleMission()).canAccept, true);
  const completed = Review.buildReviewModel(sampleMission({ status: "completed" }));
  assert.equal(completed.statusLabel, "Accepted & kept");
  assert.equal(completed.canAccept, false);
  const reverted = Review.buildReviewModel(sampleMission({ status: "reverted" }));
  assert.equal(reverted.statusLabel, "Reverted");
});

test("shared review module exposes the required screen, actions, and safe DOM rendering", () => {
  for (const token of [
    "Mission Review & Diff Gate",
    "What was built",
    "Action timeline",
    "Errors fixed / open warnings",
    "Time elapsed vs. time budget",
    "Accept & Keep",
    "Send Revision Notes",
    "Undo / Revert Changes",
    "Open Output Folder",
    "Pilot Mode",
    "Ctrl+Shift+X",
    "double Esc",
    "initMissionReviewPanel",
    "buildReviewModel",
    "extractOpenWarnings",
  ]) {
    assert.ok(
      moduleSource.includes(token) || htmlDesktop.includes(token) || htmlWeb.includes(token) || missionSource.includes(token),
      token,
    );
  }
  assert.ok(!moduleSource.includes("innerHTML"));
  assert.ok(!moduleSource.includes("eval("));
  for (const token of [
    'id="mission-review-screen"',
    'id="mission-review-card"',
    'id="mission-review-built"',
    'id="mission-review-timeline"',
    'id="mission-review-errors-fixed"',
    'id="mission-review-open-warnings"',
    'id="mission-review-time"',
    'id="mission-review-preview"',
    'id="mission-review-revision"',
    'id="mission-review-revision-notes"',
    'id="mission-review-revision-voice"',
    'id="mission-review-revision-send"',
    'id="mission-review-accept"',
    'id="mission-review-revise"',
    'id="mission-review-revert"',
    'id="mission-review-open-folder"',
    'id="mission-review-close"',
    'id="mission-pilot-status"',
    'id="mission-destructive-gate"',
    'id="mission-destructive-confirm"',
    'id="mission-destructive-cancel"',
    'id="mission-open-review-screen"',
  ]) {
    assert.ok(htmlDesktop.includes(token), `desktop ${token}`);
    assert.ok(htmlWeb.includes(token), `web ${token}`);
  }
  assert.ok(htmlWeb.includes('<script src="/js/mission-review.js"></script>'));
  assert.ok(swWeb.includes("'/js/mission-review.js'"));
  assert.ok(cssDesktop.includes(".mission-review-screen {"));
  assert.ok(cssDesktop.includes(".mission-destructive-gate {"));
  assert.ok(cssDesktop.includes(".mission-pilot-status {"));
  assert.ok(htmlWeb.includes(".mission-review-screen {"));
  assert.ok(htmlWeb.includes(".mission-destructive-gate {"));
  assert.ok(htmlWeb.includes(".mission-pilot-status {"));
  assert.ok(pkg.scripts["check:js"].includes("node --check ../web/js/mission-review.js"));
});

test("hosts, backend, and Rust commands wire review actions and safety cleanup", () => {
  for (const token of [
    'import "../../web/js/mission-review.js";',
    "initMissionReview();",
    "onMissionFinished: (mission, pkg) =>",
    "onOpenReview: (mission, pkg) =>",
    "revertOutputs: (mission) => revertMissionOutputs(mission)",
    "desktop_prepare_mission_output_folder",
    "desktop_open_output_folder",
    "desktop_revert_mission_output_folder",
    "previewMissionStl",
  ]) {
    assert.ok(jsDesktop.includes(token), token);
  }
  assert.ok(jsDesktop.includes("/api/chat/"));
  assert.ok(jsDesktop.includes("artifacts`, { method: \"DELETE\" }"));
  for (const token of [
    "window.ProximaMissionReview",
    "initMissionReview();",
    "onMissionFinished: function (mission, pkg)",
    "onOpenReview: function (mission, pkg)",
    "revertMissionOutputs(mission)",
    "previewMissionStl",
    "/artifacts', { method: 'DELETE' }",
  ]) {
    assert.ok(htmlWeb.includes(token), token);
  }
  for (const token of [
    'desktop_prepare_mission_output_folder',
    'desktop_open_output_folder',
    'desktop_revert_mission_output_folder',
    '#[tauri::command]',
  ]) {
    assert.ok(rustSource.includes(token), token);
  }
  assert.ok(serverSource.includes('@app.delete("/api/chat/{job_id}/artifacts")'));
  assert.ok(serverSource.includes("_CHAT_ARTIFACTS.pop(job_id, [])"));
});
