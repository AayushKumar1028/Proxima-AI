import { open, save } from "@tauri-apps/plugin-dialog";
import { readDir, readTextFile, writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { fetch as httpFetch } from "@tauri-apps/plugin-http";

const DEFAULT_BACKEND_URL = "http://localhost:8000";
const STORAGE_KEY = "proxima.desktop.backendUrl";
const ONBOARDING_STORAGE_KEY = "proxima.desktop.onboarding";
const WIZARD_PROVIDERS = [
  { key: "gemini", provider: "gemini", worker: "gemini", label: "Gemini", fallback: "General reasoning and drafting." },
  { key: "claude", provider: "claude", worker: "claude", label: "Claude", fallback: "Code drafting, review, and reasoning." },
  { key: "chatgpt", provider: "openai", worker: "chatgpt", label: "ChatGPT", fallback: "General reasoning, drafting, and code fallback." },
  { key: "copilot", provider: "copilot", worker: "github_copilot", label: "GitHub Copilot", fallback: "Code drafting with a token or local Copilot CLI." },
  { key: "perplexity", provider: "perplexity", worker: "perplexity", label: "Perplexity", fallback: "Web-grounded research briefs." },
  { key: "grok", provider: "grok", worker: null, label: "Grok", fallback: "General reasoning, drafting, and fallback code." },
];
const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_LOCAL_FILES = 30;
const MAX_REWRITE_CODE_CHARS = 60000;
const WEBSITE_EXTENSIONS = [
  "html", "htm", "css", "scss", "js", "mjs", "cjs", "jsx", "ts", "tsx",
  "json", "md", "txt", "svg", "xml", "vue", "svelte", "astro", "yml", "yaml",
];
const TEXT_EXTENSIONS = new Set([
  ...WEBSITE_EXTENSIONS,
  "less", "sass", "mdx", "toml", "py", "rb", "php", "java", "c", "h", "cpp", "hpp",
  "cs", "go", "rs", "sh", "sql",
]);
const DIALOG_FILTERS = [
  { name: "Website files", extensions: WEBSITE_EXTENSIONS },
  { name: "All files", extensions: ["*"] },
];

const state = {
  backendUrl: DEFAULT_BACKEND_URL,
  files: [],
  activePath: null,
  rewrite: null,
  testing: false,
  providers: null,
  providersLoaded: false,
  providerMessages: {},
  routing: null,
  routingLoaded: false,
  workers: null,
  skills: null,
  mcp: null,
  wizardMessages: {},
  onboarding: { completed: false, name: "", tone: "", role: "", completed_at: null },
  onboardingReopen: false,
  wizardStep: 1,
  chat: { messages: [], busy: false },
};

const dom = {};

const DOM_IDS = {
  settingsToggle: "settings-toggle",
  settingsPanel: "settings-panel",
  backendChip: "backend-chip",
  backendChipUrl: "backend-chip-url",
  settingsForm: "settings-form",
  backendUrl: "backend-url",
  settingsReset: "settings-reset",
  settingsTest: "settings-test",
  settingsStatus: "settings-status",
  settingsPaneConnection: "settings-pane-connection",
  settingsPaneProviders: "settings-pane-providers",
  settingsPaneRouting: "settings-pane-routing",
  settingsPaneOnboarding: "settings-pane-onboarding",
  routingTable: "routing-table",
  routingStatus: "routing-status",
  routingReset: "routing-reset",
  settingsOnboarding: "settings-onboarding",
  tabChat: "tab-chat",
  chatGreeting: "chat-greeting",
  chatLede: "chat-lede",
  chatThread: "chat-thread",
  chatEmpty: "chat-empty",
  chatEmptyTitle: "chat-empty-title",
  chatEmptyDesc: "chat-empty-desc",
  chatForm: "chat-form",
  chatInput: "chat-input",
  chatSend: "chat-send",
  chatStatus: "chat-status",
  onboarding: "onboarding",
  onboardingName: "onboarding-name",
  onboardingTone: "onboarding-tone",
  onboardingRole: "onboarding-role",
  onboardingStepStatus: "onboarding-step-status",
  onboardingProviderStatus: "onboarding-provider-status",
  onboardingProviders: "onboarding-providers",
  onboardingSkillsMeta: "onboarding-skills-meta",
  onboardingSkillsStatus: "onboarding-skills-status",
  onboardingSkills: "onboarding-skills",
  onboardingAddSkill: "onboarding-add-skill",
  onboardingSkillForm: "onboarding-skill-form",
  onboardingSkillName: "onboarding-skill-name",
  onboardingSkillContent: "onboarding-skill-content",
  onboardingSkillFile: "onboarding-skill-file",
  onboardingSkillFolder: "onboarding-skill-folder",
  onboardingSkillSave: "onboarding-skill-save",
  onboardingSkillOverwrite: "onboarding-skill-overwrite",
  onboardingMcpMeta: "onboarding-mcp-meta",
  onboardingMcpStatus: "onboarding-mcp-status",
  onboardingMcp: "onboarding-mcp",
  onboardingAddMcp: "onboarding-add-mcp",
  onboardingMcpForm: "onboarding-mcp-form",
  onboardingMcpName: "onboarding-mcp-name",
  onboardingMcpTarget: "onboarding-mcp-target",
  onboardingMcpArgs: "onboarding-mcp-args",
  onboardingMcpEnabled: "onboarding-mcp-enabled",
  onboardingMcpSave: "onboarding-mcp-save",
  onboardingSkip: "onboarding-skip",
  onboardingBack: "onboarding-back",
  onboardingNext: "onboarding-next",
  onboardingFinish: "onboarding-finish",
  providersStatus: "providers-status",
  providersList: "providers-list",
  providerRouting: "provider-routing",
  pickFiles: "pick-files",
  pickFolder: "pick-folder",
  pickStatus: "pick-status",
  rewriteFileList: "rewrite-file-list",
  rewriteEditor: "rewrite-editor",
  rewriteCode: "rewrite-code",
  rewriteFileMeta: "rewrite-file-meta",
  rewriteInstructions: "rewrite-instructions",
  rewriteRun: "rewrite-run",
  rewritePath: "rewrite-path",
  rewriteBackendEcho: "rewrite-backend-echo",
  rewriteStatus: "rewrite-status",
  rewriteResult: "rewrite-result",
  rewriteProvider: "rewrite-provider",
  rewriteResultSub: "rewrite-result-sub",
  rewriteOutput: "rewrite-output",
  rewriteSaveStatus: "rewrite-save-status",
  rewriteBackup: "rewrite-backup",
  rewriteSave: "rewrite-save",
  pptxForm: "pptx-form",
  pptxTopic: "pptx-topic",
  pptxSlides: "pptx-slides",
  pptxSubmit: "pptx-submit",
  pptxStatus: "pptx-status",
  pptxResult: "pptx-result",
  studyForm: "study-form",
  studyTopic: "study-topic",
  studyCount: "study-count",
  studyNotes: "study-notes",
  studySubmit: "study-submit",
  studyStatus: "study-status",
  studyResult: "study-result",
  modelForm: "model-form",
  modelDims: "model-dims",
  modelPromptWrap: "model-prompt-wrap",
  modelPrompt: "model-prompt",
  modelWidth: "model-width",
  modelDepth: "model-depth",
  modelHeight: "model-height",
  modelThickness: "model-thickness",
  modelLip: "model-lip",
  modelLean: "model-lean",
  modelSubmit: "model-submit",
  modelStatus: "model-status",
  modelResult: "model-result",
};

/* ---- Small helpers ------------------------------------------------------- */

function htmlEl(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}

async function copyText(text) {
  const value = String(text ?? "");
  if (window.isSecureContext && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to the legacy path (plain HTTP or denied permission).
    }
  }
  const area = document.createElement("textarea");
  area.value = value;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.style.position = "fixed";
  area.style.left = "0";
  area.style.top = "0";
  area.style.width = "1px";
  area.style.height = "1px";
  area.style.opacity = "0";
  const previous = document.activeElement;
  const host = document.querySelector("dialog[open]") || document.body;
  host.appendChild(area);
  let ok = false;
  try {
    area.focus({ preventScroll: true });
    area.select();
    area.setSelectionRange(0, area.value.length);
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  if (previous && typeof previous.focus === "function") {
    try {
      previous.focus({ preventScroll: true });
    } catch {
      // Focus restore is optional.
    }
  }
  return ok;
}

function baseName(path) {
  const parts = String(path || "").split(/[\\/]/);
  const last = parts.pop() || String(path || "");
  return last || "file";
}

function extOf(name) {
  const base = baseName(name);
  const index = base.lastIndexOf(".");
  return index > 0 ? base.slice(index + 1).toLowerCase() : "";
}

function joinPath(dir, name) {
  const trimmed = String(dir).replace(/[\\/]+$/, "");
  const sep = trimmed.includes("\\") && !trimmed.includes("/") ? "\\" : "/";
  return `${trimmed}${sep}${name}`;
}

function pathKey(path) {
  const normalized = String(path || "").replace(/\\/g, "/");
  return /^[A-Za-z]:\//.test(normalized) ? normalized.toLowerCase() : normalized;
}

function samePath(a, b) {
  return pathKey(a) === pathKey(b);
}

function countLines(text) {
  if (!text) return 0;
  return text.split(/\r\n|\r|\n/).length;
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

function formatCount(value) {
  return Number(value).toLocaleString("en-US");
}

function slugify(text, fallback) {
  const slug = String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug || fallback;
}

function sanitizeFilename(name) {
  const base = String(name || "").split(/[\\/]/).pop() || "";
  return base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 180);
}

function filenameFromHeaders(headers, fallback) {
  const disposition = headers.get("content-disposition") || "";
  let name = "";
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(disposition);
  if (star) {
    const raw = star[1].trim().replace(/^"|"$/g, "");
    try {
      name = decodeURIComponent(raw);
    } catch {
      name = raw;
    }
  } else {
    const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(disposition);
    if (plain) name = (plain[1] || plain[2] || "").trim();
  }
  return sanitizeFilename(name) || fallback;
}

function dialogFilters(label, extension) {
  const ext = String(extension || "").replace(/^\./, "").toLowerCase();
  return ext
    ? [{ name: label, extensions: [ext] }, { name: "All files", extensions: ["*"] }]
    : [{ name: "All files", extensions: ["*"] }];
}

function providerLabel(provider) {
  const value = String(provider || "").toLowerCase();
  if (value === "ollama") return "local Ollama";
  if (value === "gemini") return "Gemini";
  if (value === "chatgpt") return "ChatGPT";
  if (value === "ms_copilot") return "Microsoft Copilot";
  if (value === "github_copilot") return "GitHub Copilot";
  if (value === "openai") return "OpenAI";
  if (value === "claude") return "Claude";
  if (value === "perplexity") return "Perplexity";
  if (value === "grok") return "Grok";
  if (value === "copilot") return "GitHub Copilot";
  if (value === "open") return "Local OpenSCAD worker";
  if (value === "study") return "Local study builder";
  if (value === "pptx") return "Local deck builder";
  if (value === "balanced") return "Balanced (Claude / Gemini / ChatGPT)";
  if (value === "template") return "dimensions template";
  if (value === "sandbox") return "local Python sandbox";
  return value ? `via ${value}` : "";
}

function errorText(error) {
  if (error instanceof Error) return error.message || "Something went wrong.";
  const text = String(error ?? "").trim();
  return text || "Something went wrong.";
}

function extractDetail(data) {
  if (!data || typeof data !== "object") return "";
  const detail = data.detail ?? data.error ?? data.message;
  if (typeof detail === "string") return detail.trim();
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") return item.msg || item.message || "";
        return "";
      })
      .filter(Boolean)
      .join(" ");
  }
  if (detail && typeof detail === "object") return detail.message || "";
  return "";
}

/* ---- Status and buttons -------------------------------------------------- */

function setStatus(node, message, kind = "info", options = {}) {
  if (!node) return;
  node.replaceChildren();
  if (!message) {
    node.hidden = true;
    delete node.dataset.state;
    return;
  }
  node.hidden = false;
  node.dataset.state = kind;
  if (options.spinner) {
    const spinner = htmlEl("span", "spinner");
    spinner.setAttribute("aria-hidden", "true");
    node.appendChild(spinner);
  }
  node.appendChild(htmlEl("span", "status-text", message));
}

function setBusy(button, busy, busyLabel = "Working…") {
  const label = button.querySelector(".btn-label");
  const spinner = button.querySelector(".spinner");
  if (!label) return;
  if (busy) {
    if (!button.dataset.idleLabel) button.dataset.idleLabel = label.textContent;
    label.textContent = busyLabel;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    if (spinner) spinner.hidden = false;
  } else {
    if (button.dataset.idleLabel) label.textContent = button.dataset.idleLabel;
    button.disabled = false;
    button.removeAttribute("aria-busy");
    if (spinner) spinner.hidden = true;
  }
}

/* ---- Backend URL --------------------------------------------------------- */

const BACKEND_EXAMPLE = "http://<LAN-IP>:8000";
const UNREACHABLE_HELP =
  "Start the Proxima backend on the host machine (./start.sh, or sudo systemctl start \"proxima@$USER.service\"), find its LAN IP with hostname -I, and use http://<LAN-IP>:8000 on the same Wi-Fi.";

function validateBackendUrl(value) {
  let raw = String(value ?? "").trim();
  if (!raw) return { ok: false, url: null, message: `Enter a backend URL, such as ${BACKEND_EXAMPLE}.` };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `http://${raw}`;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, url: null, message: `That is not a valid URL. Use the form ${BACKEND_EXAMPLE}: host and port, with no spaces.` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, url: null, message: `Use http:// or https:// for the backend URL. Example: ${BACKEND_EXAMPLE}.` };
  }
  if (!parsed.hostname) return { ok: false, url: null, message: "Add a host name or LAN IP address." };
  if (parsed.username || parsed.password) {
    return { ok: false, url: null, message: "Remove the username and password from the URL. Proxima does not use them." };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, url: null, message: "Remove the ?query and #hash parts from the URL. Keep only the scheme, host, port, and optional path." };
  }
  const path = parsed.pathname.replace(/\/+$/, "");
  if (path && !/^\/[A-Za-z0-9._~\-/]*$/.test(path)) {
    return { ok: false, url: null, message: `Use a plain path such as /proxima, or leave the path empty like ${BACKEND_EXAMPLE}.` };
  }
  return { ok: true, url: `${parsed.origin}${path}`, message: "" };
}

