/*
 * Proxima Local Backup & Restore core.
 *
 * Pure Web Crypto archive format, validation, and restore planning shared by
 * the desktop app and Node tests. AppData access and UI live in main.js.
 *
 * Archive format: passphrase-encrypted JSON container using PBKDF2-SHA-256
 * and AES-256-GCM. The plaintext payload holds managed local files and an
 * allowlist of non-secret preferences.
 */

import "../../web/js/project-spaces.js";
import "../../web/js/prompt-library.js";
import "../../web/js/local-rag.js";

const SpacesLib = globalThis.ProximaProjectSpaces;
const PromptLib = globalThis.ProximaPromptLibrary;
const RagLib = globalThis.ProximaLocalRag;

export const BACKUP_FORMAT = "proxima-backup";
export const BACKUP_PAYLOAD_FORMAT = "proxima-local-backup";
export const BACKUP_VERSION = 1;
export const BACKUP_EXTENSION = "proxima";
export const PBKDF2_ITERATIONS = 600000;
export const MIN_PBKDF2_ITERATIONS = 100000;
export const MAX_PBKDF2_ITERATIONS = 2000000;
export const MIN_PASSPHRASE_LENGTH = 8;
export const MAX_PASSPHRASE_LENGTH = 1024;
export const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;
export const MAX_PAYLOAD_FILES = 256;
export const MAX_PAYLOAD_PREFERENCES = 32;
export const MAX_TOTAL_CONTENT_BYTES = 128 * 1024 * 1024;
export const MAX_LOCAL_SKILLS = 100;
const MAX_PROJECTS = SpacesLib.MAX_PROJECTS;
const MAX_CHATS = SpacesLib.MAX_CHATS;
const MAX_PROMPTS = PromptLib.MAX_PROMPTS;
const MAX_KNOWLEDGE_DOCS = RagLib.MAX_TOTAL_DOCS;
const MAX_MCP_SERVERS = 100;
const MCP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;

const MAX_GENERIC_FILE_BYTES = 48 * 1024 * 1024;
const MAX_SKILL_BYTES = 512 * 1024;
const MAX_MCP_BYTES = 2 * 1024 * 1024;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BITS = 128;
const GCM_TAG_BYTES = 16;
const HASH_BYTES = 32;
const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SKILL_PATH_RE = /^proxima\/skills\/([a-z0-9][a-z0-9-]{0,63})\/SKILL\.md$/;

export const BACKUP_FILES = Object.freeze({
  projects: "proxima/projects.json",
  knowledge: "proxima/knowledge.json",
  prompts: "proxima/prompt-library.json",
  skillsMeta: "proxima/skills-meta.json",
  mcp: "proxima/mcp.json",
});

const CORE_FILES = Object.freeze([
  BACKUP_FILES.projects,
  BACKUP_FILES.knowledge,
  BACKUP_FILES.prompts,
  BACKUP_FILES.skillsMeta,
]);

export const BACKUP_PREFERENCES = Object.freeze([
  { key: "proxima.desktop.backendUrl", kind: "backend-url" },
  { key: "proxima.desktop.fallbackUrl", kind: "optional-backend-url" },
  { key: "proxima.desktop.onboarding", kind: "json-object" },
  { key: "proxima.desktop.minimizeToTray", kind: "boolean-string" },
  { key: "proxima.desktop.activeWorkspace.v1", kind: "json-object" },
  { key: "proxima.desktop.compare.v1", kind: "json-object" },
]);

const PREFERENCE_BY_KEY = new Map(BACKUP_PREFERENCES.map((item) => [item.key, item]));
export const BACKUP_PREFERENCE_KEYS = Object.freeze(BACKUP_PREFERENCES.map((item) => item.key));

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_LOOKUP = new Int16Array(128).fill(-1);
for (let index = 0; index < B64_CHARS.length; index += 1) B64_LOOKUP[B64_CHARS.charCodeAt(index)] = index;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

export class BackupError extends Error {
  constructor(message, code = "backup") {
    super(message);
    this.name = "BackupError";
    this.code = code;
  }
}

function fail(message, code = "backup") {
  throw new BackupError(message, code);
}

