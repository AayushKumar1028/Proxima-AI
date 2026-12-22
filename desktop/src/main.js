import { open, save } from "@tauri-apps/plugin-dialog";
import { readDir, readTextFile, writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { fetch as httpFetch } from "@tauri-apps/plugin-http";

const DEFAULT_BACKEND_URL = "http://100.123.97.38:8000";
const STORAGE_KEY = "proxima.desktop.backendUrl";
const MAX_LOCAL_FILES = 30;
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
  if (value === "openai") return "OpenAI";
  if (value === "claude") return "Claude";
  if (value === "perplexity") return "Perplexity";
  if (value === "grok") return "Grok";
  if (value === "copilot") return "GitHub Copilot";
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

const BACKEND_EXAMPLE = "http://100.123.97.38:8000";
const UNREACHABLE_HELP =
  "On this device, check Tailscale is connected. On the Dell G15, run sudo systemctl start proxima and confirm the address with tailscale ip -4 (use port 8000).";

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
  if (!parsed.hostname) return { ok: false, url: null, message: "Add a host name or Tailscale IP, such as 100.123.97.38." };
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
      throw new Error("The backend took too long to answer. Check the Dell G15 and try again.");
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
          `The server at ${url} answered HTTP ${healthStatus}. It is reachable, but it is not answering like Proxima. Check that the port is 8000 and the URL points to the Dell G15 backend.`,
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
  wrap.appendChild(htmlEl("p", "routing-title", "Balanced routing"));
  const routing = state.providers && state.providers.routing;
  ["research", "code", "general"].forEach((key) => {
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
      "Least-used provider first. If one fails, the next one answers. Every cloud draft gets a local Ollama QA pass before you see it.",
    ),
  );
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
  try {
    const response = await apiFetch("/api/providers", { cache: "no-store" }, 30000);
    const data = await response.json();
    state.providers = data;
    state.providersLoaded = true;
    renderProviders();
    setStatus(
      dom.providersStatus,
      "Changes save on the backend machine. Keys are never returned to this app. Use Test connection to update each status dot.",
      "info",
    );
  } catch (error) {
    state.providers = null;
    state.providersLoaded = false;
    if (dom.providersList) dom.providersList.replaceChildren();
    setStatus(dom.providersStatus, `Provider setup needs a reachable desktop-mode backend. ${errorText(error)}`, "error");
  }
}

function activateSettingsTab(name) {
  const target = name === "providers" ? "providers" : "connection";
  document.querySelectorAll(".settings-tab").forEach((button) => {
    const selected = button.dataset.settingsTab === target;
    button.setAttribute("aria-selected", selected ? "true" : "false");
    button.tabIndex = selected ? 0 : -1;
  });
  if (dom.settingsPaneConnection) dom.settingsPaneConnection.hidden = target !== "connection";
  if (dom.settingsPaneProviders) dom.settingsPaneProviders.hidden = target !== "providers";
  if (target === "providers") loadProviders(false);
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
    setStatus(dom.settingsStatus, `Reset to the Dell G15 default: ${DEFAULT_BACKEND_URL}`, "ok");
  });

  dom.settingsTest.addEventListener("click", testConnection);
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
      ? `Default backend: ${DEFAULT_BACKEND_URL} over Tailscale.`
      : `Saved backend: ${savedUrl}. Default is ${DEFAULT_BACKEND_URL}.`,
    "info",
  );
  initSettings();
  initTabs();
  initRewrite();
  initPptx();
  initStudy();
  initModel();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