function normalizeBackendUrl(value) {
  return validateBackendUrl(value).url;
}

function loadBackendUrl() {
  try {
    return normalizeBackendUrl(localStorage.getItem(STORAGE_KEY)) || DEFAULT_BACKEND_URL;
  } catch {
    return DEFAULT_BACKEND_URL;
  }
}

function persistBackendUrl(url) {
  try {
    localStorage.setItem(STORAGE_KEY, url);
  } catch {
    /* Keep the URL in memory when storage is blocked. */
  }
}

function setBackendHealth(health) {
  dom.backendChip.dataset.state = health;
}

function applyBackendUrl(url) {
  state.backendUrl = url;
  dom.backendUrl.value = url;
  dom.backendChipUrl.textContent = url;
  dom.backendChip.title = `Backend: ${url}`;
  dom.rewriteBackendEcho.textContent = url;
  state.providers = null;
  state.providersLoaded = false;
  state.providerMessages = {};
  state.wizardMessages = {};
  if (dom.providersList) dom.providersList.replaceChildren();
  if (dom.providerRouting) dom.providerRouting.replaceChildren();
  if (dom.providersStatus) {
    dom.providersStatus.hidden = true;
    delete dom.providersStatus.dataset.state;
  }
}

function saveBackendUrl(url) {
  const clean = normalizeBackendUrl(url);
  if (!clean) return false;
  persistBackendUrl(clean);
  applyBackendUrl(clean);
  setBackendHealth("idle");
  return true;
}

/* ---- Backend requests (tauri-plugin-http, no webview CORS) --------------- */

async function readErrorDetail(response) {
  let detail = "";
  try {
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("json")) {
      const data = await response.json();
      detail = extractDetail(data);
    } else {
      const text = await response.text();
      const trimmed = text.trim();
      if (trimmed && trimmed.length <= 400 && !trimmed.startsWith("<")) detail = trimmed;
    }
  } catch {
    /* Ignore an unreadable error body. */
  }
  return detail;
}

async function readJsonSafe(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function apiFetch(path, options = {}, timeoutMs = 420000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const url = `${state.backendUrl}${path}`;
  const headers = { "X-Proxima-Mode": "desktop", ...(options.headers || {}) };
  let response;
  try {
    response = await httpFetch(url, { ...options, headers, signal: controller.signal });
  } catch {
    if (controller.signal.aborted) {
      throw new Error("The backend took too long to answer. Check the backend host and try again.");
    }
    setBackendHealth("error");
    throw new Error(`Cannot reach the backend at ${state.backendUrl}. ${UNREACHABLE_HELP} Check the URL in Settings.`);
  } finally {
    clearTimeout(timer);
  }
  setBackendHealth("ok");
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new Error(`The backend answered HTTP ${response.status}${detail ? `: ${detail}` : "."}`);
  }
  return response;
}

async function testConnection() {
  if (state.testing) return;
  const checked = validateBackendUrl(dom.backendUrl.value);
  if (!checked.ok) {
    setStatus(dom.settingsStatus, checked.message, "error");
    dom.backendUrl.focus();
    return;
  }
  const url = checked.url;
  const differs = url !== state.backendUrl;
  state.testing = true;
  dom.settingsTest.disabled = true;
  setStatus(dom.settingsStatus, `Testing ${url}…`, "loading");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  const request = (path) =>
    httpFetch(`${url}${path}`, {
      method: "GET",
      cache: "no-store",
      headers: { "X-Proxima-Mode": "desktop" },
      signal: controller.signal,
    });
  try {
    let label = "Proxima backend";
    let version = "";
    let connected = false;
    let healthStatus = 0;
    let networkError = null;

    // v1.1 backends answer /api/health with service and version metadata.
    try {
      const healthResponse = await request("/api/health");
      healthStatus = healthResponse.status;
      if (healthResponse.ok) {
        const health = await readJsonSafe(healthResponse);
        if (health && (health.service === "proxima" || health.status === "ok")) {
          connected = true;
          version = typeof health.version === "string" ? health.version : "";
          label = `Proxima${version ? ` v${version}` : ""}`;
        }
      }
    } catch (error) {
      if (controller.signal.aborted) throw error;
      networkError = error;
    }

    // Older backends only serve the PWA manifest; keep them working.
    if (!connected && (healthStatus === 404 || healthStatus === 0)) {
      try {
        const manifestResponse = await request("/manifest.json");
        if (manifestResponse.ok) {
          const manifest = await readJsonSafe(manifestResponse);
          if (manifest && typeof manifest.name === "string" && manifest.name.trim()) {
            label = manifest.name.trim().split("—")[0].trim() || manifest.name.trim();
          } else if (manifest) {
            label = "Proxima backend";
          }
          connected = true;
          version = "";
        }
      } catch (error) {
        if (controller.signal.aborted) throw error;
        networkError = networkError || error;
      }
    }

    if (!connected) {
      if (networkError) throw networkError;
      if (url === state.backendUrl) setBackendHealth(healthStatus >= 400 ? "warn" : "error");
      if (healthStatus >= 400) {
        setStatus(
          dom.settingsStatus,
          `The server at ${url} answered HTTP ${healthStatus}. It is reachable, but it is not answering like Proxima. Check that the port is 8000 and the URL points to the Proxima backend.`,
          "warn",
        );
      } else {
        setStatus(
          dom.settingsStatus,
          `The server at ${url} answered, but /api/health did not look like Proxima. Check the port and path, then try again.`,
          "warn",
        );
      }
      return;
    }

    if (url === state.backendUrl) setBackendHealth("ok");
    const suffix = differs ? " Press Save URL to use it." : "";
    setStatus(dom.settingsStatus, `Connected to ${label} at ${url}.${suffix}`, "ok");
  } catch (error) {
    if (url === state.backendUrl) setBackendHealth("error");
    if (controller.signal.aborted) {
      setStatus(dom.settingsStatus, `No answer from ${url} within 6 seconds. ${UNREACHABLE_HELP}`, "error");
    } else if (error instanceof Error && /^HTTP \d+$/.test(error.message)) {
      setStatus(
        dom.settingsStatus,
        `The server at ${url} answered ${error.message}. It is reachable but not answering like Proxima. Check the port and path.`,
        "warn",
      );
    } else {
      setStatus(dom.settingsStatus, `Cannot reach ${url}. ${UNREACHABLE_HELP}`, "error");
    }
  } finally {
    clearTimeout(timer);
    state.testing = false;
    dom.settingsTest.disabled = false;
  }
}

/* ---- Settings and tabs --------------------------------------------------- */

/* ---- Provider setup (desktop mode) -------------------------------------- */

function providerEntry(id) {
  const list = state.providers && Array.isArray(state.providers.providers) ? state.providers.providers : [];
  return list.find((item) => item.id === id) || null;
}

function providerDotState(entry) {
  if (entry && entry.last_test && typeof entry.last_test === "object") {
    return entry.last_test.ok ? "ok" : "error";
  }
  return entry && entry.enabled ? "on" : "off";
}

function setProviderMessage(id, text, kind = "info") {
  state.providerMessages[id] = text ? { text, kind } : null;
}

function renderRouting() {
  const wrap = dom.providerRouting;
  if (!wrap) return;
  wrap.replaceChildren();
  wrap.appendChild(htmlEl("p", "routing-title", "Strict category routing"));
  const routing = state.providers && state.providers.routing;
  ["cad", "code", "research", "study", "pptx", "general"].forEach((key) => {
    const pool = routing && routing[key];
    if (!pool) return;
    const row = htmlEl("div", "routing-row");
    row.appendChild(htmlEl("span", "routing-key", pool.label || key));
    const preferred = (pool.preferred || []).map(providerLabel).filter(Boolean).join(" · ");
    const secondary = (pool.secondary || []).map(providerLabel).filter(Boolean).join(" · ");
    row.appendChild(htmlEl("span", "routing-val", secondary ? `${preferred}  →  ${secondary}` : preferred));
    wrap.appendChild(row);
  });
  wrap.appendChild(
    htmlEl(
      "p",
      "routing-note",
      "Edit the live table under Settings → Routing. CAD, study, and slides run locally. Cloud drafts get a local Ollama QA pass.",
    ),
  );
}

/* ---- Settings: strict category routing table ----------------------------- */

function routingTargetMeta(category, targetId) {
  const options = Array.isArray(category.options) ? category.options : [];
  return options.find((item) => item.id === targetId) || null;
}

function routePreviewBadge(category) {
  const meta = routingTargetMeta(category, category.primary);
  const badge = meta && meta.badge ? meta.badge : String(category.primary || "ROUTE").toUpperCase();
  return `${String(category.label || category.id || "").toUpperCase()} · ${badge}`;
}

function routingOptionText(option) {
  const base = option.label || providerLabel(option.id) || option.id;
  if (option.kind !== "local" && option.available === false) return `${base} (not enabled)`;
  return base;
}

function fillRoutingSelect(select, category, selectedId) {
  const options = Array.isArray(category.options) ? category.options : [];
  options.forEach((option) => {
    const node = document.createElement("option");
    node.value = option.id;
    node.textContent = routingOptionText(option);
    if (option.id === selectedId) node.selected = true;
    select.appendChild(node);
  });
  select.value = selectedId;
}

function setRoutingBusy(busy) {
  if (!dom.routingTable) return;
  dom.routingTable.querySelectorAll("select, button").forEach((node) => {
    node.disabled = busy;
  });
}

async function persistRoute(categoryId, update, okMessage) {
  const current = (state.routing && state.routing.routing && state.routing.routing[categoryId]) || {};
  const body = {};
  if (update.reset) {
    body.reset = true;
  } else {
    body.primary = update.primary !== undefined ? update.primary : current.primary;
    body.fallbacks = update.fallbacks !== undefined ? update.fallbacks : current.fallbacks || [];
  }
  setRoutingBusy(true);
  setStatus(dom.routingStatus, "Saving routing table…", "loading", { spinner: true });
  try {
    const response = await apiFetch(
      `/api/routing/${encodeURIComponent(categoryId)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
      },
      20000,
    );
    state.routing = await response.json();
    state.routingLoaded = true;
    renderRoutingTable();
    setStatus(dom.routingStatus, okMessage || "Routing saved. New requests use this route.", "ok");
  } catch (error) {
    setStatus(dom.routingStatus, `Could not save route: ${errorText(error)}`, "error");
    await loadRouting(true, { keepStatus: true });
  }
}

function buildRoutingRow(category) {
  const card = htmlEl("div", "route-row-card");
  card.dataset.category = category.id;

  const head = htmlEl("div", "route-row-head");
  const titleWrap = htmlEl("div", "route-row-title");
  titleWrap.appendChild(htmlEl("span", "route-badge", routePreviewBadge(category)));
  titleWrap.appendChild(htmlEl("p", "route-row-desc", category.description || ""));
  head.appendChild(titleWrap);
  const reset = htmlEl("button", "route-row-reset", "Reset");
  reset.type = "button";
  reset.title = `Reset ${category.label} to its default route`;
  reset.addEventListener("click", () => persistRoute(category.id, { reset: true }, `Reset ${category.label} to its default route.`));
  head.appendChild(reset);
  card.appendChild(head);

  const metaBits = [];
  if (category.skill_path) metaBits.push(`Skill: ${category.skill_path}`);
  if (category.endpoint) metaBits.push(`Worker: ${category.endpoint}`);
  if (category.local) metaBits.push("local only · no cloud provider");
  if (metaBits.length) card.appendChild(htmlEl("p", "route-row-meta", metaBits.join("  ·  ")));

  const controls = htmlEl("div", "route-row-controls");
  const primaryLabel = htmlEl("label", "route-field");
  primaryLabel.appendChild(htmlEl("span", "route-field-label", "Primary"));
  const primarySelect = htmlEl("select", "route-select");
  primarySelect.dataset.role = "primary";
  primarySelect.setAttribute("aria-label", `${category.label} primary worker`);
  fillRoutingSelect(primarySelect, category, category.primary);
  primarySelect.addEventListener("change", () => {
    const chosen = routingTargetMeta(category, primarySelect.value);
    persistRoute(
      category.id,
      { primary: primarySelect.value },
      `${category.label.toUpperCase()} will use ${chosen ? chosen.label : primarySelect.value}.`,
    );
  });
  primaryLabel.appendChild(primarySelect);
  controls.appendChild(primaryLabel);

  const fallbacksWrap = htmlEl("div", "route-fallbacks");
  const fallbackHead = htmlEl("div", "route-fallbacks-head");
  fallbackHead.appendChild(htmlEl("span", "route-field-label", "Fallbacks"));
  const addButton = htmlEl("button", "route-add", "+ Add fallback");
  addButton.type = "button";
  const fallbacks = Array.isArray(category.fallbacks) ? category.fallbacks : [];
  const used = new Set([category.primary, ...fallbacks, "ollama"]);
  const unused = (Array.isArray(category.options) ? category.options : []).find((option) => !used.has(option.id));
  if (!unused || fallbacks.length >= 6) {
    addButton.disabled = true;
    addButton.title = "All allowed workers are already in the chain.";
  }
  addButton.addEventListener("click", () => {
    if (!unused) return;
    persistRoute(
      category.id,
      { fallbacks: [...fallbacks, unused.id] },
      `Added ${unused.label} as a fallback for ${category.label.toUpperCase()}.`,
    );
  });
  fallbackHead.appendChild(addButton);
  fallbacksWrap.appendChild(fallbackHead);

  const chain = htmlEl("div", "route-chain");
  if (!fallbacks.length) {
    chain.appendChild(htmlEl("span", "route-chain-empty", "Ollama only (last resort)"));
  }
  fallbacks.forEach((fallbackId, index) => {
    const chip = htmlEl("span", "route-chip");
    const select = htmlEl("select", "route-select route-select-small");
    select.dataset.role = "fallback";
    select.setAttribute("aria-label", `${category.label} fallback ${index + 1}`);
    fillRoutingSelect(select, category, fallbackId);
    select.addEventListener("change", () => {
      const next = [...fallbacks];
      next[index] = select.value;
      const chosen = routingTargetMeta(category, select.value);
      persistRoute(
        category.id,
        { fallbacks: next },
        `${category.label.toUpperCase()} fallback ${index + 1} set to ${chosen ? chosen.label : select.value}.`,
      );
    });
    chip.appendChild(select);
    const remove = htmlEl("button", "route-chip-remove", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${providerLabel(fallbackId)} fallback from ${category.label}`);
    remove.addEventListener("click", () => {
      const next = fallbacks.filter((_, itemIndex) => itemIndex !== index);
      persistRoute(category.id, { fallbacks: next }, `Removed a fallback from ${category.label.toUpperCase()}.`);
    });
    chip.appendChild(remove);
    chain.appendChild(chip);
  });
  fallbacksWrap.appendChild(chain);
  controls.appendChild(fallbacksWrap);
  card.appendChild(controls);
  return card;
}