function cryptoApi() {
  const api = globalThis.crypto;
  if (!api || !api.subtle || typeof api.getRandomValues !== "function") {
    fail("Web Crypto is not available in this app.", "crypto");
  }
  return api;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(target, key) {
  return Object.prototype.hasOwnProperty.call(target, key);
}

function utf8Encode(text) {
  return textEncoder.encode(String(text));
}

function utf8Decode(bytes) {
  try {
    return textDecoder.decode(bytes);
  } catch {
    fail("Backup archive contains invalid text.", "integrity");
  }
}

export function bytesToBase64(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  let out = "";
  for (let offset = 0; offset < data.length; offset += 3) {
    const a = data[offset];
    const b = offset + 1 < data.length ? data[offset + 1] : 0;
    const c = offset + 2 < data.length ? data[offset + 2] : 0;
    out += B64_CHARS[a >> 2];
    out += B64_CHARS[((a & 3) << 4) | (b >> 4)];
    out += offset + 1 < data.length ? B64_CHARS[((b & 15) << 2) | (c >> 6)] : "=";
    out += offset + 2 < data.length ? B64_CHARS[c & 63] : "=";
  }
  return out;
}

function decodeBase64Char(code) {
  return code < 128 ? B64_LOOKUP[code] : -1;
}

export function base64ToBytes(value, label = "archive data") {
  if (typeof value !== "string") fail(`The ${label} is not valid base64.`, "integrity");
  const text = value;
  if (text.length % 4 !== 0) fail(`The ${label} is not valid base64.`, "integrity");
  if (!text.length) return new Uint8Array(0);
  let padding = 0;
  if (text.endsWith("==")) padding = 2;
  else if (text.endsWith("=")) padding = 1;
  const out = new Uint8Array((text.length / 4) * 3 - padding);
  let outIndex = 0;
  for (let offset = 0; offset < text.length; offset += 4) {
    const last = offset + 4 === text.length;
    const c0 = text.charCodeAt(offset);
    const c1 = text.charCodeAt(offset + 1);
    const c2 = text.charCodeAt(offset + 2);
    const c3 = text.charCodeAt(offset + 3);
    const v0 = decodeBase64Char(c0);
    const v1 = decodeBase64Char(c1);
    if (v0 < 0 || v1 < 0) fail(`The ${label} is not valid base64.`, "integrity");
    let v2 = -1;
    let v3 = -1;
    if (last && c2 === 61 && c3 === 61) {
      if (padding !== 2) fail(`The ${label} is not valid base64.`, "integrity");
    } else if (last && c3 === 61) {
      if (padding !== 1) fail(`The ${label} is not valid base64.`, "integrity");
      v2 = decodeBase64Char(c2);
      if (v2 < 0) fail(`The ${label} is not valid base64.`, "integrity");
    } else {
      v2 = decodeBase64Char(c2);
      v3 = decodeBase64Char(c3);
      if (v2 < 0 || v3 < 0) fail(`The ${label} is not valid base64.`, "integrity");
      if (!last && (c2 === 61 || c3 === 61)) fail(`The ${label} is not valid base64.`, "integrity");
    }
    if (outIndex < out.length) out[outIndex++] = (v0 << 2) | (v1 >> 4);
    if (v2 >= 0 && outIndex < out.length) out[outIndex++] = ((v1 & 15) << 4) | (v2 >> 2);
    if (v3 >= 0 && outIndex < out.length) out[outIndex++] = ((v2 & 3) << 6) | v3;
  }
  return out;
}

async function sha256(bytes) {
  const digest = await cryptoApi().subtle.digest("SHA-256", bytes);
  return new Uint8Array(digest);
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  cryptoApi().getRandomValues(bytes);
  return bytes;
}

async function deriveBackupKey(passphrase, salt, iterations) {
  const subtle = cryptoApi().subtle;
  const material = await subtle.importKey("raw", utf8Encode(passphrase), { name: "PBKDF2" }, false, ["deriveKey"]);
  return await subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function normalizePassphrase(passphrase, forExport) {
  if (typeof passphrase !== "string") fail("Enter a backup passphrase.", "passphrase");
  if (passphrase.length > MAX_PASSPHRASE_LENGTH) fail("The passphrase is too long. Use 1024 characters or fewer.", "passphrase");
  if (forExport && passphrase.length < MIN_PASSPHRASE_LENGTH) {
    fail(`Use a passphrase with at least ${MIN_PASSPHRASE_LENGTH} characters.`, "passphrase");
  }
  if (!forExport && !passphrase.length) fail("Enter the backup passphrase.", "passphrase");
  return passphrase;
}

function isValidIsoDate(value) {
  return typeof value === "string" && value.length <= 40 && value.trim() === value && !Number.isNaN(Date.parse(value));
}

function isValidHttpUrl(value) {
  if (typeof value !== "string" || !value || value.length > 2048) return false;
  if (/[\s\u0000-\u001f\u007f]/.test(value)) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (!parsed.hostname || parsed.username || parsed.password) return false;
    if (parsed.search || parsed.hash) return false;
    const path = parsed.pathname.replace(/\/+$/, "");
    return !path || /^\/[A-Za-z0-9._~\-/]*$/.test(path);
  } catch {
    return false;
  }
}

export function validatePreferenceValue(key, value) {
  const spec = PREFERENCE_BY_KEY.get(key);
  if (!spec) fail(`Backup preference "${key}" is not supported.`, "validation");
  if (typeof value !== "string" || value.length > 16384 || value.includes("\u0000")) {
    fail(`Preference "${key}" has an invalid value.`, "validation");
  }
  if (spec.kind === "backend-url" && !isValidHttpUrl(value)) {
    fail("The backup has an invalid main backend URL.", "validation");
  }
  if (spec.kind === "optional-backend-url" && value !== "" && !isValidHttpUrl(value)) {
    fail("The backup has an invalid fallback backend URL.", "validation");
  }
  if (spec.kind === "boolean-string" && value !== "true" && value !== "false") {
    fail(`Preference "${key}" must be true or false.`, "validation");
  }
  if (spec.kind === "json-object") {
    let parsed;
    try {
      parsed = JSON.parse(value);
    } catch {
      fail(`Preference "${key}" is not valid JSON.`, "validation");
    }
    if (!isPlainObject(parsed)) fail(`Preference "${key}" has an invalid shape.`, "validation");
  }
  return value;
}

export function isBackupPreferenceKey(key) {
  return PREFERENCE_BY_KEY.has(key);
}

export function isAllowedBackupPath(path, options = {}) {
  if (typeof path !== "string" || !path || path.length > 400) return false;
  if (CORE_FILES.includes(path)) return true;
  if (SKILL_PATH_RE.test(path)) return true;
  if (path === BACKUP_FILES.mcp) return Boolean(options.allowSensitive);
  return false;
}

function validateMcpConfig(parsed) {
  if (!isPlainObject(parsed) || !isPlainObject(parsed.mcpServers)) {
    fail("The backup mcp.json has an invalid shape.", "validation");
  }
  const names = Object.keys(parsed.mcpServers);
  if (names.length > MAX_MCP_SERVERS) fail("The backup mcp.json has too many MCP servers.", "validation");
  for (const name of names) {
    const entry = parsed.mcpServers[name];
    if (!MCP_NAME_RE.test(name) || !isPlainObject(entry)) {
      fail("The backup mcp.json contains an invalid MCP server entry.", "validation");
    }
    if (entry.headers != null) {
      if (!isPlainObject(entry.headers) || Object.values(entry.headers).some((value) => typeof value !== "string")) {
        fail("The backup mcp.json contains invalid MCP headers.", "validation");
      }
    }
    if (entry.args != null && (!Array.isArray(entry.args) || entry.args.some((value) => typeof value !== "string"))) {
      fail("The backup mcp.json contains invalid MCP arguments.", "validation");
    }
    for (const field of ["command", "url", "description"]) {
      if (entry[field] != null && typeof entry[field] !== "string") {
        fail("The backup mcp.json contains an invalid MCP server field.", "validation");
      }
    }
    if (entry.enabled != null && typeof entry.enabled !== "boolean") {
      fail("The backup mcp.json contains an invalid MCP enabled flag.", "validation");
    }
  }
}

function validateJsonFile(path, content) {
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    fail(`The backup file "${path}" is not valid JSON.`, "validation");
  }
  if (path === BACKUP_FILES.projects) {
    if (!isPlainObject(parsed) || parsed.format !== "proxima-projects" || parsed.version !== 1 || !Array.isArray(parsed.projects) || !Array.isArray(parsed.chats)) {
      fail("The backup projects.json is not a supported Proxima projects store.", "validation");
    }
    if (parsed.projects.length > MAX_PROJECTS || parsed.chats.length > MAX_CHATS) {
      fail("The backup projects.json has more projects or chats than Proxima supports.", "validation");
    }
    const store = SpacesLib.parseProjectStore(content);
    if (!store.ok || store.projects.length !== parsed.projects.length || store.chats.length !== parsed.chats.length) {
      fail("The backup projects.json contains invalid project or chat entries.", "validation");
    }
    for (let index = 0; index < parsed.chats.length; index += 1) {
      const rawMessages = parsed.chats[index] && Array.isArray(parsed.chats[index].messages) ? parsed.chats[index].messages : [];
      if (rawMessages.length !== store.chats[index].messages.length) {
        fail("The backup projects.json contains an invalid chat message.", "validation");
      }
    }
  } else if (path === BACKUP_FILES.prompts) {
    if (!isPlainObject(parsed) || parsed.format !== "proxima-prompt-library" || parsed.version !== 1 || !Array.isArray(parsed.prompts)) {
      fail("The backup prompt-library.json is not a supported Proxima prompt store.", "validation");
    }
    if (parsed.prompts.length > MAX_PROMPTS) fail("The backup prompt-library.json has too many prompts.", "validation");
    const store = PromptLib.parsePromptStore(content);
    if (!store.ok || store.prompts.length !== parsed.prompts.length) {
      fail("The backup prompt-library.json contains invalid prompt entries.", "validation");
    }
  } else if (path === BACKUP_FILES.knowledge) {
    if (!isPlainObject(parsed) || parsed.format !== "proxima-knowledge" || parsed.version !== 1 || !Array.isArray(parsed.documents)) {
      fail("The backup knowledge.json is not a supported Proxima knowledge store.", "validation");
    }
    if (parsed.documents.length > MAX_KNOWLEDGE_DOCS) fail("The backup knowledge.json has too many documents.", "validation");
    const store = RagLib.parseKnowledgeStore(content);
    if (!store.ok || store.documents.length !== parsed.documents.length) {
      fail("The backup knowledge.json contains invalid document entries.", "validation");
    }
  } else if (path === BACKUP_FILES.skillsMeta) {
    if (!isPlainObject(parsed) || !Array.isArray(parsed.disabledSkills)) {
      fail("The backup skills-meta.json has an invalid shape.", "validation");
    }
    if (parsed.disabledSkills.length > MAX_LOCAL_SKILLS || parsed.disabledSkills.some((name) => typeof name !== "string" || !SKILL_NAME_RE.test(name))) {
      fail("The backup skills-meta.json contains invalid skill names.", "validation");
    }
  } else if (path === BACKUP_FILES.mcp) {
    validateMcpConfig(parsed);
  }
}

