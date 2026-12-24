import test from "node:test";
import assert from "node:assert/strict";
import {
  BACKUP_FILES,
  BACKUP_FORMAT,
  BACKUP_PAYLOAD_FORMAT,
  BACKUP_PREFERENCE_KEYS,
  BACKUP_VERSION,
  BackupError,
  PBKDF2_ITERATIONS,
  backupFileName,
  base64ToBytes,
  buildBackupPayload,
  bytesToBase64,
  createBackupArchive,
  parseBackupContainer,
  planRestore,
  readBackupArchive,
  restoreSummaryText,
  validateBackupPayload,
} from "../src/backup.js";

const SpacesLib = globalThis.ProximaProjectSpaces;
const PromptLib = globalThis.ProximaPromptLibrary;
const RagLib = globalThis.ProximaLocalRag;

const PASS = "correct horse battery staple";
const FAST = { iterations: 100000 };

function project(id, name, updatedAt) {
  return {
    id,
    name,
    icon: "🚀",
    instructions: "Local project instructions",
    references: [],
    defaultModel: "auto",
    defaultSkill: "auto",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt,
  };
}

function chat(id, projectId, title, text, updatedAt) {
  return {
    id,
    projectId: projectId || null,
    title,
    messages: [
      { id: `${id}-u1`, role: "user", text: "Hello", createdAt: updatedAt },
      { id: `${id}-a1`, role: "assistant", text, createdAt: updatedAt },
    ],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt,
  };
}

function projectsFile(projects, chats) {
  return JSON.stringify(SpacesLib.buildProjectStore(projects, chats), null, 2) + "\n";
}

function prompt(overrides) {
  const base = PromptLib.defaultPrompts()[0];
  return { ...base, ...overrides };
}

function promptsFile(prompts) {
  return JSON.stringify(PromptLib.buildPromptStore(prompts), null, 2) + "\n";
}

function knowledgeFile(documents) {
  return JSON.stringify(RagLib.buildKnowledgeStore(documents), null, 2) + "\n";
}

function doc(id, name, text, updatedAt) {
  return {
    id,
    name,
    kind: "md",
    scope: "shelf",
    chatId: null,
    chars: text.length,
    chunks: [{ id: `${id}-c1`, text, location: "document" }],
    createdAt: "2026-01-01T00:00:00.000Z",
    addedAt: "2026-01-01T00:00:00.000Z",
    updatedAt,
  };
}

function meta(disabledSkills) {
  return JSON.stringify({ disabledSkills }, null, 2) + "\n";
}

function skill(name, text) {
  return { path: `proxima/skills/${name}/SKILL.md`, content: `# ${name}\n\n${text}\n` };
}

function baseArchiveInput() {
  const p1 = project("project-alpha", "Alpha", "2026-05-02T00:00:00.000Z");
  const p2 = project("project-beta", "Beta", "2026-05-03T00:00:00.000Z");
  const c1 = chat("chat-alpha", "project-alpha", "Alpha chat", "Archive answer for alpha.", "2026-05-04T00:00:00.000Z");
  const c3 = chat("chat-gamma", "project-beta", "Beta chat", "Only in archive.", "2026-05-05T00:00:00.000Z");
  const prompts = [
    prompt({ id: "explain-simply", title: "Explain Simply", body: "Archive customized explanation for {{topic}}.", builtIn: true }),
    { id: "archive-custom", title: "Archive Custom", category: "General", body: "Archive custom prompt {{x}}", builtIn: false, pinned: false },
    { id: "shared-custom", title: "Shared Local Title", category: "General", body: "Archive conflicting body", builtIn: false, pinned: false },
  ];
  return {
    files: [
      { path: BACKUP_FILES.projects, content: projectsFile([p1, p2], [c1, c3]) },
      { path: BACKUP_FILES.prompts, content: promptsFile(prompts) },
      {
        path: BACKUP_FILES.knowledge,
        content: knowledgeFile([
          doc("doc-d1", "notes.md", "Updated archive reference", "2026-05-06T00:00:00.000Z"),
          doc("doc-d3", "archive.md", "Archive only reference", "2026-05-07T00:00:00.000Z"),
        ]),
      },
      skill("local-skill", "Archive conflicting skill"),
      skill("new-skill", "Archive new skill"),
      { path: BACKUP_FILES.skillsMeta, content: meta(["local-skill", "new-skill"]) },
    ],
    preferences: {
      "proxima.desktop.backendUrl": "http://10.0.0.5:8000",
      "proxima.desktop.fallbackUrl": "http://100.64.0.5:8000",
      "proxima.desktop.onboarding": JSON.stringify({ completed: true, name: "Archive User", tone: "Calm", role: "Researcher" }),
      "proxima.desktop.compare.v1": JSON.stringify({ selected: ["gemini", "claude"], synthProvider: "gemini" }),
    },
    includesSensitive: false,
  };
}