function renderRoutingTable() {
  const table = dom.routingTable;
  if (!table) return;
  table.replaceChildren();
  const categories = state.routing && Array.isArray(state.routing.categories) ? state.routing.categories : [];
  if (!categories.length) {
    table.appendChild(htmlEl("p", "provider-empty", "No routing data yet. Check the backend URL on the Connection tab."));
    return;
  }
  categories.forEach((category) => table.appendChild(buildRoutingRow(category)));
}

async function loadRouting(force = false, options = {}) {
  if (state.routingLoaded && !force) return;
  if (!options.keepStatus) {
    setStatus(dom.routingStatus, "Loading routing table from the backend…", "loading", { spinner: true });
  }
  try {
    const response = await apiFetch("/api/routing", { cache: "no-store" }, 20000);
    state.routing = await response.json();
    state.routingLoaded = true;
    renderRoutingTable();
    if (!options.keepStatus) {
      setStatus(
        dom.routingStatus,
        "Changes save immediately on the backend machine. Ollama is always the final fallback.",
        "info",
      );
    }
  } catch (error) {
    state.routing = null;
    state.routingLoaded = false;
    if (dom.routingTable) dom.routingTable.replaceChildren();
    if (!options.keepStatus) {
      setStatus(
        dom.routingStatus,
        `Routing table needs a reachable desktop-mode backend. ${errorText(error)}`,
        "error",
      );
    }
  }
}

async function resetAllRoutes() {
  setRoutingBusy(true);
  setStatus(dom.routingStatus, "Resetting routing table…", "loading", { spinner: true });
  try {
    const response = await apiFetch(
      "/api/routing/reset",
      { method: "POST", headers: { Accept: "application/json" } },
      20000,
    );
    state.routing = await response.json();
    state.routingLoaded = true;
    renderRoutingTable();
    setStatus(dom.routingStatus, "Every category is back on its default route.", "ok");
  } catch (error) {
    setStatus(dom.routingStatus, `Could not reset routing: ${errorText(error)}`, "error");
    await loadRouting(true, { keepStatus: true });
  }
}