function validateSkillContent(path, content) {
  const trimmed = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!trimmed) fail(`The backup skill "${path}" is empty.`, "validation");
  const head = trimmed.slice(0, 300).toLowerCase();
  if (head.startsWith("<!doctype html") || head.startsWith("<html")) {
    fail(`The backup skill "${path}" looks like a web page, not a SKILL.md file.`, "validation");
  }
}

function validateFileContent(path, content) {
  if (typeof content !== "string") fail(`Backup file "${path}" is missing its text.`, "validation");
  if (content.includes("\u0000")) fail(`Backup file "${path}" contains binary data.`, "validation");
  const bytes = utf8Encode(content);
  let limit = MAX_GENERIC_FILE_BYTES;
  if (SKILL_PATH_RE.test(path)) limit = MAX_SKILL_BYTES;
  else if (path === BACKUP_FILES.mcp) limit = MAX_MCP_BYTES;
  else if (path === BACKUP_FILES.skillsMeta) limit = 256 * 1024;
  if (bytes.length > limit) fail(`Backup file "${path}" is too large.`, "validation");
  if (path.endsWith(".json")) validateJsonFile(path, content);
  else validateSkillContent(path, content);
  return bytes.length;
}

function computeSummary(files, preferences, includesSensitive) {
  let projects = 0;
  let chats = 0;
  let prompts = 0;
  let skills = 0;
  let documents = 0;
  let mcpServers = 0;
  for (const file of files) {
    if (file.path === BACKUP_FILES.projects) {
      try {
        const parsed = JSON.parse(file.content);
        projects = Array.isArray(parsed.projects) ? parsed.projects.length : 0;
        chats = Array.isArray(parsed.chats) ? parsed.chats.length : 0;
      } catch {
        /* validated above; keep zero fallback */
      }
    } else if (file.path === BACKUP_FILES.prompts) {
      try {
        const parsed = JSON.parse(file.content);
        prompts = Array.isArray(parsed.prompts) ? parsed.prompts.filter((item) => item && item.builtIn !== true).length : 0;
      } catch {
        /* validated above */
      }
    } else if (file.path === BACKUP_FILES.knowledge) {
      try {
        const parsed = JSON.parse(file.content);
        documents = Array.isArray(parsed.documents) ? parsed.documents.length : 0;
      } catch {
        /* validated above */
      }
    } else if (file.path === BACKUP_FILES.mcp) {
      try {
        const parsed = JSON.parse(file.content);
        mcpServers = Object.keys(parsed.mcpServers || {}).length;
      } catch {
        /* validated above */
      }
    } else if (SKILL_PATH_RE.test(file.path)) {
      skills += 1;
    }
  }
  return {
    files: files.length,
    preferences: preferences.length,
    projects,
    chats,
    prompts,
    skills,
    documents,
    mcpServers,
    includesSensitive: Boolean(includesSensitive),
  };
}