function currentSnapshot() {
  const p1 = project("project-alpha", "Alpha Old Name", "2026-05-01T00:00:00.000Z");
  const c1 = chat("chat-alpha", "project-alpha", "Alpha chat", "Local older answer.", "2026-05-01T00:00:00.000Z");
  const c2 = chat("chat-local", "project-alpha", "Local chat", "Local only answer.", "2026-05-08T00:00:00.000Z");
  const prompts = [
    PromptLib.defaultPrompts()[0],
    { id: "shared-custom", title: "Shared Local Title", category: "General", body: "Local conflicting body", builtIn: false, pinned: false },
    { id: "local-custom", title: "Local Custom", category: "General", body: "Local only prompt", builtIn: false, pinned: false },
  ];
  return {
    files: {
      [BACKUP_FILES.projects]: projectsFile([p1], [c1, c2]),
      [BACKUP_FILES.prompts]: promptsFile(prompts),
      [BACKUP_FILES.knowledge]: knowledgeFile([
        doc("doc-d1", "notes.md", "Old local reference", "2026-05-01T00:00:00.000Z"),
        doc("doc-d2", "local.md", "Local only reference", "2026-05-02T00:00:00.000Z"),
      ]),
      "proxima/skills/local-skill/SKILL.md": "# local-skill\n\nLocal skill body\n",
      [BACKUP_FILES.skillsMeta]: meta(["local-skill"]),
      [BACKUP_FILES.mcp]: JSON.stringify({ mcpServers: { localServer: { url: "http://localhost:3333" } } }, null, 2) + "\n",
    },
    preferences: {
      "proxima.desktop.backendUrl": "http://localhost:8000",
      "proxima.desktop.minimizeToTray": "false",
    },
  };
}

test("encrypts and restores a complete backup payload without leaking plaintext", async () => {
  const archive = buildBackupPayload({
    ...baseArchiveInput(),
    appVersion: "1.4.0",
    createdAt: "2026-12-24T08:00:00.000Z",
  });
  assert.equal(archive.summary.projects, 2);
  assert.equal(archive.summary.chats, 2);
  assert.equal(archive.summary.skills, 2);
  assert.equal(archive.summary.prompts, 2);
  assert.equal(archive.summary.documents, 2);
  assert.equal(archive.summary.preferences, 4);
  assert.equal(backupFileName(archive.createdAt), "proxima-backup-2026-12-24-0800.proxima");

  const encrypted = await createBackupArchive(archive, PASS, FAST);
  const container = JSON.parse(encrypted);
  assert.equal(container.format, BACKUP_FORMAT);
  assert.equal(container.version, BACKUP_VERSION);
  assert.equal(container.cipher, "AES-256-GCM");
  assert.equal(container.kdf.name, "PBKDF2");
  assert.equal(container.kdf.hash, "SHA-256");
  assert.equal(container.kdf.iterations, FAST.iterations);
  assert.equal(base64ToBytes(container.kdf.salt).length, 16);
  assert.equal(base64ToBytes(container.iv).length, 12);
  assert.equal(base64ToBytes(container.integrity.plaintextSha256).length, 32);
  assert.equal(base64ToBytes(container.integrity.ciphertextSha256).length, 32);
  assert.ok(encrypted.length > 1000);
  for (const secret of ["Archive answer for alpha.", "Archive customized explanation", "Archive new skill", "Archive User", "10.0.0.5"]) {
    assert.equal(encrypted.includes(secret), false, `plaintext leaked: ${secret}`);
  }

  const decrypted = await readBackupArchive(encrypted, PASS);
  assert.equal(decrypted.format, BACKUP_PAYLOAD_FORMAT);
  assert.equal(decrypted.version, BACKUP_VERSION);
  assert.deepEqual(decrypted, archive);
  assert.deepEqual(parseBackupContainer(encrypted).kdf, container.kdf);
});

test("default key derivation uses the strong PBKDF2 iteration count", async () => {
  assert.equal(PBKDF2_ITERATIONS, 600000);
  const payload = buildBackupPayload({
    files: [{ path: BACKUP_FILES.prompts, content: promptsFile([]) }],
    preferences: {},
    createdAt: "2026-12-24T08:00:00.000Z",
  });
  const encrypted = await createBackupArchive(payload, PASS);
  const container = parseBackupContainer(encrypted);
  assert.equal(container.kdf.iterations, PBKDF2_ITERATIONS);
  const decrypted = await readBackupArchive(encrypted, PASS);
  assert.equal(decrypted.files.length, 1);
});