async function putProvider(id, body) {
  const response = await apiFetch(
    `/api/providers/${encodeURIComponent(id)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    },
    30000,
  );
  return response.json();
}

function buildProviderCard(entry) {
  const id = entry.id;
  const card = htmlEl("article", "provider-card");
  card.dataset.provider = id;
  card.dataset.enabled = String(Boolean(entry.enabled));

  const head = htmlEl("div", "provider-head");
  const title = htmlEl("div", "provider-title");
  const dot = htmlEl("span", "provider-dot");
  dot.dataset.state = providerDotState(entry);
  dot.setAttribute("aria-hidden", "true");
  const dotTitle = entry.last_test && typeof entry.last_test === "object"
    ? `${entry.last_test.ok ? "Connected" : "Failed"}: ${entry.last_test.message || ""}`.trim()
    : entry.enabled ? "Enabled" : "Off";
  dot.title = dotTitle;
  const copy = htmlEl("div");
  copy.appendChild(htmlEl("h3", "", entry.label || id));
  copy.appendChild(htmlEl("p", "provider-desc", entry.description || ""));
  title.append(dot, copy);

  const toggle = htmlEl("label", "provider-toggle");
  const enabled = document.createElement("input");
  enabled.type = "checkbox";
  enabled.className = "provider-enabled";
  enabled.checked = Boolean(entry.enabled);
  toggle.append(enabled, htmlEl("span", "", "Enabled"));
  head.append(title, toggle);
  card.appendChild(head);

  const grid = htmlEl("div", "provider-grid");
  const authModes = Array.isArray(entry.auth_modes) && entry.auth_modes.length ? entry.auth_modes : ["api_key"];
  const auth = typeof entry.auth === "string" && authModes.includes(entry.auth) ? entry.auth : authModes[0];

  let authSelect = null;
  if (authModes.length > 1) {
    const authField = htmlEl("label", "field provider-auth-field");
    authField.appendChild(htmlEl("span", "", "Sign-in mode"));
    authSelect = document.createElement("select");
    authSelect.className = "provider-auth";
    authModes.forEach((mode) => {
      const option = document.createElement("option");
      option.value = mode;
      option.textContent = mode === "cli" ? "Local CLI / session" : "API key";
      option.selected = mode === auth;
      authSelect.appendChild(option);
    });
    authField.appendChild(authSelect);
    grid.appendChild(authField);
  }

  const modelField = htmlEl("label", "field");
  modelField.appendChild(htmlEl("span", "", "Model"));
  const modelInput = document.createElement("input");
  modelInput.type = "text";
  modelInput.className = "provider-model";
  modelInput.spellcheck = false;
  modelInput.autocomplete = "off";
  modelInput.maxLength = 120;
  modelInput.value = entry.model || entry.default_model || "";
  modelInput.placeholder = entry.default_model || "";
  modelField.appendChild(modelInput);
  grid.appendChild(modelField);

  let keyField = null;
  let keyInput = null;
  let cliField = null;
  let cliInput = null;

  if (authModes.includes("api_key")) {
    keyField = htmlEl("label", "field provider-key-field");
    keyField.appendChild(htmlEl("span", "", "API key"));
    keyInput = document.createElement("input");
    keyInput.type = "password";
    keyInput.className = "provider-key";
    keyInput.spellcheck = false;
    keyInput.autocomplete = "off";
    keyInput.maxLength = 4096;
    const hints = [];
    if (entry.has_key && entry.key_hint) {
      hints.push(`Saved ${entry.key_source === "env" ? "in backend env" : "locally"} (${entry.key_hint})`);
    } else if (entry.has_key) {
      hints.push(`Saved ${entry.key_source === "env" ? "in backend env" : "locally"}`);
    } else {
      hints.push("No key saved");
    }
    if (Array.isArray(entry.env_keys) && entry.env_keys.length) hints.push(`or set ${entry.env_keys.join(" / ")}`);
    keyInput.placeholder = hints.join(" · ");
    keyField.appendChild(keyInput);
    grid.appendChild(keyField);
  }

  if (authModes.includes("cli")) {
    cliField = htmlEl("label", "field provider-cli-field");
    cliField.appendChild(htmlEl("span", "", "CLI command"));
    cliInput = document.createElement("input");
    cliInput.type = "text";
    cliInput.className = "provider-cli";
    cliInput.spellcheck = false;
    cliInput.autocomplete = "off";
    cliInput.maxLength = 260;
    cliInput.value = entry.cli_path || "copilot";
    cliInput.placeholder = "copilot";
    cliField.appendChild(cliInput);
    grid.appendChild(cliField);
  }

  const syncFields = () => {
    const mode = authSelect ? authSelect.value : auth;
    if (keyField) keyField.hidden = mode !== "api_key";
    if (cliField) cliField.hidden = mode !== "cli";
  };
  if (authSelect) authSelect.addEventListener("change", syncFields);
  syncFields();
  card.appendChild(grid);

  const actions = htmlEl("div", "provider-actions");
  const saveButton = htmlEl("button", "btn btn-primary btn-small", "Save");
  saveButton.type = "button";
  const testButton = htmlEl("button", "btn btn-secondary btn-small", "Test connection");
  testButton.type = "button";
  actions.append(saveButton, testButton);
  if (entry.has_key && entry.key_source === "config" && authModes.includes("api_key")) {
    const removeButton = htmlEl("button", "btn btn-ghost btn-small", "Remove key");
    removeButton.type = "button";
    removeButton.addEventListener("click", async () => {
      removeButton.disabled = true;
      try {
        const data = await putProvider(id, { clear_key: true, enabled: false });
        state.providers = data.config;
        setProviderMessage(id, "Saved API key removed. The provider is disabled.", "ok");
      } catch (error) {
        setProviderMessage(id, errorText(error), "error");
      }
      renderProviders();
    });
    actions.appendChild(removeButton);
  }
  if (entry.docs_url) {
    const link = htmlEl("a", "provider-docs", "Docs");
    link.href = entry.docs_url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    actions.appendChild(link);
  }
  card.appendChild(actions);

  if (entry.note) card.appendChild(htmlEl("p", "provider-note", entry.note));

  const msg = htmlEl("p", "inline-status provider-msg");
  const current = state.providerMessages[id];
  if (current) setStatus(msg, current.text, current.kind);
  else msg.hidden = true;
  card.appendChild(msg);

  const collect = () => {
    const fields = {
      enabled: enabled.checked,
      auth: authSelect ? authSelect.value : auth,
      model: modelInput.value.trim(),
    };
    if (cliInput) fields.cli_path = cliInput.value.trim() || "copilot";
    const typedKey = keyInput ? keyInput.value.trim() : "";
    if (typedKey) fields.api_key = typedKey;
    return fields;
  };

  const persist = async () => {
    const mode = authSelect ? authSelect.value : auth;
    const typedKey = keyInput ? keyInput.value.trim() : "";
    if (mode === "api_key" && enabled.checked && !entry.has_key && !typedKey) {
      const envHint = Array.isArray(entry.env_keys) && entry.env_keys.length ? ` or set ${entry.env_keys.join(" / ")} on the backend` : "";
      setProviderMessage(id, `Add an API key for ${entry.label || id}${envHint} before you enable it.`, "error");
      return false;
    }
    const data = await putProvider(id, collect());
    state.providers = data.config;
    if (keyInput) keyInput.value = "";
    return true;
  };

  saveButton.addEventListener("click", async () => {
    saveButton.disabled = true;
    setProviderMessage(id, "Saving…", "loading");
    try {
      if (await persist()) setProviderMessage(id, "Saved on the backend.", "ok");
    } catch (error) {
      setProviderMessage(id, errorText(error), "error");
    }
    renderProviders();
  });

  testButton.addEventListener("click", async () => {
    testButton.disabled = true;
    setProviderMessage(id, "Saving and testing the connection…", "loading");
    try {
      if (!(await persist())) {
        renderProviders();
        return;
      }
      const response = await apiFetch(`/api/providers/${encodeURIComponent(id)}/test`, { method: "POST" }, 90000);
      const data = await response.json();
      if (data && data.config) state.providers = data.config;
      const message = data && data.message ? data.message : data && data.ok ? "Connected." : "Connection failed.";
      setProviderMessage(id, message, data && data.ok ? "ok" : "error");
    } catch (error) {
      setProviderMessage(id, errorText(error), "error");
    }
    renderProviders();
  });

  return card;
}

function renderProviders() {
  renderRouting();
  const list = dom.providersList;
  if (!list) return;
  list.replaceChildren();
  const entries = state.providers && Array.isArray(state.providers.providers) ? state.providers.providers : [];
  if (!entries.length) {
    list.appendChild(htmlEl("p", "provider-empty", "No provider data yet. Check the backend URL on the Connection tab."));
    return;
  }
  entries.forEach((entry) => list.appendChild(buildProviderCard(entry)));
}

async function loadProviders(force = false) {
  if (state.providersLoaded && !force) return;
  setStatus(dom.providersStatus, "Loading provider setup from the backend…", "loading", { spinner: true });
  if (dom.onboarding && !dom.onboarding.hidden) {
    setStatus(dom.onboardingProviderStatus, "Loading provider setup from the backend…", "loading", { spinner: true });
  }
  try {
    const response = await apiFetch("/api/providers", { cache: "no-store" }, 30000);
    const data = await response.json();
    state.providers = data;
    state.providersLoaded = true;
    renderProviders();
    if (dom.onboarding && !dom.onboarding.hidden) {
      renderWizardProviders();
      setStatus(dom.onboardingProviderStatus, "", "info");
    }
    setStatus(
      dom.providersStatus,
      "Changes save on the backend machine. Keys are never returned to this app. Use Test connection to update each status dot.",
      "info",
    );
  } catch (error) {
    state.providers = null;
    state.providersLoaded = false;
    if (dom.providersList) dom.providersList.replaceChildren();
    const message = `Provider setup needs a reachable desktop-mode backend. ${errorText(error)}`;
    setStatus(dom.providersStatus, message, "error");
    if (dom.onboarding && !dom.onboarding.hidden) {
      renderWizardProviders();
      setStatus(dom.onboardingProviderStatus, message, "error");
    }
  }
}

function activateSettingsTab(name) {
  const target = name === "providers" || name === "routing" || name === "onboarding" ? name : "connection";
  document.querySelectorAll(".settings-tab").forEach((button) => {
    const selected = button.dataset.settingsTab === target;
    button.setAttribute("aria-selected", selected ? "true" : "false");
    button.tabIndex = selected ? 0 : -1;
  });
  if (dom.settingsPaneConnection) dom.settingsPaneConnection.hidden = target !== "connection";
  if (dom.settingsPaneProviders) dom.settingsPaneProviders.hidden = target !== "providers";
  if (dom.settingsPaneRouting) dom.settingsPaneRouting.hidden = target !== "routing";
  if (dom.settingsPaneOnboarding) dom.settingsPaneOnboarding.hidden = target !== "onboarding";
  if (target === "providers") loadProviders(false);
  if (target === "routing") loadRouting(true);
}

function initSettings() {
  const tabButtons = [...document.querySelectorAll(".settings-tab")];
  tabButtons.forEach((button, index) => {
    button.addEventListener("click", () => activateSettingsTab(button.dataset.settingsTab));
    button.addEventListener("keydown", (event) => {
      let next = null;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") next = tabButtons[(index + 1) % tabButtons.length];
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = tabButtons[(index - 1 + tabButtons.length) % tabButtons.length];
      else if (event.key === "Home") next = tabButtons[0];
      else if (event.key === "End") next = tabButtons[tabButtons.length - 1];
      if (!next) return;
      event.preventDefault();
      activateSettingsTab(next.dataset.settingsTab);
      next.focus();
    });
  });
  dom.settingsToggle.addEventListener("click", () => {
    const willOpen = dom.settingsPanel.hidden;
    dom.settingsPanel.hidden = !willOpen;
    dom.settingsToggle.setAttribute("aria-expanded", String(willOpen));
    if (willOpen) {
      activateSettingsTab("connection");
      dom.backendUrl.value = state.backendUrl;
      dom.backendUrl.focus();
      dom.backendUrl.select();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (dom.onboarding && !dom.onboarding.hidden) {
      event.preventDefault();
      hideWizard();
      if (dom.chatInput) dom.chatInput.focus();
      return;
    }
    if (dom.settingsPanel && !dom.settingsPanel.hidden) {
      event.preventDefault();
      dom.settingsPanel.hidden = true;
      dom.settingsToggle.setAttribute("aria-expanded", "false");
      dom.settingsToggle.focus();
    }
  });

  dom.settingsForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const checked = validateBackendUrl(dom.backendUrl.value);
    if (!checked.ok || !saveBackendUrl(checked.url)) {
      setStatus(dom.settingsStatus, checked.message || `Enter a backend URL, such as ${BACKEND_EXAMPLE}.`, "error");
      dom.backendUrl.focus();
      return;
    }
    setStatus(dom.settingsStatus, `Saved. Requests now go to ${checked.url}. Press Test connection to verify it.`, "ok");
  });

  dom.settingsReset.addEventListener("click", () => {
    saveBackendUrl(DEFAULT_BACKEND_URL);
    setStatus(dom.settingsStatus, `Reset to the localhost default: ${DEFAULT_BACKEND_URL}`, "ok");
  });

  dom.settingsTest.addEventListener("click", testConnection);
  if (dom.routingReset) dom.routingReset.addEventListener("click", resetAllRoutes);
  if (dom.settingsOnboarding) {
    dom.settingsOnboarding.addEventListener("click", () => {
      dom.settingsPanel.hidden = true;
      dom.settingsToggle.setAttribute("aria-expanded", "false");
      showWizard(true);
    });
  }
}

function activateTab(tab, focus = false) {
  const name = tab.dataset.tab;
  dom.tabs.forEach((item) => {
    const selected = item === tab;
    item.setAttribute("aria-selected", selected ? "true" : "false");
    item.tabIndex = selected ? 0 : -1;
  });
  dom.panels.forEach((panel) => {
    panel.hidden = panel.id !== `panel-${name}`;
  });
  if (focus) tab.focus();
}

function initTabs() {
  dom.tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activateTab(tab));
    tab.addEventListener("keydown", (event) => {
      let next = null;
      if (event.key === "ArrowDown" || event.key === "ArrowRight") next = dom.tabs[(index + 1) % dom.tabs.length];
      else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = dom.tabs[(index - 1 + dom.tabs.length) % dom.tabs.length];
      else if (event.key === "Home") next = dom.tabs[0];
      else if (event.key === "End") next = dom.tabs[dom.tabs.length - 1];
      if (!next) return;
      event.preventDefault();
      activateTab(next, true);
    });
  });
}

/* ---- Website rewriter: local files --------------------------------------- */

function currentFile() {
  return state.files.find((file) => file.path === state.activePath) || null;
}

function updateEditorMeta() {
  const file = currentFile();
  if (!file) return;
  const code = dom.rewriteCode.value;
  dom.rewriteFileMeta.textContent = `${formatCount(countLines(code))} lines · ${formatCount(code.length)} chars`;
  dom.rewritePath.textContent = file.path;
  dom.rewritePath.title = file.path;
}

function syncActiveFileFromEditor() {
  const file = currentFile();
  if (!file || dom.rewriteEditor.hidden) return;
  file.code = dom.rewriteCode.value;
}

function clearRewriteOutput() {
  state.rewrite = null;
  dom.rewriteResult.hidden = true;
  dom.rewriteOutput.value = "";
  setStatus(dom.rewriteStatus, "");
  setStatus(dom.rewriteSaveStatus, "");
}

function renderFileList() {
  const list = dom.rewriteFileList;
  list.replaceChildren();
  if (!state.files.length) {
    list.hidden = true;
    return;
  }
  list.hidden = false;
  state.files.forEach((file) => {
    const active = file.path === state.activePath;
    const button = htmlEl("button", "file-pill");
    button.type = "button";
    button.dataset.active = active ? "true" : "false";
    button.setAttribute("aria-pressed", active ? "true" : "false");
    button.title = file.path;
    button.append(htmlEl("span", "file-pill-name", file.name), htmlEl("span", "file-pill-meta", `${countLines(file.code)} lines`));
    button.addEventListener("click", () => selectFile(file.path));
    list.appendChild(button);
  });
}

function selectFile(path) {
  if (path === state.activePath) return;
  const next = state.files.find((file) => file.path === path);
  if (!next) return;
  syncActiveFileFromEditor();
  state.activePath = next.path;
  clearRewriteOutput();
  dom.rewriteCode.value = next.code;
  updateEditorMeta();
  renderFileList();
}

async function loadPaths(paths, sourceLabel, options = {}) {
  const unique = [...new Set(paths)].slice(0, MAX_LOCAL_FILES);
  const plural = (count) => (count === 1 ? "file" : "files");
  setStatus(dom.pickStatus, `Reading ${unique.length} ${plural(unique.length)}…`, "loading");
  const loaded = [];
  const failed = [];
  for (const path of unique) {
    try {
      const code = await readTextFile(path);
      loaded.push({ path, name: baseName(path), code });
    } catch {
      failed.push(baseName(path));
    }
  }
  if (!loaded.length) {
    setStatus(
      dom.pickStatus,
      failed.length
        ? `Could not read ${failed.length} ${plural(failed.length)} as text. Pick a UTF-8 text file.`
        : "No file was selected.",
      "error",
    );
    return;
  }
  clearRewriteOutput();
  state.files = loaded;
  state.activePath = loaded[0].path;
  dom.rewriteEditor.hidden = false;
  dom.rewriteCode.value = loaded[0].code;
  renderFileList();
  updateEditorMeta();

  let message = `Loaded ${loaded.length} ${plural(loaded.length)} from ${sourceLabel}.`;
  if (options.truncated) message += ` Showing the first ${loaded.length} of ${options.totalFound} readable files.`;
  if (failed.length) message += ` Skipped ${failed.length} ${plural(failed.length)} that could not be read as text.`;
  setStatus(dom.pickStatus, message, failed.length || options.truncated ? "warn" : "ok");
}

async function handlePickFiles() {
  try {
    const selection = await open({
      title: "Pick local website file(s)",
      multiple: true,
      directory: false,
      filters: DIALOG_FILTERS,
    });
    if (!selection) return;
    const paths = Array.isArray(selection) ? selection : [selection];
    if (!paths.length) return;
    await loadPaths(paths, "your selection");
  } catch (error) {
    setStatus(dom.pickStatus, `Could not open the file dialog: ${errorText(error)}`, "error");
  }
}

async function handlePickFolder() {
  let folder;
  try {
    folder = await open({
      title: "Pick a local website folder",
      multiple: false,
      directory: true,
    });
  } catch (error) {
    setStatus(dom.pickStatus, `Could not open the folder dialog: ${errorText(error)}`, "error");
    return;
  }
  if (!folder || Array.isArray(folder)) return;
  setStatus(dom.pickStatus, "Reading folder…", "loading");
  try {
    const entries = await readDir(folder);
    const paths = entries
      .filter((entry) => entry.isFile === true && TEXT_EXTENSIONS.has(extOf(entry.name)))
      .map((entry) => joinPath(folder, entry.name))
      .sort((a, b) => baseName(a).localeCompare(baseName(b), undefined, { numeric: true, sensitivity: "base" }));
    if (!paths.length) {
      setStatus(
        dom.pickStatus,
        "No readable website files were found at the top level of that folder. Try HTML, CSS, JS, JSON, MD, TXT, or SVG files.",
        "error",
      );
      return;
    }
    await loadPaths(paths, baseName(folder), {
      truncated: paths.length > MAX_LOCAL_FILES,
      totalFound: paths.length,
    });
  } catch (error) {
    setStatus(dom.pickStatus, `Could not read that folder: ${errorText(error)}`, "error");
  }
}

/* ---- Website rewriter: backend call and disk writes ---------------------- */

async function handleRewriteRun() {
  if (dom.rewriteRun.disabled) return;
  syncActiveFileFromEditor();
  const file = currentFile();
  if (!file) {
    setStatus(dom.rewriteStatus, "Pick a local file first, then run the rewrite.", "error");
    return;
  }
  const code = dom.rewriteCode.value;
  if (!code.trim()) {
    setStatus(dom.rewriteStatus, "This file is empty. Pick a file that has text or code to rewrite.", "error");
    return;
  }
  if (code.length > MAX_REWRITE_CODE_CHARS) {
    setStatus(
      dom.rewriteStatus,
      `This file has ${formatCount(code.length)} characters. The rewrite limit is ${formatCount(MAX_REWRITE_CODE_CHARS)}.`,
      "error",
    );
    return;
  }
  const instructions = dom.rewriteInstructions.value.trim();
  if (!instructions) {
    setStatus(dom.rewriteStatus, "Add rewrite instructions before you send the code.", "error");
    dom.rewriteInstructions.focus();
    return;
  }

  setBusy(dom.rewriteRun, true, "Rewriting…");
  setStatus(dom.rewriteStatus, `Sending ${file.name} to the backend…`, "loading", { spinner: true });
  dom.rewriteResult.hidden = true;
  setStatus(dom.rewriteSaveStatus, "");

  try {
    const response = await apiFetch("/api/rewrite", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ filename: file.name, code, instructions }),
    });
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error("The backend sent a reply that is not valid JSON.");
    }
    const rewritten =
      typeof data?.code === "string"
        ? data.code
        : typeof data?.rewritten_code === "string"
          ? data.rewritten_code
          : typeof data?.result === "string"
            ? data.result
            : "";
    if (!rewritten.trim()) {
      throw new Error(extractDetail(data) || "The backend returned an empty rewrite.");
    }
    state.rewrite = {
      sourcePath: file.path,
      filename: file.name,
      originalCode: code,
      rewrittenCode: rewritten,
    };
    dom.rewriteOutput.value = rewritten;
    dom.rewriteOutput.scrollTop = 0;
    dom.rewriteProvider.textContent = `Rewrite ready${data.provider ? ` · ${providerLabel(data.provider)}` : ""}`;
    dom.rewriteResultSub.textContent = `Review the result, then overwrite ${file.name} or save a new copy.`;
    dom.rewriteResult.hidden = false;
    setStatus(dom.rewriteStatus, `Rewrite ready for ${file.name}. Nothing was written yet.`, "ok");
  } catch (error) {
    let message = errorText(error);
    if (/HTTP 404\b/.test(message)) {
      message = "The backend has no /api/rewrite endpoint. Add that route on the backend, then try again.";
    }
    setStatus(dom.rewriteStatus, message, "error");
  } finally {
    setBusy(dom.rewriteRun, false);
  }
}

async function handleRewriteSave() {
  const rewrite = state.rewrite;
  if (!rewrite || dom.rewriteSave.disabled) return;
  const rewritten = dom.rewriteOutput.value;
  if (!rewritten.trim()) {
    setStatus(dom.rewriteSaveStatus, "The rewritten code is empty. Nothing was saved.", "error");
    return;
  }
  const extension = extOf(rewrite.filename);
  setBusy(dom.rewriteSave, true, "Writing…");
  try {
    let target;
    try {
      target = await save({
        title: "Save rewritten file",
        defaultPath: rewrite.sourcePath,
        filters: dialogFilters(extension ? `${extension.toUpperCase()} file` : "Text file", extension),
      });
    } catch (error) {
      throw new Error(`Could not open the Save dialog: ${errorText(error)}`);
    }
    if (!target) {
      setStatus(dom.rewriteSaveStatus, "Save cancelled. Nothing was written.", "info");
      return;
    }

    const targetName = baseName(target);
    if (samePath(target, rewrite.sourcePath)) {
      await writeTextFile(target, rewritten);
      const file = state.files.find((item) => samePath(item.path, target));
      if (file) {
        file.code = rewritten;
        file.name = baseName(file.path);
      }
      state.rewrite = { ...rewrite, rewrittenCode: rewritten };
      dom.rewriteCode.value = rewritten;
      updateEditorMeta();
      renderFileList();
      dom.rewriteResultSub.textContent = `Saved over ${targetName}. The earlier version is still in memory if you want a backup.`;
      setStatus(dom.rewriteSaveStatus, `Saved over the original file: ${target}`, "ok");
    } else {
      await writeTextFile(target, rewritten);
      const existing = state.files.find((item) => samePath(item.path, target));
      if (existing) {
        existing.code = rewritten;
        existing.name = targetName;
      } else {
        state.files.push({ path: target, name: targetName, code: rewritten });
      }
      state.activePath = target;
      state.rewrite = {
        sourcePath: target,
        filename: targetName,
        originalCode: rewritten,
        rewrittenCode: rewritten,
      };
      dom.rewriteCode.value = rewritten;
      updateEditorMeta();
      renderFileList();
      dom.rewriteResultSub.textContent = `Saved as ${targetName}. The original file was not changed.`;
      setStatus(dom.rewriteSaveStatus, `Saved a new copy: ${target}`, "ok");
    }
  } catch (error) {
    setStatus(dom.rewriteSaveStatus, `Could not write the file: ${errorText(error)}`, "error");
  } finally {
    setBusy(dom.rewriteSave, false);
  }
}

async function handleRewriteBackup() {
  const rewrite = state.rewrite;
  if (!rewrite || dom.rewriteBackup.disabled) return;
  const extension = extOf(rewrite.filename);
  const backupDefault = `${rewrite.sourcePath}.bak`;
  setBusy(dom.rewriteBackup, true, "Backing up…");
  try {
    let target;
    try {
      target = await save({
        title: "Save a backup of the original file",
        defaultPath: backupDefault,
        filters: dialogFilters(extension ? `Original ${extension.toUpperCase()} backup` : "Backup file", extension),
      });
    } catch (error) {
      throw new Error(`Could not open the Save dialog: ${errorText(error)}`);
    }
    if (!target) {
      setStatus(dom.rewriteSaveStatus, "Backup cancelled. Nothing was written.", "info");
      return;
    }
    await writeTextFile(target, rewrite.originalCode);
    setStatus(dom.rewriteSaveStatus, `Backup saved: ${target}`, "ok");
  } catch (error) {
    setStatus(dom.rewriteSaveStatus, `Could not write the backup: ${errorText(error)}`, "error");
  } finally {
    setBusy(dom.rewriteBackup, false);
  }
}

function initRewrite() {
  dom.pickFiles.addEventListener("click", handlePickFiles);
  dom.pickFolder.addEventListener("click", handlePickFolder);
  dom.rewriteRun.addEventListener("click", handleRewriteRun);
  dom.rewriteSave.addEventListener("click", handleRewriteSave);
  dom.rewriteBackup.addEventListener("click", handleRewriteBackup);
  dom.rewriteCode.addEventListener("input", () => {
    syncActiveFileFromEditor();
    updateEditorMeta();
    const active = state.files.find((file) => file.path === state.activePath);
    if (active) {
      const pill = [...dom.rewriteFileList.querySelectorAll(".file-pill")].find((button) => button.title === active.path);
      const meta = pill?.querySelector(".file-pill-meta");
      if (meta) meta.textContent = `${countLines(active.code)} lines`;
    }
  });
}

/* ---- Shared save card ---------------------------------------------------- */

function iconSvg(kind) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const paths =
    kind === "cube"
      ? ["M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z", "M4 7.5l8 4.5 8-4.5M12 12v9"]
      : kind === "doc"
        ? ["M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z", "M14 3v5h5", "M9 13h6M9 17h4"]
        : ["M20 6L9 17l-5-5"];
  paths.forEach((d) => {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  });
  return svg;
}

function buildSavedRow({ icon = "check", kicker = "Saved to disk", path, meta = [], note = "" }) {
  const row = htmlEl("div", "saved-row");
  const iconWrap = htmlEl("span", "saved-icon");
  iconWrap.appendChild(iconSvg(icon));
  const copy = htmlEl("div", "saved-copy");
  copy.appendChild(htmlEl("p", "saved-kicker", kicker));
  copy.appendChild(htmlEl("p", "saved-path", path));
  const metaRow = htmlEl("div", "saved-meta");
  meta.filter(Boolean).forEach((text) => metaRow.appendChild(htmlEl("span", "", text)));
  copy.appendChild(metaRow);
  if (note) copy.appendChild(htmlEl("p", "saved-note", note));
  row.append(iconWrap, copy);
  return row;
}

function renderSavedCard(container, info) {
  container.replaceChildren(buildSavedRow(info));
  container.hidden = false;
}

/* ---- PowerPoint download ------------------------------------------------- */

async function handlePptxSubmit(event) {
  event.preventDefault();
  if (dom.pptxSubmit.disabled) return;
  const form = dom.pptxForm;
  if (!form.reportValidity()) return;
  const topic = dom.pptxTopic.value.trim();
  const slides = Number(dom.pptxSlides.value);
  const formError = (message, field) => {
    setStatus(dom.pptxStatus, message, "error");
    if (field) field.focus();
  };
  if (!topic) return formError("Enter a topic for the deck.", dom.pptxTopic);
  if (!Number.isInteger(slides) || slides < 1 || slides > 12) {
    return formError("Slide count must be a whole number from 1 to 12.", dom.pptxSlides);
  }

  dom.pptxResult.hidden = true;
  setBusy(dom.pptxSubmit, true, "Building deck…");
  setStatus(dom.pptxStatus, "Asking the backend for a deck and waiting for the slides…", "loading", { spinner: true });
  try {
    const response = await apiFetch("/api/pptx", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/vnd.openxmlformats-officedocument.presentationml.presentation, application/json",
      },
      body: JSON.stringify({ topic, slide_count: slides }),
    });
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      let data = null;
      try {
        data = await response.json();
      } catch {
        /* Fall through to the generic message. */
      }
      throw new Error(extractDetail(data) || "The backend returned JSON instead of a .pptx file.");
    }
    const buffer = await response.arrayBuffer();
    if (!buffer || buffer.byteLength < 4) throw new Error("The backend returned an empty file.");

    const fallback = `${slugify(topic, "proxima-deck")}.pptx`;
    let defaultName = filenameFromHeaders(response.headers, fallback);
    if (!/\.pptx$/i.test(defaultName)) defaultName = `${defaultName}.pptx`;
    const provider = response.headers.get("x-proxima-provider") || "";
    const badge = response.headers.get("x-proxima-badge") || "";
    const slideCount = response.headers.get("x-proxima-slides") || String(slides);

    setStatus(dom.pptxStatus, `Deck ready (${formatBytes(buffer.byteLength)}). Choose where to save it.`, "loading", { spinner: true });
    const target = await save({
      title: "Save PowerPoint deck",
      defaultPath: defaultName,
      filters: dialogFilters("PowerPoint deck", "pptx"),
    });
    if (!target) {
      setStatus(dom.pptxStatus, "Save cancelled. The deck was not written to disk.", "info");
      return;
    }
    await writeFile(target, new Uint8Array(buffer));
    setStatus(dom.pptxStatus, `Saved ${baseName(target)}.`, "ok");
    renderSavedCard(dom.pptxResult, {
      icon: "doc",
      kicker: "Saved to disk · via writeFile",
      path: target,
      meta: [`${slideCount} slides`, formatBytes(buffer.byteLength), badge || providerLabel(provider) || "Proxima backend"],
      note: "The deck was written straight to the file you chose. Nothing stays in a browser download folder.",
    });
  } catch (error) {
    setStatus(dom.pptxStatus, errorText(error), "error");
  } finally {
    setBusy(dom.pptxSubmit, false);
  }
}

function initPptx() {
  dom.pptxForm.addEventListener("submit", handlePptxSubmit);
}

/* ---- Study kit download -------------------------------------------------- */

function renderStudyResult(container, { kit, markdown, target, topic, provider, badge }) {
  container.replaceChildren();
  container.hidden = false;
  const bytes = new TextEncoder().encode(markdown).byteLength;

  const hasKit =
    kit &&
    typeof kit === "object" &&
    typeof kit.summary === "string" &&
    Array.isArray(kit.flashcards) &&
    Array.isArray(kit.quiz);
  if (!hasKit) {
    container.appendChild(
      buildSavedRow({
        icon: "doc",
        kicker: "Saved to disk · via writeTextFile",
        path: target,
        meta: [formatBytes(bytes), "Markdown", badge || providerLabel(provider) || "Proxima backend"],
        note: "Open the saved .md file in any text editor or notes app.",
      }),
    );
    return;
  }

  const kitTopic = typeof kit.topic === "string" && kit.topic.trim() ? kit.topic.trim() : topic;
  const modeLabel =
    typeof kit.mode_label === "string" && kit.mode_label.trim()
      ? kit.mode_label.trim()
      : kit.mode === "notes"
        ? "Built from your notes"
        : "Study framework";

  const head = htmlEl("div", "study-head");
  const headCopy = htmlEl("div");
  headCopy.appendChild(htmlEl("p", "eyebrow", `Study kit · ${modeLabel}`));
  headCopy.appendChild(htmlEl("h3", "", kitTopic));
  headCopy.appendChild(htmlEl("p", "study-saved", `Saved to ${target}`));
  const meta = htmlEl("div", "study-meta");
  [
    `${kit.flashcards.length} flashcards`,
    `${kit.quiz.length} quiz questions`,
    formatBytes(bytes),
    badge || providerLabel(provider) || "Proxima backend",
  ].forEach((text) => meta.appendChild(htmlEl("span", "", text)));
  head.append(headCopy, meta);
  container.appendChild(head);

  container.appendChild(htmlEl("p", "study-summary", kit.summary.trim()));

  const points = Array.isArray(kit.key_points) ? kit.key_points.filter((p) => typeof p === "string" && p.trim()) : [];
  if (points.length) {
    const section = htmlEl("section");
    const title = htmlEl("p", "study-section-title");
    title.append(document.createTextNode("Key points"), htmlEl("span", "count", String(points.length)));
    const list = htmlEl("ul", "study-points");
    points.forEach((point) => list.appendChild(htmlEl("li", "", point.trim())));
    section.append(title, list);
    container.appendChild(section);
  }

  if (kit.flashcards.length) {
    const section = htmlEl("section");
    const title = htmlEl("p", "study-section-title");
    title.append(document.createTextNode("Flashcards"), htmlEl("span", "count", String(kit.flashcards.length)));
    const grid = htmlEl("div", "flash-grid");
    kit.flashcards.forEach((card, index) => {
      const front = typeof card?.front === "string" ? card.front : "";
      const back = typeof card?.back === "string" ? card.back : "";
      const item = htmlEl("div", "flash-item");
      item.appendChild(htmlEl("p", "flash-q", `${index + 1}. ${front}`));
      item.appendChild(htmlEl("p", "flash-a", back));
      grid.appendChild(item);
    });
    section.append(title, grid);
    container.appendChild(section);
  }

  if (kit.quiz.length) {
    const section = htmlEl("section");
    const title = htmlEl("p", "study-section-title");
    title.append(document.createTextNode("Practice quiz"), htmlEl("span", "count", String(kit.quiz.length)));
    const list = htmlEl("div", "quiz-list");
    kit.quiz.forEach((item, index) => {
      const choices = Array.isArray(item?.choices) ? item.choices.filter((c) => typeof c === "string") : [];
      const details = document.createElement("details");
      details.className = "quiz-item";
      const summary = document.createElement("summary");
      summary.textContent = `${index + 1}. ${typeof item?.question === "string" ? item.question : ""}`;
      details.appendChild(summary);
      if (choices.length) {
        const order = document.createElement("ol");
        order.className = "quiz-choices";
        choices.forEach((choice) => order.appendChild(htmlEl("li", "", choice)));
        details.appendChild(order);
      }
      const answerIndex = Number(item?.answer_index);
      const hasAnswer = Number.isInteger(answerIndex) && answerIndex >= 0 && answerIndex < choices.length;
      const answer = htmlEl("p", "quiz-answer");
      if (hasAnswer) {
        answer.appendChild(htmlEl("strong", "", `Answer: ${String.fromCharCode(65 + answerIndex)}. `));
      }
      answer.appendChild(
        document.createTextNode(typeof item?.explanation === "string" ? item.explanation : ""),
      );
      details.appendChild(answer);
      list.appendChild(details);
    });
    section.append(title, list);
    container.appendChild(section);
  }
}

async function handleStudySubmit(event) {
  event.preventDefault();
  if (dom.studySubmit.disabled) return;
  if (!dom.studyForm.reportValidity()) return;
  const topic = dom.studyTopic.value.trim();
  const count = Number(dom.studyCount.value);
  const notes = dom.studyNotes.value.trim();
  const formError = (message, field) => {
    setStatus(dom.studyStatus, message, "error");
    if (field) field.focus();
  };
  if (!topic) return formError("Enter a topic for the study kit.", dom.studyTopic);
  if (!Number.isInteger(count) || count < 3 || count > 8) {
    return formError("Cards and quiz count must be a whole number from 3 to 8.", dom.studyCount);
  }

  dom.studyResult.hidden = true;
  setBusy(dom.studySubmit, true, "Building study kit…");
  setStatus(dom.studyStatus, "Building notes, flashcards, and a mini quiz…", "loading", { spinner: true });
  try {
    const response = await apiFetch("/api/study", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/markdown, text/plain" },
      body: JSON.stringify({ topic, notes, count }),
    });
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    const raw = await response.text();
    let kit = null;
    if (contentType.includes("json") || /^\s*\{/.test(raw)) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) kit = parsed;
      } catch {
        kit = null;
      }
    }
    let markdown = "";
    let provider = response.headers.get("x-proxima-provider") || "";
    let badge = response.headers.get("x-proxima-badge") || "";
    let defaultName = `${slugify(topic, "study")}-study.md`;
    if (kit) {
      if (typeof kit.markdown !== "string" || !kit.markdown.trim()) {
        throw new Error(extractDetail(kit) || "The backend did not return Markdown.");
      }
      markdown = kit.markdown;
      if (typeof kit.provider === "string" && kit.provider) provider = kit.provider;
      if (typeof kit.badge === "string" && kit.badge) badge = kit.badge;
      if (typeof kit.filename === "string" && sanitizeFilename(kit.filename)) {
        defaultName = sanitizeFilename(kit.filename);
      } else if (typeof kit.topic === "string" && kit.topic.trim()) {
        defaultName = `${slugify(kit.topic, "study")}-study.md`;
      }
    } else {
      markdown = raw;
      if (!markdown.trim()) throw new Error("The backend returned an empty study kit.");
      const headerName = filenameFromHeaders(response.headers, "");
      if (headerName) defaultName = headerName;
    }
    if (!/\.md$/i.test(defaultName)) defaultName = `${defaultName}.md`;

    const bytes = new TextEncoder().encode(markdown).byteLength;
    setStatus(dom.studyStatus, `Study kit ready (${formatBytes(bytes)}). Choose where to save the Markdown file.`, "loading", { spinner: true });
    const target = await save({
      title: "Save study kit",
      defaultPath: defaultName,
      filters: dialogFilters("Markdown file", "md"),
    });
    if (!target) {
      setStatus(dom.studyStatus, "Save cancelled. The study kit was not written to disk.", "info");
      return;
    }
    await writeTextFile(target, markdown);
    setStatus(dom.studyStatus, `Saved ${baseName(target)}.`, "ok");
    renderStudyResult(dom.studyResult, { kit, markdown, target, topic, provider, badge });
  } catch (error) {
    setStatus(dom.studyStatus, errorText(error), "error");
  } finally {
    setBusy(dom.studySubmit, false);
  }
}

function initStudy() {
  dom.studyForm.addEventListener("submit", handleStudySubmit);
}

/* ---- 3D part download ---------------------------------------------------- */

const MODEL_FIELDS = [
  { key: "width", domKey: "modelWidth", label: "Width", min: 30, max: 400, unit: "mm" },
  { key: "depth", domKey: "modelDepth", label: "Depth", min: 50, max: 400, unit: "mm" },
  { key: "height", domKey: "modelHeight", label: "Back height", min: 30, max: 400, unit: "mm" },
  { key: "thickness", domKey: "modelThickness", label: "Wall", min: 2, max: 30, unit: "mm" },
  { key: "lip_height", domKey: "modelLip", label: "Lip", min: 3, max: 80, unit: "mm" },
  { key: "lean", domKey: "modelLean", label: "Lean", min: 0, max: 45, unit: "°" },
];

function modelMode() {
  const active = dom.modelModes.find((input) => input.checked) || dom.modelModes[0];
  return active ? active.value : "dims";
}

function syncModelMode() {
  const dimsMode = modelMode() === "dims";
  dom.modelDims.hidden = !dimsMode;
  dom.modelPromptWrap.hidden = dimsMode;
  MODEL_FIELDS.forEach(({ domKey }) => {
    dom[domKey].disabled = !dimsMode;
    dom[domKey].required = dimsMode;
  });
  dom.modelPrompt.disabled = dimsMode;
  dom.modelPrompt.required = !dimsMode;
}

async function handleModelSubmit(event) {
  event.preventDefault();
  if (dom.modelSubmit.disabled) return;
  const mode = modelMode();
  if (!dom.modelForm.reportValidity()) return;

  let payload;
  let fallbackName;
  if (mode === "prompt") {
    const prompt = dom.modelPrompt.value.trim();
    if (!prompt) {
      setStatus(dom.modelStatus, "Describe the part you want OpenSCAD to build.", "error");
      dom.modelPrompt.focus();
      return;
    }
    payload = { prompt };
    fallbackName = "proxima-part.stl";
  } else {
    payload = {};
    for (const field of MODEL_FIELDS) {
      const input = dom[field.domKey];
      const raw = input.value.trim();
      const value = Number(raw);
      if (raw === "" || !Number.isFinite(value) || value < field.min || value > field.max) {
        setStatus(
          dom.modelStatus,
          `${field.label} must be a number from ${field.min} to ${field.max} ${field.unit}.`,
          "error",
        );
        input.focus();
        return;
      }
      payload[field.key] = value;
    }
    fallbackName = `proxima-stand-${payload.width}x${payload.depth}x${payload.height}.stl`;
  }

  dom.modelResult.hidden = true;
  setBusy(dom.modelSubmit, true, mode === "prompt" ? "Designing part…" : "Compiling STL…");
  setStatus(
    dom.modelStatus,
    mode === "prompt"
      ? "Designing the part and compiling the STL on the backend…"
      : "Sending the dimensions to OpenSCAD on the backend…",
    "loading",
    { spinner: true },
  );
  try {
    const response = await apiFetch("/api/model", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "model/stl, application/octet-stream, application/json",
      },
      body: JSON.stringify(payload),
    });
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      let data = null;
      try {
        data = await response.json();
      } catch {
        /* Fall through to the generic message. */
      }
      throw new Error(extractDetail(data) || "The backend returned JSON instead of an STL file.");
    }
    const buffer = await response.arrayBuffer();
    if (!buffer || buffer.byteLength === 0) throw new Error("The backend returned an empty STL file.");

    let defaultName = filenameFromHeaders(response.headers, fallbackName);
    if (!/\.stl$/i.test(defaultName)) defaultName = `${defaultName}.stl`;
    const triangles = response.headers.get("x-proxima-triangles") || "";
    const provider = response.headers.get("x-proxima-provider") || "";
    const badge = response.headers.get("x-proxima-badge") || "";

    setStatus(dom.modelStatus, `STL ready (${formatBytes(buffer.byteLength)}). Choose where to save it.`, "loading", { spinner: true });
    const target = await save({
      title: "Save STL part",
      defaultPath: defaultName,
      filters: dialogFilters("STL 3D model", "stl"),
    });
    if (!target) {
      setStatus(dom.modelStatus, "Save cancelled. The STL was not written to disk.", "info");
      return;
    }
    await writeFile(target, new Uint8Array(buffer));
    setStatus(dom.modelStatus, `Saved ${baseName(target)}.`, "ok");
    renderSavedCard(dom.modelResult, {
      icon: "cube",
      kicker: "Saved to disk · via writeFile",
      path: target,
      meta: [
        triangles ? `${triangles} triangles` : "",
        formatBytes(buffer.byteLength),
        mode === "prompt" ? badge || providerLabel(provider) || "Proxima backend" : "OpenSCAD template",
        "in millimetres",
      ],
      note: "OpenSCAD compiled the part and deleted the temporary .scad and .stl files on the backend.",
    });
  } catch (error) {
    setStatus(dom.modelStatus, errorText(error), "error");
  } finally {
    setBusy(dom.modelSubmit, false);
  }
}

function initModel() {
  dom.modelModes.forEach((input) => input.addEventListener("change", syncModelMode));
  syncModelMode();
  dom.modelForm.addEventListener("submit", handleModelSubmit);
}

/* ---- Onboarding data ----------------------------------------------------- */

function readLocalOnboarding() {
  try {
    const parsed = JSON.parse(localStorage.getItem(ONBOARDING_STORAGE_KEY) || "null");
    if (parsed && typeof parsed === "object") {
      return {
        completed: Boolean(parsed.completed),
        name: typeof parsed.name === "string" ? parsed.name : "",
        tone: typeof parsed.tone === "string" ? parsed.tone : "",
        role: typeof parsed.role === "string" ? parsed.role : "",
        completed_at: typeof parsed.completed_at === "string" ? parsed.completed_at : null,
      };
    }
  } catch {
    /* Local storage is optional. */
  }
  return null;
}

function writeLocalOnboarding(data) {
  try {
    localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* Keep answers in memory when storage is blocked. */
  }
}

async function fetchOnboarding(timeoutMs = 12000) {
  try {
    const response = await apiFetch("/api/onboarding", { cache: "no-store" }, timeoutMs);
    return await response.json();
  } catch {
    return null;
  }
}

async function saveOnboarding(patch) {
  const response = await apiFetch(
    "/api/onboarding",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(patch),
    },
    20000,
  );
  return response.json();
}

function applyOnboarding() {
  const name = String(state.onboarding.name || "").trim();
  const tone = String(state.onboarding.tone || "").trim();
  const role = String(state.onboarding.role || "").trim();
  if (dom.chatGreeting) dom.chatGreeting.textContent = name ? `Hi, ${name}.` : "Welcome to Proxima";
  if (dom.chatEmptyTitle) dom.chatEmptyTitle.textContent = name ? `Hi, ${name}.` : "Hello.";
  if (dom.chatLede) {
    const base = "Ask once. Proxima routes your message to chat or a workflow and saves files to this computer.";
    dom.chatLede.textContent = tone ? `${tone} tone. ${base}` : base;
  }
  if (dom.chatEmptyDesc) {
    const parts = [];
    if (name) parts.push(`Good to see you, ${name}.`);
    parts.push("One calm chat for questions, slide decks, study kits, 3D parts, research, and code.");
    if (role) parts.push(`Set up for your work as ${role}.`);
    dom.chatEmptyDesc.textContent = parts.join(" ");
  }
}

/* ---- Unified chat -------------------------------------------------------- */

function renderChat() {
  if (!dom.chatThread) return;
  dom.chatThread.replaceChildren();
  if (!state.chat.messages.length) {
    if (dom.chatEmpty) dom.chatThread.appendChild(dom.chatEmpty);
    return;
  }
  state.chat.messages.forEach((message) => {
    const bubble = htmlEl("article", `chat-msg ${message.role === "user" ? "chat-msg-user" : "chat-msg-ai"}${message.error ? " chat-error" : ""}`);
    if (message.role === "user") {
      bubble.textContent = message.text;
    } else {
      const meta = htmlEl("div", "chat-meta");
      meta.appendChild(htmlEl("span", "chat-badge", message.badge || "PROXIMA · ROUTE"));
      const provider = providerLabel(message.provider);
      if (provider) meta.appendChild(htmlEl("span", "", provider));
      const copy = htmlEl("button", "chat-copy", "Copy");
      copy.type = "button";
      copy.addEventListener("click", async () => {
        const ok = await copyText(message.text);
        copy.textContent = ok ? "Copied" : "Copy failed";
        clearTimeout(copy.__copyTimer);
        copy.__copyTimer = setTimeout(() => {
          copy.textContent = "Copy";
        }, 1400);
      });
      meta.appendChild(copy);
      bubble.appendChild(meta);
      bubble.appendChild(htmlEl("pre", "chat-reply-text", message.text));
      if (Array.isArray(message.artifacts) && message.artifacts.length) {
        const row = htmlEl("div", "chat-artifact-row");
        message.artifacts.forEach((artifact) => {
          if (!artifact || !artifact.name || !artifact.url) return;
          const button = htmlEl("button", "chat-artifact", `Save ${artifact.name}`);
          button.type = "button";
          button.addEventListener("click", () => saveChatArtifact(artifact, button));
          row.appendChild(button);
        });
        if (row.childElementCount) bubble.appendChild(row);
      }
    }
    dom.chatThread.appendChild(bubble);
  });
  dom.chatThread.scrollTop = dom.chatThread.scrollHeight;
}

async function saveChatArtifact(artifact, button) {
  setActionBusy(button, true, "Saving…");
  try {
    const response = await apiFetch(artifact.url, { cache: "no-store" }, 120000);
    const buffer = await response.arrayBuffer();
    if (!buffer || buffer.byteLength === 0) throw new Error("The backend returned an empty file.");
    const target = await save({
      title: `Save ${artifact.name}`,
      defaultPath: artifact.name,
      filters: dialogFilters("File", extOf(artifact.name)),
    });
    if (!target) {
      setActionBusy(button, false);
      return;
    }
    await writeFile(target, new Uint8Array(buffer));
    button.textContent = "Saved";
    button.disabled = true;
  } catch (error) {
    setActionBusy(button, false);
    button.textContent = "Save failed";
    button.title = errorText(error);
  }
}

async function pollChatJob(jobId) {
  const started = Date.now();
  while (Date.now() - started < 360000) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    const response = await apiFetch(`/api/chat/${encodeURIComponent(jobId)}`, { cache: "no-store" }, 30000);
    const data = await response.json();
    if (data.status === "done") return data;
    if (data.status === "error") throw new Error(data.error || "The chat job failed on the backend.");
    if (data.status === "cancelled") throw new Error("The chat job was cancelled.");
  }
  throw new Error("The chat job took too long. Check the backend log.");
}

async function handleChatSubmit(event) {
  event.preventDefault();
  if (state.chat.busy) return;
  const message = dom.chatInput.value.trim();
  if (!message) {
    dom.chatInput.focus();
    return;
  }
  state.chat.messages.push({ role: "user", text: message });
  dom.chatInput.value = "";
  state.chat.busy = true;
  setBusy(dom.chatSend, true, "Working…");
  renderChat();
  try {
    const response = await apiFetch(
      "/api/chat",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ message }),
      },
      30000,
    );
    const job = await response.json();
    const done = await pollChatJob(job.job_id);
    let reply = "";
    if (typeof done.result === "string") reply = done.result;
    else if (done.result && typeof done.result === "object") {
      reply = done.result.markdown || done.result.reply || done.result.final || "";
    }
    if (!reply) reply = "Done. The task finished on the backend, but it returned no text.";
    state.chat.messages.push({
      role: "assistant",
      text: reply,
      badge: done.route_badge || done.badge || (done.result && done.result.route_badge) || "",
      provider: done.provider || "",
      artifacts: Array.isArray(done.artifacts) ? done.artifacts : [],
    });
  } catch (error) {
    state.chat.messages.push({ role: "assistant", text: errorText(error), error: true });
  } finally {
    state.chat.busy = false;
    setBusy(dom.chatSend, false);
    renderChat();
    dom.chatInput.focus();
  }
}

function initChat() {
  if (!dom.chatForm) return;
  dom.chatForm.addEventListener("submit", handleChatSubmit);
  dom.chatInput.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      dom.chatForm.requestSubmit();
    }
  });
  renderChat();
}

/* ---- First-launch onboarding wizard -------------------------------------- */

function setActionBusy(button, busy, label = "Working…") {
  if (!button) return;
  if (busy) {
    if (!button.dataset.idleText) button.dataset.idleText = button.textContent;
    button.textContent = label;
    button.disabled = true;
  } else {
    if (button.dataset.idleText) button.textContent = button.dataset.idleText;
    button.disabled = false;
  }
}

function wizardWorker(id) {
  const list = state.workers && Array.isArray(state.workers.workers) ? state.workers.workers : [];
  return list.find((item) => item.id === id) || null;
}

function wizardProviderConnected(entry, worker) {
  if (entry && entry.last_test && typeof entry.last_test === "object" && entry.last_test.ok) return true;
  if (entry && entry.enabled) return true;
  if (worker && worker.has_session) return true;
  return false;
}

function setWizardMessage(key, text, kind = "info") {
  state.wizardMessages[key] = text ? { text, kind } : null;
}

function wizardMessageNode(key) {
  const node = htmlEl("p", "inline-status wizard-provider-msg");
  const message = state.wizardMessages[key];
  if (message) setStatus(node, message.text, message.kind);
  else node.hidden = true;
  return node;
}

async function loadWorkers() {
  try {
    const response = await apiFetch("/api/workers", { cache: "no-store" }, 20000);
    state.workers = await response.json();
  } catch {
    state.workers = null;
  }
  if (dom.onboarding && !dom.onboarding.hidden) renderWizardProviders();
}

async function refreshProvidersAndWorkers() {
  try {
    const response = await apiFetch("/api/providers", { cache: "no-store" }, 30000);
    state.providers = await response.json();
    state.providersLoaded = true;
    renderProviders();
  } catch {
    /* Keep the last provider list; the card shows the save result. */
  }
  await loadWorkers();
}

function renderWizardProviders() {
  const list = dom.onboardingProviders;
  if (!list) return;
  list.replaceChildren();
  WIZARD_PROVIDERS.forEach((item) => {
    const entry = providerEntry(item.provider);
    const worker = item.worker ? wizardWorker(item.worker) : null;
    const connected = wizardProviderConnected(entry, worker);
    const card = htmlEl("article", "wizard-provider");
    card.dataset.provider = item.provider;
    card.dataset.connected = String(connected);

    const top = htmlEl("div", "wizard-provider-top");
    const dot = htmlEl("span", "provider-dot");
    dot.dataset.state = connected ? "ok" : "off";
    dot.setAttribute("aria-hidden", "true");
    const copy = htmlEl("div", "wizard-provider-title");
    copy.appendChild(htmlEl("strong", "", item.label));
    copy.appendChild(htmlEl("small", "", (entry && entry.description) || item.fallback));
    const stateChip = htmlEl("span", "wizard-provider-state", connected ? "Connected" : "Not connected");
    top.append(dot, copy, stateChip);
    card.appendChild(top);

    const actions = htmlEl("div", "wizard-provider-actions");
    const connectButton = htmlEl("button", "btn btn-primary btn-small", "Connect / Sign In");
    connectButton.type = "button";
    connectButton.setAttribute("aria-expanded", "false");
    const testButton = htmlEl("button", "btn btn-secondary btn-small", "Test");
    testButton.type = "button";
    actions.append(connectButton, testButton);
    if (entry && entry.docs_url) {
      const docs = htmlEl("a", "provider-docs", "Docs");
      docs.href = entry.docs_url;
      docs.target = "_blank";
      docs.rel = "noopener noreferrer";
      actions.appendChild(docs);
    }
    card.appendChild(actions);

    const form = htmlEl("form", "wizard-provider-form");
    form.hidden = true;
    const keyField = htmlEl("label", "field");
    keyField.appendChild(htmlEl("span", "", "API key"));
    const keyInput = document.createElement("input");
    keyInput.type = "password";
    keyInput.spellcheck = false;
    keyInput.autocomplete = "off";
    keyInput.maxLength = 4096;
    const hints = [];
    if (entry && entry.has_key) hints.push(`Saved (${entry.key_hint || "key saved"}) - leave blank to keep it`);
    else hints.push("Paste your API key");
    if (entry && Array.isArray(entry.env_keys) && entry.env_keys.length) hints.push(`or set ${entry.env_keys.join(" / ")} on the backend`);
    keyInput.placeholder = hints.join(" · ");
    keyField.appendChild(keyInput);
    form.appendChild(keyField);
    const saveKey = htmlEl("button", "btn btn-primary btn-small", "Save & connect");
    saveKey.type = "submit";
    form.appendChild(saveKey);
    card.appendChild(form);

    if (worker) {
      const sessionRow = htmlEl("div", "button-row");
      const sessionButton = htmlEl("button", "btn btn-secondary btn-small", "Sign in with browser session");
      sessionButton.type = "button";
      sessionRow.appendChild(sessionButton);
      card.appendChild(sessionRow);
      sessionButton.addEventListener("click", () => connectWorkerSession(item, worker, sessionButton));
      const note = htmlEl(
        "p",
        "wizard-session-note",
        worker.has_session ? `Browser session saved for ${worker.label}.` : `Optional: save a ${worker.label} browser login on the backend host.`,
      );
      note.dataset.saved = String(Boolean(worker.has_session));
      card.appendChild(note);
    }

    card.appendChild(wizardMessageNode(item.key));

    connectButton.addEventListener("click", () => {
      form.hidden = !form.hidden;
      connectButton.setAttribute("aria-expanded", String(!form.hidden));
      if (!form.hidden) keyInput.focus();
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const typedKey = keyInput.value.trim();
      const hasSaved = Boolean(entry && entry.has_key);
      if (!typedKey && !hasSaved) {
        setWizardMessage(item.key, `Paste an API key for ${item.label} first.`, "error");
        const msg = card.querySelector(".wizard-provider-msg");
        setStatus(msg, state.wizardMessages[item.key].text, "error");
        keyInput.focus();
        return;
      }
      setActionBusy(saveKey, true, "Saving…");
      setWizardMessage(item.key, "Saving on the backend…", "loading");
      try {
        const body = { enabled: true, auth: "api_key" };
        if (typedKey) body.api_key = typedKey;
        const data = await putProvider(item.provider, body);
        if (data && data.config) {
          state.providers = data.config;
          state.providersLoaded = true;
          renderProviders();
        }
        keyInput.value = "";
        setWizardMessage(item.key, `${item.label} connected. Key stays on the backend.`, "ok");
        await loadWorkers();
      } catch (error) {
        setActionBusy(saveKey, false);
        setWizardMessage(item.key, errorText(error), "error");
        renderWizardProviders();
      }
    });

    testButton.addEventListener("click", () => testWizardProvider(item, entry, worker, testButton));
    list.appendChild(card);
  });
}

async function connectWorkerSession(item, worker, button) {
  setActionBusy(button, true, "Waiting for sign-in…");
  setWizardMessage(
    item.key,
    `A browser window opens on the backend host. Sign in to ${worker.label}. Proxima saves the session only after it sees the signed-in chat page.`,
    "loading",
  );
  const card = button.closest(".wizard-provider");
  const msg = card ? card.querySelector(".wizard-provider-msg") : null;
  if (msg) setStatus(msg, state.wizardMessages[item.key].text, "loading");
  try {
    const response = await apiFetch(`/api/workers/${encodeURIComponent(worker.id)}/login`, { method: "POST" }, 320000);
    const data = await response.json();
    if (data && data.status) state.workers = data.status;
    setWizardMessage(item.key, data.message || (data.ok ? "Browser session saved." : "No session saved."), data.ok ? "ok" : "error");
  } catch (error) {
    setWizardMessage(item.key, errorText(error), "error");
  }
  await loadWorkers();
}

async function testWizardProvider(item, entry, worker, button) {
  if (!entry) {
    setWizardMessage(item.key, "Provider setup needs a reachable backend first.", "error");
    renderWizardProviders();
    return;
  }
  if (worker && worker.has_session && !entry.has_key && !entry.enabled) {
    setWizardMessage(item.key, `Browser session saved for ${worker.label}. It is ready to use.`, "ok");
    renderWizardProviders();
    return;
  }
  setActionBusy(button, true, "Testing…");
  setWizardMessage(item.key, `Testing ${item.label}…`, "loading");
  try {
    const response = await apiFetch(`/api/providers/${encodeURIComponent(item.provider)}/test`, { method: "POST" }, 90000);
    const data = await response.json();
    if (data && data.config) {
      state.providers = data.config;
      state.providersLoaded = true;
      renderProviders();
    }
    const ok = Boolean(data && data.ok);
    setWizardMessage(item.key, (data && data.message) || (ok ? "Connected." : "Connection failed."), ok ? "ok" : "error");
  } catch (error) {
    setWizardMessage(item.key, errorText(error), "error");
  }
  await loadWorkers();
}

async function loadWizardData() {
  state.wizardMessages = {};
  renderWizardProviders();
  loadProviders(true);
  loadWorkers();
  loadWizardSkills();
  loadWizardMcp();
}

function renderSkillsMeta() {
  if (!dom.onboardingSkillsMeta) return;
  const list = Array.isArray(state.skills) ? state.skills : [];
  const enabled = list.filter((item) => item.enabled).length;
  dom.onboardingSkillsMeta.textContent = `${list.length} detected · ${enabled} on · .agents/skills/`;
}

function renderWizardSkills() {
  if (!dom.onboardingSkills) return;
  renderSkillsMeta();
  dom.onboardingSkills.replaceChildren();
  const list = Array.isArray(state.skills) ? state.skills : [];
  if (!list.length) {
    dom.onboardingSkills.appendChild(htmlEl("p", "wizard-empty", "No skills found in .agents/skills/ yet. Add one with SKILL.md."));
    return;
  }
  list.forEach((skill) => {
    const row = htmlEl("div", "wizard-item");
    row.dataset.enabled = String(Boolean(skill.enabled));
    const copy = htmlEl("div", "wizard-item-copy");
    copy.appendChild(htmlEl("strong", "", skill.name));
    copy.appendChild(htmlEl("small", "", skill.description || "No description yet."));
    const toggle = htmlEl("label", "switch");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = Boolean(skill.enabled);
    input.setAttribute("aria-label", `Enable ${skill.name}`);
    toggle.append(input, htmlEl("span", "switch-track"));
    input.addEventListener("change", () => toggleWizardSkill(skill.name, input, row));
    row.append(copy, toggle);
    dom.onboardingSkills.appendChild(row);
  });
}

async function loadWizardSkills() {
  setStatus(dom.onboardingSkillsStatus, "Loading skills…", "loading", { spinner: true });
  try {
    const response = await apiFetch("/api/skills", { cache: "no-store" }, 20000);
    const data = await response.json();
    state.skills = Array.isArray(data.skills) ? data.skills : [];
    setStatus(dom.onboardingSkillsStatus, "", "info");
  } catch (error) {
    state.skills = [];
    setStatus(dom.onboardingSkillsStatus, `Skills need a reachable backend. ${errorText(error)}`, "error");
  }
  renderWizardSkills();
}

async function toggleWizardSkill(name, input, row) {
  const wanted = input.checked;
  input.disabled = true;
  try {
    const response = await apiFetch(
      `/api/skills/${encodeURIComponent(name)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ enabled: wanted }),
      },
      20000,
    );
    const data = await response.json();
    if (Array.isArray(data.skills)) state.skills = data.skills;
    else if (Array.isArray(state.skills)) {
      state.skills = state.skills.map((item) => (item.name === name ? { ...item, enabled: wanted } : item));
    }
    if (row) row.dataset.enabled = String(wanted);
    renderSkillsMeta();
    setStatus(dom.onboardingSkillsStatus, `Skill ${name} ${wanted ? "on" : "off"}. Prompt context updates now.`, "ok");
  } catch (error) {
    input.checked = !wanted;
    setStatus(dom.onboardingSkillsStatus, errorText(error), "error");
  } finally {
    input.disabled = false;
  }
}

