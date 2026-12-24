import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { fetch as httpFetch } from "@tauri-apps/plugin-http";

const DEFAULT_BACKEND_URL = "http://localhost:8000";
const STORAGE_KEY = "proxima.desktop.backendUrl";
const FALLBACK_STORAGE_KEY = "proxima.desktop.fallbackUrl";
const DRAFT_STORAGE_KEY = "proxima.desktop.quickDraft";
const MAX_QUESTION_CHARS = 2000;
const DISPLAY_LIMIT = 1400;
const BASE_HEIGHT = 104;
const EXPANDED_MIN_HEIGHT = 176;
const MAX_HEIGHT = 460;
const PROBE_TIMEOUT_MS = 2500;
const STREAM_IDLE_TIMEOUT_MS = 16000;
const POLL_INTERVAL_MS = 500;
const POLL_TIMEOUT_MS = 360000;

const state = {
  busy: false,
  completed: false,
  streamDone: false,
  prompt: "",
  jobId: "",
  answer: "",
  visibleChars: 0,
  badge: "",
  provider: "",
  route: "",
  error: "",
  activeBase: "",
  controller: null,
  pumpTimer: null,
  resizeFrame: 0,
};

const els = {};
const REDUCED_MOTION = Boolean(
  typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches,
);

function isTauriRuntime() {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

function normalizeBackendUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return "";
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return "";
  }
}

function loadBackendUrls() {
  try {
    const primary = normalizeBackendUrl(localStorage.getItem(STORAGE_KEY)) || DEFAULT_BACKEND_URL;
    const fallback = normalizeBackendUrl(localStorage.getItem(FALLBACK_STORAGE_KEY)) || "";
    return { primary, fallback };
  } catch {
    return { primary: DEFAULT_BACKEND_URL, fallback: "" };
  }
}