test("rejects weak passphrases and wrong passphrases", async () => {
  const payload = buildBackupPayload({
    files: [{ path: BACKUP_FILES.prompts, content: promptsFile([]) }],
    createdAt: "2026-12-24T08:00:00.000Z",
  });
  await assert.rejects(createBackupArchive(payload, "short", FAST), (error) => error instanceof BackupError && error.code === "passphrase");
  await assert.rejects(createBackupArchive(payload, 12345, FAST), (error) => error.code === "passphrase");
  const encrypted = await createBackupArchive(payload, PASS, FAST);
  await assert.rejects(readBackupArchive(encrypted, "wrong passphrase entirely"), (error) => error instanceof BackupError && error.code === "unlock" && /passphrase/i.test(error.message));
  await assert.rejects(readBackupArchive(encrypted, ""), (error) => error.code === "passphrase");
});

test("integrity checks reject tampered archive fields before any restore", async () => {
  const payload = buildBackupPayload({
    ...baseArchiveInput(),
    createdAt: "2026-12-24T08:00:00.000Z",
  });
  const encrypted = await createBackupArchive(payload, PASS, FAST);
  const original = JSON.parse(encrypted);
  const mutations = [
    (doc) => { doc.ciphertext = "A" + doc.ciphertext.slice(1) === doc.ciphertext ? "B" + doc.ciphertext.slice(1) : "A" + doc.ciphertext.slice(1); },
    (doc) => { doc.integrity.ciphertextSha256 = bytesToBase64(new Uint8Array(32).fill(7)); },
    (doc) => { doc.integrity.plaintextSha256 = bytesToBase64(new Uint8Array(32).fill(9)); },
    (doc) => { doc.kdf.iterations = 100001; },
    (doc) => { doc.kdf.salt = bytesToBase64(new Uint8Array(16).fill(1)); },
    (doc) => { doc.iv = bytesToBase64(new Uint8Array(12).fill(2)); },
    (doc) => { doc.createdAt = "2026-12-24T08:00:01.000Z"; },
    (doc) => { doc.ciphertext = doc.ciphertext.slice(0, -4) + "!!!!"; },
    (doc) => { doc.kdf.iterations = 1000; },
    (doc) => { doc.version = 2; },
    (doc) => { doc.format = "other"; },
    (doc) => { doc.cipher = "AES-128-CBC"; },
    (doc) => { doc.ciphertext = ""; },
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(original);
    mutate(changed);
    await assert.rejects(readBackupArchive(JSON.stringify(changed), PASS), (error) => error instanceof BackupError, "tampered archive must fail");
  }
  await assert.rejects(readBackupArchive("", PASS), (error) => error.code === "format");
  await assert.rejects(readBackupArchive("not json", PASS), (error) => error.code === "format");
  await assert.rejects(readBackupArchive(JSON.stringify({ format: "other" }), PASS), (error) => error.code === "format");
});

test("blocks sensitive files by default and requires the explicit opt-in", async () => {
  const mcp = JSON.stringify({ mcpServers: { private: { url: "https://mcp.local", headers: { Authorization: "Bearer secret-key" } } } }, null, 2) + "\n";
  assert.throws(
    () => buildBackupPayload({
      files: [{ path: BACKUP_FILES.projects, content: projectsFile([], []) }, { path: BACKUP_FILES.mcp, content: mcp }],
      includesSensitive: false,
      createdAt: "2026-12-24T08:00:00.000Z",
    }),
    (error) => error instanceof BackupError && error.code === "validation" && /MCP/i.test(error.message),
  );
  const optedIn = buildBackupPayload({
    files: [{ path: BACKUP_FILES.projects, content: projectsFile([], []) }, { path: BACKUP_FILES.mcp, content: mcp }],
    includesSensitive: true,
    createdAt: "2026-12-24T08:00:00.000Z",
  });
  assert.equal(optedIn.summary.mcpServers, 1);
  assert.equal(optedIn.includesSensitive, true);
  const encrypted = await createBackupArchive(optedIn, PASS, FAST);
  assert.equal(encrypted.includes("secret-key"), false);
  const restored = await readBackupArchive(encrypted, PASS);
  assert.equal(restored.includesSensitive, true);
  assert.equal(restored.files.find((file) => file.path === BACKUP_FILES.mcp).content, mcp);
});