export function validateBackupPayload(payload) {
  if (!isPlainObject(payload)) fail("The backup content has an invalid shape.", "validation");
  if (payload.format !== BACKUP_PAYLOAD_FORMAT) fail("This does not contain a Proxima local backup.", "validation");
  if (payload.version !== BACKUP_VERSION) fail("This backup version is not supported.", "version");
  if (!isValidIsoDate(payload.createdAt)) fail("The backup has an invalid creation date.", "validation");
  if (typeof payload.appVersion !== "string" || payload.appVersion.length > 40) {
    fail("The backup has an invalid app version.", "validation");
  }
  if (typeof payload.includesSensitive !== "boolean") fail("The backup is missing its sensitive-data flag.", "validation");
  if (!Array.isArray(payload.files)) fail("The backup file list is missing.", "validation");
  if (payload.files.length > MAX_PAYLOAD_FILES) fail("The backup has too many files.", "validation");
  if (!Array.isArray(payload.preferences)) fail("The backup preference list is missing.", "validation");
  if (payload.preferences.length > MAX_PAYLOAD_PREFERENCES) fail("The backup has too many preferences.", "validation");

  const seenPaths = new Set();
  const files = [];
  let totalBytes = 0;
  let skillCount = 0;
  for (const entry of payload.files) {
    if (!isPlainObject(entry) || typeof entry.path !== "string") fail("A backup file entry is invalid.", "validation");
    const path = entry.path;
    if (seenPaths.has(path)) fail(`The backup lists "${path}" more than once.`, "validation");
    if (!isAllowedBackupPath(path, { allowSensitive: payload.includesSensitive })) {
      if (path === BACKUP_FILES.mcp && !payload.includesSensitive) {
        fail("This backup contains sensitive MCP config, but it is not marked as a sensitive backup.", "validation");
      }
      fail(`The backup contains an unsupported file path: "${path}".`, "validation");
    }
    if (SKILL_PATH_RE.test(path)) {
      skillCount += 1;
      if (skillCount > MAX_LOCAL_SKILLS) fail("The backup has too many local skills.", "validation");
    }
    const bytes = validateFileContent(path, entry.content);
    totalBytes += bytes;
    if (totalBytes > MAX_TOTAL_CONTENT_BYTES) fail("The backup content is too large to restore safely.", "validation");
    seenPaths.add(path);
    files.push({ path, content: entry.content });
  }

  const seenPrefs = new Set();
  const preferences = [];
  for (const entry of payload.preferences) {
    if (!isPlainObject(entry) || typeof entry.key !== "string") fail("A backup preference entry is invalid.", "validation");
    if (seenPrefs.has(entry.key)) fail(`The backup lists preference "${entry.key}" more than once.`, "validation");
    validatePreferenceValue(entry.key, entry.value);
    seenPrefs.add(entry.key);
    preferences.push({ key: entry.key, value: entry.value });
  }

  return {
    format: BACKUP_PAYLOAD_FORMAT,
    version: BACKUP_VERSION,
    createdAt: payload.createdAt,
    appVersion: payload.appVersion,
    includesSensitive: payload.includesSensitive,
    files,
    preferences,
    summary: computeSummary(files, preferences, payload.includesSensitive),
  };
}

export function buildBackupPayload({
  files = [],
  preferences = {},
  includesSensitive = false,
  appVersion = "",
  createdAt = new Date().toISOString(),
} = {}) {
  const fileList = Array.isArray(files)
    ? files.map((entry) => ({ path: entry && entry.path, content: entry && entry.content }))
    : Object.entries(files || {}).map(([path, content]) => ({ path, content }));
  const prefList = Array.isArray(preferences)
    ? preferences.map((entry) => ({ key: entry && entry.key, value: entry && entry.value }))
    : Object.entries(preferences || {}).map(([key, value]) => ({ key, value }));
  return validateBackupPayload({
    format: BACKUP_PAYLOAD_FORMAT,
    version: BACKUP_VERSION,
    createdAt,
    appVersion: typeof appVersion === "string" ? appVersion : "",
    includesSensitive: Boolean(includesSensitive),
    files: fileList,
    preferences: prefList,
  });
}

function canonicalAad(header, plaintextSha256) {
  return utf8Encode(
    JSON.stringify({
      format: header.format,
      version: header.version,
      createdAt: header.createdAt,
      cipher: header.cipher,
      kdf: {
        name: header.kdf.name,
        hash: header.kdf.hash,
        iterations: header.kdf.iterations,
        salt: header.kdf.salt,
      },
      iv: header.iv,
      tagLength: header.tagLength,
      plaintextSha256,
    }),
  );
}

