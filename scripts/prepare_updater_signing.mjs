#!/usr/bin/env node
// Normalize TAURI_SIGNING_PRIVATE_KEY for tauri build / tauri-action.
//
// Tauri decodes TAURI_SIGNING_PRIVATE_KEY as base64 of the minisign private key
// text. GitHub secrets often contain raw minisign text, line-wrapped base64,
// escaped newlines, double-encoded base64, or base64 without its trailing "=".
// This script converts those forms to the single-line base64 key Tauri expects
// and exports it through GITHUB_ENV. It never prints the key.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const COMMENT_PREFIX = "untrusted comment:";
const DEFAULT_SECRET_COMMENT = "untrusted comment: rsign encrypted secret key";
const MIN_SECRET_BLOB_BYTES = 80;

function keyError(detail) {
  return new Error(
    `TAURI_SIGNING_PRIVATE_KEY ${detail} Paste the full contents of proxima-updater.key (or its base64 form) into the TAURI_SIGNING_PRIVATE_KEY GitHub Actions secret.`,
  );
}

function padAndValidateBase64(input, label) {
  let compact = String(input).replace(/\s+/g, "");
  if (/^[A-Za-z0-9_-]+={0,2}$/.test(compact) && /[-_]/.test(compact)) {
    compact = compact.replace(/-/g, "+").replace(/_/g, "/");
  }
  if (!compact || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw keyError(`${label} is not valid base64.`);
  }
  const withoutPadding = compact.replace(/=+$/, "");
  if (withoutPadding.length % 4 === 1) {
    throw keyError(`${label} has an invalid base64 length.`);
  }
  const padded = withoutPadding + "=".repeat((4 - (withoutPadding.length % 4)) % 4);
  const bytes = Buffer.from(padded, "base64");
  if (bytes.length === 0 || bytes.toString("base64") !== padded) {
    throw keyError(`${label} is not valid base64.`);
  }
  return { padded, bytes };
}

function isSecretKeyBlob(bytes) {
  return bytes.length >= MIN_SECRET_BLOB_BYTES && bytes.subarray(0, 2).toString("latin1") === "Ed";
}

function normalizeRawSecretKeyText(input) {
  const text = String(input).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2 || !lines[0].startsWith(COMMENT_PREFIX)) {
    throw keyError("does not contain a minisign private key.");
  }
  const comment = lines[0];
  if (/public key/i.test(comment) || !/secret key/i.test(comment)) {
    throw keyError("contains a public key or an unsupported key comment. Use the private key, not the .pub file.");
  }
  const { padded, bytes } = padAndValidateBase64(lines.slice(1).join(""), "private key body");
  if (!isSecretKeyBlob(bytes)) {
    throw keyError("does not contain a valid minisign private key body.");
  }
  return `${comment}\n${padded}\n`;
}

function encodeRawSecret(input) {
  return Buffer.from(normalizeRawSecretKeyText(input), "utf8").toString("base64");
}

export function extractSigningKeyId(rawKeyText) {
  const lines = String(rawKeyText)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return null;
  }
  let bytes;
  try {
    bytes = padAndValidateBase64(lines.slice(1).join(""), "key body").bytes;
  } catch {
    return null;
  }
  if (bytes.length < 10 || bytes.subarray(0, 2).toString("latin1") !== "Ed") {
    return null;
  }
  return Buffer.from(bytes.subarray(2, 10)).reverse().toString("hex").toUpperCase();
}

export function compareSigningKeyToPubkey(normalizedSecret, configPath) {
  let privateKeyId = null;
  let publicKeyId = null;
  try {
    const rawSecretText = Buffer.from(normalizedSecret, "base64").toString("utf8");
    privateKeyId = extractSigningKeyId(rawSecretText);
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const pubkey = config?.plugins?.updater?.pubkey;
    if (typeof pubkey === "string") {
      publicKeyId = extractSigningKeyId(Buffer.from(pubkey, "base64").toString("utf8"));
    }
  } catch {
    return null;
  }
  if (!privateKeyId || !publicKeyId) {
    return null;
  }
  return { matches: privateKeyId === publicKeyId, privateKeyId, publicKeyId };
}