test("rejects unsafe archive paths, unsupported preferences, and malformed stores", () => {
  const base = {
    files: [{ path: BACKUP_FILES.projects, content: projectsFile([], []) }],
    createdAt: "2026-12-24T08:00:00.000Z",
  };
  const badFiles = [
    "proxima/sessions/gemini/session.json",
    "proxima/sessions/gemini/webview/Cookies",
    "proxima/skills/../secrets/SKILL.md",
    "proxima/skills/Bad_Name/SKILL.md",
    "proxima/cache/state.json",
    "proxima/../outside.json",
    "/etc/passwd",
    "proxima/mcp.json",
  ];
  for (const path of badFiles) {
    assert.throws(
      () => buildBackupPayload({ ...base, files: [{ path: BACKUP_FILES.projects, content: projectsFile([], []) }, { path, content: "x" }] }),
      (error) => error instanceof BackupError && ["validation", "integrity"].includes(error.code || "validation"),
      `path should be rejected: ${path}`,
    );
  }
  assert.throws(
    () => buildBackupPayload({ ...base, files: [{ path: "proxima/projects.json", content: "{not json" }] }),
    (error) => error.code === "validation",
  );
  const wrongFormat = JSON.parse(projectsFile([], []));
  wrongFormat.format = "other";
  assert.throws(() => buildBackupPayload({ ...base, files: [{ path: "proxima/projects.json", content: JSON.stringify(wrongFormat) }] }), (error) => error.code === "validation");
  assert.throws(
    () => buildBackupPayload({ ...base, files: [{ path: "proxima/skills/demo/SKILL.md", content: "<!doctype html><html></html>" }] }),
    (error) => error.code === "validation",
  );
  assert.throws(
    () => buildBackupPayload({ ...base, files: [{ path: "proxima/skills/demo/SKILL.md", content: "x".repeat(512 * 1024 + 10) }] }),
    (error) => error.code === "validation",
  );
  assert.throws(
    () => buildBackupPayload({ ...base, files: [base.files[0], base.files[0]] }),
    (error) => error.code === "validation",
  );

  const badPrefs = [
    { "openai.apiKey": "sk-secret" },
    { "proxima.desktop.sessionCookie": "cookie" },
    { "proxima.desktop.backendUrl": "file:///etc/passwd" },
    { "proxima.desktop.backendUrl": "http://user:pass@localhost:8000" },
    { "proxima.desktop.backendUrl": "javascript:alert(1)" },
    { "proxima.desktop.minimizeToTray": "yes" },
    { "proxima.desktop.onboarding": "[1,2,3]" },
    { "proxima.desktop.onboarding": "not json" },
    { "proxima.desktop.activeWorkspace.v1": "null" },
  ];
  for (const prefs of badPrefs) {
    assert.throws(() => buildBackupPayload({ ...base, preferences: prefs }), (error) => error instanceof BackupError && error.code === "validation", JSON.stringify(prefs));
  }
  const ok = buildBackupPayload({
    ...base,
    preferences: {
      "proxima.desktop.backendUrl": "http://192.168.1.10:8000",
      "proxima.desktop.fallbackUrl": "https://proxima.example.ts.net:8443",
      "proxima.desktop.minimizeToTray": "true",
      "proxima.desktop.activeWorkspace.v1": JSON.stringify({ projectId: null, chatId: "chat-1" }),
    },
  });
  assert.equal(ok.preferences.length, 4);
  assert.equal(BACKUP_PREFERENCE_KEYS.includes("openai.apiKey"), false);
});