export async function createBackupArchive(payload, passphrase, options = {}) {
  const secret = normalizePassphrase(passphrase, true);
  const iterations = options.iterations == null ? PBKDF2_ITERATIONS : Number(options.iterations);
  if (!Number.isInteger(iterations) || iterations < MIN_PBKDF2_ITERATIONS || iterations > MAX_PBKDF2_ITERATIONS) {
    fail("Backup key derivation parameters are out of range.", "crypto");
  }
  const normalized = validateBackupPayload(payload);
  const plaintext = utf8Encode(JSON.stringify(normalized));
  if (plaintext.length > MAX_TOTAL_CONTENT_BYTES) fail("The backup content is too large to encrypt safely.", "size");
  const plaintextSha = bytesToBase64(await sha256(plaintext));
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const header = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: normalized.createdAt,
    cipher: "AES-256-GCM",
    kdf: {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations,
      salt: bytesToBase64(salt),
    },
    iv: bytesToBase64(iv),
    tagLength: TAG_BITS,
  };
  const key = await deriveBackupKey(secret, salt, iterations);
  const aad = canonicalAad(header, plaintextSha);
  let encrypted;
  try {
    encrypted = new Uint8Array(
      await cryptoApi().subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad, tagLength: TAG_BITS }, key, plaintext),
    );
  } catch {
    fail("Could not encrypt the backup on this device.", "crypto");
  }
  const ciphertextSha = bytesToBase64(await sha256(encrypted));
  const container = {
    ...header,
    integrity: {
      algorithm: "SHA-256",
      plaintextSha256: plaintextSha,
      ciphertextSha256: ciphertextSha,
    },
    ciphertext: bytesToBase64(encrypted),
  };
  return `${JSON.stringify(container, null, 2)}\n`;
}

function decodedField(value, label, expectedLength) {
  const bytes = base64ToBytes(value, label);
  if (expectedLength != null && bytes.length !== expectedLength) fail(`The backup ${label} has an invalid length.`, "integrity");
  return bytes;
}

export function parseBackupContainer(text) {
  if (typeof text !== "string" || !text.length) fail("This file is empty. Choose a Proxima .proxima backup file.", "format");
  if (utf8Encode(text).length > MAX_ARCHIVE_BYTES) fail("The backup file is too large to restore safely.", "size");
  let doc;
  try {
    doc = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    fail("This file is not a valid Proxima backup archive.", "format");
  }
  if (!isPlainObject(doc) || doc.format !== BACKUP_FORMAT) {
    fail("This file is not a Proxima backup archive.", "format");
  }
  if (doc.version !== BACKUP_VERSION) fail("This backup uses an unsupported format version.", "version");
  if (doc.cipher !== "AES-256-GCM") fail("This backup uses an unsupported cipher.", "format");
  if (!isValidIsoDate(doc.createdAt)) fail("The backup archive has an invalid date.", "integrity");
  if (!isPlainObject(doc.kdf) || doc.kdf.name !== "PBKDF2" || doc.kdf.hash !== "SHA-256") {
    fail("This backup uses an unsupported key derivation method.", "format");
  }
  if (!Number.isInteger(doc.kdf.iterations) || doc.kdf.iterations < MIN_PBKDF2_ITERATIONS || doc.kdf.iterations > MAX_PBKDF2_ITERATIONS) {
    fail("The backup key derivation parameters are not safe to use.", "integrity");
  }
  if (doc.tagLength !== TAG_BITS) fail("The backup cipher settings are not supported.", "format");
  decodedField(doc.kdf.salt, "salt", SALT_BYTES);
  decodedField(doc.iv, "IV", IV_BYTES);
  if (!isPlainObject(doc.integrity) || doc.integrity.algorithm !== "SHA-256") {
    fail("The backup archive is missing its integrity data.", "integrity");
  }
  decodedField(doc.integrity.plaintextSha256, "plaintext checksum", HASH_BYTES);
  decodedField(doc.integrity.ciphertextSha256, "ciphertext checksum", HASH_BYTES);
  const ciphertext = decodedField(doc.ciphertext, "encrypted content");
  if (ciphertext.length < GCM_TAG_BYTES + 1) fail("The backup encrypted content is too short.", "integrity");
  return doc;
}

export async function readBackupArchive(text, passphrase) {
  const container = parseBackupContainer(text);
  const secret = normalizePassphrase(passphrase, false);
  const ciphertext = base64ToBytes(container.ciphertext, "encrypted content");
  const ciphertextSha = bytesToBase64(await sha256(ciphertext));
  if (ciphertextSha !== container.integrity.ciphertextSha256) {
    fail("Backup archive failed its integrity check. It may be damaged or edited.", "integrity");
  }
  const salt = base64ToBytes(container.kdf.salt, "salt");
  const iv = base64ToBytes(container.iv, "IV");
  const key = await deriveBackupKey(secret, salt, container.kdf.iterations);
  const aad = canonicalAad(container, container.integrity.plaintextSha256);
  let decrypted;
  try {
    decrypted = new Uint8Array(
      await cryptoApi().subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad, tagLength: TAG_BITS }, key, ciphertext),
    );
  } catch {
    fail("Could not unlock the backup. The passphrase is wrong or the archive was changed.", "unlock");
  }
  const plaintextSha = bytesToBase64(await sha256(decrypted));
  if (plaintextSha !== container.integrity.plaintextSha256) {
    fail("Backup archive failed its integrity check. It may be damaged or edited.", "integrity");
  }
  if (decrypted.length > MAX_TOTAL_CONTENT_BYTES * 1.5) {
    fail("The backup content is too large to restore safely.", "size");
  }
  let parsed;
  try {
    parsed = JSON.parse(utf8Decode(decrypted));
  } catch {
    fail("The backup content could not be read.", "integrity");
  }
  return validateBackupPayload(parsed);
}

export function backupFileName(createdAt = new Date().toISOString()) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) fail("The backup date is invalid.", "validation");
  const iso = date.toISOString();
  return `proxima-backup-${iso.slice(0, 10)}-${iso.slice(11, 16).replace(":", "")}.proxima`;
}

