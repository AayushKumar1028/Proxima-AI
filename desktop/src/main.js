import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  BaseDirectory,
  exists,
  mkdir,
  readDir,
  readTextFile,
  remove,
  writeFile,
  writeTextFile,
} from "@tauri-apps/plugin-fs";
import { fetch as httpFetch } from "@tauri-apps/plugin-http";
import { relaunch } from "@tauri-apps/plugin-process";
import { check as checkUpdater } from "@tauri-apps/plugin-updater";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  isPermissionGranted,
  onAction as onNotificationAction,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { buildPptxBlob, pptxFileName, resolvePptxThemeKey } from "../../web/js/local-pptx.js";
import { buildResearchPdf, buildResearchPptx, reportMarkdown, researchFileName } from "../../web/js/research-export.js";
import {
  BACKUP_FILES,
  BACKUP_PREFERENCE_KEYS,
  MAX_ARCHIVE_BYTES,
  MIN_PASSPHRASE_LENGTH,
  backupFileName,
  buildBackupPayload,
  createBackupArchive,
  planRestore,
  readBackupArchive,
  restoreSummaryText,
  validatePreferenceValue,
} from "./backup.js";
import { createPptxStudio } from "../../web/js/pptx-studio.js";
import { mountSiteGallery, openSiteStudio } from "../../web/js/site-studio.js";
import {
  compileLocalStl,
  generateLocalPromptScad,
  generateStandScad,
  parseStlBytes,
  validateScadSource,
} from "../../web/js/local-stl.js";
import {
  PRINT_CHECK_LIMITS,
  analyzeStl,
  exportBinaryStl,
  resolveScale,
  transformAnalysis,
} from "../../web/js/stl-inspector.js";
import "../../web/js/prompt-library.js";
import "../../web/js/project-spaces.js";
import "../../web/js/local-rag.js";
import "../../web/js/mission-mode.js";
import "../../web/js/mission-review.js";
import "../../web/js/context-buffer.js";
import "../../web/js/voice-wake.js";
import { createKnowledgeShelf } from "./knowledge-shelf.js";
import { createArenaMode } from "./arena-mode.js";
import OpenScadWorker from "./workers/openscad-worker.js?worker";
import {
  buildDebugReport,
  formatDiagnosticBytes,
  redactDiagnosticText,
} from "./diagnostics.js";

const PromptLib = globalThis.ProximaPromptLibrary;
const SpacesLib = globalThis.ProximaProjectSpaces;
const RagLib = globalThis.ProximaLocalRag;
const MissionLib = globalThis.ProximaMissionMode;
const MissionReviewLib = globalThis.ProximaMissionReview;
const ContextLib = globalThis.ProximaContextBuffer;
const VoiceWakeLib = globalThis.ProximaVoiceWake;
const DEFAULT_BACKEND_URL = "http://localhost:8000";
const APP_VERSION_FALLBACK = "1.5.1";
const UPDATE_CHECK_TIMEOUT_MS = 12000;
const STORAGE_KEY = "proxima.desktop.backendUrl";
const FALLBACK_STORAGE_KEY = "proxima.desktop.fallbackUrl";
const ONBOARDING_STORAGE_KEY = "proxima.desktop.onboarding";
const MINIMIZE_TRAY_STORAGE_KEY = "proxima.desktop.minimizeToTray";
const CHAT_CACHE_STORAGE_KEY = "proxima.desktop.chatCache.v1";
const chatPptxControllers = new Map();
const chatPptxDrafts = new Map();
let knowledgeShelf = null;
let arenaMode = null;
let missionController = null;
let missionReviewController = null;
let contextBufferController = null;
let voiceWakeController = null;
function chatPptxStudioKey(message) {
  if (!message.pptxStudioKey || typeof message.pptxStudioKey !== "string") {
    message.pptxStudioKey = `pptx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
  return message.pptxStudioKey;
}
const BACKEND_PROBE_TIMEOUT_MS = 2500;
const OFFLINE_MESSAGE = "Offline · Host unreachable";
const MAX_CHAT_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_CHAT_ATTACHMENTS = 8;
const MAX_CHAT_INPUT_CHARS = 20000;
const CHAT_CACHE_LIMIT = 40;
const CHAT_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "svg"]);
const CHAT_IMAGE_MIME = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
};
const WIZARD_PROVIDERS = [
  { key: "gemini", provider: "gemini", worker: "gemini", label: "Gemini", fallback: "General reasoning and drafting." },
  { key: "claude", provider: "claude", worker: "claude", label: "Claude", fallback: "Code drafting, review, and reasoning." },
  { key: "chatgpt", provider: "openai", worker: "chatgpt", label: "ChatGPT", fallback: "General reasoning, drafting, and code fallback." },
  { key: "copilot", provider: "copilot", worker: "github_copilot", label: "GitHub Copilot", fallback: "Code drafting with a token or local Copilot CLI." },
  { key: "perplexity", provider: "perplexity", worker: "perplexity", label: "Perplexity", fallback: "Web-grounded research briefs." },
  { key: "grok", provider: "grok", worker: null, label: "Grok", fallback: "General reasoning, drafting, and fallback code." },
];
const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MCP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;
const NPM_PACKAGE_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[A-Za-z0-9._-]+)?$/;
const COMMAND_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$/;
const HEADER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const LOCAL_ROOT = "proxima";
const LOCAL_SKILLS_DIR = "proxima/skills";
const LOCAL_MCP_FILE = "proxima/mcp.json";
const LOCAL_SKILL_META_FILE = "proxima/skills-meta.json";
const MAX_LOCAL_SKILL_BYTES = 512 * 1024;
const MAX_LOCAL_SKILLS = 100;
const MAX_LOCAL_MCP = 100;
const MAX_LOCAL_MCP_HEADERS = 20;
const MAX_LOCAL_MCP_ARGS = 24;
const MAX_CHAT_LOCAL_SKILL_CHARS = 60000;
const LOCAL_LOGIN_PROVIDERS = [
  { key: "gemini", label: "Gemini", url: "https://gemini.google.com/app" },
  { key: "claude", label: "Claude", url: "https://claude.ai/login" },
  { key: "chatgpt", label: "ChatGPT", url: "https://chatgpt.com/auth/login" },
  { key: "copilot", label: "GitHub Copilot", url: "https://github.com/login?return_to=%2Fcopilot" },
  { key: "perplexity", label: "Perplexity", url: "https://www.perplexity.ai/signin" },
  { key: "grok", label: "Grok", url: "https://grok.com/" },
];
const LOCAL_LOGIN_KEYS = new Set(LOCAL_LOGIN_PROVIDERS.map((item) => item.key));
const LOCAL_PROVIDER_BY_ID = {
  gemini: "gemini",
  claude: "claude",
  openai: "chatgpt",
  chatgpt: "chatgpt",
  copilot: "copilot",
  perplexity: "perplexity",
  grok: "grok",
};
const SESSION_LABELS = {
  not_connected: "Not connected",
  signing_in: "Signing in locally…",
  connected: "Connected",
  session_expired: "Session expired",
};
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
  connection: {
    primaryUrl: DEFAULT_BACKEND_URL,
    fallbackUrl: "",
    mode: "checking",
    localMode: false,
    offlineDismissed: false,
    checking: false,
    pendingProbe: null,
    latencyMs: null,
    backendVersion: "",
    checkedAt: null,
    probeFailed: false,
  },
  desktop: {
    minimizeToTray: true,
    quickShortcut: "Alt+Space",
  },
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
  localSkills: [],
  localMcp: [],
  localPluginsLoaded: false,
  hostSkills: [],
  hostMcp: [],
  hostLoaded: false,
  hostLoading: false,
  hostError: "",
  providerSessions: {},
  providerSessionsLoaded: false,
  providerLocalMessages: {},
  pluginScope: { wizard: "my-skills", settings: "my-skills" },
  pluginMessages: {
    skills: { wizard: null, settings: null },
    mcp: { wizard: null, settings: null },
    host: { wizard: null, settings: null },
  },
  editingSkill: null,
  editingMcp: null,
  uploadSkill: null,
  backendBannerMessage: "",
  wizardMessages: {},
  onboarding: { completed: false, name: "", tone: "", role: "", completed_at: null },
  onboardingReopen: false,
  wizardStep: 1,
  chat: { messages: [], busy: false, attachments: [], attachmentSeq: 0 },
  projects: [],
  chats: [],
  activeProjectId: null,
  activeChatId: null,
  pptx: { last: null, busy: false },
  model: { busy: false, controller: null, cachedSource: "", cachedBytes: null, cachedInfo: null, viewer: null, checker: null, fileName: "" },
  update: {
    available: null,
    currentVersion: APP_VERSION_FALLBACK,
    checking: false,
    downloading: false,
    downloaded: 0,
    total: 0,
    focusReturn: null,
  },
  diagnostics: {
    active: false,
    timer: null,
    tick: 0,
    lastRefreshAt: null,
    copyTimer: null,
    version: { status: "idle", checkedAt: null, availableVersion: "", message: "" },
    appData: {
      status: "idle",
      totalBytes: 0,
      fileCount: 0,
      folderCount: 0,
      sessionsBytes: 0,
      skillsBytes: 0,
      cacheBytes: 0,
      detail: "",
      checkedAt: null,
    },
    openscad: { status: "idle", detail: "", checkedAt: null, durationMs: null },
    pptxgenjs: { status: "idle", detail: "", checkedAt: null, durationMs: null },
    pending: { openscad: null, pptx: null, appData: null },
  },
};

const APPEARANCE_THEME_KEY = "proxima.desktop.theme";
const APPEARANCE_FONT_KEY = "proxima.desktop.fontSize";
const APPEARANCE_MOTION_KEY = "proxima.desktop.reducedMotion";
const DESKTOP_THEMES = ["dark", "light", "high-contrast"];
const DESKTOP_FONT_SIZES = ["small", "default", "large", "xl"];
const DESKTOP_FONT_LABELS = { small: "Small", default: "Default", large: "Large", xl: "XL" };

function storedAppearanceValue(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storeAppearanceValue(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Storage is optional in preview and private windows. */
  }
}

function applyThemeChoice(theme, persist = false) {
  const next = DESKTOP_THEMES.includes(theme) ? theme : "dark";
  document.documentElement.dataset.theme = next;
  document.documentElement.style.colorScheme = next === "light" ? "light" : "dark";
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute("content", next === "light" ? "light dark" : "dark light");
  document.querySelectorAll('input[name="desktop-theme"]').forEach((input) => {
    input.checked = input.value === next;
  });
  if (persist) storeAppearanceValue(APPEARANCE_THEME_KEY, next);
}

function applyFontSizeChoice(value, persist = false) {
  let name = typeof value === "number" ? DESKTOP_FONT_SIZES[value] : String(value || "");
  if (!DESKTOP_FONT_SIZES.includes(name)) name = "default";
  const index = DESKTOP_FONT_SIZES.indexOf(name);
  document.documentElement.dataset.fontSize = name;
  const range = document.getElementById("appearance-font-size");
  if (range) {
    range.value = String(index);
    range.setAttribute("aria-valuetext", DESKTOP_FONT_LABELS[name]);
  }
  const output = document.getElementById("appearance-font-size-value");
  if (output) output.textContent = DESKTOP_FONT_LABELS[name];
  if (persist) storeAppearanceValue(APPEARANCE_FONT_KEY, name);
}

function applyReducedMotionChoice(enabled, persist = false) {
  const on = enabled === true || enabled === "true" || enabled === "on" || enabled === "1";
  if (on) document.documentElement.dataset.reducedMotion = "true";
  else document.documentElement.removeAttribute("data-reduced-motion");
  const box = document.getElementById("appearance-reduced-motion");
  if (box) box.checked = on;
  if (persist) storeAppearanceValue(APPEARANCE_MOTION_KEY, on ? "true" : "false");
}

function initAppearance() {
  const storedTheme = storedAppearanceValue(APPEARANCE_THEME_KEY);
  applyThemeChoice(DESKTOP_THEMES.includes(storedTheme) ? storedTheme : "dark", false);
  const storedFont = storedAppearanceValue(APPEARANCE_FONT_KEY);
  const currentFont = DESKTOP_FONT_SIZES.includes(storedFont)
    ? storedFont
    : (document.documentElement.dataset.fontSize || "default");
  applyFontSizeChoice(currentFont, false);
  const storedMotion = storedAppearanceValue(APPEARANCE_MOTION_KEY);
  const reducedAttr = document.documentElement.dataset.reducedMotion;
  const reducedOn = storedMotion === "true" || storedMotion === "on" || storedMotion === "1" || reducedAttr === "true";
  applyReducedMotionChoice(reducedOn, false);
  document.querySelectorAll('input[name="desktop-theme"]').forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) applyThemeChoice(input.value, true);
    });
  });
  const range = document.getElementById("appearance-font-size");
  if (range) {
    const onRange = () => applyFontSizeChoice(Number(range.value), true);
    range.addEventListener("input", onRange);
    range.addEventListener("change", onRange);
  }
  const box = document.getElementById("appearance-reduced-motion");
  if (box) {
    box.addEventListener("change", () => applyReducedMotionChoice(box.checked, true));
  }
}

const dom = {};

const DOM_IDS = {
  settingsToggle: "settings-toggle",
  settingsPanel: "settings-panel",
  backendChip: "backend-chip",
  backendMode: "backend-mode",
  backendChipUrl: "backend-chip-url",
  settingsForm: "settings-form",
  settingsPaneDesktop: "settings-pane-desktop",
  desktopMinimizeTray: "desktop-minimize-tray",
  desktopTrayStatus: "desktop-tray-status",
  desktopQuickShortcut: "desktop-quick-shortcut",
  desktopQuickShortcutSave: "desktop-quick-shortcut-save",
  desktopQuickShortcutReset: "desktop-quick-shortcut-reset",
  desktopQuickShortcutStatus: "desktop-quick-shortcut-status",
  desktopQuickOpen: "desktop-quick-open",
  offlineBanner: "offline-banner",
  offlineRetry: "offline-retry",
  offlineWorkLocal: "offline-work-local",
  backendUrl: "backend-url",
  backendFallbackUrl: "backend-fallback-url",
  settingsReset: "settings-reset",
  settingsTest: "settings-test",
  settingsStatus: "settings-status",
  settingsPaneConnection: "settings-pane-connection",
  settingsPaneAppearance: "settings-pane-appearance",
  settingsPanePersona: "settings-pane-persona",
  settingsPaneProviders: "settings-pane-providers",
  settingsPaneRouting: "settings-pane-routing",
  settingsPaneOnboarding: "settings-pane-onboarding",
  settingsPaneAbout: "settings-pane-about",
  settingsPaneSkills: "settings-pane-skills",
  settingsPanePrompts: "settings-pane-prompts",
  settingsPanePrivacy: "settings-pane-privacy",
  backupExportPassphrase: "backup-export-passphrase",
  backupExportConfirm: "backup-export-confirm",
  backupIncludeSensitive: "backup-include-sensitive",
  backupExportBtn: "backup-export-btn",
  backupRestoreFile: "backup-restore-file",
  backupRestoreChoose: "backup-restore-choose",
  backupRestoreFileName: "backup-restore-file-name",
  backupRestorePassphrase: "backup-restore-passphrase",
  backupModeMerge: "backup-mode-merge",
  backupModeReplace: "backup-mode-replace",
  backupRestoreBtn: "backup-restore-btn",
  backupStatus: "backup-status",
  settingsPromptsSummary: "settings-prompts-summary",
  settingsOpenPrompts: "settings-open-prompts",
  settingsPromptsStatus: "settings-prompts-status",
  aboutCurrentVersion: "about-current-version",
  aboutCheckUpdates: "about-check-updates",
  aboutUpdateStatus: "about-update-status",
  systemDiagnostics: "system-diagnostics",
  systemDiagnosticsRefresh: "system-diagnostics-refresh",
  systemClearCache: "system-clear-cache",
  systemResetConnection: "system-reset-connection",
  systemOpenAppdata: "system-open-appdata",
  systemCopyReport: "system-copy-report",
  systemActionStatus: "system-action-status",
  diagVersion: "diag-version",
  diagVersionState: "diag-version-state",
  diagVersionValue: "diag-version-value",
  diagVersionDetail: "diag-version-detail",
  diagAppdata: "diag-appdata",
  diagAppdataState: "diag-appdata-state",
  diagAppdataValue: "diag-appdata-value",
  diagAppdataDetail: "diag-appdata-detail",
  diagOpenscad: "diag-openscad",
  diagOpenscadState: "diag-openscad-state",
  diagOpenscadValue: "diag-openscad-value",
  diagOpenscadDetail: "diag-openscad-detail",
  diagPptx: "diag-pptx",
  diagPptxState: "diag-pptx-state",
  diagPptxValue: "diag-pptx-value",
  diagPptxDetail: "diag-pptx-detail",
  diagBackend: "diag-backend",
  diagBackendState: "diag-backend-state",
  diagBackendValue: "diag-backend-value",
  diagBackendDetail: "diag-backend-detail",
  diagProviders: "diag-providers",
  diagProvidersState: "diag-providers-state",
  diagProvidersValue: "diag-providers-value",
  diagProvidersDetail: "diag-providers-detail",
  diagProvidersList: "diag-providers-list",
  updateToast: "update-toast",
  updateCurrentVersion: "update-current-version",
  updateNewVersion: "update-new-version",
  updateToastNotes: "update-toast-notes",
  updateProgress: "update-progress",
  updateProgressTrack: "update-progress-track",
  updateProgressFill: "update-progress-fill",
  updateProgressLabel: "update-progress-label",
  updateToastStatus: "update-toast-status",
  updateLater: "update-later",
  updateInstall: "update-install",
  settingsPluginSummary: "settings-plugin-summary",
  settingsSkillsMeta: "settings-skills-meta",
  settingsSkillsStatus: "settings-skills-status",
  settingsSkillsList: "settings-skills-list",
  settingsAddSkill: "settings-add-skill",
  settingsMcpMeta: "settings-mcp-meta",
  settingsMcpStatus: "settings-mcp-status",
  settingsMcpList: "settings-mcp-list",
  settingsAddMcp: "settings-add-mcp",
  settingsHostRefresh: "settings-host-refresh",
  settingsHostStatus: "settings-host-status",
  settingsHostSkills: "settings-host-skills",
  settingsHostMcp: "settings-host-mcp",
  settingsBackendBanner: "settings-backend-banner",
  settingsBackendMessage: "settings-backend-message",
  settingsBackendUrl: "settings-backend-url",
  settingsBackendRetry: "settings-backend-retry",
  settingsBackendStatus: "settings-backend-status",
  onboardingBackendBanner: "onboarding-backend-banner",
  onboardingBackendMessage: "onboarding-backend-message",
  onboardingBackendUrl: "onboarding-backend-url",
  onboardingBackendRetry: "onboarding-backend-retry",
  onboardingBackendStatus: "onboarding-backend-status",
  onboardingHostRefresh: "onboarding-host-refresh",
  onboardingHostStatus: "onboarding-host-status",
  onboardingHostSkills: "onboarding-host-skills",
  onboardingHostMcp: "onboarding-host-mcp",
  routingTable: "routing-table",
  routingStatus: "routing-status",
  routingReset: "routing-reset",
  intentRules: "intent-rules",
  intentStatus: "intent-status",
  intentReset: "intent-reset",
  routingStats: "routing-stats",
  statsStatus: "stats-status",
  statsReset: "stats-reset",
  settingsOnboarding: "settings-onboarding",
  tabChat: "tab-chat",
  chatGreeting: "chat-greeting",
  chatLede: "chat-lede",
  chatThread: "chat-thread",
  chatLiveStatus: "chat-live-status",
  chatEmpty: "chat-empty",
  chatEmptyTitle: "chat-empty-title",
  chatEmptyDesc: "chat-empty-desc",
  chatForm: "chat-form",
  chatAttachments: "chat-attachments",
  chatInput: "chat-input",
  chatPrompts: "chat-prompts",
  desktopSlashMenu: "desktop-slash-menu",
  promptLibraryModal: "prompt-library-modal",
  promptModalClose: "prompt-modal-close",
  promptSearch: "prompt-search",
  promptCategoryFilter: "prompt-category-filter",
  promptNew: "prompt-new",
  promptImport: "prompt-import",
  promptExport: "prompt-export",
  promptImportFile: "prompt-import-file",
  promptEditor: "prompt-editor",
  promptEditorMode: "prompt-editor-mode",
  promptEditorBuiltin: "prompt-editor-builtin",
  promptTitleInput: "prompt-title-input",
  promptCategoryInput: "prompt-category-input",
  promptCategoryOptions: "prompt-category-options",
  promptBodyInput: "prompt-body-input",
  promptEditorVars: "prompt-editor-vars",
  promptSave: "prompt-save",
  promptCancel: "prompt-cancel",
  promptStatus: "prompt-status",
  promptList: "prompt-list",
  promptFillModal: "prompt-fill-modal",
  promptFillTitle: "prompt-fill-title",
  promptFillClose: "prompt-fill-close",
  promptFillForm: "prompt-fill-form",
  promptFillNote: "prompt-fill-note",
  promptFillFields: "prompt-fill-fields",
  promptFillStatus: "prompt-fill-status",
  promptFillCancel: "prompt-fill-cancel",
  promptFillInsert: "prompt-fill-insert",
  chatPaste: "chat-paste",
  chatPasteStatus: "chat-paste-status",
  chatSend: "chat-send",
  chatStatus: "chat-status",
  projectList: "project-list",
  projectRail: "project-rail",
  projectRailNote: "project-rail-note",
  projectChatList: "project-chat-list",
  projectNew: "project-new",
  chatNew: "chat-new",
  projectContextBar: "project-context-bar",
  projectComposerContext: "project-composer-context",
  projectEdit: "project-edit",
  chatSpaceEyebrow: "chat-space-eyebrow",
  projectModal: "project-modal",
  projectModalTitle: "project-modal-title",
  projectModalClose: "project-modal-close",
  projectForm: "project-form",
  projectName: "project-name",
  projectIconGrid: "project-icon-grid",
  projectInstructions: "project-instructions",
  projectModel: "project-model",
  projectSkill: "project-skill",
  projectAddRefs: "project-add-refs",
  projectRefInput: "project-ref-input",
  projectRefList: "project-ref-list",
  projectStatus: "project-status",
  projectCancel: "project-cancel",
  projectSave: "project-save",
  projectDelete: "project-delete",
  projectDeleteBox: "project-delete-box",
  projectDeleteName: "project-delete-name",
  projectDeleteCancel: "project-delete-cancel",
  projectDeleteConfirm: "project-delete-confirm",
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
  onboardingMcpMeta: "onboarding-mcp-meta",
  onboardingMcpStatus: "onboarding-mcp-status",
  onboardingMcp: "onboarding-mcp",
  onboardingAddMcp: "onboarding-add-mcp",
  onboardingSkip: "onboarding-skip",
  onboardingBack: "onboarding-back",
  onboardingNext: "onboarding-next",
  onboardingFinish: "onboarding-finish",
  shortcutsModal: "shortcuts-modal",
  shortcutsModalClose: "shortcuts-modal-close",
  skillModal: "skill-modal",
  skillModalTitle: "skill-modal-title",
  skillModalEyebrow: "skill-modal-eyebrow",
  skillModalClose: "skill-modal-close",
  skillLinkUrl: "skill-link-url",
  skillLinkName: "skill-link-name",
  skillLinkOverwrite: "skill-link-overwrite",
  skillLinkFetch: "skill-link-fetch",
  skillLinkStatus: "skill-link-status",
  skillUploadPick: "skill-upload-pick",
  skillUploadStatus: "skill-upload-status",
  skillUploadName: "skill-upload-name",
  skillUploadPreview: "skill-upload-preview",
  skillUploadSave: "skill-upload-save",
  skillUploadOverwrite: "skill-upload-overwrite",
  skillUploadError: "skill-upload-error",
  skillPasteName: "skill-paste-name",
  skillPasteContent: "skill-paste-content",
  skillPasteOverwrite: "skill-paste-overwrite",
  skillPasteSave: "skill-paste-save",
  skillPasteStatus: "skill-paste-status",
  mcpModal: "mcp-modal",
  mcpModalTitle: "mcp-modal-title",
  mcpModalClose: "mcp-modal-close",
  mcpFormName: "mcp-form-name",
  mcpFormSource: "mcp-form-source",
  mcpFormDescription: "mcp-form-description",
  mcpFormArgs: "mcp-form-args",
  mcpFormHeaders: "mcp-form-headers",
  mcpFormEnabled: "mcp-form-enabled",
  mcpFormTest: "mcp-form-test",
  mcpFormSave: "mcp-form-save",
  mcpFormStatus: "mcp-form-status",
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
  pptxTheme: "pptx-theme",
  pptxOutline: "pptx-outline",
  pptxSubmit: "pptx-submit",
  pptxStatus: "pptx-status",
  pptxResult: "pptx-result",
  pptxModeNote: "pptx-mode-note",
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
  modelHostBtn: "model-host-btn",
  modelScad: "model-scad",
  modelScadMeta: "model-scad-meta",
  modelPreviewBtn: "model-preview-btn",
  modelCompileBtn: "model-compile-btn",
  modelCancelBtn: "model-cancel-btn",
  modelLocalStatus: "model-local-status",
  modelViewer: "model-viewer",
  modelViewerStage: "model-viewer-stage",
  modelViewerReset: "model-viewer-reset",
  modelViewerWire: "model-viewer-wire",
  modelViewerMaterial: "model-viewer-material",
  modelViewerMeta: "model-viewer-meta",
  modelChecker: "model-checker",
  modelLocalResult: "model-local-result",
  modelStatus: "model-status",
  modelResult: "model-result",
  localToast: "local-toast",
  localToastText: "local-toast-text",
  localToastOpen: "local-toast-open",
  localToastClose: "local-toast-close",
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

function loadBackendUrls() {
  try {
    const primary = normalizeBackendUrl(localStorage.getItem(STORAGE_KEY)) || DEFAULT_BACKEND_URL;
    const fallback = normalizeBackendUrl(localStorage.getItem(FALLBACK_STORAGE_KEY)) || "";
    return { primary, fallback };
  } catch {
    return { primary: DEFAULT_BACKEND_URL, fallback: "" };
  }
}

function persistBackendUrls(primary, fallback) {
  try {
    localStorage.setItem(STORAGE_KEY, primary);
    if (fallback) localStorage.setItem(FALLBACK_STORAGE_KEY, fallback);
    else localStorage.removeItem(FALLBACK_STORAGE_KEY);
  } catch {
    /* Keep the URLs in memory when storage is blocked. */
  }
}

function loadBackendUrl() {
  return loadBackendUrls().primary;
}

function persistBackendUrl(url) {
  try {
    localStorage.setItem(STORAGE_KEY, url);
  } catch {
    /* Keep the URL in memory when storage is blocked. */
  }
}

function backendModeLabel(mode) {
  if (mode === "home") return "HOME LAN";
  if (mode === "tailscale") return "TAILSCALE";
  if (mode === "local") return "LOCAL ONLY";
  return "OFFLINE";
}

function isHostConnected() {
  return state.connection.mode === "home" || state.connection.mode === "tailscale";
}

function syncTrayConnectionStatus(online) {
  if (!isTauriRuntime()) return;
  invoke("desktop_set_tray_status", { status: online ? "connected" : "offline" }).catch(() => {
    /* Tray is only available in the desktop shell. */
  });
}

function showOfflineBanner() {
  if (dom.offlineBanner) dom.offlineBanner.hidden = false;
}

function hideOfflineBanner() {
  if (dom.offlineBanner) dom.offlineBanner.hidden = true;
}

function updateConnectionUI(mode, activeUrl) {
  state.connection.mode = mode;
  const shown = mode === "checking" ? "offline" : mode;
  const label = backendModeLabel(mode);
  const connected = mode === "home" || mode === "tailscale";
  if (dom.backendMode) {
    dom.backendMode.textContent = label;
    dom.backendMode.dataset.mode = shown;
  }
  if (dom.backendChip) {
    dom.backendChip.dataset.mode = shown;
    dom.backendChip.dataset.state = connected ? "ok" : mode === "checking" || mode === "local" ? "idle" : "error";
    dom.backendChip.title =
      mode === "home"
        ? `Home LAN: ${activeUrl || state.connection.primaryUrl}`
        : mode === "tailscale"
          ? `Away / Tailscale: ${activeUrl || state.connection.fallbackUrl}`
          : mode === "local"
            ? "Local only: no host configured. Local STL, PPTX, skills, and cached chat work offline. Click to check the host."
            : mode === "checking"
              ? "Checking host connection…"
              : "Offline · Host unreachable. Click to retry.";
    dom.backendChip.setAttribute(
      "aria-label",
      mode === "home"
        ? `Connected via Home LAN at ${activeUrl || state.connection.primaryUrl}`
        : mode === "tailscale"
          ? `Connected via Tailscale at ${activeUrl || state.connection.fallbackUrl}`
          : mode === "local"
            ? "Local only, no host configured. Click to check the host."
            : mode === "checking"
              ? "Checking host connection"
              : "Host offline. Click to retry.",
    );
  }
  if (dom.backendChipUrl) {
    dom.backendChipUrl.textContent =
      mode === "checking"
        ? "Checking host…"
        : mode === "offline"
          ? "Host unreachable"
          : mode === "local"
            ? "Local tools ready"
            : activeUrl || state.backendUrl;
  }
  if (dom.rewriteBackendEcho) {
    dom.rewriteBackendEcho.textContent =
      activeUrl || (mode === "local" ? "Local only" : mode === "offline" ? "Offline" : state.backendUrl);
  }
  if (dom.pptxModeNote) {
    dom.pptxModeNote.textContent = connected
      ? "Connected to a host: Proxima can ask its AI for a richer outline, then builds the .pptx locally with PptxGenJS."
      : "Works offline with a local outline. When a host is connected, its AI can supply a richer structured outline.";
  }
  if (dom.modelHostBtn) dom.modelHostBtn.hidden = !connected;
  syncTrayConnectionStatus(connected);
  if (connected) {
    state.connection.localMode = false;
    state.connection.offlineDismissed = false;
    hideOfflineBanner();
  } else if (mode === "local") {
    state.connection.localMode = false;
    hideOfflineBanner();
  } else if (mode === "offline") {
    if (!state.connection.localMode && !state.connection.offlineDismissed) showOfflineBanner();
  }
  renderSystemDiagnostics();
}
function setBackendHealth(health) {
  if (!dom.backendChip) return;
  if (state.connection.mode === "offline" && health !== "ok") {
    dom.backendChip.dataset.state = "error";
    return;
  }
  if (state.connection.mode === "local" && health !== "ok") {
    dom.backendChip.dataset.state = "idle";
    return;
  }
  dom.backendChip.dataset.state = health;
  if (health === "ok") syncTrayConnectionStatus(true);
}

function setActiveBackendUrl(url, mode) {
  const changed = url !== state.backendUrl;
  state.backendUrl = url;
  dom.backendUrl.value = state.connection.primaryUrl;
  if (dom.backendFallbackUrl) dom.backendFallbackUrl.value = state.connection.fallbackUrl;
  if (dom.onboardingBackendUrl && document.activeElement !== dom.onboardingBackendUrl) dom.onboardingBackendUrl.value = url;
  if (dom.settingsBackendUrl && document.activeElement !== dom.settingsBackendUrl) dom.settingsBackendUrl.value = url;
  if (changed) {
    state.providers = null;
    state.providersLoaded = false;
    state.providerMessages = {};
    state.wizardMessages = {};
    state.hostLoaded = false;
    state.hostSkills = [];
    state.hostMcp = [];
    state.hostError = "";
    if (dom.providersList) dom.providersList.replaceChildren();
    if (dom.providerRouting) dom.providerRouting.replaceChildren();
    if (dom.providersStatus) {
      dom.providersStatus.hidden = true;
      delete dom.providersStatus.dataset.state;
    }
  }
  updateConnectionUI(mode, url);
}

function applyBackendUrls(primary, fallback) {
  state.connection.primaryUrl = primary;
  state.connection.fallbackUrl = fallback || "";
  state.connection.localMode = false;
  state.connection.offlineDismissed = false;
  dom.backendUrl.value = primary;
  if (dom.backendFallbackUrl) dom.backendFallbackUrl.value = fallback || "";
  if (dom.onboardingBackendUrl) dom.onboardingBackendUrl.value = primary;
  if (dom.settingsBackendUrl) dom.settingsBackendUrl.value = primary;
  setActiveBackendUrl(primary, "checking");
  if (dom.backendChipUrl) dom.backendChipUrl.textContent = "Checking host…";
  if (dom.rewriteBackendEcho) dom.rewriteBackendEcho.textContent = primary;
}

function applyBackendUrl(url) {
  applyBackendUrls(url, state.connection.fallbackUrl);
}

function setBannerStatus(node, text, kind = "info") {
  if (!node) return;
  setStatus(node, text, kind);
}

function showBackendBanner(message) {
  state.backendBannerMessage = String(message || "Cannot reach the backend.");
  for (const [banner, textNode, input, statusNode] of [
    [dom.onboardingBackendBanner, dom.onboardingBackendMessage, dom.onboardingBackendUrl, dom.onboardingBackendStatus],
    [dom.settingsBackendBanner, dom.settingsBackendMessage, dom.settingsBackendUrl, dom.settingsBackendStatus],
  ]) {
    if (!banner) continue;
    banner.hidden = false;
    if (textNode) textNode.textContent = state.backendBannerMessage;
    if (input && document.activeElement !== input) input.value = state.backendUrl;
    if (statusNode) statusNode.hidden = true;
  }
}

function hideBackendBanner() {
  state.backendBannerMessage = "";
  for (const [banner, statusNode] of [
    [dom.onboardingBackendBanner, dom.onboardingBackendStatus],
    [dom.settingsBackendBanner, dom.settingsBackendStatus],
  ]) {
    if (banner) banner.hidden = true;
    if (statusNode) statusNode.hidden = true;
  }
}

function offlineError() {
  return new Error(
    `${OFFLINE_MESSAGE}. Local STL, PPTX, skills, and cached chat still work${state.connection.mode === "local" ? " in LOCAL ONLY mode" : ""}.`,
  );
}

function desktopFetch(url, options) {
  // Tauri uses the scoped Rust HTTP plugin; browser previews use native fetch.
  return isTauriRuntime() ? httpFetch(url, options) : fetch(url, options);
}

async function probeBackendForTest(url, timeoutMs = BACKEND_PROBE_TIMEOUT_MS) {
  const startedAt = typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
  const elapsed = () => {
    const now = typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
    return Math.max(1, Math.round(now - startedAt));
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const request = (path) =>
    desktopFetch(`${url}${path}`, {
      method: "GET",
      cache: "no-store",
      headers: { "X-Proxima-Mode": "desktop" },
      signal: controller.signal,
    });
  try {
    let healthStatus = 0;
    try {
      const healthResponse = await request("/api/health");
      healthStatus = healthResponse.status;
      if (healthResponse.ok) {
        const health = await readJsonSafe(healthResponse);
        if (health && (health.service === "proxima" || health.status === "ok")) {
          const version = typeof health.version === "string" && health.version ? ` v${health.version}` : "";
          return { ok: true, url, label: `Proxima${version}`, version, status: healthResponse.status, latency: elapsed() };
        }
      }
    } catch {
      if (controller.signal.aborted) return { ok: false, url, label: "", status: 0, version: "", latency: null };
    }
    // Older backends only serve the PWA manifest; keep them working.
    if (healthStatus === 404 || healthStatus === 0) {
      try {
        const manifestResponse = await request("/manifest.json");
        if (manifestResponse.ok) {
          const manifest = await readJsonSafe(manifestResponse);
          if (manifest && typeof manifest.name === "string" && manifest.name.trim()) {
            return {
              ok: true,
              url,
              label: manifest.name.trim().split("—")[0].trim() || "Proxima backend",
              version: "",
              status: healthStatus,
              latency: elapsed(),
            };
          }
        }
      } catch {
        /* fall through as unreachable */
      }
    }
    return { ok: false, url, label: "", version: "", status: healthStatus, latency: null };
  } finally {
    clearTimeout(timer);
  }
}

async function resolveBackendConnection(options = {}) {
  if (state.connection.pendingProbe) return state.connection.pendingProbe;
  const primary = state.connection.primaryUrl || DEFAULT_BACKEND_URL;
  const fallback = state.connection.fallbackUrl || "";
  if (options.manual) {
    state.connection.localMode = false;
    state.connection.offlineDismissed = false;
  }
  state.connection.checking = true;
  const run = (async () => {
    const record = (report, mode) => {
      const connected = mode === "home" || mode === "tailscale";
      state.connection.latencyMs =
        connected && report && Number.isFinite(report.latency) ? Math.max(1, Math.round(report.latency)) : null;
      state.connection.backendVersion = connected && report ? String(report.version || "").trim().replace(/^v/i, "") : "";
      state.connection.checkedAt = Date.now();
      state.connection.probeFailed = false;
    };
    let report = await probeBackendForTest(primary, BACKEND_PROBE_TIMEOUT_MS);
    if (report.ok) {
      record(report, "home");
      setActiveBackendUrl(primary, "home");
      hideBackendBanner();
      return { ok: true, url: primary, mode: "home", version: report.version, latency: state.connection.latencyMs };
    }
    if (fallback && fallback !== primary) {
      report = await probeBackendForTest(fallback, BACKEND_PROBE_TIMEOUT_MS);
      if (report.ok) {
        record(report, "tailscale");
        setActiveBackendUrl(fallback, "tailscale");
        hideBackendBanner();
        return { ok: true, url: fallback, mode: "tailscale", version: report.version, latency: state.connection.latencyMs };
      }
    }
    const defaultOnly = options.startup === true && !fallback && primary === DEFAULT_BACKEND_URL;
    if (defaultOnly) {
      record(null, "local");
      state.connection.localMode = false;
      state.connection.offlineDismissed = false;
      setActiveBackendUrl(primary, "local");
      hideOfflineBanner();
      syncTrayConnectionStatus(false);
      return { ok: false, url: primary, mode: "local", version: "", latency: null };
    }
    record(null, "offline");
    if (options.showBanner !== false) state.connection.localMode = false;
    state.connection.offlineDismissed = false;
    setActiveBackendUrl(primary, "offline");
    if (options.showBanner !== false) showOfflineBanner();
    if (options.manual && dom.settingsStatus) {
      setStatus(dom.settingsStatus, `${OFFLINE_MESSAGE}. Local tools still work. Check the host, Wi-Fi, or Tailscale, then press Retry.`, "warn");
    }
    return { ok: false, url: primary, mode: "offline", version: "", latency: null };
  })();
  state.connection.pendingProbe = run;
  try {
    return await run;
  } finally {
    state.connection.pendingProbe = null;
    state.connection.checking = false;
    renderSystemDiagnostics();
  }
}
async function retryBackendFromBanner(rawUrl, statusNode, button) {
  const checked = validateBackendUrl(rawUrl);
  if (!checked.ok) {
    setBannerStatus(statusNode, checked.message, "error");
    return false;
  }
  const url = checked.url;
  if (button) setActionBusy(button, true, "Retrying…");
  setBannerStatus(statusNode, `Checking ${url}…`, "loading");
  let report;
  try {
    report = await probeBackendForTest(url, 6500);
  } finally {
    if (button) setActionBusy(button, false);
  }
  if (!report.ok) {
    const message = report.status
      ? `The server at ${url} answered HTTP ${report.status}. Check that it is Proxima on port 8000.`
      : `Cannot reach ${url}. Check the LAN IP, Tailscale, and that the host runs ./start.sh.`;
    showBackendBanner(message);
    setBannerStatus(statusNode, message, "error");
    return false;
  }
  if (!saveBackendUrl(url)) {
    setBannerStatus(statusNode, `That is not a valid URL. Use the form ${BACKEND_EXAMPLE}.`, "error");
    return false;
  }
  state.backendUrl = url;
  updateConnectionUI(url === state.connection.fallbackUrl && url !== state.connection.primaryUrl ? "tailscale" : "home", url);
  hideBackendBanner();
  hideOfflineBanner();
  setBackendHealth("ok");
  const success = `Connected to ${report.label || "Proxima"} at ${url}.`;
  setBannerStatus(statusNode, success, "ok");
  if (dom.settingsStatus) setStatus(dom.settingsStatus, success, "ok");
  await refreshAfterBackendChange();
  return true;
}

async function refreshAfterBackendChange() {
  await Promise.allSettled([loadProviders(true), loadHostLibrary(true)]);
  loadRouting(true).catch(() => {});
}

function saveBackendUrl(url, fallback) {
  const clean = normalizeBackendUrl(url);
  if (!clean) return false;
  const fallbackValue = fallback === undefined ? state.connection.fallbackUrl : fallback;
  const rawFallback = String(fallbackValue || "").trim();
  const cleanFallback = rawFallback ? normalizeBackendUrl(rawFallback) : "";
  if (rawFallback && !cleanFallback) return false;
  state.connection.primaryUrl = clean;
  state.connection.fallbackUrl = cleanFallback || "";
  persistBackendUrls(clean, cleanFallback || "");
  applyBackendUrls(clean, cleanFallback || "");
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

async function rawFetch(url, path, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = { "X-Proxima-Mode": "desktop", ...(options.headers || {}) };
  try {
    const response = await desktopFetch(`${url}${path}`, { ...options, headers, signal: controller.signal });
    return { response, error: null, timedOut: false };
  } catch (error) {
    return { response: null, error, timedOut: controller.signal.aborted };
  } finally {
    clearTimeout(timer);
  }
}

async function apiFetch(path, options = {}, timeoutMs = 420000) {
  if (state.connection.mode === "offline" || state.connection.mode === "local") {
    if (state.connection.mode === "offline" && !state.connection.localMode && !state.connection.offlineDismissed) showOfflineBanner();
    throw offlineError();
  }
  const failedUrl = state.backendUrl;
  let result = await rawFetch(failedUrl, path, options, timeoutMs);
  if (!result.response && (result.timedOut || result.error)) {
    const recovered = await resolveBackendConnection({ showBanner: true });
    if (recovered.ok && (recovered.url !== failedUrl || !result.timedOut)) {
      result = await rawFetch(state.backendUrl, path, options, timeoutMs);
    } else if (!recovered.ok) {
      throw offlineError();
    }
  }
  if (!result.response) {
    if (result.timedOut) {
      throw new Error(`The backend at ${state.backendUrl} took too long to answer. Check the host and try again.`);
    }
    if (state.connection.mode !== "offline") {
      state.connection.offlineDismissed = false;
      state.connection.localMode = false;
      updateConnectionUI("offline", state.backendUrl);
    }
    if (!state.connection.localMode && !state.connection.offlineDismissed) showOfflineBanner();
    throw offlineError();
  }
  const response = result.response;
  setBackendHealth("ok");
  hideBackendBanner();
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new Error(`The backend answered HTTP ${response.status}${detail ? `: ${detail}` : "."}`);
  }
  return response;
}

async function testConnection() {
  if (state.testing) return;
  const primaryCheck = validateBackendUrl(dom.backendUrl.value);
  if (!primaryCheck.ok) {
    setStatus(dom.settingsStatus, primaryCheck.message, "error");
    dom.backendUrl.focus();
    return;
  }
  let fallbackUrl = "";
  if (dom.backendFallbackUrl && dom.backendFallbackUrl.value.trim()) {
    const fallbackCheck = validateBackendUrl(dom.backendFallbackUrl.value);
    if (!fallbackCheck.ok) {
      setStatus(dom.settingsStatus, `Fallback URL: ${fallbackCheck.message}`, "error");
      dom.backendFallbackUrl.focus();
      return;
    }
    fallbackUrl = fallbackCheck.url;
  }
  state.testing = true;
  dom.settingsTest.disabled = true;
  setStatus(
    dom.settingsStatus,
    `Testing ${primaryCheck.url}${fallbackUrl ? ` and fallback ${fallbackUrl}` : ""}…`,
    "loading",
  );
  try {
    const primary = await probeBackendForTest(primaryCheck.url, BACKEND_PROBE_TIMEOUT_MS);
    let fallback = null;
    if (!primary.ok && fallbackUrl) fallback = await probeBackendForTest(fallbackUrl, BACKEND_PROBE_TIMEOUT_MS);
    const active = primary.ok ? primary : fallback && fallback.ok ? fallback : null;
    if (!active) {
      setStatus(
        dom.settingsStatus,
        `${OFFLINE_MESSAGE}. Neither URL answered as Proxima. Check the host, Wi-Fi, or Tailscale, then try again.`,
        "warn",
      );
      return;
    }
    const mode = primary.ok ? "home" : "tailscale";
    const role = mode === "home" ? "Home LAN" : "Away / Tailscale";
    const saved = primaryCheck.url === state.connection.primaryUrl && fallbackUrl === state.connection.fallbackUrl;
    const suffix = saved ? "" : " Press Save URLs to use these addresses.";
    const fallbackNote =
      mode === "home" && fallbackUrl
        ? fallback && fallback.ok
          ? " Fallback is reachable too."
          : " Fallback did not answer."
        : "";
    setStatus(
      dom.settingsStatus,
      `Connected to ${active.label || "Proxima"} at ${active.url} (${role}).${fallbackNote}${suffix}`,
      "ok",
    );
    if (saved) setBackendHealth("ok");
  } finally {
    state.testing = false;
    dom.settingsTest.disabled = false;
  }
}

/* ---- Settings and tabs --------------------------------------------------- */


/* ---- Private local AppData store (skills, MCP, sessions) ----------------- */

const FALLBACK_APPDATA_KEY = "proxima.desktop.appdata.v1";

function isTauriRuntime() {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

function fallbackStoreRead() {
  try {
    const parsed = JSON.parse(localStorage.getItem(FALLBACK_APPDATA_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function fallbackStoreWrite(store) {
  try {
    localStorage.setItem(FALLBACK_APPDATA_KEY, JSON.stringify(store));
  } catch {
    /* Keep data in memory when browser storage is blocked. */
  }
}

function assertLocalRelativePath(relPath) {
  const value = String(relPath ?? "");
  if (!value || value.length > 400) throw new Error("Invalid local AppData path.");
  if (value.startsWith("/") || value.includes("\\") || value.includes("\0") || /^[A-Za-z]:/.test(value)) {
    throw new Error("Local AppData paths must be relative.");
  }
  const parts = value.split("/");
  for (const part of parts) {
    if (!part) throw new Error("Local AppData paths cannot contain empty segments.");
    let decoded = part;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      throw new Error("Local AppData paths contain an invalid encoded segment.");
    }
    if (decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\\") || decoded.includes("\0")) {
      throw new Error("Local AppData paths cannot escape the Proxima folder.");
    }
  }
  if (parts[0] !== LOCAL_ROOT) throw new Error("Local AppData paths must stay inside proxima/.");
  return parts.join("/");
}

function localSkillDir(name) {
  const skillName = String(name ?? "");
  if (!SKILL_NAME_RE.test(skillName)) throw new Error("Use lowercase letters, digits, and hyphens for the skill name (max 64 characters).");
  return assertLocalRelativePath(`${LOCAL_SKILLS_DIR}/${skillName}`);
}

function localSkillFile(name) {
  return assertLocalRelativePath(`${localSkillDir(name)}/SKILL.md`);
}

function localMcpFilePath() {
  return assertLocalRelativePath(LOCAL_MCP_FILE);
}

function localParentPath(relPath) {
  const parts = assertLocalRelativePath(relPath).split("/");
  return parts.slice(0, -1).join("/");
}

async function appDataExists(relPath) {
  const path = assertLocalRelativePath(relPath);
  if (isTauriRuntime()) {
    return await exists(path, { baseDir: BaseDirectory.AppData });
  }
  const store = fallbackStoreRead();
  if (Object.prototype.hasOwnProperty.call(store, path)) return true;
  const prefix = `${path}/`;
  return Object.keys(store).some((key) => key.startsWith(prefix));
}

async function appDataMkdir(relPath) {
  const path = assertLocalRelativePath(relPath);
  if (isTauriRuntime()) {
    await mkdir(path, { baseDir: BaseDirectory.AppData, recursive: true });
  }
}

async function appDataReadText(relPath) {
  const path = assertLocalRelativePath(relPath);
  if (isTauriRuntime()) {
    try {
      if (!(await exists(path, { baseDir: BaseDirectory.AppData }))) return null;
      return await readTextFile(path, { baseDir: BaseDirectory.AppData });
    } catch {
      return null;
    }
  }
  const store = fallbackStoreRead();
  return typeof store[path] === "string" ? store[path] : null;
}

async function appDataWriteText(relPath, text) {
  const path = assertLocalRelativePath(relPath);
  if (isTauriRuntime()) {
    const parent = localParentPath(path);
    if (parent) await appDataMkdir(parent);
    await writeTextFile(path, String(text), { baseDir: BaseDirectory.AppData });
    return;
  }
  const store = fallbackStoreRead();
  store[path] = String(text);
  fallbackStoreWrite(store);
}

async function appDataRemove(relPath, recursive = true) {
  const path = assertLocalRelativePath(relPath);
  if (isTauriRuntime()) {
    if (await exists(path, { baseDir: BaseDirectory.AppData })) {
      await remove(path, { baseDir: BaseDirectory.AppData, recursive });
    }
    return;
  }
  const store = fallbackStoreRead();
  const prefix = `${path}/`;
  for (const key of Object.keys(store)) {
    if (key === path || key.startsWith(prefix)) delete store[key];
  }
  fallbackStoreWrite(store);
}

async function appDataList(relPath) {
  const path = assertLocalRelativePath(relPath);
  if (isTauriRuntime()) {
    if (!(await exists(path, { baseDir: BaseDirectory.AppData }))) return [];
    const entries = await readDir(path, { baseDir: BaseDirectory.AppData });
    return entries.map((entry) => ({
      name: String(entry.name || ""),
      isDirectory: Boolean(entry.isDirectory),
      isFile: Boolean(entry.isFile),
    }));
  }
  const store = fallbackStoreRead();
  const prefix = `${path}/`;
  const names = new Map();
  for (const key of Object.keys(store)) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length).split("/");
    if (!rest[0]) continue;
    if (rest.length === 1) names.set(rest[0], false);
    else if (!names.has(rest[0])) names.set(rest[0], true);
  }
  return [...names.entries()].map(([name, isDir]) => ({ name, isDirectory: isDir, isFile: !isDir }));
}

function utf8Size(text) {
  return new TextEncoder().encode(String(text)).length;
}

function parseSkillFrontMatter(content) {
  const match = /^---\s*\n([\s\S]*?)\n---/.exec(String(content || ""));
  if (!match) return {};
  const result = {};
  match[1].split(/\r?\n/).forEach((line) => {
    const item = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim());
    if (!item) return;
    result[item[1].toLowerCase()] = item[2].trim().replace(/^["']|["']$/g, "");
  });
  return result;
}

function skillDescriptionFromContent(content) {
  const front = parseSkillFrontMatter(content);
  if (front.description) return front.description.slice(0, 200);
  const body = String(content || "").replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, "");
  const lines = body.split(/\r?\n/).map((line) => line.trim());
  const paragraph = lines.find((line) => line && !line.startsWith("#") && !line.startsWith("```"));
  return paragraph ? paragraph.replace(/[*_`>#-]/g, "").slice(0, 200) : "No description yet.";
}

function slugifySkillName(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
}

function inferLocalSkillName(content, explicit) {
  if (explicit && String(explicit).trim()) {
    const raw = String(explicit).trim().toLowerCase();
    if (!SKILL_NAME_RE.test(raw)) throw new Error("Use lowercase letters, digits, and hyphens for the skill name (max 64 characters).");
    return raw;
  }
  const front = parseSkillFrontMatter(content);
  const fromFront = slugifySkillName(front.name || "");
  if (fromFront && SKILL_NAME_RE.test(fromFront)) return fromFront;
  const heading = /^#\s+(.+)$/m.exec(String(content || ""));
  const fromHeading = slugifySkillName(heading ? heading[1] : String(content || "").slice(0, 200));
  if (fromHeading && SKILL_NAME_RE.test(fromHeading)) return fromHeading;
  throw new Error("Add a skill name using lowercase letters, digits, and hyphens.");
}

function validateLocalSkillContent(content) {
  const raw = String(content ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!raw) throw new Error("Paste or upload a SKILL.md file with instructions.");
  if (utf8Size(raw) > MAX_LOCAL_SKILL_BYTES) throw new Error("SKILL.md must be under 512 KB.");
  if (raw.includes("\0")) throw new Error("SKILL.md contains binary data.");
  const head = raw.slice(0, 300).trim().toLowerCase();
  if (head.startsWith("<!doctype html") || head.startsWith("<html")) {
    throw new Error("That file looks like a web page, not a raw SKILL.md file.");
  }
  return `${raw}\n`;
}

async function readLocalSkillMeta() {
  const raw = await appDataReadText(LOCAL_SKILL_META_FILE);
  if (!raw) return { disabledSkills: [] };
  try {
    const data = JSON.parse(raw);
    const disabled = Array.isArray(data && data.disabledSkills)
      ? data.disabledSkills.filter((name) => typeof name === "string" && SKILL_NAME_RE.test(name))
      : [];
    return { disabledSkills: [...new Set(disabled)] };
  } catch {
    return { disabledSkills: [] };
  }
}

async function loadLocalSkills() {
  try {
    await appDataMkdir(LOCAL_SKILLS_DIR);
    const entries = await appDataList(LOCAL_SKILLS_DIR);
    const meta = await readLocalSkillMeta();
    const disabled = new Set(meta.disabledSkills);
    const skills = [];
    for (const entry of entries) {
      const name = String(entry.name || "");
      if (!SKILL_NAME_RE.test(name)) continue;
      if (entry.isFile) continue;
      const content = await appDataReadText(localSkillFile(name));
      if (content == null) continue;
      const normalized = content.replace(/\r\n/g, "\n").trim();
      if (!normalized) continue;
      skills.push({
        name,
        description: skillDescriptionFromContent(normalized),
        content: normalized,
        enabled: !disabled.has(name),
        path: localSkillFile(name),
        size: utf8Size(normalized),
      });
    }
    skills.sort((a, b) => a.name.localeCompare(b.name));
    state.localSkills = skills.slice(0, MAX_LOCAL_SKILLS);
  } catch (error) {
    state.localSkills = [];
    setPluginMessage("skills", null, `Could not read private skills from AppData. ${errorText(error)}`, "error");
  }
  state.localPluginsLoaded = true;
  renderLocalPlugins();
  syncFirstRunChecklist();
}

async function writeLocalSkillMeta(disabledSkills) {
  const clean = [...new Set(disabledSkills.filter((name) => SKILL_NAME_RE.test(name)))].slice(0, MAX_LOCAL_SKILLS);
  await appDataWriteText(LOCAL_SKILL_META_FILE, `${JSON.stringify({ disabledSkills: clean }, null, 2)}\n`);
}

async function saveLocalSkill({ name: explicitName, content, overwrite = false }) {
  const body = validateLocalSkillContent(content);
  const skillName = inferLocalSkillName(body, explicitName);
  const folder = localSkillDir(skillName);
  const file = localSkillFile(skillName);
  const existsAlready = state.localSkills.some((item) => item.name === skillName) || (await appDataExists(file));
  if (existsAlready && !overwrite) {
    throw new Error(`Skill '${skillName}' already exists on this device. Enable overwrite or edit the existing skill.`);
  }
  if (!existsAlready && state.localSkills.length >= MAX_LOCAL_SKILLS) {
    throw new Error(`Keep up to ${MAX_LOCAL_SKILLS} local skills on this device.`);
  }
  await appDataMkdir(folder);
  await appDataWriteText(file, body);
  const meta = await readLocalSkillMeta();
  await writeLocalSkillMeta(meta.disabledSkills.filter((item) => item !== skillName));
  const skill = {
    name: skillName,
    description: skillDescriptionFromContent(body),
    content: body.trim(),
    enabled: true,
    path: file,
    size: utf8Size(body),
  };
  const remaining = state.localSkills.filter((item) => item.name !== skillName);
  remaining.push(skill);
  remaining.sort((a, b) => a.name.localeCompare(b.name));
  state.localSkills = remaining;
  renderLocalPlugins();
  markFirstRunChecklistStep("skill");
  return skill;
}

async function toggleLocalSkill(name) {
  const skill = state.localSkills.find((item) => item.name === name);
  if (!skill) return;
  skill.enabled = !skill.enabled;
  const meta = await readLocalSkillMeta();
  const nextDisabled = new Set(meta.disabledSkills);
  if (skill.enabled) nextDisabled.delete(name);
  else nextDisabled.add(name);
  try {
    await writeLocalSkillMeta([...nextDisabled]);
    setPluginMessage("skills", null, `Skill ${name} ${skill.enabled ? "on" : "off"} for this device only.`, "ok");
  } catch (error) {
    skill.enabled = !skill.enabled;
    setPluginMessage("skills", null, errorText(error), "error");
  }
  renderLocalPlugins();
}

async function deleteLocalSkill(name) {
  if (!SKILL_NAME_RE.test(name)) return;
  try {
    await appDataRemove(localSkillDir(name));
    const meta = await readLocalSkillMeta();
    await writeLocalSkillMeta(meta.disabledSkills.filter((item) => item !== name));
    state.localSkills = state.localSkills.filter((item) => item.name !== name);
    setPluginMessage("skills", null, `Removed ${name} from this device. The host was not changed.`, "ok");
  } catch (error) {
    setPluginMessage("skills", null, errorText(error), "error");
  }
  renderLocalPlugins();
}

function localSkillsForChat() {
  return state.localSkills
    .filter((skill) => skill.enabled && skill.content)
    .slice(0, 12)
    .map((skill) => ({ name: skill.name, content: skill.content.slice(0, MAX_CHAT_LOCAL_SKILL_CHARS) }));
}

/* ---- Safe links, local skill download, and MCP helpers ------------------- */

function isBlockedHost(host) {
  const lowered = String(host || "").toLowerCase().replace(/\.$/, "");
  if (!lowered) return true;
  if (lowered === "localhost" || lowered === "localhost.localdomain" || lowered.endsWith(".local") || lowered.endsWith(".internal")) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lowered)) {
    const parts = lowered.split(".").map(Number);
    if (parts.some((part) => part > 255)) return true;
    const [a, b] = parts;
    return (
      a === 0 || a === 10 || a === 127 || a === 169 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  if (lowered.includes(":")) {
    return lowered === "::1" || lowered === "::" || lowered.startsWith("fc") || lowered.startsWith("fd") || lowered.startsWith("fe80");
  }
  return !lowered.includes(".");
}

function safeUrlSegments(pathname) {
  const raw = String(pathname || "");
  if (raw.includes("\\") || raw.includes("\0")) throw new Error("The link path contains forbidden characters.");
  let parts = raw.split("/");
  if (parts[0] === "") parts.shift();
  const segments = [];
  for (const part of parts) {
    if (!part) continue;
    let decoded;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      throw new Error("The link has an invalid encoded path.");
    }
    if (!decoded || decoded === "." || decoded === "..") throw new Error("The link path contains a traversal segment.");
    if (decoded.includes("/") || decoded.includes("\\") || decoded.includes("\0")) {
      throw new Error("The link path contains an encoded separator.");
    }
    if (/[\u0000-\u001f\u007f]/.test(decoded)) throw new Error("The link path contains control characters.");
    segments.push(decoded);
  }
  if (!segments.length) throw new Error("The link needs a file path.");
  return segments;
}

function validGithubName(value) {
  return /^[A-Za-z0-9_.-]{1,100}$/.test(value) && !value.startsWith(".") && !value.endsWith(".") && !value.includes("..");
}

function validGithubRef(value) {
  return /^[A-Za-z0-9._/-]{1,200}$/.test(value) && !value.startsWith("/") && !value.endsWith("/") &&
    !value.split("/").some((part) => !part || part === "." || part === "..");
}

function rawGithubUrl(owner, repo, ref, pathParts) {
  if (!validGithubName(owner) || !validGithubName(repo)) throw new Error("The GitHub owner or repository name is not valid.");
  if (!validGithubRef(ref)) throw new Error("The GitHub branch or tag name is not valid.");
  if (!pathParts.length || pathParts.some((part) => !part || part === "." || part === "..")) {
    throw new Error("The GitHub file path is not valid.");
  }
  const rawParts = [...ref.split("/"), ...pathParts];
  return `https://raw.githubusercontent.com/${owner}/${repo}/${rawParts.map(encodeURIComponent).join("/")}`;
}

function normalizeSkillSourceUrl(raw) {
  const text = String(raw ?? "").trim();
  if (!text) throw new Error("Paste a link to a SKILL.md file.");
  if (text.length > 1000) throw new Error("That link is too long.");
  if (/[\u0000-\u001f\u007f]/.test(text)) throw new Error("Remove control characters from the link.");
  if (text.includes("\\") || /%(?:2f|5c)/i.test(text) || /(?:^|\/)(?:\.{2}|%2e%2e|%2e\.|\.%2e)(?:\/|$)/i.test(text)) {
    throw new Error("The link contains a path traversal attempt.");
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) throw new Error("Use a full https:// link.");
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error("That is not a valid link.");
  }
  if (parsed.protocol !== "https:") throw new Error("Use an https:// link. Plain http:// links are not allowed.");
  if (parsed.username || parsed.password) throw new Error("Remove usernames and passwords from the link.");
  if (parsed.search || parsed.hash) throw new Error("Remove the ?query and #fragment parts from the link.");
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) throw new Error("The link needs a host name.");
  if (parsed.port && parsed.port !== "443") throw new Error("Use the standard HTTPS port.");
  if (isBlockedHost(host)) throw new Error("Use a public https:// host, not a local or private address.");
  const segments = safeUrlSegments(parsed.pathname);
  if (host === "github.com" || host === "www.github.com") {
    if (segments.length < 2) throw new Error("Use a GitHub repository, blob, or tree link.");
    const [owner, repo] = segments;
    if (segments.length === 2) return rawGithubUrl(owner, repo, "HEAD", ["SKILL.md"]);
    if (segments.length >= 4 && segments[2] === "blob") {
      const ref = segments[3];
      const path = segments.slice(4);
      if (!path.length || !/\.(md|markdown)$/i.test(path[path.length - 1])) {
        throw new Error("The GitHub link must point to a Markdown SKILL.md file.");
      }
      return rawGithubUrl(owner, repo, ref, path);
    }
    if (segments.length >= 4 && segments[2] === "tree") {
      return rawGithubUrl(owner, repo, segments[3], [...segments.slice(4), "SKILL.md"]);
    }
    throw new Error("Use a GitHub blob, tree, or repository link.");
  }
  if (!/\.(md|markdown)$/i.test(segments[segments.length - 1])) {
    throw new Error("The link must point directly to a raw SKILL.md or .md file.");
  }
  return `https://${host}/${segments.map(encodeURIComponent).join("/")}`;
}

async function readCappedResponse(response, maxBytes) {
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          /* Ignore stream cancel errors. */
        }
        throw new Error("SKILL.md must be under 512 KB.");
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }
  const buffer = new Uint8Array(await response.arrayBuffer());
  if (buffer.byteLength > maxBytes) throw new Error("SKILL.md must be under 512 KB.");
  return buffer;
}

async function fetchSkillFromLink(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    let response;
    try {
      response = await desktopFetch(url, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "text/markdown, text/plain;q=0.9, */*;q=0.1" },
        signal: controller.signal,
      });
    } catch {
      throw new Error(controller.signal.aborted ? "The link took too long to answer." : "Could not download that link. Check the URL and connection.");
    }
    if (!response.ok) throw new Error(`The server answered HTTP ${response.status}.`);
    const finalUrl = String(response.url || url || "").trim();
    if (finalUrl && finalUrl !== url) {
      try {
        normalizeSkillSourceUrl(finalUrl);
      } catch {
        throw new Error("The link redirected to an unsafe or unsupported address.");
      }
    }
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("text/html")) throw new Error("That link returned a web page, not a raw SKILL.md file.");
    const declared = response.headers.get("content-length");
    if (declared && Number(declared) > MAX_LOCAL_SKILL_BYTES) throw new Error("SKILL.md must be under 512 KB.");
    const buffer = await readCappedResponse(response, MAX_LOCAL_SKILL_BYTES);
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch {
      throw new Error("SKILL.md must be UTF-8 text.");
    }
    return validateLocalSkillContent(text);
  } finally {
    clearTimeout(timer);
  }
}

function parseMcpHeaders(raw) {
  const text = String(raw || "").trim();
  if (!text) return {};
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length > MAX_LOCAL_MCP_HEADERS) throw new Error(`Use up to ${MAX_LOCAL_MCP_HEADERS} custom headers.`);
  const headers = {};
  for (const line of lines) {
    const index = line.indexOf(":");
    if (index <= 0) throw new Error("Write each custom header as Key: Value on its own line.");
    const name = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim();
    if (!HEADER_NAME_RE.test(name)) throw new Error(`Header name '${name}' is not valid.`);
    if (value.length > 1000) throw new Error("Each header value must be under 1000 characters.");
    if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error("Remove control characters from header values.");
    if (Object.prototype.hasOwnProperty.call(headers, name)) throw new Error(`Duplicate header '${name}'.`);
    headers[name] = value;
  }
  return headers;
}

function formatMcpHeaders(headers) {
  if (!headers || typeof headers !== "object") return "";
  return Object.entries(headers).map(([key, value]) => `${key}: ${value}`).join("\n");
}

function validateMcpArgs(args) {
  if (!Array.isArray(args)) throw new Error("Args must be a list.");
  if (args.length > MAX_LOCAL_MCP_ARGS) throw new Error(`Use ${MAX_LOCAL_MCP_ARGS} args or fewer.`);
  return args.map((item) => {
    const text = String(item);
    if (!text || text.length > 240) throw new Error("Each arg must be under 240 characters.");
    if (/[\u0000-\u001f\u007f]/.test(text)) throw new Error("Remove control characters from the args.");
    return text;
  });
}

function mcpPackageNameOnly(ref) {
  const raw = String(ref || "");
  if (raw.startsWith("@")) {
    const slash = raw.indexOf("/");
    if (slash < 0) return raw;
    const rest = raw.slice(slash + 1);
    const at = rest.indexOf("@");
    return `@${raw.slice(1, slash)}/${at >= 0 ? rest.slice(0, at) : rest}`;
  }
  const at = raw.indexOf("@");
  return at > 0 ? raw.slice(0, at) : raw;
}

function parseMcpSource(source, argsRaw = "", headersRaw = "") {
  const raw = String(source ?? "").trim();
  if (!raw) throw new Error("Add a remote MCP server URL or a GitHub/npm package link.");
  if (raw.length > 700) throw new Error("That source is too long.");
  if (/[\u0000-\u001f\u007f]/.test(raw)) throw new Error("Remove control characters from the source.");
  const extraArgs = validateMcpArgs(parseArgsLine(argsRaw));
  const headers = parseMcpHeaders(headersRaw);
  const hasHeaders = Object.keys(headers).length > 0;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error("That is not a valid URL.");
    }
    if (parsed.username || parsed.password) throw new Error("Remove usernames and passwords from the URL.");
    if (parsed.hash) throw new Error("Remove the #fragment from the URL.");
    const localHttp = parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname.toLowerCase());
    if (parsed.protocol !== "https:" && !localHttp) {
      throw new Error("Use an https:// MCP URL. http:// is allowed only for localhost.");
    }
    const segments = safeUrlSegments(parsed.pathname);
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (host === "github.com" || host === "www.github.com") {
      if (segments.length !== 2 || !validGithubName(segments[0]) || !validGithubName(segments[1])) {
        throw new Error("Use a GitHub repository link such as https://github.com/owner/repo.");
      }
      if (hasHeaders) throw new Error("Custom headers apply only to remote URL plugins.");
      return {
        command: "npx",
        url: null,
        args: ["-y", `github:${segments[0]}/${segments[1]}`, ...extraArgs],
        headers: {},
        kind: "github",
        repo: `${segments[0]}/${segments[1]}`,
        packageName: null,
      };
    }
    if (host === "npmjs.com" || host === "www.npmjs.com") {
      if (segments[0] !== "package" || segments.length < 2) throw new Error("Use an npm package link such as https://www.npmjs.com/package/@scope/name.");
      const pkg = segments.slice(1).join("/");
      if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(pkg)) throw new Error("That npm package name is not valid.");
      if (hasHeaders) throw new Error("Custom headers apply only to remote URL plugins.");
      return {
        command: "npx",
        url: null,
        args: ["-y", pkg, ...extraArgs],
        headers: {},
        kind: "npm",
        repo: null,
        packageName: pkg,
      };
    }
    if (extraArgs.length) throw new Error("Custom args apply to package or command plugins, not remote URLs.");
    const cleanUrl = `${parsed.protocol}//${parsed.host}/${segments.map(encodeURIComponent).join("/")}${parsed.search}`;
    return { command: null, url: cleanUrl, args: [], headers, kind: "url", repo: null, packageName: null };
  }
  if (hasHeaders) throw new Error("Custom headers apply only to remote URL plugins.");
  if (/^npx(?:\s|$)/.test(raw)) {
    const inline = parseArgsLine(raw.slice(3));
    const args = validateMcpArgs([...inline, ...extraArgs]);
    if (!args.length) throw new Error("Add an npm package after npx, or use the args field.");
    return { command: "npx", url: null, args, headers: {}, kind: "package", repo: null, packageName: null };
  }
  if (NPM_PACKAGE_RE.test(raw)) {
    return {
      command: "npx",
      url: null,
      args: ["-y", raw, ...extraArgs],
      headers: {},
      kind: "npm",
      repo: null,
      packageName: mcpPackageNameOnly(raw),
    };
  }
  if (COMMAND_RE.test(raw) && !raw.includes("..")) {
    return { command: raw, url: null, args: extraArgs, headers: {}, kind: "command", repo: null, packageName: null };
  }
  throw new Error("Use an https:// MCP URL, GitHub/npm package link, npm package name, or npx package.");
}

function deriveMcpName(parsed, source) {
  let candidate = "";
  if (parsed.url) {
    try {
      const parsedUrl = new URL(parsed.url);
      candidate = parsedUrl.hostname.replace(/^www\./, "").split(".").slice(0, 2).join("-");
    } catch {
      candidate = "";
    }
  } else if (parsed.kind === "github" && parsed.repo) {
    candidate = parsed.repo.split("/")[1] || "";
  } else if (parsed.packageName) {
    candidate = parsed.packageName.split("/").pop() || "";
  } else if (parsed.command) {
    candidate = String(source || parsed.command).replace(/^npx\s+/, "").split(/\s+/)[0] || "mcp";
  }
  const clean = String(candidate).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "").slice(0, 48);
  return clean && MCP_NAME_RE.test(clean) ? clean : "mcp-plugin";
}

async function testMcpConnection(parsed) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    if (parsed.kind === "url") {
      const headers = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...parsed.headers,
      };
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "proxima-desktop", version: APP_VERSION_FALLBACK },
        },
      });
      let response;
      try {
        response = await desktopFetch(parsed.url, { method: "POST", headers, body, signal: controller.signal });
      } catch {
        throw new Error(controller.signal.aborted ? "No answer within 8 seconds." : "Cannot reach that MCP URL.");
      }
      if (response.status === 405 || response.status === 404) {
        try {
          const fallback = await desktopFetch(parsed.url, {
            method: "GET",
            cache: "no-store",
            headers: { Accept: "text/event-stream", ...parsed.headers },
            signal: controller.signal,
          });
          if (fallback.ok) return { ok: true, message: `Reachable (HTTP ${fallback.status}).` };
          return { ok: false, message: `The MCP server answered HTTP ${fallback.status}.` };
        } catch {
          throw new Error(controller.signal.aborted ? "No answer within 8 seconds." : "Cannot reach that MCP URL.");
        }
      }
      if (response.ok || [202, 400, 406].includes(response.status)) {
        return { ok: true, message: `Server answered HTTP ${response.status}.` };
      }
      return { ok: false, message: `The MCP server answered HTTP ${response.status}.` };
    }
    if (parsed.kind === "npm" && parsed.packageName) {
      let response;
      try {
        response = await desktopFetch(`https://registry.npmjs.org/${encodeURIComponent(parsed.packageName)}/latest`, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
      } catch {
        throw new Error(controller.signal.aborted ? "The npm registry took too long to answer." : "Cannot reach the npm registry.");
      }
      if (!response.ok) return { ok: false, message: `The npm registry answered HTTP ${response.status}.` };
      const meta = await readJsonSafe(response);
      return { ok: true, message: `npm package ${parsed.packageName}${meta && meta.version ? ` ${meta.version}` : ""} found.` };
    }
    if (parsed.kind === "github" && parsed.repo) {
      let response;
      try {
        response = await desktopFetch(`https://api.github.com/repos/${parsed.repo}`, {
          method: "GET",
          cache: "no-store",
          headers: { Accept: "application/vnd.github+json" },
          signal: controller.signal,
        });
      } catch {
        throw new Error(controller.signal.aborted ? "GitHub took too long to answer." : "Cannot reach GitHub.");
      }
      if (!response.ok) return { ok: false, message: `GitHub answered HTTP ${response.status} for ${parsed.repo}.` };
      return { ok: true, message: `GitHub repository ${parsed.repo} found.` };
    }
    return { ok: true, message: `Command plugin is ready to save: ${parsed.command}.` };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeLocalMcpPlugin(name, entry) {
  const headers = {};
  if (entry && entry.headers && typeof entry.headers === "object" && !Array.isArray(entry.headers)) {
    for (const [key, value] of Object.entries(entry.headers)) {
      if (HEADER_NAME_RE.test(key) && typeof value === "string") headers[key] = value;
    }
  }
  const args = Array.isArray(entry && entry.args) ? entry.args.map((item) => String(item)).slice(0, MAX_LOCAL_MCP_ARGS) : [];
  return {
    name,
    command: entry && entry.command ? String(entry.command) : null,
    url: entry && entry.url ? String(entry.url) : null,
    args,
    headers,
    enabled: !(entry && entry.enabled === false),
    description: entry && entry.description ? String(entry.description).slice(0, 200) : null,
  };
}

async function loadLocalMcp() {
  try {
    const raw = await appDataReadText(localMcpFilePath());
    if (!raw) {
      state.localMcp = [];
    } else {
      let doc;
      try {
        doc = JSON.parse(raw);
      } catch {
        throw new Error("Local mcp.json is not valid JSON.");
      }
      const servers = doc && typeof doc === "object" && doc.mcpServers && typeof doc.mcpServers === "object" ? doc.mcpServers : {};
      const plugins = [];
      for (const [name, entry] of Object.entries(servers)) {
        if (!MCP_NAME_RE.test(name) || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        plugins.push(normalizeLocalMcpPlugin(name, entry));
      }
      plugins.sort((a, b) => a.name.localeCompare(b.name));
      state.localMcp = plugins.slice(0, MAX_LOCAL_MCP);
    }
  } catch (error) {
    state.localMcp = [];
    setPluginMessage("mcp", null, `Could not read private MCP plugins from AppData. ${errorText(error)}`, "error");
  }
  renderLocalPlugins();
}

async function writeLocalMcpDoc() {
  const servers = {};
  for (const plugin of state.localMcp) {
    if (!MCP_NAME_RE.test(plugin.name)) continue;
    const entry = { enabled: Boolean(plugin.enabled) };
    if (plugin.command) {
      entry.command = plugin.command;
      entry.args = Array.isArray(plugin.args) ? plugin.args : [];
    } else if (plugin.url) {
      entry.url = plugin.url;
      if (plugin.headers && Object.keys(plugin.headers).length) entry.headers = plugin.headers;
    } else {
      continue;
    }
    if (plugin.description) entry.description = plugin.description;
    servers[plugin.name] = entry;
  }
  await appDataWriteText(localMcpFilePath(), `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`);
}

async function saveLocalMcpPlugin(plugin, overwrite = false) {
  const name = String(plugin.name || "").trim();
  if (!MCP_NAME_RE.test(name)) {
    throw new Error("Use letters, digits, dots, underscores, or hyphens for the plugin name (max 48 characters).");
  }
  const existing = state.localMcp.some((item) => item.name === name);
  if (existing && !overwrite) {
    throw new Error(`MCP plugin '${name}' already exists on this device. Edit it or choose another name.`);
  }
  if (!existing && state.localMcp.length >= MAX_LOCAL_MCP) {
    throw new Error(`Keep up to ${MAX_LOCAL_MCP} local MCP plugins on this device.`);
  }
  const clean = normalizeLocalMcpPlugin(name, plugin);
  if (!clean.command && !clean.url) throw new Error("Add a remote URL or a package/command link.");
  const next = state.localMcp.filter((item) => item.name !== name);
  next.push(clean);
  next.sort((a, b) => a.name.localeCompare(b.name));
  state.localMcp = next;
  await writeLocalMcpDoc();
  renderLocalPlugins();
  return clean;
}

async function toggleLocalMcp(name) {
  const plugin = state.localMcp.find((item) => item.name === name);
  if (!plugin) return;
  plugin.enabled = !plugin.enabled;
  try {
    await writeLocalMcpDoc();
    setPluginMessage("mcp", null, `MCP plugin ${name} ${plugin.enabled ? "on" : "off"} for this device only.`, "ok");
  } catch (error) {
    plugin.enabled = !plugin.enabled;
    setPluginMessage("mcp", null, errorText(error), "error");
  }
  renderLocalPlugins();
}

async function deleteLocalMcp(name) {
  if (!MCP_NAME_RE.test(name)) return;
  state.localMcp = state.localMcp.filter((item) => item.name !== name);
  try {
    await writeLocalMcpDoc();
    setPluginMessage("mcp", null, `Removed ${name} from this device. The host was not changed.`, "ok");
  } catch (error) {
    setPluginMessage("mcp", null, errorText(error), "error");
  }
  renderLocalPlugins();
}

function mcpSummaryText(plugin) {
  if (plugin.url) {
    const count = plugin.headers && typeof plugin.headers === "object" ? Object.keys(plugin.headers).length : 0;
    return `${plugin.url}${count ? ` · ${count} custom header${count === 1 ? "" : "s"}` : ""}`;
  }
  const args = Array.isArray(plugin.args) ? plugin.args.join(" ") : "";
  return `${plugin.command || ""}${args ? ` ${args}` : ""}`.trim() || "configured server";
}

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
  if (!["local", "auto"].includes(option.kind) && option.available === false) return `${base} (not enabled)`;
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



/* ---- Settings: Smart Routing intent rules and local stats ----------------- */

function openSmartRoutingSettings() {
  if (!dom.settingsPanel || !dom.settingsToggle) return;
  dom.settingsPanel.hidden = false;
  dom.settingsToggle.setAttribute("aria-expanded", "true");
  activateSettingsTab("routing");
  if (dom.settingsPaneRouting && typeof dom.settingsPaneRouting.scrollIntoView === "function") {
    dom.settingsPaneRouting.scrollIntoView({ block: "start", behavior: "smooth" });
  }
}

function formatRoutingDuration(ms) {
  const value = Math.max(0, Number(ms) || 0);
  if (value < 1000) return `${Math.round(value)} ms`;
  const seconds = value / 1000;
  return `${seconds >= 10 ? seconds.toFixed(1) : seconds.toFixed(2)} s`;
}

function setIntentCardBusy(intentId, busy) {
  if (!dom.intentRules) return;
  const card = dom.intentRules.querySelector(`.intent-card[data-intent="${intentId}"]`);
  if (!card) return;
  card.querySelectorAll("input, select, button").forEach((node) => {
    if (busy) {
      node.dataset.wasDisabled = node.disabled ? "1" : "0";
      node.disabled = true;
    } else {
      const wasDisabled = node.dataset.wasDisabled === "1";
      node.disabled = wasDisabled;
      delete node.dataset.wasDisabled;
    }
  });
}

async function persistIntentRule(intentId, update, okMessage) {
  const body = {};
  if (update.reset) body.reset = true;
  if (update.keywords !== undefined) body.keywords = update.keywords;
  if (update.target !== undefined) body.target = update.target;
  setIntentCardBusy(intentId, true);
  setStatus(dom.intentStatus, "Saving Smart Routing rules…", "loading", { spinner: true });
  try {
    const response = await apiFetch(
      `/api/routing/intents/${encodeURIComponent(intentId)}`,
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
    renderIntentRules();
    renderRoutingStats();
    setStatus(dom.intentStatus, okMessage || "Smart Routing rules saved.", "ok");
  } catch (error) {
    setStatus(dom.intentStatus, `Could not save Smart Routing rules: ${errorText(error)}`, "error");
    await loadRouting(true, { keepStatus: true });
  }
}

async function resetAllIntentRules() {
  if (dom.intentReset) dom.intentReset.disabled = true;
  setStatus(dom.intentStatus, "Resetting intent rules…", "loading", { spinner: true });
  try {
    const response = await apiFetch(
      "/api/routing/intents/reset",
      { method: "POST", headers: { Accept: "application/json" } },
      20000,
    );
    state.routing = await response.json();
    state.routingLoaded = true;
    renderRoutingTable();
    renderIntentRules();
    renderRoutingStats();
    setStatus(dom.intentStatus, "Every intent is back on its default cue words and provider.", "ok");
  } catch (error) {
    setStatus(dom.intentStatus, `Could not reset intent rules: ${errorText(error)}`, "error");
    await loadRouting(true, { keepStatus: true });
  } finally {
    if (dom.intentReset) dom.intentReset.disabled = false;
  }
}

async function resetRoutingStats() {
  if (dom.statsReset) dom.statsReset.disabled = true;
  setStatus(dom.statsStatus, "Clearing local routing stats…", "loading", { spinner: true });
  try {
    const response = await apiFetch(
      "/api/routing/stats/reset",
      { method: "POST", headers: { Accept: "application/json" } },
      20000,
    );
    state.routing = await response.json();
    state.routingLoaded = true;
    renderRoutingTable();
    renderIntentRules();
    renderRoutingStats();
    setStatus(dom.statsStatus, "Local routing stats cleared. No data left this computer.", "ok");
  } catch (error) {
    setStatus(dom.statsStatus, `Could not clear routing stats: ${errorText(error)}`, "error");
    await loadRouting(true, { keepStatus: true });
  } finally {
    if (dom.statsReset) dom.statsReset.disabled = false;
  }
}

function buildIntentCard(intent) {
  const card = htmlEl("div", "intent-card");
  card.dataset.intent = intent.id;

  const head = htmlEl("div", "intent-head");
  const heading = htmlEl("div", "intent-heading");
  heading.appendChild(htmlEl("span", "route-badge", String(intent.label || intent.id).toUpperCase()));
  heading.appendChild(htmlEl("span", "intent-best", intent.best_for || ""));
  head.appendChild(heading);
  const reset = htmlEl("button", "intent-reset", "Reset");
  reset.type = "button";
  reset.title = `Reset ${intent.label} cue words and preferred provider`;
  reset.addEventListener("click", () =>
    persistIntentRule(intent.id, { reset: true }, `${intent.label} is back on its default rules.`),
  );
  head.appendChild(reset);
  card.appendChild(head);

  card.appendChild(htmlEl("p", "intent-desc", intent.description || ""));
  if (intent.route_note) card.appendChild(htmlEl("p", "intent-route-note", intent.route_note));

  const keywordsLabel = htmlEl("label", "route-field intent-keywords-field");
  keywordsLabel.appendChild(htmlEl("span", "route-field-label", "Cue words (comma separated)"));
  const keywordsInput = htmlEl("textarea", "intent-keywords");
  keywordsInput.rows = 2;
  keywordsInput.autocomplete = "off";
  keywordsInput.spellcheck = false;
  keywordsInput.value = Array.isArray(intent.keywords) ? intent.keywords.join(", ") : "";
  keywordsInput.placeholder = "Add words or phrases, one per comma";
  keywordsInput.setAttribute("aria-label", `${intent.label} cue words`);
  const savedKeywords = Array.isArray(intent.keywords) ? intent.keywords : [];
  const parseKeywords = () =>
    keywordsInput.value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  const keywordsChanged = () => {
    const next = parseKeywords();
    return (
      next.length !== savedKeywords.length ||
      next.some((item, index) => item.toLowerCase() !== String(savedKeywords[index] || "").toLowerCase())
    );
  };
  keywordsLabel.appendChild(keywordsInput);
  card.appendChild(keywordsLabel);

  const controls = htmlEl("div", "intent-controls");
  const targetLabel = htmlEl("label", "route-field intent-target-field");
  targetLabel.appendChild(htmlEl("span", "route-field-label", "Preferred provider"));
  const targetSelect = htmlEl("select", "route-select intent-target");
  targetSelect.setAttribute("aria-label", `${intent.label} preferred provider`);
  const options = Array.isArray(intent.target_options) ? intent.target_options : [];
  options.forEach((option) => {
    const node = document.createElement("option");
    node.value = option.id;
    node.textContent = routingOptionText(option);
    if (option.id === intent.target) node.selected = true;
    targetSelect.appendChild(node);
  });
  targetSelect.value = intent.target || "auto";
  targetSelect.addEventListener("change", () => {
    const chosen = options.find((option) => option.id === targetSelect.value);
    const chosenLabel = chosen ? chosen.label : targetSelect.value;
    const update = { target: targetSelect.value };
    const savePendingKeywords = keywordsChanged();
    if (savePendingKeywords) update.keywords = parseKeywords();
    const providerMessage =
      intent.id === "slides_docs" && targetSelect.value !== "auto"
        ? `Slides / Docs prefers ${chosenLabel} for document requests. Slide decks stay on the local deck builder.`
        : `${intent.label} prefers ${chosenLabel}.`;
    persistIntentRule(
      intent.id,
      update,
      savePendingKeywords ? `${providerMessage} Unsaved cue words were saved too.` : providerMessage,
    );
  });
  targetLabel.appendChild(targetSelect);
  controls.appendChild(targetLabel);

  const save = htmlEl("button", "btn btn-secondary btn-small intent-save", "Save words");
  save.type = "button";
  save.disabled = true;
  keywordsInput.addEventListener("input", () => {
    save.disabled = !keywordsChanged();
  });
  const commitKeywords = () => {
    if (save.disabled) return;
    const next = parseKeywords();
    persistIntentRule(
      intent.id,
      { keywords: next },
      `${intent.label} now matches ${next.length ? `${next.length} cue word${next.length === 1 ? "" : "s"}` : "no cue words"}.`,
    ).finally(() => {
      save.disabled = true;
    });
  };
  save.addEventListener("click", commitKeywords);
  keywordsInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (!save.disabled) commitKeywords();
    }
  });
  controls.appendChild(save);
  card.appendChild(controls);
  return card;
}

function renderIntentRules() {
  const wrap = dom.intentRules;
  if (!wrap) return;
  wrap.replaceChildren();
  const intents = state.routing && Array.isArray(state.routing.intents) ? state.routing.intents : [];
  if (!intents.length) {
    wrap.appendChild(htmlEl("p", "provider-empty", "No intent rules yet. Check the backend URL on the Connection tab."));
    return;
  }
  intents.forEach((intent) => wrap.appendChild(buildIntentCard(intent)));
}

function renderRoutingStats() {
  const wrap = dom.routingStats;
  if (!wrap) return;
  wrap.replaceChildren();
  const stats = state.routing && state.routing.stats && typeof state.routing.stats === "object" ? state.routing.stats : null;
  const models = stats && Array.isArray(stats.models) ? stats.models : [];
  if (!models.length) {
    wrap.appendChild(
      htmlEl(
        "p",
        "routing-stats-empty",
        "No routed replies yet. Send a chat message and its model usage and response time will appear here on this computer.",
      ),
    );
    return;
  }
  const summary = htmlEl("div", "routing-stats-summary");
  summary.appendChild(
    htmlEl(
      "span",
      "routing-stat-chip",
      `${Number(stats.total_requests || 0).toLocaleString("en-US")} routed repl${Number(stats.total_requests || 0) === 1 ? "y" : "ies"}`,
    ),
  );
  summary.appendChild(htmlEl("span", "routing-stat-chip", `Average ${formatRoutingDuration(stats.average_ms)}`));
  wrap.appendChild(summary);

  const table = htmlEl("div", "routing-stats-table");
  table.setAttribute("role", "table");
  table.setAttribute("aria-label", "Local routing stats per model");
  const header = htmlEl("div", "routing-stat-row routing-stat-head");
  header.setAttribute("role", "row");
  ["Model", "Uses", "Avg time"].forEach((label) => {
    const cell = htmlEl("span", "", label);
    cell.setAttribute("role", "columnheader");
    header.appendChild(cell);
  });
  table.appendChild(header);
  models.forEach((row) => {
    const line = htmlEl("div", "routing-stat-row");
    line.setAttribute("role", "row");
    const modelCell = htmlEl("span", "routing-stat-model", row.label || row.provider_label || row.provider || "Model");
    modelCell.title = row.model ? `${row.provider_label || row.provider} · ${row.model}` : row.provider_label || row.provider || "";
    modelCell.setAttribute("role", "cell");
    const countCell = htmlEl("span", "routing-stat-count", String(Number(row.count || 0)));
    countCell.setAttribute("role", "cell");
    const avgCell = htmlEl("span", "routing-stat-avg", formatRoutingDuration(row.average_ms));
    avgCell.title = `Total ${formatRoutingDuration(row.total_ms)}`;
    avgCell.setAttribute("role", "cell");
    line.append(modelCell, countCell, avgCell);
    table.appendChild(line);
  });
  wrap.appendChild(table);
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
    renderIntentRules();
    renderRoutingStats();
    if (!options.keepStatus) {
      setStatus(
        dom.routingStatus,
        "Changes save immediately on the backend machine. Ollama is always the final fallback. Routing stats stay local.",
        "info",
      );
      setStatus(
        dom.intentStatus,
        "Cue words refine open-ended prompts. A preferred provider overrides the worker chain for cloud intents; 3D / CAD stays local.",
        "info",
      );
      setStatus(dom.statsStatus, "Local only. Counts and average times stay in this computer's settings file.", "info");
    }
  } catch (error) {
    state.routing = null;
    state.routingLoaded = false;
    if (dom.routingTable) dom.routingTable.replaceChildren();
    if (dom.intentRules) dom.intentRules.replaceChildren();
    if (dom.routingStats) dom.routingStats.replaceChildren();
    if (!options.keepStatus) {
      const detail = `Routing table needs a reachable desktop-mode backend. ${errorText(error)}`;
      setStatus(dom.routingStatus, detail, "error");
      setStatus(dom.intentStatus, detail, "error");
      setStatus(dom.statsStatus, detail, "error");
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
    renderIntentRules();
    renderRoutingStats();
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

function defaultSession(key) {
  return { provider: key, status: "not_connected", connected: false, message: "", expires_at: null };
}

function providerLocalKey(providerId) {
  return LOCAL_PROVIDER_BY_ID[String(providerId || "").toLowerCase()] || null;
}

function providerIdForLocalKey(key) {
  if (key === "chatgpt") return "openai";
  return key;
}

function getProviderSession(key) {
  return state.providerSessions[key] || defaultSession(key);
}

function sessionFromResult(key, result) {
  const status = result && ["connected", "session_expired", "not_connected", "signing_in"].includes(result.status)
    ? result.status
    : result && result.connected
      ? "connected"
      : "not_connected";
  return {
    provider: key,
    status,
    connected: status === "connected",
    message: result && typeof result.message === "string" ? result.message : "",
    expires_at: result && result.expires_at ? String(result.expires_at) : null,
  };
}

function setProviderSession(key, result) {
  state.providerSessions[key] = sessionFromResult(key, result);
  return state.providerSessions[key];
}

function providerSessionLabel(status) {
  return SESSION_LABELS[status] || SESSION_LABELS.not_connected;
}

function setProviderLocalMessage(key, text, kind = "info") {
  state.providerLocalMessages[key] = text ? { text, kind } : null;
}

function providerLocalMessageNode(key) {
  const node = htmlEl("p", "inline-status provider-local-msg");
  const message = state.providerLocalMessages[key];
  if (message) setStatus(node, message.text, message.kind);
  else node.hidden = true;
  return node;
}

function localLoginProvider(key) {
  return LOCAL_LOGIN_PROVIDERS.find((item) => item.key === key) || null;
}

async function invokeLocal(command, args) {
  if (!isTauriRuntime()) {
    throw new Error("Local sign-in is available in the installed Proxima desktop app.");
  }
  return await invoke(command, args);
}

let providerSessionsPromise = null;

async function loadProviderSessions() {
  if (providerSessionsPromise) return providerSessionsPromise;
  providerSessionsPromise = (async () => {
    const sessions = {};
    for (const item of LOCAL_LOGIN_PROVIDERS) {
      if (!isTauriRuntime()) {
        sessions[item.key] = defaultSession(item.key);
        continue;
      }
      try {
        const result = await invoke("provider_session_status", { provider: item.key });
        sessions[item.key] = sessionFromResult(item.key, result);
      } catch {
        sessions[item.key] = defaultSession(item.key);
      }
    }
    state.providerSessions = sessions;
    state.providerSessionsLoaded = true;
    renderProviderSurfaces();
  })();
  try {
    return await providerSessionsPromise;
  } finally {
    providerSessionsPromise = null;
  }
}

function renderProviderSurfaces() {
  renderProviders();
  if (dom.onboarding && !dom.onboarding.hidden) renderWizardProviders();
  renderSystemDiagnostics();
  syncFirstRunChecklist();
}

async function startProviderSignIn(key) {
  const item = localLoginProvider(key);
  if (!item) return;
  setProviderLocalMessage(key, `Opening a local sign-in window for ${item.label} on this device…`, "loading");
  setProviderSession(key, { provider: key, status: "signing_in", connected: false, message: "" });
  renderProviderSurfaces();
  try {
    const result = await invokeLocal("provider_open_login", { provider: key });
    setProviderSession(key, result);
    setProviderLocalMessage(key, result.message || `Sign in to ${item.label} in the local window, then press Done.`, "info");
  } catch (error) {
    setProviderSession(key, defaultSession(key));
    setProviderLocalMessage(key, errorText(error), "error");
  }
  renderProviderSurfaces();
}

async function finishProviderSignIn(key) {
  try {
    const result = await invokeLocal("provider_finish_login", { provider: key });
    const session = setProviderSession(key, result);
    setProviderLocalMessage(
      key,
      result.message || (session.connected ? "Signed in locally. The session stays in AppData on this device." : "Sign-in is not complete yet."),
      session.connected ? "ok" : "error",
    );
  } catch (error) {
    setProviderLocalMessage(key, errorText(error), "error");
  }
  renderProviderSurfaces();
}

async function closeProviderSignIn(key) {
  try {
    const result = await invokeLocal("provider_close_login", { provider: key });
    const session = setProviderSession(key, result);
    if (!session.connected) setProviderLocalMessage(key, "Sign-in window closed. No local session was saved.", "info");
  } catch (error) {
    setProviderLocalMessage(key, errorText(error), "error");
  }
  renderProviderSurfaces();
}

async function signOutProvider(key) {
  try {
    const result = await invokeLocal("provider_sign_out", { provider: key });
    setProviderSession(key, result);
    setProviderLocalMessage(key, "Signed out on this device. Only this local session was removed.", "ok");
  } catch (error) {
    setProviderLocalMessage(key, errorText(error), "error");
  }
  renderProviderSurfaces();
}

async function testProviderLocal(key, button) {
  const session = getProviderSession(key);
  const providerId = providerIdForLocalKey(key);
  const entry = providerEntry(providerId);
  if (session.connected || session.status === "session_expired") {
    if (button) button.disabled = true;
    try {
      const result = await invokeLocal("provider_test_session", { provider: key });
      const next = setProviderSession(key, result);
      setProviderLocalMessage(
        key,
        result.message || (next.connected ? "Local session is ready on this device." : "No usable local session."),
        next.connected ? "ok" : "error",
      );
    } catch (error) {
      setProviderLocalMessage(key, errorText(error), "error");
    } finally {
      if (button) button.disabled = false;
    }
    renderProviderSurfaces();
    return;
  }
  if (entry && (entry.has_key || entry.enabled)) {
    if (button) button.disabled = true;
    setProviderLocalMessage(key, "Testing the backend API key connection…", "loading");
    renderProviderSurfaces();
    try {
      const response = await apiFetch(`/api/providers/${encodeURIComponent(providerId)}/test`, { method: "POST" }, 90000);
      const data = await response.json();
      if (data && data.config) {
        state.providers = data.config;
        state.providersLoaded = true;
      }
      setProviderLocalMessage(
        key,
        (data && data.message) || (data && data.ok ? "Connected." : "Connection failed."),
        data && data.ok ? "ok" : "error",
      );
    } catch (error) {
      setProviderLocalMessage(key, errorText(error), "error");
    } finally {
      if (button) button.disabled = false;
    }
    renderProviderSurfaces();
    return;
  }
  setProviderLocalMessage(key, "Sign in on this device first, or open Advanced to use an API key.", "info");
  renderProviderSurfaces();
}

function buildLocalAuthSection(providerKey, compact = false) {
  const item = localLoginProvider(providerKey);
  const session = getProviderSession(providerKey);
  const section = htmlEl("div", `provider-local${compact ? " provider-local-compact" : ""}`);
  section.dataset.provider = providerKey;
  section.dataset.status = session.status;

  const head = htmlEl("div", "provider-local-head");
  const copy = htmlEl("div", "provider-local-copy");
  copy.appendChild(htmlEl("span", "eyebrow", "On this device"));
  copy.appendChild(htmlEl("p", "provider-local-note", "Session stays in this computer's AppData. It never goes to the LAN host."));
  const badge = htmlEl("span", "session-badge", providerSessionLabel(session.status));
  badge.dataset.status = session.status;
  badge.setAttribute("role", "status");
  head.append(copy, badge);
  section.appendChild(head);

  const actions = htmlEl("div", "provider-local-actions");
  const signIn = htmlEl("button", "btn btn-primary btn-small provider-signin", "Sign In on This Device");
  signIn.type = "button";
  signIn.disabled = session.status === "signing_in";
  signIn.addEventListener("click", () => startProviderSignIn(providerKey));
  actions.appendChild(signIn);

  if (session.status === "signing_in") {
    const done = htmlEl("button", "btn btn-primary btn-small provider-done", "Done");
    done.type = "button";
    done.addEventListener("click", () => finishProviderSignIn(providerKey));
    const close = htmlEl("button", "btn btn-secondary btn-small provider-close", "Close");
    close.type = "button";
    close.addEventListener("click", () => closeProviderSignIn(providerKey));
    actions.append(done, close);
  }
  if (session.status !== "signing_in") {
    const test = htmlEl("button", "btn btn-secondary btn-small provider-test-local", "Test");
    test.type = "button";
    test.addEventListener("click", () => testProviderLocal(providerKey, test));
    const signOut = htmlEl("button", "btn btn-ghost btn-small provider-signout", "Sign Out");
    signOut.type = "button";
    signOut.addEventListener("click", () => signOutProvider(providerKey));
    actions.append(test, signOut);
  }
  section.appendChild(actions);
  if (item) {
    const meta = htmlEl("p", "provider-local-meta", `${item.label} login opens only in a local Proxima window.`);
    section.appendChild(meta);
  }
  section.appendChild(providerLocalMessageNode(providerKey));
  return section;
}

function buildProviderCard(entry) {
  const id = entry.id;
  const offline = Boolean(entry.__offline);
  const localKey = providerLocalKey(id);
  const card = htmlEl("article", "provider-card");
  card.dataset.provider = id;
  card.dataset.enabled = String(Boolean(entry.enabled));

  const head = htmlEl("div", "provider-head");
  const title = htmlEl("div", "provider-title");
  const dot = htmlEl("span", "provider-dot");
  dot.dataset.state = offline ? "off" : providerDotState(entry);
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
  enabled.disabled = offline;
  toggle.append(enabled, htmlEl("span", "", "Enabled"));
  head.append(title, toggle);
  card.appendChild(head);

  if (localKey) card.appendChild(buildLocalAuthSection(localKey));

  const advanced = htmlEl("details", "provider-advanced");
  const summary = htmlEl("summary", "provider-advanced-summary", "Advanced: Use API Key instead");
  advanced.appendChild(summary);
  const advancedBody = htmlEl("div", "provider-advanced-body");
  advanced.appendChild(advancedBody);
  card.appendChild(advanced);

  if (offline) {
    advancedBody.appendChild(
      htmlEl("p", "provider-note", "API key setup needs a reachable backend. Local sign-in above still works offline on this device."),
    );
    return card;
  }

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
  advancedBody.appendChild(grid);

  const actions = htmlEl("div", "provider-actions");
  const saveButton = htmlEl("button", "btn btn-primary btn-small", "Save API key settings");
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
  advancedBody.appendChild(actions);

  if (entry.note) advancedBody.appendChild(htmlEl("p", "provider-note", entry.note));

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

function offlineProviderEntries() {
  return WIZARD_PROVIDERS.map((item) => ({
    id: item.provider,
    label: item.label,
    description: item.fallback,
    enabled: false,
    auth_modes: ["api_key"],
    __offline: true,
  }));
}

function renderProviders() {
  renderRouting();
  const list = dom.providersList;
  if (!list) return;
  list.replaceChildren();
  const entries = state.providers && Array.isArray(state.providers.providers) ? state.providers.providers : [];
  const offline = entries.length === 0;
  const cards = offline ? offlineProviderEntries() : entries;
  if (offline) {
    list.appendChild(
      htmlEl(
        "p",
        "provider-note",
        "Backend provider keys are offline. Sign In on This Device still works and keeps sessions in local AppData.",
      ),
    );
  }
  cards.forEach((entry) => list.appendChild(buildProviderCard(entry)));
  syncFirstRunChecklist();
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
      "Sign in on this device to keep sessions local. Advanced API keys save on the backend machine and are never returned to this app.",
      "info",
    );
  } catch (error) {
    state.providers = null;
    state.providersLoaded = false;
    renderProviders();
    const detail = errorText(error).replace(/\s*Check the URL in Settings or use Save & Retry below\.?/i, "");
    const message = `Provider setup needs a reachable backend. Local sign-in on this device still works. ${detail}`;
    setStatus(dom.providersStatus, message, "error");
    if (dom.onboarding && !dom.onboarding.hidden) {
      renderWizardProviders();
      setStatus(dom.onboardingProviderStatus, message, "error");
    }
  }
}

function activateSettingsTab(name) {
  const targets = new Set(["desktop", "providers", "routing", "onboarding", "skills", "prompts", "privacy", "about"]);
  targets.add("appearance");
  targets.add("persona");
  const target = targets.has(name) ? name : "connection";
  document.querySelectorAll(".settings-tab").forEach((button) => {
    const selected = button.dataset.settingsTab === target;
    button.setAttribute("aria-selected", selected ? "true" : "false");
    button.tabIndex = selected ? 0 : -1;
  });
  if (dom.settingsPaneConnection) dom.settingsPaneConnection.hidden = target !== "connection";
  if (dom.settingsPaneAppearance) dom.settingsPaneAppearance.hidden = target !== "appearance";
  if (dom.settingsPanePersona) dom.settingsPanePersona.hidden = target !== "persona";
  if (dom.settingsPaneDesktop) dom.settingsPaneDesktop.hidden = target !== "desktop";
  if (dom.settingsPaneProviders) dom.settingsPaneProviders.hidden = target !== "providers";
  if (dom.settingsPaneRouting) dom.settingsPaneRouting.hidden = target !== "routing";
  if (dom.settingsPaneSkills) dom.settingsPaneSkills.hidden = target !== "skills";
  if (dom.settingsPanePrompts) dom.settingsPanePrompts.hidden = target !== "prompts";
  if (dom.settingsPanePrivacy) dom.settingsPanePrivacy.hidden = target !== "privacy";
  if (dom.settingsPaneOnboarding) dom.settingsPaneOnboarding.hidden = target !== "onboarding";
  if (dom.settingsPaneAbout) dom.settingsPaneAbout.hidden = target !== "about";
  if (target === "providers") loadProviders(false);
  if (target === "routing") loadRouting(true);
  if (target === "skills") {
    renderLocalPlugins();
    renderHostLibrary();
  }
  if (target === "prompts") {
    ensurePromptLibraryLoaded();
    renderPromptSettingsSummary();
  }
  if (target === "about") startSystemDiagnostics();
  else stopSystemDiagnostics();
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
      checklistSettingsTrigger = null;
      activateSettingsTab("connection");
      dom.backendUrl.value = state.connection.primaryUrl;
      if (dom.backendFallbackUrl) dom.backendFallbackUrl.value = state.connection.fallbackUrl;
      if (dom.settingsBackendUrl) dom.settingsBackendUrl.value = state.backendUrl;
      dom.backendUrl.focus();
      dom.backendUrl.select();
    } else {
      stopSystemDiagnostics();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (dom.promptFillModal && !dom.promptFillModal.hidden) {
      event.preventDefault();
      cancelPromptFill();
      return;
    }
    if (dom.promptLibraryModal && !dom.promptLibraryModal.hidden) {
      event.preventDefault();
      closePromptLibraryModal(true);
      return;
    }
    if (dom.skillModal && !dom.skillModal.hidden) {
      event.preventDefault();
      closeSkillModal();
      return;
    }
    if (dom.mcpModal && !dom.mcpModal.hidden) {
      event.preventDefault();
      closeMcpModal();
      return;
    }
    if (dom.onboarding && !dom.onboarding.hidden) {
      event.preventDefault();
      hideWizard();
      if (dom.chatInput) dom.chatInput.focus();
      return;
    }
    if (dom.updateToast && !dom.updateToast.hidden) {
      if (state.update.downloading) return;
      event.preventDefault();
      dismissUpdateToast();
      return;
    }
    if (dom.settingsPanel && !dom.settingsPanel.hidden) {
      event.preventDefault();
      dom.settingsPanel.hidden = true;
      dom.settingsToggle.setAttribute("aria-expanded", "false");
      stopSystemDiagnostics();
      const trigger = checklistSettingsTrigger && checklistSettingsTrigger.isConnected && !checklistSettingsTrigger.closest("[hidden]") ? checklistSettingsTrigger : dom.settingsToggle;
      checklistSettingsTrigger = null;
      if (trigger) trigger.focus();
    }
  });

  dom.settingsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const checked = validateBackendUrl(dom.backendUrl.value);
    if (!checked.ok) {
      setStatus(dom.settingsStatus, checked.message || `Enter a backend URL, such as ${BACKEND_EXAMPLE}.`, "error");
      dom.backendUrl.focus();
      return;
    }
    let fallbackUrl = "";
    if (dom.backendFallbackUrl && dom.backendFallbackUrl.value.trim()) {
      const fallbackCheck = validateBackendUrl(dom.backendFallbackUrl.value);
      if (!fallbackCheck.ok) {
        setStatus(dom.settingsStatus, `Fallback URL: ${fallbackCheck.message}`, "error");
        dom.backendFallbackUrl.focus();
        return;
      }
      fallbackUrl = fallbackCheck.url;
    }
    if (!saveBackendUrl(checked.url, fallbackUrl)) {
      setStatus(dom.settingsStatus, "Could not save those URLs. Check both addresses and try again.", "error");
      return;
    }
    hideBackendBanner();
    setStatus(dom.settingsStatus, "Saved. Checking host connection…", "loading");
    const result = await resolveBackendConnection({ manual: true });
    if (result.ok) {
      const role = result.mode === "tailscale" ? "TAILSCALE" : "HOME LAN";
      setStatus(
        dom.settingsStatus,
        `Saved. Connected via ${role} at ${result.url}. ${fallbackUrl ? "Fallback URL is ready." : "Add a Tailscale fallback URL for use away from home."}`,
        "ok",
      );
      refreshAfterBackendChange().catch(() => {});
    } else {
      setStatus(dom.settingsStatus, "Saved. Offline · Host unreachable. Press Retry when the host is reachable.", "warn");
    }
  });

  dom.settingsReset.addEventListener("click", () => {
    saveBackendUrl(DEFAULT_BACKEND_URL, "");
    setStatus(dom.settingsStatus, `Reset to the localhost default: ${DEFAULT_BACKEND_URL}`, "ok");
    resolveBackendConnection({ manual: true }).catch(() => {});
  });

  dom.settingsTest.addEventListener("click", testConnection);
  if (dom.offlineRetry) dom.offlineRetry.addEventListener("click", retryOfflineConnection);
  if (dom.offlineWorkLocal) dom.offlineWorkLocal.addEventListener("click", workLocally);
  if (dom.backendChip) {
    dom.backendChip.style.cursor = "pointer";
    dom.backendChip.addEventListener("click", () => {
      if (state.connection.mode === "offline" || state.connection.mode === "local") retryOfflineConnection();
    });
  }
  if (dom.routingReset) dom.routingReset.addEventListener("click", resetAllRoutes);
  if (dom.intentReset) dom.intentReset.addEventListener("click", resetAllIntentRules);
  if (dom.statsReset) dom.statsReset.addEventListener("click", resetRoutingStats);
  if (dom.settingsOnboarding) {
    dom.settingsOnboarding.addEventListener("click", () => {
      dom.settingsPanel.hidden = true;
      dom.settingsToggle.setAttribute("aria-expanded", "false");
      stopSystemDiagnostics();
      showWizard(true);
    });
  }
}

async function retryOfflineConnection() {
  if (state.connection.checking) return;
  if (dom.offlineRetry) {
    dom.offlineRetry.disabled = true;
    dom.offlineRetry.textContent = "Retrying…";
  }
  try {
    const result = await resolveBackendConnection({ manual: true });
    if (result.ok) {
      const role = result.mode === "tailscale" ? "TAILSCALE" : "HOME LAN";
      setStatus(dom.settingsStatus, `Connected via ${role} at ${result.url}.`, "ok");
      refreshAfterBackendChange().catch(() => {});
    } else {
      showOfflineBanner();
    }
  } finally {
    if (dom.offlineRetry) {
      dom.offlineRetry.disabled = false;
      dom.offlineRetry.textContent = "Retry";
    }
  }
}

function workLocally() {
  state.connection.localMode = true;
  state.connection.offlineDismissed = true;
  state.connection.latencyMs = null;
  state.connection.backendVersion = "";
  state.connection.checkedAt = Date.now();
  state.connection.probeFailed = false;
  hideOfflineBanner();
  if (dom.backendMode) {
    dom.backendMode.textContent = "LOCAL ONLY";
    dom.backendMode.dataset.mode = "local";
  }
  if (dom.backendChip) {
    dom.backendChip.dataset.mode = "local";
    dom.backendChip.dataset.state = "idle";
    dom.backendChip.title = "Local only: local STL, PPTX, skills, and cached chat work offline. Click to check the host.";
  }
  if (dom.backendChipUrl) dom.backendChipUrl.textContent = "Local tools ready";
  chatComposerStatus(
    "Working locally. Cached chat, private skills, local STL, and PPTX tools stay available. Click LOCAL ONLY in the header to retry when the host is reachable.",
    "info",
    7000,
  );
  if (dom.chatInput) dom.chatInput.focus();
  renderSystemDiagnostics();
}

function readMinimizeToTray() {
  try {
    return localStorage.getItem(MINIMIZE_TRAY_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function persistMinimizeToTray(enabled) {
  try {
    localStorage.setItem(MINIMIZE_TRAY_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    /* Storage is optional. */
  }
}

function updateDesktopTrayStatus() {
  if (!dom.desktopTrayStatus) return;
  const enabled = state.desktop.minimizeToTray;
  dom.desktopTrayStatus.textContent = enabled
    ? "Minimize to tray on close is on. Long background jobs (/pptx, /study, /cad, /research) send a native notification when they finish while Proxima is hidden or unfocused."
    : "Minimize to tray on close is off. Closing the window stops Proxima. Long background jobs still send a native notification while the window is unfocused.";
}

function applyMinimizeToTray(enabled) {
  state.desktop.minimizeToTray = Boolean(enabled);
  if (dom.desktopMinimizeTray) dom.desktopMinimizeTray.checked = state.desktop.minimizeToTray;
  if (isTauriRuntime()) {
    invoke("desktop_set_minimize_to_tray", { enabled: state.desktop.minimizeToTray }).catch(() => {
      /* Older builds do not expose this command. */
    });
  }
  updateDesktopTrayStatus();
}

function focusMainWindow() {
  if (isTauriRuntime()) {
    invoke("desktop_focus_main").catch(() => {
      try {
        window.focus();
      } catch {
        /* focus is optional */
      }
    });
  } else {
    try {
      window.focus();
    } catch {
      /* focus is optional */
    }
  }
}

function initNativeNotifications() {
  if (!isTauriRuntime()) return;
  onNotificationAction((event) => {
    if (event && event.actionId && event.actionId !== "tap") return;
    focusMainWindow();
  }).catch(() => {
    /* Native notifications are optional. */
  });
}

const QUICK_LAUNCH_DEFAULT_SHORTCUT = "Alt+Space";

function quickShortcutLooksValid(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 64) return false;
  const parts = raw.split("+").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return false;
  const modifiers = ["alt", "ctrl", "control", "shift", "super", "meta", "cmd", "command", "option", "commandorcontrol", "cmdorctrl"];
  const hasModifier = parts.slice(0, -1).some((part) => modifiers.includes(part.toLowerCase()));
  return hasModifier && Boolean(parts[parts.length - 1]);
}

function applyQuickLaunchStatus(status) {
  const shortcut =
    status && typeof status.shortcut === "string" && status.shortcut ? status.shortcut : QUICK_LAUNCH_DEFAULT_SHORTCUT;
  state.desktop.quickShortcut = shortcut;
  if (dom.desktopQuickShortcut && document.activeElement !== dom.desktopQuickShortcut) {
    dom.desktopQuickShortcut.value = shortcut;
  }
  if (!dom.desktopQuickShortcutStatus) return;
  if (status && status.error) {
    setStatus(dom.desktopQuickShortcutStatus, status.error, status.registered ? "info" : "error");
  } else if (status && status.registered) {
    setStatus(
      dom.desktopQuickShortcutStatus,
      `${shortcut} opens Quick-Launch on the active monitor. Enter asks, Tab expands the full chat, Esc or click away hides without losing your draft.`,
      "ok",
    );
  } else {
    setStatus(
      dom.desktopQuickShortcutStatus,
      `${shortcut} is saved. Quick-Launch registers when the desktop shell is available.`,
      "info",
    );
  }
}

async function loadQuickLaunchStatus() {
  if (!isTauriRuntime()) {
    if (dom.desktopQuickShortcut) dom.desktopQuickShortcut.value = QUICK_LAUNCH_DEFAULT_SHORTCUT;
    applyQuickLaunchStatus(null);
    return;
  }
  try {
    const status = await invoke("desktop_quick_launch_status");
    applyQuickLaunchStatus(status);
  } catch (error) {
    setStatus(dom.desktopQuickShortcutStatus, `Could not read the Quick-Launch shortcut. ${errorText(error)}`, "error");
  }
}

async function saveQuickLaunchShortcut(value) {
  const cleaned = String(value || "").trim().replace(/\s*\+\s*/g, "+");
  if (dom.desktopQuickShortcut) dom.desktopQuickShortcut.value = cleaned;
  if (!quickShortcutLooksValid(cleaned)) {
    setStatus(
      dom.desktopQuickShortcutStatus,
      "Use at least one modifier and a key, for example Alt+Space or Ctrl+Shift+Space.",
      "error",
    );
    if (dom.desktopQuickShortcut) dom.desktopQuickShortcut.focus();
    return;
  }
  if (!isTauriRuntime()) {
    setStatus(dom.desktopQuickShortcutStatus, "Shortcut changes are available in the Proxima desktop app.", "info");
    return;
  }
  if (dom.desktopQuickShortcutSave) dom.desktopQuickShortcutSave.disabled = true;
  setStatus(dom.desktopQuickShortcutStatus, `Registering ${cleaned}…`, "loading", { spinner: true });
  try {
    const status = await invoke("desktop_set_quick_launch_shortcut", { shortcut: cleaned });
    applyQuickLaunchStatus(status);
  } catch (error) {
    setStatus(dom.desktopQuickShortcutStatus, errorText(error), "error");
  } finally {
    if (dom.desktopQuickShortcutSave) dom.desktopQuickShortcutSave.disabled = false;
  }
}

function initQuickLaunchSettings() {
  loadQuickLaunchStatus();
  if (dom.desktopQuickShortcutSave) {
    dom.desktopQuickShortcutSave.addEventListener("click", () => {
      saveQuickLaunchShortcut(dom.desktopQuickShortcut ? dom.desktopQuickShortcut.value : "");
    });
  }
  if (dom.desktopQuickShortcut) {
    dom.desktopQuickShortcut.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        saveQuickLaunchShortcut(dom.desktopQuickShortcut.value);
      }
    });
  }
  if (dom.desktopQuickShortcutReset) {
    dom.desktopQuickShortcutReset.addEventListener("click", () => {
      if (dom.desktopQuickShortcut) dom.desktopQuickShortcut.value = QUICK_LAUNCH_DEFAULT_SHORTCUT;
      saveQuickLaunchShortcut(QUICK_LAUNCH_DEFAULT_SHORTCUT);
      chatComposerStatus("Quick-Launch shortcut reset to Alt+Space.", "info", 3000);
    });
  }
  if (dom.desktopQuickOpen) {
    dom.desktopQuickOpen.addEventListener("click", () => {
      if (!isTauriRuntime()) {
        chatComposerStatus("Quick-Launch is available in the Proxima desktop app.", "info", 3000);
        return;
      }
      invoke("desktop_quick_launch_show").catch((error) => {
        setStatus(dom.desktopQuickShortcutStatus, errorText(error), "error");
      });
    });
  }
}

function chatReplyFromResult(result) {
  if (typeof result === "string") return result;
  if (result && typeof result === "object" && !Array.isArray(result)) {
    for (const key of ["markdown", "reply", "final", "text"]) {
      if (typeof result[key] === "string" && result[key].trim()) return result[key];
    }
  }
  return "";
}

function appendChatAssistantResult(done) {
  state.chat.messages.push(assistantMessageFromDone(done, []));
  persistChatCache();
  renderChat();
}

function handleQuickLaunchExpand(payload = {}) {
  const chatTab = dom.tabs.find((item) => item.dataset.tab === "chat");
  if (chatTab) activateTab(chatTab);
  const draft = typeof payload.draft === "string" ? payload.draft.slice(0, MAX_CHAT_INPUT_CHARS) : "";
  const prompt =
    typeof payload.prompt === "string" ? payload.prompt.trim().slice(0, MAX_CHAT_INPUT_CHARS) : "";
  const answer = typeof payload.answer === "string" ? payload.answer : "";
  const jobId = typeof payload.jobId === "string" ? payload.jobId.trim() : "";
  if (prompt) {
    const last = state.chat.messages[state.chat.messages.length - 1];
    const alreadyThere = last && last.role === "user" && last.text === prompt;
    if (!alreadyThere) state.chat.messages.push({ role: "user", text: prompt });
  }
  if (answer) {
    const quickMessage = {
      role: "assistant",
      text: answer,
      badge: payload.badge || "",
      provider: payload.provider || "",
      artifacts: [],
      scad: "",
      deck: null,
    };
    const quickRouting = extractAssistantRouting(payload, null);
    if (quickRouting) quickMessage.routing = quickRouting;
    state.chat.messages.push(quickMessage);
    persistChatCache();
    renderChat();
  } else if (prompt && jobId) {
    const ownsBusy = !state.chat.busy;
    if (ownsBusy) {
      state.chat.busy = true;
      setBusy(dom.chatSend, true, "Finishing…");
    }
    persistChatCache();
    renderChat();
    pollChatJob(jobId)
      .then((done) => {
        appendChatAssistantResult(done);
      })
      .catch((error) => {
        state.chat.messages.push({ role: "assistant", text: errorText(error), error: true });
        persistChatCache();
        renderChat();
      })
      .finally(() => {
        if (!ownsBusy) return;
        state.chat.busy = false;
        setBusy(dom.chatSend, false);
        renderChat();
      });
  } else if (prompt) {
    persistChatCache();
    renderChat();
  }
  if (draft && dom.chatInput) dom.chatInput.value = draft;
  if (dom.chatInput) {
    dom.chatInput.focus();
    try {
      const end = dom.chatInput.value.length;
      dom.chatInput.setSelectionRange(end, end);
    } catch {
      /* Selection is optional. */
    }
  }
  if (prompt || answer) chatComposerStatus("Opened from Quick-Launch.", "info", 3000);
}

function initDesktopSettings() {
  applyMinimizeToTray(readMinimizeToTray());
  if (dom.desktopMinimizeTray) {
    dom.desktopMinimizeTray.addEventListener("change", () => {
      const enabled = dom.desktopMinimizeTray.checked;
      persistMinimizeToTray(enabled);
      applyMinimizeToTray(enabled);
      chatComposerStatus(enabled ? "Minimize to tray on close is on." : "Minimize to tray on close is off.", "info", 3000);
    });
  }
  initQuickLaunchSettings();
  if (!isTauriRuntime()) return;
  initNativeNotifications();
  listen("proxima:new-chat", () => {
    startNewChat();
  }).catch(() => {
    /* The tray is only available in the desktop shell. */
  });
  listen("proxima:quick-launch-expand", (event) => {
    handleQuickLaunchExpand(event && event.payload ? event.payload : {});
  }).catch(() => {
    /* Quick-Launch is only available in the desktop shell. */
  });
  listen("proxima:app-quit", () => {
    if (contextBufferController) contextBufferController.purge("quit");
  }).catch(() => {
    /* The native tray is only available in the desktop shell. */
  });
}

async function windowIsBackground() {
  const hidden = Boolean(document.hidden) || (typeof document.hasFocus === "function" && !document.hasFocus());
  if (!isTauriRuntime()) return hidden;
  try {
    const win = getCurrentWindow();
    const [visible, focused] = await Promise.all([win.isVisible(), win.isFocused()]);
    return hidden || !visible || !focused;
  } catch {
    return hidden;
  }
}

function backgroundJobNotification(message, job) {
  const raw = String(message || "").trim();
  const slash = raw.match(/^\/(pptx|study|cad|research)\b/i);
  const route = String((job && (job.route || (job.result && job.result.route))) || "").toLowerCase();
  let kind = slash ? slash[1].toLowerCase() : "";
  if (!kind) {
    if (route === "pptx") kind = "pptx";
    else if (route === "study") kind = "study";
    else if (route === "model" || route === "cad") kind = "cad";
    else if (route === "research") kind = "research";
  }
  const info = {
    pptx: { title: "PowerPoint deck ready", body: "Your slide deck finished. Open Proxima to view or save it." },
    study: { title: "Study kit ready", body: "Your study notes, cards, and quiz finished. Open Proxima to review them." },
    cad: { title: "3D part ready", body: "Your CAD part finished. Open Proxima to view or save the STL." },
    research: { title: "Research brief ready", body: "Your research finished. Open Proxima to read the brief." },
  };
  return info[kind] || null;
}

async function notifyBackgroundJobFinished(message, job) {
  if (!isTauriRuntime()) return;
  const info = backgroundJobNotification(message, job);
  if (!info) return;
  try {
    if (!(await windowIsBackground())) return;
    let granted = await isPermissionGranted();
    if (!granted) {
      const permission = await requestPermission();
      granted = permission === "granted";
    }
    if (!granted) return;
    sendNotification({ title: `Proxima · ${info.title}`, body: info.body });
  } catch {
    /* Notifications must never break a finished job. */
  }
}

function startNewChat() {
  startNewWorkspaceChat(true);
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

function initRovingListNav(container, primarySelector) {
  if (!container) return;
  container.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    const buttons = [...container.querySelectorAll(primarySelector)].filter(
      (node) => !node.disabled && node.getClientRects().length > 0 && !node.closest("[hidden]"),
    );
    if (!buttons.length) return;
    const active = document.activeElement;
    let index = buttons.indexOf(active);
    if (index === -1 && active && typeof active.closest === "function") {
      const row = active.closest(".project-row, .project-chat-row, .knowledge-doc-row, [role='listitem']");
      const primary = row ? row.querySelector(primarySelector) : null;
      index = primary ? buttons.indexOf(primary) : -1;
    }
    let nextIndex = index;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") nextIndex = index < 0 ? 0 : (index + 1) % buttons.length;
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") nextIndex = index < 0 ? buttons.length - 1 : (index - 1 + buttons.length) % buttons.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = buttons.length - 1;
    const target = buttons[nextIndex];
    if (!target) return;
    event.preventDefault();
    target.focus();
    if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}

function initSidebarKeyboardNav() {
  initRovingListNav(dom.projectList, ".project-row-main");
  initRovingListNav(dom.projectChatList, ".project-chat-main");
  initRovingListNav(document.getElementById("knowledge-shelf-list"), ".knowledge-doc-main");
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

/* ---- Local toast + downloads --------------------------------------------- */

let localToastTimer = null;

function showLocalToast(message, options = {}) {
  if (!dom.localToast || !dom.localToastText) return;
  clearTimeout(localToastTimer);
  dom.localToastText.textContent = message;
  const openButton = dom.localToastOpen;
  const opener = typeof options.open === "function" ? options.open : null;
  if (openButton) {
    openButton.hidden = !opener;
    openButton.onclick = opener
      ? async () => {
          openButton.disabled = true;
          try {
            await opener();
          } catch (error) {
            dom.localToastText.textContent = errorText(error);
          } finally {
            openButton.disabled = false;
          }
        }
      : null;
  }
  dom.localToast.hidden = false;
  localToastTimer = setTimeout(() => {
    if (dom.localToast) dom.localToast.hidden = true;
  }, options.duration || 9000);
}

function hideLocalToast() {
  clearTimeout(localToastTimer);
  if (dom.localToast) dom.localToast.hidden = true;
}

async function saveBytesToDownloads(filename, bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (!isTauriRuntime()) {
    throw new Error("Downloads saving is only available in the desktop app. Use the download button instead.");
  }
  const target = await invoke("desktop_save_download", {
    filename,
    bytes: Array.from(data),
  });
  return target;
}

async function saveBytesWithDialog(filename, bytes, label = "file") {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  const target = await save({
    title: `Save ${filename}`,
    defaultPath: filename,
    filters: dialogFilters(label, extOf(filename)),
  });
  if (!target) return "";
  await writeFile(target, data);
  return target;
}

function downloadBytesInBrowser(filename, bytes, mime = "application/octet-stream") {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/* ---- PowerPoint (local PptxGenJS) ---------------------------------------- */

let pptxGenPromise = null;

async function loadPptxGenJS() {
  if (!pptxGenPromise) {
    pptxGenPromise = import("pptxgenjs")
      .then((mod) => mod.default || mod)
      .catch((error) => {
        pptxGenPromise = null;
        throw error;
      });
  }
  return pptxGenPromise;
}

const HOST_PPTX_THEME_KEYS = {
  minimal_dark: "",
  academic_light: "warm_academic",
  editorial_warm: "editorial_light",
  tech_indigo: "midnight_tech",
  forest_clean: "editorial_light",
  high_contrast_pitch: "minimal_bold",
  proxima: "",
  editorial_light: "editorial_light",
  midnight_tech: "midnight_tech",
  warm_academic: "warm_academic",
  minimal_bold: "minimal_bold",
};

async function fetchHostPptxOutline(topic, slides, theme) {
  if (!isHostConnected()) return null;
  try {
    const body = { topic, slide_count: slides };
    const resolved = resolvePptxThemeKey(theme || "minimal_dark", topic);
    const hostTheme = Object.prototype.hasOwnProperty.call(HOST_PPTX_THEME_KEYS, resolved)
      ? HOST_PPTX_THEME_KEYS[resolved]
      : "";
    if (hostTheme) body.theme = hostTheme;
    const response = await apiFetch(
      "/api/pptx/outline",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
      },
      45000,
    );
    const data = await response.json();
    if (data && data.deck && typeof data.deck === "object") return data.deck;
    return data && Array.isArray(data.slides) ? data : null;
  } catch {
    // Host AI outlines are optional; local deterministic outlines always work.
    return null;
  }
}

async function buildLocalPptxDeck({ topic, slides, theme, outline = "" }) {
  const PptxGenJS = await loadPptxGenJS();
  const cleanOutline = String(outline || "").trim();
  let input = cleanOutline || topic;
  let source = cleanOutline ? "Pasted outline" : "Local outline";
  if (!cleanOutline) {
    const hostDeck = await fetchHostPptxOutline(topic, slides, theme);
    if (hostDeck) {
      input = hostDeck;
      source = "Host AI outline";
    }
  }
  const result = await buildPptxBlob(PptxGenJS, input, {
    topic,
    slideCount: slides,
    theme,
    fileName: pptxFileName(topic),
  });
  return { ...result, source };
}

function renderPptxLocalResult(result) {
  const { deck, theme, slideCount, source } = result;
  if (state.pptx.studio && typeof state.pptx.studio.destroy === "function") {
    try {
      state.pptx.studio.destroy();
    } catch (error) {
      /* already gone */
    }
    state.pptx.studio = null;
  }
  dom.pptxResult.replaceChildren();
  dom.pptxResult.hidden = false;

  const head = htmlEl("div", "local-result-head");
  const copy = htmlEl("div");
  copy.appendChild(htmlEl("p", "saved-kicker", "LOCAL · PptxGenJS"));
  copy.appendChild(htmlEl("h3", "local-result-title", deck?.title || "PowerPoint deck"));
  const meta = htmlEl("div", "saved-meta");
  const metaSlides = htmlEl("span", "", `Slide count · ${slideCount} slide${slideCount === 1 ? "" : "s"}`);
  const metaTheme = htmlEl("span", "", `Theme · ${theme?.name || deck?.theme || "Minimal Dark"}`);
  const metaSource = htmlEl("span", "", source || "Local outline");
  meta.append(metaSlides, metaTheme, metaSource);
  copy.appendChild(meta);
  head.append(htmlEl("span", "saved-icon", "P"), copy);
  dom.pptxResult.appendChild(head);

  const host = htmlEl("div", "pptx-studio-host");
  dom.pptxResult.appendChild(host);
  const studio = createPptxStudio(host, {
    input: deck || result.source,
    topic: deck?.topic || deck?.title || "Proxima deck",
    slideCount,
    theme: theme?.key || deck?.theme || "minimal_dark",
    showHeader: false,
    showExport: false,
    getPptxGenJS: loadPptxGenJS,
    onChange(summary) {
      metaSlides.textContent = `Slide count · ${summary.slideCount} slide${summary.slideCount === 1 ? "" : "s"}`;
      metaTheme.textContent = `Theme · ${summary.themeName}`;
    },
  });
  state.pptx.studio = studio;

  const actions = htmlEl("div", "local-result-actions");
  const buildCurrent = async () => {
    const built = await studio.buildBlob();
    const bytes = new Uint8Array(await built.blob.arrayBuffer());
    return { ...built, bytes };
  };

  const downloads = htmlEl("button", "btn btn-primary", "Save to Downloads");
  downloads.type = "button";
  downloads.addEventListener("click", async () => {
    setActionBusy(downloads, true, "Saving to Downloads…");
    try {
      const built = await buildCurrent();
      await saveBytesToDownloads(built.fileName, built.bytes);
      showLocalToast("Saved to Downloads · Open File", {
        open: () => invoke("desktop_open_download", { filename: built.fileName }),
      });
      setStatus(dom.pptxStatus, `Saved ${built.fileName} · ${built.slideCount} slides · ${formatBytes(built.blob.size)}.`, "ok");
    } catch (error) {
      setStatus(dom.pptxStatus, errorText(error), "error");
    } finally {
      setActionBusy(downloads, false);
    }
  });
  actions.appendChild(downloads);

  const saveAs = htmlEl("button", "btn btn-secondary", "Save .pptx…");
  saveAs.type = "button";
  saveAs.addEventListener("click", async () => {
    setActionBusy(saveAs, true, "Saving…");
    try {
      const built = await buildCurrent();
      const target = await saveBytesWithDialog(built.fileName, built.bytes, "PowerPoint deck");
      if (!target) {
        setStatus(dom.pptxStatus, "Save cancelled. The deck is still ready above.", "info");
        return;
      }
      setStatus(dom.pptxStatus, `Saved ${baseName(target)}.`, "ok");
      if (studio && typeof studio.destroy === "function") studio.destroy();
      renderSavedCard(dom.pptxResult, {
        icon: "doc",
        kicker: "Saved to disk · via writeFile",
        path: target,
        meta: [
          `${built.slideCount} slides`,
          formatBytes(built.blob.size),
          built.theme?.name || theme?.name || "Minimal Dark",
          source,
        ],
        note: "Built locally with PptxGenJS from the edited slides and theme. No Python or LibreOffice was needed.",
      });
    } catch (error) {
      setStatus(dom.pptxStatus, errorText(error), "error");
    } finally {
      setActionBusy(saveAs, false);
    }
  });
  actions.appendChild(saveAs);

  const download = htmlEl("button", "btn btn-secondary", "Download .pptx");
  download.type = "button";
  download.addEventListener("click", async () => {
    try {
      const built = await buildCurrent();
      downloadBytesInBrowser(
        built.fileName,
        built.bytes,
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      );
      setStatus(dom.pptxStatus, `Downloaded ${built.fileName} · ${built.slideCount} slides.`, "ok");
    } catch (error) {
      setStatus(dom.pptxStatus, errorText(error), "error");
    }
  });
  actions.appendChild(download);
  dom.pptxResult.appendChild(actions);

  dom.pptxResult.appendChild(
    htmlEl(
      "p",
      "local-result-note",
      "Preview, edit, reorder, or restyle above. Every save button exports the exact edited slides and theme with PptxGenJS on this computer.",
    ),
  );
}

async function handlePptxSubmit(event) {
  event.preventDefault();
  if (dom.pptxSubmit.disabled) return;
  const form = dom.pptxForm;
  if (!form.reportValidity()) return;
  const topic = dom.pptxTopic.value.trim();
  const slides = Number(dom.pptxSlides.value);
  const theme = dom.pptxTheme ? resolvePptxThemeKey(dom.pptxTheme.value) : "proxima";
  const outline = dom.pptxOutline ? dom.pptxOutline.value : "";
  const formError = (message, field) => {
    setStatus(dom.pptxStatus, message, "error");
    if (field) field.focus();
  };
  if (!topic) return formError("Enter a topic for the deck.", dom.pptxTopic);
  if (!Number.isInteger(slides) || slides < 1 || slides > 12) {
    return formError("Slide count must be a whole number from 1 to 12.", dom.pptxSlides);
  }

  dom.pptxResult.hidden = true;
  state.pptx.busy = true;
  setBusy(dom.pptxSubmit, true, "Building .pptx locally…");
  const connected = isHostConnected();
  setStatus(
    dom.pptxStatus,
    connected && !outline.trim()
      ? "Building a slide outline on the host, then rendering the .pptx locally with PptxGenJS…"
      : "Rendering the .pptx locally with PptxGenJS…",
    "loading",
    { spinner: true },
  );
  try {
    const result = await buildLocalPptxDeck({ topic, slides, theme, outline });
    state.pptx.last = result;
    setStatus(
      dom.pptxStatus,
      `Preview ready (${result.slideCount} slides). Edit, restyle, or reorder, then save the exact edited deck.`,
      "ok",
    );
    renderPptxLocalResult(result);
    notifyBackgroundJobFinished("/pptx", { route: "pptx" }).catch(() => {});
  } catch (error) {
    setStatus(dom.pptxStatus, errorText(error), "error");
  } finally {
    state.pptx.busy = false;
    setBusy(dom.pptxSubmit, false);
  }
}

function initPptx() {
  dom.pptxForm.addEventListener("submit", handlePptxSubmit);
  if (dom.localToastClose) dom.localToastClose.addEventListener("click", hideLocalToast);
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
    notifyBackgroundJobFinished("/study", { route: "study" }).catch(() => {});
  } catch (error) {
    setStatus(dom.studyStatus, errorText(error), "error");
  } finally {
    setBusy(dom.studySubmit, false);
  }
}

function initStudy() {
  dom.studyForm.addEventListener("submit", handleStudySubmit);
}

/* ---- 3D part: local OpenSCAD WASM --------------------------------------- */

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

function readModelDimensions() {
  const payload = {};
  for (const field of MODEL_FIELDS) {
    const input = dom[field.domKey];
    const raw = input.value.trim();
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value < field.min || value > field.max) {
      const error = new Error(`${field.label} must be a number from ${field.min} to ${field.max} ${field.unit}.`);
      error.field = input;
      throw error;
    }
    payload[field.key] = value;
  }
  return payload;
}

let threePromise = null;

async function loadThree() {
  if (!threePromise) {
    threePromise = Promise.all([
      import("three"),
      import("three/addons/controls/OrbitControls.js"),
      import("three/addons/loaders/STLLoader.js"),
    ])
      .then(([THREE, controls, loader]) => ({
        THREE,
        OrbitControls: controls.OrbitControls,
        STLLoader: loader.STLLoader,
      }))
      .catch((error) => {
        threePromise = null;
        throw error;
      });
  }
  return threePromise;
}

const DESKTOP_STL_APPEARANCES = [
  {
    name: "Clay",
    color: 0xd97757,
    wireColor: 0xf0a07e,
    roughness: 0.52,
    metalness: 0.18,
    keyColor: 0xffffff,
    keyIntensity: 2.1,
    fillColor: 0xffd9c7,
    fillIntensity: 0.85,
    rimColor: 0x9fb4d8,
    rimIntensity: 0.35,
    ambientIntensity: 1.15,
  },
  {
    name: "Metal",
    color: 0xd7dde5,
    wireColor: 0xf2c14e,
    roughness: 0.24,
    metalness: 0.92,
    keyColor: 0xffffff,
    keyIntensity: 2.8,
    fillColor: 0x9fc3f0,
    fillIntensity: 0.9,
    rimColor: 0xffd7b8,
    rimIntensity: 0.55,
    ambientIntensity: 0.7,
  },
  {
    name: "Matte",
    color: 0x8fbf9f,
    wireColor: 0xe8f5ee,
    roughness: 0.94,
    metalness: 0,
    keyColor: 0xfaf6ec,
    keyIntensity: 1.7,
    fillColor: 0xd8e4dc,
    fillIntensity: 0.85,
    rimColor: 0xffe8d6,
    rimIntensity: 0.25,
    ambientIntensity: 1.25,
  },
];

async function createStlViewer(container, bytes, options = {}) {
  const { THREE, OrbitControls, STLLoader } = await loadThree();
  container.replaceChildren();
  const width = Math.max(container.clientWidth || 0, 320);
  const height = Math.max(container.clientHeight || 0, 260);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  // Cap the drawing buffer at 2x device pixels so orbit frames stay fast on high-DPI screens.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.display = "block";
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute(
    "aria-label",
    `Interactive 3D preview of ${options.fileName || "STL model"}. Drag to orbit, right-drag or arrow keys to pan, scroll to zoom.`,
  );
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100000);
  const ambientLight = new THREE.AmbientLight(0xffffff, 1.15);
  scene.add(ambientLight);
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.1);
  keyLight.position.set(120, 180, 160);
  scene.add(keyLight);
  const fillLight = new THREE.DirectionalLight(0xffd9c7, 0.85);
  fillLight.position.set(-140, 80, -120);
  scene.add(fillLight);
  const rimLight = new THREE.DirectionalLight(0x9fb4d8, 0.35);
  rimLight.position.set(-120, 130, -160);
  scene.add(rimLight);

  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const geometry = new STLLoader().parse(buffer);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  const size = new THREE.Vector3();
  if (geometry.boundingBox) geometry.boundingBox.getSize(size);
  geometry.center();
  const baseRadius = Math.max(size.x, size.y, size.z, 1);
  const baseVertical = Math.max(size.z, 1);

  const material = new THREE.MeshStandardMaterial({
    color: 0xd97757,
    roughness: 0.52,
    metalness: 0.18,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  scene.add(mesh);

  const grid = new THREE.GridHelper(baseRadius * 5, 20, 0x4a453f, 0x2a2724);
  grid.position.y = -baseVertical / 2;
  scene.add(grid);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = true;
  controls.screenSpacePanning = true;
  controls.minDistance = baseRadius * 0.45;
  controls.maxDistance = baseRadius * 8;
  if (typeof controls.listenToKeyEvents === "function") controls.listenToKeyEvents(renderer.domElement);

  let appearanceIndex = 0;
  let wireframe = false;
  let modelScale = 1;
  let running = true;
  let inView = true;
  let frame = 0;

  function isPaused() {
    return !running || !!document.hidden || !inView;
  }

  function renderNow() {
    if (isPaused()) return;
    try {
      controls.update();
      renderer.render(scene, camera);
    } catch {
      /* renderer may be gone during teardown */
    }
  }

  function wakeLoop() {
    if (frame || isPaused()) return;
    frame = requestAnimationFrame(loop);
  }

  function loop() {
    frame = 0;
    if (isPaused()) return;
    renderNow();
    frame = requestAnimationFrame(loop);
  }

  function applyAppearance(index, silent = false) {
    appearanceIndex = ((Math.floor(Number(index) || 0) % DESKTOP_STL_APPEARANCES.length) + DESKTOP_STL_APPEARANCES.length) % DESKTOP_STL_APPEARANCES.length;
    const preset = DESKTOP_STL_APPEARANCES[appearanceIndex];
    material.roughness = preset.roughness;
    material.metalness = preset.metalness;
    material.color.set(wireframe ? preset.wireColor : preset.color);
    material.needsUpdate = true;
    keyLight.color.set(preset.keyColor);
    keyLight.intensity = preset.keyIntensity;
    fillLight.color.set(preset.fillColor);
    fillLight.intensity = preset.fillIntensity;
    rimLight.color.set(preset.rimColor);
    rimLight.intensity = preset.rimIntensity;
    ambientLight.intensity = preset.ambientIntensity;
    renderNow();
  }

  const resetCamera = () => {
    const radius = baseRadius * modelScale;
    camera.position.set(radius * 1.15, radius * 1.05, radius * 1.5);
    camera.near = Math.max(0.01, radius / 200);
    camera.far = radius * 200;
    camera.updateProjectionMatrix();
    controls.minDistance = radius * 0.45;
    controls.maxDistance = radius * 8;
    controls.target.set(0, 0, 0);
    controls.update();
    renderNow();
  };

  function applyModelTransform(next) {
    const requested = Number(next && next.scale);
    const resolved = requested > 0 && Number.isFinite(requested) ? requested : 1;
    const changed = resolved !== modelScale;
    modelScale = resolved;
    mesh.scale.setScalar(modelScale);
    grid.scale.setScalar(modelScale);
    grid.position.y = -(baseVertical * modelScale) / 2;
    if (changed) resetCamera();
    else renderNow();
    return { scale: modelScale, centerOnBuildPlate: Boolean(next && next.centerOnBuildPlate) };
  }

  const resize = () => {
    const nextWidth = Math.max(container.clientWidth || 0, 320);
    const nextHeight = Math.max(container.clientHeight || 0, 260);
    camera.aspect = nextWidth / nextHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(nextWidth, nextHeight);
    renderNow();
  };
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
  if (observer) observer.observe(container);

  const visibilityHandler = () => {
    if (document.hidden) {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    } else {
      wakeLoop();
      renderNow();
    }
  };
  document.addEventListener("visibilitychange", visibilityHandler);

  const intersectionObserver =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver(
          (entries) => {
            if (!entries || !entries.length) return;
            inView = Boolean(entries[entries.length - 1].isIntersecting);
            if (!inView) {
              if (frame) {
                cancelAnimationFrame(frame);
                frame = 0;
              }
            } else {
              wakeLoop();
              renderNow();
            }
          },
          { threshold: 0.01 },
        )
      : null;
  if (intersectionObserver) intersectionObserver.observe(container);

  applyAppearance(0, true);
  resetCamera();
  wakeLoop();

  return {
    resetCamera,
    setWireframe(enabled) {
      wireframe = Boolean(enabled);
      material.wireframe = wireframe;
      const preset = DESKTOP_STL_APPEARANCES[appearanceIndex];
      material.color.set(wireframe ? preset.wireColor : preset.color);
      renderNow();
    },
    setAppearance(index) {
      applyAppearance(index, false);
      return { name: DESKTOP_STL_APPEARANCES[appearanceIndex].name };
    },
    cycleAppearance() {
      applyAppearance(appearanceIndex + 1, false);
      return { name: DESKTOP_STL_APPEARANCES[appearanceIndex].name };
    },
    applyModelTransform,
    dispose() {
      running = false;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (observer) observer.disconnect();
      if (intersectionObserver) intersectionObserver.disconnect();
      document.removeEventListener("visibilitychange", visibilityHandler);
      controls.dispose();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      container.replaceChildren();
    },
  };
}

function stlMetric(value, digits = 2) {
  if (!Number.isFinite(value)) return "0";
  const abs = Math.abs(value);
  if (abs >= 1000) return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
  const places = abs >= 100 ? 1 : abs >= 10 ? Math.min(digits, 2) : Math.min(digits + 1, 3);
  return value.toFixed(places).replace(/\.?0+$/, "");
}

function stlDimensionsText(analysis) {
  const values = analysis.dimensionsMm.values;
  return `${stlMetric(values[0])} × ${stlMetric(values[1])} × ${stlMetric(values[2])} mm`;
}

function stlVolumeText(analysis) {
  const value = analysis.volumeCm3;
  if (value >= 100) return `${value.toFixed(0)} cm³`;
  if (value >= 10) return `${value.toFixed(1)} cm³`;
  if (value >= 1) return `${value.toFixed(2)} cm³`;
  return `${value.toFixed(3)} cm³`;
}

async function saveExportedStl(fileName, bytes) {
  if (isTauriRuntime()) {
    try {
      const target = await saveBytesToDownloads(fileName, bytes);
      return { target, where: "downloads" };
    } catch {
      const target = await saveBytesWithDialog(fileName, bytes, "STL 3D model");
      if (!target) return { target: "", where: "cancelled" };
      return { target, where: "dialog" };
    }
  }
  downloadBytesInBrowser(fileName, bytes, "model/stl");
  return { target: "", where: "browser" };
}

function attachStlChecker(host, bytes, options = {}) {
  if (!host) return null;
  host.replaceChildren();
  host.hidden = false;
  const viewer = options.viewer || null;
  const report = typeof options.onStatus === "function" ? options.onStatus : () => {};
  let baseBytes = bytes;
  let baseAnalysis;
  try {
    baseAnalysis = analyzeStl(bytes);
  } catch (error) {
    host.hidden = true;
    report(errorText(error), "error");
    return null;
  }
  let currentAnalysis = baseAnalysis;
  let transform = { scale: 1, centerOnBuildPlate: false };
  const exportNameBase =
    String(options.fileName || "proxima-part.stl")
      .replace(/\.(stl|scad)$/i, "")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "proxima-part";
  const exportFileName = `${exportNameBase}.stl`;

  const root = htmlEl("section", "stl-checker");
  root.setAttribute("aria-label", "Interactive 3D Viewer & 3D Printing Checker");
  const head = htmlEl("div", "stl-checker-head");
  head.appendChild(htmlEl("span", "stl-checker-title", "Interactive 3D Viewer & 3D Printing Checker"));
  const statusEl = htmlEl("span", "stl-checker-status", "Ready to slice");
  statusEl.setAttribute("role", "status");
  statusEl.setAttribute("aria-live", "polite");
  head.appendChild(statusEl);
  root.appendChild(head);

  const stats = htmlEl("dl", "stl-stats");
  function addStat(label) {
    const cell = htmlEl("div", "stl-stat");
    cell.appendChild(htmlEl("dt", "", label));
    const value = htmlEl("dd", "", "—");
    cell.appendChild(value);
    stats.appendChild(cell);
    return value;
  }
  const bboxStat = addStat("Bounding box");
  const volumeStat = addStat("Estimated volume");
  const trianglesStat = addStat("Triangles");
  const wallStat = addStat("Min wall");
  root.appendChild(stats);

  const warningsList = htmlEl("ul", "stl-warnings");
  warningsList.setAttribute("aria-label", "Printability warnings");
  root.appendChild(warningsList);

  const controls = htmlEl("div", "stl-print-controls");
  const scaleField = htmlEl("fieldset", "stl-scale");
  scaleField.appendChild(htmlEl("legend", "", "Scale Model"));
  const scaleInput = htmlEl("input");
  scaleInput.type = "number";
  scaleInput.min = "1";
  scaleInput.max = "1000";
  scaleInput.step = "1";
  scaleInput.value = "100";
  scaleInput.inputMode = "decimal";
  scaleInput.setAttribute("aria-label", "Scale model value");
  const scaleUnit = htmlEl("select");
  scaleUnit.setAttribute("aria-label", "Scale model unit");
  const percentOption = htmlEl("option", "", "%");
  percentOption.value = "percent";
  const heightOption = htmlEl("option", "", "mm height");
  heightOption.value = "height";
  scaleUnit.append(percentOption, heightOption);
  const scaleApply = htmlEl("button", "btn btn-secondary btn-small", "Apply");
  scaleApply.type = "button";
  scaleApply.setAttribute("aria-label", "Scale Model");
  scaleField.append(scaleInput, scaleUnit, scaleApply);
  const actions = htmlEl("div", "stl-print-actions");
  const centerBtn = htmlEl("button", "btn btn-secondary btn-small", "Center on Build Plate");
  centerBtn.type = "button";
  centerBtn.setAttribute("aria-label", "Center on Build Plate");
  const exportBtn = htmlEl("button", "btn btn-primary btn-small", "Export .stl");
  exportBtn.type = "button";
  exportBtn.setAttribute("aria-label", "Export .stl");
  actions.append(centerBtn, exportBtn);
  controls.append(scaleField, actions);
  root.appendChild(controls);
  host.appendChild(root);

  function setStatus(text, state) {
    statusEl.textContent = text;
    statusEl.dataset.state = state || "";
  }
  function render(analysis, statusText) {
    const wallEstimated = Boolean(analysis.wallCheck && analysis.wallCheck.estimated);
    bboxStat.textContent = stlDimensionsText(analysis);
    volumeStat.textContent = stlVolumeText(analysis);
    trianglesStat.textContent = analysis.triangleCount.toLocaleString("en-US");
    wallStat.textContent = wallEstimated ? `≈ ${stlMetric(analysis.minWallMm)} mm` : "Not estimated";
    warningsList.replaceChildren();
    if (!analysis.warnings.length) {
      const okText = wallEstimated
        ? "Print check passed: manifold mesh, grounded on the build plate, and sampled wall thickness looks printable."
        : "Print check passed for manifold mesh and build plate. Wall thickness was not estimated for this mesh.";
      warningsList.appendChild(htmlEl("li", "stl-warning is-ok", okText));
    } else {
      analysis.warnings.forEach((warning) => {
        const item = htmlEl("li", "stl-warning", warning.text);
        item.dataset.code = warning.code;
        warningsList.appendChild(item);
      });
    }
    if (statusText) setStatus(statusText, analysis.warnings.length ? "warn" : "ok");
    else if (analysis.warnings.length) {
      setStatus(`${analysis.warnings.length} print check warning${analysis.warnings.length === 1 ? "" : "s"}`, "warn");
    } else {
      setStatus("Ready to slice", "ok");
    }
  }
  function syncScaleField(analysis, mode) {
    if (mode) scaleUnit.value = mode;
    if (scaleUnit.value === "height") {
      const baseHeight = baseAnalysis && baseAnalysis.dimensionsMm ? baseAnalysis.dimensionsMm.height : 0;
      if (baseHeight > 0) {
        scaleInput.min = String(Number((baseHeight * PRINT_CHECK_LIMITS.minScale).toPrecision(6)));
        scaleInput.max = String(Number((baseHeight * PRINT_CHECK_LIMITS.maxScale).toPrecision(6)));
        scaleInput.step = baseHeight >= 10 ? "0.1" : "0.01";
      } else {
        scaleInput.min = "0.1";
        scaleInput.max = "2000";
        scaleInput.step = "0.1";
      }
      scaleInput.value = String(Number(analysis.dimensionsMm.height.toPrecision(6)));
    } else {
      scaleInput.min = "1";
      scaleInput.max = "1000";
      scaleInput.step = "1";
      const percent = Math.round((analysis.transform ? analysis.transform.scale : 1) * 10000) / 100;
      scaleInput.value = String(Number(percent.toFixed(2)));
    }
  }
  function updateTransform(nextOptions, statusBuilder) {
    const next = {
      scale: nextOptions && nextOptions.scale != null ? nextOptions.scale : transform.scale,
      centerOnBuildPlate:
        nextOptions && nextOptions.centerOnBuildPlate != null
          ? nextOptions.centerOnBuildPlate
          : transform.centerOnBuildPlate,
    };
    let transformed;
    try {
      transformed = transformAnalysis(baseAnalysis, next);
    } catch (error) {
      setStatus(errorText(error), "error");
      return null;
    }
    transform = {
      scale: transformed.transform.scale,
      centerOnBuildPlate: transformed.transform.centerOnBuildPlate,
    };
    currentAnalysis = transformed;
    render(transformed);
    if (statusBuilder) setStatus(statusBuilder(transformed), transformed.warnings.length ? "warn" : "ok");
    syncScaleField(transformed);
    if (viewer && typeof viewer.applyModelTransform === "function") viewer.applyModelTransform(transform);
    return transformed;
  }

  scaleUnit.addEventListener("change", () => syncScaleField(currentAnalysis, scaleUnit.value));
  scaleInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      scaleApply.click();
    }
  });
  scaleApply.addEventListener("click", () => {
    let spec;
    try {
      spec = resolveScale(baseAnalysis, scaleUnit.value, scaleInput.value);
    } catch (error) {
      setStatus(errorText(error), "error");
      return;
    }
    const label = spec.mode === "height" ? `${stlMetric(spec.targetHeightMm)} mm height` : `${stlMetric(spec.percent)}%`;
    const transformed = updateTransform({ scale: spec.scale }, (analysis) => `Scaled to ${label} · ${stlDimensionsText(analysis)}`);
    if (transformed) report(`Model scaled to ${label}.`, "ok");
  });
  centerBtn.addEventListener("click", () => {
    const transformed = updateTransform(
      { centerOnBuildPlate: true },
      (analysis) => `Centered on build plate · ${stlDimensionsText(analysis)}`,
    );
    if (transformed) report("Model centered on the build plate at X/Y zero and Z zero.", "ok");
  });
  exportBtn.addEventListener("click", async () => {
    try {
      const outBytes = exportBinaryStl(baseBytes, transform);
      const saved = await saveExportedStl(exportFileName, outBytes);
      if (saved.where === "cancelled") {
        setStatus("Export cancelled.", "info");
        return;
      }
      const label = `${exportFileName} · ${stlDimensionsText(currentAnalysis)} · ${stlVolumeText(currentAnalysis)}`;
      setStatus(`Exported ${label}`, currentAnalysis.warnings.length ? "warn" : "ok");
      report(`Exported ${exportFileName}. ${stlDimensionsText(currentAnalysis)}, ${stlVolumeText(currentAnalysis)}.`, "ok");
    } catch (error) {
      setStatus(errorText(error), "error");
    }
  });

  render(baseAnalysis);
  syncScaleField(baseAnalysis, "percent");
  return {
    dispose() {
      host.replaceChildren();
      host.hidden = true;
    },
  };
}

function disposeModelViewer() {
  if (state.model.checker) {
    try {
      state.model.checker.dispose();
    } catch {
      /* checker may already be gone */
    }
    state.model.checker = null;
  }
  if (dom.modelChecker) {
    dom.modelChecker.replaceChildren();
    dom.modelChecker.hidden = true;
  }
  if (state.model.viewer) {
    try {
      state.model.viewer.dispose();
    } catch {
      /* viewer may already be gone */
    }
    state.model.viewer = null;
  }
  if (dom.modelViewer) dom.modelViewer.hidden = true;
}

function mountModelChecker(bytes, fallbackName = "proxima-part.stl") {
  if (!dom.modelChecker) return;
  if (state.model.checker) {
    try {
      state.model.checker.dispose();
    } catch {
      /* previous checker already cleared */
    }
    state.model.checker = null;
  }
  state.model.checker = attachStlChecker(dom.modelChecker, bytes, {
    fileName: state.model.fileName || fallbackName,
    viewer: state.model.viewer,
    onStatus: (message, kind) => setStatus(dom.modelLocalStatus, message, kind),
  });
}

function invalidateModelOutput() {
  disposeModelViewer();
  if (dom.modelLocalResult) dom.modelLocalResult.hidden = true;
  if (dom.modelScadMeta) dom.modelScadMeta.textContent = "LOCAL · edited";
}

function setModelBusy(busy) {
  state.model.busy = busy;
  [dom.modelPreviewBtn, dom.modelCompileBtn, dom.modelHostBtn].forEach((button) => {
    if (!button) return;
    if (busy) setBusy(button, true, "Compiling…");
    else setBusy(button, false);
  });
  if (dom.modelSubmit) dom.modelSubmit.disabled = busy;
  if (dom.modelCancelBtn) dom.modelCancelBtn.hidden = !busy;
}

function currentModelSource() {
  return dom.modelScad ? dom.modelScad.value : "";
}

async function compileModelSource() {
  const source = currentModelSource();
  if (!source.trim()) {
    throw new Error("Build a part or paste OpenSCAD source first.");
  }
  if (state.model.cachedSource === source && state.model.cachedBytes) {
    return { bytes: state.model.cachedBytes, info: state.model.cachedInfo, cached: true };
  }
  const controller = new AbortController();
  state.model.controller = controller;
  try {
    const result = await compileLocalStl(source, {
      workerFactory: () => new OpenScadWorker(),
      signal: controller.signal,
      timeoutMs: 60000,
    });
    const info = {
      triangles: result.triangles,
      size: result.stl.byteLength,
      extents: result.extents || [],
      format: result.format || "binary",
    };
    state.model.cachedSource = source;
    state.model.cachedBytes = result.stl;
    state.model.cachedInfo = info;
    if (dom.modelScadMeta) {
      dom.modelScadMeta.textContent = `LOCAL · ${info.triangles} triangles · ${formatBytes(info.size)}`;
    }
    return { bytes: result.stl, info, cached: false };
  } finally {
    if (state.model.controller === controller) state.model.controller = null;
  }
}

function modelFileName() {
  const base = state.model.fileName || "proxima-part.stl";
  return /\.stl$/i.test(base) ? base : `${base}.stl`;
}

function renderModelLocalResult({ fileName, target, bytes, info, where }) {
  dom.modelLocalResult.replaceChildren();
  dom.modelLocalResult.hidden = false;
  const row = htmlEl("div", "local-result-head");
  const copy = htmlEl("div");
  copy.appendChild(htmlEl("p", "saved-kicker", where === "downloads" ? "Saved to Downloads · Open File" : "LOCAL · OpenSCAD WASM"));
  copy.appendChild(htmlEl("h3", "local-result-title", fileName));
  const meta = htmlEl("div", "saved-meta");
  [
    info ? `${info.triangles} triangles` : "",
    formatBytes(bytes.byteLength),
    info && info.extents && info.extents.length ? `${info.extents.join(" × ")} mm` : "",
    "Local WebAssembly",
  ]
    .filter(Boolean)
    .forEach((text) => meta.appendChild(htmlEl("span", "", text)));
  copy.appendChild(meta);
  if (target) copy.appendChild(htmlEl("p", "saved-path", target));
  row.append(htmlEl("span", "saved-icon", "3D"), copy);
  dom.modelLocalResult.appendChild(row);
  const actions = htmlEl("div", "local-result-actions");
  const open = htmlEl("button", "btn btn-secondary btn-small", "Open File");
  open.type = "button";
  open.hidden = where !== "downloads";
  open.addEventListener("click", async () => {
    try {
      await invoke("desktop_open_download", { filename: fileName });
    } catch (error) {
      setStatus(dom.modelLocalStatus, errorText(error), "error");
    }
  });
  const again = htmlEl("button", "btn btn-secondary btn-small", "Save to Downloads");
  again.type = "button";
  again.addEventListener("click", async () => {
    try {
      const saved = await saveBytesToDownloads(fileName, bytes);
      renderModelLocalResult({ fileName, target: saved, bytes, info, where: "downloads" });
      showLocalToast("Saved to Downloads · Open File", {
        open: () => invoke("desktop_open_download", { filename: fileName }),
      });
      setStatus(dom.modelLocalStatus, `Saved ${fileName} to Downloads.`, "ok");
    } catch (error) {
      setStatus(dom.modelLocalStatus, errorText(error), "error");
    }
  });
  actions.append(open, again);
  dom.modelLocalResult.appendChild(actions);
  dom.modelLocalResult.appendChild(
    htmlEl(
      "p",
      "local-result-note",
      "Compiled on this computer in a fresh OpenSCAD WASM Web Worker. No OpenSCAD install or host backend was needed.",
    ),
  );
}

async function handleModelPreview() {
  if (state.model.busy) return;
  setModelBusy(true);
  setStatus(dom.modelLocalStatus, "Compiling OpenSCAD locally in a fresh Web Worker…", "loading", { spinner: true });
  try {
    const { bytes, info } = await compileModelSource();
    if (!bytes || !bytes.byteLength) throw new Error("The OpenSCAD worker returned an empty STL mesh.");
    dom.modelViewer.hidden = false;
    try {
      disposeModelViewer();
      dom.modelViewer.hidden = false;
      state.model.viewer = await createStlViewer(dom.modelViewerStage, bytes, {
        fileName: state.model.fileName || "proxima-part.stl",
      });
      mountModelChecker(bytes, state.model.fileName || "proxima-part.stl");
    } catch (previewError) {
      disposeModelViewer();
      mountModelChecker(bytes, state.model.fileName || "proxima-part.stl");
      setStatus(
        dom.modelLocalStatus,
        `STL compiled (${info.triangles} triangles), but 3D preview needs WebGL in this window. Stats, scaling, and export still work below.`,
        "warn",
      );
      return;
    }
    const extents = info.extents && info.extents.length ? ` · ${info.extents.join(" × ")} mm` : "";
    if (dom.modelViewerMeta) dom.modelViewerMeta.textContent = `${info.triangles} triangles${extents}`;
    setStatus(
      dom.modelLocalStatus,
      `3D preview ready (${info.triangles} triangles, ${formatBytes(bytes.byteLength)}). Drag to orbit, scroll to zoom.`,
      "ok",
    );
  } catch (error) {
    if (error && error.name === "AbortError") {
      setStatus(dom.modelLocalStatus, "Compile cancelled. No worker is still running.", "info");
    } else {
      setStatus(dom.modelLocalStatus, errorText(error), "error");
    }
  } finally {
    setModelBusy(false);
  }
}

async function handleModelCompile() {
  if (state.model.busy) return;
  setModelBusy(true);
  setStatus(dom.modelLocalStatus, "Compiling OpenSCAD locally in a fresh Web Worker…", "loading", { spinner: true });
  try {
    const { bytes, info } = await compileModelSource();
    const fileName = modelFileName();
    if (isTauriRuntime()) {
      let target = "";
      let usedDownloads = true;
      try {
        target = await saveBytesToDownloads(fileName, bytes);
      } catch (downloadError) {
        usedDownloads = false;
        target = await saveBytesWithDialog(fileName, bytes, "STL 3D model");
        if (!target) {
          setStatus(dom.modelLocalStatus, "Save cancelled. The STL was compiled but was not written to disk.", "info");
          return;
        }
      }
      setStatus(dom.modelLocalStatus, `STL ready and saved to ${target || "Downloads"}.`, "ok");
      renderModelLocalResult({ fileName, target, bytes, info, where: usedDownloads ? "downloads" : "dialog" });
      if (usedDownloads) {
        showLocalToast("Saved to Downloads · Open File", {
          open: () => invoke("desktop_open_download", { filename: fileName }),
        });
      }
    } else {
      downloadBytesInBrowser(fileName, bytes, "model/stl");
      setStatus(dom.modelLocalStatus, `Downloaded ${fileName} (${formatBytes(bytes.byteLength)}).`, "ok");
      renderModelLocalResult({ fileName, target: "", bytes, info, where: "browser" });
    }
  } catch (error) {
    if (error && error.name === "AbortError") {
      setStatus(dom.modelLocalStatus, "Compile cancelled. No worker is still running.", "info");
    } else {
      setStatus(dom.modelLocalStatus, errorText(error), "error");
    }
  } finally {
    setModelBusy(false);
  }
}

async function handleModelSubmit(event) {
  event.preventDefault();
  if (state.model.busy) return;
  const mode = modelMode();
  if (!dom.modelForm.reportValidity()) return;
  try {
    let scad = "";
    if (mode === "prompt") {
      const prompt = dom.modelPrompt.value.trim();
      if (!prompt) {
        setStatus(dom.modelLocalStatus, "Describe the part you want to build.", "error");
        dom.modelPrompt.focus();
        return;
      }
      scad = generateLocalPromptScad(prompt);
      state.model.fileName = `${slugify(prompt, "proxima-part")}.stl`;
    } else {
      const payload = readModelDimensions();
      scad = generateStandScad(payload);
      state.model.fileName = `proxima-stand-${payload.width}x${payload.depth}x${payload.height}.stl`;
    }
    scad = validateScadSource(scad);
    dom.modelScad.value = scad;
    state.model.cachedSource = "";
    state.model.cachedBytes = null;
    state.model.cachedInfo = null;
    invalidateModelOutput();
    if (dom.modelResult) dom.modelResult.hidden = true;
    if (dom.modelStatus) dom.modelStatus.hidden = true;
    if (dom.modelScadMeta) dom.modelScadMeta.textContent = "LOCAL · ready";
    setStatus(
      dom.modelLocalStatus,
      "OpenSCAD source ready. Choose Preview 3D, or Compile & Download .stl to build it on this computer.",
      "ok",
    );
  } catch (error) {
    if (error && error.field) {
      setStatus(dom.modelLocalStatus, error.message, "error");
      error.field.focus();
    } else {
      setStatus(dom.modelLocalStatus, errorText(error), "error");
    }
  }
}

async function handleHostModel() {
  if (!isHostConnected()) {
    setStatus(dom.modelLocalStatus, "Connect to a host first. Local OpenSCAD WASM works offline.", "info");
    return;
  }
  const mode = modelMode();
  let payload;
  let fallbackName;
  try {
    if (mode === "prompt") {
      const prompt = dom.modelPrompt.value.trim();
      if (!prompt) {
        setStatus(dom.modelLocalStatus, "Describe the part first.", "error");
        dom.modelPrompt.focus();
        return;
      }
      payload = { prompt };
      fallbackName = "proxima-part.stl";
    } else {
      payload = readModelDimensions();
      fallbackName = `proxima-stand-${payload.width}x${payload.depth}x${payload.height}.stl`;
    }
  } catch (error) {
    setStatus(dom.modelLocalStatus, errorText(error), "error");
    if (error && error.field) error.field.focus();
    return;
  }
  setModelBusy(true);
  setStatus(dom.modelLocalStatus, "Asking the connected host for OpenSCAD…", "loading", { spinner: true });
  try {
    const response = await apiFetch(
      "/api/model",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "model/stl, application/octet-stream, application/json" },
        body: JSON.stringify(payload),
      },
      180000,
    );
    const buffer = await response.arrayBuffer();
    if (!buffer || buffer.byteLength === 0) throw new Error("The host returned an empty STL file.");
    const bytes = new Uint8Array(buffer);
    const info = parseStlBytes(bytes);
    const headerName = filenameFromHeaders(response.headers, fallbackName);
    const fileName = /\.stl$/i.test(headerName) ? headerName : `${headerName}.stl`;
    state.model.cachedSource = "";
    state.model.cachedBytes = null;
    state.model.cachedInfo = null;
    state.model.fileName = fileName;
    disposeModelViewer();
    dom.modelViewer.hidden = false;
    try {
      state.model.viewer = await createStlViewer(dom.modelViewerStage, bytes, { fileName });
      mountModelChecker(bytes, fileName);
    } catch {
      disposeModelViewer();
      dom.modelViewer.hidden = true;
    }
    if (!state.model.viewer) mountModelChecker(bytes, fileName);
    if (dom.modelViewerMeta) dom.modelViewerMeta.textContent = `${info.triangles} triangles · host OpenSCAD`;
    setStatus(
      dom.modelLocalStatus,
      `Host OpenSCAD returned ${info.triangles} triangles (${formatBytes(bytes.byteLength)}). Choose where to save it.`,
      "ok",
    );
    const target = await saveBytesWithDialog(fileName, bytes, "STL 3D model");
    if (target) {
      renderSavedCard(dom.modelResult, {
        icon: "cube",
        kicker: "Saved to disk · host OpenSCAD",
        path: target,
        meta: [`${info.triangles} triangles`, formatBytes(bytes.byteLength), "in millimetres"],
        note: "The host has native OpenSCAD installed. Local WASM compilation remains available offline.",
      });
      setStatus(dom.modelLocalStatus, `Saved ${baseName(target)}.`, "ok");
    }
  } catch (error) {
    setStatus(
      dom.modelLocalStatus,
      `Host OpenSCAD fallback unavailable. Local OpenSCAD WASM still works. ${errorText(error)}`,
      "warn",
    );
  } finally {
    setModelBusy(false);
  }
}

function initModel() {
  dom.modelModes.forEach((input) => input.addEventListener("change", syncModelMode));
  syncModelMode();
  dom.modelForm.addEventListener("submit", handleModelSubmit);
  if (dom.modelPreviewBtn) dom.modelPreviewBtn.addEventListener("click", handleModelPreview);
  if (dom.modelCompileBtn) dom.modelCompileBtn.addEventListener("click", handleModelCompile);
  if (dom.modelCancelBtn) {
    dom.modelCancelBtn.addEventListener("click", () => {
      if (state.model.controller) state.model.controller.abort();
    });
  }
  if (dom.modelHostBtn) dom.modelHostBtn.addEventListener("click", handleHostModel);
  if (dom.modelScad) {
    dom.modelScad.addEventListener("input", () => {
      if (state.model.busy) return;
      invalidateModelOutput();
      if (dom.modelScad.value.trim()) {
        setStatus(dom.modelLocalStatus, "Source edited. Preview or compile to use the new model.", "info");
      } else {
        setStatus(dom.modelLocalStatus, "", "info");
      }
    });
  }
  if (dom.modelViewerReset) {
    dom.modelViewerReset.addEventListener("click", () => {
      if (state.model.viewer) state.model.viewer.resetCamera();
    });
  }
  if (dom.modelViewerWire) {
    dom.modelViewerWire.addEventListener("click", () => {
      if (!state.model.viewer) return;
      const next = dom.modelViewerWire.getAttribute("aria-pressed") !== "true";
      dom.modelViewerWire.setAttribute("aria-pressed", String(next));
      state.model.viewer.setWireframe(next);
    });
  }
  if (dom.modelViewerMaterial) {
    dom.modelViewerMaterial.addEventListener("click", () => {
      if (!state.model.viewer || typeof state.model.viewer.cycleAppearance !== "function") return;
      const preset = state.model.viewer.cycleAppearance();
      dom.modelViewerMaterial.textContent = `Material: ${preset && preset.name ? preset.name : "Clay"}`;
      dom.modelViewerMaterial.setAttribute("aria-label", `Switch lighting and material (current: ${preset && preset.name ? preset.name : "Clay"})`);
    });
  }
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
  applyGeneralChatHeader();
  if (typeof projectState !== "undefined" && projectState.loaded) renderProjectContextUI();
}

/* ---- Unified chat -------------------------------------------------------- */

function chatComposerStatus(message, kind = "info", timeout = 0) {
  setStatus(dom.chatPasteStatus, message, kind);
  clearTimeout(chatComposerStatus.timer);
  if (message && timeout) {
    chatComposerStatus.timer = setTimeout(() => {
      if (dom.chatPasteStatus && dom.chatPasteStatus.dataset.state === kind) {
        setStatus(dom.chatPasteStatus, "", "info");
      }
    }, timeout);
  }
}

function releaseChatAttachment(item) {
  if (!item || !item.previewUrl) return;
  try {
    URL.revokeObjectURL(item.previewUrl);
  } catch {
    /* object URL may already be released */
  }
  item.previewUrl = "";
}

function renderChatAttachments() {
  if (!dom.chatAttachments) return;
  dom.chatAttachments.replaceChildren();
  if (!state.chat.attachments.length) {
    dom.chatAttachments.hidden = true;
    return;
  }
  dom.chatAttachments.hidden = false;
  state.chat.attachments.forEach((item) => {
    const chip = htmlEl("span", "chat-attachment-chip");
    if (item.previewUrl) {
      const img = document.createElement("img");
      img.className = "chat-attachment-thumb";
      img.src = item.previewUrl;
      img.alt = `Preview of ${item.name}`;
      chip.appendChild(img);
    }
    const copy = htmlEl("span", "chat-attachment-copy");
    copy.appendChild(htmlEl("strong", "chat-attachment-name", item.name));
    const detail =
      item.status === "uploading"
        ? "Uploading…"
        : item.width && item.height
          ? `${item.width}×${item.height} · ${formatBytes(item.size)}`
          : formatBytes(item.size);
    copy.appendChild(htmlEl("small", "chat-attachment-state", detail || "Image"));
    chip.appendChild(copy);
    const remove = htmlEl("button", "chat-attachment-remove", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove attachment ${item.name}`);
    remove.title = "Remove attachment";
    remove.addEventListener("click", () => {
      item.removed = true;
      const index = state.chat.attachments.indexOf(item);
      if (index !== -1) state.chat.attachments.splice(index, 1);
      releaseChatAttachment(item);
      renderChatAttachments();
      setStatus(dom.chatPasteStatus, "", "info");
      if (dom.chatInput) dom.chatInput.focus();
    });
    chip.appendChild(remove);
    dom.chatAttachments.appendChild(chip);
  });
}

function chatImageExtension(file) {
  const mime = String(file && file.type ? file.type : "").toLowerCase();
  if (CHAT_IMAGE_MIME[mime]) return CHAT_IMAGE_MIME[mime];
  const ext = extOf(file && file.name ? file.name : "").toLowerCase();
  if (CHAT_IMAGE_EXTENSIONS.has(ext)) return ext === "jpeg" ? "jpg" : ext;
  return "png";
}

function clipboardImageFiles(dataTransfer) {
  const files = [];
  const items = dataTransfer && dataTransfer.items ? Array.from(dataTransfer.items) : [];
  items.forEach((entry) => {
    if (!entry || entry.kind !== "file") return;
    const type = String(entry.type || "").toLowerCase();
    if (!type.startsWith("image/")) return;
    const file = typeof entry.getAsFile === "function" ? entry.getAsFile() : null;
    if (file) files.push(file);
  });
  if (!files.length && dataTransfer && dataTransfer.files) {
    Array.from(dataTransfer.files).forEach((file) => {
      if (String(file.type || "").toLowerCase().startsWith("image/")) files.push(file);
    });
  }
  return files;
}

function buildMultipartBody(fieldName, filename, mime, bytes) {
  const boundary = `----ProximaBoundary${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const encoder = new TextEncoder();
  const safeName = String(filename).replace(/["\r\n]/g, "_");
  const head = encoder.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${safeName}"\r\nContent-Type: ${mime || "application/octet-stream"}\r\n\r\n`,
  );
  const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head, 0);
  body.set(bytes, head.length);
  body.set(tail, head.length + bytes.length);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

async function uploadChatAttachment(file) {
  if (!file) return false;
  const activeCount = state.chat.attachments.filter((item) => !item.removed).length;
  const mime = String(file.type || "").toLowerCase();
  const guessedExt = extOf(file.name || "").toLowerCase();
  if (!mime.startsWith("image/") && !CHAT_IMAGE_EXTENSIONS.has(guessedExt)) {
    chatComposerStatus("Paste or attach an image file, such as PNG, JPG, GIF, WebP, BMP, or SVG.", "error", 7000);
    return false;
  }
  if (activeCount >= MAX_CHAT_ATTACHMENTS) {
    chatComposerStatus(`Attach up to ${MAX_CHAT_ATTACHMENTS} images in one message.`, "error", 6000);
    return false;
  }
  if (typeof file.size === "number" && file.size > MAX_CHAT_ATTACHMENT_BYTES) {
    chatComposerStatus("That image is too large. The limit is 10 MB per image.", "error", 6000);
    return false;
  }
  if (file.size === 0) {
    chatComposerStatus("That image is empty.", "error", 5000);
    return false;
  }
  const ext = chatImageExtension(file);
  const resolvedMime = mime || `image/${ext === "jpg" ? "jpeg" : ext}`;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const cleanBase = sanitizeFilename(file.name || `screenshot-${stamp}`) || `screenshot-${stamp}`;
  const name = /\.[A-Za-z0-9]+$/.test(cleanBase) ? cleanBase : `${cleanBase}.${ext === "jpg" ? "jpeg" : ext}`;
  state.chat.attachmentSeq += 1;
  const item = {
    localId: `chat-attachment-${state.chat.attachmentSeq}`,
    id: "",
    name,
    mime: resolvedMime,
    size: Number(file.size) || 0,
    kind: "image",
    status: "uploading",
    previewUrl: URL.createObjectURL(file),
    width: 0,
    height: 0,
    removed: false,
  };
  state.chat.attachments.push(item);
  renderChatAttachments();
  chatComposerStatus(`Attaching ${name}…`, "loading", 0);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const multipart = buildMultipartBody("file", name, resolvedMime, bytes);
    const response = await apiFetch(
      "/api/attachments",
      {
        method: "POST",
        headers: { "Content-Type": multipart.contentType, Accept: "application/json" },
        body: multipart.body,
      },
      60000,
    );
    const data = await response.json().catch(() => null);
    if (!data) throw new Error("The backend returned an empty attachment response.");
    const raw = data.attachment || data;
    item.id = raw.id || item.localId;
    item.name = raw.name || item.name;
    item.mime = raw.mime || item.mime;
    item.size = Number(raw.size != null ? raw.size : item.size) || item.size;
    if (raw.width && raw.height) {
      item.width = Number(raw.width);
      item.height = Number(raw.height);
    }
    item.status = "ready";
    if (!item.removed) {
      renderChatAttachments();
      chatComposerStatus(`Attached ${item.name}.`, "ok", 4000);
    }
    return true;
  } catch (error) {
    const index = state.chat.attachments.indexOf(item);
    if (index !== -1) state.chat.attachments.splice(index, 1);
    const wasRemoved = item.removed;
    item.removed = true;
    releaseChatAttachment(item);
    renderChatAttachments();
    if (!wasRemoved) {
      chatComposerStatus(`Could not attach ${name}. ${errorText(error)}`, "error", 7000);
    }
    return false;
  }
}

async function addChatImageFiles(files) {
  const list = Array.from(files || []).filter(Boolean);
  if (!list.length) return false;
  let any = false;
  for (const file of list) {
    const ok = await uploadChatAttachment(file);
    any = any || ok;
  }
  if (dom.chatInput) dom.chatInput.focus();
  return any;
}

function insertPromptText(raw) {
  if (!dom.chatInput) return;
  const text = String(raw == null ? "" : raw).replace(/\r\n?/g, "\n");
  const value = dom.chatInput.value || "";
  const start = typeof dom.chatInput.selectionStart === "number" ? dom.chatInput.selectionStart : value.length;
  const end = typeof dom.chatInput.selectionEnd === "number" ? dom.chatInput.selectionEnd : value.length;
  const before = value.slice(0, start);
  const after = value.slice(end);
  const room = Math.max(0, MAX_CHAT_INPUT_CHARS - before.length - after.length);
  const trimmed = text.length > room;
  const inserted = trimmed ? text.slice(0, room) : text;
  dom.chatInput.value = before + inserted + after;
  const caret = before.length + inserted.length;
  dom.chatInput.focus();
  try {
    dom.chatInput.setSelectionRange(caret, caret);
  } catch {
    /* selection is optional */
  }
  if (trimmed) {
    chatComposerStatus(`Pasted text was trimmed to fit the ${MAX_CHAT_INPUT_CHARS.toLocaleString()} character limit.`, "error", 6000);
  } else {
    chatComposerStatus("Pasted text from the clipboard.", "ok", 3000);
  }
}

async function quickAskClipboard() {
  chatComposerStatus("", "info", 0);
  const clipboard = navigator.clipboard;
  if (!clipboard) {
    chatComposerStatus(
      "Clipboard access is not available here. Press Ctrl+V inside the message box, or use your screenshot tool and copy again.",
      "error",
      8000,
    );
    if (dom.chatInput) dom.chatInput.focus();
    return;
  }
  let permissionDenied = false;
  let readItemsFailed = false;
  if (typeof clipboard.read === "function") {
    try {
      const items = await clipboard.read();
      const files = [];
      for (const item of items) {
        const types = Array.isArray(item.types) ? item.types : [];
        const imageType = types.find((type) => String(type).toLowerCase().startsWith("image/"));
        if (!imageType) continue;
        try {
          const blob = await item.getType(imageType);
          const ext = CHAT_IMAGE_MIME[String(imageType).toLowerCase()] || "png";
          const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
          files.push(new File([blob], `screenshot-${stamp}.${ext}`, { type: imageType }));
        } catch {
          /* try the next clipboard item */
        }
      }
      if (files.length) {
        await addChatImageFiles(files);
        return;
      }
      let text = "";
      for (const item of items) {
        const types = Array.isArray(item.types) ? item.types : [];
        if (!types.includes("text/plain")) continue;
        try {
          text = await (await item.getType("text/plain")).text();
        } catch {
          text = "";
        }
        if (text) break;
      }
      if (!text && typeof clipboard.readText === "function") text = await clipboard.readText();
      if (text && text.trim()) {
        insertPromptText(text);
        return;
      }
      chatComposerStatus("Clipboard is empty. Copy a screenshot or text, then try again.", "info", 4000);
      return;
    } catch (error) {
      const name = error && error.name ? error.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") permissionDenied = true;
      readItemsFailed = true;
    }
  }
  if (typeof clipboard.readText === "function") {
    try {
      const text = await clipboard.readText();
      if (text && text.trim()) {
        insertPromptText(text);
        return;
      }
    } catch (error) {
      const name = error && error.name ? error.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") permissionDenied = true;
    }
  }
  if (permissionDenied) {
    chatComposerStatus(
      "Clipboard permission was denied. Press Ctrl+V inside the message box, or copy the screenshot again and retry.",
      "error",
      8000,
    );
  } else if (readItemsFailed) {
    chatComposerStatus("Could not read the clipboard. Press Ctrl+V inside the message box to paste a screenshot or text.", "error", 8000);
  } else {
    chatComposerStatus("Clipboard is empty. Copy a screenshot or text, then try again.", "info", 4000);
  }
  if (dom.chatInput) dom.chatInput.focus();
}

function loadChatCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(CHAT_CACHE_STORAGE_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item) => item && typeof item === "object" && typeof item.text === "string")
      .slice(-CHAT_CACHE_LIMIT)
      .map((item) => {
        const message = {
          role: item.role === "user" ? "user" : "assistant",
          text: item.text,
          badge: typeof item.badge === "string" ? item.badge : "",
          provider: typeof item.provider === "string" ? item.provider : "",
          artifacts: Array.isArray(item.artifacts) ? item.artifacts.filter((art) => art && art.name && art.url) : [],
          scad: typeof item.scad === "string" ? item.scad : "",
          deck: item.deck && typeof item.deck === "object" && !Array.isArray(item.deck) ? item.deck : null,
          error: Boolean(item.error),
          attachments: Array.isArray(item.attachments)
            ? item.attachments.filter((att) => att && typeof att.name === "string").slice(0, MAX_CHAT_ATTACHMENTS)
            : [],
        };
        const routing = extractAssistantRouting(item, null);
        if (routing) message.routing = routing;
        const research = SpacesLib && SpacesLib.normalizeResearchState ? SpacesLib.normalizeResearchState(item.research) : null;
        if (research) message.research = research;
        const report = SpacesLib && SpacesLib.normalizeResearchReport ? SpacesLib.normalizeResearchReport(item.report) : null;
        if (report) message.report = report;
        if (item.researchCollapsed === true) message.researchCollapsed = true;
        return message;
      });
  } catch {
    return [];
  }
}

function persistChatCache() {
  if (typeof projectState !== "undefined" && projectState.loaded) {
    // AppData/proxima/projects.json is the single chat owner after migration.
    persistActiveChatRecord();
    return;
  }
  try {
    localStorage.setItem(CHAT_CACHE_STORAGE_KEY, JSON.stringify(state.chat.messages.slice(-CHAT_CACHE_LIMIT)));
  } catch {
    /* Cached history is optional. */
  }
}


/* ---- Smart Routing reply pill + Retry with… switcher ---------------------- */

function extractAssistantRouting(done, resultObj) {
  const raw = (done && done.routing) || (resultObj && resultObj.routing) || null;
  if (!raw || typeof raw !== "object" || typeof raw.pill !== "string" || !raw.pill.trim()) return null;
  const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
  const targets = (Array.isArray(raw.retry_targets) ? raw.retry_targets : [])
    .filter((item) => item && typeof item.id === "string" && item.id.trim())
    .slice(0, 12)
    .map((item) => ({
      id: text(item.id, 40),
      label: text(item.label || item.id, 80),
      kind: text(item.kind, 24),
      available: item.available === true,
      current: item.current === true,
    }));
  return {
    pill: text(raw.pill.trim(), 140),
    intent: text(raw.intent, 40),
    intent_label: text(raw.intent_label, 60),
    best_for: text(raw.best_for, 60),
    matched: text(raw.matched, 160),
    category: text(raw.category, 30),
    provider: text(raw.provider, 48),
    target: text(raw.target, 48),
    target_label: text(raw.target_label, 80),
    local_only: raw.local_only === true,
    retryable: raw.retryable === true,
    retry_targets: targets,
  };
}

function assistantMessageFromDone(done, knowledgeResults = []) {
  const resultObj = done && done.result && typeof done.result === "object" ? done.result : {};
  let reply = "";
  if (done && typeof done.result === "string") reply = done.result;
  else if (done && done.result && typeof done.result === "object") {
    reply = done.result.markdown || done.result.reply || done.result.final || "";
  }
  if (!reply) reply = "Done. The task finished on the backend, but it returned no text.";
  const scadSource =
    (typeof resultObj.scad === "string" && resultObj.scad.trim()) ||
    (typeof done.scad === "string" && done.scad.trim()) ||
    extractScadFromText(reply) ||
    "";
  const deckData =
    resultObj.deck && typeof resultObj.deck === "object" && !Array.isArray(resultObj.deck)
      ? resultObj.deck
      : null;
  const assistantMessage = {
    role: "assistant",
    text: reply,
    badge: (done && (done.route_badge || done.badge)) || resultObj.route_badge || "",
    provider: (done && done.provider) || "",
    artifacts: Array.isArray(done && done.artifacts) ? done.artifacts : [],
    scad: scadSource || "",
    deck: deckData,
  };
  const routing = extractAssistantRouting(done, resultObj);
  if (routing) assistantMessage.routing = routing;
  const research = SpacesLib && SpacesLib.normalizeResearchState ? SpacesLib.normalizeResearchState(done && done.research) : null;
  if (research) assistantMessage.research = research;
  const report = SpacesLib && SpacesLib.normalizeResearchReport ? SpacesLib.normalizeResearchReport(resultObj.report) : null;
  if (report) assistantMessage.report = report;
  if (knowledgeShelf) {
    const sources = knowledgeShelf.sourcesForMessage(resultObj.knowledge_sources, knowledgeResults);
    if (sources.length) assistantMessage.sources = sources;
  }
  return assistantMessage;
}

function closeRetryMenus(returnFocus = false) {
  let focusToggle = null;
  document.querySelectorAll(".chat-retry-menu").forEach((menu) => {
    if (returnFocus && menu.classList.contains("is-floating") && menu.__retryToggle) {
      focusToggle = menu.__retryToggle;
    }
    menu.hidden = true;
    if (menu.classList.contains("is-floating")) menu.remove();
  });
  document.querySelectorAll(".chat-retry-toggle").forEach((toggle) => {
    if (!toggle.disabled) toggle.setAttribute("aria-expanded", "false");
  });
  if (focusToggle && focusToggle.isConnected && !focusToggle.disabled) {
    focusToggle.focus({ preventScroll: true });
  }
}

function openFloatingRetryMenu(menu, toggle) {
  menu.__retryToggle = toggle;
  if (!menu.isConnected) {
    menu.classList.add("is-floating");
    document.body.appendChild(menu);
  }
  menu.hidden = false;
  toggle.setAttribute("aria-expanded", "true");
  menu.style.left = "0px";
  menu.style.top = "0px";
  const toggleRect = toggle.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 8;
  const maxLeft = Math.max(margin, window.innerWidth - menuRect.width - margin);
  const left = Math.min(Math.max(margin, toggleRect.right - menuRect.width), maxLeft);
  let top = toggleRect.bottom + 6;
  if (top + menuRect.height > window.innerHeight - margin) {
    top = Math.max(margin, toggleRect.top - menuRect.height - 6);
  }
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
  const first = menu.querySelector("button:not(:disabled)");
  if (first && typeof first.focus === "function") first.focus({ preventScroll: true });
}

function buildRoutingBar(message, messageIndex) {
  const routing = message && message.routing && typeof message.routing === "object" ? message.routing : null;
  if (!routing || typeof routing.pill !== "string" || !routing.pill.trim()) return null;
  const bar = htmlEl("div", "chat-route-bar");
  const pill = htmlEl("span", "chat-route-pill", routing.pill);
  pill.dataset.intent = routing.intent || "";
  const reasons = [];
  if (routing.matched) reasons.push(routing.matched);
  if (routing.intent_label) reasons.push(`Intent: ${routing.intent_label}`);
  pill.title = reasons.join(" · ") || routing.pill;
  bar.appendChild(pill);

  const retryWrap = htmlEl("div", "chat-retry");
  const retryingLabel = typeof message.retryingLabel === "string" ? message.retryingLabel : "";
  const toggle = htmlEl("button", "chat-retry-toggle", retryingLabel ? `Retrying with ${retryingLabel}…` : "Retry with…");
  toggle.type = "button";
  const menuId = `chat-retry-menu-${messageIndex}`;
  toggle.setAttribute("aria-haspopup", "menu");
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", menuId);
  toggle.setAttribute("aria-label", `Retry this prompt with another provider. ${routing.pill}`);
  if (retryingLabel) {
    toggle.disabled = true;
    toggle.dataset.retrying = "1";
  }
  const menu = htmlEl("div", "chat-retry-menu");
  menu.id = menuId;
  menu.setAttribute("role", "menu");
  menu.hidden = true;

  const targets = Array.isArray(routing.retry_targets) ? routing.retry_targets : [];
  if (!targets.length) {
    menu.appendChild(
      htmlEl(
        "p",
        "chat-retry-note",
        routing.local_only
          ? "Local-only route. This task runs on this computer and never calls a cloud provider."
          : "No other providers are available for this route.",
      ),
    );
    const settings = htmlEl("button", "chat-retry-settings", "Open Smart Routing");
    settings.type = "button";
    settings.setAttribute("role", "menuitem");
    settings.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeRetryMenus();
      openSmartRoutingSettings();
    });
    menu.appendChild(settings);
  } else {
    targets.forEach((target) => {
      const item = htmlEl("button", `chat-retry-item${target.current ? " is-current" : ""}`);
      item.type = "button";
      item.setAttribute("role", "menuitem");
      item.dataset.provider = target.id;
      item.disabled = Boolean(target.current || !target.available || retryingLabel);
      item.appendChild(htmlEl("span", "chat-retry-item-label", target.label || target.id));
      const hint = target.current ? "Current" : target.available ? "Run again" : "Not enabled";
      if (!target.current && !target.available) item.title = "Set up this provider in Settings → Providers.";
      item.appendChild(htmlEl("span", "chat-retry-item-hint", hint));
      item.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeRetryMenus();
        retryAssistantMessage(messageIndex, target.id, target.label || target.id);
      });
      menu.appendChild(item);
    });
    if (targets.every((target) => target.current || !target.available)) {
      menu.appendChild(
        htmlEl(
          "p",
          "chat-retry-note",
          "No other providers are enabled. Add a provider in Settings → Providers, then retry.",
        ),
      );
    }
  }
  toggle.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const willOpen = menu.hidden || !menu.isConnected;
    closeRetryMenus();
    if (willOpen) openFloatingRetryMenu(menu, toggle);
  });
  menu.addEventListener("click", (event) => event.stopPropagation());
  menu.addEventListener("keydown", (event) => {
    const items = [...menu.querySelectorAll("button:not(:disabled)")];
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeRetryMenus();
      if (toggle.isConnected && !toggle.disabled) toggle.focus({ preventScroll: true });
      return;
    }
    if (!items.length) return;
    const current = items.indexOf(document.activeElement);
    let nextIndex = null;
    if (event.key === "ArrowDown") nextIndex = current < 0 ? 0 : (current + 1) % items.length;
    else if (event.key === "ArrowUp") nextIndex = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = items.length - 1;
    else if (event.key === "Tab") {
      closeRetryMenus();
      return;
    }
    if (nextIndex !== null) {
      event.preventDefault();
      items[nextIndex].focus({ preventScroll: true });
    }
  });
  retryWrap.append(toggle);
  bar.appendChild(retryWrap);
  return bar;
}

async function retryAssistantMessage(messageIndex, providerId, providerLabelText) {
  if (state.chat.busy) {
    chatComposerStatus("Wait for the current reply to finish before retrying.", "info", 4000);
    return;
  }
  const message = state.chat.messages[messageIndex];
  if (!message || message.role !== "assistant" || !message.routing) return;
  const userMessage = state.chat.messages
    .slice(0, messageIndex)
    .reverse()
    .find((item) => item && item.role === "user" && typeof item.text === "string");
  if (!userMessage) {
    chatComposerStatus("Could not find the prompt for this reply.", "info", 4000);
    return;
  }
  const prompt = userMessage.text;
  const previous = { ...message };
  const label = providerLabelText || providerId;
  message.retryingLabel = label;
  state.chat.busy = true;
  setBusy(dom.chatSend, true, "Retrying…");
  renderChat();
  chatComposerStatus(`Retrying the same prompt with ${label}…`, "info", 0);
  let retryKnowledgeResults = [];
  try {
    const payload = { message: prompt, preferred_target: providerId, local_skills: localSkillsForChat() };
    const retryAttachments = (Array.isArray(userMessage.attachments) ? userMessage.attachments : [])
      .filter((item) => item && item.id && item.name)
      .map((item) => ({
        id: item.id,
        name: item.name,
        mime: item.mime || "application/octet-stream",
        size: item.size || 0,
        kind: item.kind || "file",
      }));
    if (retryAttachments.length) payload.attachments = retryAttachments;
    const project = activeProject();
    if (project) {
      const projectContext = SpacesLib.buildProjectContext(project);
      if (projectContext) payload.project = projectContext;
      if (project.defaultSkill && project.defaultSkill !== "auto") payload.project_skill = project.defaultSkill;
    }
    if (knowledgeShelf) {
      try {
        await knowledgeShelf.ensureLoaded();
      } catch {
        /* Knowledge retrieval is optional for a retry. */
      }
      retryKnowledgeResults = knowledgeShelf.retrieveForQuestion(prompt);
      if (retryKnowledgeResults.length) payload.knowledge = knowledgeShelf.chatPayload(retryKnowledgeResults);
    }
    const response = await apiFetch(
      "/api/chat",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      },
      30000,
    );
    const job = await response.json();
    const done = await pollChatJob(job.job_id);
    const next = assistantMessageFromDone(done, retryKnowledgeResults);
    const currentIndex = state.chat.messages.indexOf(message);
    if (currentIndex === -1) {
      state.chat.messages.push(next);
    } else {
      Object.keys(message).forEach((key) => delete message[key]);
      Object.assign(message, next);
    }
    persistChatCache();
    chatComposerStatus(`${label} answered the same prompt.`, "ok", 3500);
  } catch (error) {
    Object.keys(message).forEach((key) => delete message[key]);
    Object.assign(message, previous);
    chatComposerStatus(`Retry with ${label} failed: ${errorText(error)}`, "error", 7000);
  } finally {
    state.chat.busy = false;
    setBusy(dom.chatSend, false);
    renderChat();
    if (dom.chatInput) dom.chatInput.focus();
  }
}

/* ---- Deep Research Mode (/research) --------------------------------------- */

function researchStageSummary(state) {
  const stages = Array.isArray(state.stages) ? state.stages : [];
  const total = stages.length || 4;
  if (state.status === "done") return "Report ready";
  if (state.status === "error") return "Research stopped";
  if (state.status === "cancelled") return "Research cancelled";
  const activeIndex = stages.findIndex((stage) => stage.status === "active");
  const currentStage = activeIndex >= 0 ? stages[activeIndex] : stages.find((stage) => stage.id === state.current_stage);
  const doneCount = stages.filter((stage) => stage.status === "done").length;
  const label = currentStage ? currentStage.label : "Working";
  return `${label} · ${doneCount}/${total} stages`;
}

function buildResearchPlanCard(message, state, messageIndex) {
  const card = htmlEl("section", "research-plan");
  card.dataset.status = state.status || "running";
  card.dataset.stage = state.current_stage || "planning";
  const collapsed = message.researchCollapsed === true;
  if (collapsed) card.classList.add("is-collapsed");
  const toggle = htmlEl("button", "research-plan-toggle");
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
  const bodyId = `research-plan-body-${messageIndex}`;
  toggle.setAttribute("aria-controls", bodyId);
  toggle.appendChild(htmlEl("span", "research-plan-spark", "✦"));
  const heading = htmlEl("span", "research-plan-heading");
  heading.appendChild(htmlEl("span", "research-plan-kicker", "DEEP RESEARCH"));
  heading.appendChild(htmlEl("span", "research-plan-title", "Research Plan & Progress"));
  toggle.appendChild(heading);
  toggle.appendChild(htmlEl("span", "research-plan-state", researchStageSummary(state)));
  const chevron = htmlEl("span", "research-plan-chevron", "▾");
  chevron.setAttribute("aria-hidden", "true");
  toggle.appendChild(chevron);
  card.appendChild(toggle);

  const body = htmlEl("div", "research-plan-body");
  body.id = bodyId;
  body.hidden = collapsed;
  const stageFallback = [
    { id: "planning", label: "Planning queries" },
    { id: "gathering", label: "Gathering sources" },
    { id: "cross_checking", label: "Cross-checking" },
    { id: "writing", label: "Writing report" },
  ];
  const stages = Array.isArray(state.stages) && state.stages.length
    ? state.stages
    : stageFallback.map((stage) => ({
        ...stage,
        status: stage.id === state.current_stage ? "active" : "pending",
        detail: "",
      }));
  const stageList = htmlEl("ol", "research-stages");
  stages.forEach((stage) => {
    const item = htmlEl("li", `research-stage is-${stage.status || "pending"}`);
    item.dataset.stage = stage.id || "";
    const mark = htmlEl("span", "research-stage-mark");
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = stage.status === "done" ? "✓" : stage.status === "error" ? "!" : stage.status === "active" ? "•" : "○";
    item.appendChild(mark);
    const copy = htmlEl("span", "research-stage-copy");
    copy.appendChild(htmlEl("span", "research-stage-label", stage.label || stage.id || "Stage"));
    const statusLabel = stage.status === "done" ? "Done" : stage.status === "active" ? "In progress" : stage.status === "error" ? "Stopped" : "Waiting";
    const detail = stage.detail ? `${stage.detail}` : statusLabel;
    copy.appendChild(htmlEl("span", "research-stage-detail", detail));
    item.appendChild(copy);
    stageList.appendChild(item);
  });
  body.appendChild(stageList);

  const queries = Array.isArray(state.queries) ? state.queries : [];
  if (queries.length) {
    const queryWrap = htmlEl("div", "research-queries");
    queryWrap.appendChild(htmlEl("span", "research-subhead", `Planned queries · ${queries.length}`));
    const queryList = htmlEl("ol", "research-query-list");
    queries.forEach((query) => {
      const item = htmlEl("li", `research-query is-${query.status || "pending"}`);
      item.textContent = query.text || "";
      queryList.appendChild(item);
    });
    queryWrap.appendChild(queryList);
    body.appendChild(queryWrap);
  }

  const checks = Array.isArray(state.cross_checks) ? state.cross_checks : [];
  if (checks.length) {
    const checkWrap = htmlEl("div", "research-checks-wrap");
    checkWrap.appendChild(htmlEl("span", "research-subhead", `Cross-checks · ${checks.length}`));
    const checkList = htmlEl("ul", "research-checks");
    checks.forEach((check) => {
      const item = htmlEl("li", `research-check is-${check.status || "warn"}`);
      item.appendChild(htmlEl("span", "research-check-mark", check.status === "pass" ? "✓" : check.status === "corrected" ? "↻" : "!"));
      const copy = htmlEl("span", "research-check-copy");
      copy.appendChild(htmlEl("span", "research-check-label", check.label || "Check"));
      if (check.detail) copy.appendChild(htmlEl("span", "research-check-detail", check.detail));
      item.appendChild(copy);
      checkList.appendChild(item);
    });
    checkWrap.appendChild(checkList);
    body.appendChild(checkWrap);
  }

  const stats = state.stats && typeof state.stats === "object" ? state.stats : {};
  const meta = htmlEl("div", "research-plan-meta");
  const sourceCount = Number.isFinite(Number(stats.sources)) && Number(stats.sources) > 0
    ? Number(stats.sources)
    : Array.isArray(state.sources) ? state.sources.length : 0;
  meta.appendChild(htmlEl("span", "research-plan-chip", `${sourceCount} source${sourceCount === 1 ? "" : "s"}`));
  if (Number(stats.findings) > 0) meta.appendChild(htmlEl("span", "research-plan-chip", `${Number(stats.findings)} finding${Number(stats.findings) === 1 ? "" : "s"}`));
  if (state.status === "error" && state.error) meta.appendChild(htmlEl("span", "research-plan-error", state.error));
  body.appendChild(meta);
  card.appendChild(body);

  toggle.addEventListener("click", () => {
    const nextCollapsed = !body.hidden;
    body.hidden = nextCollapsed;
    card.classList.toggle("is-collapsed", nextCollapsed);
    toggle.setAttribute("aria-expanded", nextCollapsed ? "false" : "true");
    message.researchCollapsed = nextCollapsed;
    if (typeof persistChatCache === "function") persistChatCache();
  });
  return card;
}

function safeResearchUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
  } catch {
    /* not a valid link */
  }
  return "";
}

function buildResearchCitationLink(source, number) {
  if (!source) return htmlEl("span", "research-citation is-missing", `[${number}]`);
  const url = safeResearchUrl(source.url);
  if (!url) return htmlEl("span", "research-citation", `[${number}]`);
  const link = htmlEl("a", "research-citation", `[${number}]`);
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = `Open source ${number}: ${source.title || source.domain || url}`;
  link.setAttribute("aria-label", `Open source ${number}: ${source.title || source.domain || url}`);
  return link;
}

async function saveResearchExportBytes(filename, bytes, mime, label) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (window.__TAURI_INTERNALS__) {
    const target = await saveBytesWithDialog(filename, data, label);
    if (!target) throw new Error("Save cancelled.");
    return target;
  }
  downloadBytesInBrowser(filename, data, mime);
  return filename;
}

async function exportResearchReport(report, format, button, status) {
  if (!report) return;
  const original = button.textContent;
  button.disabled = true;
  button.textContent = format === "pptx" ? "Building…" : "Preparing…";
  if (status) {
    status.dataset.state = "busy";
    status.textContent =
      format === "pptx"
        ? "Building slides locally with PptxGenJS…"
        : format === "pdf"
          ? "Building PDF on this device…"
          : "Preparing Markdown…";
  }
  try {
    let bytes;
    let filename;
    let mime;
    let label;
    if (format === "markdown") {
      const markdown = reportMarkdown(report) || "";
      if (!markdown.trim()) throw new Error("The report has no Markdown text.");
      bytes = new TextEncoder().encode(markdown);
      filename = researchFileName(report, "md");
      mime = "text/markdown; charset=utf-8";
      label = "Markdown report";
    } else if (format === "pdf") {
      bytes = buildResearchPdf(report);
      filename = researchFileName(report, "pdf");
      mime = "application/pdf";
      label = "PDF report";
    } else if (format === "pptx") {
      const PptxGenJS = await loadPptxGenJS();
      const built = await buildResearchPptx(PptxGenJS, report, {});
      bytes = built.bytes;
      filename = built.fileName;
      mime = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
      label = "PowerPoint presentation";
    } else {
      throw new Error("Unknown export format.");
    }
    await saveResearchExportBytes(filename, bytes, mime, label);
    button.textContent = "Saved";
    if (status) {
      status.dataset.state = "ok";
      status.textContent = `Exported ${filename}`;
    }
    setTimeout(() => {
      try {
        if (button.isConnected) button.textContent = original;
      } catch {
        /* optional */
      }
    }, 1500);
  } catch (error) {
    button.textContent = original;
    if (status) {
      const cancelled = /cancelled/i.test(String(error && error.message ? error.message : error));
      status.dataset.state = cancelled ? "info" : "error";
      status.textContent = cancelled ? "Export cancelled." : `Export failed: ${errorText(error)}`;
    }
  } finally {
    button.disabled = false;
  }
}

function buildResearchReportCard(message, report) {
  const card = htmlEl("article", "research-report");
  card.dataset.researchReport = "true";
  const head = htmlEl("header", "research-report-head");
  head.appendChild(htmlEl("span", "research-report-kicker", "DEEP RESEARCH REPORT"));
  head.appendChild(htmlEl("h3", "research-report-title", report.title || "Deep Research report"));
  if (report.question) head.appendChild(htmlEl("p", "research-report-question", report.question));
  const exportRow = htmlEl("div", "research-export-row");
  exportRow.appendChild(htmlEl("span", "research-export-label", "Export Report"));
  const status = htmlEl("span", "research-export-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  [
    { format: "markdown", label: "Markdown", title: "Export this report as Markdown" },
    { format: "pdf", label: "PDF", title: "Export this report as a PDF on this device" },
    { format: "pptx", label: "PPTX", title: "Export this report as a slide deck with local PptxGenJS" },
  ].forEach((item) => {
    const button = htmlEl("button", "research-export-btn", item.label);
    button.type = "button";
    button.dataset.format = item.format;
    button.title = item.title;
    button.setAttribute("aria-label", `Export report to ${item.label}`);
    button.addEventListener("click", () => exportResearchReport(report, item.format, button, status));
    exportRow.appendChild(button);
  });
  exportRow.appendChild(status);
  head.appendChild(exportRow);
  card.appendChild(head);

  const summarySection = htmlEl("section", "research-section research-summary");
  summarySection.appendChild(htmlEl("h4", "", "Executive summary"));
  const paragraphs = String(report.executive_summary || "").split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean);
  (paragraphs.length ? paragraphs : ["No summary was returned."]).forEach((paragraph) => {
    summarySection.appendChild(htmlEl("p", "", paragraph));
  });
  card.appendChild(summarySection);

  const findingsSection = htmlEl("section", "research-section research-findings-section");
  findingsSection.appendChild(htmlEl("h4", "", "Key findings"));
  const findings = Array.isArray(report.key_findings) ? report.key_findings : [];
  const sourceById = new Map();
  (Array.isArray(report.sources) ? report.sources : []).forEach((source, index) => {
    const id = Number.isInteger(Number(source.id)) && Number(source.id) > 0 ? Number(source.id) : index + 1;
    sourceById.set(id, source);
  });
  if (findings.length) {
    const list = htmlEl("ol", "research-findings");
    findings.forEach((finding, index) => {
      const item = htmlEl("li", "research-finding");
      item.appendChild(htmlEl("span", "research-finding-num", String(index + 1).padStart(2, "0")));
      const body = htmlEl("span", "research-finding-body");
      body.appendChild(htmlEl("span", "research-finding-text", finding.text || ""));
      const citations = Array.isArray(finding.citations) ? finding.citations : [];
      citations.forEach((number) => {
        const id = Number(number);
        body.appendChild(buildResearchCitationLink(sourceById.get(id), id));
      });
      if (finding.confidence) {
        body.appendChild(htmlEl("span", `research-confidence is-${finding.confidence}`, `${finding.confidence} confidence`));
      }
      item.appendChild(body);
      list.appendChild(item);
    });
    findingsSection.appendChild(list);
  } else {
    findingsSection.appendChild(htmlEl("p", "research-empty-note", "No key findings were returned."));
  }
  card.appendChild(findingsSection);

  const tableSection = htmlEl("section", "research-section research-table-section");
  tableSection.appendChild(htmlEl("h4", "", "Comparison table"));
  const table = report.comparison_table && typeof report.comparison_table === "object" ? report.comparison_table : {};
  if (table.title && table.title !== "Comparison table") tableSection.appendChild(htmlEl("p", "research-table-title", table.title));
  const columns = Array.isArray(table.columns) ? table.columns : [];
  const rows = Array.isArray(table.rows) ? table.rows : [];
  if (columns.length >= 2 && rows.length) {
    const wrap = htmlEl("div", "research-table-wrap");
    const tableEl = document.createElement("table");
    tableEl.className = "research-table";
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    columns.forEach((column) => {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = column || "";
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    const tbody = document.createElement("tbody");
    rows.forEach((row) => {
      const tr = document.createElement("tr");
      columns.forEach((_, index) => {
        const td = document.createElement("td");
        td.textContent = Array.isArray(row) ? row[index] || "" : "";
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tableEl.append(thead, tbody);
    wrap.appendChild(tableEl);
    tableSection.appendChild(wrap);
  } else {
    tableSection.appendChild(htmlEl("p", "research-empty-note", "No comparison table was returned."));
  }
  card.appendChild(tableSection);

  const sourcesSection = htmlEl("section", "research-section research-sources-section");
  sourcesSection.appendChild(htmlEl("h4", "", "Sources"));
  const sources = Array.isArray(report.sources) ? report.sources : [];
  if (sources.length) {
    const list = htmlEl("ol", "research-sources");
    sources.forEach((source, index) => {
      const id = Number.isInteger(Number(source.id)) && Number(source.id) > 0 ? Number(source.id) : index + 1;
      const item = htmlEl("li", "research-source");
      item.dataset.sourceId = String(id);
      item.appendChild(htmlEl("span", "research-source-num", `[${id}]`));
      const body = htmlEl("span", "research-source-body");
      const url = safeResearchUrl(source.url);
      if (url) {
        const link = htmlEl("a", "research-source-title", source.title || url);
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        body.appendChild(link);
      } else {
        body.appendChild(htmlEl("span", "research-source-title", source.title || "Source"));
      }
      if (source.domain) body.appendChild(htmlEl("span", "research-source-domain", source.domain));
      if (source.snippet) body.appendChild(htmlEl("span", "research-source-snippet", source.snippet));
      item.appendChild(body);
      list.appendChild(item);
    });
    sourcesSection.appendChild(list);
  } else {
    sourcesSection.appendChild(htmlEl("p", "research-empty-note", "No external source links were returned. Treat the findings as unverified leads."));
  }
  card.appendChild(sourcesSection);
  return card;
}

function setChatLiveStatus(message) {
  if (!dom.chatLiveStatus) return;
  const text = message || "";
  if (!text) {
    dom.chatLiveStatus.textContent = "";
    return;
  }
  window.setTimeout(() => {
    if (dom.chatLiveStatus) dom.chatLiveStatus.textContent = text;
  }, 30);
}

function setChatThreadBusy(busy) {
  if (!dom.chatThread) return;
  dom.chatThread.setAttribute("aria-busy", busy ? "true" : "false");
}

function renderChat(options = {}) {
  if (!dom.chatThread) return;
  syncFirstRunChecklist();
  closeRetryMenus();
  chatPptxControllers.forEach((studio) => {
    try {
      studio.destroy();
    } catch (error) {
      /* already gone */
    }
  });
  chatPptxControllers.clear();
  dom.chatThread.replaceChildren();
  if (!state.chat.messages.length) {
    if (dom.chatEmpty) dom.chatThread.appendChild(dom.chatEmpty);
    if (arenaMode) arenaMode.mount(dom.chatThread);
    return;
  }
  state.chat.messages.forEach((message, messageIndex) => {
    const bubble = htmlEl("article", `chat-msg ${message.role === "user" ? "chat-msg-user" : "chat-msg-ai"}${message.error ? " chat-error" : ""}`);
    if (message.role === "user") {
      bubble.appendChild(htmlEl("span", "chat-user-text", message.text));
      if (Array.isArray(message.attachments) && message.attachments.length) {
        const row = htmlEl("div", "chat-msg-attachments");
        message.attachments.forEach((attachment) => {
          row.appendChild(htmlEl("span", "chat-attachment-pill", attachment.name || "image"));
        });
        bubble.appendChild(row);
      }
    } else {
      const routeBar = buildRoutingBar(message, messageIndex);
      if (routeBar) bubble.appendChild(routeBar);
      const researchState =
        SpacesLib && SpacesLib.normalizeResearchState ? SpacesLib.normalizeResearchState(message.research) : null;
      const report =
        SpacesLib && SpacesLib.normalizeResearchReport ? SpacesLib.normalizeResearchReport(message.report) : null;
      if (researchState) bubble.appendChild(buildResearchPlanCard(message, researchState, messageIndex));
      const meta = htmlEl("div", "chat-meta");
      meta.appendChild(
        htmlEl("span", "chat-badge", message.badge || (researchState && message.pending ? "DEEP RESEARCH" : "PROXIMA · ROUTE")),
      );
      const provider = providerLabel(message.provider);
      if (provider) meta.appendChild(htmlEl("span", "", provider));
      if (!message.pending) {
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
      }
      bubble.appendChild(meta);
      if (report) {
        bubble.appendChild(buildResearchReportCard(message, report));
      } else if (message.pending && researchState) {
        bubble.appendChild(
          htmlEl("p", "research-pending-note", "The structured report will appear here when all four stages finish."),
        );
      } else if (knowledgeShelf) knowledgeShelf.renderReply(bubble, message);
      else bubble.appendChild(htmlEl("pre", "chat-reply-text", message.text));
      const artifacts = Array.isArray(message.artifacts) ? message.artifacts : [];
      const scadArtifact = artifacts.find((artifact) => artifact && /\.scad$/i.test(artifact.name || ""));
      const stlArtifact = artifacts.find((artifact) => artifact && /\.stl$/i.test(artifact.name || ""));
      const pptxArtifact = artifacts.find((artifact) => artifact && /\.pptx$/i.test(artifact.name || ""));
      const hasScad = Boolean((message.scad && String(message.scad).trim()) || scadArtifact || extractScadFromText(message.text));
      if (artifacts.length) {
        const row = htmlEl("div", "chat-artifact-row");
        artifacts.forEach((artifact) => {
          if (!artifact || !artifact.name || !artifact.url) return;
          if (/\.pptx$/i.test(artifact.name)) return;
          const button = htmlEl("button", "chat-artifact", `Save ${artifact.name}`);
          button.type = "button";
          button.addEventListener("click", () => saveChatArtifact(artifact, button));
          row.appendChild(button);
        });
        if (row.childElementCount) bubble.appendChild(row);
      }
      if (hasScad || stlArtifact) {
        bubble.appendChild(buildChatScadCard(message, scadArtifact || stlArtifact || null));
      }
      if (message.deck || pptxArtifact) {
        bubble.appendChild(buildChatPptxCard(message, pptxArtifact || null));
      }
    }
    dom.chatThread.appendChild(bubble);
  });
  if (arenaMode) arenaMode.mount(dom.chatThread);
  if (options && options.preserveScroll) {
    const top = Number.isFinite(options.scrollTop) ? options.scrollTop : dom.chatThread.scrollTop;
    dom.chatThread.scrollTop = Math.max(0, top);
  } else {
    dom.chatThread.scrollTop = dom.chatThread.scrollHeight;
  }
}

function extractScadFromText(text) {
  const raw = String(text || "");
  const explicit = /```(?:scad|openscad)\s*\n([\s\S]*?)```/i.exec(raw);
  if (explicit && explicit[1].trim()) return explicit[1].trim();
  const generic = /```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)```/g;
  let match;
  while ((match = generic.exec(raw))) {
    const code = match[1].trim();
    if (!code) continue;
    if (/^\s*(?:def |class |function |import |from |const |let |var )/m.test(code)) continue;
    if (/\b(?:module|cube|cylinder|sphere|linear_extrude|difference|union|intersection|hull|rotate_extrude)\s*\(/m.test(code)) {
      return code;
    }
  }
  return "";
}

const chatScadState = new WeakMap();

function chatScadEntry(message) {
  let entry = chatScadState.get(message);
  if (!entry) {
    entry = { source: "", bytes: null, info: null, viewer: null, checker: null, busy: false, controller: null };
    chatScadState.set(message, entry);
  }
  return entry;
}

async function resolveChatScadSource(message, artifact) {
  const entry = chatScadEntry(message);
  if (entry.source) return entry.source;
  let source = "";
  if (typeof message.scad === "string" && message.scad.trim()) {
    source = message.scad.trim();
  } else if (artifact && artifact.url) {
    const response = await apiFetch(artifact.url, { cache: "no-store" }, 30000);
    source = (await response.text()).trim();
  } else {
    source = extractScadFromText(message.text);
  }
  if (!source) throw new Error("No OpenSCAD source was found in this reply.");
  source = validateScadSource(source);
  entry.source = source;
  return source;
}

function disposeChatScadViewer(entry) {
  if (entry.checker) {
    try {
      entry.checker.dispose();
    } catch {
      /* checker may already be gone */
    }
    entry.checker = null;
  }
  if (entry.viewer) {
    try {
      entry.viewer.dispose();
    } catch {
      /* viewer may already be gone */
    }
    entry.viewer = null;
  }
}

async function compileChatScad(message, artifact) {
  const entry = chatScadEntry(message);
  if (entry.bytes && entry.info) return { bytes: entry.bytes, info: entry.info, entry };
  const isStlArtifact = Boolean(artifact && artifact.url && /\.stl$/i.test(artifact.name || ""));
  if (isStlArtifact) {
    const hasSource = Boolean(
      (typeof message.scad === "string" && message.scad.trim()) || extractScadFromText(message.text || ""),
    );
    if (!hasSource) {
      const response = await apiFetch(artifact.url, { cache: "no-store" }, 60000);
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (!bytes.byteLength) throw new Error("The STL artifact is empty.");
      const parsed = parseStlBytes(bytes);
      entry.bytes = bytes;
      entry.info = {
        triangles: parsed.triangles,
        size: bytes.byteLength,
        extents: parsed.extents || [],
      };
      return { bytes: entry.bytes, info: entry.info, entry };
    }
  }
  const source = await resolveChatScadSource(message, isStlArtifact ? null : artifact);
  const controller = new AbortController();
  entry.controller = controller;
  try {
    const result = await compileLocalStl(source, {
      workerFactory: () => new OpenScadWorker(),
      signal: controller.signal,
      timeoutMs: 60000,
    });
    entry.bytes = result.stl;
    entry.info = {
      triangles: result.triangles,
      size: result.stl.byteLength,
      extents: result.extents || [],
    };
    return { bytes: entry.bytes, info: entry.info, entry };
  } finally {
    if (entry.controller === controller) entry.controller = null;
  }
}

function buildChatScadCard(message, artifact) {
  const card = htmlEl("div", "chat-local-card chat-scad-card");
  const head = htmlEl("div", "chat-local-head");
  const stlOnly =
    Boolean(artifact && /\.stl$/i.test(artifact.name || "")) &&
    !(message.scad && String(message.scad).trim()) &&
    !extractScadFromText(message.text || "");
  head.appendChild(htmlEl("span", "chat-local-kicker", stlOnly ? "LOCAL · STL artifact" : "LOCAL · OpenSCAD WASM"));
  head.appendChild(htmlEl("span", "chat-local-title", stlOnly ? ".stl on this computer" : ".scad → .stl on this computer"));
  card.appendChild(head);
  const actions = htmlEl("div", "chat-local-actions");
  const preview = htmlEl("button", "btn btn-secondary btn-small", "Preview 3D");
  preview.type = "button";
  const compile = htmlEl("button", "btn btn-primary btn-small", stlOnly ? "Download .stl" : "Compile & Download .stl");
  compile.type = "button";
  const cancel = htmlEl("button", "btn btn-secondary btn-small", "Cancel compile");
  cancel.type = "button";
  cancel.hidden = true;
  actions.append(preview, compile, cancel);
  card.appendChild(actions);
  const status = htmlEl("p", "inline-status chat-local-status");
  status.hidden = true;
  card.appendChild(status);
  const viewerWrap = htmlEl("div", "stl-viewer chat-stl-viewer");
  viewerWrap.hidden = true;
  const stage = htmlEl("div", "stl-viewer-stage");
  viewerWrap.appendChild(stage);
  const viewerToolbar = htmlEl("div", "stl-viewer-toolbar");
  const chatResetBtn = htmlEl("button", "btn btn-secondary btn-small", "Reset camera");
  chatResetBtn.type = "button";
  const chatWireBtn = htmlEl("button", "btn btn-secondary btn-small", "Wireframe");
  chatWireBtn.type = "button";
  chatWireBtn.setAttribute("aria-pressed", "false");
  const chatMaterialBtn = htmlEl("button", "btn btn-secondary btn-small", "Material: Clay");
  chatMaterialBtn.type = "button";
  chatMaterialBtn.setAttribute("aria-label", "Switch lighting and material (current: Clay)");
  viewerToolbar.append(chatResetBtn, chatWireBtn, chatMaterialBtn);
  const checkerHost = htmlEl("div", "stl-checker-host chat-stl-checker");
  checkerHost.hidden = true;
  viewerWrap.appendChild(viewerToolbar);
  card.appendChild(viewerWrap);
  card.appendChild(checkerHost);

  const entry = chatScadEntry(message);
  chatResetBtn.addEventListener("click", () => {
    if (entry.viewer) entry.viewer.resetCamera();
  });
  chatWireBtn.addEventListener("click", () => {
    if (!entry.viewer) return;
    const next = chatWireBtn.getAttribute("aria-pressed") !== "true";
    chatWireBtn.setAttribute("aria-pressed", String(next));
    entry.viewer.setWireframe(next);
  });
  chatMaterialBtn.addEventListener("click", () => {
    if (!entry.viewer || typeof entry.viewer.cycleAppearance !== "function") return;
    const preset = entry.viewer.cycleAppearance();
    chatMaterialBtn.textContent = `Material: ${preset && preset.name ? preset.name : "Clay"}`;
    chatMaterialBtn.setAttribute(
      "aria-label",
      `Switch lighting and material (current: ${preset && preset.name ? preset.name : "Clay"})`,
    );
  });
  const setBusy = (busy) => {
    entry.busy = busy;
    preview.disabled = busy;
    compile.disabled = busy;
    cancel.hidden = !busy;
  };
  cancel.addEventListener("click", () => {
    if (entry.controller) entry.controller.abort();
  });

  const runCompile = async (mode) => {
    if (entry.busy) return;
    setBusy(true);
    setStatus(status, "Compiling OpenSCAD locally in a fresh Web Worker…", "loading", { spinner: true });
    try {
      const { bytes, info } = await compileChatScad(message, artifact);
      if (mode === "preview") {
        const previewBase = (artifact && artifact.name ? artifact.name : "proxima-part.scad").replace(/\.[^.]+$/, "");
        const previewName = `${sanitizeFilename(previewBase).replace(/\.stl$/i, "") || "proxima-part"}.stl`;
        disposeChatScadViewer(entry);
        try {
          viewerWrap.hidden = false;
          entry.viewer = await createStlViewer(stage, bytes, { fileName: previewName });
          checkerHost.hidden = false;
          entry.checker = attachStlChecker(checkerHost, bytes, {
            fileName: previewName,
            viewer: entry.viewer,
            onStatus: (message, kind) => setStatus(status, message, kind),
          });
        } catch (previewError) {
          disposeChatScadViewer(entry);
          viewerWrap.hidden = true;
          checkerHost.hidden = false;
          entry.checker = attachStlChecker(checkerHost, bytes, {
            fileName: previewName,
            viewer: null,
            onStatus: (message, kind) => setStatus(status, message, kind),
          });
          setStatus(
            status,
            `STL ready (${info.triangles} triangles), but 3D preview needs WebGL here. Stats, scaling, export, and download still work below.`,
            "warn",
          );
          return;
        }
        setStatus(status, `3D preview ready · ${info.triangles} triangles · ${formatBytes(bytes.byteLength)}. Drag to orbit, right-drag or arrow keys to pan, scroll to zoom.`, "ok");
      } else {
        const base = (artifact && artifact.name ? artifact.name : "proxima-part.scad").replace(/\.[^.]+$/, "");
        const fileName = `${sanitizeFilename(base).replace(/\.stl$/i, "") || "proxima-part"}.stl`;
        if (isTauriRuntime()) {
          let target = "";
          let usedDownloads = true;
          try {
            target = await saveBytesToDownloads(fileName, bytes);
          } catch (downloadError) {
            usedDownloads = false;
            target = await saveBytesWithDialog(fileName, bytes, "STL 3D model");
            if (!target) {
              setStatus(status, "Save cancelled. The STL is still compiled for preview.", "info");
              return;
            }
          }
          setStatus(status, `Saved ${fileName} · ${info.triangles} triangles · ${formatBytes(bytes.byteLength)}.`, "ok");
          if (usedDownloads) {
            showLocalToast("Saved to Downloads · Open File", {
              open: () => invoke("desktop_open_download", { filename: fileName }),
            });
          }
        } else {
          downloadBytesInBrowser(fileName, bytes, "model/stl");
          setStatus(status, `Downloaded ${fileName} · ${info.triangles} triangles.`, "ok");
        }
      }
    } catch (error) {
      if (error && error.name === "AbortError") {
        setStatus(status, "Compile cancelled. No worker is still running.", "info");
      } else {
        setStatus(status, errorText(error), "error");
      }
    } finally {
      setBusy(false);
    }
  };
  preview.addEventListener("click", () => runCompile("preview"));
  compile.addEventListener("click", () => runCompile("download"));
  return card;
}

function buildChatPptxCard(message, artifact) {
  const pptxStudioKey = chatPptxStudioKey(message);
  const previousStudio = chatPptxControllers.get(pptxStudioKey);
  if (previousStudio) {
    try {
      previousStudio.destroy();
    } catch (error) {
      /* already gone */
    }
    chatPptxControllers.delete(pptxStudioKey);
  }
  const savedModel = chatPptxDrafts.get(pptxStudioKey) || null;
  const deck = message.deck && typeof message.deck === "object" ? message.deck : null;
  const topic =
    (deck && typeof deck.title === "string" && deck.title.trim()) ||
    (artifact && artifact.name ? artifact.name.replace(/\.pptx$/i, "") : "") ||
    (message.text || "").trim().split(/\n/)[0].slice(0, 80) ||
    "Proxima deck";
  const startSlides = Math.min(12, Math.max(1, deck && Array.isArray(deck.slides) ? deck.slides.length + 1 : 6));
  const startTheme = resolvePptxThemeKey((deck && deck.theme) || "minimal_dark", topic);

  const card = htmlEl("div", "chat-local-card chat-pptx-card");
  const head = htmlEl("div", "chat-local-head");
  head.appendChild(htmlEl("span", "chat-local-kicker", "LOCAL · PptxGenJS"));
  head.appendChild(htmlEl("span", "chat-local-title", ".pptx studio on this computer · Slide count and Theme live below"));
  card.appendChild(head);

  const host = htmlEl("div", "pptx-studio-host");
  card.appendChild(host);
  const chatStudioOptions = {
    input: deck || message.text || topic,
    topic,
    slideCount: startSlides,
    showHeader: false,
    exportLabel: "Export .pptx locally",
    getPptxGenJS: loadPptxGenJS,
    onModelChange(model) {
      chatPptxDrafts.set(pptxStudioKey, model);
    },
    onExport: async (model, opts) => {
      const PptxGenJS = await loadPptxGenJS();
      const result = await buildPptxBlob(PptxGenJS, model, { fileName: opts.fileName, topic });
      const bytes = new Uint8Array(await result.blob.arrayBuffer());
      if (isTauriRuntime()) {
        let target = "";
        let usedDownloads = true;
        try {
          target = await saveBytesToDownloads(result.fileName, bytes);
        } catch (downloadError) {
          usedDownloads = false;
          target = await saveBytesWithDialog(result.fileName, bytes, "PowerPoint deck");
          if (!target) {
            return {
              fileName: result.fileName,
              slideCount: result.slideCount,
              message: "Save cancelled. The deck was built but not written to disk.",
            };
          }
        }
        if (usedDownloads) {
          showLocalToast("Saved to Downloads · Open File", {
            open: () => invoke("desktop_open_download", { filename: result.fileName }),
          });
        }
        return {
          fileName: result.fileName,
          slideCount: result.slideCount,
          message: `Saved ${result.fileName} · ${result.slideCount} slides · ${formatBytes(result.blob.size)}.`,
        };
      }
      downloadBytesInBrowser(
        result.fileName,
        bytes,
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      );
      return {
        fileName: result.fileName,
        slideCount: result.slideCount,
        message: `Downloaded ${result.fileName} · ${result.slideCount} slides.`,
      };
    },
  };
  if (savedModel) chatStudioOptions.model = savedModel;
  else chatStudioOptions.theme = startTheme;
  const studio = createPptxStudio(host, chatStudioOptions);
  if (studio && studio.root) chatPptxControllers.set(pptxStudioKey, studio);
  return card;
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

async function pollChatJob(jobId, onUpdate = null) {
  const started = Date.now();
  while (Date.now() - started < 360000) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    const response = await apiFetch(`/api/chat/${encodeURIComponent(jobId)}`, { cache: "no-store" }, 30000);
    const data = await response.json();
    if (typeof onUpdate === "function") {
      try {
        onUpdate(data);
      } catch {
        /* live progress updates must never stop polling */
      }
    }
    if (data.status === "done") return data;
    if (data.status === "error") {
      const failed = new Error(data.error || "The chat job failed on the backend.");
      failed.job = data;
      throw failed;
    }
    if (data.status === "cancelled") {
      const cancelled = new Error("The chat job was cancelled.");
      cancelled.job = data;
      throw cancelled;
    }
  }
  throw new Error("The chat job took too long. Check the backend log.");
}

/* ---- Compare / Arena Mode ------------------------------------------------ */

function setArenaChatBusy(busy, label = "Working…") {
  state.chat.busy = Boolean(busy);
  if (busy) {
    setBusy(dom.chatSend, true, label);
  } else {
    setBusy(dom.chatSend, false);
    if (arenaMode) arenaMode.refresh();
  }
  if (!busy && dom.chatInput) dom.chatInput.focus();
}

function beginArenaPrompt(question) {
  state.chat.messages.push({ role: "user", text: question });
  ensureActiveChatRecord();
  persistChatCache();
  return state.activeChatId || null;
}

function appendArenaAssistant(message) {
  state.chat.messages.push(message);
  persistChatCache();
  renderChat();
  if (dom.chatInput) dom.chatInput.focus();
}

function initArenaMode() {
  arenaMode = createArenaMode({
    htmlEl,
    apiFetch,
    errorText,
    beginPrompt: beginArenaPrompt,
    appendAssistant: appendArenaAssistant,
    renderChat,
    setChatBusy: setArenaChatBusy,
    isChatBusy: () => Boolean(state.chat.busy),
    getActiveChatId: () => state.activeChatId || null,
    chatComposerStatus,
  });
  arenaMode.init();
}

async function handleArenaSubmit() {
  const message = dom.chatInput ? dom.chatInput.value.trim() : "";
  const uploading = state.chat.attachments.some((item) => item.status === "uploading" && !item.removed);
  const ready = state.chat.attachments.filter((item) => item.status === "ready" && item.id && !item.removed);
  if (uploading) {
    chatComposerStatus("Wait for the image upload to finish.", "info", 4000);
    return;
  }
  if (ready.length) {
    chatComposerStatus("Compare mode works with text prompts. Remove image attachments or turn Compare off.", "info", 6500);
    if (arenaMode) arenaMode.refresh();
    return;
  }
  if (!message) {
    if (dom.chatInput) dom.chatInput.focus();
    return;
  }
  const chosen = arenaMode ? arenaMode.getSelectedProviders() : [];
  if (chosen.length < 2) {
    chatComposerStatus("Pick 2 or 3 connected models in Compare mode before sending.", "info", 6000);
    if (arenaMode) arenaMode.refresh();
    return;
  }
  state.chat.busy = true;
  setBusy(dom.chatSend, true, "Comparing…");
  setChatThreadBusy(true);
  setChatLiveStatus("Comparing models side by side.");
  if (dom.chatInput) dom.chatInput.value = "";
  chatComposerStatus("", "info", 0);
  let knowledgeResults = [];
  let sources = [];
  try {
    if (knowledgeShelf) {
      await knowledgeShelf.ensureLoaded().catch(() => {});
      knowledgeResults = knowledgeShelf.retrieveForQuestion(message);
      sources = knowledgeShelf.sourcesForMessage(undefined, knowledgeResults);
    }
    const payload = { message, providers: chosen, local_skills: localSkillsForChat() };
    if (knowledgeResults.length && knowledgeShelf) payload.knowledge = knowledgeShelf.chatPayload(knowledgeResults);
    const project = activeProject();
    if (project) {
      const projectContext = SpacesLib.buildProjectContext(project);
      if (projectContext) payload.project = projectContext;
    }
    await arenaMode.startComparison(payload, { sources });
  } catch (error) {
    chatComposerStatus(errorText(error), "error", 8000);
  } finally {
    state.chat.busy = false;
    setBusy(dom.chatSend, false);
    setChatThreadBusy(false);
    setChatLiveStatus("Comparison complete.");
    if (arenaMode) arenaMode.refresh();
    if (dom.chatInput) dom.chatInput.focus();
  }
}

async function handleChatSubmit(event) {
  event.preventDefault();
  if (state.chat.busy) return;
  if (knowledgeShelf && knowledgeShelf.isBusy()) {
    chatComposerStatus("Wait for the current document to finish processing.", "info", 4000);
    return;
  }
  if (arenaMode && arenaMode.hasOpenRun()) {
    chatComposerStatus("Pick a winner, use the best answer, or clear the comparison before sending another message.", "info", 6000);
    return;
  }
  if (arenaMode && arenaMode.isEnabled()) {
    await handleArenaSubmit();
    return;
  }
  const message = dom.chatInput ? dom.chatInput.value.trim() : "";
  if (missionController && MissionLib && message && MissionLib.isMissionTrigger(message)) {
    if (dom.chatInput) dom.chatInput.value = "";
    missionController.launchFromTrigger(message);
    return;
  }
  const ready = state.chat.attachments.filter((item) => item.status === "ready" && item.id && !item.removed);
  const uploading = state.chat.attachments.some((item) => item.status === "uploading" && !item.removed);
  if (uploading) {
    chatComposerStatus("Wait for the image upload to finish.", "info", 4000);
    return;
  }
  const hasChatDocs = Boolean(
    knowledgeShelf &&
      state.activeChatId &&
      knowledgeShelf.documents.some((doc) => doc.scope === "chat" && doc.chatId === state.activeChatId),
  );
  if (!message && !ready.length && !hasChatDocs) {
    if (dom.chatInput) dom.chatInput.focus();
    return;
  }
  const prompt = message || (ready.length ? "Summarize the attached image." : "Summarize these local documents.");
  const attachmentsMeta = ready.map((item) => ({
    id: item.id,
    name: item.name,
    mime: item.mime,
    size: item.size,
    kind: item.kind,
    width: item.width,
    height: item.height,
  }));
  state.chat.messages.push({ role: "user", text: prompt, attachments: attachmentsMeta });
  ensureActiveChatRecord();
  if (dom.chatInput) dom.chatInput.value = "";
  const sentAttachments = state.chat.attachments;
  state.chat.attachments = [];
  renderChatAttachments();
  sentAttachments.forEach(releaseChatAttachment);
  chatComposerStatus("", "info", 0);
  state.chat.busy = true;
  setBusy(dom.chatSend, true, /^\/research\b/i.test(prompt) ? "Researching…" : "Working…");
  setChatThreadBusy(true);
  setChatLiveStatus("Sending message. Waiting for Proxima.");
  persistChatCache();
  renderChat();
  let knowledgeResults = [];
  let pendingResearch = null;
  let scrollToReport = false;
  let liveOutcome = "Response complete.";
  try {
    if (knowledgeShelf) {
      await knowledgeShelf.ensureLoaded().catch(() => {});
      knowledgeResults = knowledgeShelf.retrieveForQuestion(prompt);
    }
    const payload = { message: prompt, local_skills: localSkillsForChat() };
    if (knowledgeResults.length && knowledgeShelf) payload.knowledge = knowledgeShelf.chatPayload(knowledgeResults);
    const project = activeProject();
    if (project) {
      const projectContext = SpacesLib.buildProjectContext(project);
      if (projectContext) payload.project = projectContext;
      if (project.defaultModel && project.defaultModel !== "auto") payload.preferred_target = project.defaultModel;
      if (project.defaultSkill && project.defaultSkill !== "auto") payload.project_skill = project.defaultSkill;
    }
    if (attachmentsMeta.length) {
      payload.attachments = attachmentsMeta.map((item) => ({
        id: item.id,
        name: item.name,
        mime: item.mime,
        size: item.size,
        kind: item.kind,
      }));
    }
    const response = await apiFetch(
      "/api/chat",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      },
      30000,
    );
    const job = await response.json();
    if (job && job.research) {
      pendingResearch = {
        role: "assistant",
        text: "Research in progress…",
        badge: job.route_badge || "DEEP RESEARCH",
        provider: job.provider || "",
        artifacts: [],
        pending: true,
        research: SpacesLib.normalizeResearchState(job.research),
        report: null,
      };
      state.chat.messages.push(pendingResearch);
      renderChat();
      setChatLiveStatus("Deep research is running. The plan card updates live.");
      chatComposerStatus("Deep research is running. Watch the plan card for live progress.", "info", 0);
    }
    const done = await pollChatJob(
      job.job_id,
      pendingResearch
        ? (snapshot) => {
            if (!snapshot || !snapshot.research) return;
            const normalized = SpacesLib.normalizeResearchState(snapshot.research);
            if (!normalized) return;
            pendingResearch.research = normalized;
            if (state.chat.messages.includes(pendingResearch)) {
              const threadTop = dom.chatThread ? dom.chatThread.scrollTop : 0;
              renderChat({ preserveScroll: true, scrollTop: threadTop });
            }
          }
        : null,
    );
    const assistantMessage = assistantMessageFromDone(done, knowledgeResults);
    if (pendingResearch) {
      if (pendingResearch.researchCollapsed === true) assistantMessage.researchCollapsed = true;
      scrollToReport = Boolean(assistantMessage.report);
      const pendingIndex = state.chat.messages.indexOf(pendingResearch);
      if (pendingIndex >= 0) state.chat.messages[pendingIndex] = assistantMessage;
      else state.chat.messages.push(assistantMessage);
      chatComposerStatus("Deep research report ready.", "ok", 5000);
    } else {
      state.chat.messages.push(assistantMessage);
    }
    persistChatCache();
    notifyBackgroundJobFinished(prompt, done).catch(() => {});
  } catch (error) {
    if (pendingResearch) {
      const detail = errorText(error);
      const failedJob = error && error.job && typeof error.job === "object" ? error.job : null;
      const failedResearch =
        failedJob && failedJob.research && SpacesLib && SpacesLib.normalizeResearchState
          ? SpacesLib.normalizeResearchState(failedJob.research)
          : null;
      if (failedResearch && failedResearch.status !== "running") {
        pendingResearch.research = failedResearch;
      } else if (pendingResearch.research) {
        const cancelled = /cancel/i.test(detail);
        pendingResearch.research = {
          ...pendingResearch.research,
          status: cancelled ? "cancelled" : "error",
          error: detail,
          stages: pendingResearch.research.stages.map((stage) =>
            stage.status === "active" ? { ...stage, status: "error", detail } : stage,
          ),
        };
      }
      pendingResearch.pending = false;
      pendingResearch.error = true;
      pendingResearch.text = detail;
      chatComposerStatus("Deep research stopped.", "error", 5000);
    } else {
      state.chat.messages.push({ role: "assistant", text: errorText(error), error: true });
    }
    liveOutcome = "Response failed.";
    persistChatCache();
  } finally {
    state.chat.busy = false;
    setBusy(dom.chatSend, false);
    setChatThreadBusy(false);
    setChatLiveStatus(liveOutcome);
    renderChat();
    if (scrollToReport && dom.chatThread) {
      const reports = dom.chatThread.querySelectorAll(".research-report");
      const latest = reports[reports.length - 1];
      if (latest) {
        const top = latest.getBoundingClientRect().top - dom.chatThread.getBoundingClientRect().top + dom.chatThread.scrollTop;
        dom.chatThread.scrollTop = Math.max(0, top - 8);
      }
    }
    dom.chatInput.focus();
  }
}

async function saveSiteExport(filename, bytes, mime = "application/octet-stream") {
  if (!window.__TAURI_INTERNALS__) {
    downloadBytesInBrowser(filename, bytes, mime);
    return;
  }
  const target = await saveBytesWithDialog(filename, bytes, filename.endsWith(".zip") ? "Website project ZIP" : "Website HTML file");
  if (!target) throw new Error("Save cancelled");
}

function initSiteGallery() {
  const button = document.getElementById("chat-site-gallery");
  const host = document.getElementById("desktop-site-gallery");
  if (!button || !host || !dom.chatForm) return;
  let open = false;
  let mounted = false;
  function hideSiteGallery(restoreFocus) {
    if (!open) return;
    open = false;
    host.hidden = true;
    button.setAttribute("aria-expanded", "false");
    if (restoreFocus) button.focus();
  }
  function showSiteGallery() {
    if (!mounted) {
      mountSiteGallery(host, {
        onClose: () => hideSiteGallery(true),
        onSelect: (id) => {
          hideSiteGallery(false);
          openSiteStudio({ templateId: id, saveBytes: saveSiteExport });
        },
      });
      mounted = true;
    }
    host.hidden = false;
    open = true;
    button.setAttribute("aria-expanded", "true");
    const first = host.querySelector(".site-template-card");
    if (first) first.focus();
  }
  button.addEventListener("click", () => {
    if (open) hideSiteGallery(true);
    else showSiteGallery();
  });
  dom.chatForm.addEventListener("submit", () => hideSiteGallery(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && open && !document.getElementById("site-studio-overlay")) hideSiteGallery(true);
  });
}

function initChat() {
  if (!dom.chatForm) return;
  dom.chatForm.addEventListener("submit", handleChatSubmit);
  document.addEventListener("click", () => closeRetryMenus());
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeRetryMenus(true);
  });
  window.addEventListener("resize", closeRetryMenus);
  window.addEventListener("scroll", closeRetryMenus, true);
  dom.chatInput.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      dom.chatForm.requestSubmit();
    }
  });
  dom.chatInput.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && String(event.key).toLowerCase() === "v") {
      event.preventDefault();
      quickAskClipboard();
    }
  });
  dom.chatInput.addEventListener("paste", (event) => {
    const clipboardData = event.clipboardData;
    if (!clipboardData) return;
    const images = clipboardImageFiles(clipboardData);
    if (images.length) {
      event.preventDefault();
      addChatImageFiles(images);
      return;
    }
    const text = typeof clipboardData.getData === "function" ? clipboardData.getData("text/plain") : "";
    if (text) {
      event.preventDefault();
      insertPromptText(text);
    }
  });
  if (dom.chatPaste) dom.chatPaste.addEventListener("click", quickAskClipboard);
  initSiteGallery();
  renderChatAttachments();
  renderChat();
}

/* ---- Projects / Spaces (private local AppData workspace) ----------------- */

const LOCAL_PROJECTS_FILE = "proxima/projects.json";
const ACTIVE_WORKSPACE_STORAGE_KEY = "proxima.desktop.activeWorkspace.v1";
const projectState = {
  loaded: false,
  loadingPromise: null,
  saveChain: Promise.resolve(),
  editingId: null,
  draftIcon: SpacesLib.ICONS[0].glyph,
  draftReferences: [],
  modalOpen: false,
  modalFocus: null,
  loadWarning: "",
  storeVerified: false,
};

function activeProject() {
  if (!state.activeProjectId) return null;
  return state.projects.find((item) => item.id === state.activeProjectId) || null;
}

function projectById(id) {
  if (!id) return null;
  return state.projects.find((item) => item.id === id) || null;
}

function activeChatRecord() {
  if (!state.activeChatId) return null;
  return state.chats.find((item) => item.id === state.activeChatId) || null;
}

function activeProjectSkillsCount() {
  return Math.min(
    state.localSkills.filter((skill) => skill.enabled && skill.content).length,
    12,
  );
}

function readActiveWorkspacePref() {
  try {
    const raw = localStorage.getItem(ACTIVE_WORKSPACE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function saveActiveWorkspacePref() {
  try {
    localStorage.setItem(
      ACTIVE_WORKSPACE_STORAGE_KEY,
      JSON.stringify({ projectId: state.activeProjectId || null, chatId: state.activeChatId || null }),
    );
  } catch {
    /* The active selection is only a convenience preference. */
  }
}

function projectModalStatus(message, kind = "info") {
  const node = dom.projectStatus;
  if (!node) return;
  node.textContent = message || "";
  if (kind) node.dataset.state = kind;
  else delete node.dataset.state;
  node.hidden = !message;
}

function projectRailWarning(message) {
  if (!dom.projectRailNote) return;
  if (message) {
    dom.projectRailNote.textContent = message;
    dom.projectRailNote.dataset.state = "error";
    return;
  }
  dom.projectRailNote.replaceChildren(
    document.createTextNode("Saved only on this device in "),
    htmlEl("code", "", "AppData/proxima/projects.json"),
    document.createTextNode("."),
  );
  delete dom.projectRailNote.dataset.state;
}

function persistProjectStore() {
  const text = `${JSON.stringify(SpacesLib.buildProjectStore(state.projects, state.chats), null, 2)}\n`;
  const next = projectState.saveChain
    .catch(() => {})
    .then(() => appDataWriteText(LOCAL_PROJECTS_FILE, text));
  projectState.saveChain = next;
  return next;
}

function ensureActiveChatRecord() {
  if (!projectState.loaded) return null;
  let chat = activeChatRecord();
  if (!chat) {
    chat = SpacesLib.createChatRecord(state.activeProjectId || null);
    state.chats.push(chat);
    state.activeChatId = chat.id;
  }
  return chat;
}

function ensureChatForDocs() {
  if (!projectState.loaded) return null;
  let chat = activeChatRecord();
  let created = false;
  if (!chat) {
    chat = SpacesLib.createChatRecord(state.activeProjectId || null);
    state.chats.push(chat);
    state.activeChatId = chat.id;
    created = true;
  }
  saveActiveWorkspacePref();
  renderProjectRail();
  if (created) {
    persistProjectStore().catch((error) => {
      const message = `Could not write AppData/proxima/projects.json: ${errorText(error)}`;
      projectState.loadWarning = message;
      projectRailWarning(message);
    });
  }
  return chat;
}

function discardEmptyChatRecord(chatId) {
  if (!chatId) return false;
  const chat = state.chats.find((item) => item.id === chatId);
  if (!chat) return false;
  if (Array.isArray(chat.messages) && chat.messages.length) return false;
  if (state.activeChatId === chatId && state.chat.messages.length) return false;
  state.chats = state.chats.filter((item) => item.id !== chatId);
  if (state.activeChatId === chatId) {
    state.activeChatId = null;
    state.chat.messages = [];
    saveActiveWorkspacePref();
  }
  persistProjectStore().catch((error) => {
    const message = `Could not write AppData/proxima/projects.json: ${errorText(error)}`;
    projectState.loadWarning = message;
    projectRailWarning(message);
  });
  renderProjectRail();
  return true;
}

function renderKnowledgeUI() {
  if (knowledgeShelf) knowledgeShelf.render();
}

function initLocalKnowledge() {
  if (!RagLib || typeof createKnowledgeShelf !== "function") return;
  knowledgeShelf = createKnowledgeShelf({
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
    getActiveChatId: () => state.activeChatId,
    getChats: () => state.chats,
    isChatBusy: () => state.chat.busy,
    areProjectsVerified: () => Boolean(projectState.storeVerified),
    discardEmptyChatRecord,
    addChatImageFiles,
  });
  knowledgeShelf.init();
}

function persistActiveChatRecord() {
  if (!projectState.loaded) return;
  if (!state.chat.messages.length) return;
  const chat = ensureActiveChatRecord();
  if (!chat) return;
  chat.projectId = state.activeProjectId || null;
  chat.messages = state.chat.messages
    .map((item) => SpacesLib.normalizeChatMessage(item))
    .filter(Boolean)
    .slice(-SpacesLib.CHAT_MESSAGES_LIMIT);
  if (!chat.title || chat.title === "New chat") {
    chat.title = SpacesLib.newChatTitle(chat.messages, "New chat");
  }
  chat.updatedAt = new Date().toISOString();
  saveActiveWorkspacePref();
  persistProjectStore().catch((error) => {
    const message = `Could not save chat history to AppData: ${errorText(error)}`;
    projectState.loadWarning = message;
    projectRailWarning(message);
  });
  renderProjectRail();
}

function deleteStoredChat(chatId) {
  const chat = state.chats.find((item) => item.id === chatId);
  if (!chat) return;
  if (state.chat.busy && state.activeChatId === chatId) {
    chatComposerStatus("Wait for the current reply to finish before removing this chat.", "info", 4000);
    return;
  }
  state.chats = state.chats.filter((item) => item.id !== chatId);
  if (knowledgeShelf) knowledgeShelf.removeDocsForChats([chatId]);
  if (arenaMode) arenaMode.onChatsRemoved([chatId]);
  if (state.activeChatId === chatId) {
    state.activeChatId = null;
    state.chat.messages = [];
    saveActiveWorkspacePref();
  }
  persistProjectStore().catch((error) => {
    const message = `Could not update AppData/proxima/projects.json: ${errorText(error)}`;
    projectState.loadWarning = message;
    projectRailWarning(message);
  });
  renderProjectWorkspace();
  renderChat();
  showLocalToast("Chat removed from this device.", { duration: 3500 });
}

function chooseWorkspace(projectId, chatId) {
  state.activeProjectId = projectId || null;
  if (chatId) {
    const chat = state.chats.find((item) => item.id === chatId);
    if (chat) {
      state.activeProjectId = chat.projectId || null;
      state.activeChatId = chat.id;
      state.chat.messages = chat.messages
        .map((item) => SpacesLib.normalizeChatMessage(item))
        .filter(Boolean);
    } else {
      state.activeChatId = null;
      state.chat.messages = [];
    }
  } else {
    state.activeChatId = null;
    state.chat.messages = [];
  }
  if (arenaMode) arenaMode.onActiveChatChange(state.activeChatId || null);
  chatPptxDrafts.clear();
  if (typeof closeDesktopSlashMenu === "function") closeDesktopSlashMenu(false);
  saveActiveWorkspacePref();
  renderProjectWorkspace();
  renderChat();
}

function selectProject(projectId) {
  if (state.chat.busy) {
    chatComposerStatus("Wait for the current reply to finish before switching projects.", "info", 4000);
    return;
  }
  if (arenaMode && arenaMode.hasOpenRun()) {
    chatComposerStatus("Pick a winner, use the best answer, or clear the comparison before switching projects.", "info", 5500);
    return;
  }
  const id = projectId || null;
  if (id && !projectById(id)) return;
  const chats = SpacesLib.filterChats(state.chats, id);
  chooseWorkspace(id, chats.length ? chats[0].id : null);
  if (dom.chatInput) dom.chatInput.focus();
}

function selectProjectChat(chatId) {
  if (state.chat.busy) {
    chatComposerStatus("Wait for the current reply to finish before switching chats.", "info", 4000);
    return;
  }
  if (arenaMode && arenaMode.hasOpenRun()) {
    chatComposerStatus("Pick a winner, use the best answer, or clear the comparison before switching chats.", "info", 5500);
    return;
  }
  const chat = state.chats.find((item) => item.id === chatId);
  if (!chat) return;
  chooseWorkspace(chat.projectId || null, chat.id);
  if (dom.chatInput) dom.chatInput.focus();
}

function startNewWorkspaceChat(openChatTab = false) {
  if (state.chat.busy) {
    chatComposerStatus("Wait for the current reply to finish before starting a new chat.", "info", 4000);
    return;
  }
  if (arenaMode && arenaMode.hasOpenRun()) {
    chatComposerStatus("Pick a winner, use the best answer, or clear the comparison before starting a new chat.", "info", 5500);
    return;
  }
  state.activeChatId = null;
  state.chat.messages = [];
  if (arenaMode) arenaMode.onActiveChatChange(null);
  chatPptxDrafts.clear();
  state.chat.attachments.forEach(releaseChatAttachment);
  state.chat.attachments = [];
  renderChatAttachments();
  if (dom.chatInput) dom.chatInput.value = "";
  setStatus(dom.chatPasteStatus, "", "info");
  if (typeof closeDesktopSlashMenu === "function") closeDesktopSlashMenu(false);
  saveActiveWorkspacePref();
  renderProjectWorkspace();
  renderChat();
  if (openChatTab) {
    const chatTab = dom.tabs.find((item) => item.dataset.tab === "chat");
    if (chatTab) activateTab(chatTab);
  }
  if (dom.chatInput) dom.chatInput.focus();
}

function buildProjectRailRow(project) {
  const id = project ? project.id : null;
  const active = (state.activeProjectId || null) === id;
  const row = htmlEl("div", `project-row${active ? " is-active" : ""}`);
  row.setAttribute("role", "listitem");
  const main = htmlEl("button", "project-row-main");
  main.type = "button";
  main.setAttribute("aria-current", active ? "true" : "false");
  main.title = project ? project.name : "General chats";
  main.appendChild(htmlEl("span", "project-row-icon", project ? project.icon : "💬"));
  const copy = htmlEl("span", "project-row-copy");
  copy.appendChild(htmlEl("strong", "project-row-name", project ? project.name : "General"));
  const count = SpacesLib.countChats(state.chats, id);
  copy.appendChild(htmlEl("small", "project-row-meta", `${count} ${count === 1 ? "chat" : "chats"}`));
  main.appendChild(copy);
  main.addEventListener("click", () => selectProject(id));
  row.appendChild(main);
  if (project) {
    const edit = htmlEl("button", "project-row-edit", "✎");
    edit.type = "button";
    edit.title = `Edit ${project.name}`;
    edit.setAttribute("aria-label", `Edit project ${project.name}`);
    edit.addEventListener("click", () => openProjectModal(project.id));
    row.appendChild(edit);
  }
  return row;
}

function buildProjectChatRow(chat) {
  const active = state.activeChatId === chat.id;
  const row = htmlEl("div", `project-chat-row${active ? " is-active" : ""}`);
  row.setAttribute("role", "listitem");
  const main = htmlEl("button", "project-chat-main");
  main.type = "button";
  main.title = chat.title;
  main.setAttribute("aria-current", active ? "true" : "false");
  const copy = htmlEl("span", "project-chat-copy");
  copy.appendChild(htmlEl("strong", "project-chat-title", chat.title));
  copy.appendChild(htmlEl("small", "project-chat-time", SpacesLib.relativeTime(chat.updatedAt)));
  main.appendChild(copy);
  main.addEventListener("click", () => selectProjectChat(chat.id));
  row.appendChild(main);
  const remove = htmlEl("button", "project-chat-delete", "×");
  remove.type = "button";
  remove.title = `Delete chat ${chat.title}`;
  remove.setAttribute("aria-label", `Delete chat ${chat.title}`);
  remove.addEventListener("click", (event) => {
    event.stopPropagation();
    deleteStoredChat(chat.id);
  });
  row.appendChild(remove);
  return row;
}

function renderProjectRail() {
  if (dom.projectRailNote) {
    if (projectState.loadWarning) projectRailWarning(projectState.loadWarning);
    else projectRailWarning("");
  }
  if (!dom.projectList || !dom.projectChatList) return;
  dom.projectList.replaceChildren();
  dom.projectChatList.replaceChildren();
  if (!projectState.loaded) {
    dom.projectList.appendChild(htmlEl("p", "project-rail-empty", "Loading private projects…"));
    return;
  }
  dom.projectList.appendChild(buildProjectRailRow(null));
  state.projects.forEach((project) => {
    dom.projectList.appendChild(buildProjectRailRow(project));
  });
  if (!state.projects.length) {
    dom.projectList.appendChild(
      htmlEl("p", "project-rail-empty", "No projects yet. Create one to keep instructions, files, and history together."),
    );
  }
  const chats = SpacesLib.filterChats(state.chats, state.activeProjectId || null);
  if (!chats.length) {
    dom.projectChatList.appendChild(
      htmlEl("p", "project-rail-empty", "No chats here yet. Send a message to start this history."),
    );
    return;
  }
  chats.forEach((chat) => dom.projectChatList.appendChild(buildProjectChatRow(chat)));
}

function applyGeneralChatHeader() {
  const name = String(state.onboarding.name || "").trim();
  const tone = String(state.onboarding.tone || "").trim();
  const role = String(state.onboarding.role || "").trim();
  if (dom.chatSpaceEyebrow) dom.chatSpaceEyebrow.textContent = "Unified single chat · desktop mode";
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
  if (dom.projectEdit) dom.projectEdit.hidden = true;
  if (dom.projectContextBar) {
    dom.projectContextBar.replaceChildren();
    dom.projectContextBar.hidden = true;
  }
  if (dom.projectComposerContext) {
    dom.projectComposerContext.replaceChildren();
    dom.projectComposerContext.hidden = true;
  }
}

function renderProjectContextUI() {
  const project = activeProject();
  if (!project) {
    applyGeneralChatHeader();
    return;
  }
  const skillCount = activeProjectSkillsCount();
  const hasInstructions = Boolean(project.instructions && project.instructions.trim());
  const refCount = project.references.length;
  if (dom.chatSpaceEyebrow) dom.chatSpaceEyebrow.textContent = "Project workspace · private AppData";
  if (dom.chatGreeting) dom.chatGreeting.textContent = `${project.icon} ${project.name}`;
  if (dom.chatLede) {
    dom.chatLede.textContent =
      "Project instructions, pinned references, and enabled local skills are added to every message in this workspace.";
  }
  if (dom.chatEmptyTitle) dom.chatEmptyTitle.textContent = `Start a chat in ${project.name}`;
  if (dom.chatEmptyDesc) {
    dom.chatEmptyDesc.textContent =
      "This history stays inside this project. Project instructions, pinned references, and enabled local skills go with each message.";
  }
  if (dom.projectEdit) dom.projectEdit.hidden = false;
  if (dom.projectContextBar) {
    dom.projectContextBar.replaceChildren();
    const chips = [
      hasInstructions ? "Instructions active" : "No instructions yet",
      `${skillCount} local ${skillCount === 1 ? "skill" : "skills"} active`,
      `${refCount} reference ${refCount === 1 ? "file" : "files"}`,
      `Model: ${SpacesLib.modelOption(project.defaultModel).label}`,
      `Skill: ${SpacesLib.skillOption(project.defaultSkill).label}`,
    ];
    chips.forEach((label, index) => {
      dom.projectContextBar.appendChild(
        htmlEl("span", `project-context-chip${index === 0 && hasInstructions ? " is-on" : ""}`, label),
      );
    });
    dom.projectContextBar.hidden = false;
  }
  if (dom.projectComposerContext) {
    dom.projectComposerContext.replaceChildren();
    const copy = htmlEl("span", "project-composer-copy");
    copy.appendChild(htmlEl("strong", "", `${project.icon} ${project.name}`));
    const parts = [];
    if (hasInstructions) parts.push("project instructions");
    parts.push(`${skillCount} enabled local ${skillCount === 1 ? "skill" : "skills"}`);
    if (refCount) parts.push(`${refCount} pinned reference ${refCount === 1 ? "file" : "files"}`);
    copy.appendChild(document.createTextNode(` · ${parts.join(", ")} sent with each message.`));
    dom.projectComposerContext.appendChild(copy);
    dom.projectComposerContext.hidden = false;
  }
}

function renderProjectWorkspace() {
  renderProjectRail();
  renderProjectContextUI();
  renderKnowledgeUI();
}

async function loadProjectsFromAppData() {
  let raw = null;
  let readFailed = false;
  let verified = true;
  try {
    raw = await appDataReadText(LOCAL_PROJECTS_FILE);
  } catch (error) {
    readFailed = true;
    verified = false;
    projectState.loadWarning = `Could not read AppData/proxima/projects.json: ${errorText(error)}`;
  }
  let projects = [];
  let chats = [];
  let shouldWrite = false;
  if (raw) {
    const parsed = SpacesLib.parseProjectStore(raw);
    if (parsed.ok) {
      projects = parsed.projects;
      chats = parsed.chats;
    } else {
      verified = false;
      projectState.loadWarning = `${parsed.error} The file was left untouched.`;
    }
  } else if (!readFailed) {
    shouldWrite = true;
    const legacy = loadChatCache()
      .map((item) => SpacesLib.normalizeChatMessage(item))
      .filter(Boolean);
    if (legacy.length) {
      const chat = SpacesLib.createChatRecord(null);
      chat.title = SpacesLib.newChatTitle(legacy, "Earlier chat");
      chat.messages = legacy;
      chats = [chat];
    }
  }
  state.projects = projects;
  state.chats = chats;
  projectState.loaded = true;
  projectState.storeVerified = verified;
  state.activeProjectId = null;
  state.activeChatId = null;
  const saved = readActiveWorkspacePref();
  if (saved) {
    const savedChat = saved.chatId ? state.chats.find((item) => item.id === saved.chatId) : null;
    if (savedChat) {
      state.activeProjectId = savedChat.projectId || null;
      state.activeChatId = savedChat.id;
    } else if (saved.projectId && projectById(saved.projectId)) {
      state.activeProjectId = saved.projectId;
    } else if (saved.projectId === null) {
      state.activeProjectId = null;
    }
  } else if (chats.length) {
    const earlier = chats.find((item) => !item.projectId);
    if (earlier) {
      state.activeChatId = earlier.id;
      state.activeProjectId = null;
    }
  }
  const active = activeChatRecord();
  state.chat.messages = active
    ? active.messages.map((item) => SpacesLib.normalizeChatMessage(item)).filter(Boolean)
    : [];
  if (verified) saveActiveWorkspacePref();
  renderProjectWorkspace();
  renderChat();
  if (shouldWrite) {
    try {
      await persistProjectStore();
    } catch (error) {
      projectState.loadWarning = `Could not create AppData/proxima/projects.json: ${errorText(error)}`;
      renderProjectRail();
    }
  }
}

function ensureProjectsLoaded() {
  if (projectState.loaded) return Promise.resolve();
  if (!projectState.loadingPromise) {
    projectState.loadingPromise = loadProjectsFromAppData().catch((error) => {
      projectState.loaded = true;
      projectState.storeVerified = false;
      projectState.loadWarning = `Could not load projects from AppData: ${errorText(error)}`;
      state.chat.messages = loadChatCache();
      renderProjectWorkspace();
      renderChat();
    });
  }
  return projectState.loadingPromise;
}

function populateProjectSelects() {
  if (dom.projectModel && !dom.projectModel.options.length) {
    SpacesLib.MODELS.forEach((item) => {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.label;
      dom.projectModel.appendChild(option);
    });
  }
  if (dom.projectSkill && !dom.projectSkill.options.length) {
    SpacesLib.SKILLS.forEach((item) => {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.label;
      dom.projectSkill.appendChild(option);
    });
  }
}

function updateProjectIconSelection(glyph) {
  if (!dom.projectIconGrid) return;
  [...dom.projectIconGrid.querySelectorAll("button[data-icon]")].forEach((button) => {
    const selected = button.dataset.icon === glyph;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-checked", selected ? "true" : "false");
    button.tabIndex = selected ? 0 : -1;
  });
}

function renderProjectIconGrid(selected) {
  if (!dom.projectIconGrid) return;
  const activeGlyph = SpacesLib.normalizeIcon(selected);
  dom.projectIconGrid.replaceChildren();
  SpacesLib.ICONS.forEach((icon) => {
    const button = htmlEl("button", "project-icon-choice", icon.glyph);
    button.type = "button";
    button.dataset.icon = icon.glyph;
    button.title = icon.label;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-label", `${icon.label} icon`);
    const selectedNow = icon.glyph === activeGlyph;
    if (selectedNow) button.classList.add("is-selected");
    button.setAttribute("aria-checked", selectedNow ? "true" : "false");
    button.addEventListener("click", () => {
      projectState.draftIcon = icon.glyph;
      updateProjectIconSelection(icon.glyph);
    });
    button.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...dom.projectIconGrid.querySelectorAll("button[data-icon]")];
      const index = buttons.indexOf(button);
      const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
      const next = buttons[(index + step + buttons.length) % buttons.length];
      if (next) {
        projectState.draftIcon = next.dataset.icon;
        updateProjectIconSelection(next.dataset.icon);
        next.focus();
      }
    });
    dom.projectIconGrid.appendChild(button);
  });
}

function renderProjectRefList() {
  const host = dom.projectRefList;
  if (!host) return;
  host.replaceChildren();
  if (!projectState.draftReferences.length) {
    host.appendChild(htmlEl("p", "project-ref-empty", "No reference files pinned yet."));
    return;
  }
  projectState.draftReferences.forEach((ref) => {
    const row = htmlEl("div", "project-ref-item");
    row.appendChild(htmlEl("span", "project-ref-icon", "📄"));
    const copy = htmlEl("div", "project-ref-copy");
    copy.appendChild(htmlEl("strong", "project-ref-name", ref.name));
    const meta = `${Number(ref.chars || 0).toLocaleString()} chars${ref.truncated ? " · shortened to fit" : ""}`;
    copy.appendChild(htmlEl("small", "project-ref-meta", meta));
    row.appendChild(copy);
    const remove = htmlEl("button", "project-ref-remove", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove reference file ${ref.name}`);
    remove.title = "Remove reference file";
    remove.addEventListener("click", () => {
      projectState.draftReferences = projectState.draftReferences.filter((item) => item.id !== ref.id);
      renderProjectRefList();
      projectModalStatus("");
    });
    row.appendChild(remove);
    host.appendChild(row);
  });
}

function addProjectReferenceFiles(items) {
  const list = projectState.draftReferences.slice();
  let added = 0;
  let replaced = 0;
  let rejected = 0;
  let shortened = 0;
  (items || []).forEach((item) => {
    const normalized = SpacesLib.normalizeReferenceFile({ name: item.name, content: item.content });
    if (!normalized) {
      rejected += 1;
      return;
    }
    const index = list.findIndex((ref) => ref.name.toLowerCase() === normalized.name.toLowerCase());
    if (index !== -1) {
      list[index] = normalized;
      replaced += 1;
    } else if (list.length >= SpacesLib.MAX_REFERENCES) {
      rejected += 1;
      return;
    } else {
      list.push(normalized);
      added += 1;
    }
    if (normalized.truncated) shortened += 1;
  });
  const before = list.length;
  projectState.draftReferences = SpacesLib.normalizeReferences(list);
  const dropped = Math.max(0, before - projectState.draftReferences.length);
  renderProjectRefList();
  if (rejected || dropped) {
    projectModalStatus(
      `Skipped ${rejected + dropped} file${rejected + dropped === 1 ? "" : "s"}. Pin UTF-8 text files (max 6 files, 12,000 chars each).`,
      "error",
    );
  } else if (replaced) {
    projectModalStatus(`Updated ${replaced} pinned reference ${replaced === 1 ? "file" : "files"}.`, "ok");
  } else if (added) {
    projectModalStatus(
      `Pinned ${added} reference ${added === 1 ? "file" : "files"}${shortened ? " (shortened to fit the limit)" : ""}.`,
      "ok",
    );
  } else {
    projectModalStatus("");
  }
}

async function pickProjectReferenceFiles() {
  if (projectState.draftReferences.length >= SpacesLib.MAX_REFERENCES) {
    projectModalStatus("Remove a pinned file before adding another (max 6).", "error");
    return;
  }
  if (!isTauriRuntime()) {
    if (dom.projectRefInput) {
      dom.projectRefInput.value = "";
      dom.projectRefInput.click();
    }
    return;
  }
  try {
    const selection = await open({
      title: "Pin reference files",
      multiple: true,
      directory: false,
      filters: [{ name: "Text reference files", extensions: SpacesLib.importDialogExtensions() }],
    });
    if (!selection) return;
    const paths = (Array.isArray(selection) ? selection : [selection]).slice(
      0,
      SpacesLib.MAX_REFERENCES - projectState.draftReferences.length,
    );
    const items = [];
    let failed = 0;
    for (const path of paths) {
      try {
        const content = await readTextFile(path);
        items.push({ name: baseName(path), content });
      } catch {
        failed += 1;
      }
    }
    if (items.length) addProjectReferenceFiles(items);
    if (failed) {
      projectModalStatus(`Could not read ${failed} file${failed === 1 ? "" : "s"} as UTF-8 text. Pin text files only.`, "error");
    }
  } catch (error) {
    projectModalStatus(`Could not open the file dialog: ${errorText(error)}`, "error");
  }
}

async function handleProjectRefInputChange(event) {
  const files = [...(event.target.files || [])].slice(
    0,
    SpacesLib.MAX_REFERENCES - projectState.draftReferences.length,
  );
  event.target.value = "";
  if (!files.length) return;
  const items = [];
  let failed = 0;
  for (const file of files) {
    try {
      items.push({ name: file.name, content: await file.text() });
    } catch {
      failed += 1;
    }
  }
  if (items.length) addProjectReferenceFiles(items);
  if (failed) {
    projectModalStatus(`Could not read ${failed} file${failed === 1 ? "" : "s"} as text.`, "error");
  }
}

function openProjectModal(projectId = null) {
  ensureProjectsLoaded();
  const existing = projectId ? projectById(projectId) : null;
  if (projectId && !existing) return;
  projectState.editingId = existing ? existing.id : null;
  projectState.draftIcon = existing ? existing.icon : SpacesLib.ICONS[0].glyph;
  projectState.draftReferences = existing
    ? existing.references.map((ref) => ({ ...ref }))
    : [];
  populateProjectSelects();
  if (dom.projectModalTitle) dom.projectModalTitle.textContent = existing ? "Edit project" : "New project";
  if (dom.projectName) dom.projectName.value = existing ? existing.name : "";
  if (dom.projectInstructions) dom.projectInstructions.value = existing ? existing.instructions : "";
  if (dom.projectModel) dom.projectModel.value = existing ? existing.defaultModel : "auto";
  if (dom.projectSkill) dom.projectSkill.value = existing ? existing.defaultSkill : "auto";
  if (dom.projectSave) dom.projectSave.textContent = existing ? "Save changes" : "Create project";
  if (dom.projectDelete) dom.projectDelete.hidden = !existing;
  if (dom.projectDeleteBox) dom.projectDeleteBox.hidden = true;
  if (dom.projectDeleteName) dom.projectDeleteName.textContent = existing ? existing.name : "";
  renderProjectIconGrid(projectState.draftIcon);
  renderProjectRefList();
  projectModalStatus("");
  projectState.modalOpen = true;
  projectState.modalFocus = document.activeElement;
  if (dom.projectModal) dom.projectModal.hidden = false;
  if (dom.projectName) {
    dom.projectName.focus();
    if (existing) {
      try { dom.projectName.select(); } catch { /* optional */ }
    }
  }
}

function closeProjectModal() {
  if (!projectState.modalOpen) return;
  projectState.modalOpen = false;
  if (dom.projectModal) dom.projectModal.hidden = true;
  if (dom.projectDeleteBox) dom.projectDeleteBox.hidden = true;
  projectModalStatus("");
  const previous = projectState.modalFocus;
  projectState.modalFocus = null;
  if (previous && typeof previous.focus === "function") {
    try { previous.focus(); } catch { /* optional */ }
  }
}

function trapProjectModalFocus(event) {
  if (event.key !== "Tab" || !projectState.modalOpen || !dom.projectModal) return;
  const nodes = [...dom.projectModal.querySelectorAll(
    'button:not([disabled]), input:not([disabled]):not([type="file"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )].filter((node) => !node.hidden && node.offsetParent !== null);
  if (!nodes.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function handleProjectFormSubmit(event) {
  event.preventDefault();
  const rawName = dom.projectName ? dom.projectName.value : "";
  const cleanName = rawName.replace(/\s+/g, " ").trim();
  if (!cleanName) {
    projectModalStatus("Add a project name.", "error");
    if (dom.projectName) dom.projectName.focus();
    return;
  }
  const existing = projectState.editingId ? projectById(projectState.editingId) : null;
  const duplicate = state.projects.some(
    (item) => (!existing || item.id !== existing.id) && item.name.toLowerCase() === cleanName.toLowerCase(),
  );
  if (duplicate) {
    projectModalStatus("A project with this name already exists. Pick a different name.", "error");
    if (dom.projectName) dom.projectName.focus();
    return;
  }
  if (!existing && state.projects.length >= SpacesLib.MAX_PROJECTS) {
    projectModalStatus(`Project limit reached (${SpacesLib.MAX_PROJECTS}). Delete a project before adding more.`, "error");
    return;
  }
  const otherIds = state.projects
    .filter((item) => !existing || item.id !== existing.id)
    .map((item) => item.id);
  const normalized = SpacesLib.normalizeProject(
    {
      id: existing ? existing.id : undefined,
      name: cleanName,
      icon: projectState.draftIcon,
      instructions: dom.projectInstructions ? dom.projectInstructions.value : "",
      references: projectState.draftReferences,
      defaultModel: dom.projectModel ? dom.projectModel.value : "auto",
      defaultSkill: dom.projectSkill ? dom.projectSkill.value : "auto",
      createdAt: existing ? existing.createdAt : undefined,
      updatedAt: new Date().toISOString(),
    },
    otherIds,
  );
  if (!normalized) {
    projectModalStatus("Check the name (max 60 chars) and instructions (max 8,000 chars).", "error");
    return;
  }
  if (existing) {
    normalized.createdAt = existing.createdAt;
    state.projects = state.projects.map((item) => (item.id === existing.id ? normalized : item));
  } else {
    state.projects.push(normalized);
  }
  persistProjectStore().catch((error) => {
    const message = `Could not write AppData/proxima/projects.json: ${errorText(error)}`;
    projectState.loadWarning = message;
    projectRailWarning(message);
  });
  projectState.editingId = null;
  if (!existing) {
    closeProjectModal();
    if (!state.chat.busy) {
      chooseWorkspace(normalized.id, null);
      if (dom.chatInput) dom.chatInput.focus();
    } else {
      renderProjectWorkspace();
      chatComposerStatus(`Project “${normalized.name}” created. Open it after this reply finishes.`, "ok", 5000);
    }
    showLocalToast(`Project “${normalized.name}” created on this device.`, { duration: 3500 });
    return;
  }
  closeProjectModal();
  renderProjectWorkspace();
  if (state.activeProjectId === normalized.id && !state.chat.messages.length) renderChat();
  showLocalToast(`Project “${normalized.name}” updated.`, { duration: 3500 });
}

function requestDeleteActiveProject() {
  const existing = projectState.editingId ? projectById(projectState.editingId) : null;
  if (!existing) return;
  if (dom.projectDeleteName) dom.projectDeleteName.textContent = existing.name;
  if (dom.projectDeleteBox) dom.projectDeleteBox.hidden = false;
  if (dom.projectDelete) dom.projectDelete.hidden = true;
  projectModalStatus("");
  if (dom.projectDeleteCancel) dom.projectDeleteCancel.focus();
}

function cancelDeleteProject() {
  if (dom.projectDeleteBox) dom.projectDeleteBox.hidden = true;
  if (dom.projectDelete) dom.projectDelete.hidden = !projectState.editingId;
  if (dom.projectDelete) dom.projectDelete.focus();
}

function confirmDeleteProject() {
  const existing = projectState.editingId ? projectById(projectState.editingId) : null;
  if (!existing) return;
  if (state.chat.busy && state.activeProjectId === existing.id) {
    projectModalStatus("Wait for the current reply to finish before deleting this project.", "error");
    return;
  }
  const removedChatIds = state.chats.filter((chat) => chat.projectId === existing.id).map((chat) => chat.id);
  state.projects = state.projects.filter((item) => item.id !== existing.id);
  state.chats = state.chats.filter((chat) => chat.projectId !== existing.id);
  if (knowledgeShelf && removedChatIds.length) knowledgeShelf.removeDocsForChats(removedChatIds);
  if (arenaMode && removedChatIds.length) arenaMode.onChatsRemoved(removedChatIds);
  if (state.activeProjectId === existing.id) {
    state.activeProjectId = null;
    state.activeChatId = null;
    state.chat.messages = [];
    chatPptxDrafts.clear();
    saveActiveWorkspacePref();
  }
  projectState.editingId = null;
  persistProjectStore().catch((error) => {
    const message = `Could not write AppData/proxima/projects.json: ${errorText(error)}`;
    projectState.loadWarning = message;
    projectRailWarning(message);
  });
  closeProjectModal();
  renderProjectWorkspace();
  renderChat();
  if (dom.chatInput) dom.chatInput.focus();
  showLocalToast(`Project “${existing.name}” and its chats deleted from this device.`, { duration: 4000 });
}

function initProjectSpaces() {
  populateProjectSelects();
  renderProjectIconGrid(projectState.draftIcon);
  renderProjectRefList();
  renderProjectRail();
  renderProjectContextUI();
  if (dom.projectNew) {
    dom.projectNew.addEventListener("click", () => openProjectModal(null));
  }
  if (dom.chatNew) {
    dom.chatNew.addEventListener("click", () => startNewWorkspaceChat(true));
  }
  if (dom.projectEdit) {
    dom.projectEdit.addEventListener("click", () => {
      const project = activeProject();
      if (project) openProjectModal(project.id);
    });
  }
  if (dom.projectModalClose) dom.projectModalClose.addEventListener("click", closeProjectModal);
  if (dom.projectCancel) dom.projectCancel.addEventListener("click", closeProjectModal);
  if (dom.projectModal) {
    dom.projectModal.addEventListener("click", (event) => {
      if (event.target === dom.projectModal) closeProjectModal();
    });
    dom.projectModal.addEventListener("keydown", trapProjectModalFocus);
  }
  if (dom.projectForm) dom.projectForm.addEventListener("submit", handleProjectFormSubmit);
  if (dom.projectAddRefs) dom.projectAddRefs.addEventListener("click", pickProjectReferenceFiles);
  if (dom.projectRefInput) dom.projectRefInput.addEventListener("change", handleProjectRefInputChange);
  if (dom.projectDelete) dom.projectDelete.addEventListener("click", requestDeleteActiveProject);
  if (dom.projectDeleteCancel) dom.projectDeleteCancel.addEventListener("click", cancelDeleteProject);
  if (dom.projectDeleteConfirm) dom.projectDeleteConfirm.addEventListener("click", confirmDeleteProject);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && projectState.modalOpen) {
      event.preventDefault();
      closeProjectModal();
    }
  });
  ensureProjectsLoaded();
}

/* ---- Prompt Library & Slash Command Manager (local AppData) -------------- */

const LOCAL_PROMPT_LIBRARY_FILE = "proxima/prompt-library.json";
const promptLibraryState = {
  loaded: false,
  loadingPromise: null,
  prompts: PromptLib.defaultPrompts(),
  query: "",
  category: "all",
  editingId: null,
  slashOpen: false,
  slashItems: [],
  slashIndex: 0,
  fill: null,
  saveChain: Promise.resolve(),
  loadWarning: "",
};

function promptModalStatus(message, stateName = "info") {
  const node = dom.promptStatus;
  if (!node) return;
  node.textContent = message || "";
  if (stateName) node.dataset.state = stateName;
  else delete node.dataset.state;
  node.hidden = !message;
}
function promptFillStatus(message, stateName = "info") {
  const node = dom.promptFillStatus;
  if (!node) return;
  node.textContent = message || "";
  if (stateName) node.dataset.state = stateName;
  else delete node.dataset.state;
  node.hidden = !message;
}
function promptSettingsStatus(message, stateName = "info") {
  const node = dom.settingsPromptsStatus;
  if (!node) return;
  node.textContent = message || "";
  if (stateName) node.dataset.state = stateName;
  else delete node.dataset.state;
  node.hidden = !message;
}
function renderPromptVarChips(container, body, emptyText) {
  if (!container) return;
  container.replaceChildren();
  const vars = PromptLib.extractVariables(body);
  if (!vars.length) {
    if (emptyText) container.appendChild(htmlEl("span", "pl-var-none", emptyText));
    return;
  }
  vars.forEach((name) => {
    container.appendChild(htmlEl("code", "pl-var-chip", `{{${name}}}`));
  });
}
function findLocalPrompt(id) {
  return promptLibraryState.prompts.find((item) => item.id === id) || null;
}
function persistPromptLibrary() {
  const text = JSON.stringify(PromptLib.buildPromptStore(promptLibraryState.prompts), null, 2) + "\n";
  const next = promptLibraryState.saveChain
    .catch(() => {})
    .then(() => appDataWriteText(LOCAL_PROMPT_LIBRARY_FILE, text));
  promptLibraryState.saveChain = next;
  return next;
}
async function loadPromptLibraryFromAppData() {
  let raw = null;
  let readFailed = false;
  try {
    raw = await appDataReadText(LOCAL_PROMPT_LIBRARY_FILE);
  } catch (error) {
    readFailed = true;
    promptLibraryState.loadWarning = "Could not read AppData/proxima/prompt-library.json. Defaults are shown.";
  }
  let prompts = PromptLib.defaultPrompts();
  let shouldWrite = false;
  if (raw) {
    const parsed = PromptLib.parsePromptStore(raw);
    if (parsed.ok) {
      prompts = PromptLib.mergeDefaultPrompts(parsed.prompts);
      if (prompts.length !== parsed.prompts.length) shouldWrite = true;
    } else {
      promptLibraryState.loadWarning = "Saved prompt-library.json could not be read. Defaults are shown and the file was not overwritten.";
    }
  } else if (!readFailed) {
    shouldWrite = true;
  }
  promptLibraryState.prompts = prompts;
  promptLibraryState.loaded = true;
  if (shouldWrite) {
    try {
      await persistPromptLibrary();
    } catch (error) {
      promptLibraryState.loadWarning = `Could not save defaults to AppData: ${errorText(error)}`;
    }
  }
  renderPromptLibraryViews();
  promptSettingsStatus(promptLibraryState.loadWarning, promptLibraryState.loadWarning ? "error" : "info");
  if (promptLibraryState.slashOpen && dom.chatInput) syncDesktopSlashMenu();
}
function ensurePromptLibraryLoaded() {
  if (promptLibraryState.loaded) return Promise.resolve();
  if (!promptLibraryState.loadingPromise) {
    promptLibraryState.loadingPromise = loadPromptLibraryFromAppData().catch((error) => {
      promptLibraryState.loaded = true;
      promptLibraryState.loadWarning = `Could not load Prompt Library from AppData: ${errorText(error)}`;
      renderPromptLibraryViews();
      promptSettingsStatus(promptLibraryState.loadWarning, "error");
    });
  }
  return promptLibraryState.loadingPromise;
}
function syncPromptCategoryOptions() {
  const categories = PromptLib.listCategories(promptLibraryState.prompts);
  if (dom.promptCategoryOptions) {
    dom.promptCategoryOptions.replaceChildren();
    const seen = new Set();
    PromptLib.DEFAULT_CATEGORIES.concat(categories).forEach((name) => {
      if (!name || seen.has(name)) return;
      seen.add(name);
      const option = document.createElement("option");
      option.value = name;
      dom.promptCategoryOptions.appendChild(option);
    });
  }
  if (dom.promptCategoryFilter) {
    const previous = promptLibraryState.category || "all";
    const select = dom.promptCategoryFilter;
    select.replaceChildren();
    const allOption = document.createElement("option");
    allOption.value = "all";
    allOption.textContent = "All categories";
    select.appendChild(allOption);
    categories.forEach((name) => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      select.appendChild(option);
    });
    const stillThere = previous !== "all" && categories.some((name) => name.toLowerCase() === String(previous).toLowerCase());
    promptLibraryState.category = previous === "all" || stillThere ? previous : "all";
    select.value = promptLibraryState.category;
  }
}
function renderPromptLibraryList() {
  const host = dom.promptList;
  if (!host) return;
  host.replaceChildren();
  if (!promptLibraryState.loaded) {
    host.appendChild(htmlEl("p", "pl-empty", "Loading your Prompt Library…"));
    return;
  }
  const visible = PromptLib.filterPrompts(
    PromptLib.sortPrompts(promptLibraryState.prompts),
    promptLibraryState.query,
    promptLibraryState.category
  );
  if (!promptLibraryState.prompts.length) {
    host.appendChild(htmlEl("p", "pl-empty", "No prompts yet. Press “+ New prompt” to add your first reusable prompt."));
    return;
  }
  if (!visible.length) {
    const filterName = promptLibraryState.category === "all" ? "" : ` in ${promptLibraryState.category}`;
    const queryName = promptLibraryState.query.trim() || "this filter";
    host.appendChild(htmlEl("p", "pl-empty", `No prompts match “${queryName}”${filterName}.`));
    return;
  }
  visible.forEach((item) => {
    const card = htmlEl("article", "pl-card");
    card.setAttribute("role", "listitem");
    card.dataset.promptId = item.id;
    card.dataset.category = item.category;
    const head = htmlEl("div", "pl-card-head");
    const titleWrap = htmlEl("div", "pl-card-title-wrap");
    titleWrap.appendChild(htmlEl("h3", "pl-card-title", item.title));
    titleWrap.appendChild(htmlEl("span", "pl-badge pl-badge-category", item.category));
    titleWrap.appendChild(htmlEl("span", "pl-badge", item.builtIn ? "Built-in" : "Custom"));
    if (item.pinned) titleWrap.appendChild(htmlEl("span", "pl-badge pl-badge-pin", "Pinned"));
    head.appendChild(titleWrap);
    const pinButton = htmlEl("button", `pl-pin-btn${item.pinned ? " is-pinned" : ""}`, "★");
    pinButton.type = "button";
    pinButton.setAttribute("aria-label", `${item.pinned ? "Unpin" : "Pin"} prompt ${item.title}`);
    pinButton.setAttribute("aria-pressed", item.pinned ? "true" : "false");
    pinButton.title = item.pinned ? "Unpin prompt" : "Pin prompt";
    pinButton.addEventListener("click", () => { togglePromptPinned(item.id); });
    head.appendChild(pinButton);
    card.appendChild(head);
    const preview = item.body.length > 240 ? `${item.body.slice(0, 239).trim()}…` : item.body;
    card.appendChild(htmlEl("p", "pl-card-body", preview));
    const varsWrap = htmlEl("div", "pl-card-vars");
    renderPromptVarChips(varsWrap, item.body, "No variables — inserts as-is");
    card.appendChild(varsWrap);
    const actions = htmlEl("div", "pl-card-actions");
    const addAction = (label, className, handler) => {
      const button = htmlEl("button", `btn ${className} btn-small`, label);
      button.type = "button";
      button.setAttribute("aria-label", `${label} prompt ${item.title}`);
      button.addEventListener("click", handler);
      actions.appendChild(button);
      return button;
    };
    addAction("Use", "btn-primary", () => { usePromptFromLibrary(item); });
    addAction("Edit", "btn-secondary", () => { openPromptEditor(item); });
    addAction("Duplicate", "btn-secondary", () => { duplicatePromptItem(item.id); });
    const deleteButton = addAction("Delete", "btn-secondary pl-danger", () => { deletePromptItem(item.id); });
    if (item.builtIn) {
      deleteButton.disabled = true;
      deleteButton.title = "Built-in prompts can be edited or duplicated, but not deleted.";
      deleteButton.setAttribute("aria-label", `Built-in prompt ${item.title} cannot be deleted`);
    }
    card.appendChild(actions);
    host.appendChild(card);
  });
}
function renderPromptSettingsSummary() {
  const node = dom.settingsPromptsSummary;
  if (!node) return;
  if (!promptLibraryState.loaded) {
    node.textContent = "Loading your Prompt Library…";
    return;
  }
  const prompts = promptLibraryState.prompts;
  const builtIn = prompts.filter((item) => item.builtIn).length;
  const custom = prompts.length - builtIn;
  const pinned = prompts.filter((item) => item.pinned).length;
  node.textContent = `${prompts.length} ${prompts.length === 1 ? "prompt" : "prompts"} · ${builtIn} built-in · ${custom} custom${pinned ? ` · ${pinned} pinned` : ""} · AppData/proxima/prompt-library.json`;
}
function renderPromptLibraryViews() {
  syncPromptCategoryOptions();
  renderPromptLibraryList();
  renderPromptSettingsSummary();
}
function syncPromptLibraryViews() {
  renderPromptLibraryViews();
  if (promptLibraryState.slashOpen) syncDesktopSlashMenu();
}
function updatePromptEditorVars() {
  if (!dom.promptBodyInput || !dom.promptEditorVars) return;
  renderPromptVarChips(
    dom.promptEditorVars,
    dom.promptBodyInput.value,
    "No variables yet — add {{topic}} where a value should be filled in."
  );
}
function openPromptEditor(item = null) {
  if (!dom.promptEditor) return;
  promptLibraryState.editingId = item ? item.id : null;
  if (dom.promptTitleInput) dom.promptTitleInput.value = item ? item.title : "";
  if (dom.promptBodyInput) dom.promptBodyInput.value = item ? item.body : "";
  if (dom.promptCategoryInput) dom.promptCategoryInput.value = item ? item.category : "";
  if (dom.promptEditorMode) dom.promptEditorMode.textContent = item ? "Edit prompt" : "New prompt";
  if (dom.promptEditorBuiltin) {
    dom.promptEditorBuiltin.hidden = !(item && item.builtIn);
    dom.promptEditorBuiltin.textContent = "Built-in · edits stay on this device";
  }
  updatePromptEditorVars();
  dom.promptEditor.hidden = false;
  promptModalStatus("", "");
  try { dom.promptEditor.scrollIntoView({ block: "nearest" }); } catch { /* optional */ }
  if (dom.promptTitleInput) dom.promptTitleInput.focus();
}
function closePromptEditor() {
  promptLibraryState.editingId = null;
  if (dom.promptEditor) dom.promptEditor.hidden = true;
}
async function savePromptFromEditor() {
  const title = dom.promptTitleInput ? dom.promptTitleInput.value.trim() : "";
  const body = dom.promptBodyInput ? dom.promptBodyInput.value : "";
  const category = dom.promptCategoryInput ? dom.promptCategoryInput.value.trim() : "";
  if (!title) {
    promptModalStatus("Add a prompt title.", "error");
    if (dom.promptTitleInput) dom.promptTitleInput.focus();
    return;
  }
  if (!body.trim()) {
    promptModalStatus("Add a prompt body.", "error");
    if (dom.promptBodyInput) dom.promptBodyInput.focus();
    return;
  }
  const existing = promptLibraryState.editingId ? findLocalPrompt(promptLibraryState.editingId) : null;
  const otherIds = promptLibraryState.prompts.filter((item) => !existing || item.id !== existing.id).map((item) => item.id);
  const candidate = PromptLib.normalizePrompt({
    id: existing ? existing.id : PromptLib.newPromptId(title, otherIds),
    title,
    body,
    category,
    builtIn: existing ? existing.builtIn : false,
    pinned: existing ? existing.pinned : false,
  });
  if (!candidate) {
    promptModalStatus("Check the title (max 80 chars) and prompt body (max 4,000 chars).", "error");
    return;
  }
  if (!existing && promptLibraryState.prompts.length >= PromptLib.MAX_PROMPTS) {
    promptModalStatus(`Prompt limit reached (${PromptLib.MAX_PROMPTS}). Delete a custom prompt before adding more.`, "error");
    return;
  }
  if (existing) {
    promptLibraryState.prompts = promptLibraryState.prompts.map((item) => (item.id === existing.id ? candidate : item));
  } else {
    promptLibraryState.prompts = promptLibraryState.prompts.concat([candidate]);
  }
  closePromptEditor();
  syncPromptLibraryViews();
  try {
    await persistPromptLibrary();
    promptModalStatus(`Saved “${candidate.title}” to AppData/proxima/prompt-library.json.`, "ok");
  } catch (error) {
    promptModalStatus(`Saved in this session, but the AppData write failed: ${errorText(error)}`, "error");
  }
}
async function togglePromptPinned(id) {
  const item = findLocalPrompt(id);
  if (!item) return;
  item.pinned = !item.pinned;
  syncPromptLibraryViews();
  try {
    await persistPromptLibrary();
    promptModalStatus(`${item.pinned ? "Pinned" : "Unpinned"} “${item.title}”.`, "ok");
  } catch (error) {
    promptModalStatus(`Could not save the pin change: ${errorText(error)}`, "error");
  }
}
async function duplicatePromptItem(id) {
  const item = findLocalPrompt(id);
  if (!item) return;
  if (promptLibraryState.prompts.length >= PromptLib.MAX_PROMPTS) {
    promptModalStatus(`Prompt limit reached (${PromptLib.MAX_PROMPTS}). Delete a custom prompt before duplicating.`, "error");
    return;
  }
  const title = `${item.title} copy`.slice(0, PromptLib.TITLE_MAX).trim();
  const copy = PromptLib.normalizePrompt({
    id: PromptLib.newPromptId(title, promptLibraryState.prompts.map((entry) => entry.id)),
    title,
    body: item.body,
    category: item.category,
    builtIn: false,
    pinned: false,
  });
  if (!copy) return;
  promptLibraryState.prompts = promptLibraryState.prompts.concat([copy]);
  syncPromptLibraryViews();
  try {
    await persistPromptLibrary();
    promptModalStatus(`Duplicated as “${copy.title}”.`, "ok");
  } catch (error) {
    promptModalStatus(`Could not save the duplicate: ${errorText(error)}`, "error");
  }
}
async function deletePromptItem(id) {
  const item = findLocalPrompt(id);
  if (!item || item.builtIn) return;
  const ok = window.confirm(`Delete prompt “${item.title}”? It is removed from AppData/proxima/prompt-library.json.`);
  if (!ok) return;
  promptLibraryState.prompts = promptLibraryState.prompts.filter((entry) => entry.id !== id);
  if (promptLibraryState.editingId === id) closePromptEditor();
  syncPromptLibraryViews();
  try {
    await persistPromptLibrary();
    promptModalStatus(`Deleted “${item.title}”.`, "ok");
  } catch (error) {
    promptModalStatus(`Could not save the deletion: ${errorText(error)}`, "error");
  }
}
async function exportPromptLibrary() {
  const json = PromptLib.buildPromptExport(promptLibraryState.prompts);
  const bytes = new TextEncoder().encode(json);
  try {
    if (isTauriRuntime()) {
      const target = await saveBytesWithDialog("proxima-prompt-library.json", bytes, "JSON");
      if (!target) return;
      promptModalStatus(`Exported ${promptLibraryState.prompts.length} ${promptLibraryState.prompts.length === 1 ? "prompt" : "prompts"} to ${target}.`, "ok");
    } else {
      downloadBytesInBrowser("proxima-prompt-library.json", bytes, "application/json");
      promptModalStatus(`Exported ${promptLibraryState.prompts.length} ${promptLibraryState.prompts.length === 1 ? "prompt" : "prompts"} as JSON.`, "ok");
    }
  } catch (error) {
    promptModalStatus(`Could not export prompts: ${errorText(error)}`, "error");
  }
}
async function importPromptLibraryText(text) {
  const parsed = PromptLib.parsePromptImport(text);
  if (!parsed.ok) {
    promptModalStatus(parsed.error || "Could not import that JSON file.", "error");
    return;
  }
  const merged = PromptLib.mergeImportedPrompts(promptLibraryState.prompts, parsed.prompts);
  if (!merged.added) {
    const message = merged.full
      ? `Prompt limit reached (${PromptLib.MAX_PROMPTS}). No prompts were imported.`
      : `No new prompts were imported. ${(merged.skipped || 0) + (parsed.skipped || 0)} duplicate or invalid item(s) skipped.`;
    promptModalStatus(message, "error");
    return;
  }
  promptLibraryState.prompts = merged.prompts;
  syncPromptLibraryViews();
  const skipped = (merged.skipped || 0) + (parsed.skipped || 0);
  try {
    await persistPromptLibrary();
    promptModalStatus(
      `Imported ${merged.added} ${merged.added === 1 ? "prompt" : "prompts"}${skipped ? ` · ${skipped} skipped` : ""}${merged.full ? " · prompt limit reached" : ""}.`,
      merged.full ? "error" : "ok"
    );
  } catch (error) {
    promptModalStatus(`Imported in this session, but the AppData write failed: ${errorText(error)}`, "error");
  }
}
function openPromptLibraryModal() {
  if (!dom.promptLibraryModal) return;
  closeDesktopSlashMenu(false);
  ensurePromptLibraryLoaded();
  closePromptEditor();
  promptLibraryState.query = "";
  promptLibraryState.category = "all";
  if (dom.promptSearch) dom.promptSearch.value = "";
  promptModalStatus("", "");
  renderPromptLibraryViews();
  dom.promptLibraryModal.hidden = false;
  if (dom.promptSearch) dom.promptSearch.focus();
}
function closePromptLibraryModal(restoreFocus = false) {
  if (!dom.promptLibraryModal || dom.promptLibraryModal.hidden) return;
  closePromptEditor();
  promptLibraryState.query = "";
  if (dom.promptSearch) dom.promptSearch.value = "";
  promptModalStatus("", "");
  dom.promptLibraryModal.hidden = true;
  if (restoreFocus && dom.chatPrompts) dom.chatPrompts.focus();
}
function closePromptFillModal(clearOnly = true) {
  promptLibraryState.fill = null;
  if (dom.promptFillModal) dom.promptFillModal.hidden = true;
  if (dom.promptFillFields) dom.promptFillFields.replaceChildren();
  promptFillStatus("", "");
  if (!clearOnly && dom.chatInput) dom.chatInput.focus();
}
function cancelPromptFill() {
  if (!dom.promptFillModal || dom.promptFillModal.hidden) return;
  const previous = promptLibraryState.fill ? promptLibraryState.fill.previousComposer : null;
  closePromptFillModal(true);
  if (dom.chatInput && previous !== null) {
    dom.chatInput.value = previous;
    dom.chatInput.focus();
    try { dom.chatInput.setSelectionRange(previous.length, previous.length); } catch { /* optional */ }
  }
}
function openPromptFillModal(item, vars) {
  if (!dom.promptFillModal || !dom.promptFillFields) return;
  promptLibraryState.fill = {
    item,
    vars,
    values: {},
    previousComposer: dom.chatInput ? dom.chatInput.value : "",
  };
  if (dom.promptFillTitle) dom.promptFillTitle.textContent = item.title;
  if (dom.promptFillNote) {
    dom.promptFillNote.textContent = `Fill ${vars.length} ${vars.length === 1 ? "field" : "fields"} for this ${item.category || "General"} prompt. Empty fields insert as blank text.`;
  }
  promptFillStatus("", "");
  const host = dom.promptFillFields;
  host.replaceChildren();
  const inputs = [];
  vars.forEach((name, index) => {
    const wrap = htmlEl("div", "prompt-fill-field");
    const inputId = `prompt-fill-input-${index}`;
    const label = htmlEl("label", "", `{{${name}}}`);
    label.htmlFor = inputId;
    const input = document.createElement("input");
    input.type = "text";
    input.id = inputId;
    input.name = name;
    input.dataset.variable = name;
    input.maxLength = 4000;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = `Value for ${name}`;
    input.addEventListener("input", () => {
      if (promptLibraryState.fill) promptLibraryState.fill.values[name] = input.value;
      promptFillStatus("", "");
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        if (index < inputs.length - 1) {
          inputs[index + 1].focus();
          inputs[index + 1].select();
        } else {
          submitPromptFill();
        }
      }
    });
    wrap.appendChild(label);
    wrap.appendChild(input);
    host.appendChild(wrap);
    inputs.push(input);
  });
  dom.promptFillModal.hidden = false;
  if (inputs[0]) {
    inputs[0].focus();
    inputs[0].select();
  } else if (dom.promptFillInsert) {
    dom.promptFillInsert.focus();
  }
}
function submitPromptFill() {
  const fill = promptLibraryState.fill;
  if (!fill || !dom.chatInput) return;
  const values = {};
  fill.vars.forEach((name) => {
    values[name] = String(fill.values[name] == null ? "" : fill.values[name]).trim();
  });
  const text = PromptLib.renderPrompt(fill.item.body, values);
  if (text.length > 20000) {
    promptFillStatus("Filled prompt is too long. Keep it under 20,000 characters.", "error");
    return;
  }
  const title = fill.item.title;
  const builtIn = Boolean(fill.item && fill.item.builtIn);
  closePromptFillModal(true);
  dom.chatInput.value = text;
  dom.chatInput.focus();
  try { dom.chatInput.setSelectionRange(text.length, text.length); } catch { /* optional */ }
  if (builtIn) markFirstRunChecklistStep("skill");
  chatComposerStatus(`Prompt inserted: ${title}`, "ok", 3000);
}
function closeDesktopSlashMenu(restoreFocus = false) {
  if (!promptLibraryState.slashOpen && (!dom.desktopSlashMenu || dom.desktopSlashMenu.hidden)) return;
  promptLibraryState.slashOpen = false;
  promptLibraryState.slashItems = [];
  promptLibraryState.slashIndex = 0;
  if (dom.desktopSlashMenu) {
    dom.desktopSlashMenu.hidden = true;
    dom.desktopSlashMenu.replaceChildren();
  }
  if (dom.chatInput) {
    dom.chatInput.setAttribute("aria-expanded", "false");
    dom.chatInput.setAttribute("aria-activedescendant", "");
  }
  if (restoreFocus && dom.chatInput) dom.chatInput.focus();
}
function highlightDesktopSlash() {
  if (!dom.desktopSlashMenu) return;
  let activeId = "";
  [...dom.desktopSlashMenu.querySelectorAll(".desktop-slash-item")].forEach((item, index) => {
    const active = index === promptLibraryState.slashIndex;
    item.classList.toggle("is-active", active);
    item.setAttribute("aria-selected", active ? "true" : "false");
    if (active) {
      activeId = item.id || "";
      if (typeof item.scrollIntoView === "function") item.scrollIntoView({ block: "nearest" });
    }
  });
  if (dom.chatInput) dom.chatInput.setAttribute("aria-activedescendant", activeId);
}
function renderDesktopSlashMenu() {
  if (!dom.desktopSlashMenu) return;
  const host = dom.desktopSlashMenu;
  host.replaceChildren();
  let lastGroup = "";
  promptLibraryState.slashItems.forEach((item, index) => {
    const group = item.group || (item.kind === "prompt" ? "Your prompts" : "Built-in commands");
    if (group !== lastGroup) {
      const label = htmlEl("div", "desktop-slash-group", group);
      label.setAttribute("role", "presentation");
      host.appendChild(label);
      lastGroup = group;
    }
    const active = index === promptLibraryState.slashIndex;
    const option = htmlEl("button", `desktop-slash-item${active ? " is-active" : ""}`);
    option.type = "button";
    option.id = `desktop-slash-option-${index}`;
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", active ? "true" : "false");
    option.tabIndex = -1;
    if (item.kind === "prompt") {
      const prompt = item.prompt;
      const vars = PromptLib.extractVariables(prompt.body);
      option.dataset.kind = "prompt";
      option.dataset.promptId = prompt.id;
      option.appendChild(htmlEl("span", "desktop-slash-cmd", "{{ }}"));
      let desc = `${prompt.title} · ${prompt.category}`;
      if (vars.length) desc += ` · ${vars.map((name) => `{{${name}}}`).join(" ")}`;
      option.appendChild(htmlEl("span", "desktop-slash-desc", desc));
      option.appendChild(htmlEl("span", "desktop-slash-key", vars.length ? `${vars.length} ${vars.length === 1 ? "var" : "vars"}` : "Insert"));
    } else {
      option.dataset.kind = "command";
      option.dataset.cmd = item.cmd;
      option.appendChild(htmlEl("span", "desktop-slash-cmd", `/${item.cmd}`));
      option.appendChild(htmlEl("span", "desktop-slash-desc", item.desc));
      option.appendChild(htmlEl("span", "desktop-slash-key", "Enter"));
    }
    option.addEventListener("mousedown", (event) => { event.preventDefault(); chooseDesktopSlash(item); });
    option.addEventListener("click", (event) => { event.preventDefault(); chooseDesktopSlash(item); });
    host.appendChild(option);
  });
  highlightDesktopSlash();
}
function buildDesktopSlashItems(raw) {
  const text = String(raw == null ? "" : raw);
  const templateMatch = /^\/t(?:\s+([\s\S]*))?$/i.exec(text);
  if (templateMatch) {
    return PromptLib.sortPrompts(PromptLib.filterPrompts(promptLibraryState.prompts, templateMatch[1] || "", "all")).map((item) => ({
      kind: "prompt",
      prompt: item,
      group: "Your prompts",
    }));
  }
  const match = /^\/([a-z0-9]*)$/i.exec(text);
  if (!match) return [];
  const prefix = match[1].toLowerCase();
  const commands = PromptLib.filterBuiltinCommands(prefix).map((item) => ({
    kind: "command",
    cmd: item.cmd,
    desc: item.desc,
    tool: item.tool,
    group: "Built-in commands",
  }));
  const promptItems = PromptLib.filterSlashPrompts(promptLibraryState.prompts, prefix)
    .map((item) => ({ kind: "prompt", prompt: item, group: "Your prompts" }));
  const items = commands.concat(promptItems);
  if (!items.length) return [];
  if (prefix && commands.length === 1 && commands[0].cmd === prefix && !promptItems.length) return [];
  return items;
}
function syncDesktopSlashMenu() {
  if (!dom.chatInput || !dom.desktopSlashMenu) return;
  const items = buildDesktopSlashItems(dom.chatInput.value);
  if (!items.length) {
    closeDesktopSlashMenu(false);
    return;
  }
  const previousId = promptLibraryState.slashItems[promptLibraryState.slashIndex]
    ? (promptLibraryState.slashItems[promptLibraryState.slashIndex].kind === "command"
        ? `cmd:${promptLibraryState.slashItems[promptLibraryState.slashIndex].cmd}`
        : `prompt:${promptLibraryState.slashItems[promptLibraryState.slashIndex].prompt.id}`)
    : "";
  const nextIndex = items.findIndex((item) => (item.kind === "command" ? `cmd:${item.cmd}` : `prompt:${item.prompt.id}`) === previousId);
  promptLibraryState.slashItems = items;
  promptLibraryState.slashIndex = nextIndex >= 0 ? nextIndex : Math.min(promptLibraryState.slashIndex, items.length - 1);
  if (promptLibraryState.slashIndex < 0) promptLibraryState.slashIndex = 0;
  promptLibraryState.slashOpen = true;
  dom.desktopSlashMenu.hidden = false;
  dom.chatInput.setAttribute("aria-expanded", "true");
  renderDesktopSlashMenu();
}
function chooseDesktopSlash(item) {
  if (!item || !dom.chatInput) return;
  if (item.kind === "prompt") {
    closeDesktopSlashMenu(false);
    applyDesktopPrompt(item.prompt);
    return;
  }
  dom.chatInput.value = `/${item.cmd} `;
  closeDesktopSlashMenu(false);
  dom.chatInput.focus();
  try { dom.chatInput.setSelectionRange(dom.chatInput.value.length, dom.chatInput.value.length); } catch { /* optional */ }
}
function applyDesktopPrompt(item) {
  if (!item || !dom.chatInput) return;
  closeDesktopSlashMenu(false);
  closePromptLibraryModal(false);
  const vars = PromptLib.extractVariables(item.body);
  if (vars.length) {
    openPromptFillModal(item, vars);
    return;
  }
  closePromptFillModal(true);
  dom.chatInput.value = item.body;
  dom.chatInput.focus();
  try { dom.chatInput.setSelectionRange(item.body.length, item.body.length); } catch { /* optional */ }
  if (item.builtIn) markFirstRunChecklistStep("skill");
  chatComposerStatus(`Prompt inserted: ${item.title}`, "ok", 3000);
}
function usePromptFromLibrary(item) {
  if (!item) return;
  applyDesktopPrompt(item);
}
function trapPromptModalFocus(event, modal) {
  if (event.key !== "Tab" || !modal || modal.hidden) return;
  const focusables = [...modal.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((node) => node.getClientRects().length > 0 && !node.hidden && window.getComputedStyle(node).visibility !== "hidden");
  if (!focusables.length) {
    event.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (event.shiftKey) {
    if (active === first || !modal.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last || !modal.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}
function initPromptLibrary() {
  if (!dom.promptLibraryModal || !dom.promptFillModal) return;
  closeDesktopSlashMenu(false);
  if (dom.chatPrompts) dom.chatPrompts.addEventListener("click", openPromptLibraryModal);
  if (dom.settingsOpenPrompts) {
    dom.settingsOpenPrompts.addEventListener("click", () => {
      if (dom.settingsPanel) {
        dom.settingsPanel.hidden = true;
        if (dom.settingsToggle) dom.settingsToggle.setAttribute("aria-expanded", "false");
        stopSystemDiagnostics();
      }
      openPromptLibraryModal();
    });
  }
  if (dom.promptModalClose) dom.promptModalClose.addEventListener("click", () => closePromptLibraryModal(true));
  dom.promptLibraryModal.addEventListener("click", (event) => {
    if (event.target === dom.promptLibraryModal) closePromptLibraryModal(true);
  });
  if (dom.promptSearch) {
    dom.promptSearch.addEventListener("input", () => {
      promptLibraryState.query = dom.promptSearch.value || "";
      renderPromptLibraryList();
    });
  }
  if (dom.promptCategoryFilter) {
    dom.promptCategoryFilter.addEventListener("change", () => {
      promptLibraryState.category = dom.promptCategoryFilter.value || "all";
      renderPromptLibraryList();
    });
  }
  if (dom.promptNew) dom.promptNew.addEventListener("click", () => openPromptEditor(null));
  if (dom.promptCancel) dom.promptCancel.addEventListener("click", () => { closePromptEditor(); promptModalStatus("", ""); });
  if (dom.promptSave) dom.promptSave.addEventListener("click", savePromptFromEditor);
  if (dom.promptTitleInput) {
    dom.promptTitleInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        if (dom.promptBodyInput) dom.promptBodyInput.focus();
      }
    });
  }
  if (dom.promptBodyInput) {
    dom.promptBodyInput.addEventListener("input", updatePromptEditorVars);
    dom.promptBodyInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        savePromptFromEditor();
      }
    });
  }
  if (dom.promptExport) dom.promptExport.addEventListener("click", exportPromptLibrary);
  if (dom.promptImport && dom.promptImportFile) {
    dom.promptImport.addEventListener("click", () => dom.promptImportFile.click());
    dom.promptImportFile.addEventListener("change", () => {
      const file = dom.promptImportFile.files && dom.promptImportFile.files[0];
      if (!file) return;
      const finish = (text) => {
        importPromptLibraryText(text).finally(() => {
          try { dom.promptImportFile.value = ""; } catch { /* optional */ }
        });
      };
      if (typeof file.text === "function") {
        file.text().then(finish).catch(() => {
          promptModalStatus("Could not read that JSON file.", "error");
          try { dom.promptImportFile.value = ""; } catch { /* optional */ }
        });
      } else {
        const reader = new FileReader();
        reader.onload = () => finish(String(reader.result || ""));
        reader.onerror = () => {
          promptModalStatus("Could not read that JSON file.", "error");
          try { dom.promptImportFile.value = ""; } catch { /* optional */ }
        };
        reader.readAsText(file);
      }
    });
  }
  if (dom.promptFillClose) dom.promptFillClose.addEventListener("click", cancelPromptFill);
  if (dom.promptFillCancel) dom.promptFillCancel.addEventListener("click", cancelPromptFill);
  if (dom.promptFillForm) {
    dom.promptFillForm.addEventListener("submit", (event) => {
      event.preventDefault();
      submitPromptFill();
    });
  }
  dom.promptFillModal.addEventListener("click", (event) => {
    if (event.target === dom.promptFillModal) cancelPromptFill();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    if (dom.promptFillModal && !dom.promptFillModal.hidden) trapPromptModalFocus(event, dom.promptFillModal);
    else if (dom.promptLibraryModal && !dom.promptLibraryModal.hidden) trapPromptModalFocus(event, dom.promptLibraryModal);
  }, true);
  if (dom.chatInput && dom.desktopSlashMenu) {
    dom.chatInput.addEventListener("input", () => {
      promptLibraryState.slashIndex = 0;
      syncDesktopSlashMenu();
    });
    dom.chatInput.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (!promptLibraryState.slashOpen || !promptLibraryState.slashItems.length) return;
      const items = promptLibraryState.slashItems;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopImmediatePropagation();
        promptLibraryState.slashIndex = (promptLibraryState.slashIndex + 1) % items.length;
        highlightDesktopSlash();
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopImmediatePropagation();
        promptLibraryState.slashIndex = (promptLibraryState.slashIndex - 1 + items.length) % items.length;
        highlightDesktopSlash();
        return;
      }
      if (event.key === "Home") {
        event.preventDefault();
        event.stopImmediatePropagation();
        promptLibraryState.slashIndex = 0;
        highlightDesktopSlash();
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        event.stopImmediatePropagation();
        promptLibraryState.slashIndex = items.length - 1;
        highlightDesktopSlash();
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        event.stopImmediatePropagation();
        chooseDesktopSlash(items[promptLibraryState.slashIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeDesktopSlashMenu(false);
      }
    }, true);
    dom.chatInput.addEventListener("blur", () => {
      setTimeout(() => {
        if (promptLibraryState.slashOpen && document.activeElement !== dom.chatInput) closeDesktopSlashMenu(false);
      }, 120);
    });
    document.addEventListener("pointerdown", (event) => {
      if (!promptLibraryState.slashOpen) return;
      if (dom.desktopSlashMenu && dom.desktopSlashMenu.contains(event.target)) return;
      if (event.target === dom.chatInput) return;
      closeDesktopSlashMenu(false);
    });
  }
  if (dom.chatForm) {
    dom.chatForm.addEventListener("submit", () => closeDesktopSlashMenu(false));
  }
  renderPromptLibraryViews();
  ensurePromptLibraryLoaded();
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
  /* Read legacy worker status for compatibility only. Sign-in never opens a browser on the host. */
  try {
    const response = await apiFetch("/api/workers", { cache: "no-store" }, 20000);
    state.workers = await response.json();
  } catch {
    state.workers = null;
  }
}

function renderWizardProviders() {
  const list = dom.onboardingProviders;
  if (!list) return;
  list.replaceChildren();
  WIZARD_PROVIDERS.forEach((item) => {
    const entry = providerEntry(item.provider);
    const session = getProviderSession(item.key);
    const card = htmlEl("article", "wizard-provider");
    card.dataset.provider = item.provider;
    card.dataset.connected = String(session.connected);

    const top = htmlEl("div", "wizard-provider-top");
    const dot = htmlEl("span", "provider-dot");
    dot.dataset.state = session.connected ? "ok" : session.status === "session_expired" ? "warn" : "off";
    dot.setAttribute("aria-hidden", "true");
    const copy = htmlEl("div", "wizard-provider-title");
    copy.appendChild(htmlEl("strong", "", item.label));
    copy.appendChild(htmlEl("small", "", (entry && entry.description) || item.fallback));
    top.append(dot, copy);
    card.appendChild(top);

    card.appendChild(buildLocalAuthSection(item.key, true));

    const advanced = htmlEl("details", "provider-advanced");
    advanced.appendChild(htmlEl("summary", "provider-advanced-summary", "Advanced: Use API Key instead"));
    const advancedBody = htmlEl("div", "provider-advanced-body");
    advanced.appendChild(advancedBody);
    if (!entry) {
      advancedBody.appendChild(
        htmlEl("p", "provider-note", "API key setup needs a reachable backend. Local sign-in above still works offline on this device."),
      );
    }
    const form = htmlEl("form", "wizard-provider-form");
    const keyField = htmlEl("label", "field");
    keyField.appendChild(htmlEl("span", "", "API key"));
    const keyInput = document.createElement("input");
    keyInput.type = "password";
    keyInput.className = "provider-key";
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
    const note = htmlEl("p", "wizard-session-note", "API keys save on the backend host, not on this device. No key is needed for local sign-in.");
    form.appendChild(note);
    advancedBody.appendChild(form);
    if (entry && entry.docs_url) {
      const docs = htmlEl("a", "provider-docs", "Docs");
      docs.href = entry.docs_url;
      docs.target = "_blank";
      docs.rel = "noopener noreferrer";
      advancedBody.appendChild(docs);
    }
    card.appendChild(advanced);
    card.appendChild(wizardMessageNode(item.key));

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!entry) {
        setWizardMessage(item.key, "API key setup needs a reachable backend. Use Sign In on This Device above.", "error");
        renderWizardProviders();
        return;
      }
      const typedKey = keyInput.value.trim();
      const hasSaved = Boolean(entry.has_key);
      if (!typedKey && !hasSaved) {
        setWizardMessage(item.key, `Paste an API key for ${item.label} first.`, "error");
        renderWizardProviders();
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
        }
        setWizardMessage(item.key, `${item.label} connected on the backend. Key stays on the host.`, "ok");
        await Promise.allSettled([loadProviders(true), loadWorkers()]);
      } catch (error) {
        setWizardMessage(item.key, errorText(error), "error");
      }
      renderProviderSurfaces();
    });
    list.appendChild(card);
  });
}

async function loadWizardData() {
  state.wizardMessages = {};
  state.providerLocalMessages = {};
  renderWizardProviders();
  loadProviders(true);
  loadWorkers();
  loadLocalSkills();
  loadLocalMcp();
  renderHostLibrary();
}

function skillNameFromPath(path) {
  const parts = String(path || "").split(/[\\/]/).filter(Boolean);
  const folder = parts.length >= 2 ? parts[parts.length - 2] : "";
  const lower = folder.toLowerCase();
  return SKILL_NAME_RE.test(lower) ? lower : "";
}

function parseArgsLine(raw) {
  const out = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = pattern.exec(String(raw || "")))) out.push(match[1] ?? match[2] ?? match[3]);
  return out;
}

function applyPluginStatuses(kind) {
  for (const [scope, node] of [
    ["wizard", kind === "skills" ? dom.onboardingSkillsStatus : dom.onboardingMcpStatus],
    ["settings", kind === "skills" ? dom.settingsSkillsStatus : dom.settingsMcpStatus],
  ]) {
    if (!node) continue;
    const message = state.pluginMessages[kind][scope];
    if (message) setStatus(node, message.text, message.kind);
    else node.hidden = true;
  }
}

function setPluginMessage(kind, scope, text, kindClass = "info") {
  if (scope === null || scope === undefined) {
    for (const name of ["wizard", "settings"]) {
      state.pluginMessages[kind][name] = text ? { text, kind: kindClass } : null;
    }
  } else if (state.pluginMessages[kind] && scope in state.pluginMessages[kind]) {
    state.pluginMessages[kind][scope] = text ? { text, kind: kindClass } : null;
  }
  applyPluginStatuses(kind);
}

function pluginScopeMeta(scope) {
  const skills = state.localSkills;
  const enabledSkills = skills.filter((item) => item.enabled).length;
  const mcp = state.localMcp;
  const enabledMcp = mcp.filter((item) => item.enabled).length;
  const skillsText = `${skills.length} private skill${skills.length === 1 ? "" : "s"} · ${enabledSkills} on · AppData/proxima/skills · works offline`;
  const mcpText = `${mcp.length} private plugin${mcp.length === 1 ? "" : "s"} · ${enabledMcp} on · AppData/proxima/mcp.json · works offline`;
  if (scope === "wizard") {
    if (dom.onboardingSkillsMeta) dom.onboardingSkillsMeta.textContent = skillsText;
    if (dom.onboardingMcpMeta) dom.onboardingMcpMeta.textContent = mcpText;
  } else {
    if (dom.settingsSkillsMeta) dom.settingsSkillsMeta.textContent = skillsText;
    if (dom.settingsMcpMeta) dom.settingsMcpMeta.textContent = mcpText;
    if (dom.settingsPluginSummary) {
      dom.settingsPluginSummary.textContent = `My Skills: ${skills.length} on this device (${enabledSkills} on) · My MCP: ${mcp.length} on this device (${enabledMcp} on) · Host Library: optional, read-only`;
    }
  }
}

function renderLocalSkillsList(container) {
  if (!container) return;
  container.replaceChildren();
  if (!state.localPluginsLoaded) {
    container.appendChild(htmlEl("p", "wizard-empty", "Loading private skills from AppData…"));
    return;
  }
  if (!state.localSkills.length) {
    container.appendChild(
      htmlEl("p", "wizard-empty", "No skills on this device yet. Add one by link, upload SKILL.md, or paste Markdown. My Skills work offline."),
    );
    return;
  }
  state.localSkills.forEach((skill) => {
    const row = htmlEl("div", "wizard-item plugin-item");
    row.dataset.enabled = String(Boolean(skill.enabled));
    row.dataset.skill = skill.name;
    const copy = htmlEl("div", "wizard-item-copy");
    const title = htmlEl("div", "plugin-title-row");
    title.append(htmlEl("strong", "", skill.name), htmlEl("span", "badge-soft", "Private"));
    copy.appendChild(title);
    copy.appendChild(htmlEl("small", "", skill.description || "No description yet."));
    copy.appendChild(htmlEl("small", "plugin-meta", `AppData/proxima/skills/${skill.name}/SKILL.md · ${formatBytes(skill.size || utf8Size(skill.content || ""))}`));

    const actions = htmlEl("div", "plugin-item-actions");
    const toggle = htmlEl("label", "switch");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = Boolean(skill.enabled);
    input.setAttribute("aria-label", `Enable ${skill.name} on this device`);
    toggle.append(input, htmlEl("span", "switch-track"));
    input.addEventListener("change", () => toggleLocalSkill(skill.name));
    const edit = htmlEl("button", "btn btn-secondary btn-small", "Edit");
    edit.type = "button";
    edit.setAttribute("aria-label", `Edit ${skill.name} on this device`);
    edit.addEventListener("click", () => openSkillModal("edit", skill));
    const removeButton = htmlEl("button", "btn btn-ghost btn-small", "Remove");
    removeButton.type = "button";
    removeButton.setAttribute("aria-label", `Remove ${skill.name} from this device`);
    removeButton.addEventListener("click", () => {
      if (window.confirm(`Remove local skill '${skill.name}' from this device? The host library is not changed.`)) {
        deleteLocalSkill(skill.name);
      }
    });
    actions.append(toggle, edit, removeButton);
    row.append(copy, actions);
    container.appendChild(row);
  });
}

function renderLocalMcpList(container) {
  if (!container) return;
  container.replaceChildren();
  if (!state.localPluginsLoaded) {
    container.appendChild(htmlEl("p", "wizard-empty", "Loading private MCP plugins from AppData…"));
    return;
  }
  if (!state.localMcp.length) {
    container.appendChild(
      htmlEl("p", "wizard-empty", "No MCP plugins on this device yet. Add a remote MCP URL or a GitHub/npm package link. My MCP works offline."),
    );
    return;
  }
  state.localMcp.forEach((plugin) => {
    const row = htmlEl("div", "wizard-item plugin-item");
    row.dataset.enabled = String(Boolean(plugin.enabled));
    row.dataset.mcp = plugin.name;
    const copy = htmlEl("div", "wizard-item-copy");
    const title = htmlEl("div", "plugin-title-row");
    title.append(htmlEl("strong", "", plugin.name), htmlEl("span", "badge-soft", "Private"));
    copy.appendChild(title);
    copy.appendChild(htmlEl("small", "", mcpSummaryText(plugin)));
    copy.appendChild(htmlEl("small", "plugin-meta", `AppData/proxima/mcp.json · ${plugin.enabled ? "on" : "off"} on this device`));
    const actions = htmlEl("div", "plugin-item-actions");
    const toggle = htmlEl("label", "switch");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = Boolean(plugin.enabled);
    input.setAttribute("aria-label", `Enable ${plugin.name} on this device`);
    toggle.append(input, htmlEl("span", "switch-track"));
    input.addEventListener("change", () => toggleLocalMcp(plugin.name));
    const edit = htmlEl("button", "btn btn-secondary btn-small", "Edit");
    edit.type = "button";
    edit.setAttribute("aria-label", `Edit ${plugin.name} on this device`);
    edit.addEventListener("click", () => openMcpModal(plugin));
    const removeButton = htmlEl("button", "btn btn-ghost btn-small", "Remove");
    removeButton.type = "button";
    removeButton.setAttribute("aria-label", `Remove ${plugin.name} from this device`);
    removeButton.addEventListener("click", () => {
      if (window.confirm(`Remove local MCP plugin '${plugin.name}' from this device? The host config is not changed.`)) {
        deleteLocalMcp(plugin.name);
      }
    });
    actions.append(toggle, edit, removeButton);
    row.append(copy, actions);
    container.appendChild(row);
  });
}

function renderLocalPlugins() {
  for (const scope of ["wizard", "settings"]) pluginScopeMeta(scope);
  const skillContainers = [dom.onboardingSkills, dom.settingsSkillsList];
  const mcpContainers = [dom.onboardingMcp, dom.settingsMcpList];
  skillContainers.forEach(renderLocalSkillsList);
  mcpContainers.forEach(renderLocalMcpList);
  applyPluginStatuses("skills");
  applyPluginStatuses("mcp");
  if (typeof projectState !== "undefined" && projectState.loaded) renderProjectContextUI();
}

function renderHostSkillsList(container) {
  if (!container) return;
  container.replaceChildren();
  if (!state.hostLoaded) return;
  if (!state.hostSkills.length) {
    container.appendChild(htmlEl("p", "wizard-empty", "The host has no skills in its read-only library."));
    return;
  }
  state.hostSkills.forEach((skill) => {
    const row = htmlEl("div", "wizard-item plugin-item");
    const copy = htmlEl("div", "wizard-item-copy");
    const title = htmlEl("div", "plugin-title-row");
    title.append(htmlEl("strong", "", skill.name), htmlEl("span", "badge-soft", "Read-only"));
    copy.appendChild(title);
    copy.appendChild(htmlEl("small", "", skill.description || "No description yet."));
    copy.appendChild(htmlEl("small", "plugin-meta", `Host .agents/skills/${skill.name}/SKILL.md · ${formatBytes(skill.size || 0)}`));
    if (skill.preview) {
      const preview = htmlEl("pre", "plugin-preview", String(skill.preview).slice(0, 220));
      copy.appendChild(preview);
    }
    const button = htmlEl("button", "btn btn-secondary btn-small", "Import");
    button.type = "button";
    button.addEventListener("click", () => importHostSkill(skill, button));
    const actions = htmlEl("div", "plugin-item-actions");
    actions.appendChild(button);
    row.append(copy, actions);
    container.appendChild(row);
  });
}

function renderHostMcpList(container) {
  if (!container) return;
  container.replaceChildren();
  if (!state.hostLoaded) return;
  if (!state.hostMcp.length) {
    container.appendChild(htmlEl("p", "wizard-empty", "The host has no MCP servers in its read-only library."));
    return;
  }
  state.hostMcp.forEach((server) => {
    const row = htmlEl("div", "wizard-item plugin-item");
    const copy = htmlEl("div", "wizard-item-copy");
    const title = htmlEl("div", "plugin-title-row");
    title.append(htmlEl("strong", "", server.name), htmlEl("span", "badge-soft", "Read-only"));
    copy.appendChild(title);
    copy.appendChild(
      htmlEl(
        "small",
        "",
        server.url || `${server.command || ""}${Array.isArray(server.args) && server.args.length ? ` ${server.args.join(" ")}` : ""}` || "configured server",
      ),
    );
    const metaParts = ["Host .agents/mcp.json", "secrets removed"];
    if (server.env_keys && server.env_keys.length) metaParts.push(`env: ${server.env_keys.join(", ")}`);
    if (server.header_keys && server.header_keys.length) metaParts.push(`headers: ${server.header_keys.join(", ")}`);
    copy.appendChild(htmlEl("small", "plugin-meta", metaParts.join(" · ")));
    const button = htmlEl("button", "btn btn-secondary btn-small", "Import");
    button.type = "button";
    button.addEventListener("click", () => importHostMcp(server, button));
    const actions = htmlEl("div", "plugin-item-actions");
    actions.appendChild(button);
    row.append(copy, actions);
    container.appendChild(row);
  });
}

function renderHostLibrary() {
  const hostMode = state.connection.mode;
  const localOnly = hostMode === "local" || hostMode === "offline";
  const status = state.hostLoading
    ? { text: "Loading Host Library from the connected backend…", kind: "loading" }
    : state.hostError
      ? {
          text: `Host Library needs a reachable backend. My Skills and My MCP still work offline. ${state.hostError}`,
          kind: "error",
        }
      : localOnly
        ? {
            text:
              hostMode === "local"
                ? "LOCAL ONLY · Host Library is optional and needs a reachable host. My Skills and My MCP work offline."
                : "Offline · Host Library is optional and needs a reachable host. My Skills and My MCP work offline.",
            kind: "info",
          }
        : state.hostLoaded
          ? { text: `Host Library is read-only · ${state.hostSkills.length} skills · ${state.hostMcp.length} MCP servers.`, kind: "ok" }
          : { text: "Open Host Library to browse read-only items on the connected host. It needs a reachable backend.", kind: "info" };
  for (const [statusNode, skillsNode, mcpNode] of [
    [dom.onboardingHostStatus, dom.onboardingHostSkills, dom.onboardingHostMcp],
    [dom.settingsHostStatus, dom.settingsHostSkills, dom.settingsHostMcp],
  ]) {
    if (statusNode) {
      setStatus(statusNode, status.text, status.kind, status.kind === "loading" ? { spinner: true } : {});
    }
    renderHostSkillsList(skillsNode);
    renderHostMcpList(mcpNode);
  }
}

async function loadHostLibrary(force = false) {
  if (state.hostLoading) return;
  if (state.connection.mode === "local" || state.connection.mode === "offline") {
    state.hostError = "";
    renderHostLibrary();
    return;
  }
  if (state.hostLoaded && !force) {
    renderHostLibrary();
    return;
  }
  state.hostLoading = true;
  state.hostError = "";
  renderHostLibrary();
  try {
    const [skillsResponse, mcpResponse] = await Promise.all([
      apiFetch("/api/skills/library", { cache: "no-store" }, 20000),
      apiFetch("/api/mcp/library", { cache: "no-store" }, 20000),
    ]);
    const [skillsData, mcpData] = await Promise.all([skillsResponse.json(), mcpResponse.json()]);
    state.hostSkills = Array.isArray(skillsData.skills) ? skillsData.skills : [];
    state.hostMcp = Array.isArray(mcpData.servers)
      ? mcpData.servers
      : Array.isArray(mcpData.plugins)
        ? mcpData.plugins
        : [];
    state.hostLoaded = true;
  } catch (error) {
    state.hostSkills = [];
    state.hostMcp = [];
    state.hostLoaded = false;
    if (state.connection.mode === "local" || state.connection.mode === "offline") {
      state.hostError = "";
    } else {
      state.hostError = errorText(error);
      showBackendBanner(errorText(error));
    }
  } finally {
    state.hostLoading = false;
    renderHostLibrary();
  }
}

async function importHostSkill(item, button) {
  if (button) setActionBusy(button, true, "Importing…");
  try {
    const response = await apiFetch(`/api/skills/library/${encodeURIComponent(item.name)}`, { cache: "no-store" }, 20000);
    const data = await response.json();
    if (!data || typeof data.content !== "string") throw new Error("The host did not return the skill content.");
    const existsAlready = state.localSkills.some((skill) => skill.name === item.name);
    if (existsAlready && !window.confirm(`Replace the local skill '${item.name}' with the host copy?`)) {
      if (button) setActionBusy(button, false);
      return;
    }
    await saveLocalSkill({ name: item.name, content: data.content, overwrite: existsAlready });
    setPluginMessage("skills", null, `Imported ${item.name} into My Skills on this device. The host library was not changed.`, "ok");
    renderLocalPlugins();
  } catch (error) {
    setPluginMessage("skills", null, errorText(error), "error");
  } finally {
    if (button && button.isConnected) setActionBusy(button, false);
  }
}

async function importHostMcp(item, button) {
  if (button) setActionBusy(button, true, "Importing…");
  try {
    const existsAlready = state.localMcp.some((plugin) => plugin.name === item.name);
    if (existsAlready && !window.confirm(`Replace the local MCP plugin '${item.name}' with the host copy?`)) {
      if (button) setActionBusy(button, false);
      return;
    }
    const plugin = {
      name: item.name,
      command: item.command || null,
      url: item.url || null,
      args: Array.isArray(item.args) ? item.args : [],
      headers: {},
      enabled: true,
      description: item.description || null,
    };
    await saveLocalMcpPlugin(plugin, existsAlready);
    setPluginMessage(
      "mcp",
      null,
      `Imported ${item.name} into My MCP on this device. Host secrets were removed; add local headers if needed.`,
      "ok",
    );
    renderLocalPlugins();
  } catch (error) {
    setPluginMessage("mcp", null, errorText(error), "error");
  } finally {
    if (button && button.isConnected) setActionBusy(button, false);
  }
}

function setPluginTab(scope, tab) {
  const allowed = ["my-skills", "my-mcp", "host"];
  const target = allowed.includes(tab) ? tab : "my-skills";
  state.pluginScope[scope] = target;
  const tablist = document.querySelector(`[data-plugin-tabs="${scope}"]`);
  if (tablist) {
    tablist.querySelectorAll("[data-plugin-tab]").forEach((button) => {
      const selected = button.dataset.pluginTab === target;
      button.setAttribute("aria-selected", selected ? "true" : "false");
      button.classList.toggle("is-active", selected);
      button.tabIndex = selected ? 0 : -1;
    });
  }
  document.querySelectorAll(`.plugin-panel[data-plugin-scope="${scope}"]`).forEach((panel) => {
    panel.hidden = panel.dataset.pluginPanel !== target;
  });
  if (target === "host") {
    if (!state.hostLoaded && !state.hostLoading) loadHostLibrary(false);
    else renderHostLibrary();
  }
}

/* ---- Add Skill and Add MCP Plugin modals --------------------------------- */

function setSkillModalTab(tab) {
  const target = ["link", "upload", "paste"].includes(tab) ? tab : "link";
  dom.skillModal.querySelectorAll("[data-skill-tab]").forEach((button) => {
    const selected = button.dataset.skillTab === target;
    button.setAttribute("aria-selected", selected ? "true" : "false");
    button.classList.toggle("is-active", selected);
    button.tabIndex = selected ? 0 : -1;
  });
  dom.skillModal.querySelectorAll("[data-skill-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.skillPanel !== target;
  });
}

function openSkillModal(mode = "add", skill = null) {
  suppressUpdateToastForOverlay();
  state.editingSkill = mode === "edit" ? skill : null;
  state.uploadSkill = null;
  dom.skillModalTitle.textContent = mode === "edit" ? "Edit Skill" : "Add Skill";
  dom.skillModalEyebrow.textContent = mode === "edit" ? "Changes stay on this device" : "Private to this device";
  dom.skillLinkUrl.value = "";
  dom.skillLinkName.value = "";
  dom.skillLinkOverwrite.checked = false;
  setStatus(dom.skillLinkStatus, "", "info");
  dom.skillLinkStatus.hidden = true;
  dom.skillUploadName.value = "";
  dom.skillUploadPreview.value = "";
  dom.skillUploadOverwrite.checked = false;
  dom.skillUploadSave.disabled = true;
  setStatus(dom.skillUploadStatus, "No file picked yet.", "info");
  setStatus(dom.skillUploadError, "", "info");
  dom.skillUploadError.hidden = true;
  dom.skillPasteName.value = skill ? skill.name : "";
  dom.skillPasteName.disabled = mode === "edit";
  dom.skillPasteContent.value = skill ? skill.content : "";
  dom.skillPasteOverwrite.checked = mode === "edit";
  dom.skillPasteOverwrite.disabled = mode === "edit";
  setStatus(dom.skillPasteStatus, "", "info");
  dom.skillPasteStatus.hidden = true;
  dom.skillModal.hidden = false;
  document.body.style.overflow = "hidden";
  setSkillModalTab(mode === "edit" ? "paste" : "link");
  setTimeout(() => {
    if (dom.skillModal.hidden) return;
    if (mode === "edit") dom.skillPasteContent.focus();
    else dom.skillLinkUrl.focus();
  }, 30);
}

function closeSkillModal() {
  if (!dom.skillModal) return;
  dom.skillModal.hidden = true;
  state.editingSkill = null;
  state.uploadSkill = null;
  document.body.style.overflow = dom.onboarding && !dom.onboarding.hidden ? "hidden" : "";
  maybeShowQueuedUpdate();
}

function openMcpModal(plugin = null) {
  suppressUpdateToastForOverlay();
  state.editingMcp = plugin || null;
  dom.mcpModalTitle.textContent = plugin ? "Edit MCP Plugin" : "Add MCP Plugin";
  dom.mcpFormName.value = plugin ? plugin.name : "";
  dom.mcpFormSource.value = plugin ? plugin.url || plugin.command || "" : "";
  dom.mcpFormDescription.value = plugin && plugin.description ? plugin.description : "";
  dom.mcpFormArgs.value = plugin && plugin.command && Array.isArray(plugin.args) ? plugin.args.join(" ") : "";
  dom.mcpFormHeaders.value = plugin ? formatMcpHeaders(plugin.headers) : "";
  dom.mcpFormEnabled.checked = plugin ? Boolean(plugin.enabled) : true;
  setStatus(dom.mcpFormStatus, "", "info");
  dom.mcpFormStatus.hidden = true;
  dom.mcpModal.hidden = false;
  document.body.style.overflow = "hidden";
  setTimeout(() => {
    if (!dom.mcpModal.hidden) dom.mcpFormName.focus();
  }, 30);
}

function closeMcpModal() {
  if (!dom.mcpModal) return;
  dom.mcpModal.hidden = true;
  state.editingMcp = null;
  document.body.style.overflow = dom.onboarding && !dom.onboarding.hidden ? "hidden" : "";
  maybeShowQueuedUpdate();
}

function afterSkillSaved(skill, verb) {
  closeSkillModal();
  setPluginMessage("skills", null, `${verb} ${skill.name} in My Skills on this device. The host was not changed.`, "ok");
  renderLocalPlugins();
}

async function handleSkillLinkInstall() {
  const button = dom.skillLinkFetch;
  setStatus(dom.skillLinkStatus, "Checking the link…", "loading");
  dom.skillLinkStatus.hidden = false;
  setActionBusy(button, true, "Fetching…");
  try {
    const url = normalizeSkillSourceUrl(dom.skillLinkUrl.value);
    setStatus(dom.skillLinkStatus, "Downloading SKILL.md…", "loading");
    const content = await fetchSkillFromLink(url);
    const saved = await saveLocalSkill({
      name: dom.skillLinkName.value.trim() || undefined,
      content,
      overwrite: Boolean(dom.skillLinkOverwrite.checked),
    });
    afterSkillSaved(saved, "Installed");
  } catch (error) {
    setStatus(dom.skillLinkStatus, errorText(error), "error");
  } finally {
    setActionBusy(button, false);
  }
}

async function handleSkillUploadPick() {
  setStatus(dom.skillUploadError, "", "info");
  dom.skillUploadError.hidden = true;
  try {
    const picked = await open({
      title: "Pick a SKILL.md file",
      multiple: false,
      filters: [{ name: "Skill files", extensions: ["md", "markdown", "txt"] }],
    });
    if (!picked) return;
    const raw = await readTextFile(picked);
    const content = validateLocalSkillContent(raw);
    state.uploadSkill = { content };
    dom.skillUploadPreview.value = content;
    dom.skillUploadName.value = dom.skillUploadName.value.trim() || skillNameFromPath(picked);
    dom.skillUploadSave.disabled = false;
    setStatus(dom.skillUploadStatus, `Loaded ${baseName(picked)}. Review it, then save to this device.`, "ok");
  } catch (error) {
    state.uploadSkill = null;
    dom.skillUploadSave.disabled = true;
    dom.skillUploadError.hidden = false;
    setStatus(dom.skillUploadError, `Could not read that file. ${errorText(error)}`, "error");
  }
}

async function handleSkillUploadSave() {
  if (!state.uploadSkill || !state.uploadSkill.content) {
    setStatus(dom.skillUploadError, "Choose a SKILL.md file first.", "error");
    return;
  }
  try {
    const saved = await saveLocalSkill({
      name: dom.skillUploadName.value.trim() || undefined,
      content: state.uploadSkill.content,
      overwrite: Boolean(dom.skillUploadOverwrite.checked),
    });
    afterSkillSaved(saved, "Saved");
  } catch (error) {
    dom.skillUploadError.hidden = false;
    setStatus(dom.skillUploadError, errorText(error), "error");
  }
}

async function handleSkillPasteSave() {
  const content = dom.skillPasteContent.value;
  setStatus(dom.skillPasteStatus, "Saving to this device…", "loading");
  dom.skillPasteStatus.hidden = false;
  try {
    const saved = await saveLocalSkill({
      name: dom.skillPasteName.value.trim() || undefined,
      content,
      overwrite: Boolean(dom.skillPasteOverwrite.checked) || Boolean(state.editingSkill),
    });
    afterSkillSaved(saved, "Saved");
  } catch (error) {
    setStatus(dom.skillPasteStatus, errorText(error), "error");
  }
}

function readMcpModalFields() {
  const parsed = parseMcpSource(dom.mcpFormSource.value, dom.mcpFormArgs.value, dom.mcpFormHeaders.value);
  const explicitName = dom.mcpFormName.value.trim();
  const name = explicitName || deriveMcpName(parsed, dom.mcpFormSource.value);
  if (!MCP_NAME_RE.test(name)) {
    throw new Error("Use letters, digits, dots, underscores, or hyphens for the plugin name (max 48 characters).");
  }
  return {
    name,
    command: parsed.command,
    url: parsed.url,
    args: parsed.args,
    headers: parsed.headers,
    enabled: dom.mcpFormEnabled.checked,
    description: dom.mcpFormDescription.value.trim() || null,
    _parsed: parsed,
  };
}

async function handleMcpFormTest() {
  const button = dom.mcpFormTest;
  setActionBusy(button, true, "Testing…");
  setStatus(dom.mcpFormStatus, "Testing connection…", "loading");
  dom.mcpFormStatus.hidden = false;
  try {
    const parsed = parseMcpSource(dom.mcpFormSource.value, dom.mcpFormArgs.value, dom.mcpFormHeaders.value);
    const result = await testMcpConnection(parsed);
    setStatus(dom.mcpFormStatus, result.message, result.ok ? "ok" : "error");
  } catch (error) {
    setStatus(dom.mcpFormStatus, errorText(error), "error");
  } finally {
    setActionBusy(button, false);
  }
}

async function handleMcpFormSave() {
  const button = dom.mcpFormSave;
  setActionBusy(button, true, "Saving…");
  try {
    const fields = readMcpModalFields();
    delete fields._parsed;
    const saved = await saveLocalMcpPlugin(fields, Boolean(state.editingMcp));
    closeMcpModal();
    setPluginMessage("mcp", null, `Saved MCP plugin ${saved.name} to this device. The host config was not changed.`, "ok");
    renderLocalPlugins();
  } catch (error) {
    setStatus(dom.mcpFormStatus, errorText(error), "error");
    dom.mcpFormStatus.hidden = false;
  } finally {
    setActionBusy(button, false);
  }
}

function initPlugins() {
  const addSkillButtons = [dom.onboardingAddSkill, dom.settingsAddSkill];
  addSkillButtons.forEach((button) => button && button.addEventListener("click", () => openSkillModal("add")));
  const addMcpButtons = [dom.onboardingAddMcp, dom.settingsAddMcp];
  addMcpButtons.forEach((button) => button && button.addEventListener("click", () => openMcpModal(null)));
  [dom.onboardingHostRefresh, dom.settingsHostRefresh].forEach((button) => {
    if (button) button.addEventListener("click", () => loadHostLibrary(true));
  });

  document.querySelectorAll("[data-plugin-tabs]").forEach((tablist) => {
    const scope = tablist.dataset.pluginTabs;
    const buttons = [...tablist.querySelectorAll("[data-plugin-tab]")];
    buttons.forEach((button, index) => {
      button.addEventListener("click", () => setPluginTab(scope, button.dataset.pluginTab));
      button.addEventListener("keydown", (event) => {
        let next = null;
        if (event.key === "ArrowRight" || event.key === "ArrowDown") next = buttons[(index + 1) % buttons.length];
        else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = buttons[(index - 1 + buttons.length) % buttons.length];
        else if (event.key === "Home") next = buttons[0];
        else if (event.key === "End") next = buttons[buttons.length - 1];
        if (!next) return;
        event.preventDefault();
        setPluginTab(scope, next.dataset.pluginTab);
        next.focus();
      });
    });
  });

  const bindBanner = (input, retry, statusNode) => {
    if (!input || !retry) return;
    const run = () => retryBackendFromBanner(input.value, statusNode, retry);
    retry.addEventListener("click", run);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        run();
      }
    });
  };
  bindBanner(dom.onboardingBackendUrl, dom.onboardingBackendRetry, dom.onboardingBackendStatus);
  bindBanner(dom.settingsBackendUrl, dom.settingsBackendRetry, dom.settingsBackendStatus);

  if (dom.skillModal) {
    dom.skillModalClose.addEventListener("click", closeSkillModal);
    dom.skillModal.addEventListener("click", (event) => {
      if (event.target === dom.skillModal) closeSkillModal();
    });
    dom.skillModal.querySelectorAll("[data-skill-tab]").forEach((button) => {
      button.addEventListener("click", () => setSkillModalTab(button.dataset.skillTab));
      button.addEventListener("keydown", (event) => {
        if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
        const tabs = [...dom.skillModal.querySelectorAll("[data-skill-tab]")];
        const index = tabs.indexOf(button);
        let next = null;
        if (event.key === "ArrowRight") next = tabs[(index + 1) % tabs.length];
        if (event.key === "ArrowLeft") next = tabs[(index - 1 + tabs.length) % tabs.length];
        if (event.key === "Home") next = tabs[0];
        if (event.key === "End") next = tabs[tabs.length - 1];
        if (!next) return;
        event.preventDefault();
        setSkillModalTab(next.dataset.skillTab);
        next.focus();
      });
    });
    dom.skillLinkFetch.addEventListener("click", handleSkillLinkInstall);
    dom.skillUploadPick.addEventListener("click", handleSkillUploadPick);
    dom.skillUploadSave.addEventListener("click", handleSkillUploadSave);
    dom.skillPasteSave.addEventListener("click", handleSkillPasteSave);
  }
  if (dom.mcpModal) {
    dom.mcpModalClose.addEventListener("click", closeMcpModal);
    dom.mcpModal.addEventListener("click", (event) => {
      if (event.target === dom.mcpModal) closeMcpModal();
    });
    dom.mcpFormTest.addEventListener("click", handleMcpFormTest);
    dom.mcpFormSave.addEventListener("click", handleMcpFormSave);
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
  suppressUpdateToastForOverlay();
  state.onboardingReopen = Boolean(reopen);
  dom.onboardingName.value = state.onboarding.name || "";
  dom.onboardingTone.value = state.onboarding.tone || "";
  dom.onboardingRole.value = state.onboarding.role || "";
  setPluginMessage("skills", null, null);
  setPluginMessage("mcp", null, null);
  setStatus(dom.onboardingProviderStatus, "", "info");
  setPluginTab("wizard", state.pluginScope.wizard || "my-skills");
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
  maybeShowQueuedUpdate();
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
}

async function bootOnboarding() {
  const local = readLocalOnboarding();
  if (local) {
    state.onboarding = local;
    applyOnboarding();
  }
  if (!state.onboarding.completed) {
    if (!dom.onboarding || dom.onboarding.hidden) showWizard(false);
  }
  // Do not probe the backend while startup failover is still deciding, and
  // keep local answers usable when both hosts are unreachable.
  if (state.connection.mode === "checking" || state.connection.mode === "offline" || state.connection.mode === "local") return;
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
  if (state.onboarding.completed) {
    if (dom.onboarding && !dom.onboarding.hidden && !state.onboardingReopen) hideWizard();
  } else if (!dom.onboarding || dom.onboarding.hidden) {
    showWizard(false);
  }
}

/* ---- Signed in-app updates ------------------------------------------------ */

function formatVersionLabel(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  return /^v/i.test(text) ? `v${text.slice(1)}` : `v${text}`;
}

function updateNotesText(body) {
  const notes = String(body ?? "").trim();
  if (!notes) return "Bug fixes and improvements.";
  return notes.length > 8000 ? `${notes.slice(0, 8000)}…` : notes;
}

function formatUpdateBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

function updateErrorMessage(error) {
  const raw = errorText(error).replace(/\s+/g, " ").trim();
  if (!raw) return "Check your connection and try again.";
  if (/network|fetch|offline|dns|connect|timed?\s*out|timeout|rate limit/i.test(raw)) {
    return "Check your connection and try again.";
  }
  return raw.length > 160 ? `${raw.slice(0, 157)}…` : raw;
}

function setUpdateProgress(percent, label, options = {}) {
  if (!dom.updateProgress) return;
  dom.updateProgress.hidden = false;
  const indeterminate = !Number.isFinite(percent);
  const clamped = indeterminate ? 0 : Math.max(0, Math.min(100, Math.round(percent)));
  if (dom.updateProgressFill) {
    dom.updateProgressFill.style.width = indeterminate ? "100%" : `${clamped}%`;
    dom.updateProgressFill.dataset.indeterminate = indeterminate ? "true" : "false";
  }
  if (dom.updateProgressTrack) {
    if (indeterminate) dom.updateProgressTrack.removeAttribute("aria-valuenow");
    else dom.updateProgressTrack.setAttribute("aria-valuenow", String(clamped));
  }
  if (dom.updateProgressLabel) dom.updateProgressLabel.textContent = label;
  if (state.update.downloading && dom.updateInstall) {
    dom.updateInstall.textContent =
      options.installLabel || (indeterminate ? "Downloading…" : `Downloading… ${clamped}%`);
  }
}

function renderUpdateDownloadProgress() {
  const downloaded = Math.max(0, Number(state.update.downloaded) || 0);
  const total = Math.max(0, Number(state.update.total) || 0);
  if (total > 0) {
    const percent = Math.min(100, Math.round((downloaded / total) * 100));
    const totalLabel = formatUpdateBytes(total);
    const downloadedLabel = formatUpdateBytes(Math.min(downloaded, total)) || "0 B";
    setUpdateProgress(percent, `Downloading update… ${percent}% (${downloadedLabel} of ${totalLabel})`);
  } else {
    const downloadedLabel = formatUpdateBytes(downloaded);
    setUpdateProgress(null, downloadedLabel ? `Downloading update… ${downloadedLabel}` : "Starting download…");
  }
}

async function loadCurrentVersion() {
  const applyVersion = (version) => {
    const clean = String(version || "").trim() || APP_VERSION_FALLBACK;
    state.update.currentVersion = clean;
    if (dom.aboutCurrentVersion) dom.aboutCurrentVersion.textContent = formatVersionLabel(clean);
    if (dom.updateCurrentVersion) dom.updateCurrentVersion.textContent = formatVersionLabel(clean);
    renderSystemDiagnostics();
    return clean;
  };
  applyVersion(APP_VERSION_FALLBACK);
  try {
    const detected = await getVersion();
    if (typeof detected === "string" && detected.trim()) return applyVersion(detected);
  } catch {
    // Browser preview or a non-Tauri host: keep the bundled fallback version.
  }
  return state.update.currentVersion;
}

function updateOverlayOpen() {
  return Boolean(
    (dom.onboarding && !dom.onboarding.hidden) ||
      (dom.skillModal && !dom.skillModal.hidden) ||
      (dom.mcpModal && !dom.mcpModal.hidden),
  );
}

function showUpdateToast(update, options = {}) {
  if (!dom.updateToast) return;
  const wasHidden = dom.updateToast.hidden;
  const current = update.currentVersion || state.update.currentVersion || APP_VERSION_FALLBACK;
  state.update.available = update;
  state.update.currentVersion = current;
  state.update.downloading = false;
  state.update.downloaded = 0;
  state.update.total = 0;
  if (dom.updateCurrentVersion) dom.updateCurrentVersion.textContent = formatVersionLabel(current);
  if (dom.updateNewVersion) dom.updateNewVersion.textContent = formatVersionLabel(update.version || "");
  if (dom.updateToastNotes) dom.updateToastNotes.textContent = updateNotesText(update.body);
  if (dom.updateProgress) dom.updateProgress.hidden = true;
  if (dom.updateProgressFill) {
    dom.updateProgressFill.style.width = "0%";
    dom.updateProgressFill.dataset.indeterminate = "false";
  }
  if (dom.updateProgressTrack) dom.updateProgressTrack.removeAttribute("aria-valuenow");
  if (dom.updateProgressLabel) dom.updateProgressLabel.textContent = "Starting download…";
  setStatus(dom.updateToastStatus, "", "info");
  if (dom.updateInstall) {
    dom.updateInstall.disabled = false;
    dom.updateInstall.textContent = "Update & Restart";
  }
  if (dom.updateLater) dom.updateLater.disabled = false;
  dom.updateToast.removeAttribute("aria-busy");
  if (updateOverlayOpen()) {
    // Stay queued while onboarding or an add/edit modal is open. The toast
    // appears after the overlay closes without moving focus.
    return;
  }
  dom.updateToast.hidden = false;
  if (options.focus === true && wasHidden && dom.updateInstall) {
    state.update.focusReturn = document.activeElement;
    dom.updateInstall.focus({ preventScroll: true });
  }
}

function suppressUpdateToastForOverlay() {
  if (!dom.updateToast || dom.updateToast.hidden || state.update.downloading) return;
  dom.updateToast.hidden = true;
}

function maybeShowQueuedUpdate() {
  const update = state.update.available;
  if (!update || !dom.updateToast || !dom.updateToast.hidden || updateOverlayOpen()) return;
  showUpdateToast(update, { focus: false });
}

async function dismissUpdateToast() {
  if (!dom.updateToast || dom.updateToast.hidden || state.update.downloading) return;
  dom.updateToast.hidden = true;
  const returnFocus = state.update.focusReturn;
  state.update.focusReturn = null;
  const update = state.update.available;
  state.update.available = null;
  if (returnFocus && typeof returnFocus.focus === "function" && document.contains(returnFocus)) {
    try {
      returnFocus.focus({ preventScroll: true });
    } catch {
      // Focus restore is optional.
    }
  }
  if (update && typeof update.close === "function") {
    try {
      await update.close();
    } catch {
      // The backend resource may already be released.
    }
  }
}

async function installUpdate() {
  const update = state.update.available;
  if (!update || state.update.downloading) return;
  state.update.downloading = true;
  state.update.downloaded = 0;
  state.update.total = 0;
  if (!state.update.focusReturn) state.update.focusReturn = document.activeElement;
  if (dom.updateInstall) {
    dom.updateInstall.disabled = true;
    dom.updateInstall.textContent = "Downloading…";
  }
  if (dom.updateLater) dom.updateLater.disabled = true;
  dom.updateToast.setAttribute("aria-busy", "true");
  setStatus(dom.updateToastStatus, "", "info");
  setUpdateProgress(null, "Starting download…");
  try {
    await update.downloadAndInstall((event) => {
      if (!event || typeof event !== "object") return;
      if (event.event === "Started") {
        state.update.total = Math.max(0, Number(event.data && event.data.contentLength) || 0);
        state.update.downloaded = 0;
        renderUpdateDownloadProgress();
      } else if (event.event === "Progress") {
        state.update.downloaded += Math.max(0, Number(event.data && event.data.chunkLength) || 0);
        renderUpdateDownloadProgress();
      } else if (event.event === "Finished") {
        const total = state.update.total;
        state.update.downloaded = total > 0 ? total : state.update.downloaded;
        setUpdateProgress(
          100,
          total > 0 ? `Download complete (${formatUpdateBytes(total)}). Installing update…` : "Download complete. Installing update…",
          { installLabel: "Installing…" },
        );
      }
    });
    if (dom.updateInstall) dom.updateInstall.textContent = "Restarting…";
    if (dom.updateProgressLabel) dom.updateProgressLabel.textContent = "Update installed. Restarting Proxima…";
    await relaunch();
  } catch (error) {
    state.update.downloading = false;
    dom.updateToast.removeAttribute("aria-busy");
    if (dom.updateInstall) {
      dom.updateInstall.disabled = false;
      dom.updateInstall.textContent = "Try Again";
    }
    if (dom.updateLater) dom.updateLater.disabled = false;
    setStatus(dom.updateToastStatus, `Update did not complete. ${updateErrorMessage(error)}`, "error");
    if (dom.updateInstall) dom.updateInstall.focus({ preventScroll: true });
  }
}

async function checkForUpdates(options = {}) {
  const silent = Boolean(options.silent);
  if (state.update.checking || state.update.downloading) return null;
  state.update.checking = true;
  state.diagnostics.version = {
    status: "checking",
    checkedAt: null,
    availableVersion: "",
    message: silent ? "Checking GitHub Releases at startup…" : "Checking GitHub Releases for a newer signed build…",
  };
  renderSystemDiagnostics();
  if (dom.aboutCheckUpdates) dom.aboutCheckUpdates.disabled = true;
  if (!silent) {
    if (dom.aboutCheckUpdates) dom.aboutCheckUpdates.textContent = "Checking…";
    setStatus(dom.aboutUpdateStatus, "Checking GitHub Releases for updates…", "loading", { spinner: true });
  }
  try {
    const update = await checkUpdater({ timeout: UPDATE_CHECK_TIMEOUT_MS });
    if (!update) {
      state.diagnostics.version = {
        status: "ok",
        checkedAt: Date.now(),
        availableVersion: "",
        message: `You are on the latest version (${formatVersionLabel(state.update.currentVersion)}).`,
      };
      renderSystemDiagnostics();
      if (!silent) {
        setStatus(
          dom.aboutUpdateStatus,
          `Proxima is up to date. You are on ${formatVersionLabel(state.update.currentVersion)}.`,
          "ok",
        );
      }
      return null;
    }
    const previous = state.update.available;
    if (previous && previous !== update && typeof previous.close === "function") {
      try {
        await previous.close();
      } catch {
        // The old update resource may already be released.
      }
    }
    const current = update.currentVersion || state.update.currentVersion;
    state.update.currentVersion = current || state.update.currentVersion;
    if (dom.aboutCurrentVersion) dom.aboutCurrentVersion.textContent = formatVersionLabel(state.update.currentVersion);
    const nextVersion = String(update.version || "").replace(/^v/i, "");
    state.diagnostics.version = {
      status: "update",
      checkedAt: Date.now(),
      availableVersion: nextVersion,
      message: nextVersion
        ? `v${nextVersion} is available. Use Update & Restart in the update prompt.`
        : "A newer version is available. Use Update & Restart in the update prompt.",
    };
    renderSystemDiagnostics();
    if (!silent) {
      setStatus(
        dom.aboutUpdateStatus,
        `Update available: ${formatVersionLabel(state.update.currentVersion)} → ${formatVersionLabel(update.version)}.`,
        "warn",
      );
    }
    showUpdateToast(update, { focus: !silent });
    return update;
  } catch (error) {
    const detail = safeDiagnosticDetail(updateErrorMessage(error), 140);
    state.diagnostics.version = {
      status: "error",
      checkedAt: Date.now(),
      availableVersion: "",
      message: `Update check failed: ${detail}`,
    };
    renderSystemDiagnostics();
    // Startup checks fail silently when offline, rate-limited, or unsigned.
    if (!silent) setStatus(dom.aboutUpdateStatus, `Could not check for updates. ${updateErrorMessage(error)}`, "error");
    return null;
  } finally {
    state.update.checking = false;
    if (dom.aboutCheckUpdates) {
      dom.aboutCheckUpdates.disabled = false;
      dom.aboutCheckUpdates.textContent = "Check for Updates";
    }
    renderSystemDiagnostics();
  }
}

function initUpdater() {
  if (dom.aboutCheckUpdates) {
    dom.aboutCheckUpdates.addEventListener("click", () => {
      checkForUpdates({ silent: false });
    });
  }
  if (dom.updateLater) {
    dom.updateLater.addEventListener("click", () => {
      dismissUpdateToast();
    });
  }
  if (dom.updateInstall) {
    dom.updateInstall.addEventListener("click", () => {
      installUpdate();
    });
  }
  loadCurrentVersion();
  // Non-blocking startup check: do not await, and do not show errors.
  checkForUpdates({ silent: true });
}

/* ---- System diagnostics and health check ---------------------------------- */

function perfNow() {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

function diagnosticTime(timestamp) {
  if (!timestamp) return "";
  try {
    return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return "";
  }
}

function safeDiagnosticDetail(value, limit = 160) {
  const cleaned = redactDiagnosticText(String(value == null ? "" : value)).replace(/\s+/g, " ").trim();
  return cleaned.length > limit ? `${cleaned.slice(0, limit - 1)}…` : cleaned;
}

function diagnosticErrorText(error) {
  if (error && typeof error === "object" && typeof error.message === "string" && error.message) return error.message;
  return String(error == null ? "Unknown error" : error);
}

function setActionStatus(message, kind = "info") {
  setStatus(dom.systemActionStatus, message, kind);
}

function applyDiagRow(key, tone, stateLabel, value, detail) {
  const row = dom[key];
  if (row) row.dataset.state = tone || "idle";
  const stateNode = dom[`${key}State`];
  if (stateNode) stateNode.textContent = stateLabel || "";
  const valueNode = dom[`${key}Value`];
  if (valueNode) valueNode.textContent = value || "—";
  const detailNode = dom[`${key}Detail`];
  if (detailNode) detailNode.textContent = detail || "";
}

function updateDiagnosticLabel(status) {
  if (status === "checking") return "Checking";
  if (status === "ok") return "Up to date";
  if (status === "update") return "Update available";
  if (status === "error") return "Check failed";
  return "Not checked";
}

function backendDiagnostic() {
  const conn = state.connection;
  const mode = conn.mode || "checking";
  const label = backendModeLabel(mode);
  const latency = Number(conn.latencyMs);
  const latencyKnown = conn.latencyMs != null && Number.isFinite(latency) && latency >= 0;
  const latencyText = latencyKnown ? `${Math.max(1, Math.round(latency))} ms` : "—";
  const backendVersion = conn.backendVersion ? `Proxima backend v${String(conn.backendVersion).replace(/^v/i, "")}` : "";
  if (mode === "home" || mode === "tailscale") {
    if (conn.probeFailed) {
      return {
        tone: "error",
        stateLabel: "Unreachable",
        value: `${label} · latency —`,
        detail: "The active host did not answer the last latency probe. Press Reset Failed Connection to re-route.",
        modeLabel: label,
        latencyMs: null,
        version: "",
      };
    }
    const checked = diagnosticTime(conn.checkedAt);
    return {
      tone: "ok",
      stateLabel: "Connected",
      value: `${label} · latency ${latencyText}`,
      detail: `${checked ? `Checked at ${checked}` : "Latency measured live"}${backendVersion ? ` · ${backendVersion}` : ""}.`,
      modeLabel: label,
      latencyMs: latencyKnown ? Math.round(latency) : null,
      version: conn.backendVersion || "",
    };
  }
  if (mode === "local") {
    return {
      tone: "idle",
      stateLabel: "Local only",
      value: "LOCAL ONLY · latency —",
      detail: "No host configured. Local STL, PPTX, skills, and cached chat work on this device.",
      modeLabel: label,
      latencyMs: null,
      version: "",
    };
  }
  if (mode === "offline") {
    return {
      tone: "error",
      stateLabel: "Host unreachable",
      value: "OFFLINE · latency —",
      detail: "Home LAN and Tailscale hosts did not answer. Choose LOCAL ONLY in the offline banner, or press Reset Failed Connection.",
      modeLabel: label,
      latencyMs: null,
      version: "",
    };
  }
  return {
    tone: conn.checking || mode === "checking" ? "working" : "idle",
    stateLabel: "Checking",
    value: `${label} · latency —`,
    detail: "Probing the Proxima host for the active route.",
    modeLabel: label,
    latencyMs: null,
    version: "",
  };
}

function renderDiagnosticProviders(nonTauri, loaded) {
  const list = dom.diagProvidersList;
  if (!list) return;
  const rows = LOCAL_LOGIN_PROVIDERS.map((item) => {
    if (nonTauri) return { key: item.key, label: item.label, tone: "idle", stateLabel: "Desktop only" };
    if (!loaded) return { key: item.key, label: item.label, tone: "idle", stateLabel: "Checking…" };
    const session = getProviderSession(item.key);
    let tone = "idle";
    let stateLabel = providerSessionLabel(session.status).replace(/…$/, "");
    if (session.status === "connected") tone = "ok";
    else if (session.status === "session_expired") tone = "warn";
    else if (session.status === "signing_in") tone = "working";
    return { key: item.key, label: item.label, tone, stateLabel };
  });
  const signature = rows.map((row) => `${row.key}:${row.tone}:${row.stateLabel}`).join("|");
  if (list.dataset.signature === signature) return;
  list.dataset.signature = signature;
  const fragment = document.createDocumentFragment();
  rows.forEach((row) => {
    const chip = document.createElement("div");
    chip.className = "diag-provider";
    chip.dataset.provider = row.key;
    chip.dataset.tone = row.tone;
    chip.setAttribute("role", "listitem");
    chip.title = `${row.label}: ${row.stateLabel}`;
    const dot = document.createElement("span");
    dot.className = "diag-provider-dot";
    dot.setAttribute("aria-hidden", "true");
    const name = document.createElement("span");
    name.className = "diag-provider-name";
    name.textContent = row.label;
    const stateNode = document.createElement("span");
    stateNode.className = "diag-provider-state";
    stateNode.textContent = row.stateLabel;
    chip.append(dot, name, stateNode);
    fragment.appendChild(chip);
  });
  list.replaceChildren(fragment);
}

function applyEngineRow(key, engine, label) {
  if (engine.status === "ready") applyDiagRow(key, "ok", "Ready", label, engine.detail || "Local probe passed.");
  else if (engine.status === "checking") applyDiagRow(key, "working", "Probing", label, engine.detail || "Running a local readiness probe…");
  else if (engine.status === "error") applyDiagRow(key, "error", "Unavailable", label, engine.detail || "Local readiness probe failed.");
  else applyDiagRow(key, "idle", "Not checked", label, engine.detail || "Open this tab to run a local readiness probe.");
}

function renderSystemDiagnostics() {
  if (!dom.diagVersion || !dom.diagAppdata) return;

  const versionInfo = state.diagnostics.version || { status: "idle" };
  const versionValue = formatVersionLabel(state.update.currentVersion || APP_VERSION_FALLBACK);
  const versionChecked = diagnosticTime(versionInfo.checkedAt);
  let versionTone = "idle";
  let versionState = "Not checked";
  let versionDetail = "Startup update check runs when the desktop app opens.";
  if (versionInfo.status === "checking") {
    versionTone = "working";
    versionState = "Checking";
    versionDetail = versionInfo.message || "Checking GitHub Releases for a newer signed build…";
  } else if (versionInfo.status === "ok") {
    versionTone = "ok";
    versionState = "Up to date";
    versionDetail = `${versionChecked ? `Checked at ${versionChecked} · ` : ""}${versionInfo.message || "You are on the latest version."}`;
  } else if (versionInfo.status === "update") {
    versionTone = "update";
    versionState = "Update available";
    versionDetail = `${versionChecked ? `Checked at ${versionChecked} · ` : ""}${versionInfo.message || "A newer version is available."}`;
  } else if (versionInfo.status === "error") {
    versionTone = "error";
    versionState = "Check failed";
    versionDetail = `${versionChecked ? `Checked at ${versionChecked} · ` : ""}${versionInfo.message || "Could not reach the release feed."}`;
  }
  applyDiagRow("diagVersion", versionTone, versionState, versionValue, versionDetail);

  const appData = state.diagnostics.appData;
  if (appData.status === "unavailable") {
    applyDiagRow(
      "diagAppdata",
      "idle",
      "Desktop only",
      "Browser preview",
      appData.detail || "AppData usage is measured by the installed desktop app.",
    );
  } else if (appData.status === "checking") {
    applyDiagRow("diagAppdata", "working", "Measuring", "—", "Measuring local AppData usage…");
  } else if (appData.status === "ok") {
    const parts = [
      `${appData.fileCount} files`,
      `${appData.folderCount} folders`,
      `Cache ${formatDiagnosticBytes(appData.cacheBytes)}`,
      `Sessions ${formatDiagnosticBytes(appData.sessionsBytes)}`,
      `Skills ${formatDiagnosticBytes(appData.skillsBytes)}`,
    ];
    applyDiagRow("diagAppdata", "ok", "Measured", formatDiagnosticBytes(appData.totalBytes), `${parts.join(" · ")}.`);
  } else if (appData.status === "error") {
    applyDiagRow("diagAppdata", "error", "Unavailable", "—", appData.detail || "Could not measure AppData usage.");
  } else {
    applyDiagRow("diagAppdata", "idle", "Not checked", "—", "Open this tab to measure AppData usage.");
  }

  applyEngineRow("diagOpenscad", state.diagnostics.openscad || {}, "OpenSCAD WASM");
  applyEngineRow("diagPptx", state.diagnostics.pptxgenjs || {}, "PptxGenJS");

  const backend = backendDiagnostic();
  applyDiagRow("diagBackend", backend.tone, backend.stateLabel, backend.value, backend.detail);

  const nonTauri = !isTauriRuntime();
  const providersLoaded = state.providerSessionsLoaded || nonTauri;
  let connectedCount = 0;
  let expiredCount = 0;
  let signingInCount = 0;
  LOCAL_LOGIN_PROVIDERS.forEach((item) => {
    const session = getProviderSession(item.key);
    if (session.status === "connected") connectedCount += 1;
    else if (session.status === "session_expired") expiredCount += 1;
    else if (session.status === "signing_in") signingInCount += 1;
  });
  if (nonTauri) {
    applyDiagRow(
      "diagProviders",
      "idle",
      "Desktop only",
      "Desktop app only",
      "Local AI sessions are read from the installed desktop app.",
    );
  } else if (!providersLoaded) {
    applyDiagRow("diagProviders", "working", "Checking", "—", "Reading local session markers from AppData.");
  } else if (connectedCount > 0) {
    applyDiagRow(
      "diagProviders",
      "ok",
      `${connectedCount} connected`,
      `${connectedCount} of ${LOCAL_LOGIN_PROVIDERS.length} providers connected`,
      expiredCount
        ? `${expiredCount} session${expiredCount === 1 ? "" : "s"} expired. Sign in again from Settings → Providers.`
        : "Local session markers stay on this device. Manage them in Settings → Providers.",
    );
  } else if (signingInCount > 0) {
    applyDiagRow(
      "diagProviders",
      "working",
      "Signing in",
      `0 of ${LOCAL_LOGIN_PROVIDERS.length} providers connected`,
      "A local sign-in window is open. Finish sign-in in your browser, then refresh.",
    );
  } else if (expiredCount > 0) {
    applyDiagRow(
      "diagProviders",
      "warn",
      "Needs sign-in",
      `0 of ${LOCAL_LOGIN_PROVIDERS.length} providers connected`,
      `${expiredCount} session${expiredCount === 1 ? "" : "s"} expired. Sign in again from Settings → Providers.`,
    );
  } else {
    applyDiagRow(
      "diagProviders",
      "idle",
      "None connected",
      `0 of ${LOCAL_LOGIN_PROVIDERS.length} providers connected`,
      "No local provider sessions yet. Sign in from Settings → Providers.",
    );
  }
  renderDiagnosticProviders(nonTauri, providersLoaded);
}

let backendDiagnosticsPromise = null;

async function refreshBackendDiagnostics() {
  if (backendDiagnosticsPromise) return backendDiagnosticsPromise;
  backendDiagnosticsPromise = (async () => {
    const conn = state.connection;
    if (conn.pendingProbe) {
      try {
        await conn.pendingProbe;
      } catch {
        /* the pending probe reports its own result */
      }
      renderSystemDiagnostics();
      return;
    }
    if (conn.checking || (conn.mode !== "home" && conn.mode !== "tailscale")) {
      renderSystemDiagnostics();
      return;
    }
    const url =
      state.backendUrl ||
      (conn.mode === "home" ? conn.primaryUrl : conn.fallbackUrl) ||
      conn.primaryUrl ||
      DEFAULT_BACKEND_URL;
    let report;
    try {
      report = await probeBackendForTest(url, 4000);
    } catch {
      report = { ok: false };
    }
    if (conn.mode !== "home" && conn.mode !== "tailscale") return;
    conn.checkedAt = Date.now();
    if (report.ok) {
      conn.latencyMs = Number.isFinite(report.latency) ? Math.max(1, Math.round(report.latency)) : null;
      const version = String(report.version || "").trim().replace(/^v/i, "");
      if (version) conn.backendVersion = version;
      conn.probeFailed = false;
      setBackendHealth("ok");
    } else {
      conn.latencyMs = null;
      conn.probeFailed = true;
      setBackendHealth("error");
    }
    renderSystemDiagnostics();
  })();
  try {
    return await backendDiagnosticsPromise;
  } finally {
    backendDiagnosticsPromise = null;
  }
}

function loadAppDataUsage(options = {}) {
  const d = state.diagnostics;
  if (d.pending.appData) return d.pending.appData;
  if (!options.force && d.appData.status === "ok" && d.appData.checkedAt) return Promise.resolve(d.appData);
  if (!isTauriRuntime()) {
    d.appData = {
      status: "unavailable",
      totalBytes: 0,
      fileCount: 0,
      folderCount: 0,
      sessionsBytes: 0,
      skillsBytes: 0,
      cacheBytes: 0,
      detail: "AppData usage is measured by the installed desktop app.",
      checkedAt: Date.now(),
    };
    renderSystemDiagnostics();
    return Promise.resolve(d.appData);
  }
  d.appData = { ...d.appData, status: "checking" };
  renderSystemDiagnostics();
  d.pending.appData = (async () => {
    const count = (value) => {
      const number = Number(value);
      return Number.isFinite(number) && number > 0 ? number : 0;
    };
    try {
      const usage = await invoke("desktop_appdata_usage");
      d.appData = {
        status: "ok",
        totalBytes: count(usage && (usage.totalBytes ?? usage.total_bytes)),
        fileCount: count(usage && (usage.fileCount ?? usage.file_count)),
        folderCount: count(usage && (usage.folderCount ?? usage.folder_count)),
        sessionsBytes: count(usage && (usage.sessionsBytes ?? usage.sessions_bytes)),
        skillsBytes: count(usage && (usage.skillsBytes ?? usage.skills_bytes)),
        cacheBytes: count(usage && (usage.cacheBytes ?? usage.cache_bytes)),
        detail: "",
        checkedAt: Date.now(),
      };
    } catch (error) {
      d.appData = {
        status: "error",
        totalBytes: 0,
        fileCount: 0,
        folderCount: 0,
        sessionsBytes: 0,
        skillsBytes: 0,
        cacheBytes: 0,
        detail: `Could not measure AppData usage: ${safeDiagnosticDetail(diagnosticErrorText(error), 120)}`,
        checkedAt: Date.now(),
      };
    }
    renderSystemDiagnostics();
    return d.appData;
  })();
  return d.pending.appData.finally(() => {
    d.pending.appData = null;
  });
}

function probeOpenScadReadiness(options = {}) {
  const d = state.diagnostics;
  if (d.pending.openscad) return d.pending.openscad;
  if (!options.force && d.openscad.status === "ready") return Promise.resolve(d.openscad);
  const startedAt = perfNow();
  d.openscad = { ...d.openscad, status: "checking", detail: "Compiling a 2 mm test cube locally in a WASM worker…" };
  renderSystemDiagnostics();
  d.pending.openscad = (async () => {
    try {
      const result = await compileLocalStl("cube([2, 2, 2], center = true);", {
        workerFactory: () => new OpenScadWorker(),
        timeoutMs: 30000,
      });
      const triangles = result && Number.isFinite(Number(result.triangles)) ? Number(result.triangles) : 0;
      const elapsed = Math.max(1, Math.round(perfNow() - startedAt));
      d.openscad = {
        status: "ready",
        detail: `Compiled a test cube locally${triangles ? ` (${triangles} triangles)` : ""} in ${elapsed} ms.`,
        checkedAt: Date.now(),
        durationMs: elapsed,
      };
    } catch (error) {
      const elapsed = Math.max(1, Math.round(perfNow() - startedAt));
      d.openscad = {
        status: "error",
        detail: `Local compile probe failed: ${safeDiagnosticDetail(diagnosticErrorText(error), 140)}`,
        checkedAt: Date.now(),
        durationMs: elapsed,
      };
    }
    renderSystemDiagnostics();
    return d.openscad;
  })();
  return d.pending.openscad.finally(() => {
    d.pending.openscad = null;
  });
}

function probePptxReadiness(options = {}) {
  const d = state.diagnostics;
  if (d.pending.pptx) return d.pending.pptx;
  if (!options.force && d.pptxgenjs.status === "ready") return Promise.resolve(d.pptxgenjs);
  const startedAt = perfNow();
  d.pptxgenjs = { ...d.pptxgenjs, status: "checking", detail: "Loading the local presentation builder…" };
  renderSystemDiagnostics();
  d.pending.pptx = (async () => {
    try {
      const PptxGenJS = await loadPptxGenJS();
      const deck = new PptxGenJS();
      if (!deck || typeof deck.addSlide !== "function") {
        throw new Error("The presentation builder did not expose addSlide().");
      }
      const slide = deck.addSlide();
      if (!slide || typeof slide.addText !== "function") {
        throw new Error("The presentation builder could not create a test slide.");
      }
      const elapsed = Math.max(1, Math.round(perfNow() - startedAt));
      d.pptxgenjs = {
        status: "ready",
        detail: `Loaded locally and created a test slide in ${elapsed} ms.`,
        checkedAt: Date.now(),
        durationMs: elapsed,
      };
    } catch (error) {
      const elapsed = Math.max(1, Math.round(perfNow() - startedAt));
      d.pptxgenjs = {
        status: "error",
        detail: `Local export probe failed: ${safeDiagnosticDetail(diagnosticErrorText(error), 140)}`,
        checkedAt: Date.now(),
        durationMs: elapsed,
      };
    }
    renderSystemDiagnostics();
    return d.pptxgenjs;
  })();
  return d.pending.pptx.finally(() => {
    d.pending.pptx = null;
  });
}

function refreshSystemDiagnostics(options = {}) {
  const d = state.diagnostics;
  const force = Boolean(options.force);
  const tick = Number(options.tick) || 0;
  const heavy = force || tick === 0 || tick % 3 === 0;
  const retryEngines = force || tick === 0 || tick % 6 === 0;
  const tasks = [refreshBackendDiagnostics()];
  if (heavy) {
    tasks.push(loadAppDataUsage({ force: true }));
    if (isTauriRuntime()) tasks.push(loadProviderSessions());
    else renderSystemDiagnostics();
  }
  if (retryEngines) {
    if (force || d.openscad.status !== "ready") tasks.push(probeOpenScadReadiness({ force }));
    if (force || d.pptxgenjs.status !== "ready") tasks.push(probePptxReadiness({ force }));
  }
  return Promise.allSettled(tasks).then(() => {
    d.lastRefreshAt = Date.now();
    renderSystemDiagnostics();
  });
}

function diagnosticsTick() {
  const d = state.diagnostics;
  if (!d.active) return;
  d.tick = (d.tick % 12) + 1;
  refreshSystemDiagnostics({ force: false, tick: d.tick }).catch(() => {});
}

function startSystemDiagnostics() {
  const d = state.diagnostics;
  if (!dom.systemDiagnostics) return;
  if (d.active) {
    renderSystemDiagnostics();
    return;
  }
  d.active = true;
  d.tick = 0;
  renderSystemDiagnostics();
  refreshSystemDiagnostics({ force: false, tick: 0 }).catch(() => {});
  d.timer = setInterval(diagnosticsTick, 5000);
}

function stopSystemDiagnostics() {
  const d = state.diagnostics;
  d.active = false;
  if (d.timer) clearInterval(d.timer);
  d.timer = null;
}

async function manualSystemRefresh() {
  const button = dom.systemDiagnosticsRefresh;
  if (button) {
    button.disabled = true;
    button.textContent = "Refreshing…";
  }
  setActionStatus("Refreshing system diagnostics…", "loading");
  try {
    await refreshSystemDiagnostics({ force: true, tick: 0 });
    const stamp = diagnosticTime(Date.now());
    setActionStatus(`Diagnostics refreshed${stamp ? ` at ${stamp}` : ""}.`, "ok");
  } catch (error) {
    setActionStatus(`Could not refresh diagnostics: ${safeDiagnosticDetail(diagnosticErrorText(error), 140)}`, "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Refresh";
    }
  }
}

async function clearDiagnosticsCache() {
  const button = dom.systemClearCache;
  if (button) {
    button.disabled = true;
    button.textContent = "Clearing…";
  }
  setActionStatus("Clearing local caches…", "loading");
  const parts = new Set();
  try {
    try {
      const cachedChat = localStorage.getItem(CHAT_CACHE_STORAGE_KEY);
      if (cachedChat !== null) {
        localStorage.removeItem(CHAT_CACHE_STORAGE_KEY);
        parts.add("cached chat");
      }
      for (let index = localStorage.length - 1; index >= 0; index -= 1) {
        const key = localStorage.key(index);
        if (key && key.startsWith("proxima.cache")) {
          localStorage.removeItem(key);
          parts.add("preview cache");
        }
      }
    } catch {
      /* storage may be disabled */
    }
    try {
      if (sessionStorage.length) {
        sessionStorage.clear();
        parts.add("session data");
      }
    } catch {
      /* ignore */
    }
    if (typeof caches !== "undefined" && caches && typeof caches.keys === "function") {
      try {
        const names = await caches.keys();
        let removed = false;
        for (const name of names) {
          if (await caches.delete(name)) removed = true;
        }
        if (removed) parts.add("site cache");
      } catch {
        /* cache storage may be unavailable */
      }
    }
    let nativeError = "";
    if (isTauriRuntime()) {
      try {
        const nativeCleared = await invoke("desktop_clear_cache");
        if (nativeCleared && nativeCleared.existed) {
          parts.add(`AppData cache (${formatDiagnosticBytes(nativeCleared.removedBytes)})`);
        }
      } catch (error) {
        nativeError = diagnosticErrorText(error);
      }
    }
    if (state.diagnostics.pending.appData) {
      try {
        await state.diagnostics.pending.appData;
      } catch {
        /* the earlier measurement reports its own error */
      }
    }
    await loadAppDataUsage({ force: true });
    if (nativeError) {
      setActionStatus(
        `Cleared browser caches, but the AppData cache folder could not be cleared: ${safeDiagnosticDetail(nativeError, 120)}`,
        "warn",
      );
    } else {
      const summary = parts.size ? [...parts].join(", ") : "nothing was cached";
      setActionStatus(
        `Cache cleared (${summary}). Keys, provider sessions, private skills, onboarding, and backend URLs were kept.`,
        "ok",
      );
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Clear Cache";
    }
  }
}

async function resetFailedConnection() {
  const button = dom.systemResetConnection;
  if (button) {
    button.disabled = true;
    button.textContent = "Resetting…";
  }
  setActionStatus("Resetting failed connection state and probing the host…", "loading");
  state.connection.localMode = false;
  state.connection.offlineDismissed = false;
  state.connection.latencyMs = null;
  state.connection.backendVersion = "";
  state.connection.checkedAt = null;
  state.connection.probeFailed = false;
  hideOfflineBanner();
  hideBackendBanner();
  setBackendHealth("idle");
  try {
    if (state.connection.pendingProbe) {
      try {
        await state.connection.pendingProbe;
      } catch {
        /* the pending probe reports its own result */
      }
    }
    const result = await resolveBackendConnection({ manual: true });
    const backend = backendDiagnostic();
    if (result && (result.mode === "home" || result.mode === "tailscale")) {
      setActionStatus(`Connection reset. Active backend: ${backend.value}.`, "ok");
    } else if (result && result.mode === "local") {
      setActionStatus("Connection reset. No host configured. Active backend: LOCAL ONLY.", "ok");
    } else {
      setActionStatus(
        "Connection reset. Host still unreachable. Choose LOCAL ONLY in the offline banner or check the host, Wi-Fi, or Tailscale.",
        "warn",
      );
    }
  } catch (error) {
    setActionStatus(`Could not reset the connection: ${safeDiagnosticDetail(diagnosticErrorText(error), 140)}`, "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Reset Failed Connection";
    }
    renderSystemDiagnostics();
  }
}

async function openAppDataFolder() {
  const button = dom.systemOpenAppdata;
  if (button) {
    button.disabled = true;
    button.textContent = "Opening…";
  }
  try {
    if (!isTauriRuntime()) {
      setActionStatus("Open AppData Folder is available in the installed desktop app.", "warn");
      return;
    }
    setActionStatus("Opening the local AppData folder…", "loading");
    await invoke("desktop_open_appdata_folder");
    setActionStatus("Opened the local AppData folder.", "ok");
  } catch (error) {
    setActionStatus(`Could not open the AppData folder: ${safeDiagnosticDetail(diagnosticErrorText(error), 140)}`, "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Open AppData Folder";
    }
  }
}

function buildDiagnosticsSnapshot() {
  const d = state.diagnostics;
  const backend = backendDiagnostic();
  const appData = d.appData || {};
  const nonTauri = !isTauriRuntime();
  const providers = LOCAL_LOGIN_PROVIDERS.map((item) => {
    const session = getProviderSession(item.key);
    let statusLabel;
    if (nonTauri) statusLabel = "Desktop app only";
    else if (!state.providerSessionsLoaded) statusLabel = "Not checked";
    else statusLabel = providerSessionLabel(session.status).replace(/…$/, "");
    return { key: item.key, label: item.label, status: session.status, statusLabel };
  });
  const updateInfo = d.version || {};
  const appDataDetail =
    appData.status === "ok"
      ? `Cache ${formatDiagnosticBytes(appData.cacheBytes)} · Sessions ${formatDiagnosticBytes(appData.sessionsBytes)} · Skills ${formatDiagnosticBytes(appData.skillsBytes)}`
      : appData.status === "checking" || !appData.status || appData.status === "idle"
        ? "Not measured yet."
        : appData.detail || "";
  return {
    generatedAt: new Date().toISOString(),
    app: {
      version: state.update.currentVersion || APP_VERSION_FALLBACK,
      runtime: nonTauri ? "Browser preview" : "Tauri desktop",
      platform:
        (typeof navigator !== "undefined" && (navigator.platform || (navigator.userAgentData && navigator.userAgentData.platform))) ||
        "unknown",
    },
    update: {
      status: updateInfo.status || "idle",
      statusLabel: updateDiagnosticLabel(updateInfo.status),
      detail: updateInfo.message || (updateInfo.status === "checking" ? "Checking GitHub Releases." : "Not checked yet."),
    },
    appData: {
      available: appData.status !== "unavailable",
      totalBytes: appData.totalBytes || 0,
      fileCount: appData.fileCount || 0,
      folderCount: appData.folderCount || 0,
      detail: appDataDetail,
    },
    engines: {
      openscad: { status: d.openscad.status || "idle", detail: d.openscad.detail || "" },
      pptxgenjs: { status: d.pptxgenjs.status || "idle", detail: d.pptxgenjs.detail || "" },
    },
    backend: {
      modeLabel:
        backend.tone === "error" && backend.modeLabel && state.connection.mode !== "offline"
          ? `${backend.modeLabel} (${backend.stateLabel.toLowerCase()})`
          : backend.modeLabel,
      latencyMs: backend.latencyMs,
      version: backend.version,
    },
    providers,
  };
}

async function copyDebugReport() {
  const button = dom.systemCopyReport;
  const label = "Copy Redacted Debug Report";
  try {
    if (state.diagnostics.appData.status === "idle" || state.diagnostics.appData.status === "checking") {
      try {
        await loadAppDataUsage();
      } catch {
        /* the report states that AppData usage is not measured */
      }
    }
    const report = buildDebugReport(buildDiagnosticsSnapshot());
    const ok = await copyText(report);
    if (!ok) {
      setActionStatus("Could not copy the debug report. Check clipboard permissions and try again.", "error");
      return;
    }
    const lineCount = report.trimEnd().split("\n").length;
    setActionStatus(
      `Copied redacted debug report (${lineCount} lines). Keys, tokens, cookies, and personal paths are stripped.`,
      "ok",
    );
    if (button) {
      button.textContent = "Copied!";
      if (state.diagnostics.copyTimer) clearTimeout(state.diagnostics.copyTimer);
      state.diagnostics.copyTimer = setTimeout(() => {
        button.textContent = label;
        state.diagnostics.copyTimer = null;
      }, 1800);
    }
  } catch (error) {
    setActionStatus(`Could not build the debug report: ${safeDiagnosticDetail(diagnosticErrorText(error), 140)}`, "error");
  }
}

function initSystemDiagnostics() {
  if (dom.systemDiagnosticsRefresh) {
    dom.systemDiagnosticsRefresh.addEventListener("click", () => {
      manualSystemRefresh();
    });
  }
  if (dom.systemClearCache) {
    dom.systemClearCache.addEventListener("click", () => {
      clearDiagnosticsCache();
    });
  }
  if (dom.systemResetConnection) {
    dom.systemResetConnection.addEventListener("click", () => {
      resetFailedConnection();
    });
  }
  if (dom.systemOpenAppdata) {
    dom.systemOpenAppdata.addEventListener("click", () => {
      openAppDataFolder();
    });
  }
  if (dom.systemCopyReport) {
    dom.systemCopyReport.addEventListener("click", () => {
      copyDebugReport();
    });
  }
  renderSystemDiagnostics();
}

/* ---- Local Backup & Restore (Settings -> Data & Privacy) ---------------- */

const BACKUP_NOTICE_KEY = "proxima.desktop.backupNotice";
let backupRestoreBusy = false;
let backupReplaceConfirmation = "";

function setBackupStatus(message, kind = "info") {
  const node = dom.backupStatus;
  if (!node) return;
  node.textContent = message || "";
  if (message) node.dataset.state = kind;
  else delete node.dataset.state;
  node.hidden = !message;
}

function setBackupControlsBusy(busy) {
  backupRestoreBusy = Boolean(busy);
  for (const node of [dom.backupExportBtn, dom.backupRestoreBtn, dom.backupRestoreChoose, dom.backupIncludeSensitive]) {
    if (node) node.disabled = Boolean(busy);
  }
}

function backupSummarySentence(summary) {
  const parts = [];
  const push = (count, singular, plural = `${singular}s`) => {
    const value = Number(count) || 0;
    if (value > 0) parts.push(`${value} ${value === 1 ? singular : plural}`);
  };
  push(summary.projects, "project");
  push(summary.chats, "chat");
  push(summary.prompts, "custom prompt");
  push(summary.skills, "local skill");
  push(summary.documents, "knowledge document");
  push(summary.preferences, "preference");
  push(summary.mcpServers, "MCP server");
  return parts.length ? parts.join(", ") : "no saved items yet";
}

async function readBackupAppDataText(path) {
  try {
    return await appDataReadText(path);
  } catch (error) {
    throw new Error(`Could not read ${path} from AppData: ${errorText(error)}`);
  }
}

async function listSkillBackupFiles() {
  let entries = [];
  try {
    entries = await appDataList(LOCAL_SKILLS_DIR);
  } catch (error) {
    throw new Error(`Could not read local skills from AppData: ${errorText(error)}`);
  }
  const files = [];
  for (const entry of entries) {
    const name = String((entry && entry.name) || "");
    if (!SKILL_NAME_RE.test(name) || (entry && entry.isFile)) continue;
    const path = localSkillFile(name);
    const content = await readBackupAppDataText(path);
    if (typeof content === "string") files.push({ path, content });
  }
  return files;
}

async function collectBackupFiles(includeSensitive) {
  const paths = [BACKUP_FILES.projects, BACKUP_FILES.knowledge, BACKUP_FILES.prompts, BACKUP_FILES.skillsMeta];
  if (includeSensitive) paths.push(BACKUP_FILES.mcp);
  const files = [];
  for (const path of paths) {
    const content = await readBackupAppDataText(path);
    if (typeof content === "string") files.push({ path, content });
  }
  files.push(...(await listSkillBackupFiles()));
  return files;
}

function collectBackupPreferences() {
  const preferences = {};
  for (const key of BACKUP_PREFERENCE_KEYS) {
    let raw = null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      raw = null;
    }
    if (raw == null) continue;
    try {
      preferences[key] = validatePreferenceValue(key, raw);
    } catch {
      /* Skip a malformed local preference instead of blocking the whole backup. */
    }
  }
  return preferences;
}

async function collectRestoreCurrent() {
  const paths = [BACKUP_FILES.projects, BACKUP_FILES.knowledge, BACKUP_FILES.prompts, BACKUP_FILES.skillsMeta, BACKUP_FILES.mcp];
  const files = {};
  for (const path of paths) {
    const content = await readBackupAppDataText(path);
    if (typeof content === "string") files[path] = content;
  }
  for (const file of await listSkillBackupFiles()) files[file.path] = file.content;
  const preferences = {};
  for (const key of BACKUP_PREFERENCE_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (raw != null) preferences[key] = raw;
    } catch {
      /* Storage may be blocked; missing preferences stay missing. */
    }
  }
  return { files, preferences };
}

function backupBusyReason() {
  if (state.chat.busy) return "Wait for the current reply to finish before using a backup.";
  if (knowledgeShelf && typeof knowledgeShelf.isBusy === "function" && knowledgeShelf.isBusy()) {
    return "Wait for document processing to finish before using a backup.";
  }
  return "";
}

async function exportEncryptedBackup() {
  if (backupRestoreBusy) return;
  const passphrase = dom.backupExportPassphrase ? dom.backupExportPassphrase.value : "";
  const confirm = dom.backupExportConfirm ? dom.backupExportConfirm.value : "";
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    setBackupStatus(`Use a passphrase with at least ${MIN_PASSPHRASE_LENGTH} characters.`, "error");
    if (dom.backupExportPassphrase) dom.backupExportPassphrase.focus();
    return;
  }
  if (passphrase !== confirm) {
    setBackupStatus("The passphrases do not match. Type the same passphrase twice.", "error");
    if (dom.backupExportConfirm) dom.backupExportConfirm.focus();
    return;
  }
  const busyReason = backupBusyReason();
  if (busyReason) {
    setBackupStatus(busyReason, "error");
    return;
  }
  const includeSensitive = Boolean(dom.backupIncludeSensitive && dom.backupIncludeSensitive.checked);
  setBackupControlsBusy(true);
  setBackupStatus("Collecting local state and encrypting the backup on this device…", "loading");
  try {
    await Promise.all([
      projectState.saveChain.catch(() => {}),
      promptLibraryState.saveChain.catch(() => {}),
      knowledgeShelf && typeof knowledgeShelf.flush === "function" ? knowledgeShelf.flush() : Promise.resolve(),
    ]);
    const files = await collectBackupFiles(includeSensitive);
    const preferences = collectBackupPreferences();
    const appVersion = state.update && state.update.currentVersion ? String(state.update.currentVersion) : APP_VERSION_FALLBACK;
    const payload = buildBackupPayload({ files, preferences, includesSensitive: includeSensitive, appVersion });
    const archive = await createBackupArchive(payload, passphrase);
    const filename = backupFileName(payload.createdAt);
    const summary = backupSummarySentence(payload.summary);
    if (isTauriRuntime()) {
      const target = await save({
        title: "Save encrypted Proxima backup",
        defaultPath: filename,
        filters: dialogFilters("Proxima encrypted backup", "proxima"),
      });
      if (!target) {
        setBackupStatus("Backup export canceled. No file was written.", "info");
        return;
      }
      const finalTarget = String(target).toLowerCase().endsWith(".proxima") ? String(target) : `${target}.proxima`;
      await writeTextFile(finalTarget, archive);
      setBackupStatus(`Encrypted backup saved: ${finalTarget} (${summary}).`, "ok");
      showLocalToast(`Encrypted backup saved as ${filename}.`, { duration: 5000 });
    } else {
      const blob = new Blob([archive], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setBackupStatus(`Encrypted backup downloaded as ${filename} (${summary}).`, "ok");
    }
    if (dom.backupExportPassphrase) dom.backupExportPassphrase.value = "";
    if (dom.backupExportConfirm) dom.backupExportConfirm.value = "";
    if (dom.backupIncludeSensitive) dom.backupIncludeSensitive.checked = false;
  } catch (error) {
    setBackupStatus(errorText(error), "error");
  } finally {
    setBackupControlsBusy(false);
  }
}

function replacePlanPreview(plan) {
  const added = (plan.stats && plan.stats.added) || {};
  const removed = (plan.stats && plan.stats.removed) || {};
  const restoreParts = [];
  const push = (count, singular, plural = `${singular}s`) => {
    const value = Number(count) || 0;
    if (value > 0) restoreParts.push(`${value} ${value === 1 ? singular : plural}`);
  };
  push(added.projects, "project");
  push(added.chats, "chat");
  push(added.prompts, "custom prompt");
  push(added.skills, "local skill");
  push(added.knowledge, "knowledge document");
  push(added.mcpServers, "MCP server");
  push(added.preferences, "preference");
  const removeParts = [];
  if (removed.files > 0) removeParts.push(`${removed.files} old file${removed.files === 1 ? "" : "s"}`);
  if (removed.skills > 0) removeParts.push(`${removed.skills} old skill${removed.skills === 1 ? "" : "s"}`);
  if (removed.preferences > 0) removeParts.push(`${removed.preferences} old preference${removed.preferences === 1 ? "" : "s"}`);
  const restoreText = restoreParts.length ? restoreParts.join(", ") : "an empty archive";
  const removeText = removeParts.length ? ` Removes ${removeParts.join(", ")}.` : "";
  const sensitiveText = plan.includesSensitive ? "Sensitive MCP config is included." : "Sensitive items are excluded.";
  return `Archive verified. ${sensitiveText} Replace restores ${restoreText}.${removeText}`;
}

function resetReplaceConfirmation() {
  backupReplaceConfirmation = "";
  if (dom.backupRestoreBtn) dom.backupRestoreBtn.textContent = "Verify & Restore";
}

async function applyRestorePlan(plan) {
  for (const write of plan.writes) {
    await appDataWriteText(write.path, write.content);
  }
  for (const removal of plan.removals) {
    await appDataRemove(removal.path, Boolean(removal.recursive));
  }
  for (const pref of plan.preferenceWrites) {
    try {
      localStorage.setItem(pref.key, pref.value);
    } catch (error) {
      throw new Error(`Could not save restored preference ${pref.key}: ${errorText(error)}`);
    }
  }
  for (const key of plan.preferenceRemovals) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* Storage may be blocked; nothing more to remove. */
    }
  }
}

async function rollbackRestorePlan(plan, current) {
  const snapshotFiles = current && current.files ? current.files : {};
  const snapshotPrefs = current && current.preferences ? current.preferences : {};
  for (const write of plan.writes) {
    if (!Object.prototype.hasOwnProperty.call(snapshotFiles, write.path)) {
      await appDataRemove(write.path, false);
    }
  }
  for (const [path, content] of Object.entries(snapshotFiles)) {
    await appDataWriteText(path, content);
  }
  for (const key of BACKUP_PREFERENCE_KEYS) {
    try {
      if (Object.prototype.hasOwnProperty.call(snapshotPrefs, key)) localStorage.setItem(key, snapshotPrefs[key]);
      else localStorage.removeItem(key);
    } catch {
      /* Continue putting back the remaining preferences. */
    }
  }
}

async function restoreEncryptedBackup() {
  if (backupRestoreBusy) return;
  const file = dom.backupRestoreFile && dom.backupRestoreFile.files ? dom.backupRestoreFile.files[0] : null;
  if (!file) {
    setBackupStatus("Choose a .proxima backup file first.", "error");
    if (dom.backupRestoreChoose) dom.backupRestoreChoose.focus();
    return;
  }
  if (Number(file.size) > MAX_ARCHIVE_BYTES) {
    setBackupStatus("That backup file is too large to restore safely.", "error");
    return;
  }
  const passphrase = dom.backupRestorePassphrase ? dom.backupRestorePassphrase.value : "";
  if (!passphrase) {
    setBackupStatus("Enter the backup passphrase.", "error");
    if (dom.backupRestorePassphrase) dom.backupRestorePassphrase.focus();
    return;
  }
  const busyReason = backupBusyReason();
  if (busyReason) {
    setBackupStatus(busyReason, "error");
    return;
  }
  const mode = dom.backupModeReplace && dom.backupModeReplace.checked ? "replace" : "merge";
  const confirmationToken = `${file.name}:${file.size}:${file.lastModified}:${mode}`;
  setBackupControlsBusy(true);
  let completed = false;
  try {
    setBackupStatus("Verifying the backup passphrase and archive integrity…", "loading");
    const text = await file.text();
    const archive = await readBackupArchive(text, passphrase);
    const current = await collectRestoreCurrent();
    setBackupStatus("Archive verified. Planning restore changes…", "loading");
    const plan = planRestore({ mode, archive, current });
    if (mode === "replace" && backupReplaceConfirmation !== confirmationToken) {
      backupReplaceConfirmation = confirmationToken;
      if (dom.backupRestoreBtn) dom.backupRestoreBtn.textContent = "Confirm Replace";
      setBackupStatus(`${replacePlanPreview(plan)} Click Confirm Replace to continue, or switch to Merge.`, "warn");
      return;
    }
    backupReplaceConfirmation = "";
    if (dom.backupRestoreBtn) dom.backupRestoreBtn.textContent = "Verify & Restore";
    setBackupStatus("Writing verified data to AppData…", "loading");
    try {
      await applyRestorePlan(plan);
    } catch (writeError) {
      let rolledBack = false;
      try {
        await rollbackRestorePlan(plan, current);
        rolledBack = true;
      } catch {
        rolledBack = false;
      }
      const recovery = rolledBack
        ? "The previous local state was put back."
        : "Some local data may be incomplete. Restore again or use Replace.";
      throw new Error(`Restore failed while writing AppData: ${errorText(writeError)} ${recovery}`);
    }
    const summary = restoreSummaryText(mode, plan.stats);
    const notice = archive.includesSensitive ? `${summary} Sensitive items from the backup were included.` : summary;
    try {
      sessionStorage.setItem(BACKUP_NOTICE_KEY, notice);
    } catch {
      /* The reload still restores data when session storage is blocked. */
    }
    if (dom.backupRestorePassphrase) dom.backupRestorePassphrase.value = "";
    setBackupStatus(`${summary} Reloading Proxima…`, "ok");
    completed = true;
    setTimeout(() => {
      if (typeof window !== "undefined" && window.location) window.location.reload();
    }, 650);
  } catch (error) {
    resetReplaceConfirmation();
    setBackupStatus(errorText(error), "error");
  } finally {
    if (!completed) setBackupControlsBusy(false);
  }
}

function initBackupRestore() {
  if (dom.backupExportBtn) dom.backupExportBtn.addEventListener("click", exportEncryptedBackup);
  if (dom.backupRestoreBtn) dom.backupRestoreBtn.addEventListener("click", restoreEncryptedBackup);
  if (dom.backupRestoreChoose && dom.backupRestoreFile) {
    dom.backupRestoreChoose.addEventListener("click", () => dom.backupRestoreFile.click());
  }
  if (dom.backupRestoreFile) {
    dom.backupRestoreFile.addEventListener("change", () => {
      resetReplaceConfirmation();
      const file = dom.backupRestoreFile.files && dom.backupRestoreFile.files[0];
      if (dom.backupRestoreFileName) dom.backupRestoreFileName.textContent = file ? file.name : "No backup selected";
      if (file) setBackupStatus(`Selected ${file.name}. Enter its passphrase and choose Merge or Replace.`, "info");
      else if (!backupRestoreBusy) setBackupStatus("");
    });
  }
  if (dom.backupRestorePassphrase) dom.backupRestorePassphrase.addEventListener("input", resetReplaceConfirmation);
  for (const radio of [dom.backupModeMerge, dom.backupModeReplace]) {
    if (radio) {
      radio.addEventListener("change", () => {
        resetReplaceConfirmation();
        if (!backupRestoreBusy) setBackupStatus("");
      });
    }
  }
  if (dom.backupIncludeSensitive) {
    dom.backupIncludeSensitive.addEventListener("change", () => {
      if (backupRestoreBusy) return;
      if (dom.backupIncludeSensitive.checked) {
        setBackupStatus("Sensitive items will be included: My MCP config may contain API keys. Raw sign-in cookies and backend API keys stay excluded.", "warn");
      } else {
        setBackupStatus("");
      }
    });
  }
}

function showBackupRestoreNotice() {
  let notice = null;
  try {
    notice = sessionStorage.getItem(BACKUP_NOTICE_KEY);
    if (notice) sessionStorage.removeItem(BACKUP_NOTICE_KEY);
  } catch {
    notice = null;
  }
  if (!notice) return;
  showLocalToast(notice, { duration: 8000 });
  setBackupStatus(notice, "ok");
}

/* ---- First-run interactive checklist ------------------------------------ */

const FIRST_RUN_STORAGE_KEY = "proxima.desktop.firstRunChecklist";
const FIRST_RUN_STEP_IDS = ["provider", "skill", "artifact", "shortcuts"];

function readFirstRunChecklist() {
  const state = { dismissed: false, steps: { provider: false, skill: false, artifact: false, shortcuts: false } };
  try {
    const raw = localStorage.getItem(FIRST_RUN_STORAGE_KEY);
    if (!raw) return state;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      state.dismissed = parsed.dismissed === true;
      const steps = parsed.steps && typeof parsed.steps === "object" ? parsed.steps : {};
      FIRST_RUN_STEP_IDS.forEach((id) => {
        state.steps[id] = steps[id] === true;
      });
    }
  } catch {
    /* storage optional */
  }
  return state;
}

const firstRunState = readFirstRunChecklist();
let checklistSettingsTrigger = null;

function saveFirstRunChecklist() {
  try {
    localStorage.setItem(FIRST_RUN_STORAGE_KEY, JSON.stringify(firstRunState));
  } catch {
    /* storage optional */
  }
}

function renderFirstRunChecklist() {
  const card = (dom.chatEmpty && dom.chatEmpty.querySelector("#first-run-card")) || document.getElementById("first-run-card");
  if (!card) return;
  let done = 0;
  FIRST_RUN_STEP_IDS.forEach((id) => {
    const isDone = firstRunState.steps[id] === true;
    if (isDone) done += 1;
    const row = card.querySelector(`[data-first-run-step="${id}"]`);
    if (row) row.classList.toggle("is-done", isDone);
    const badge = card.querySelector(`[data-first-run-done="${id}"]`);
    if (badge) badge.hidden = !isDone;
  });
  const progress = card.querySelector("#first-run-progress");
  if (progress) progress.textContent = `${done} of ${FIRST_RUN_STEP_IDS.length} done`;
  if (firstRunState.dismissed) {
    document.documentElement.dataset.firstRunDismissed = "true";
    card.hidden = true;
  } else {
    card.hidden = false;
  }
}

function markFirstRunChecklistStep(id) {
  if (!FIRST_RUN_STEP_IDS.includes(id)) return;
  if (firstRunState.steps[id] === true) return;
  firstRunState.steps[id] = true;
  saveFirstRunChecklist();
  renderFirstRunChecklist();
}

function chatHasFirstRunArtifact() {
  const active = Array.isArray(state.chat.messages) ? state.chat.messages : [];
  const saved = Array.isArray(state.chats) ? state.chats.flatMap((chat) => (chat && Array.isArray(chat.messages) ? chat.messages : [])) : [];
  const messages = active.concat(saved);
  return messages.some((message) => {
    if (!message || message.role !== "assistant") return false;
    if (Array.isArray(message.artifacts) && message.artifacts.length) return true;
    if (message.deck && typeof message.deck === "object") return true;
    if (typeof message.scad === "string" && message.scad.trim()) return true;
    if (extractScadFromText(message.text || "")) return true;
    const text = String(message.text || "");
    return /```(?:html|svg|scad|python|pptx)\b/i.test(text);
  });
}

function hasConnectedProvider() {
  const sessions = state.providerSessions && typeof state.providerSessions === "object" ? Object.values(state.providerSessions) : [];
  if (sessions.some((session) => session && session.connected === true)) return true;
  const entries = state.providers && Array.isArray(state.providers.providers) ? state.providers.providers : [];
  return entries.some((entry) => entry && entry.enabled === true && entry.has_key === true);
}

function syncFirstRunChecklist() {
  if (!firstRunState || firstRunState.dismissed) return;
  let changed = false;
  if (!firstRunState.steps.provider && hasConnectedProvider()) {
    firstRunState.steps.provider = true;
    changed = true;
  }
  if (!firstRunState.steps.skill && state.localSkills.length > 0) {
    firstRunState.steps.skill = true;
    changed = true;
  }
  if (!firstRunState.steps.artifact && chatHasFirstRunArtifact()) {
    firstRunState.steps.artifact = true;
    changed = true;
  }
  if (changed) saveFirstRunChecklist();
  renderFirstRunChecklist();
}

function openFirstRunSettings(tab) {
  if (!dom.settingsPanel) return;
  checklistSettingsTrigger = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
  dom.settingsPanel.hidden = false;
  if (dom.settingsToggle) dom.settingsToggle.setAttribute("aria-expanded", "true");
  activateSettingsTab(tab);
  const tabButton = document.querySelector(`.settings-tab[data-settings-tab="${tab}"]`);
  if (tabButton) tabButton.focus();
}

function openFirstRunShortcuts() {
  if (!dom.shortcutsModal) return;
  markFirstRunChecklistStep("shortcuts");
  dom.shortcutsModal.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeFirstRunShortcuts() {
  if (!dom.shortcutsModal) return;
  dom.shortcutsModal.hidden = true;
  document.body.style.overflow = dom.onboarding && !dom.onboarding.hidden ? "hidden" : "";
  maybeShowQueuedUpdate();
}

function initFirstRunChecklist() {
  const card = document.getElementById("first-run-card");
  if (!card) return;
  if (firstRunState.dismissed) {
    document.documentElement.dataset.firstRunDismissed = "true";
    card.hidden = true;
  } else {
    card.hidden = false;
  }
  renderFirstRunChecklist();
  const dismiss = document.getElementById("first-run-dismiss");
  if (dismiss) {
    dismiss.addEventListener("click", () => {
      firstRunState.dismissed = true;
      saveFirstRunChecklist();
      document.documentElement.dataset.firstRunDismissed = "true";
      card.hidden = true;
      setChatLiveStatus("First-run checklist dismissed.");
      if (dom.chatInput) dom.chatInput.focus();
    });
  }
  card.addEventListener("click", (event) => {
    const button = event.target && event.target.closest ? event.target.closest("button") : null;
    if (!button || !card.contains(button)) return;
    const demo = button.getAttribute("data-first-run-demo");
    if (demo) {
      if (!dom.chatInput || !dom.chatForm) return;
      if (state.chat.busy) {
        chatComposerStatus("Wait for the current response to finish.", "info", 3000);
        return;
      }
      dom.chatInput.value = demo;
      if (typeof dom.chatForm.requestSubmit === "function") dom.chatForm.requestSubmit();
      else handleChatSubmit({ preventDefault() {} });
      return;
    }
    const action = button.getAttribute("data-first-run-action");
    if (action === "provider") openFirstRunSettings("providers");
    else if (action === "skill") openSkillModal("add");
    else if (action === "builtin-prompt") openPromptLibraryModal();
    else if (action === "shortcuts") openFirstRunShortcuts();
  });
  document.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    if (String(event.key).toLowerCase() !== "k") return;
    if (document.querySelector(".modal-backdrop:not([hidden]), .wizard-backdrop:not([hidden]), #settings-panel:not([hidden])")) return;
    event.preventDefault();
    openPromptLibraryModal();
  });
  if (dom.shortcutsModalClose) dom.shortcutsModalClose.addEventListener("click", closeFirstRunShortcuts);
  if (dom.shortcutsModal) {
    dom.shortcutsModal.addEventListener("click", (event) => {
      if (event.target === dom.shortcutsModal) closeFirstRunShortcuts();
    });
  }
  syncFirstRunChecklist();
  if (!firstRunState.dismissed && !firstRunState.steps.provider) {
    loadProviders(false).catch(() => {});
  }
}

/* ---- Boot ---------------------------------------------------------------- */

function initModalA11y() {
  const overlays = [
    dom.promptFillModal,
    dom.shortcutsModal,
    document.getElementById("source-modal"),
    dom.skillModal,
    dom.mcpModal,
    dom.promptLibraryModal,
    dom.projectModal,
    dom.onboarding,
    dom.settingsPanel,
  ].filter(Boolean);
  const returnFocus = new WeakMap();
  const openState = new WeakMap();
  const isOpen = (element) => Boolean(element && !element.hidden && element.getClientRects().length > 0);
  const rootFor = (overlay) => overlay.querySelector(".modal-card, .wizard") || overlay;
  const getFocusable = (root) =>
    [...root.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter(
      (node) =>
        !node.hidden &&
        node.tabIndex >= 0 &&
        node.getClientRects().length > 0 &&
        window.getComputedStyle(node).visibility !== "hidden" &&
        !node.closest("[hidden]"),
    );
  const focusFirst = (root) => {
    const items = getFocusable(root);
    const preferred = items.find((node) => /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName)) || items[0] || root;
    if (preferred === root && !root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
    try {
      preferred.focus({ preventScroll: true });
    } catch {
      try { preferred.focus(); } catch { /* optional */ }
    }
  };
  const topOverlay = () => {
    for (const overlay of overlays) {
      if (isOpen(overlay)) return overlay;
    }
    return null;
  };
  const observer = new MutationObserver((entries) => {
    entries.forEach((entry) => {
      const overlay = entry.target;
      const nowOpen = isOpen(overlay);
      const wasOpen = openState.get(overlay) === true;
      if (nowOpen && !wasOpen) {
        openState.set(overlay, true);
        const active = document.activeElement;
        returnFocus.set(overlay, active && active !== document.body && active !== document.documentElement ? active : null);
        queueMicrotask(() => {
          if (!isOpen(overlay)) return;
          const root = rootFor(overlay);
          if (root.contains(document.activeElement)) return;
          focusFirst(root);
        });
      } else if (!nowOpen && wasOpen) {
        openState.set(overlay, false);
        const previous = returnFocus.get(overlay);
        returnFocus.delete(overlay);
        queueMicrotask(() => {
          const active = document.activeElement;
          const focusLost = !active || active === document.body || active === document.documentElement || overlay.contains(active);
          if (!focusLost) return;
          if (previous && previous.isConnected && !previous.disabled && !previous.closest("[hidden]") && typeof previous.focus === "function") {
            try { previous.focus({ preventScroll: true }); return; } catch { /* fall through */ }
          }
          const fallback = overlay.id === "settings-panel" ? dom.settingsToggle : dom.chatInput;
          if (fallback && typeof fallback.focus === "function") {
            try { fallback.focus({ preventScroll: true }); } catch { /* optional */ }
          }
        });
      }
    });
  });
  overlays.forEach((overlay) => observer.observe(overlay, { attributes: true, attributeFilter: ["hidden"] }));

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const overlay = topOverlay();
    if (!overlay) return;
    const root = rootFor(overlay);
    const items = getFocusable(root);
    if (!items.length) {
      event.preventDefault();
      if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
      try { root.focus({ preventScroll: true }); } catch { /* optional */ }
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (!root.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }, true);

  // Fallback Escape handling for any modal whose own close handler did not run.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const overlay = topOverlay();
    if (!overlay) return;
    event.preventDefault();
    if (overlay.id === "settings-panel") {
      dom.settingsPanel.hidden = true;
      if (dom.settingsToggle) {
        dom.settingsToggle.setAttribute("aria-expanded", "false");
        try { dom.settingsToggle.focus(); } catch { /* optional */ }
      }
      if (typeof stopSystemDiagnostics === "function") stopSystemDiagnostics();
      return;
    }
    if (overlay.id === "onboarding") {
      if (typeof hideWizard === "function") hideWizard();
      if (dom.chatInput) dom.chatInput.focus();
      return;
    }
    const closeButton = overlay.querySelector(".modal-close");
    if (closeButton) closeButton.click();
    else overlay.hidden = true;
  });
}

function cacheDom() {
  Object.entries(DOM_IDS).forEach(([key, id]) => {
    dom[key] = document.getElementById(id);
  });
  dom.tabs = [...document.querySelectorAll(".nav [role='tab']")];
  dom.panels = [...document.querySelectorAll(".workspace > .panel[role='tabpanel']")];
  dom.modelModes = [...document.querySelectorAll('input[name="model-mode"]')];
}

/* ---- Voice & Persona settings + Autonomous Mission Mode ----------------- */

function missionPersonaStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function getDesktopPersonaSettings() {
  if (!MissionLib) return { style: "friday", voiceEnabled: true };
  return MissionLib.loadPersonaSettings(missionPersonaStorage(), MissionLib.PERSONA_STORAGE_KEYS.desktop);
}

function speakPersonaText(text) {
  if (!MissionLib || !text) return false;
  return MissionLib.speakWithBrowser(window, text);
}

async function prepareMissionNotifications() {
  try {
    if (isTauriRuntime()) {
      let granted = await isPermissionGranted();
      if (!granted) {
        const permission = await requestPermission();
        granted = permission === "granted";
      }
      return;
    }
    if (window.Notification && window.Notification.permission === "default" && typeof window.Notification.requestPermission === "function") {
      const request = window.Notification.requestPermission();
      if (request && typeof request.catch === "function") request.catch(() => {});
    }
  } catch {
    /* notifications are optional */
  }
}

async function notifyMissionFinished(payload) {
  const title = (payload && payload.title) || "Proxima · Mission ready for review";
  const body = (payload && payload.body) || "Ready for your review.";
  if (isTauriRuntime()) {
    try {
      let granted = await isPermissionGranted();
      if (!granted) {
        const permission = await requestPermission();
        granted = permission === "granted";
      }
      if (granted) sendNotification({ title, body });
    } catch {
      /* Notifications must never break a finished mission. */
    }
    return;
  }
  try {
    if (window.Notification && window.Notification.permission === "granted") {
      new window.Notification(title, { body, icon: "/icon-192.png" });
    }
  } catch {
    /* browser preview fallback only */
  }
}

function getRecentMissionTranscript() {
  const messages = state.chat && Array.isArray(state.chat.messages) ? state.chat.messages : [];
  return messages
    .filter((msg) => msg && (msg.role === "user" || msg.role === "assistant") && typeof msg.text === "string" && msg.text.trim() && !msg.pending)
    .map((msg) => ({ role: msg.role, text: msg.text }))
    .slice(-8);
}

async function saveMissionArtifact(artifact, button) {
  if (!artifact || !artifact.url) return;
  if (isTauriRuntime()) return saveChatArtifact(artifact, button);
  const response = await apiFetch(artifact.url, { cache: "no-store" }, 120000);
  const bytes = new Uint8Array(await response.arrayBuffer());
  downloadBytesInBrowser(artifact.name || "artifact", bytes, artifact.mime || "application/octet-stream");
  if (button) {
    button.textContent = "Saved";
    button.disabled = true;
  }
}

async function downloadMissionPackage(filename, text, mime) {
  const bytes = new TextEncoder().encode(String(text || ""));
  if (window.__TAURI_INTERNALS__) {
    const target = await saveBytesWithDialog(filename, bytes, "Mission package");
    if (target) chatComposerStatus("Mission package saved.", "ok", 4000);
    return;
  }
  downloadBytesInBrowser(filename, bytes, mime || "text/markdown;charset=utf-8");
  chatComposerStatus("Mission package downloaded.", "ok", 4000);
}

function initPersonaSettings() {
  if (!MissionLib) return;
  const radios = [...document.querySelectorAll('input[name="persona-style"]')];
  const voiceToggle = document.getElementById("persona-voice-enabled");
  const preview = document.getElementById("persona-preview-button");
  const status = document.getElementById("persona-status");
  function currentStyle() {
    const checked = radios.find((radio) => radio.checked);
    return checked ? checked.value : "friday";
  }
  function applySettings(settings) {
    radios.forEach((radio) => {
      radio.checked = radio.value === settings.style;
    });
    if (voiceToggle) voiceToggle.checked = settings.voiceEnabled;
  }
  function readSettings() {
    return MissionLib.loadPersonaSettings(missionPersonaStorage(), MissionLib.PERSONA_STORAGE_KEYS.desktop);
  }
  function persist(message) {
    const saved = MissionLib.savePersonaSettings(missionPersonaStorage(), MissionLib.PERSONA_STORAGE_KEYS.desktop, {
      style: currentStyle(),
      voiceEnabled: voiceToggle ? voiceToggle.checked : true,
    });
    applySettings(saved);
    const label = MissionLib.getPersonaOption(saved.style).label;
    setStatus(status, message || `Saved · ${label}${saved.voiceEnabled ? " · voice on" : " · voice off"}`, "ok");
  }
  radios.forEach((radio) => {
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      const label = MissionLib.getPersonaOption(radio.value).label;
      persist(`Saved · ${label} acknowledgments.`);
    });
  });
  if (voiceToggle) {
    voiceToggle.addEventListener("change", () => persist());
  }
  if (preview) {
    preview.addEventListener("click", () => {
      const style = currentStyle();
      const sample = MissionLib.personaSample(style);
      if (speakPersonaText(sample)) {
        setStatus(status, `Preview: “${sample}”`, "ok");
      } else {
        setStatus(status, "Voice preview is not available in this window. The style is still saved.", "info");
      }
    });
  }
  applySettings(readSettings());
}

function loadMissionArtifactText(item) {
  if (!item || !item.url) return Promise.reject(new Error("No artifact URL is available for this file."));
  return apiFetch(item.url, { cache: "no-store" }, 60000).then((response) => {
    if (response && response.ok === false) throw new Error(`The backend answered HTTP ${response.status}.`);
    return response.text();
  });
}

async function previewMissionStl(item, container) {
  if (!item || !item.url) throw new Error("No STL file is available for this preview.");
  const response = await apiFetch(item.url, { cache: "no-store" }, 60000);
  if (response && response.ok === false) throw new Error(`The backend answered HTTP ${response.status}.`);
  const buffer = await response.arrayBuffer();
  if (!buffer || buffer.byteLength === 0) throw new Error("The backend returned an empty STL file.");
  const viewer = await createStlViewer(container, new Uint8Array(buffer), { fileName: item.name || "part.stl" });
  return viewer && typeof viewer.dispose === "function" ? () => viewer.dispose() : null;
}

async function openMissionOutputFolder(mission) {
  if (!isTauriRuntime()) {
    return {
      ok: false,
      message: "Open Output Folder is available in the Proxima desktop app. In this browser, use Save file on a built item.",
    };
  }
  const files = [];
  const built = MissionReviewLib && typeof MissionReviewLib.collectBuiltItems === "function"
    ? MissionReviewLib.collectBuiltItems(mission)
    : (mission && Array.isArray(mission.artifacts) ? mission.artifacts : []);
  const usedNames = new Set();
  for (const item of built) {
    if (!item || !item.name) continue;
    const baseName = String(item.name).split("/").pop();
    if (!baseName || usedNames.has(baseName)) continue;
    if (item.url) {
      try {
        const response = await apiFetch(item.url, { cache: "no-store" }, 60000);
        if (response && response.ok === false) continue;
        const bytes = new Uint8Array(await response.arrayBuffer());
        files.push({ name: baseName, bytes: Array.from(bytes) });
        usedNames.add(baseName);
        continue;
      } catch {
        /* Fall through to inline source when the artifact cannot be fetched. */
      }
    }
    if (item.code) {
      const bytes = new TextEncoder().encode(String(item.code));
      files.push({ name: baseName, bytes: Array.from(bytes) });
      usedNames.add(baseName);
    } else if (item.kind === "pptx" && item.outputText) {
      const outlineName = baseName.replace(/\.pptx$/i, "") + "-outline.md";
      const bytes = new TextEncoder().encode(String(item.outputText));
      files.push({ name: outlineName, bytes: Array.from(bytes) });
      usedNames.add(outlineName);
    }
  }
  const missionId = mission && mission.id ? mission.id : "mission";
  await invoke("desktop_prepare_mission_output_folder", { missionId, files });
  await invoke("desktop_open_output_folder", { missionId });
  return { ok: true, message: "Opened the mission output folder." };
}

function revertMissionOutputs(mission) {
  if (!mission) return Promise.resolve();
  const jobs = Array.isArray(mission.revertedJobIds) ? mission.revertedJobIds.slice() : [];
  (mission.outputs || []).forEach((output) => {
    if (output && output.jobId && jobs.indexOf(output.jobId) === -1) jobs.push(output.jobId);
  });
  const cleanups = jobs.map((jobId) =>
    apiFetch(`/api/chat/${encodeURIComponent(jobId)}/artifacts`, { method: "DELETE" }, 30000).catch(() => {}),
  );
  if (isTauriRuntime()) {
    cleanups.push(invoke("desktop_revert_mission_output_folder", { missionId: mission.id || "mission" }).catch(() => {}));
  }
  return Promise.all(cleanups);
}

function initMissionReview() {
  if (!MissionReviewLib || typeof MissionReviewLib.initMissionReviewPanel !== "function") return;
  missionReviewController = MissionReviewLib.initMissionReviewPanel({
    window,
    document,
    previewStl: previewMissionStl,
    loadArtifactText: loadMissionArtifactText,
    saveArtifact: (artifact, button) => {
      if (!artifact || !artifact.url) return false;
      return saveMissionArtifact(artifact, button);
    },
    confirmDestructive: (details) => {
      if (missionController && typeof missionController.confirmDestructive === "function") return missionController.confirmDestructive(details);
      return Promise.resolve(false);
    },
    onAccept: () => {
      if (!missionController || typeof missionController.approve !== "function") return false;
      const before = typeof missionController.getState === "function" ? missionController.getState() : null;
      if (!before || before.status !== "awaiting_review") return false;
      missionController.approve();
      const after = typeof missionController.getState === "function" ? missionController.getState() : null;
      return Boolean(after && after.status === "completed");
    },
    onSendRevision: (notes) => {
      if (!missionController || typeof missionController.sendRevisionNotes !== "function") return false;
      return missionController.sendRevisionNotes(notes);
    },
    onRevert: (mission) => {
      if (!missionController || typeof missionController.revertMission !== "function") return false;
      return missionController.revertMission(mission);
    },
    openOutputFolder: openMissionOutputFolder,
    onStatus: (message, tone) => chatComposerStatus(message, tone || "info", 5000),
  });
  if (missionReviewController) window.ProximaMissionReviewController = missionReviewController;
}

function initMissionMode() {
  if (!MissionLib) return;
  const storage = missionPersonaStorage();
  missionController = MissionLib.initMissionPanel({
    window,
    document,
    apiFetch: (path, options) => apiFetch(path, options, 30000),
    getTranscript: getRecentMissionTranscript,
    getPersonaSettings: () => MissionLib.loadPersonaSettings(storage, MissionLib.PERSONA_STORAGE_KEYS.desktop),
    personaStorageKey: MissionLib.PERSONA_STORAGE_KEYS.desktop,
    pilotStorageKey: MissionLib.PILOT_SAFETY_STORAGE_KEYS.desktop,
    storage,
    notify: notifyMissionFinished,
    prepareNotifications: prepareMissionNotifications,
    speak: speakPersonaText,
    saveArtifact: saveMissionArtifact,
    download: downloadMissionPackage,
    onMissionFinished: (mission, pkg) => {
      if (missionReviewController) missionReviewController.open(mission, pkg);
    },
    onOpenReview: (mission, pkg) => {
      if (missionReviewController) missionReviewController.open(mission, pkg);
    },
    revertOutputs: (mission) => revertMissionOutputs(mission),
    onStatus: (message, tone) => chatComposerStatus(message, tone || "info", 4500),
  });
}

function openContextBufferSettings() {
  if (!dom.settingsPanel) return;
  if (dom.settingsPanel.hidden) {
    checklistSettingsTrigger = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    dom.settingsPanel.hidden = false;
    if (dom.settingsToggle) dom.settingsToggle.setAttribute("aria-expanded", "true");
  }
  activateSettingsTab("persona");
  const tabButton = document.querySelector('.settings-tab[data-settings-tab="persona"]');
  if (tabButton) tabButton.focus();
  const toggle = document.getElementById("context-buffer-enabled");
  if (toggle) toggle.focus();
}

function initContextBuffer() {
  if (!ContextLib || typeof ContextLib.initContextBufferPanel !== "function") return;
  contextBufferController = ContextLib.initContextBufferPanel({
    window,
    document,
    onPillClick: openContextBufferSettings,
    onFocusApp: () => {
      if (!isTauriRuntime()) return;
      invoke("desktop_focus_main").catch(() => {
        /* Focusing the main window is best-effort. */
      });
    },
    onEnabledChange: (enabled) => {
      if (!isTauriRuntime()) return;
      invoke("desktop_set_context_buffer_status", { enabled: Boolean(enabled) }).catch(() => {
        /* The native tray is only available in the desktop shell. */
      });
    },
    onApproveStart: (missionText) => {
      if (!missionController || typeof missionController.launchFromTrigger !== "function") {
        throw new Error("Mission Mode is not ready yet.");
      }
      const missionState = typeof missionController.getState === "function" ? missionController.getState() : null;
      if (missionState && missionState.status === "running") {
        throw new Error("A mission is already running. Stop it or wait for it to finish before starting this brief.");
      }
      const chatTab = (dom.tabs || []).find((item) => item.dataset.tab === "chat");
      if (chatTab) activateTab(chatTab);
      if (missionController.launchFromTrigger(missionText) === false) {
        throw new Error("Mission Mode could not start from this brief.");
      }
      chatComposerStatus("Mission started from the local brief.", "ok", 4000);
    },
    onStatus: (message, tone) => chatComposerStatus(message, tone || "info", 4000),
  });
  if (contextBufferController) {
    window.ProximaContextBufferController = contextBufferController;
    if (isTauriRuntime()) {
      invoke("desktop_set_context_buffer_status", { enabled: contextBufferController.isEnabled() }).catch(() => {
        /* Keep the tray and HUD in sync when the desktop shell is available. */
      });
    }
  }
}

function initVoiceWake() {
  if (!VoiceWakeLib || typeof VoiceWakeLib.initVoiceWakePanel !== "function") return;
  voiceWakeController = VoiceWakeLib.initVoiceWakePanel({
    window,
    document,
    storage: missionPersonaStorage(),
    storageKey: VoiceWakeLib.VOICE_STORAGE_KEYS.desktop,
    onCommand: (text) => {
      if (dom.chatInput) dom.chatInput.value = text;
      if (dom.chatForm && typeof dom.chatForm.requestSubmit === "function") dom.chatForm.requestSubmit();
    },
    onStatus: (message, tone) => chatComposerStatus(message, tone || "info", 4000),
  });
  if (voiceWakeController) {
    window.ProximaVoiceWakeController = voiceWakeController;
    window.addEventListener("pagehide", () => voiceWakeController.stop("quit"));
  }
}

function init() {
  cacheDom();
  initAppearance();
  initPersonaSettings();
  const savedUrls = loadBackendUrls();
  applyBackendUrls(savedUrls.primary, savedUrls.fallback);
  setStatus(
    dom.settingsStatus,
    savedUrls.fallback
      ? `Primary: ${savedUrls.primary} · Fallback: ${savedUrls.fallback}. The header badge shows HOME LAN, TAILSCALE, or OFFLINE.`
      : `Primary: ${savedUrls.primary}. Add a fallback Tailscale URL for use away from home.`,
    "info",
  );
  initSettings();
  initBackupRestore();
  initDesktopSettings();
  initTabs();
  initArenaMode();
  initChat();
  initMissionMode();
  initContextBuffer();
  initMissionReview();
  initVoiceWake();
  initProjectSpaces();
  initLocalKnowledge();
  initPromptLibrary();
  initWizard();
  initPlugins();
  initRewrite();
  initPptx();
  initStudy();
  initModel();
  applyOnboarding();
  loadProviderSessions();
  loadLocalSkills();
  loadLocalMcp();
  renderHostLibrary();
  bootOnboarding();
  const probe = resolveBackendConnection({ manual: false, startup: true });
  probe.finally(() => {
    if (state.connection.mode === "home" || state.connection.mode === "tailscale") {
      bootOnboarding();
      refreshAfterBackendChange().catch(() => {});
    } else if (state.connection.mode === "local") {
      hideOfflineBanner();
      renderHostLibrary();
    }
    if (dom.offlineRetry && !dom.offlineRetry.disabled) dom.offlineRetry.textContent = "Retry";
  });
  initUpdater();
  initSystemDiagnostics();
  initSidebarKeyboardNav();
  initFirstRunChecklist();
  initModalA11y();
  showBackupRestoreNotice();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