test("Merge keeps current items, adds missing ones, and resolves same-id conflicts by newest copy", () => {
  const archive = buildBackupPayload({ ...baseArchiveInput(), createdAt: "2026-12-24T08:00:00.000Z" });
  const plan = planRestore({ mode: "merge", archive, current: currentSnapshot() });
  assert.equal(plan.mode, "merge");
  assert.deepEqual(plan.removals, []);
  assert.deepEqual(plan.preferenceRemovals, []);
  const writes = Object.fromEntries(plan.writes.map((item) => [item.path, item.content]));

  const mergedProjects = SpacesLib.parseProjectStore(writes[BACKUP_FILES.projects]);
  assert.equal(mergedProjects.ok, true);
  assert.deepEqual(mergedProjects.projects.map((item) => item.id).sort(), ["project-alpha", "project-beta"]);
  const alpha = mergedProjects.projects.find((item) => item.id === "project-alpha");
  assert.equal(alpha.name, "Alpha", "newer archive project wins");
  const alphaChat = mergedProjects.chats.find((item) => item.id === "chat-alpha");
  assert.equal(alphaChat.messages[1].text, "Archive answer for alpha.", "newer archive chat wins");
  assert.ok(mergedProjects.chats.some((item) => item.id === "chat-local" && item.messages[1].text === "Local only answer."));
  assert.ok(mergedProjects.chats.some((item) => item.id === "chat-gamma"));

  const mergedPrompts = PromptLib.parsePromptStore(writes[BACKUP_FILES.prompts]);
  assert.equal(mergedPrompts.ok, true);
  const byId = new Map(mergedPrompts.prompts.map((item) => [item.id, item]));
  assert.equal(byId.get("explain-simply").body, "Archive customized explanation for {{topic}}.", "pristine built-in takes archive edit");
  assert.equal(byId.get("archive-custom").body, "Archive custom prompt {{x}}");
  assert.equal(byId.get("local-custom").body, "Local only prompt");
  assert.equal(byId.get("shared-custom").body, "Local conflicting body", "custom prompt conflict keeps local");

  const mergedKnowledge = RagLib.parseKnowledgeStore(writes[BACKUP_FILES.knowledge]);
  assert.equal(mergedKnowledge.ok, true);
  const docsById = new Map(mergedKnowledge.documents.map((item) => [item.id, item]));
  assert.deepEqual([...docsById.keys()].sort(), ["doc-d1", "doc-d2", "doc-d3"]);
  assert.ok(docsById.get("doc-d1").chunks[0].text.includes("Updated archive reference"));
  assert.ok(docsById.get("doc-d2").chunks[0].text.includes("Local only reference"));
  assert.ok(docsById.get("doc-d3").chunks[0].text.includes("Archive only reference"));

  assert.equal(writes["proxima/skills/local-skill/SKILL.md"], undefined, "conflicting local skill is preserved");
  assert.ok(writes["proxima/skills/new-skill/SKILL.md"].includes("Archive new skill"));
  assert.deepEqual(JSON.parse(writes[BACKUP_FILES.skillsMeta]).disabledSkills, ["local-skill", "new-skill"]);

  assert.equal(plan.stats.added.projects, 1);
  assert.equal(plan.stats.updated.projects, 1);
  assert.equal(plan.stats.added.chats, 1);
  assert.equal(plan.stats.updated.chats, 1);
  assert.equal(plan.stats.added.prompts, 1);
  assert.equal(plan.stats.updated.prompts, 1);
  assert.equal(plan.stats.added.skills, 1);
  assert.equal(plan.stats.added.knowledge, 1);
  assert.equal(plan.stats.updated.knowledge, 1);
  assert.equal(plan.stats.conflicts, 3, "shared custom prompt, local skill, and backend URL conflicts stay local");
  assert.equal(writes[BACKUP_FILES.mcp], undefined, "non-sensitive merge never touches MCP config");

  const prefWrites = Object.fromEntries(plan.preferenceWrites.map((item) => [item.key, item.value]));
  assert.equal(prefWrites["proxima.desktop.backendUrl"], undefined, "existing backend URL stays on merge");
  assert.equal(prefWrites["proxima.desktop.fallbackUrl"], "http://100.64.0.5:8000");
  assert.ok(prefWrites["proxima.desktop.onboarding"]);
  assert.ok(prefWrites["proxima.desktop.compare.v1"]);
  assert.equal(plan.stats.added.preferences, 3);
  const text = restoreSummaryText("merge", plan.stats);
  assert.ok(text.startsWith("Restored with Merge:"));
  assert.ok(text.includes("conflicts") || text.includes("conflict"));
});

test("Merge into an empty local state restores all archive data and sensitive MCP only when included", () => {
  const input = baseArchiveInput();
  input.includesSensitive = true;
  input.files.push({
    path: BACKUP_FILES.mcp,
    content: JSON.stringify({ mcpServers: { private: { url: "https://mcp.local", headers: { Authorization: "Bearer secret-key" } } } }, null, 2) + "\n",
  });
  input.preferences["proxima.desktop.minimizeToTray"] = "true";
  const archive = buildBackupPayload({ ...input, createdAt: "2026-12-24T08:00:00.000Z" });
  const plan = planRestore({ mode: "merge", archive, current: { files: {}, preferences: {} } });
  const writes = Object.fromEntries(plan.writes.map((item) => [item.path, item.content]));
  assert.ok(writes[BACKUP_FILES.projects]);
  assert.ok(writes[BACKUP_FILES.prompts]);
  assert.ok(writes[BACKUP_FILES.knowledge]);
  assert.ok(writes["proxima/skills/new-skill/SKILL.md"]);
  assert.ok(writes[BACKUP_FILES.mcp].includes("secret-key"));
  assert.deepEqual(plan.removals, []);
  assert.equal(plan.preferenceWrites.length, 5);
  assert.equal(plan.stats.conflicts, 0);
  assert.equal(plan.stats.added.projects, 2);
  assert.equal(plan.stats.added.chats, 2);
  assert.equal(plan.stats.added.mcpServers, 1);
  assert.ok(restoreSummaryText("replace", plan.stats).includes("empty backup") === false);
});

test("Merge combines MCP servers and reports conflicts without overwriting local secrets", () => {
  const archive = buildBackupPayload({
    files: [{
      path: BACKUP_FILES.mcp,
      content: JSON.stringify({ mcpServers: { localServer: { url: "http://archive:3333" }, newServer: { url: "http://new:4444" } } }, null, 2) + "\n",
    }],
    includesSensitive: true,
    createdAt: "2026-12-24T08:00:00.000Z",
  });
  const plan = planRestore({ mode: "merge", archive, current: currentSnapshot() });
  const write = plan.writes.find((item) => item.path === BACKUP_FILES.mcp);
  const servers = JSON.parse(write.content).mcpServers;
  assert.equal(servers.localServer.url, "http://localhost:3333");
  assert.equal(servers.newServer.url, "http://new:4444");
  assert.equal(plan.stats.added.mcpServers, 1);
  assert.ok(plan.stats.conflicts >= 1);
  assert.equal(plan.writes.some((item) => item.path === BACKUP_FILES.projects), false, "only the archive file present is touched");
});