function deepEqual(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return false;
    return left.every((item, index) => deepEqual(item, right[index]));
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every((key) => hasOwn(right, key) && deepEqual(left[key], right[key]));
  }
  return false;
}

function currentError(label) {
  fail(`The current local ${label} could not be read. Choose Replace to restore it, or repair the file first.`, "current");
}

function parseCurrentProjects(text) {
  if (text == null) return { projects: [], chats: [] };
  const parsed = SpacesLib.parseProjectStore(text);
  if (!parsed.ok) currentError("projects.json");
  return { projects: parsed.projects, chats: parsed.chats };
}

function storeText(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function mergeProjectsStore(currentText, incomingText, stats) {
  const current = parseCurrentProjects(currentText);
  const incoming = SpacesLib.parseProjectStore(incomingText);
  if (!incoming.ok) fail("The backup projects.json could not be read.", "validation");
  const projects = current.projects.slice();
  const projectIndex = new Map(projects.map((item, index) => [item.id, index]));
  const incomingProjectCount = incoming.projects.filter((item) => !projectIndex.has(item.id)).length;
  if (projects.length + incomingProjectCount > MAX_PROJECTS) {
    fail(
      `Merge needs ${projects.length + incomingProjectCount} projects, but Proxima keeps up to ${MAX_PROJECTS}. Choose Replace or remove local projects first.`,
      "limit",
    );
  }
  const incomingChatCount = incoming.chats.filter((item) => !current.chats.some((chat) => chat.id === item.id)).length;
  if (current.chats.length + incomingChatCount > MAX_CHATS) {
    fail(
      `Merge needs ${current.chats.length + incomingChatCount} chats, but Proxima keeps up to ${MAX_CHATS}. Choose Replace or remove local chats first.`,
      "limit",
    );
  }
  for (const archiveProject of incoming.projects) {
    if (!projectIndex.has(archiveProject.id)) {
      projectIndex.set(archiveProject.id, projects.length);
      projects.push(archiveProject);
      stats.added.projects += 1;
    } else {
      const index = projectIndex.get(archiveProject.id);
      const localProject = projects[index];
      if (deepEqual(localProject, archiveProject)) continue;
      if (Date.parse(archiveProject.updatedAt || 0) > Date.parse(localProject.updatedAt || 0)) {
        projects[index] = archiveProject;
        stats.updated.projects += 1;
      } else {
        stats.conflicts += 1;
      }
    }
  }
  const chats = current.chats.slice();
  const chatIndex = new Map(chats.map((item, index) => [item.id, index]));
  for (const archiveChat of incoming.chats) {
    if (!chatIndex.has(archiveChat.id)) {
      chatIndex.set(archiveChat.id, chats.length);
      chats.push(archiveChat);
      stats.added.chats += 1;
    } else {
      const index = chatIndex.get(archiveChat.id);
      const localChat = chats[index];
      if (deepEqual(localChat, archiveChat)) continue;
      if (Date.parse(archiveChat.updatedAt || 0) > Date.parse(localChat.updatedAt || 0)) {
        chats[index] = archiveChat;
        stats.updated.chats += 1;
      } else {
        stats.conflicts += 1;
      }
    }
  }
  const built = SpacesLib.buildProjectStore(projects, chats);
  return storeText(built);
}

function parsePromptStoreOrThrow(text, label, isCurrent) {
  const parsed = PromptLib.parsePromptStore(text);
  if (!parsed.ok) {
    if (isCurrent) currentError(label);
    fail(`The backup prompt-library.json could not be read.`, "validation");
  }
  return parsed.prompts;
}

function mergePromptLibrary(currentText, incomingText, stats) {
  let localPrompts;
  if (currentText == null) {
    localPrompts = PromptLib.defaultPrompts();
  } else {
    const parsed = parsePromptStoreOrThrow(currentText, "prompt-library.json", true);
    localPrompts = PromptLib.mergeDefaultPrompts(parsed);
  }
  const archivePrompts = parsePromptStoreOrThrow(incomingText, "prompt-library.json", false);
  const pristineDefaults = new Map(PromptLib.defaultPrompts().map((item) => [item.id, item]));
  const localById = new Map(localPrompts.map((item) => [item.id, item]));
  const incomingPromptCount = archivePrompts.filter((item) => !localById.has(item.id)).length;
  if (localPrompts.length + incomingPromptCount > MAX_PROMPTS) {
    fail(
      `Merge needs ${localPrompts.length + incomingPromptCount} prompts, but Proxima keeps up to ${MAX_PROMPTS}. Choose Replace or remove local prompts first.`,
      "limit",
    );
  }
  for (const archivePrompt of archivePrompts) {
    const existing = localById.get(archivePrompt.id);
    if (!existing) {
      const copy = { ...archivePrompt };
      localPrompts.push(copy);
      localById.set(copy.id, copy);
      stats.added.prompts += 1;
      continue;
    }
    if (deepEqual(existing, archivePrompt)) continue;
    const pristine = pristineDefaults.get(archivePrompt.id);
    const localIsPristine = Boolean(pristine && deepEqual(existing, pristine));
    if (localIsPristine) {
      const index = localPrompts.findIndex((item) => item.id === archivePrompt.id);
      if (index >= 0) {
        const copy = { ...archivePrompt };
        localPrompts[index] = copy;
        localById.set(copy.id, copy);
        stats.updated.prompts += 1;
      }
    } else {
      stats.conflicts += 1;
    }
  }
  return storeText(PromptLib.buildPromptStore(localPrompts));
}

function mergeKnowledgeStore(currentText, incomingText, stats) {
  let localDocuments = [];
  if (currentText != null) {
    const parsedCurrent = RagLib.parseKnowledgeStore(currentText);
    if (!parsedCurrent.ok) currentError("knowledge.json");
    localDocuments = parsedCurrent.documents.slice();
  }
  const parsedArchive = RagLib.parseKnowledgeStore(incomingText);
  if (!parsedArchive.ok) fail("The backup knowledge.json could not be read.", "validation");
  const indexById = new Map(localDocuments.map((item, index) => [item.id, index]));
  const incomingDocCount = parsedArchive.documents.filter((item) => !indexById.has(item.id)).length;
  if (localDocuments.length + incomingDocCount > MAX_KNOWLEDGE_DOCS) {
    fail(
      `Merge needs ${localDocuments.length + incomingDocCount} Knowledge Shelf documents, but Proxima keeps up to ${MAX_KNOWLEDGE_DOCS}. Choose Replace or remove local documents first.`,
      "limit",
    );
  }
  for (const archiveDoc of parsedArchive.documents) {
    if (!indexById.has(archiveDoc.id)) {
      indexById.set(archiveDoc.id, localDocuments.length);
      localDocuments.push(archiveDoc);
      stats.added.knowledge += 1;
    } else {
      const index = indexById.get(archiveDoc.id);
      const localDoc = localDocuments[index];
      if (deepEqual(localDoc, archiveDoc)) continue;
      if (Date.parse(archiveDoc.updatedAt || 0) > Date.parse(localDoc.updatedAt || 0)) {
        localDocuments[index] = archiveDoc;
        stats.updated.knowledge += 1;
      } else {
        stats.conflicts += 1;
      }
    }
  }
  return storeText(RagLib.buildKnowledgeStore(localDocuments));
}

function parseSkillsMeta(text, isCurrent) {
  if (text == null) return [];
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    if (isCurrent) currentError("skills-meta.json");
    fail("The backup skills-meta.json is not valid JSON.", "validation");
  }
  if (!isPlainObject(doc) || !Array.isArray(doc.disabledSkills)) {
    if (isCurrent) currentError("skills-meta.json");
    fail("The backup skills-meta.json has an invalid shape.", "validation");
  }
  return [...new Set(doc.disabledSkills.filter((name) => typeof name === "string" && SKILL_NAME_RE.test(name)))];
}