async function handleSkillSubmit(event) {
  event.preventDefault();
  const content = dom.onboardingSkillContent.value.trim();
  if (!content) {
    setStatus(dom.onboardingSkillsStatus, "Paste SKILL.md or pick a file or folder first.", "error");
    dom.onboardingSkillContent.focus();
    return;
  }
  const payload = { content, overwrite: Boolean(dom.onboardingSkillOverwrite.checked) };
  const name = dom.onboardingSkillName.value.trim();
  if (name) payload.name = name;
  setActionBusy(dom.onboardingSkillSave, true, "Saving…");
  try {
    const response = await apiFetch(
      "/api/skills",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      },
      20000,
    );
    const data = await response.json();
    if (Array.isArray(data.skills)) state.skills = data.skills;
    const savedName = data.skill && data.skill.name ? data.skill.name : name;
    dom.onboardingSkillName.value = "";
    dom.onboardingSkillContent.value = "";
    dom.onboardingSkillOverwrite.checked = false;
    dom.onboardingSkillForm.hidden = true;
    dom.onboardingAddSkill.setAttribute("aria-expanded", "false");
    setStatus(dom.onboardingSkillsStatus, `Skill ${savedName} saved to .agents/skills/${savedName}/SKILL.md.`, "ok");
    renderWizardSkills();
  } catch (error) {
    setStatus(dom.onboardingSkillsStatus, errorText(error), "error");
  } finally {
    setActionBusy(dom.onboardingSkillSave, false);
  }
}