test("Replace removes current-only items, restores the archive exactly, and respects the sensitive flag", () => {
  const input = baseArchiveInput();
  const archive = buildBackupPayload({ ...input, createdAt: "2026-12-24T08:00:00.000Z" });
  const plan = planRestore({ mode: "replace", archive, current: currentSnapshot() });
  assert.equal(plan.mode, "replace");
  const writes = Object.fromEntries(plan.writes.map((item) => [item.path, item.content]));
  assert.equal(writes[BACKUP_FILES.projects], archive.files.find((item) => item.path === BACKUP_FILES.projects).content);
  assert.equal(writes[BACKUP_FILES.prompts], archive.files.find((item) => item.path === BACKUP_FILES.prompts).content);
  assert.equal(writes[BACKUP_FILES.knowledge], archive.files.find((item) => item.path === BACKUP_FILES.knowledge).content);
  assert.ok(writes["proxima/skills/local-skill/SKILL.md"].includes("Archive conflicting skill"));
  assert.ok(writes["proxima/skills/new-skill/SKILL.md"].includes("Archive new skill"));
  assert.equal(writes[BACKUP_FILES.mcp], undefined, "non-sensitive replace leaves existing MCP config untouched");
  const removalPaths = plan.removals.map((item) => `${item.recursive ? "dir:" : "file:"}${item.path}`);
  assert.ok(removalPaths.includes("file:proxima/skills/local-skill/SKILL.md") === false, "archive also has local-skill, so it is overwritten not removed");
  assert.ok(plan.removals.every((item) => !item.path.startsWith("proxima/skills/local-skill")), "existing skill name is restored, not removed");
  assert.ok(plan.removals.some((item) => item.path === BACKUP_FILES.mcp) === false, "sensitive file not in archive stays untouched");

  const prefWrites = Object.fromEntries(plan.preferenceWrites.map((item) => [item.key, item.value]));
  assert.equal(prefWrites["proxima.desktop.backendUrl"], "http://10.0.0.5:8000", "replace overwrites preferences");
  assert.deepEqual(plan.preferenceRemovals, ["proxima.desktop.minimizeToTray"]);
  assert.equal(plan.stats.added.projects, 2);
  assert.equal(plan.stats.added.chats, 2);
  assert.equal(plan.stats.added.preferences, 4);
  assert.equal(plan.stats.removed.preferences, 1);
  assert.ok(restoreSummaryText("replace", plan.stats).startsWith("Restored with Replace:"));

  const replaceCurrent = planRestore({
    mode: "replace",
    archive: buildBackupPayload({
      files: [baseArchiveInput().files[0], skill("fresh-skill", "Fresh content")],
      preferences: {},
      includesSensitive: true,
      createdAt: "2026-12-24T08:00:00.000Z",
    }),
    current: currentSnapshot(),
  });
  const removed = replaceCurrent.removals.map((item) => `${item.recursive ? "dir:" : "file:"}${item.path}`);
  assert.ok(removed.includes("dir:proxima/skills/local-skill"));
  assert.ok(removed.some((item) => item.startsWith("file:proxima/skills/local-skill")));
  assert.ok(removed.includes("file:proxima/prompt-library.json"));
  assert.ok(removed.includes("file:proxima/knowledge.json"));
  assert.ok(removed.includes(`file:${BACKUP_FILES.skillsMeta}`), "old skill metadata is removed when the archive has none");
  assert.ok(removed.includes(`file:${BACKUP_FILES.mcp}`), "sensitive replace clears MCP config missing from an opted-in backup");
  assert.deepEqual(replaceCurrent.preferenceRemovals.sort(), ["proxima.desktop.backendUrl", "proxima.desktop.minimizeToTray"]);
  assert.equal(replaceCurrent.stats.removed.skills, 1);
});