function collectSkillFiles(fileMap) {
  const skills = new Map();
  for (const [path, content] of Object.entries(fileMap || {})) {
    const match = SKILL_PATH_RE.exec(path);
    if (match && typeof content === "string") skills.set(match[1], content);
  }
  return skills;
}

function mergeSkills(currentFiles, archiveFiles, writes, stats) {
  const currentSkills = collectSkillFiles(currentFiles);
  const archiveSkills = collectSkillFiles(archiveFiles);
  const hasArchiveMeta = hasOwn(archiveFiles, BACKUP_FILES.skillsMeta);
  if (!archiveSkills.size && !hasArchiveMeta) return;
  const currentDisabled = parseSkillsMeta(currentFiles[BACKUP_FILES.skillsMeta], true);
  const archiveDisabled = parseSkillsMeta(archiveFiles[BACKUP_FILES.skillsMeta], false);
  const disabled = new Set(currentDisabled);
  const incomingSkillCount = [...archiveSkills.keys()].filter((name) => !currentSkills.has(name)).length;
  if (currentSkills.size + incomingSkillCount > MAX_LOCAL_SKILLS) {
    fail(
      `Merge needs ${currentSkills.size + incomingSkillCount} local skills, but Proxima keeps up to ${MAX_LOCAL_SKILLS}. Choose Replace or remove local skills first.`,
      "limit",
    );
  }
  let added = 0;
  for (const [name, content] of archiveSkills.entries()) {
    const path = `proxima/skills/${name}/SKILL.md`;
    if (!currentSkills.has(name)) {
      writes.push({ path, content });
      added += 1;
      stats.added.skills += 1;
      if (archiveDisabled.includes(name)) disabled.add(name);
      else disabled.delete(name);
    } else {
      const localContent = String(currentSkills.get(name)).replace(/\r\n/g, "\n").trim();
      const incomingContent = content.replace(/\r\n/g, "\n").trim();
      if (localContent !== incomingContent) stats.conflicts += 1;
    }
  }
  if (added > 0) {
    const liveNames = new Set([...currentSkills.keys(), ...archiveSkills.keys()]);
    const cleaned = [...disabled].filter((name) => liveNames.has(name)).sort();
    writes.push({
      path: BACKUP_FILES.skillsMeta,
      content: `${JSON.stringify({ disabledSkills: cleaned }, null, 2)}\n`,
    });
  }
}

function mergeMcpFile(currentText, incomingText, stats) {
  let localServers = {};
  if (currentText != null) {
    let doc;
    try {
      doc = JSON.parse(currentText);
    } catch {
      currentError("mcp.json");
    }
    if (!isPlainObject(doc) || !isPlainObject(doc.mcpServers)) currentError("mcp.json");
    localServers = doc.mcpServers;
  }
  const archiveDoc = JSON.parse(incomingText);
  const merged = { ...localServers };
  for (const [name, server] of Object.entries(archiveDoc.mcpServers)) {
    if (!hasOwn(localServers, name)) {
      merged[name] = server;
      stats.added.mcpServers += 1;
    } else if (!deepEqual(localServers[name], server)) {
      stats.conflicts += 1;
    }
  }
  return `${JSON.stringify({ mcpServers: merged }, null, 2)}\n`;
}

function emptyStats() {
  const bucket = () => ({
    projects: 0,
    chats: 0,
    prompts: 0,
    skills: 0,
    knowledge: 0,
    mcpServers: 0,
    preferences: 0,
  });
  return {
    added: bucket(),
    updated: bucket(),
    removed: { skills: 0, files: 0, preferences: 0 },
    conflicts: 0,
  };
}

function countSummaryStats(summary, stats, target) {
  stats[target].projects = summary.projects;
  stats[target].chats = summary.chats;
  stats[target].prompts = summary.prompts;
  stats[target].skills = summary.skills;
  stats[target].knowledge = summary.documents;
  stats[target].mcpServers = summary.mcpServers;
}