function skillNameFromPath(path) {
  const parts = String(path || "").split(/[\\/]/).filter(Boolean);
  const folder = parts.length >= 2 ? parts[parts.length - 2] : "";
  const lower = folder.toLowerCase();
  return SKILL_NAME_RE.test(lower) ? lower : "";
}

async function pickSkillFile() {
  try {
    const picked = await open({
      title: "Pick a SKILL.md file",
      multiple: false,
      filters: [{ name: "Skill files", extensions: ["md", "markdown", "txt"] }],
    });
    if (!picked) return;
    const text = await readTextFile(picked);
    dom.onboardingSkillContent.value = text;
    if (!dom.onboardingSkillName.value.trim()) dom.onboardingSkillName.value = skillNameFromPath(picked);
    setStatus(dom.onboardingSkillsStatus, `Loaded ${baseName(picked)}. Review the content, then press Save skill.`, "ok");
  } catch (error) {
    setStatus(dom.onboardingSkillsStatus, `Could not read that file. ${errorText(error)}`, "error");
  }
}

async function pickSkillFolder() {
  try {
    const picked = await open({ title: "Pick a skill folder", directory: true, multiple: false });
    if (!picked) return;
    let entries = [];
    try {
      entries = await readDir(picked);
    } catch {
      entries = [];
    }
    const skillFile = entries.find((entry) => String(entry.name || "").toLowerCase() === "skill.md");
    if (!skillFile) {
      setStatus(dom.onboardingSkillsStatus, "That folder has no SKILL.md file. Pick a skill folder from .agents/skills/. ", "error");
      return;
    }
    const filePath = joinPath(picked, skillFile.name);
    const text = await readTextFile(filePath);
    dom.onboardingSkillContent.value = text;
    if (!dom.onboardingSkillName.value.trim()) dom.onboardingSkillName.value = skillNameFromPath(picked);
    setStatus(dom.onboardingSkillsStatus, `Loaded ${baseName(picked)}/SKILL.md. Review the content, then press Save skill.`, "ok");
  } catch (error) {
    setStatus(dom.onboardingSkillsStatus, `Could not read that folder. ${errorText(error)}`, "error");
  }
}