test("planRestore rejects damaged current state and invalid modes before returning writes", () => {
  const archive = buildBackupPayload({ ...baseArchiveInput(), createdAt: "2026-12-24T08:00:00.000Z" });
  assert.throws(
    () => planRestore({ mode: "merge", archive, current: { files: { [BACKUP_FILES.projects]: "{broken" }, preferences: {} } }),
    (error) => error instanceof BackupError && error.code === "current" && /Replace/.test(error.message),
  );
  assert.throws(
    () => planRestore({ mode: "merge", archive, current: { files: { [BACKUP_FILES.prompts]: "{broken" }, preferences: {} } }),
    (error) => error.code === "current",
  );
  assert.throws(
    () => planRestore({ mode: "merge", archive, current: { files: { [BACKUP_FILES.knowledge]: "{broken" }, preferences: {} } }),
    (error) => error.code === "current",
  );
  assert.throws(
    () => planRestore({ mode: "merge", archive, current: { files: { [BACKUP_FILES.skillsMeta]: "[]" }, preferences: {} } }),
    (error) => error.code === "current",
  );
  const mcpArchive = buildBackupPayload({
    files: [{ path: BACKUP_FILES.mcp, content: JSON.stringify({ mcpServers: {} }) }],
    includesSensitive: true,
    createdAt: "2026-12-24T08:00:00.000Z",
  });
  assert.throws(
    () => planRestore({ mode: "merge", archive: mcpArchive, current: { files: { [BACKUP_FILES.mcp]: "{broken" }, preferences: {} } }),
    (error) => error.code === "current",
  );
  assert.throws(() => planRestore({ mode: "overwrite", archive }), (error) => error.code === "mode");
  assert.throws(() => planRestore({ mode: "merge", archive: { ...archive, version: 99 } }), (error) => error.code === "version");
});

test("base64 helpers are strict and round-trip binary data", () => {
  for (const length of [0, 1, 2, 3, 4, 5, 16, 31, 1024]) {
    const bytes = new Uint8Array(length);
    for (let index = 0; index < length; index += 1) bytes[index] = (index * 73 + 19) & 255;
    const encoded = bytesToBase64(bytes);
    assert.deepEqual(base64ToBytes(encoded), bytes);
  }
  for (const bad of ["A", "AAA", "A===", "!!!!", "AA=A", "AAAA====", "AA==AA==", "A\nAA"]) {
    assert.throws(() => base64ToBytes(bad), (error) => error instanceof BackupError && error.code === "integrity", bad);
  }
});

test("rejects malformed inner entries and unsafe nested config in archive files", () => {
  const base = (files, sensitive = false) => buildBackupPayload({
    files,
    includesSensitive: sensitive,
    createdAt: "2026-12-24T08:00:00.000Z",
  });
  const badProject = JSON.parse(projectsFile([project("project-ok", "Okay", "2026-05-01T00:00:00.000Z")], []));
  badProject.projects.push({ id: "project-bad", instructions: "missing name" });
  assert.throws(() => base([{ path: BACKUP_FILES.projects, content: JSON.stringify(badProject) }]), (error) => error.code === "validation" && /project|chat/i.test(error.message));

  const badMessages = JSON.parse(projectsFile([], [chat("chat-ok", null, "Chat", "Okay answer", "2026-05-01T00:00:00.000Z")]));
  badMessages.chats[0].messages.push({ role: "assistant", text: 42 });
  assert.throws(() => base([{ path: BACKUP_FILES.projects, content: JSON.stringify(badMessages) }]), (error) => error.code === "validation");

  const badPrompt = JSON.parse(promptsFile([]));
  badPrompt.prompts.push({ id: "broken-prompt", title: "", body: "No title" });
  assert.throws(() => base([{ path: BACKUP_FILES.prompts, content: JSON.stringify(badPrompt) }]), (error) => error.code === "validation");

  const badKnowledge = JSON.parse(knowledgeFile([doc("doc-ok", "ok.md", "Good text", "2026-05-01T00:00:00.000Z")]));
  badKnowledge.documents.push({ id: "doc-bad" });
  assert.throws(() => base([{ path: BACKUP_FILES.knowledge, content: JSON.stringify(badKnowledge) }]), (error) => error.code === "validation");

  const badMeta = JSON.parse(meta([]));
  badMeta.disabledSkills = ["Bad_Name"];
  assert.throws(() => base([{ path: BACKUP_FILES.skillsMeta, content: JSON.stringify(badMeta) }]), (error) => error.code === "validation");

  const badMcp = [
    { mcpServers: { broken: "not-an-object" } },
    { mcpServers: { "bad name": { url: "http://localhost:3333" } } },
    { mcpServers: { okserver: { url: "http://localhost:3333", headers: { Authorization: 5 } } } },
    { mcpServers: { okserver: { url: "http://localhost:3333", args: "not-array" } } },
    { mcpServers: { okserver: { url: "http://localhost:3333", enabled: "yes" } } },
  ];
  for (const mcpDoc of badMcp) {
    assert.throws(
      () => base([{ path: BACKUP_FILES.mcp, content: JSON.stringify(mcpDoc) }], true),
      (error) => error.code === "validation",
      JSON.stringify(mcpDoc),
    );
  }
});

