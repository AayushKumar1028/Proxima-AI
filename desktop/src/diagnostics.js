/* Proxima desktop diagnostics helpers (pure, no Tauri imports).
 *
 * Builds the plain-text debug report for Settings -> System and strips keys,
 * tokens, cookies, URLs, email addresses, IP addresses, and personal paths
 * before any text leaves the app.
 */

export const REDACTED = "[redacted]";

export function formatDiagnosticBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function diagnosticStatusLabel(status) {
  const map = {
    idle: "Not checked",
    checking: "Checking",
    probing: "Checking",
    ok: "Ready",
    ready: "Ready",
    update: "Update available",
    available: "Update available",
    error: "Unavailable",
    unchecked: "Not checked",
    warn: "Needs attention",
  };
  return map[String(status || "").toLowerCase()] || String(status || "Unknown");
}

function oneLine(value, limit = 240) {
  const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

export function redactDiagnosticText(input) {
  let text = String(input == null ? "" : input).replace(/\r\n?/g, "\n");

  // Private key blocks.
  text = text.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    REDACTED,
  );
  text = text.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*/g, REDACTED);

  // Cookie and authorization headers anywhere in a line consume the rest of that line.
  text = text.replace(/\b((?:set-)?cookie|x-(?:api-key|auth-token|session-token|csrftoken))\s*:[^\n]*/gi, "$1: [redacted]");
  text = text.replace(/\b((?:proxy-)?authorization)\s*:[^\n]*/gi, "$1: [redacted]");
  // Bare cookie lists such as "cookies session=abc; csrftoken=xyz".
  text = text.replace(/\b(?:cookies?|session\s+cookies?)\b[^\n]*=[^\n]*/gi, "cookie: [redacted]");

  // Any URL can carry credentials, query tokens, LAN/Tailscale hostnames, or file paths.
  text = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`)\]]+/gi, "<url>");

  // Personal and absolute filesystem paths (spaces inside a path are consumed up to a separator).
  const pathStart =
    "(?:[A-Za-z]:[\\\\/]|\\/(?:Users|home|root|mnt\\/[a-z]\\/Users|cygdrive\\/[a-z]\\/Users|Volumes\\/[^\\\\/\\s]+\\/Users)\\/|~[\\\\/])";
  text = text.replace(new RegExp(`"[^"\\n]*${pathStart}[^"\\n]*"`, "g"), '"<path>"');
  text = text.replace(new RegExp(`'[^'\\n]*${pathStart}[^'\\n]*'`, "g"), "'<path>'");
  text = text.replace(/\b[A-Za-z]:[\\/][^\n"'`<>|·]+/g, "<path>");
  text = text.replace(/\\\\[A-Za-z0-9_.$-]+\\[^\n"'`<>|·]+/g, "<path>");
  text = text.replace(/%[A-Za-z_][A-Za-z0-9_]*%[\\/][^\n"'`<>·]*/g, "<path>");
  text = text.replace(
    /\$(?:\{(?:HOME|USERPROFILE|APPDATA)\}|(?:HOME|USERPROFILE|APPDATA))\b[\\/][^\n"'`<>·]*/g,
    "<path>",
  );
  text = text.replace(/(^|[\s"'(=,:;])~[\\/][^\n"'`<>·),;]+/gm, "$1<path>");
  text = text.replace(
    /(^|[\s"'(=,:;])\/(?:Users|home|root|mnt\/[a-z]\/(?:Users|home)|cygdrive\/[a-z]\/Users|private\/var|var\/folders|Volumes\/[^/\s]+\/Users)\/[^\n"'`<>·),;]+/gm,
    "$1<path>",
  );
  text = text.replace(/\bAppData[\\/][^\s"'`<>·]+/gi, "<path>");

  // Personal identifiers.
  text = text.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "<email>");
  text = text.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "<ip>");
  text = text.replace(/\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g, "<mac>");

  // Known token formats.
  text = text.replace(
    /\b(?:sk|pk|rk)-(?:proj-|live-|test-|ant-|svcacct-)?[A-Za-z0-9_-]{8,}\b/g,
    REDACTED,
  );
  text = text.replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{8,}\b/g, REDACTED);
  text = text.replace(/\bgithub_pat_[A-Za-z0-9_]{8,}\b/g, REDACTED);
  text = text.replace(/\bAIza[0-9A-Za-z_-]{8,}\b/g, REDACTED);
  text = text.replace(/\bxox[baprs]-[A-Za-z0-9-]{6,}\b/g, REDACTED);
  text = text.replace(/\b(?:AKIA|ASIA)[0-9A-Z]{8,}\b/g, REDACTED);
  text = text.replace(/\b(?:glpat|npm|pypi|hf)_[A-Za-z0-9_-]{8,}\b/g, REDACTED);
  text = text.replace(
    /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{4,}\b/g,
    REDACTED,
  );

  // Auth schemes. Any base64-shaped Basic payload is treated as a credential.
  text = text.replace(/\b(Bearer|Basic|Token)\s+([A-Za-z0-9._~+/=-]{8,})/g, "$1 [redacted]");

  // Query string secrets.
  text = text.replace(
    /([?&](?:api[_-]?key|apikey|key|token|access[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?id|sessionid|sid|session|cookie|secret|password|passwd|pwd|auth|signature|sig)=)[^&\s"'#]+/gi,
    `$1${REDACTED}`,
  );

  // JSON secret fields.
  text = text.replace(
    /("(?:api[_-]?key|apikey|access[_-]?key|x-api-key|token|access[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?id|sessionid|session[_-]?token|session|session[_-]?key|cookie|cookies|set-cookie|secret|secret[_-]?key|client[_-]?secret|password|passwd|pwd|authorization|auth|private[_-]?key|key|credentials?|csrf[_-]?token|xsrf[_-]?token)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi,
    '$1"[redacted]"',
  );

  // Upper-case environment variables such as GITHUB_TOKEN=... or MY_API_KEY=...
  text = text.replace(
    /\b([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|COOKIE|SESSION)[A-Z0-9_]*\s*[:=]\s*)(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s,;]+)/g,
    `$1${REDACTED}`,
  );

  // Lower-case key=value / key: value secrets.
  text = text.replace(
    /\b((?:api[_-]?key|apikey|x-api-key|access[_-]?key|secret[_-]?key|private[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|session[_-]?id|sessionid|session[_-]?token|session[_-]?key|csrf[_-]?token|xsrf[_-]?token|session|authorization|password|passwd|pwd|cookies?|token|secret|credentials?|key)\s*[:=]\s*)(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s,;]+)/gi,
    `$1${REDACTED}`,
  );

  // Long opaque values (hex, base64, mixed tokens). Plain lowercase words stay readable.
  text = text.replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, (match) =>
    /^[a-z]+$/.test(match) ? match : REDACTED,
  );

  return text;
}

export function buildDebugReport(snapshot = {}) {
  const source = snapshot && typeof snapshot === "object" ? snapshot : {};
  const app = source.app || {};
  const update = source.update || {};
  const appData = source.appData || {};
  const engines = source.engines || {};
  const openscad = engines.openscad || {};
  const pptx = engines.pptxgenjs || {};
  const backend = source.backend || {};
  const providers = Array.isArray(source.providers) ? source.providers : [];

  const version = String(app.version || "unknown").replace(/^v/i, "");
  const latency = Number(backend.latencyMs);
  const latencyText = Number.isFinite(latency) && latency > 0 ? `${Math.round(latency)} ms` : "not measured";
  const updateLabel = oneLine(update.statusLabel || diagnosticStatusLabel(update.status), 60);
  const updateDetail = oneLine(update.detail || "", 200);
  const appDataText = appData.available === false
    ? "unavailable"
    : `${formatDiagnosticBytes(appData.totalBytes)} · ${Math.max(0, Number(appData.fileCount) || 0)} files · ${Math.max(0, Number(appData.folderCount) || 0)} folders`;
  const appDataDetail = oneLine(appData.detail || "", 160);
  const backendMode = oneLine(backend.modeLabel || diagnosticStatusLabel(backend.mode), 40);
  const backendVersion = oneLine(backend.version || "", 40);
  const openscadLabel = oneLine(openscad.statusLabel || diagnosticStatusLabel(openscad.status), 60);
  const openscadDetail = oneLine(openscad.detail || "", 200);
  const pptxLabel = oneLine(pptx.statusLabel || diagnosticStatusLabel(pptx.status), 60);
  const pptxDetail = oneLine(pptx.detail || "", 200);

  const lines = [
    "Proxima Desktop - Redacted Debug Report",
    `Generated: ${oneLine(source.generatedAt || new Date().toISOString(), 60)}`,
    `App version: v${oneLine(version, 32)}`,
    `Runtime: ${oneLine(app.runtime || "unknown", 40)} · Platform: ${oneLine(app.platform || "unknown", 60)}`,
    "",
    "Health checks:",
    `- App version & update check: ${updateLabel}${updateDetail ? ` (${updateDetail})` : ""}`,
    `- Local AppData disk usage: ${appDataText}${appDataDetail ? ` · ${appDataDetail}` : ""}`,
    `- OpenSCAD WASM engine: ${openscadLabel}${openscadDetail ? ` · ${openscadDetail}` : ""}`,
    `- PptxGenJS: ${pptxLabel}${pptxDetail ? ` · ${pptxDetail}` : ""}`,
    `- Backend connection: ${backendMode} · latency ${latencyText}${backendVersion ? ` · backend v${backendVersion}` : ""}`,
    "- Local AI sessions:",
  ];

  if (providers.length) {
    providers.forEach((item) => {
      const provider = item && typeof item === "object" ? item : {};
      const label = oneLine(provider.label || provider.key || "Provider", 60);
      const state = oneLine(provider.statusLabel || diagnosticStatusLabel(provider.status), 60);
      lines.push(`  - ${label}: ${state}`);
    });
  } else {
    lines.push("  - none");
  }

  lines.push("");
  lines.push("Secrets, cookies, tokens, URLs, and personal paths were stripped from this report.");

  return redactDiagnosticText(`${lines.join("\n")}\n`);
}

export default { REDACTED, buildDebugReport, diagnosticStatusLabel, formatDiagnosticBytes, redactDiagnosticText };