function renderMcpMeta() {
  if (!dom.onboardingMcpMeta) return;
  const list = Array.isArray(state.mcp) ? state.mcp : [];
  const enabled = list.filter((item) => item.enabled).length;
  dom.onboardingMcpMeta.textContent = `${list.length} configured · ${enabled} on · .agents/mcp.json`;
}

function mcpSummaryText(plugin) {
  if (plugin.url) return plugin.url;
  const args = Array.isArray(plugin.args) ? plugin.args.join(" ") : "";
  return `${plugin.command || ""}${args ? ` ${args}` : ""}`.trim() || "configured server";
}

function renderWizardMcp() {
  if (!dom.onboardingMcp) return;
  renderMcpMeta();
  dom.onboardingMcp.replaceChildren();
  const list = Array.isArray(state.mcp) ? state.mcp : [];
  if (!list.length) {
    dom.onboardingMcp.appendChild(htmlEl("p", "wizard-empty", "No MCP plugins yet. Add one with a command or URL."));
    return;
  }
  list.forEach((plugin) => {
    const row = htmlEl("div", "wizard-item");
    row.dataset.enabled = String(Boolean(plugin.enabled));
    const copy = htmlEl("div", "wizard-item-copy");
    copy.appendChild(htmlEl("strong", "", plugin.name));
    copy.appendChild(htmlEl("small", "", mcpSummaryText(plugin)));
    const toggle = htmlEl("label", "switch");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = Boolean(plugin.enabled);
    input.setAttribute("aria-label", `Enable ${plugin.name}`);
    toggle.append(input, htmlEl("span", "switch-track"));
    input.addEventListener("change", () => toggleWizardMcp(plugin.name, input, row));
    row.append(copy, toggle);
    dom.onboardingMcp.appendChild(row);
  });
}