function readDraft() {
  try {
    return localStorage.getItem(DRAFT_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function persistDraft(text) {
  try {
    if (text) localStorage.setItem(DRAFT_STORAGE_KEY, text);
    else localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    /* Storage is optional; the hidden window keeps the input value in memory. */
  }
}

function humanError(error) {
  if (!error) return "Something went wrong.";
  const raw = typeof error === "string" ? error : error.message || String(error);
  return raw.split("\n")[0].trim().slice(0, 320) || "Something went wrong.";
}

async function desktopFetch(url, options = {}, timeoutMs = 30000) {
  const fetcher = isTauriRuntime() ? httpFetch : window.fetch.bind(window);
  const headers = { ...(options.headers || {}) };
  if (!headers["X-Proxima-Mode"]) headers["X-Proxima-Mode"] = "desktop";
  if (timeoutMs <= 0) {
    return await fetcher(url, { ...options, headers });
  }
  const controller = new AbortController();
  const external = options.signal;
  const relayAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", relayAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(url, { ...options, headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (external) external.removeEventListener("abort", relayAbort);
  }
}

async function responseError(response) {
  let detail = "";
  try {
    const data = await response.json();
    if (typeof data.detail === "string") detail = data.detail;
    else if (data.detail) detail = JSON.stringify(data.detail);
    else if (typeof data.error === "string") detail = data.error;
  } catch {
    /* Some errors have no JSON body. */
  }
  return `The host answered HTTP ${response.status}${detail ? `: ${detail}` : "."}`;
}

async function probeBase(base) {
  try {
    const health = await desktopFetch(`${base}/api/health`, { method: "GET", cache: "no-store" }, PROBE_TIMEOUT_MS);
    if (health.ok) return true;
    if (health.status === 404) {
      const manifest = await desktopFetch(`${base}/manifest.json`, { method: "GET", cache: "no-store" }, PROBE_TIMEOUT_MS);
      return manifest.ok;
    }
    return false;
  } catch {
    return false;
  }
}

async function resolveBase() {
  if (state.activeBase) return state.activeBase;
  const { primary, fallback } = loadBackendUrls();
  for (const base of [primary, fallback].filter(Boolean)) {
    if (await probeBase(base)) {
      state.activeBase = base;
      return base;
    }
  }
  throw new Error("Offline · Proxima host unreachable. Press Tab to open the full chat and check Settings.");
}

function sleep(milliseconds, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    if (!signal) return;
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
}

function chatReplyText(result) {
  if (typeof result === "string") return result;
  if (result && typeof result === "object" && !Array.isArray(result)) {
    for (const key of ["markdown", "reply", "final", "text"]) {
      if (typeof result[key] === "string" && result[key].trim()) return result[key];
    }
  }
  return "";
}

function routeLabel(raw) {
  const text = String(raw || "").trim();
  if (!text) return "ROUTED";
  if (text.includes("·") || text.includes("+")) return text.toUpperCase().slice(0, 28);
  const labels = {
    chat: "CHAT",
    research: "RESEARCH",
    pptx: "SLIDES",
    study: "STUDY",
    model: "3D PART",
    cad: "3D PART",
    python: "PYTHON",
  };
  return labels[text.toLowerCase()] || text.toUpperCase().slice(0, 28);
}

function setStatus(text) {
  if (els.status) els.status.textContent = text;
}

function showAnswerPanel() {
  if (els.answer) els.answer.hidden = false;
}

function renderMeta() {
  if (els.route) els.route.textContent = routeLabel(state.route);
}

function compactText(raw) {
  return String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/^```[a-zA-Z0-9_-]*\n?/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function compactAnswerText() {
  if (!state.answer) return "";
  const shown = state.answer.slice(0, Math.min(state.visibleChars, DISPLAY_LIMIT));
  const formatted = compactText(shown);
  if (state.answer.length > DISPLAY_LIMIT && state.visibleChars >= DISPLAY_LIMIT) {
    return `${formatted}\n\n… Press Tab or Open chat to read the full answer.`;
  }
  return formatted;
}

function renderAnswer() {
  if (!els.answerBody) return;
  let text = compactAnswerText();
  if (state.error) text = text ? `${text}\n\n${state.error}` : state.error;
  els.answerBody.textContent = text;
  els.answerBody.hidden = !text;
  els.answerBody.classList.toggle("is-error", Boolean(state.error) && !state.answer);
  els.answerBody.scrollTop = els.answerBody.scrollHeight;
}

function stopPump() {
  if (state.pumpTimer) {
    window.clearInterval(state.pumpTimer);
    state.pumpTimer = null;
  }
}

function pumpStep() {
  if (!state.busy) {
    stopPump();
    return;
  }
  const cap = Math.min(state.answer.length, DISPLAY_LIMIT + 90);
  if (state.visibleChars < cap) {
    const remaining = cap - state.visibleChars;
    const stride = Math.max(2, Math.min(28, Math.ceil(remaining / 10)));
    state.visibleChars = Math.min(cap, state.visibleChars + stride);
    renderAnswer();
  }
  if (state.streamDone && state.visibleChars >= cap) {
    stopPump();
    state.visibleChars = state.answer.length;
    completeAnswer();
  }
}

function schedulePump() {
  if (REDUCED_MOTION) {
    state.visibleChars = state.answer.length;
    renderAnswer();
    if (state.streamDone) completeAnswer();
    return;
  }
  if (state.pumpTimer) return;
  state.pumpTimer = window.setInterval(pumpStep, 16);
  pumpStep();
}

function setBusyUi(busy) {
  state.busy = Boolean(busy);
  if (els.shell) els.shell.dataset.state = busy ? "busy" : "idle";
  if (els.send) els.send.disabled = Boolean(busy);
  if (els.answer) els.answer.setAttribute("aria-busy", busy ? "true" : "false");
}

function focusInput() {
  if (!els.input) return;
  try {
    els.input.focus({ preventScroll: true });
    const end = els.input.value.length;
    els.input.setSelectionRange(end, end);
  } catch {
    /* Focus is best-effort when the window is hidden. */
  }
}

function syncLayout() {
  if (state.resizeFrame) cancelAnimationFrame(state.resizeFrame);
  state.resizeFrame = requestAnimationFrame(() => {
    state.resizeFrame = 0;
    const panelVisible = Boolean(els.answer && !els.answer.hidden);
    const measured = Math.ceil(els.shell ? els.shell.getBoundingClientRect().height : BASE_HEIGHT) + 2;
    const target = panelVisible ? Math.max(EXPANDED_MIN_HEIGHT, Math.min(MAX_HEIGHT, measured)) : BASE_HEIGHT;
    if (isTauriRuntime()) {
      invoke("desktop_quick_launch_resize", { height: target }).catch(() => {});
    }
  });
}

function completeAnswer() {
  if (state.completed) return;
  stopPump();
  state.visibleChars = state.answer.length;
  state.completed = true;
  setBusyUi(false);
  setStatus(state.badge ? `${state.badge} · ready` : "Answer ready");
  renderAnswer();
  syncLayout();
  focusInput();
}

function failAnswer(message) {
  if (state.completed) return;
  stopPump();
  state.error = humanError(message);
  state.visibleChars = state.answer.length;
  state.completed = true;
  setBusyUi(false);
  if (els.shell) els.shell.dataset.state = "error";
  setStatus("Not answered");
  syncLayout();
  renderAnswer();
  focusInput();
}

function applyStreamEvent(event, data) {
  if (!data || typeof data !== "object") return;
  if (event === "status") {
    if (data.route_badge || data.route) {
      state.route = data.route_badge || data.route;
      renderMeta();
    }
    if (data.status === "running") setStatus("Routing through Proxima…");
    else if (data.status === "queued") setStatus("Queued…");
  } else if (event === "meta") {
    state.badge = data.badge || "";
    state.provider = data.provider || "";
    if (data.route_badge) state.route = data.route_badge;
    else if (data.route) state.route = data.route;
    renderMeta();
    setStatus("Streaming answer…");
    showAnswerPanel();
    syncLayout();
  } else if (event === "delta") {
    if (typeof data.text === "string" && data.text) {
      state.answer += data.text;
      showAnswerPanel();
      schedulePump();
    }
  } else if (event === "done") {
    state.streamDone = true;
    if (REDUCED_MOTION) {
      state.visibleChars = state.answer.length;
      renderAnswer();
      completeAnswer();
    } else {
      schedulePump();
      if (state.busy) setStatus("Streaming answer…");
    }
  } else if (event === "error") {
    failAnswer(data.message || "The question failed on the host.");
  }
}

function parseSseBlock(block) {
  let event = "message";
  const dataLines = [];
  for (const rawLine of block.split("\n")) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    const separator = rawLine.indexOf(":");
    const field = separator === -1 ? rawLine : rawLine.slice(0, separator);
    let value = separator === -1 ? "" : rawLine.slice(separator + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value.trim();
    else if (field === "data") dataLines.push(value);
  }
  if (!dataLines.length) return null;
  const rawData = dataLines.join("\n");
  let data = rawData;
  try {
    data = JSON.parse(rawData);
  } catch {
    /* Keep plain text payloads. */
  }
  return { event, data };
}

function readWithTimeout(reader, milliseconds) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("The answer stream stopped responding."));
    }, milliseconds);
    reader.read().then(
      (chunk) => {
        clearTimeout(timer);
        resolve(chunk);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function consumeSse(response, onEvent) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      // Any bytes (including `: keepalive` comments from the host) reset the
      // watchdog. If the stream stays silent, readWithTimeout rejects and the
      // caller falls back to polling the chat job.
      const { value, done } = await readWithTimeout(reader, STREAM_IDLE_TIMEOUT_MS);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const parsed = parseSseBlock(block);
        if (parsed) onEvent(parsed.event, parsed.data);
        boundary = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode();
    buffer = buffer.replace(/\r\n/g, "\n").trim();
    if (buffer) {
      const parsed = parseSseBlock(buffer);
      if (parsed) onEvent(parsed.event, parsed.data);
    }
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      /* The connection is already closed. */
    }
    throw error;
  }
}

async function pollJob(base, jobId, signal) {
  const started = Date.now();
  while (Date.now() - started < POLL_TIMEOUT_MS) {
    if (signal.aborted) return;
    await sleep(POLL_INTERVAL_MS, signal);
    if (signal.aborted) return;
    let response;
    try {
      response = await desktopFetch(
        `${base}/api/chat/${encodeURIComponent(jobId)}`,
        { method: "GET", cache: "no-store", signal },
        30000,
      );
    } catch (error) {
      if (signal.aborted) return;
      throw error;
    }
    if (!response.ok) throw new Error(await responseError(response));
    const job = await response.json();
    if (job && (job.route_badge || job.route)) {
      state.route = job.route_badge || job.route;
      renderMeta();
    }
    if (!job || job.status === "done") {
      state.badge = (job && job.badge) || "";
      state.provider = (job && job.provider) || "";
      const reply = chatReplyText(job && job.result) || "Done. The task finished on the host, but it returned no text.";
      state.answer = reply;
      state.visibleChars = REDUCED_MOTION ? reply.length : 0;
      state.streamDone = true;
      renderMeta();
      setStatus(REDUCED_MOTION ? state.badge || "Answer ready" : "Streaming answer…");
      renderAnswer();
      syncLayout();
      if (REDUCED_MOTION) completeAnswer();
      else schedulePump();
      return;
    }
    if (job.status === "error") throw new Error(job.error || "The question failed on the host.");
    if (job.status === "cancelled") throw new Error("The question was cancelled.");
    setStatus(job.status === "running" ? "Routing through Proxima…" : "Queued…");
  }
  throw new Error("The question took too long. Open the full chat to check the host log.");
}

async function consumeStream(base, jobId, signal) {
  try {
    const response = await desktopFetch(
      `${base}/api/chat/${encodeURIComponent(jobId)}/stream`,
      {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "text/event-stream" },
        signal,
      },
      0,
    );
    if (!response.ok) {
      if (response.status === 404) throw new Error("The chat job was not found on the host.");
      throw new Error(await responseError(response));
    }
    if (!response.body || typeof response.body.getReader !== "function") {
      throw new Error("Streaming is not available on this host connection.");
    }
    await consumeSse(response, applyStreamEvent);
    if (state.completed || state.error || state.streamDone || signal.aborted) return;
  } catch (error) {
    if (signal.aborted || state.completed || state.error || state.streamDone) return;
  }
  if (!signal.aborted && !state.completed && !state.error && !state.streamDone) {
    await pollJob(base, jobId, signal);
  }
}

async function submitQuestion() {
  const question = els.input ? els.input.value.trim() : "";
  if (state.busy) return;
  if (!question) {
    focusInput();
    return;
  }
  if (state.controller) state.controller.abort();
  const controller = new AbortController();
  state.controller = controller;
  const signal = controller.signal;
  stopPump();
  Object.assign(state, {
    busy: true,
    completed: false,
    streamDone: false,
    prompt: question.slice(0, MAX_QUESTION_CHARS),
    jobId: "",
    answer: "",
    visibleChars: 0,
    badge: "",
    provider: "",
    route: "",
    error: "",
  });
  els.input.value = "";
  persistDraft("");
  showAnswerPanel();
  setBusyUi(true);
  renderMeta();
  setStatus("Routing…");
  renderAnswer();
  syncLayout();
  try {
    const base = await resolveBase();
    if (signal.aborted) return;
    const response = await desktopFetch(
      `${base}/api/chat`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ message: state.prompt }),
        signal,
      },
      30000,
    );
    if (!response.ok) throw new Error(await responseError(response));
    const job = await response.json();
    if (!job || typeof job.job_id !== "string") throw new Error("The host did not return a chat job.");
    state.jobId = job.job_id;
    state.route = job.route_badge || job.route || "";
    renderMeta();
    setStatus(job.status === "running" ? "Routing through Proxima…" : "Queued…");
    await consumeStream(base, state.jobId, signal);
    if (signal.aborted) return;
    if (!state.completed && !state.streamDone && !state.error) {
      await pollJob(base, state.jobId, signal);
    }
  } catch (error) {
    if (signal.aborted || (error && error.name === "AbortError")) return;
    state.activeBase = "";
    failAnswer(error);
  }
}

function hideBar() {
  if (isTauriRuntime()) {
    invoke("desktop_quick_launch_hide").catch(() => {});
  }
}

function resetConversation() {
  if (state.controller) {
    state.controller.abort();
    state.controller = null;
  }
  stopPump();
  Object.assign(state, {
    busy: false,
    completed: false,
    streamDone: false,
    prompt: "",
    jobId: "",
    answer: "",
    visibleChars: 0,
    badge: "",
    provider: "",
    route: "",
    error: "",
  });
  if (els.answer) els.answer.hidden = true;
  if (els.answerBody) {
    els.answerBody.textContent = "";
    els.answerBody.hidden = true;
    els.answerBody.classList.remove("is-error");
  }
  if (els.route) els.route.textContent = "ROUTED";
  if (els.status) els.status.textContent = "Thinking…";
  if (els.shell) els.shell.dataset.state = "idle";
  if (els.send) els.send.disabled = false;
}

async function expandToMain() {
  const payload = {
    draft: els.input ? els.input.value : "",
    prompt: state.prompt || "",
    answer: state.busy ? "" : state.answer || "",
    jobId: state.jobId || "",
    badge: state.badge || "",
    provider: state.provider || "",
  };
  if (!isTauriRuntime()) {
    setStatus("Open chat is available in the Proxima desktop app.");
    return;
  }
  try {
    if (state.controller) state.controller.abort();
    stopPump();
    state.busy = false;
    await invoke("desktop_quick_launch_expand", { payload });
    resetConversation();
    if (els.input) els.input.value = "";
    persistDraft("");
    syncLayout();
  } catch (error) {
    setStatus(humanError(error));
    if (els.shell) els.shell.dataset.state = "error";
    syncLayout();
  }
}

function cacheElements() {
  els.shell = document.getElementById("quick-shell");
  els.form = document.getElementById("quick-form");
  els.input = document.getElementById("quick-input");
  els.send = document.getElementById("quick-send");
  els.answer = document.getElementById("quick-answer");
  els.route = document.getElementById("quick-route");
  els.status = document.getElementById("quick-status");
  els.answerBody = document.getElementById("quick-answer-body");
  els.expand = document.getElementById("quick-expand");
  els.contextPill = document.getElementById("quick-context-pill");
  els.hint = document.getElementById("quick-hint");
}

function applyContextBufferStatus(enabled) {
  const on = Boolean(enabled);
  if (els.contextPill) els.contextPill.hidden = !on;
  if (els.hint) els.hint.hidden = on;
  if (els.input) els.input.setAttribute("aria-describedby", on ? "quick-context-pill" : "quick-hint");
}

async function loadContextBufferStatus() {
  if (!isTauriRuntime()) return;
  try {
    const status = await invoke("desktop_context_buffer_status");
    const enabled = status && typeof status === "object" ? Boolean(status.enabled) : Boolean(status);
    applyContextBufferStatus(enabled);
  } catch {
    /* Older shells may not report the buffer status; keep the pill hidden. */
  }
}

function bindEvents() {
  if (els.input) {
    els.input.maxLength = MAX_QUESTION_CHARS;
    els.input.value = readDraft();
    els.input.addEventListener("input", () => {
      persistDraft(els.input.value);
    });
    els.input.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        submitQuestion();
      }
    });
  }
  if (els.form) {
    els.form.addEventListener("submit", (event) => {
      event.preventDefault();
      submitQuestion();
    });
  }
  if (els.expand) {
    els.expand.addEventListener("click", () => {
      expandToMain();
    });
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      hideBar();
    } else if (event.key === "Tab" && !event.shiftKey) {
      event.preventDefault();
      expandToMain();
    }
  });
  if (isTauriRuntime()) {
    listen("proxima:quick-launch-open", () => {
      state.activeBase = "";
      syncLayout();
      focusInput();
    }).catch(() => {
      /* The event bridge is only available in the desktop shell. */
    });
    listen("proxima:context-buffer-status", (event) => {
      const payload = event && event.payload;
      applyContextBufferStatus(Boolean(payload && payload.enabled));
    }).catch(() => {
      /* Buffer status events are optional in older desktop shells. */
    });
    loadContextBufferStatus();
  }
}

function init() {
  cacheElements();
  bindEvents();
  renderAnswer();
  syncLayout();
  focusInput();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
