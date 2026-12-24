import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  compareSigningKeyToPubkey,
  normalizeUpdaterSigningKey,
  prepareUpdaterSigning,
} from "../../scripts/prepare_updater_signing.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = path.join(ROOT, "scripts", "prepare_updater_signing.mjs");
// Test key pair from Tauri's own updater_signature tests (empty password).
const PRIVATE_KEY_B64 =
  "dW50cnVzdGVkIGNvbW1lbnQ6IHJzaWduIGVuY3J5cHRlZCBzZWNyZXQga2V5ClJXUlRZMEl5dkpDN09RZm5GeVAzc2RuYlNzWVVJelJRQnNIV2JUcGVMZUplWXZXYXpqUUFBQkFBQUFBQUFBQUFBQUlBQUFBQTZrN2RnWGh5dURxSzZiL1ZQSDdNcktiaHRxczQwMXdQelRHbjRNcGVlY1BLMTBxR2dpa3I3dDE1UTVDRDE4MXR4WlQwa1BQaXdxKy9UU2J2QmVSNXhOQWFDeG1GSVllbUNpTGJQRkhhTnROR3I5RmdUZi90OGtvaGhJS1ZTcjdZU0NyYzhQWlQ5cGM9Cg==";
const RAW_KEY_TEXT = Buffer.from(PRIVATE_KEY_B64, "base64").toString("utf8");
const PUBLIC_KEY_B64 =
  "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IENCNEZDNDEwQ0UyNTBBQTYKUldTbUNpWE9FTVJQeTY4NGIrdFVwYXcvMTdTN1h0MzhqakRsSURCUzNGK0h0MGtlZG1TM0FxY08K";
const RAW_PUBLIC_KEY_TEXT = Buffer.from(PUBLIC_KEY_B64, "base64").toString("utf8");

test("Tauri private keys in canonical base64 form are preserved", () => {
  assert.match(RAW_KEY_TEXT, /^untrusted comment: rsign encrypted secret key\n/);
  assert.equal(normalizeUpdaterSigningKey(PRIVATE_KEY_B64), PRIVATE_KEY_B64);
  assert.equal(normalizeUpdaterSigningKey(`  ${PRIVATE_KEY_B64}\r\n`), PRIVATE_KEY_B64);
});

test("raw minisign private key text is encoded once for Tauri", () => {
  assert.equal(normalizeUpdaterSigningKey(RAW_KEY_TEXT), PRIVATE_KEY_B64);
  assert.equal(normalizeUpdaterSigningKey(RAW_KEY_TEXT.replace(/\n/g, "\r\n")), PRIVATE_KEY_B64);
  assert.equal(normalizeUpdaterSigningKey(RAW_KEY_TEXT.replace(/\n/g, "\\n")), PRIVATE_KEY_B64);
});

test("wrapped base64, missing padding, URL-safe base64, and double encoding are normalized", () => {
  const wrapped = PRIVATE_KEY_B64.match(/.{1,64}/g).join("\n");
  assert.equal(normalizeUpdaterSigningKey(wrapped), PRIVATE_KEY_B64);
  const unpadded = PRIVATE_KEY_B64.replace(/=+$/, "");
  assert.equal(normalizeUpdaterSigningKey(unpadded), PRIVATE_KEY_B64);
  const escapedWrapped = PRIVATE_KEY_B64.match(/.{1,64}/g).join("\\n");
  assert.equal(normalizeUpdaterSigningKey(escapedWrapped), PRIVATE_KEY_B64);
  const urlSafe = PRIVATE_KEY_B64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  assert.equal(normalizeUpdaterSigningKey(urlSafe), PRIVATE_KEY_B64);
  const doubleEncoded = Buffer.from(PRIVATE_KEY_B64, "utf8").toString("base64");
  assert.equal(normalizeUpdaterSigningKey(doubleEncoded), PRIVATE_KEY_B64);
});