export function normalizeUpdaterSigningKey(raw) {
  if (typeof raw !== "string") {
    throw keyError("is not set.");
  }
  let value = raw.replace(/^\uFEFF/, "").trim();
  if (!value) {
    throw keyError("is empty.");
  }

  // A local path is allowed for manual builds. In GitHub Actions the value is
  // the key content, which normally does not match an existing path.
  if (!value.includes("\n")) {
    try {
      if (fs.existsSync(value) && fs.statSync(value).isFile()) {
        value = fs.readFileSync(value, "utf8").replace(/^\uFEFF/, "").trim();
        if (!value) {
          throw keyError("points to an empty key file.");
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("TAURI_SIGNING_PRIVATE_KEY ")) {
        throw error;
      }
    }
  }

  // Secrets copied from JSON, logs, or terminals sometimes contain literal \n.
  if (value.includes("\\n")) {
    const unescaped = value.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n");
    value = unescaped.trim().startsWith(COMMENT_PREFIX) ? unescaped.trim() : unescaped.replace(/\s+/g, "");
  }

  // Raw two-line minisign private key text.
  if (value.startsWith(COMMENT_PREFIX)) {
    return encodeRawSecret(value);
  }

  // Normally the secret is already base64 of the minisign private key text.
  const first = padAndValidateBase64(value, "value");
  const decodedText = first.bytes.toString("utf8").replace(/^\uFEFF/, "").trim();
  if (decodedText.startsWith(COMMENT_PREFIX)) {
    return encodeRawSecret(decodedText);
  }

  // Double-encoded base64, or a bare base64 key body without the comment line.
  let nested = null;
  try {
    nested = padAndValidateBase64(decodedText, "nested key");
  } catch {
    nested = null;
  }
  if (nested) {
    const nestedText = nested.bytes.toString("utf8").replace(/^\uFEFF/, "").trim();
    if (nestedText.startsWith(COMMENT_PREFIX)) {
      return encodeRawSecret(nestedText);
    }
    if (isSecretKeyBlob(nested.bytes)) {
      return Buffer.from(`${DEFAULT_SECRET_COMMENT}\n${nested.padded}\n`, "utf8").toString("base64");
    }
  }

  // Raw base64 at the outer layer that decodes directly to the key blob.
  if (isSecretKeyBlob(first.bytes)) {
    return Buffer.from(`${DEFAULT_SECRET_COMMENT}\n${first.bytes.toString("base64")}\n`, "utf8").toString("base64");
  }

  throw keyError("does not decode to a minisign private key. Use the private key, not the .pub file or password.");
}

export function prepareUpdaterSigning(env = process.env) {
  const normalized = normalizeUpdaterSigningKey(env.TAURI_SIGNING_PRIVATE_KEY ?? "");
  if (env.GITHUB_ENV) {
    fs.appendFileSync(env.GITHUB_ENV, `TAURI_SIGNING_PRIVATE_KEY=${normalized}\n`, "utf8");
  }
  return normalized;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
const isMain =
  invokedPath !== "" &&
  path.normalize(fileURLToPath(import.meta.url)).toLowerCase() === path.normalize(invokedPath).toLowerCase();

const DEFAULT_CONFIG_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "desktop",
  "src-tauri",
  "tauri.conf.json",
);

if (isMain) {
  try {
    const normalized = prepareUpdaterSigning();
    const keyCheck = compareSigningKeyToPubkey(normalized, process.env.PROXIMA_TAURI_CONFIG || DEFAULT_CONFIG_PATH);
    if (keyCheck && !keyCheck.matches) {
      console.warn(
        `WARN [updater-signing] private key id ${keyCheck.privateKeyId} does not match plugins.updater.pubkey id ${keyCheck.publicKeyId}. ` +
          "Installed apps reject updates signed with a different key. Update plugins.updater.pubkey with the matching public key.",
      );
    }
    console.log("OK [updater-signing] TAURI_SIGNING_PRIVATE_KEY is normalized for Tauri.");
  } catch (error) {
    console.error(`FAIL [updater-signing] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
