/*
 * Proxima Knowledge Shelf: private local document chat (RAG) for desktop.
 *
 * Extraction happens on the local Proxima backend. Chunking, BM25 retrieval,
 * citations, and storage live on the desktop and stay in
 * AppData/proxima/knowledge.json.
 */

const KNOWLEDGE_FILE = "proxima/knowledge.json";
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "svg"]);

const KIND_LABELS = {
  pdf: "PDF",
  docx: "DOCX",
  text: "TEXT",
  markdown: "MD",
  csv: "CSV",
  code: "CODE",
};

function kindLabel(kind) {
  return KIND_LABELS[String(kind || "").toLowerCase()] || "DOC";
}

export function createKnowledgeShelf(deps) {
  const {
    RagLib,
    SpacesLib,
    htmlEl,
    apiFetch,
    appDataReadText,
    appDataWriteText,
    errorText,
    buildMultipartBody,
    showLocalToast,
    chatComposerStatus,
    ensureProjectsLoaded,
    ensureChatForDocs,
    getActiveChatId,
    getChats,
    isChatBusy,
  } = deps;

  const state = {
    loaded: false,
    loadingPromise: null,
    saveChain: Promise.resolve(),
    documents: [],
    loadWarning: "",
    busy: false,
    statusMessage: "",
    statusKind: "info",
    statusTimer: null,
    sourceModalOpen: false,
    sourceModalFocus: null,
  };

  const els = {};

  function cacheElements() {
    els.shelf = document.getElementById("knowledge-shelf");
    els.shelfAdd = document.getElementById("knowledge-shelf-add");
    els.shelfInput = document.getElementById("knowledge-shelf-input");
    els.shelfDrop = document.getElementById("knowledge-shelf-drop");
    els.shelfBrowse = document.getElementById("knowledge-shelf-browse");
    els.shelfList = document.getElementById("knowledge-shelf-list");
    els.shelfStatus = document.getElementById("knowledge-shelf-status");
    els.shelfCount = document.getElementById("knowledge-shelf-count");
    els.chatDocsAdd = document.getElementById("chat-docs-add");
    els.chatDocInput = document.getElementById("chat-doc-input");
    els.chatDocs = document.getElementById("knowledge-chat-docs");
    els.composerContext = document.getElementById("knowledge-composer-context");
    els.contextBar = document.getElementById("knowledge-context-bar");
    els.chatDropOverlay = document.getElementById("chat-drop-overlay");
    els.chatZone = document.querySelector("#panel-chat .chat-space-main");
    els.chatCard = document.querySelector("#panel-chat .chat-card");
    els.sourceModal = document.getElementById("source-modal");
    els.sourceTitle = document.getElementById("source-modal-title");
    els.sourceMeta = document.getElementById("source-modal-meta");
    els.sourceBody = document.getElementById("source-modal-body");
    els.sourceClose = document.getElementById("source-modal-close");
  }

  function activeChatId() {
    const id = typeof getActiveChatId === "function" ? getActiveChatId() : null;
    return typeof id === "string" ? id : null;
  }

  function chatIds() {
    const chats = typeof getChats === "function" ? getChats() : [];
    return new Set((Array.isArray(chats) ? chats : []).map((chat) => chat && chat.id).filter(Boolean));
  }

  function shelfDocuments() {
    return state.documents
      .filter((doc) => doc && doc.scope === "shelf")
      .slice()
      .sort((a, b) => {
        const diff = Date.parse(b.addedAt || 0) - Date.parse(a.addedAt || 0);
        return diff || String(b.id).localeCompare(String(a.id));
      });
  }

  function chatDocuments() {
    const chatId = activeChatId();
    if (!chatId) return [];
    return state.documents
      .filter((doc) => doc && doc.scope === "chat" && doc.chatId === chatId)
      .slice()
      .sort((a, b) => Date.parse(a.addedAt || 0) - Date.parse(b.addedAt || 0));
  }

  function docById(id) {
    if (!id) return null;
    return state.documents.find((doc) => doc && doc.id === id) || null;
  }

  function cleanErrorMessage(error) {
    let message = errorText(error);
    const prefix = /^The backend answered HTTP \d+:\s*/;
    if (prefix.test(message)) message = message.replace(prefix, "");
    return message;
  }

  function setShelfStatus(message, kind = "info") {
    state.statusMessage = message || "";
    state.statusKind = kind;
    clearTimeout(state.statusTimer);
    renderShelfStatus();
    if (message && kind === "ok") {
      state.statusTimer = setTimeout(() => {
        if (state.statusMessage === message) {
          state.statusMessage = "";
          renderShelfStatus();
        }
      }, 6000);
    }
  }

  function renderShelfStatus() {
    if (!els.shelfStatus) return;
    const warning = state.loadWarning;
    const message = state.statusMessage || warning;
    const kind = state.statusMessage ? state.statusKind : "error";
    els.shelfStatus.textContent = message || "";
    if (message) els.shelfStatus.dataset.state = kind;
    else delete els.shelfStatus.dataset.state;
    els.shelfStatus.hidden = !message;
  }

  function reportStatus(scope, message, kind = "info") {
    if (scope === "shelf") {
      setShelfStatus(message, kind);
      return;
    }
    if (typeof chatComposerStatus === "function") {
      chatComposerStatus(message, kind, kind === "error" ? 8000 : 5000);
    } else {
      setShelfStatus(message, kind);
    }
  }

  function persist() {
    const text = `${JSON.stringify(RagLib.buildKnowledgeStore(state.documents), null, 2)}\n`;
    const next = state.saveChain
      .catch(() => {})
      .then(() => appDataWriteText(KNOWLEDGE_FILE, text));
    state.saveChain = next;
    return next;
  }

  async function pruneAndLoad(projectsVerified) {
    let raw = null;
    let readFailed = false;
    try {
      raw = await appDataReadText(KNOWLEDGE_FILE);
    } catch (error) {
      readFailed = true;
      state.loadWarning = `Could not read AppData/proxima/knowledge.json: ${errorText(error)}`;
    }
    let documents = [];
    let shouldWrite = false;
    if (raw) {
      const parsed = RagLib.parseKnowledgeStore(raw);
      if (parsed.ok) {
        documents = parsed.documents;
      } else {
        state.loadWarning = `${parsed.error} The file was left untouched.`;
      }
    } else if (!readFailed) {
      shouldWrite = true;
    }
    let kept = documents;
    if (projectsVerified) {
      const liveChats = chatIds();
      kept = documents.filter((doc) => doc.scope !== "chat" || liveChats.has(doc.chatId));
      if (kept.length !== documents.length) shouldWrite = true;
    } else if (documents.some((doc) => doc.scope === "chat") && !state.loadWarning) {
      // Never prune chat-scoped documents when projects.json failed to load:
      // an unreadable or damaged project store must not delete user documents.
      state.loadWarning = "Chat documents were kept because AppData/proxima/projects.json could not be loaded.";
    }
    state.documents = RagLib.buildKnowledgeStore(kept).documents;
    state.loaded = true;
    render();
    if (shouldWrite && projectsVerified) {
      try {
        await persist();
      } catch (error) {
        state.loadWarning = `Could not write AppData/proxima/knowledge.json: ${errorText(error)}`;
        render();
      }
    }
  }

  async function loadFromAppData() {
    let verified = true;
    try {
      if (typeof ensureProjectsLoaded === "function") await ensureProjectsLoaded();
    } catch {
      verified = false;
    }
    if (typeof deps.areProjectsVerified === "function") verified = Boolean(deps.areProjectsVerified());
    await pruneAndLoad(verified);
  }

  function ensureLoaded() {
    if (state.loaded) return Promise.resolve();
    if (!state.loadingPromise) {
      state.loadingPromise = loadFromAppData().catch((error) => {
        state.loaded = true;
        state.loadWarning = `Could not load local documents from AppData: ${errorText(error)}`;
        render();
      });
    }
    return state.loadingPromise;
  }

  function renderShelfList() {
    if (!els.shelfList) return;
    els.shelfList.replaceChildren();
    if (!state.loaded) {
      els.shelfList.appendChild(htmlEl("p", "knowledge-empty", "Loading private documents…"));
      return;
    }
    const docs = shelfDocuments();
    if (!docs.length) {
      const empty = htmlEl("p", "knowledge-empty");
      empty.appendChild(document.createTextNode("No shelf documents yet. Drop PDFs, Word, text, CSV, or code files here. They stay in "));
      empty.appendChild(htmlEl("code", "", "AppData/proxima/knowledge.json"));
      empty.appendChild(document.createTextNode("."));
      els.shelfList.appendChild(empty);
      return;
    }
    docs.forEach((doc) => els.shelfList.appendChild(buildShelfRow(doc)));
  }

  function buildShelfRow(doc) {
    const row = htmlEl("div", "knowledge-doc-row");
    row.setAttribute("role", "listitem");
    row.dataset.docId = doc.id;
    const main = htmlEl("button", "knowledge-doc-main");
    main.type = "button";
    main.title = `Open ${doc.name}`;
    main.appendChild(htmlEl("span", `knowledge-doc-icon knowledge-kind-${doc.kind}`, kindLabel(doc.kind)));
    const copy = htmlEl("span", "knowledge-doc-copy");
    copy.appendChild(htmlEl("strong", "knowledge-doc-name", doc.name));
    const detail = `${RagLib.formatBytes(doc.size)} · ${doc.chunkCount} ${doc.chunkCount === 1 ? "chunk" : "chunks"}${doc.truncated ? " · shortened" : ""}`;
    copy.appendChild(htmlEl("small", "knowledge-doc-meta", detail));
    main.appendChild(copy);
    main.addEventListener("click", () => openDocumentViewer(doc));
    row.appendChild(main);
    const remove = htmlEl("button", "knowledge-doc-remove", "×");
    remove.type = "button";
    remove.title = `Remove ${doc.name} from Knowledge Shelf`;
    remove.setAttribute("aria-label", `Remove ${doc.name} from Knowledge Shelf`);
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      removeDocument(doc.id);
    });
    row.appendChild(remove);
    return row;
  }

  function renderChatDocs() {
    if (!els.chatDocs) return;
    els.chatDocs.replaceChildren();
    const docs = chatDocuments();
    if (!docs.length) {
      els.chatDocs.hidden = true;
      return;
    }
    els.chatDocs.hidden = false;
    docs.forEach((doc) => {
      const chip = htmlEl("div", "knowledge-chat-chip");
      chip.dataset.docId = doc.id;
      const main = htmlEl("button", "knowledge-chip-main");
      main.type = "button";
      main.title = `Open ${doc.name}`;
      main.appendChild(htmlEl("span", `knowledge-doc-icon knowledge-kind-${doc.kind}`, kindLabel(doc.kind)));
      const copy = htmlEl("span", "knowledge-chip-copy");
      copy.appendChild(htmlEl("strong", "knowledge-chip-name", doc.name));
      copy.appendChild(htmlEl("small", "knowledge-chip-meta", `This chat · ${doc.chunkCount} ${doc.chunkCount === 1 ? "chunk" : "chunks"} · ${RagLib.formatBytes(doc.size)}`));
      main.appendChild(copy);
      main.addEventListener("click", () => openDocumentViewer(doc));
      chip.appendChild(main);
      const remove = htmlEl("button", "knowledge-chip-remove", "×");
      remove.type = "button";
      remove.title = `Remove ${doc.name} from this chat`;
      remove.setAttribute("aria-label", `Remove ${doc.name} from this chat`);
      remove.addEventListener("click", () => removeDocument(doc.id));
      chip.appendChild(remove);
      els.chatDocs.appendChild(chip);
    });
  }

  function renderContextBars() {
    const shelf = shelfDocuments();
    const chat = chatDocuments();
    const shelfChunks = shelf.reduce((sum, doc) => sum + doc.chunkCount, 0);
    const chatChunks = chat.reduce((sum, doc) => sum + doc.chunkCount, 0);
    if (els.contextBar) {
      els.contextBar.replaceChildren();
      if (!shelf.length && !chat.length) {
        els.contextBar.hidden = true;
      } else {
        const chips = [];
        if (shelf.length) {
          chips.push(`Knowledge Shelf: ${shelf.length} ${shelf.length === 1 ? "doc" : "docs"} · ${shelfChunks} ${shelfChunks === 1 ? "chunk" : "chunks"}`);
        }
        if (chat.length) {
          chips.push(`This chat: ${chat.length} ${chat.length === 1 ? "doc" : "docs"} · ${chatChunks} ${chatChunks === 1 ? "chunk" : "chunks"}`);
        }
        chips.push("Local BM25 · clickable citations");
        chips.forEach((label, index) => {
          els.contextBar.appendChild(htmlEl("span", `project-context-chip knowledge-context-chip${index === 0 ? " is-on" : ""}`, label));
        });
        els.contextBar.hidden = false;
      }
    }
    if (els.composerContext) {
      els.composerContext.replaceChildren();
      if (!shelf.length && !chat.length) {
        els.composerContext.hidden = true;
      } else {
        const copy = htmlEl("span", "project-composer-copy");
        copy.appendChild(htmlEl("strong", "", "Local documents"));
        const parts = [];
        if (shelf.length) parts.push(`${shelf.length} shelf ${shelf.length === 1 ? "doc" : "docs"}`);
        if (chat.length) parts.push(`${chat.length} chat ${chat.length === 1 ? "doc" : "docs"}`);
        copy.appendChild(document.createTextNode(` · ${parts.join(" + ")} · top passages are sent with this message and cited inline.`));
        els.composerContext.appendChild(copy);
        els.composerContext.hidden = false;
      }
    }
  }

  function render() {
    if (els.shelfCount) {
      const shelf = shelfDocuments();
      const chunks = shelf.reduce((sum, doc) => sum + doc.chunkCount, 0);
      els.shelfCount.textContent = state.loaded
        ? `${shelf.length} ${shelf.length === 1 ? "doc" : "docs"} · ${chunks} ${chunks === 1 ? "chunk" : "chunks"}`
        : "Loading…";
    }
    renderShelfList();
    renderShelfStatus();
    renderChatDocs();
    renderContextBars();
  }

  function openDocumentViewer(doc) {
    if (!doc || !doc.chunks || !doc.chunks.length) return;
    const first = doc.chunks[0];
    openSourceViewer({
      docId: doc.id,
      chunkId: first.id,
      name: doc.name,
      location: first.location,
      label: first.label,
      text: first.text,
    });
  }

  function sourceBodyRow(label, text, extraClass = "") {
    const block = htmlEl("article", `knowledge-source-chunk${extraClass ? ` ${extraClass}` : ""}`);
    const head = htmlEl("div", "knowledge-source-chunk-head");
    head.appendChild(htmlEl("span", "knowledge-source-label", `[${label}]`));
    block.appendChild(head);
    block.appendChild(htmlEl("pre", "knowledge-source-text", text));
    return block;
  }

  function openSourceViewer(rawSource) {
    const source = RagLib.normalizeSources([rawSource])[0];
    if (!source || !els.sourceModal) return;
    state.sourceModalFocus = document.activeElement;
    state.sourceModalOpen = true;
    if (els.sourceTitle) els.sourceTitle.textContent = source.label;
    if (els.sourceMeta) {
      els.sourceMeta.textContent = `${source.name} · ${source.location} · stored locally in AppData/proxima/knowledge.json`;
    }
    if (els.sourceBody) {
      els.sourceBody.replaceChildren();
      const doc = docById(source.docId);
      const savedPassage = source.text || "";
      if (doc) {
        const citedChunk =
          doc.chunks.find((chunk) => chunk.id === source.chunkId) ||
          doc.chunks.find((chunk) => chunk.label === source.label) ||
          null;
        const citedText = citedChunk ? citedChunk.text : savedPassage;
        const citedLabel = citedChunk ? citedChunk.label : source.label;
        const summary = htmlEl("div", "knowledge-source-summary");
        summary.appendChild(htmlEl("strong", "", doc.name));
        summary.appendChild(
          htmlEl(
            "span",
            "knowledge-source-summary-meta",
            `${doc.chunkCount} ${doc.chunkCount === 1 ? "chunk" : "chunks"} · ${RagLib.formatBytes(doc.size)} · extracted locally`,
          ),
        );
        els.sourceBody.appendChild(summary);
        if (citedText) {
          els.sourceBody.appendChild(sourceBodyRow(citedLabel, citedText, "is-cited"));
        }
        const others = doc.chunks.filter((chunk) => !citedChunk || chunk.id !== citedChunk.id).slice(0, 120);
        if (others.length) {
          els.sourceBody.appendChild(htmlEl("p", "knowledge-source-section-title", `Document chunks (${doc.chunkCount})`));
          others.forEach((chunk) => {
            els.sourceBody.appendChild(sourceBodyRow(chunk.label, chunk.text));
          });
          if (doc.chunkCount > others.length + 1) {
            els.sourceBody.appendChild(
              htmlEl("p", "knowledge-source-note", `Showing the cited passage and the first ${others.length} other chunks of ${doc.chunkCount}.`),
            );
          }
        }
      } else {
        const note = htmlEl(
          "p",
          "knowledge-source-note",
          "The original document is no longer in the Knowledge Shelf. This is the saved passage from the answer.",
        );
        els.sourceBody.appendChild(note);
        if (savedPassage) els.sourceBody.appendChild(sourceBodyRow(source.label, savedPassage, "is-cited"));
      }
      els.sourceBody.scrollTop = 0;
    }
    els.sourceModal.hidden = false;
    if (els.sourceClose) els.sourceClose.focus();
  }

  function closeSourceViewer() {
    if (!state.sourceModalOpen || !els.sourceModal) return;
    state.sourceModalOpen = false;
    els.sourceModal.hidden = true;
    const previous = state.sourceModalFocus;
    state.sourceModalFocus = null;
    if (previous && typeof previous.focus === "function") {
      try {
        previous.focus();
      } catch {
        /* focus restore is optional */
      }
    }
  }

  function renderReply(bubble, message) {
    const textNode = htmlEl("div", "chat-reply-text");
    const sources = Array.isArray(message && message.sources) ? message.sources : [];
    const segments = RagLib.splitCitations(message && message.text != null ? message.text : "", sources);
    const sourceKey = (source) => `${(source && source.chunkId) || ""}|${String((source && source.label) || "").trim().toLowerCase()}`;
    const citedKeys = new Set();
    segments.forEach((segment) => {
      if (segment.type === "citation" && segment.source) {
        citedKeys.add(sourceKey(segment.source));
        const button = htmlEl("button", "knowledge-citation", segment.text);
        button.type = "button";
        button.title = `Open local source: ${segment.source.name} (${segment.source.location})`;
        if (segment.source.docId) button.dataset.docId = segment.source.docId;
        if (segment.source.chunkId) button.dataset.chunkId = segment.source.chunkId;
        button.addEventListener("click", () => openSourceViewer(segment.source));
        textNode.appendChild(button);
      } else {
        textNode.appendChild(document.createTextNode(segment.text || ""));
      }
    });
    bubble.appendChild(textNode);
    const uncited = [];
    const seen = new Set();
    RagLib.normalizeSources(sources).forEach((source) => {
      const key = sourceKey(source);
      if (seen.has(key) || citedKeys.has(key)) return;
      seen.add(key);
      uncited.push(source);
    });
    if (uncited.length) {
      // Keep every retrieved passage reachable: cite inline when the model does,
      // and list any remaining sources (or all sources if no inline match) here.
      const row = htmlEl("div", "chat-sources");
      row.appendChild(htmlEl("span", "chat-sources-label", citedKeys.size ? "More local sources" : "Local sources"));
      uncited.forEach((source) => {
        const chip = htmlEl("button", "knowledge-source-chip", `[${source.label}]`);
        chip.type = "button";
        chip.title = `Open local source: ${source.name} (${source.location})`;
        chip.addEventListener("click", () => openSourceViewer(source));
        row.appendChild(chip);
      });
      bubble.appendChild(row);
    }
  }

  function retrieveForQuestion(question) {
    if (!state.loaded || state.busy) return [];
    const chatId = activeChatId();
    const docs = state.documents.filter((doc) => doc && (doc.scope === "shelf" || (chatId && doc.scope === "chat" && doc.chatId === chatId)));
    if (!docs.length) return [];
    return RagLib.retrieve(docs, String(question || ""), {
      topK: RagLib.TOP_K,
      maxChars: RagLib.MAX_EVIDENCE_CHARS,
    });
  }

  function chatPayload(results) {
    return (Array.isArray(results) ? results : []).map((item) => ({
      doc_id: item.docId,
      chunk_id: item.chunkId,
      name: item.name,
      location: item.location,
      label: item.label,
      kind: item.kind,
      page: item.page,
      line_start: item.lineStart,
      line_end: item.lineEnd,
      score: item.score,
      text: item.text,
    }));
  }

  function sourcesForMessage(serverSources, localResults) {
    const incoming = Array.isArray(serverSources) && serverSources.length
      ? serverSources
      : (Array.isArray(localResults) ? localResults : []).map((item) => RagLib.sourceFromResult(item));
    const normalized = RagLib.normalizeSources(incoming);
    const seen = new Set();
    return normalized.filter((source) => {
      const key = source.chunkId || `${source.docId}|${source.label}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function acceptLabel() {
    return RagLib.SUPPORTED_EXTENSIONS.map((ext) => `.${ext}`).join(",");
  }

  async function removeDocument(docId) {
    if (state.busy) {
      setShelfStatus("Wait for the current document to finish processing.", "info");
      return false;
    }
    const doc = docById(docId);
    if (!doc) return false;
    state.documents = state.documents.filter((item) => item.id !== docId);
    try {
      await persist();
    } catch (error) {
      state.documents.push(doc);
      state.loadWarning = `Could not write AppData/proxima/knowledge.json: ${errorText(error)}`;
      render();
      return false;
    }
    render();
    const message = `Removed ${doc.name} from this device.`;
    if (doc.scope === "shelf") setShelfStatus(message, "ok");
    else if (typeof showLocalToast === "function") showLocalToast(message, { duration: 3000 });
    return true;
  }

  function removeDocsForChats(ids) {
    const removeIds = new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean));
    if (!removeIds.size) return 0;
    const before = state.documents.length;
    state.documents = state.documents.filter(
      (doc) => !(doc.scope === "chat" && removeIds.has(doc.chatId)),
    );
    const removed = before - state.documents.length;
    if (removed) {
      persist().catch((error) => {
        state.loadWarning = `Could not write AppData/proxima/knowledge.json: ${errorText(error)}`;
        render();
      });
    }
    render();
    return removed;
  }

  function isImageFile(file) {
    const mime = String(file && file.type ? file.type : "").toLowerCase();
    const ext = RagLib.extensionOf(file && file.name ? file.name : "");
    return mime.startsWith("image/") || IMAGE_EXTENSIONS.has(ext);
  }

  function isSupportedInputFile(file) {
    return Boolean(file && RagLib.isSupportedFile(file.name));
  }

  async function ingestFiles(fileList, scope) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return { added: 0, rejected: [] };
    await ensureLoaded();
    if (state.busy) {
      reportStatus(scope, "Wait for the current document to finish processing.", "info");
      return { added: 0, rejected: ["Another document is still processing."] };
    }
    const targetScope = scope === "chat" ? "chat" : "shelf";
    if (targetScope === "chat" && typeof isChatBusy === "function" && isChatBusy()) {
      reportStatus("chat", "Wait for the current reply to finish before adding documents.", "info");
      return { added: 0, rejected: ["The current reply is still running."] };
    }
    const report = { added: 0, rejected: [] };
    let lastAdded = null;
    for (const file of files) {
      const name = RagLib.sanitizeName(file.name || "");
      const ext = RagLib.extensionOf(name);
      if (!name) {
        report.rejected.push("A file with no usable name was skipped.");
        continue;
      }
      if (!RagLib.isSupportedFile(name)) {
        report.rejected.push(`${name}: unsupported file type (${ext ? `.${ext}` : "no extension"}). Use PDF, DOCX, TXT, MD, CSV, or source code.`);
        continue;
      }
      if (!file.size) {
        report.rejected.push(`${name}: the file is empty.`);
        continue;
      }
      if (file.size > RagLib.MAX_FILE_BYTES) {
        report.rejected.push(`${name}: too large. The limit is 10 MB per file.`);
        continue;
      }
      // Check per-scope limits before reading bytes, using the current chat when present.
      if (targetScope === "chat" && !activeChatId()) {
        // The chat record is created after extraction; limits are checked again below.
      } else {
        const chatIdForLimit = targetScope === "chat" ? activeChatId() : null;
        const chatCount = state.documents.filter((doc) => doc.scope === "chat" && doc.chatId === chatIdForLimit).length;
        if (targetScope === "chat" && chatCount >= RagLib.MAX_CHAT_DOCS) {
          report.rejected.push(`${name}: this chat already holds ${RagLib.MAX_CHAT_DOCS} documents. Remove one first.`);
          continue;
        }
        if (targetScope === "shelf" && shelfDocuments().length >= RagLib.MAX_SHELF_DOCS) {
          report.rejected.push(`${name}: the Knowledge Shelf holds up to ${RagLib.MAX_SHELF_DOCS} documents. Remove one first.`);
          continue;
        }
      }
      state.busy = true;
      setShelfStatus(targetScope === "shelf" ? `Reading ${name}…` : "", "info");
      if (targetScope === "chat") reportStatus("chat", `Reading ${name} locally…`, "info");
      render();
      const hadActiveChat = Boolean(activeChatId());
      let createdChatId = null;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const mime = String(file.type || "application/octet-stream");
        const multipart = buildMultipartBody("file", name, mime, bytes);
        const response = await apiFetch(
          "/api/knowledge/ingest",
          {
            method: "POST",
            headers: { "Content-Type": multipart.contentType, Accept: "application/json" },
            body: multipart.body,
          },
          120000,
        );
        const extracted = await response.json().catch(() => null);
        if (!extracted || typeof extracted !== "object") {
          throw new Error("The backend returned an empty document response.");
        }
        let chatId = null;
        if (targetScope === "chat") {
          const chat = typeof ensureChatForDocs === "function" ? ensureChatForDocs() : null;
          chatId = chat && chat.id ? chat.id : null;
          if (!chatId) throw new Error("Could not create a chat for this document.");
          if (!hadActiveChat) createdChatId = chatId;
        }
        const doc = RagLib.buildDocument(
          {
            ...extracted,
            name: extracted.name || name,
            size: Number(extracted.size != null ? extracted.size : file.size),
            scope: targetScope,
            chatId,
          },
          state.documents.map((item) => item.id),
        );
        if (!doc) throw new Error(`No readable text was found in ${name}.`);
        const limitCheck = RagLib.canStoreDocument(doc, state.documents, targetScope, chatId);
        if (!limitCheck.ok) throw new Error(limitCheck.error);
        state.documents.push(doc);
        try {
          await persist();
        } catch (error) {
          state.documents = state.documents.filter((item) => item !== doc);
          throw new Error(`Could not save AppData/proxima/knowledge.json: ${errorText(error)}`);
        }
        report.added += 1;
        lastAdded = doc;
        render();
      } catch (error) {
        if (createdChatId && typeof deps.discardEmptyChatRecord === "function") {
          deps.discardEmptyChatRecord(createdChatId);
        }
        report.rejected.push(`${name}: ${cleanErrorMessage(error)}`);
      } finally {
        state.busy = false;
      }
    }
    render();
    const noun = (count) => `${count} ${count === 1 ? "document" : "documents"}`;
    const place = targetScope === "shelf" ? "the Knowledge Shelf" : "this chat";
    if (report.added && !report.rejected.length) {
      const doc = lastAdded;
      const detail = report.added === 1 && doc ? ` (${doc.chunkCount} ${doc.chunkCount === 1 ? "chunk" : "chunks"})` : "";
      reportStatus(targetScope, `Added ${noun(report.added)} to ${place}${detail}. Local BM25 ready.`, "ok");
    } else if (report.added && report.rejected.length) {
      reportStatus(
        targetScope,
        `Added ${noun(report.added)} to ${place}. Skipped ${report.rejected.length}: ${report.rejected.join(" · ")}`,
        "error",
      );
    } else if (report.rejected.length) {
      reportStatus(targetScope, `Could not add ${report.rejected.length === 1 ? "the file" : "files"}: ${report.rejected.join(" · ")}`, "error");
    }
    return report;
  }

  async function handleDroppedFiles(files, scope) {
    if (scope === "chat") {
      const images = files.filter((file) => isImageFile(file) && typeof deps.addChatImageFiles === "function");
      const docs = files.filter((file) => !isImageFile(file));
      if (images.length) await deps.addChatImageFiles(images);
      if (docs.length) await ingestFiles(docs, "chat");
      return;
    }
    await ingestFiles(files, "shelf");
  }

  function hasFiles(event) {
    const dt = event && event.dataTransfer;
    if (!dt) return false;
    const types = Array.from(dt.types || []);
    if (types.includes("Files")) return true;
    return Boolean(dt.files && dt.files.length);
  }

  function setupDropZone(zone, scope, options = {}) {
    if (!zone) return;
    let depth = 0;
    const setActive = (active) => {
      zone.classList.toggle("is-knowledge-dragging", active);
      if (options.overlay) options.overlay.hidden = !active;
      if (options.card) options.card.classList.toggle("is-knowledge-dragging", active);
      if (options.dropZone) options.dropZone.classList.toggle("is-dragging", active);
    };
    zone.addEventListener("dragenter", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      depth += 1;
      setActive(true);
    });
    zone.addEventListener("dragover", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setActive(true);
    });
    zone.addEventListener("dragleave", (event) => {
      if (!hasFiles(event)) return;
      event.stopPropagation();
      depth = Math.max(0, depth - 1);
      if (!depth || !zone.contains(event.relatedTarget)) {
        depth = 0;
        setActive(false);
      }
    });
    zone.addEventListener("drop", async (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      depth = 0;
      setActive(false);
      const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []);
      if (files.length) await handleDroppedFiles(files, scope);
    });
  }

  function bindPicker(button, input, scope) {
    if (button && input) {
      button.addEventListener("click", () => {
        input.value = "";
        input.click();
      });
    }
    if (input) {
      input.accept = acceptLabel();
      input.addEventListener("change", async (event) => {
        const files = Array.from(event.target.files || []);
        event.target.value = "";
        if (files.length) await ingestFiles(files, scope);
      });
    }
  }

  function init() {
    cacheElements();
    if (els.shelfInput) els.shelfInput.accept = acceptLabel();
    if (els.chatDocInput) els.chatDocInput.accept = acceptLabel();
    bindPicker(els.shelfAdd, els.shelfInput, "shelf");
    bindPicker(els.shelfBrowse, els.shelfInput, "shelf");
    bindPicker(els.chatDocsAdd, els.chatDocInput, "chat");
    setupDropZone(els.shelf, "shelf", { dropZone: els.shelfDrop, overlay: null });
    setupDropZone(els.chatZone, "chat", { overlay: els.chatDropOverlay, card: els.chatCard });
    if (els.sourceClose) els.sourceClose.addEventListener("click", closeSourceViewer);
    if (els.sourceModal) {
      els.sourceModal.addEventListener("click", (event) => {
        if (event.target === els.sourceModal) closeSourceViewer();
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && state.sourceModalOpen) {
          event.preventDefault();
          closeSourceViewer();
        }
      });
    }
    window.addEventListener(
      "dragover",
      (event) => {
        if (hasFiles(event) && !event.defaultPrevented) event.preventDefault();
      },
      false,
    );
    window.addEventListener(
      "drop",
      (event) => {
        if (hasFiles(event) && !event.defaultPrevented) event.preventDefault();
      },
      false,
    );
    render();
    ensureLoaded();
  }

  return {
    init,
    ensureLoaded,
    render,
    ingestFiles,
    retrieveForQuestion,
    chatPayload,
    sourcesForMessage,
    removeDocsForChats,
    renderReply,
    openSourceViewer,
    openDocumentViewer,
    isSupportedInputFile,
    isImageFile,
    isBusy: () => state.busy,
    flush: () => state.saveChain.catch(() => {}),
    get documents() {
      return state.documents;
    },
    get loaded() {
      return state.loaded;
    },
  };
}
