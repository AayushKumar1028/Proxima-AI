/* Compare / Arena Mode: one prompt to 2-3 connected providers side by side. */

const ARENA_STORAGE_KEY = "proxima.desktop.compare.v1";
const STREAM_IDLE_TIMEOUT_MS = 30000;
const POLL_INTERVAL_MS = 220;
const POLL_TIMEOUT_MS = 420000;
const MIN_COMPARE = 2;
const MAX_COMPARE = 3;

const ARENA_PROVIDERS = [
  { id: "gemini", label: "Gemini" },
  { id: "claude", label: "Claude" },
  { id: "openai", label: "ChatGPT" },
  { id: "copilot", label: "GitHub Copilot" },
  { id: "perplexity", label: "Perplexity" },
  { id: "grok", label: "Grok" },
];
const PROVIDER_BY_ID = new Map(ARENA_PROVIDERS.map((item) => [item.id, item]));
const TERMINAL_RUN = new Set(["done", "error", "cancelled"]);

export function createArenaMode(deps) {
  const els = {};
  const state = {
    enabled: false,
    providers: [],
    providersLoaded: false,
    providersLoading: false,
    providerError: "",
    initialLoadDone: false,
    selected: [],
    synthProvider: "",
    run: null,
    tokenSeq: 0,
    lastProviderRefresh: 0,
  };

  function providerLabel(id) {
    const catalog = PROVIDER_BY_ID.get(id);
    return catalog ? catalog.label : String(id || "Model");
  }

  function formatNumber(value) {
    const number = Number(value) || 0;
    return number.toLocaleString("en-US");
  }

  function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  function readableError(error, fallback = "The request failed.") {
    const text = deps.errorText ? deps.errorText(error) : String((error && error.message) || error || fallback);
    return text.replace(/^The backend answered HTTP \d{3}:?\s*/i, "").trim() || fallback;
  }

  /* ---- saved selection -------------------------------------------------- */

  function loadSavedSelection() {
    try {
      const raw = localStorage.getItem(ARENA_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return;
      if (Array.isArray(parsed.selected)) {
        state.selected = parsed.selected.filter((id) => PROVIDER_BY_ID.has(id)).slice(0, MAX_COMPARE);
      }
      if (typeof parsed.synthProvider === "string" && PROVIDER_BY_ID.has(parsed.synthProvider)) {
        state.synthProvider = parsed.synthProvider;
      }
    } catch {
      /* Saved compare preferences are optional. */
    }
  }

  function saveSelection() {
    try {
      localStorage.setItem(
        ARENA_STORAGE_KEY,
        JSON.stringify({ selected: state.selected.slice(0, MAX_COMPARE), synthProvider: state.synthProvider || "" }),
      );
    } catch {
      /* Saved compare preferences are optional. */
    }
  }

  /* ---- provider connectivity -------------------------------------------- */

  function connectedProviderIds() {
    const ids = new Set();
    for (const entry of state.providers) {
      if (!entry || !PROVIDER_BY_ID.has(entry.id)) continue;
      if (entry.enabled !== true) continue;
      if (entry.auth === "api_key" && !entry.has_key) continue;
      ids.add(entry.id);
    }
    return ids;
  }

  function connectedProviders() {
    const ids = connectedProviderIds();
    return ARENA_PROVIDERS.filter((item) => ids.has(item.id));
  }

  function providerEntry(id) {
    return state.providers.find((entry) => entry && entry.id === id) || null;
  }

  function selectedConnectedIds() {
    if (!state.providersLoaded && !state.providers.length) {
      return state.selected.slice(0, MAX_COMPARE);
    }
    const connected = connectedProviderIds();
    return state.selected.filter((id) => connected.has(id));
  }

  function reconcileSelection() {
    const connected = connectedProviderIds();
    state.selected = ARENA_PROVIDERS.map((item) => item.id).filter(
      (id) => state.selected.includes(id) && connected.has(id),
    );
    if (!state.initialLoadDone) {
      state.initialLoadDone = true;
      if (!state.selected.length) {
        state.selected = connectedProviders().slice(0, Math.min(2, connected.size)).map((item) => item.id);
      }
    }
    ensureSynthProvider();
    saveSelection();
  }

  function ensureSynthProvider() {
    const connected = connectedProviderIds();
    if (state.synthProvider && connected.has(state.synthProvider)) return;
    const firstSelected = state.selected.find((id) => connected.has(id));
    state.synthProvider = firstSelected || [...connected][0] || "";
  }

  async function loadProviders() {
    if (state.providersLoading) return;
    state.providersLoading = true;
    state.lastProviderRefresh = Date.now();
    state.providerError = "";
    renderPanel();
    try {
      const response = await deps.apiFetch("/api/providers", { method: "GET", headers: { Accept: "application/json" }, cache: "no-store" }, 30000);
      const data = await response.json();
      if (data && Array.isArray(data.providers)) {
        state.providers = data.providers;
        state.providersLoaded = true;
      } else if (!state.providers.length) {
        state.providersLoaded = true;
      }
      reconcileSelection();
    } catch (error) {
      state.providerError = readableError(error, "Could not check connected providers.");
    } finally {
      state.providersLoading = false;
      renderPanel();
      refreshComposer();
    }
  }

  function refreshProvidersOnFocus() {
    if (!state.enabled || deps.isChatBusy()) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (Date.now() - state.lastProviderRefresh < 1500) return;
    loadProviders();
  }

  /* ---- composer UI ------------------------------------------------------ */

  function setPanelNote(message, kind = "info") {
    if (!els.compareNote) return;
    els.compareNote.textContent = message || "";
    els.compareNote.dataset.state = kind;
  }

  function refreshSendLabel() {
    const send = document.getElementById("chat-send");
    if (!send || deps.isChatBusy()) return;
    const label = send.querySelector(".btn-label");
    if (!label) return;
    const usable = selectedConnectedIds();
    const text = state.enabled ? (usable.length >= MIN_COMPARE ? `Compare ${usable.length}` : "Compare") : "Send";
    if (label.textContent !== text) label.textContent = text;
    delete send.dataset.idleLabel;
  }

  function refreshComposer() {
    const busy = deps.isChatBusy();
    if (els.toggle) {
      els.toggle.disabled = busy;
      els.toggle.setAttribute("aria-checked", state.enabled ? "true" : "false");
      els.toggle.classList.toggle("is-on", state.enabled);
    }
    if (els.form) els.form.classList.toggle("is-compare-mode", state.enabled);
    if (els.modeHint) {
      const usable = selectedConnectedIds();
      if (!state.enabled) {
        els.modeHint.textContent = "One model answers each prompt.";
      } else if (usable.length >= MIN_COMPARE) {
        els.modeHint.textContent = `Compare mode · ${usable.length} models answer at the same time.`;
      } else {
        els.modeHint.textContent = "Compare mode · pick 2 or 3 available providers.";
      }
    }
    if (els.input) {
      if (!els.input.dataset.defaultPlaceholder) {
        els.input.dataset.defaultPlaceholder = els.input.getAttribute("placeholder") || "Message Proxima…";
      }
      els.input.setAttribute(
        "placeholder",
        state.enabled ? "Ask one question to compare 2 or 3 models…" : els.input.dataset.defaultPlaceholder,
      );
    }
    refreshSendLabel();
  }

  function renderPanel() {
    if (!els.panel || !els.providerList) return;
    els.panel.hidden = !state.enabled;
    if (!state.enabled) return;

    const busy = deps.isChatBusy();
    const connected = connectedProviderIds();
    const usable = selectedConnectedIds();
    if (els.count) {
      els.count.textContent = `${usable.length} of ${MAX_COMPARE} selected`;
    }
    els.providerList.replaceChildren();

    if (state.providerError) {
      const box = deps.htmlEl("div", "compare-load-error");
      box.appendChild(deps.htmlEl("p", "", state.providerError));
      const retry = deps.htmlEl("button", "btn btn-secondary btn-small", "Retry");
      retry.type = "button";
      retry.disabled = state.providersLoading;
      retry.addEventListener("click", () => loadProviders());
      box.appendChild(retry);
      els.providerList.appendChild(box);
    } else if (state.providersLoading && !state.providers.length) {
      const loading = deps.htmlEl("div", "compare-loading");
      const spinner = deps.htmlEl("span", "spinner");
      spinner.setAttribute("aria-hidden", "true");
      loading.append(spinner, deps.htmlEl("span", "", "Checking which providers are ready…"));
      els.providerList.appendChild(loading);
    } else {
      for (const provider of ARENA_PROVIDERS) {
        const entry = providerEntry(provider.id);
        const isConnected = connected.has(provider.id);
        const isSelected = state.selected.includes(provider.id) && isConnected;
        const tile = deps.htmlEl("button", `compare-provider-tile${isSelected ? " is-selected" : ""}${isConnected ? "" : " is-disconnected"}`);
        tile.type = "button";
        tile.dataset.provider = provider.id;
        tile.setAttribute("role", "checkbox");
        tile.setAttribute("aria-checked", isSelected ? "true" : "false");
        tile.disabled = busy || !isConnected;
        tile.title = isConnected
          ? `${provider.label} is ready for Compare${entry && entry.model ? ` (${entry.model})` : ""}.`
          : `Set up ${provider.label} in Settings → Providers with an API key or CLI first.`;
        const check = deps.htmlEl("span", "compare-provider-check", isSelected ? "✓" : "");
        check.setAttribute("aria-hidden", "true");
        const copy = deps.htmlEl("span", "compare-provider-copy");
        copy.appendChild(deps.htmlEl("strong", "compare-provider-name", provider.label));
        const detail = isConnected
          ? (entry && entry.model ? entry.model : "Ready")
          : "Not available · set up in Settings → Providers";
        copy.appendChild(deps.htmlEl("small", "compare-provider-detail", detail));
        tile.append(check, copy);
        tile.addEventListener("click", () => toggleProvider(provider.id));
        els.providerList.appendChild(tile);
      }
    }

    if (state.providerError) {
      setPanelNote("Could not load provider settings. Check the backend connection and retry.", "error");
    } else if (state.providersLoading && !state.providers.length) {
      setPanelNote("Checking which providers are ready…", "info");
    } else if (connected.size < MIN_COMPARE) {
      setPanelNote("Set up at least 2 providers in Settings → Providers (API key or CLI) to compare answers.", "warn");
    } else if (usable.length < MIN_COMPARE) {
      const missing = MIN_COMPARE - usable.length;
      setPanelNote(`Pick ${missing} more model${missing === 1 ? "" : "s"} to start comparing.`, "warn");
    } else if (usable.length === MAX_COMPARE) {
      setPanelNote("3 models ready. One prompt will go to all of them at the same time.", "ok");
    } else {
      setPanelNote("2 models ready. One prompt will go to both at the same time. You can add a third.", "ok");
    }
  }

  function toggleProvider(id) {
    if (deps.isChatBusy()) return;
    const connected = connectedProviderIds();
    if (!connected.has(id)) return;
    const existing = state.selected.indexOf(id);
    if (existing >= 0) {
      state.selected.splice(existing, 1);
    } else if (state.selected.length >= MAX_COMPARE) {
      setPanelNote("Compare supports up to 3 models. Remove one before adding another.", "warn");
      return;
    } else {
      state.selected.push(id);
    }
    state.selected = ARENA_PROVIDERS.map((item) => item.id).filter((item) => state.selected.includes(item));
    saveSelection();
    renderPanel();
    refreshComposer();
  }

  function setEnabled(next) {
    if (deps.isChatBusy()) return;
    const target = Boolean(next);
    if (state.enabled === target) return;
    state.enabled = target;
    refreshComposer();
    renderPanel();
    if (target) {
      loadProviders();
      if (els.panel && !els.panel.hidden) {
        const first = els.panel.querySelector(".compare-provider-tile.is-selected:not(:disabled), .compare-provider-tile:not(:disabled)");
        if (first && typeof first.focus === "function") {
          try {
            first.focus({ preventScroll: true });
          } catch {
            /* Focus is optional. */
          }
        }
      }
    }
  }

  /* ---- selectors for main ---------------------------------------------- */

  function isEnabled() {
    return state.enabled;
  }

  function getSelectedProviders() {
    return selectedConnectedIds();
  }

  function hasOpenRun() {
    const run = state.run;
    if (!run) return false;
    const activeChatId = deps.getActiveChatId ? deps.getActiveChatId() : null;
    if (run.chatId && activeChatId && run.chatId !== activeChatId) return false;
    return true;
  }

  function openPanel() {
    if (!state.enabled) {
      setEnabled(true);
      return;
    }
    renderPanel();
  }

  /* ---- SSE helpers ------------------------------------------------------ */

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
      const timer = setTimeout(() => reject(new Error("The answer stream stopped responding.")), milliseconds);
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

  async function consumeSse(path, onEvent, isAlive) {
    const response = await deps.apiFetch(
      path,
      { method: "GET", headers: { Accept: "text/event-stream" }, cache: "no-store" },
      30000,
    );
    if (!response.body || typeof response.body.getReader !== "function") {
      throw new Error("Streaming is not available for this connection.");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        if (isAlive && !isAlive()) {
          await reader.cancel().catch(() => {});
          return;
        }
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
          if (isAlive && !isAlive()) {
            await reader.cancel().catch(() => {});
            return;
          }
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
        /* Already closed. */
      }
      throw error;
    }
  }

  /* ---- arena run state -------------------------------------------------- */

  function currentRun(run) {
    return Boolean(run && state.run === run);
  }

  function findColumn(run, provider) {
    if (!run) return null;
    return run.runs.find((column) => column.provider === provider) || null;
  }

  function ensureRunSynthProvider() {
    const connected = connectedProviderIds();
    if (state.synthProvider && connected.has(state.synthProvider)) return;
    const done = state.run ? state.run.runs.find((column) => column.status === "done" && column.text.trim()) : null;
    state.synthProvider = (done && connected.has(done.provider) && done.provider)
      || state.selected.find((id) => connected.has(id))
      || [...connected][0]
      || "";
    saveSelection();
  }

  function applySnapshot(run, snapshot, { overwriteText = true } = {}) {
    if (!run || !snapshot || typeof snapshot !== "object") return;
    if (typeof snapshot.arena_id === "string" && snapshot.arena_id) run.arenaId = snapshot.arena_id;
    if (typeof snapshot.prompt === "string" && snapshot.prompt) run.prompt = snapshot.prompt;
    if (Array.isArray(snapshot.runs)) {
      for (const serverRun of snapshot.runs) {
        if (!serverRun || typeof serverRun.provider !== "string") continue;
        let column = findColumn(run, serverRun.provider);
        if (!column) {
          column = emptyColumn(serverRun.provider, serverRun.label, serverRun.model);
          run.runs.push(column);
        }
        if (serverRun.label) column.label = serverRun.label;
        if (serverRun.model) column.model = serverRun.model;
        if (serverRun.status) column.status = serverRun.status;
        if (overwriteText && typeof serverRun.text === "string") column.text = serverRun.text;
        column.chars = Number.isFinite(Number(serverRun.chars)) ? Number(serverRun.chars) : column.text.length;
        column.tokens = Number.isFinite(Number(serverRun.tokens)) ? Number(serverRun.tokens) : estimateTokens(column.text);
        column.tokensEstimated = serverRun.tokens_estimated !== false;
        column.latencyMs = Number.isFinite(Number(serverRun.latency_ms)) ? Number(serverRun.latency_ms) : null;
        column.error = typeof serverRun.error === "string" ? serverRun.error : "";
      }
    }
    if (snapshot.synthesis && typeof snapshot.synthesis === "object") {
      mergeSynthesis(run, snapshot.synthesis);
    }
    if (snapshot.status === "done" || snapshot.status === "error") {
      const terminal = run.runs.every((column) => TERMINAL_RUN.has(column.status));
      if (terminal) run.status = snapshot.status;
    }
  }

  function emptyColumn(provider, label, model) {
    return {
      provider,
      label: label || providerLabel(provider),
      model: model || "",
      status: "queued",
      text: "",
      chars: 0,
      tokens: 0,
      tokensEstimated: true,
      latencyMs: null,
      error: "",
    };
  }

  function estimateTokens(text) {
    if (!text || !String(text).trim()) return 0;
    return Math.max(1, Math.ceil(String(text).length / 4));
  }

  function mergeSynthesis(run, serverSynth) {
    if (!run || !serverSynth || typeof serverSynth !== "object") return;
    const previous = run.synthesis || {};
    const text = typeof serverSynth.text === "string" ? serverSynth.text : previous.text || "";
    run.synthesis = {
      provider: serverSynth.provider || previous.provider || "",
      label: serverSynth.label || previous.label || providerLabel(serverSynth.provider || previous.provider),
      model: serverSynth.model || previous.model || "",
      status: serverSynth.status || previous.status || "queued",
      text,
      chars: Number.isFinite(Number(serverSynth.chars)) ? Number(serverSynth.chars) : text.length,
      tokens: Number.isFinite(Number(serverSynth.tokens)) ? Number(serverSynth.tokens) : estimateTokens(text),
      tokensEstimated: serverSynth.tokens_estimated !== false,
      latencyMs: Number.isFinite(Number(serverSynth.latency_ms)) ? Number(serverSynth.latency_ms) : previous.latencyMs ?? null,
      error: typeof serverSynth.error === "string" ? serverSynth.error : "",
    };
  }

  function arenaTerminal(run) {
    return Boolean(run && run.runs.length && run.runs.every((column) => TERMINAL_RUN.has(column.status)));
  }

  function countStatuses(run) {
    const done = run.runs.filter((column) => column.status === "done" && column.text.trim()).length;
    const failed = run.runs.filter((column) => column.status === "error" || column.status === "cancelled").length;
    return { done, failed, total: run.runs.length };
  }

  function arenaSummary(run) {
    const { done, failed, total } = countStatuses(run);
    if (run.status === "running") {
      const finished = done + failed;
      return finished ? `Comparing ${total} models · ${finished} of ${total} finished…` : `Comparing ${total} models…`;
    }
    if (run.status === "error" && !done && !failed) return "Comparison could not start.";
    if (!done && failed) return `No model returned an answer (${failed} failed).`;
    if (failed) return `${done} of ${total} models answered · ${failed} failed.`;
    return `${done} of ${total} models answered.`;
  }

  function statusLabel(column) {
    switch (column.status) {
      case "queued":
        return "Queued";
      case "running":
        return column.text ? "Streaming…" : "Thinking…";
      case "done":
        return "Complete";
      case "error":
        return "Failed";
      case "cancelled":
        return "Cancelled";
      default:
        return column.status || "Waiting";
    }
  }

  function placeholderLabel(column) {
    if (column.status === "queued") return "Queued…";
    if (column.status === "running") return column.text ? "" : "Waiting for the model…";
    if (column.status === "error") return column.error || "This model failed.";
    if (column.status === "cancelled") return "This response was cancelled.";
    return "";
  }

  /* ---- arena card rendering --------------------------------------------- */

  function buildMetric(label, valueKey, title) {
    const node = deps.htmlEl("span", "arena-metric");
    node.title = title;
    node.appendChild(deps.htmlEl("small", "arena-metric-label", label));
    const value = deps.htmlEl("strong", "arena-metric-value", "—");
    value.dataset.metric = valueKey;
    node.appendChild(value);
    return node;
  }

  function buildColumn(run, column) {
    const busy = deps.isChatBusy();
    const card = deps.htmlEl("article", "arena-column");
    card.dataset.provider = column.provider;
    card.dataset.status = column.status;
    card.setAttribute("aria-label", `${column.label} response`);

    const head = deps.htmlEl("div", "arena-column-head");
    const title = deps.htmlEl("div", "arena-column-title");
    title.appendChild(deps.htmlEl("strong", "arena-provider-name", column.label));
    const model = deps.htmlEl("small", "arena-model-name", column.model || "Connected model");
    title.appendChild(model);
    head.appendChild(title);
    const status = deps.htmlEl("span", "arena-col-status");
    const spinner = deps.htmlEl("span", "spinner arena-col-spinner");
    spinner.setAttribute("aria-hidden", "true");
    const statusText = deps.htmlEl("span", "arena-col-status-text", statusLabel(column));
    status.append(spinner, statusText);
    head.appendChild(status);
    card.appendChild(head);

    const body = deps.htmlEl("div", "arena-column-body");
    const answer = deps.htmlEl("pre", "arena-answer");
    answer.setAttribute("tabindex", "0");
    answer.setAttribute("aria-label", `${column.label} answer`);
    const placeholder = deps.htmlEl("p", "arena-placeholder", placeholderLabel(column));
    body.append(answer, placeholder);
    card.appendChild(body);

    const metrics = deps.htmlEl("div", "arena-metrics");
    metrics.append(
      buildMetric("Latency", "latency", "Time the model took to answer."),
      buildMetric("Tokens (est.)", "tokens", "Estimated tokens (about 4 characters per token)."),
      buildMetric("Characters", "chars", "Character count of the response."),
    );
    card.appendChild(metrics);
    metrics.querySelectorAll(".arena-metric-value")[1].title = "Estimated tokens (about 4 characters per token)";

    const footer = deps.htmlEl("div", "arena-column-foot");
    const pick = deps.htmlEl("button", "btn btn-primary btn-small arena-pick", "Pick Winner");
    pick.type = "button";
    pick.disabled = busy || column.status !== "done" || !column.text.trim();
    pick.title = pick.disabled
      ? column.status === "done" ? "This response is empty." : "Wait for this model to finish."
      : `Use ${column.label}'s answer in the conversation thread.`;
    pick.addEventListener("click", () => pickWinner(run, column.provider));
    footer.appendChild(pick);
    card.appendChild(footer);

    return card;
  }

  function buildSynthesisSelect(run) {
    const wrap = deps.htmlEl("div", "arena-synth-picker");
    const selectId = `arena-synth-provider-${run.token}`;
    const label = deps.htmlEl("label", "arena-synth-label", "Synthesize with");
    label.htmlFor = selectId;
    wrap.appendChild(label);
    const select = deps.htmlEl("select", "arena-synth-select");
    select.id = selectId;
    select.disabled = deps.isChatBusy();
    const connected = connectedProviders();
    ensureRunSynthProvider();
    for (const provider of connected) {
      const option = document.createElement("option");
      option.value = provider.id;
      option.textContent = provider.label;
      if (provider.id === state.synthProvider) option.selected = true;
      select.appendChild(option);
    }
    if (state.synthProvider && !connected.some((item) => item.id === state.synthProvider)) {
      const option = document.createElement("option");
      option.value = state.synthProvider;
      option.textContent = providerLabel(state.synthProvider);
      option.selected = true;
      select.appendChild(option);
    }
    select.addEventListener("change", () => {
      state.synthProvider = select.value;
      saveSelection();
    });
    wrap.appendChild(select);
    return wrap;
  }

  function buildSynthesisSection(run) {
    const synth = run.synthesis;
    if (!synth) return null;
    const section = deps.htmlEl("section", "arena-synthesis");
    section.setAttribute("aria-label", "Synthesized best answer");
    const head = deps.htmlEl("div", "arena-synthesis-head");
    const labelWrap = deps.htmlEl("span", "arena-synthesis-kicker");
    labelWrap.append(
      document.createTextNode("BEST ANSWER · "),
      deps.htmlEl("strong", "arena-synthesis-label", synth.label || providerLabel(synth.provider)),
    );
    head.appendChild(labelWrap);
    const status = deps.htmlEl("span", "arena-synthesis-status", "");
    head.appendChild(status);
    section.appendChild(head);
    const text = deps.htmlEl("pre", "arena-synthesis-text");
    text.setAttribute("tabindex", "0");
    section.appendChild(text);
    const meta = deps.htmlEl("div", "arena-synthesis-meta");
    section.appendChild(meta);
    const actions = deps.htmlEl("div", "arena-synthesis-actions");
    const useBest = deps.htmlEl("button", "btn btn-primary btn-small arena-use-best", "Use Best Answer");
    useBest.type = "button";
    useBest.addEventListener("click", () => useBestAnswer(run));
    actions.appendChild(useBest);
    section.appendChild(actions);
    return { section, status, text, meta, useBest };
  }

  function buildArenaCard(run) {
    const busy = deps.isChatBusy();
    const card = deps.htmlEl("section", `arena-card${run.status === "error" && !countStatuses(run).done ? " is-error" : ""}`);
    card.dataset.arenaId = run.arenaId || "";
    card.setAttribute("aria-label", "Compare models side by side");
    card.setAttribute("aria-live", "off");

    const head = deps.htmlEl("div", "arena-card-head");
    const heading = deps.htmlEl("div", "arena-card-heading");
    heading.appendChild(deps.htmlEl("span", "arena-kicker", "ARENA MODE · SIDE BY SIDE"));
    const names = run.runs.map((column) => column.label).join(" vs ");
    heading.appendChild(deps.htmlEl("h3", "arena-title", names || "Compare models"));
    head.appendChild(heading);
    const status = deps.htmlEl("span", "arena-status", arenaSummary(run));
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    head.appendChild(status);
    card.appendChild(head);

    if (run.error) {
      card.appendChild(deps.htmlEl("p", "arena-run-error", run.error));
    }

    const columns = deps.htmlEl("div", "arena-columns");
    columns.style.setProperty("--arena-count", String(Math.max(1, run.runs.length)));
    columns.setAttribute("aria-label", `${run.runs.length} model responses side by side`);
    for (const column of run.runs) columns.appendChild(buildColumn(run, column));
    card.appendChild(columns);

    const toolbar = deps.htmlEl("div", "arena-toolbar");
    const synthControls = deps.htmlEl("div", "arena-synth-controls");
    synthControls.appendChild(buildSynthesisSelect(run));
    const doneCount = run.runs.filter((column) => column.status === "done" && column.text.trim()).length;
    const synthButton = deps.htmlEl("button", "btn btn-secondary btn-small arena-synthesize", "Synthesize Best Answer");
    synthButton.type = "button";
    const synthRunning = Boolean(run.synthesis && (run.synthesis.status === "queued" || run.synthesis.status === "running"));
    synthButton.disabled = busy || synthRunning || doneCount < 1 || !state.synthProvider;
    synthButton.title = synthButton.disabled
      ? synthRunning ? "Synthesis is already running." : doneCount < 1 ? "Wait for a model to finish before synthesizing." : "Pick a connected model first."
      : `Ask ${providerLabel(state.synthProvider)} to combine the strongest parts of all finished answers.`;
    synthButton.addEventListener("click", () => synthesize(run));
    synthControls.appendChild(synthButton);
    toolbar.appendChild(synthControls);

    const dismiss = deps.htmlEl("button", "btn btn-secondary btn-small arena-dismiss", "Clear comparison");
    dismiss.type = "button";
    dismiss.disabled = busy;
    dismiss.title = "Remove this comparison panel. Your prompt stays in the thread.";
    dismiss.addEventListener("click", () => {
      if (deps.isChatBusy()) return;
      if (state.run === run) state.run = null;
      deps.renderChat();
    });
    toolbar.appendChild(dismiss);
    card.appendChild(toolbar);

    const synthBuilt = buildSynthesisSection(run);
    if (synthBuilt) card.appendChild(synthBuilt.section);
    return card;
  }

  function cacheCardRefs(run) {
    const card = run.cardEl;
    if (!card) {
      run.refs = null;
      return;
    }
    const refs = { columns: new Map(), synth: null };
    card.querySelectorAll(".arena-column").forEach((node) => {
      const provider = node.dataset.provider;
      const values = {};
      node.querySelectorAll(".arena-metric-value").forEach((metricNode) => {
        values[metricNode.dataset.metric] = metricNode;
      });
      refs.columns.set(provider, {
        root: node,
        statusText: node.querySelector(".arena-col-status-text"),
        spinner: node.querySelector(".arena-col-spinner"),
        answer: node.querySelector(".arena-answer"),
        placeholder: node.querySelector(".arena-placeholder"),
        latency: values.latency || null,
        tokens: values.tokens || null,
        chars: values.chars || null,
        pick: node.querySelector(".arena-pick"),
      });
    });
    const synthSection = card.querySelector(".arena-synthesis");
    if (synthSection) {
      refs.synth = {
        root: synthSection,
        label: synthSection.querySelector(".arena-synthesis-label"),
        status: synthSection.querySelector(".arena-synthesis-status"),
        text: synthSection.querySelector(".arena-synthesis-text"),
        meta: synthSection.querySelector(".arena-synthesis-meta"),
        useBest: synthSection.querySelector(".arena-use-best"),
      };
    }
    run.refs = refs;
    renderAllColumnRefs(run);
    renderSynthesisRefs(run);
  }

  function renderColumnRefs(run, column) {
    const ref = run.refs && run.refs.columns.get(column.provider);
    if (!ref) return;
    const hasText = Boolean(column.text);
    const showError = column.status === "error" || column.status === "cancelled";
    ref.root.dataset.status = column.status;
    ref.root.classList.toggle("is-streaming", column.status === "running" && hasText);
    ref.root.classList.toggle("is-done", column.status === "done");
    ref.root.classList.toggle("is-error", showError);
    if (ref.statusText) ref.statusText.textContent = statusLabel(column);
    if (ref.spinner) ref.spinner.hidden = column.status !== "queued" && column.status !== "running";
    if (ref.answer) {
      if (ref.answer.textContent !== column.text) ref.answer.textContent = column.text;
      ref.answer.hidden = !hasText;
      ref.answer.classList.toggle("is-error", showError && !hasText);
    }
    if (ref.placeholder) {
      const placeholder = placeholderLabel(column);
      if (ref.placeholder.textContent !== placeholder) ref.placeholder.textContent = placeholder;
      ref.placeholder.hidden = hasText || (!placeholder && column.status !== "error");
      ref.placeholder.classList.toggle("is-error", showError);
    }
    if (ref.latency) {
      ref.latency.textContent = column.latencyMs == null ? "—" : `${formatNumber(column.latencyMs)} ms`;
    }
    if (ref.tokens) ref.tokens.textContent = column.tokensEstimated ? `~${formatNumber(column.tokens)}` : formatNumber(column.tokens);
    if (ref.chars) ref.chars.textContent = formatNumber(column.chars);
    if (ref.pick) {
      const busy = deps.isChatBusy();
      ref.pick.disabled = busy || column.status !== "done" || !column.text.trim();
      ref.pick.title = ref.pick.disabled
        ? column.status === "done" ? "This response is empty." : "Only a finished response can win."
        : `Use ${column.label}'s answer in the conversation thread.`;
    }
  }

  function renderAllColumnRefs(run) {
    if (!run) return;
    for (const column of run.runs) renderColumnRefs(run, column);
  }

  function renderSynthesisRefs(run) {
    const synth = run.synthesis;
    const ref = run.refs && run.refs.synth;
    if (!synth || !ref) return;
    const running = synth.status === "queued" || synth.status === "running";
    const failed = synth.status === "error";
    ref.root.classList.toggle("is-error", failed);
    ref.root.classList.toggle("is-running", running);
    if (ref.label) ref.label.textContent = synth.label || providerLabel(synth.provider);
    if (ref.status) {
      let status = "";
      if (running) status = synth.text ? "Writing the best answer…" : "Combining the strongest parts…";
      else if (failed) status = "Synthesis failed";
      else status = "Complete";
      ref.status.textContent = status;
    }
    if (ref.text) {
      const display = synth.text || (failed ? synth.error || "Synthesis failed." : "");
      if (ref.text.textContent !== display) ref.text.textContent = display;
      ref.text.classList.toggle("is-error", failed && !synth.text);
    }
    if (ref.meta) {
      const metrics = [];
      if (synth.latencyMs != null) metrics.push(`${formatNumber(synth.latencyMs)} ms`);
      if (synth.chars) metrics.push(`~${formatNumber(synth.tokens)} tokens`);
      if (synth.chars) metrics.push(`${formatNumber(synth.chars)} characters`);
      ref.meta.textContent = metrics.join(" · ");
    }
    if (ref.useBest) {
      const ready = synth.status === "done" && Boolean(synth.text.trim());
      ref.useBest.hidden = !ready;
      ref.useBest.disabled = !ready || deps.isChatBusy();
      ref.useBest.title = ready
        ? `Add this synthesized answer to the conversation thread.`
        : "Wait for synthesis to finish.";
    }
  }

  function replaceCard(run) {
    if (!currentRun(run)) return;
    const thread = document.getElementById("chat-thread");
    if (!thread) return;
    const next = buildArenaCard(run);
    if (run.cardEl && run.cardEl.isConnected && run.cardEl.parentNode === thread) {
      run.cardEl.replaceWith(next);
    } else {
      thread.appendChild(next);
    }
    run.cardEl = next;
    cacheCardRefs(run);
    thread.scrollTop = thread.scrollHeight;
  }

  function mount(thread) {
    if (!thread) return;
    const run = state.run;
    const activeChatId = deps.getActiveChatId ? deps.getActiveChatId() : null;
    if (!run) return;
    if (run.chatId && activeChatId && run.chatId !== activeChatId) return;
    const card = buildArenaCard(run);
    thread.appendChild(card);
    run.cardEl = card;
    cacheCardRefs(run);
    thread.scrollTop = thread.scrollHeight;
  }

  function updateSynthesisStreamDom(run) {
    const ref = run.refs && run.refs.synth;
    if (!ref) return;
    const synth = run.synthesis;
    if (!synth) return;
    if (ref.text && ref.text.textContent !== synth.text) ref.text.textContent = synth.text;
    if (ref.status) ref.status.textContent = synth.text ? "Writing the best answer…" : "Combining the strongest parts…";
    if (ref.meta && synth.chars) ref.meta.textContent = `~${formatNumber(synth.tokens)} tokens · ${formatNumber(synth.chars)} characters`;
  }

  /* ---- submitting ------------------------------------------------------- */

  async function startComparison(payload, options = {}) {
    const providerIds = Array.isArray(payload.providers) ? payload.providers.slice(0, MAX_COMPARE) : [];
    const question = String(payload.message || "");
    const token = ++state.tokenSeq;
    const sources = Array.isArray(options.sources) ? options.sources : [];
    const chatId = deps.beginPrompt(question);
    const run = {
      token,
      arenaId: "",
      chatId: chatId || (deps.getActiveChatId ? deps.getActiveChatId() : null),
      prompt: question,
      status: "running",
      error: "",
      sources,
      runs: providerIds.map((id) => {
        const entry = providerEntry(id);
        return emptyColumn(id, providerLabel(id), entry && entry.model ? entry.model : "");
      }),
      synthesis: null,
      cardEl: null,
      refs: null,
    };
    state.run = run;
    ensureRunSynthProvider();
    deps.renderChat();
    try {
      const response = await deps.apiFetch(
        "/api/arena",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(payload),
        },
        30000,
      );
      const snapshot = await response.json();
      if (!currentRun(run)) return;
      applySnapshot(run, snapshot, { overwriteText: true });
      replaceCard(run);
      try {
        await consumeArenaStream(run);
        if (currentRun(run) && run.status === "running") await pollArena(run);
      } catch {
        if (currentRun(run)) await pollArena(run);
      }
      if (currentRun(run)) finishArena(run);
    } catch (error) {
      if (!currentRun(run)) return;
      run.status = "error";
      run.error = readableError(error, "The comparison could not start.");
      replaceCard(run);
      throw error;
    }
  }

  function resetColumnsForStream(run) {
    for (const column of run.runs) {
      column.text = "";
      column.chars = 0;
      column.tokens = 0;
      column.latencyMs = null;
      column.error = "";
      if (column.status === "done") column.status = "running";
    }
    renderAllColumnRefs(run);
  }

  async function consumeArenaStream(run) {
    if (!run.arenaId) throw new Error("The comparison did not return an arena id.");
    resetColumnsForStream(run);
    let streamError = null;
    let streamDone = false;
    await consumeSse(
      `/api/arena/${encodeURIComponent(run.arenaId)}/stream`,
      (event, data) => {
        if (!currentRun(run)) return;
        if (event === "run_status") {
          const column = findColumn(run, data.provider);
          if (!column) return;
          column.status = data.status || column.status;
          if (data.label) column.label = data.label;
          if (data.model) column.model = data.model;
          if (column.status === "running" || column.status === "done" || column.status === "error") {
            renderColumnRefs(run, column);
          }
          if (column.status === "error" && !column.error) column.error = "This model failed.";
        } else if (event === "delta") {
          const column = findColumn(run, data.provider);
          if (!column) return;
          column.status = "running";
          column.text += typeof data.text === "string" ? data.text : "";
          column.chars = column.text.length;
          column.tokens = estimateTokens(column.text);
          renderColumnRefs(run, column);
          const thread = document.getElementById("chat-thread");
          if (thread) thread.scrollTop = thread.scrollHeight;
        } else if (event === "run_done") {
          const column = findColumn(run, data.provider);
          if (!column) return;
          column.status = data.status || "done";
          if (data.label) column.label = data.label;
          if (data.model) column.model = data.model;
          if (typeof data.text === "string") column.text = data.text;
          column.chars = Number.isFinite(Number(data.chars)) ? Number(data.chars) : column.text.length;
          column.tokens = Number.isFinite(Number(data.tokens)) ? Number(data.tokens) : estimateTokens(column.text);
          column.tokensEstimated = data.tokens_estimated !== false;
          column.latencyMs = Number.isFinite(Number(data.latency_ms)) ? Number(data.latency_ms) : null;
          column.error = typeof data.error === "string" ? data.error : "";
          renderColumnRefs(run, column);
        } else if (event === "arena_done") {
          streamDone = true;
          run.status = data && data.status === "error" ? "error" : "done";
        } else if (event === "error") {
          streamError = new Error((data && data.message) || "The comparison stream failed.");
        }
      },
      () => currentRun(run),
    );
    if (!currentRun(run)) return;
    if (streamError) throw streamError;
    if (streamDone) {
      run.status = run.runs.some((column) => column.status === "done" && column.text.trim()) ? "done" : "error";
    }
  }

  function applyPollSnapshot(run, snapshot) {
    applySnapshot(run, snapshot, { overwriteText: true });
    if (snapshot.status === "done" || snapshot.status === "error") {
      run.status = arenaTerminal(run) ? snapshot.status : "running";
    }
    const signature = JSON.stringify(
      run.runs.map((column) => [column.provider, column.status, column.chars, column.error, column.text.length]) +
      [run.synthesis ? [run.synthesis.status, run.synthesis.chars] : null],
    );
    if (signature !== run.lastSignature) {
      run.lastSignature = signature;
      replaceCard(run);
    }
  }

  async function pollArena(run) {
    if (!run.arenaId) throw new Error("The comparison did not return an arena id.");
    const started = Date.now();
    let lastError = null;
    while (Date.now() - started < POLL_TIMEOUT_MS) {
      if (!currentRun(run)) return;
      await delay(POLL_INTERVAL_MS);
      if (!currentRun(run)) return;
      try {
        const response = await deps.apiFetch(`/api/arena/${encodeURIComponent(run.arenaId)}`, { method: "GET", cache: "no-store" }, 30000);
        const snapshot = await response.json();
        if (!currentRun(run)) return;
        lastError = null;
        applyPollSnapshot(run, snapshot);
        if (snapshot.status === "done" || snapshot.status === "error") {
          if (arenaTerminal(run)) return;
        }
      } catch (error) {
        lastError = error;
        break;
      }
    }
    if (!currentRun(run)) return;
    throw lastError || new Error("The comparison took too long. Try again.");
  }

  function finishArena(run) {
    if (!currentRun(run)) return;
    const done = run.runs.some((column) => column.status === "done" && column.text.trim());
    const terminal = arenaTerminal(run);
    if (terminal) {
      run.status = done ? "done" : "error";
      if (!done && !run.error) run.error = "No model returned an answer. Check provider settings, then try again.";
    } else if (run.status !== "error") {
      run.status = "error";
      if (!run.error) run.error = "The comparison stopped before every model answered.";
    }
    reconcileColumnLabels(run);
    replaceCard(run);
  }

  function reconcileColumnLabels(run) {
    // Keep provider labels consistent even if an early snapshot omitted them.
    for (const column of run.runs) {
      if (!column.label) column.label = providerLabel(column.provider);
    }
  }

  /* ---- winner and synthesis -------------------------------------------- */

  function pickWinner(run, provider) {
    if (deps.isChatBusy() || !currentRun(run)) return;
    const column = findColumn(run, provider);
    if (!column || column.status !== "done" || !column.text.trim()) return;
    const message = {
      role: "assistant",
      text: column.text,
      badge: `ARENA WINNER · ${column.label.toUpperCase()}`,
      provider: column.provider,
    };
    if (run.sources.length) message.sources = run.sources;
    state.run = null;
    deps.appendAssistant(message);
    if (deps.chatComposerStatus) {
      deps.chatComposerStatus(`${column.label} won. The conversation continues below.`, "ok", 4500);
    }
  }

  function synthesisEvent(run, event, data) {
    if (!currentRun(run)) return;
    const synth = run.synthesis;
    if (!synth) return;
    if (event === "status") {
      synth.status = data.status || synth.status;
      if (data.provider) synth.provider = data.provider;
      if (data.label) synth.label = data.label;
      renderSynthesisRefs(run);
    } else if (event === "meta") {
      if (data.provider) synth.provider = data.provider;
      if (data.label) synth.label = data.label;
      if (data.model) synth.model = data.model;
      if (Number.isFinite(Number(data.latency_ms))) synth.latencyMs = Number(data.latency_ms);
      if (Number.isFinite(Number(data.chars))) synth.chars = Number(data.chars);
      if (Number.isFinite(Number(data.tokens))) synth.tokens = Number(data.tokens);
      renderSynthesisRefs(run);
    } else if (event === "delta") {
      synth.status = "running";
      synth.text += typeof data.text === "string" ? data.text : "";
      synth.chars = synth.text.length;
      synth.tokens = estimateTokens(synth.text);
      updateSynthesisStreamDom(run);
    } else if (event === "done") {
      synth.status = "done";
      if (data.provider) synth.provider = data.provider;
      if (data.label) synth.label = data.label;
      if (data.model) synth.model = data.model;
      if (typeof data.text === "string") synth.text = data.text;
      synth.chars = Number.isFinite(Number(data.chars)) ? Number(data.chars) : synth.text.length;
      synth.tokens = Number.isFinite(Number(data.tokens)) ? Number(data.tokens) : estimateTokens(synth.text);
      if (Number.isFinite(Number(data.latency_ms))) synth.latencyMs = Number(data.latency_ms);
      synth.error = "";
      renderSynthesisRefs(run);
    } else if (event === "error") {
      synth.status = "error";
      synth.error = (data && data.message) || "Synthesis failed.";
      renderSynthesisRefs(run);
      throw new Error(synth.error);
    }
  }

  async function consumeSynthesisStream(run) {
    let streamError = null;
    await consumeSse(
      `/api/arena/${encodeURIComponent(run.arenaId)}/synthesis/stream`,
      (event, data) => {
        if (!currentRun(run)) return;
        try {
          synthesisEvent(run, event, data);
        } catch (error) {
          streamError = error;
        }
      },
      () => currentRun(run),
    );
    if (!currentRun(run)) return;
    if (streamError) throw streamError;
    if (!run.synthesis || run.synthesis.status !== "done") throw new Error("The synthesis stream ended early.");
  }

  async function pollSynthesis(run) {
    const started = Date.now();
    let lastError = null;
    while (Date.now() - started < POLL_TIMEOUT_MS) {
      if (!currentRun(run)) return;
      await delay(POLL_INTERVAL_MS);
      if (!currentRun(run)) return;
      try {
        const response = await deps.apiFetch(`/api/arena/${encodeURIComponent(run.arenaId)}`, { method: "GET", cache: "no-store" }, 30000);
        const snapshot = await response.json();
        if (!currentRun(run)) return;
        const synthesis = snapshot && snapshot.synthesis;
        if (!synthesis) throw new Error("Synthesis did not start.");
        lastError = null;
        mergeSynthesis(run, synthesis);
        replaceCard(run);
        if (synthesis.status === "done" || synthesis.status === "error") return;
      } catch (error) {
        lastError = error;
        break;
      }
    }
    if (!currentRun(run)) return;
    throw lastError || new Error("Synthesis took too long. Try again.");
  }

  async function synthesize(run) {
    if (deps.isChatBusy() || !currentRun(run) || !run.arenaId) return;
    const doneColumns = run.runs.filter((column) => column.status === "done" && column.text.trim());
    if (!doneColumns.length) {
      if (deps.chatComposerStatus) deps.chatComposerStatus("Wait for at least one model to finish before synthesizing.", "info", 4500);
      return;
    }
    const connected = connectedProviderIds();
    if (!state.synthProvider || !connected.has(state.synthProvider)) {
      ensureRunSynthProvider();
    }
    if (!state.synthProvider || !connected.has(state.synthProvider)) {
      if (deps.chatComposerStatus) deps.chatComposerStatus("Pick a connected model to synthesize the best answer.", "error", 5000);
      return;
    }
    const provider = state.synthProvider;
    deps.setChatBusy(true, "Synthesizing…");
    run.synthesis = {
      provider,
      label: providerLabel(provider),
      model: "",
      status: "queued",
      text: "",
      chars: 0,
      tokens: 0,
      tokensEstimated: true,
      latencyMs: null,
      error: "",
    };
    replaceCard(run);
    try {
      const response = await deps.apiFetch(
        `/api/arena/${encodeURIComponent(run.arenaId)}/synthesize`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ provider }),
        },
        30000,
      );
      const snapshot = await response.json();
      if (!currentRun(run)) return;
      if (snapshot && snapshot.synthesis) mergeSynthesis(run, snapshot.synthesis);
      replaceCard(run);
      try {
        await consumeSynthesisStream(run);
        if (currentRun(run) && run.synthesis && (run.synthesis.status === "queued" || run.synthesis.status === "running")) {
          await pollSynthesis(run);
        }
      } catch (streamError) {
        if (currentRun(run)) await pollSynthesis(run);
      }
      if (!currentRun(run)) return;
      const synth = run.synthesis;
      if (!synth) throw new Error("Synthesis did not return an answer.");
      if (synth.status === "done" && synth.text.trim()) {
        deps.setChatBusy(false);
        if (deps.chatComposerStatus) {
          deps.chatComposerStatus("Best answer is ready. Use it or pick a winning response.", "ok", 5000);
        }
      } else {
        synth.status = "error";
        if (!synth.error) synth.error = "Synthesis did not finish. Try again.";
        throw new Error(synth.error);
      }
    } catch (error) {
      if (!currentRun(run)) return;
      if (run.synthesis) {
        run.synthesis.status = "error";
        run.synthesis.error = readableError(error, "Synthesis failed. Try again.");
      }
      deps.setChatBusy(false);
      renderSynthesisRefs(run);
      if (deps.chatComposerStatus) deps.chatComposerStatus(run.synthesis.error, "error", 6500);
    }
  }

  function useBestAnswer(run) {
    if (deps.isChatBusy() || !currentRun(run)) return;
    const synth = run.synthesis;
    if (!synth || synth.status !== "done" || !synth.text.trim()) return;
    const message = {
      role: "assistant",
      text: synth.text,
      badge: `SYNTHESIZED · ${String(synth.label || providerLabel(synth.provider)).toUpperCase()}`,
      provider: synth.provider,
    };
    if (run.sources.length) message.sources = run.sources;
    state.run = null;
    deps.appendAssistant(message);
    if (deps.chatComposerStatus) {
      deps.chatComposerStatus("Best answer added to the conversation.", "ok", 4500);
    }
  }

  /* ---- lifecycle hooks -------------------------------------------------- */

  function onActiveChatChange(chatId) {
    const run = state.run;
    if (!run) return;
    if (run.chatId && chatId && run.chatId === chatId) return;
    if (!run.chatId && !chatId) return;
    state.run = null;
    if (run.arenaId) {
      // In-flight local updates are ignored because currentRun() now fails.
      run.token = -1;
    }
  }

  function onChatsRemoved(chatIds) {
    const removed = new Set(Array.isArray(chatIds) ? chatIds : []);
    if (state.run && state.run.chatId && removed.has(state.run.chatId)) {
      state.run = null;
    }
  }

  function refresh() {
    refreshComposer();
    renderPanel();
    if (state.run) replaceCard(state.run);
  }

  function init() {
    els.toggle = document.getElementById("compare-toggle");
    els.panel = document.getElementById("compare-panel");
    els.providerList = document.getElementById("compare-provider-list");
    els.count = document.getElementById("compare-count");
    els.compareNote = document.getElementById("compare-note");
    els.modeHint = document.getElementById("composer-mode-hint");
    els.form = document.getElementById("chat-form");
    els.input = document.getElementById("chat-input");
    loadSavedSelection();
    if (els.toggle) {
      els.toggle.addEventListener("click", () => setEnabled(!state.enabled));
    }
    window.addEventListener("focus", refreshProvidersOnFocus);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") refreshProvidersOnFocus();
    });
    refreshComposer();
    renderPanel();
  }

  return {
    init,
    mount,
    refresh,
    isEnabled,
    getSelectedProviders,
    hasOpenRun,
    startComparison,
    onActiveChatChange,
    onChatsRemoved,
    openPanel,
  };
}