async function loadWizardMcp() {
  setStatus(dom.onboardingMcpStatus, "Loading MCP plugins…", "loading", { spinner: true });
  try {
    const response = await apiFetch("/api/mcp", { cache: "no-store" }, 20000);
    const data = await response.json();
    state.mcp = Array.isArray(data.plugins) ? data.plugins : [];
    setStatus(dom.onboardingMcpStatus, "", "info");
  } catch (error) {
    state.mcp = [];
    setStatus(dom.onboardingMcpStatus, `MCP plugins need a reachable backend. ${errorText(error)}`, "error");
  }
  renderWizardMcp();
}

async function toggleWizardMcp(name, input, row) {
  const wanted = input.checked;
  input.disabled = true;
  try {
    const response = await apiFetch(
      `/api/mcp/${encodeURIComponent(name)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ enabled: wanted }),
      },
      20000,
    );
    const data = await response.json();
    if (Array.isArray(data.plugins)) state.mcp = data.plugins;
    else if (Array.isArray(state.mcp)) {
      state.mcp = state.mcp.map((item) => (item.name === name ? { ...item, enabled: wanted } : item));
    }
    if (row) row.dataset.enabled = String(wanted);
    renderMcpMeta();
    setStatus(dom.onboardingMcpStatus, `MCP plugin ${name} ${wanted ? "on" : "off"}. Saved to .agents/mcp.json.`, "ok");
  } catch (error) {
    input.checked = !wanted;
    setStatus(dom.onboardingMcpStatus, errorText(error), "error");
  } finally {
    input.disabled = false;
  }
}

function parseArgsLine(raw) {
  const out = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = pattern.exec(String(raw || "")))) out.push(match[1] ?? match[2] ?? match[3]);
  return out;
}

async function handleMcpSubmit(event) {
  event.preventDefault();
  const name = dom.onboardingMcpName.value.trim();
  const target = dom.onboardingMcpTarget.value.trim();
  if (!name || !target) {
    setStatus(dom.onboardingMcpStatus, "Add a plugin name and a command or URL.", "error");
    (name ? dom.onboardingMcpTarget : dom.onboardingMcpName).focus();
    return;
  }
  const enabled = Boolean(dom.onboardingMcpEnabled.checked);
  const payload = { name, enabled };
  if (/^https?:\/\//i.test(target)) {
    payload.url = target;
  } else {
    payload.command = target;
    const args = parseArgsLine(dom.onboardingMcpArgs.value);
    if (args.length) payload.args = args;
  }
  setActionBusy(dom.onboardingMcpSave, true, "Saving…");
  try {
    const response = await apiFetch(
      "/api/mcp",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      },
      20000,
    );
    const data = await response.json();
    if (Array.isArray(data.plugins)) state.mcp = data.plugins;
    dom.onboardingMcpName.value = "";
    dom.onboardingMcpTarget.value = "";
    dom.onboardingMcpArgs.value = "";
    dom.onboardingMcpEnabled.checked = true;
    dom.onboardingMcpForm.hidden = true;
    dom.onboardingAddMcp.setAttribute("aria-expanded", "false");
    setStatus(dom.onboardingMcpStatus, `MCP plugin ${name} saved to .agents/mcp.json.`, "ok");
    renderWizardMcp();
  } catch (error) {
    setStatus(dom.onboardingMcpStatus, errorText(error), "error");
  } finally {
    setActionBusy(dom.onboardingMcpSave, false);
  }
}

function setWizardStep(step) {
  const next = Math.min(3, Math.max(1, Number(step) || 1));
  state.wizardStep = next;
  document.querySelectorAll("[data-wizard-pane]").forEach((pane) => {
    pane.hidden = Number(pane.dataset.wizardPane) !== next;
  });
  document.querySelectorAll("[data-wizard-dot]").forEach((dot) => {
    const index = Number(dot.dataset.wizardDot);
    dot.classList.toggle("is-active", index === next);
    dot.classList.toggle("is-done", index < next);
  });
  if (dom.onboardingBack) dom.onboardingBack.hidden = next === 1;
  if (dom.onboardingNext) dom.onboardingNext.hidden = next === 3;
  if (dom.onboardingFinish) dom.onboardingFinish.hidden = next !== 3;
  if (dom.onboardingSkip) {
    if (next === 2) {
      dom.onboardingSkip.hidden = false;
      dom.onboardingSkip.textContent = "Skip for now";
    } else if (state.onboardingReopen) {
      dom.onboardingSkip.hidden = false;
      dom.onboardingSkip.textContent = "Close";
    } else {
      dom.onboardingSkip.hidden = true;
    }
  }
  if (next !== 1) setStatus(dom.onboardingStepStatus, "", "info");
}

function showWizard(reopen = false) {
  state.onboardingReopen = Boolean(reopen);
  dom.onboardingName.value = state.onboarding.name || "";
  dom.onboardingTone.value = state.onboarding.tone || "";
  dom.onboardingRole.value = state.onboarding.role || "";
  if (dom.onboardingSkillForm) dom.onboardingSkillForm.hidden = true;
  if (dom.onboardingMcpForm) dom.onboardingMcpForm.hidden = true;
  if (dom.onboardingAddSkill) dom.onboardingAddSkill.setAttribute("aria-expanded", "false");
  if (dom.onboardingAddMcp) dom.onboardingAddMcp.setAttribute("aria-expanded", "false");
  setStatus(dom.onboardingSkillsStatus, "", "info");
  setStatus(dom.onboardingMcpStatus, "", "info");
  setStatus(dom.onboardingProviderStatus, "", "info");
  dom.onboarding.hidden = false;
  document.body.style.overflow = "hidden";
  setWizardStep(1);
  loadWizardData();
  setTimeout(() => {
    if (!dom.onboarding.hidden) dom.onboardingName.focus();
  }, 30);
}

function hideWizard() {
  dom.onboarding.hidden = true;
  document.body.style.overflow = "";
  state.onboardingReopen = false;
}

async function handleWizardNext() {
  if (state.wizardStep === 1) {
    const name = dom.onboardingName.value.trim();
    if (!name) {
      setStatus(dom.onboardingStepStatus, "Add a name so Proxima can greet you.", "error");
      dom.onboardingName.focus();
      return;
    }
    const fields = {
      name,
      tone: dom.onboardingTone.value.trim(),
      role: dom.onboardingRole.value.trim(),
    };
    state.onboarding = { ...state.onboarding, ...fields };
    writeLocalOnboarding(state.onboarding);
    try {
      const saved = await saveOnboarding(fields);
      state.onboarding = { ...state.onboarding, ...saved };
      writeLocalOnboarding(state.onboarding);
    } catch {
      /* Saved locally now; Finish Setup retries the backend save. */
    }
    setStatus(dom.onboardingStepStatus, "", "info");
    setWizardStep(2);
    return;
  }
  if (state.wizardStep === 2) {
    setWizardStep(3);
    return;
  }
}

async function finishOnboarding() {
  const name = dom.onboardingName.value.trim() || state.onboarding.name || "";
  if (!name) {
    setWizardStep(1);
    setStatus(dom.onboardingStepStatus, "Add a name before you finish setup.", "error");
    dom.onboardingName.focus();
    return;
  }
  const payload = {
    name,
    tone: dom.onboardingTone.value.trim(),
    role: dom.onboardingRole.value.trim(),
  };
  setActionBusy(dom.onboardingFinish, true, "Finishing…");
  try {
    const saved = await saveOnboarding({ ...payload, completed: true });
    state.onboarding = saved;
    writeLocalOnboarding(saved);
  } catch {
    state.onboarding = {
      ...state.onboarding,
      ...payload,
      completed: true,
      completed_at: new Date().toISOString(),
    };
    writeLocalOnboarding(state.onboarding);
  } finally {
    setActionBusy(dom.onboardingFinish, false);
  }
  hideWizard();
  applyOnboarding();
  if (dom.tabChat) activateTab(dom.tabChat);
  if (dom.chatInput) dom.chatInput.focus();
}

function initWizard() {
  if (!dom.onboarding) return;
  dom.onboardingNext.addEventListener("click", handleWizardNext);
  dom.onboardingFinish.addEventListener("click", finishOnboarding);
  dom.onboardingBack.addEventListener("click", () => setWizardStep(state.wizardStep - 1));
  dom.onboardingSkip.addEventListener("click", () => {
    if (state.wizardStep === 2 && (!state.onboardingReopen || dom.onboardingSkip.textContent === "Skip for now")) {
      setWizardStep(3);
      return;
    }
    hideWizard();
  });
  dom.onboardingName.addEventListener("input", () => setStatus(dom.onboardingStepStatus, "", "info"));
  dom.onboardingAddSkill.addEventListener("click", () => {
    const showForm = dom.onboardingSkillForm.hidden;
    dom.onboardingSkillForm.hidden = !showForm;
    dom.onboardingAddSkill.setAttribute("aria-expanded", String(showForm));
    if (showForm) dom.onboardingSkillName.focus();
  });
  dom.onboardingAddMcp.addEventListener("click", () => {
    const showForm = dom.onboardingMcpForm.hidden;
    dom.onboardingMcpForm.hidden = !showForm;
    dom.onboardingAddMcp.setAttribute("aria-expanded", String(showForm));
    if (showForm) dom.onboardingMcpName.focus();
  });
  dom.onboardingSkillForm.addEventListener("submit", handleSkillSubmit);
  dom.onboardingMcpForm.addEventListener("submit", handleMcpSubmit);
  dom.onboardingSkillFile.addEventListener("click", pickSkillFile);
  dom.onboardingSkillFolder.addEventListener("click", pickSkillFolder);
}

async function bootOnboarding() {
  const local = readLocalOnboarding();
  const server = await fetchOnboarding(4000);
  if (server && typeof server === "object") {
    const localDone = Boolean(local && local.completed);
    if (localDone && !server.completed && !server.name) {
      state.onboarding = local;
    } else {
      state.onboarding = { ...state.onboarding, ...server };
      writeLocalOnboarding(state.onboarding);
    }
  } else if (local) {
    state.onboarding = local;
  }
  applyOnboarding();
  if (!state.onboarding.completed) showWizard(false);
}

/* ---- Boot ---------------------------------------------------------------- */

function cacheDom() {
  Object.entries(DOM_IDS).forEach(([key, id]) => {
    dom[key] = document.getElementById(id);
  });
  dom.tabs = [...document.querySelectorAll(".nav [role='tab']")];
  dom.panels = [...document.querySelectorAll(".workspace > .panel[role='tabpanel']")];
  dom.modelModes = [...document.querySelectorAll('input[name="model-mode"]')];
}

function init() {
  cacheDom();
  const savedUrl = loadBackendUrl();
  applyBackendUrl(savedUrl);
  setStatus(
    dom.settingsStatus,
    savedUrl === DEFAULT_BACKEND_URL
      ? `Default backend: ${DEFAULT_BACKEND_URL}. On another device, use http://<LAN-IP>:8000 from hostname -I.`
      : `Saved backend: ${savedUrl}. Default is ${DEFAULT_BACKEND_URL}.`,
    "info",
  );
  initSettings();
  initTabs();
  initChat();
  initWizard();
  initRewrite();
  initPptx();
  initStudy();
  initModel();
  applyOnboarding();
  bootOnboarding();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