test("Merge refuses to exceed store limits instead of silently dropping local or restored items", () => {
  const stamp = "2026-05-01T00:00:00.000Z";
  const manyProjects = (count) => Array.from({ length: count }, (_, index) => project(`project-local-${index}`, `Local Project ${index}`, stamp));
  const manyChats = (count) => Array.from({ length: count }, (_, index) => chat(`chat-local-${index}`, null, `Local Chat ${index}`, `Local answer ${index}`, stamp));
  const manyDocs = (count) => Array.from({ length: count }, (_, index) => doc(`doc-local-${index}`, `local-${index}.md`, `Local doc text ${index}`, stamp));
  const manyPrompts = (count) => Array.from({ length: count }, (_, index) => ({
    id: `custom-${index}`,
    title: `Custom ${index}`,
    category: "General",
    body: `Custom prompt body ${index} with {{x}}`,
    builtIn: false,
    pinned: false,
  }));
  const archiveOf = (files) => buildBackupPayload({ files, createdAt: "2026-12-24T08:00:00.000Z" });
  const currentOf = (files) => ({ files, preferences: {} });

  // Projects: 50 local plus 1 archive project must not evict the oldest local project.
  const fullProjects = currentOf({ [BACKUP_FILES.projects]: projectsFile(manyProjects(50), []) });
  const oneProject = archiveOf([{ path: BACKUP_FILES.projects, content: projectsFile([project("project-archive-new", "Archive Project", stamp)], []) }]);
  assert.throws(
    () => planRestore({ mode: "merge", archive: oneProject, current: fullProjects }),
    (error) => error instanceof BackupError && error.code === "limit" && /50/.test(error.message) && /[Pp]rojects/.test(error.message),
  );

  // Chats: 200 local plus 1 archive chat must not rotate out chat-local-0.
  const fullChats = currentOf({ [BACKUP_FILES.projects]: projectsFile([], manyChats(200)) });
  const oneChat = archiveOf([{ path: BACKUP_FILES.projects, content: projectsFile([], [chat("chat-archive-new", null, "Archive Chat", "Archive answer", stamp)]) }]);
  assert.throws(
    () => planRestore({ mode: "merge", archive: oneChat, current: fullChats }),
    (error) => error instanceof BackupError && error.code === "limit" && /200/.test(error.message) && /[Cc]hats/.test(error.message),
  );

  // Knowledge Shelf: 120 local documents plus 1 archive document must not drop local docs.
  const fullDocs = currentOf({ [BACKUP_FILES.knowledge]: knowledgeFile(manyDocs(120)) });
  const oneDoc = archiveOf([{ path: BACKUP_FILES.knowledge, content: knowledgeFile([doc("doc-archive-new", "archive.md", "Archive doc", stamp)]) }]);
  assert.throws(
    () => planRestore({ mode: "merge", archive: oneDoc, current: fullDocs }),
    (error) => error instanceof BackupError && error.code === "limit" && /120/.test(error.message) && /Knowledge Shelf/.test(error.message),
  );

  // Prompts: 100 local custom prompts plus 1 archive prompt must not drop prompts.
  const fullPrompts = currentOf({ [BACKUP_FILES.prompts]: promptsFile(manyPrompts(100)) });
  const onePrompt = archiveOf([{ path: BACKUP_FILES.prompts, content: promptsFile([{ id: "custom-archive-new", title: "Archive Prompt", category: "General", body: "Archive prompt {{x}}", builtIn: false, pinned: false }]) }]);
  assert.throws(
    () => planRestore({ mode: "merge", archive: onePrompt, current: fullPrompts }),
    (error) => error instanceof BackupError && error.code === "limit" && /100/.test(error.message) && /prompts/i.test(error.message),
  );

  // Skills: 100 local skills plus 1 archive skill must not exceed the local skill limit.
  const fullSkillFiles = {};
  for (let index = 0; index < 100; index += 1) {
    fullSkillFiles[`proxima/skills/skill-${index}/SKILL.md`] = `# skill-${index}\n\nLocal skill ${index}\n`;
  }
  const fullSkills = currentOf(fullSkillFiles);
  const oneSkill = archiveOf([{ path: "proxima/skills/archive-skill/SKILL.md", content: "# archive-skill\n\nArchive skill\n" }]);
  assert.throws(
    () => planRestore({ mode: "merge", archive: oneSkill, current: fullSkills }),
    (error) => error instanceof BackupError && error.code === "limit" && /100/.test(error.message) && /local skills/i.test(error.message),
  );

  // Updating an existing item at capacity is still allowed and does not add count.
  const updatedProject = project("project-local-0", "Renamed Local Project", "2026-06-01T00:00:00.000Z");
  const updateArchive = archiveOf([{ path: BACKUP_FILES.projects, content: projectsFile([updatedProject], []) }]);
  const updatedPlan = planRestore({ mode: "merge", archive: updateArchive, current: fullProjects });
  const updatedStore = SpacesLib.parseProjectStore(updatedPlan.writes.find((item) => item.path === BACKUP_FILES.projects).content);
  assert.equal(updatedStore.projects.length, 50);
  assert.equal(updatedStore.projects.find((item) => item.id === "project-local-0").name, "Renamed Local Project");
  assert.equal(updatedPlan.stats.updated.projects, 1);
  assert.equal(updatedPlan.stats.added.projects, 0);
});