test("a bare key body or file path is converted to the Tauri secret", () => {
  const body = RAW_KEY_TEXT.trim().split("\n")[1];
  assert.equal(normalizeUpdaterSigningKey(body), PRIVATE_KEY_B64);
  assert.equal(normalizeUpdaterSigningKey(Buffer.from(body, "utf8").toString("base64")), PRIVATE_KEY_B64);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proxima-key-"));
  try {
    const keyPath = path.join(dir, "proxima-updater.key");
    fs.writeFileSync(keyPath, RAW_KEY_TEXT, "utf8");
    assert.equal(normalizeUpdaterSigningKey(keyPath), PRIVATE_KEY_B64);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("empty values, garbage, and public keys fail with a clear error", () => {
  assert.throws(() => normalizeUpdaterSigningKey(""), /TAURI_SIGNING_PRIVATE_KEY is empty/);
  assert.throws(() => normalizeUpdaterSigningKey("not a private key!"), /not valid base64/);
  assert.throws(() => normalizeUpdaterSigningKey("abcde"), /invalid base64 length/);
  assert.throws(() => normalizeUpdaterSigningKey(RAW_PUBLIC_KEY_TEXT), /public key or an unsupported key comment/);
  assert.throws(() => normalizeUpdaterSigningKey(PUBLIC_KEY_B64), /public key or an unsupported key comment/);
});

test("the signing key id is compared with plugins.updater.pubkey without exposing secrets", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proxima-pubkey-"));
  try {
    const configPath = path.join(dir, "tauri.conf.json");
    const secretBody = Buffer.from(RAW_KEY_TEXT.trim().split("\n")[1], "base64");
    const keyIdBytes = secretBody.subarray(2, 10);
    const keyIdHex = Buffer.from(keyIdBytes).reverse().toString("hex").toUpperCase();
    const publicText = `untrusted comment: minisign public key: ${keyIdHex}\n${Buffer.concat([
      Buffer.from("Ed"),
      keyIdBytes,
      Buffer.alloc(32),
    ]).toString("base64")}\n`;
    const publicB64 = Buffer.from(publicText, "utf8").toString("base64");

    fs.writeFileSync(configPath, JSON.stringify({ plugins: { updater: { pubkey: publicB64 } } }), "utf8");
    const matching = compareSigningKeyToPubkey(PRIVATE_KEY_B64, configPath);
    assert.deepEqual(matching, { matches: true, privateKeyId: keyIdHex, publicKeyId: keyIdHex });

    fs.writeFileSync(configPath, JSON.stringify({ plugins: { updater: { pubkey: PUBLIC_KEY_B64 } } }), "utf8");
    const mismatched = compareSigningKeyToPubkey(PRIVATE_KEY_B64, configPath);
    assert.equal(mismatched.matches, false);
    assert.equal(mismatched.privateKeyId, keyIdHex);
    assert.notEqual(mismatched.publicKeyId, keyIdHex);
    assert.ok(!JSON.stringify(mismatched).includes(PRIVATE_KEY_B64));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("GITHUB_ENV and the CLI receive only the normalized single-line key", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proxima-env-"));
  try {
    const githubEnv = path.join(dir, "github-env");
    fs.writeFileSync(githubEnv, "EXISTING=1\n", "utf8");
    const normalized = prepareUpdaterSigning({
      TAURI_SIGNING_PRIVATE_KEY: RAW_KEY_TEXT,
      GITHUB_ENV: githubEnv,
    });
    assert.equal(normalized, PRIVATE_KEY_B64);
    const lines = fs.readFileSync(githubEnv, "utf8").trimEnd().split("\n");
    assert.deepEqual(lines, ["EXISTING=1", `TAURI_SIGNING_PRIVATE_KEY=${PRIVATE_KEY_B64}`]);

    const cliEnvFile = path.join(dir, "cli-env");
    fs.writeFileSync(cliEnvFile, "", "utf8");
    const result = spawnSync(process.execPath, [SCRIPT], {
      env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: "abcde", GITHUB_ENV: cliEnvFile },
      encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /FAIL \[updater-signing\] TAURI_SIGNING_PRIVATE_KEY value has an invalid base64 length/);
    assert.equal(fs.readFileSync(cliEnvFile, "utf8"), "");
    assert.ok(!result.stderr.includes("abcde="), "must not echo key material");

    const ok = spawnSync(process.execPath, [SCRIPT], {
      env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: PRIVATE_KEY_B64, GITHUB_ENV: cliEnvFile },
      encoding: "utf8",
    });
    assert.equal(ok.status, 0, ok.stderr);
    assert.ok(!ok.stdout.includes(PRIVATE_KEY_B64), "must not print the private key");
    assert.equal(fs.readFileSync(cliEnvFile, "utf8"), `TAURI_SIGNING_PRIVATE_KEY=${PRIVATE_KEY_B64}\n`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