export function planRestore({ mode, archive: rawArchive, current = {} } = {}) {
  const archive = validateBackupPayload(rawArchive);
  if (mode !== "merge" && mode !== "replace") fail("Choose Merge or Replace for this restore.", "mode");
  const currentFiles = isPlainObject(current.files) ? { ...current.files } : {};
  const currentPrefs = isPlainObject(current.preferences) ? { ...current.preferences } : {};
  const archiveFiles = {};
  for (const file of archive.files) archiveFiles[file.path] = file.content;
  const archivePrefs = {};
  for (const pref of archive.preferences) archivePrefs[pref.key] = pref.value;
  const writes = [];
  const removals = [];
  const preferenceWrites = [];
  const preferenceRemovals = [];
  const stats = emptyStats();

  if (mode === "replace") {
    for (const file of archive.files) writes.push({ path: file.path, content: file.content });
    countSummaryStats(archive.summary, stats, "added");
    stats.added.preferences = archive.preferences.length;
    for (const pref of archive.preferences) preferenceWrites.push({ key: pref.key, value: pref.value });
    const archivePaths = new Set(archive.files.map((item) => item.path));
    for (const path of Object.keys(currentFiles)) {
      if (!CORE_FILES.includes(path) && !SKILL_PATH_RE.test(path) && path !== BACKUP_FILES.mcp) continue;
      if (path === BACKUP_FILES.mcp && !archive.includesSensitive) continue;
      if (!archivePaths.has(path)) {
        removals.push({ path, recursive: false });
        if (SKILL_PATH_RE.test(path)) {
          const name = SKILL_PATH_RE.exec(path)[1];
          removals.push({ path: `proxima/skills/${name}`, recursive: true });
          stats.removed.skills += 1;
        } else {
          stats.removed.files += 1;
        }
      }
    }
    for (const key of BACKUP_PREFERENCE_KEYS) {
      if (hasOwn(currentPrefs, key) && !hasOwn(archivePrefs, key)) {
        preferenceRemovals.push(key);
        stats.removed.preferences += 1;
      }
    }
    return { mode, writes, removals, preferenceWrites, preferenceRemovals, stats, includesSensitive: archive.includesSensitive };
  }

  if (hasOwn(archiveFiles, BACKUP_FILES.projects)) {
    writes.push({
      path: BACKUP_FILES.projects,
      content: mergeProjectsStore(currentFiles[BACKUP_FILES.projects] ?? null, archiveFiles[BACKUP_FILES.projects], stats),
    });
  }
  if (hasOwn(archiveFiles, BACKUP_FILES.prompts)) {
    writes.push({
      path: BACKUP_FILES.prompts,
      content: mergePromptLibrary(currentFiles[BACKUP_FILES.prompts] ?? null, archiveFiles[BACKUP_FILES.prompts], stats),
    });
  }
  if (hasOwn(archiveFiles, BACKUP_FILES.knowledge)) {
    writes.push({
      path: BACKUP_FILES.knowledge,
      content: mergeKnowledgeStore(currentFiles[BACKUP_FILES.knowledge] ?? null, archiveFiles[BACKUP_FILES.knowledge], stats),
    });
  }
  mergeSkills(currentFiles, archiveFiles, writes, stats);
  if (archive.includesSensitive && hasOwn(archiveFiles, BACKUP_FILES.mcp)) {
    writes.push({
      path: BACKUP_FILES.mcp,
      content: mergeMcpFile(currentFiles[BACKUP_FILES.mcp] ?? null, archiveFiles[BACKUP_FILES.mcp], stats),
    });
  }
  for (const pref of archive.preferences) {
    if (!hasOwn(currentPrefs, pref.key)) {
      preferenceWrites.push({ key: pref.key, value: pref.value });
      stats.added.preferences += 1;
    } else if (currentPrefs[pref.key] !== pref.value) {
      stats.conflicts += 1;
    }
  }
  return { mode, writes, removals, preferenceWrites, preferenceRemovals, stats, includesSensitive: archive.includesSensitive };
}

function countLabel(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function restoreSummaryText(mode, stats) {
  const added = (stats && stats.added) || {};
  const updated = (stats && stats.updated) || {};
  const removed = (stats && stats.removed) || {};
  const parts = [];
  const push = (count, singular, plural) => {
    if (count > 0) parts.push(countLabel(count, singular, plural));
  };
  if (mode === "replace") {
    push(added.projects || 0, "project");
    push(added.chats || 0, "chat");
    push(added.prompts || 0, "custom prompt");
    push(added.skills || 0, "local skill");
    push(added.knowledge || 0, "knowledge document");
    push(added.mcpServers || 0, "MCP server");
    push(added.preferences || 0, "preference");
    push(removed.skills || 0, "old skill");
    if (!parts.length) parts.push("empty backup");
    return `Restored with Replace: ${parts.join(", ")}.`;
  }
  push(added.projects || 0, "project");
  push(updated.projects || 0, "updated project", "updated projects");
  push(added.chats || 0, "chat");
  push(updated.chats || 0, "updated chat");
  push(added.prompts || 0, "custom prompt");
  push(updated.prompts || 0, "updated prompt");
  push(added.skills || 0, "local skill");
  push(added.knowledge || 0, "knowledge document");
  push(updated.knowledge || 0, "updated document");
  push(added.mcpServers || 0, "MCP server");
  push(added.preferences || 0, "preference");
  const conflicts = (stats && stats.conflicts) || 0;
  if (conflicts > 0) parts.push(`${countLabel(conflicts, "conflict")} kept local`);
  if (!parts.length) return "Restored with Merge: your local state already matches this backup.";
  return `Restored with Merge: ${parts.join(", ")}.`;
}
