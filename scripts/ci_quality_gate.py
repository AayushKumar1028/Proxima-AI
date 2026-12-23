#!/usr/bin/env python3
"""Fast CI quality gate checks for Proxima.

Uses only the Python standard library so the gate has no install step.

Checks:
  config     Validate desktop/src-tauri/tauri.conf.json (JSON, updater
             artifacts enabled, no private keys, no placeholder values).
  artifacts  Fail when tracked files look like committed secrets or local
             artifacts (.env, *.key, browser_profile/, *.db).
  all        Run both checks (default).
"""
from __future__ import annotations

import argparse
import base64
import binascii
import json
import re
import subprocess
import sys
from pathlib import Path, PurePosixPath

CONFIG_RELATIVE = Path("desktop") / "src-tauri" / "tauri.conf.json"

PLACEHOLDER_PATTERNS = (
    re.compile(r"REPLACE(?:[_-]?WITH|[_-]ME)", re.IGNORECASE),
    re.compile(r"\bYOUR[_-][A-Z0-9_-]+", re.IGNORECASE),
    re.compile(r"CHANGE[_-]?ME", re.IGNORECASE),
    re.compile(r"\bPLACEHOLDER\b", re.IGNORECASE),
    re.compile(r"\bTODO\b", re.IGNORECASE),
    re.compile(r"\bTBD\b", re.IGNORECASE),
    re.compile(r"\b(?:INSERT|PUT|ADD)[_-](?:YOUR|PUBLIC|PRIVATE|KEY|TOKEN|SECRET)", re.IGNORECASE),
    re.compile(r"<[A-Za-z][A-Za-z0-9 _.-]*>"),
)

PRIVATE_KEY_PATTERNS = (
    re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----"),
    re.compile(r"-----BEGIN [A-Z0-9 ]*SECRET KEY-----"),
    # Base64 prefix of a Tauri/minisign encrypted secret key file.
    re.compile(r"dW50cnVzdGVkIGNvbW1lbnQ6IHJzaWduIGVuY3J5cHRlZCBzZWNyZXQga2V5"),
    re.compile(r"TAURI_SIGNING_PRIVATE_KEY\s*[\"']?\s*[:=]\s*\S+"),
)

PRIVATE_KEY_FIELDS = {
    "privatekey",
    "privkey",
    "signingkey",
    "secretkey",
    "password",
    "passwd",
    "passphrase",
    "apikey",
    "accesstoken",
    "authtoken",
    "refreshtoken",
    "clientsecret",
    "secret",
    "token",
    "credential",
    "credentials",
}

ARTIFACT_ALLOWLIST = {".env.example"}

# Generated example key checked in so the public config stays valid. The matching
# private key was discarded; replace this with the production
# proxima-updater.key.pub before the first signed release.
EXAMPLE_UPDATER_PUBKEY = (
    "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IENCNEZDNDEwQ0UyNTBBQTYK"
    "UldTbUNpWE9FTVJQeTY4NGIrdFVwYXcvMTdTN1h0MzhqakRsSURCUzNGK0h0MGtlZG1TM0FxY08K"
)


def _pubkey_format_error(pubkey: str) -> str | None:
    """Tauri expects base64-encoded minisign public key text."""
    try:
        decoded = base64.b64decode(pubkey.strip(), validate=True)
    except (binascii.Error, ValueError):
        return "plugins.updater.pubkey must be base64-encoded minisign public key text"
    text = decoded.decode("utf-8", "replace")
    if "untrusted comment:" not in text or "minisign public key" not in text:
        return "plugins.updater.pubkey must decode to a minisign public key"
    return None


def _path_label(parts: tuple[str, ...]) -> str:
    return ".".join(parts) if parts else "(root)"


def _normalized_key(key: str) -> str:
    return re.sub(r"[^a-z0-9]", "", key.lower())


def _first_placeholder(text: str) -> str | None:
    for pattern in PLACEHOLDER_PATTERNS:
        match = pattern.search(text)
        if match:
            return match.group(0)
    return None


def _is_private_key_field(key: str) -> bool:
    normalized = _normalized_key(key)
    if normalized in PRIVATE_KEY_FIELDS:
        return True
    return any(token in normalized for token in ("privatekey", "privkey", "signingkey", "secretkey"))


def _inspect_config_node(value, path: tuple[str, ...], errors: list[str]) -> None:
    if isinstance(value, dict):
        for key, child in value.items():
            key_text = str(key)
            key_path = path + (key_text,)
            if _is_private_key_field(key_text):
                errors.append(f"{_path_label(key_path)}: private key or secret field is not allowed")
            key_placeholder = _first_placeholder(key_text)
            if key_placeholder:
                errors.append(f"{_path_label(key_path)}: placeholder-like field name {key_placeholder!r}")
            _inspect_config_node(child, key_path, errors)
    elif isinstance(value, list):
        for index, child in enumerate(value):
            _inspect_config_node(child, path + (str(index),), errors)
    elif isinstance(value, str):
        placeholder = _first_placeholder(value)
        if placeholder:
            errors.append(f"{_path_label(path)}: placeholder value {placeholder!r} is not allowed")


def validate_tauri_config(config_path: Path) -> list[str]:
    """Return a list of config errors (empty means the config passed)."""
    if not config_path.is_file():
        return [f"{config_path} does not exist"]

    raw = config_path.read_text(encoding="utf-8")
    try:
        config = json.loads(raw)
    except json.JSONDecodeError as exc:
        return [f"{config_path.name} does not parse as JSON: {exc}"]

    if not isinstance(config, dict):
        return [f"{config_path.name} must contain a JSON object at the root"]

    errors: list[str] = []

    bundle = config.get("bundle")
    if not isinstance(bundle, dict) or bundle.get("createUpdaterArtifacts") is not True:
        errors.append("bundle.createUpdaterArtifacts must be true")

    plugins = config.get("plugins")
    updater = plugins.get("updater") if isinstance(plugins, dict) else None
    if not isinstance(updater, dict):
        errors.append("plugins.updater is missing")
    else:
        pubkey = updater.get("pubkey")
        if not isinstance(pubkey, str) or not pubkey.strip():
            errors.append("plugins.updater.pubkey must be a non-empty public key string")
        else:
            pubkey_error = _pubkey_format_error(pubkey)
            if pubkey_error:
                errors.append(pubkey_error)
        if "dangerousInsecureTransportProtocol" in updater:
            errors.append("plugins.updater.dangerousInsecureTransportProtocol must not be enabled")

    for pattern in PRIVATE_KEY_PATTERNS:
        match = pattern.search(raw)
        if match:
            errors.append(f"private key material detected ({match.group(0)[:32]})")

    _inspect_config_node(config, (), errors)

    # De-duplicate while keeping order: one bad value can trip both the raw
    # private-key scan and the recursive field scan.
    return list(dict.fromkeys(errors))


def _artifact_violation(path: str) -> str | None:
    normalized = str(path).replace("\\", "/").strip("/")
    if not normalized:
        return None
    pure = PurePosixPath(normalized)
    parts = [part for part in pure.parts if part not in ("", ".")]
    name = pure.name
    lower_name = name.lower()

    if "browser_profile" in parts[:-1] or (parts and parts[0] == "browser_profile"):
        return "browser_profile/ directory"
    if name == ".env" or (name.startswith(".env.") and name not in ARTIFACT_ALLOWLIST):
        return ".env file"
    if lower_name.endswith(".key"):
        return "*.key file"
    if lower_name.endswith(".db") or lower_name.endswith((".db-wal", ".db-shm")):
        return "*.db file"
    if lower_name.endswith((".sqlite", ".sqlite3")):
        return "SQLite database file"
    return None


def find_artifact_violations(paths: list[str]) -> list[tuple[str, str]]:
    """Return (path, reason) pairs for tracked paths that must not be committed."""
    violations: list[tuple[str, str]] = []
    for raw_path in paths:
        path = str(raw_path)
        reason = _artifact_violation(path)
        if reason:
            violations.append((path, reason))
    return violations


def git_tracked_files(root: Path) -> list[str]:
    proc = subprocess.run(
        ["git", "-C", str(root), "ls-files", "-z"],
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        detail = proc.stderr.decode("utf-8", "replace").strip() or "git ls-files failed"
        raise RuntimeError(f"could not list tracked files: {detail}")
    return [item for item in proc.stdout.decode("utf-8", "replace").split("\0") if item]


def run_config_check(root: Path) -> bool:
    config_path = root / CONFIG_RELATIVE
    errors = validate_tauri_config(config_path)
    if errors:
        for error in errors:
            print(f"FAIL [config] {error}")
        return False
    print(
        f"OK [config] {CONFIG_RELATIVE.as_posix()} parses, createUpdaterArtifacts is true, "
        "and no private keys or placeholder values were found."
    )
    try:
        config = json.loads(config_path.read_text(encoding="utf-8"))
        pubkey = config["plugins"]["updater"]["pubkey"]
    except (OSError, ValueError, KeyError, TypeError):
        pubkey = ""
    if isinstance(pubkey, str) and pubkey.strip() == EXAMPLE_UPDATER_PUBKEY:
        print(
            "WARN [config] plugins.updater.pubkey is the generated example public key; "
            "replace it with the production proxima-updater.key.pub before signing a release."
        )
    return True


def run_artifact_check(root: Path) -> bool:
    try:
        tracked = git_tracked_files(root)
    except RuntimeError as exc:
        print(f"FAIL [artifacts] {exc}")
        return False
    violations = find_artifact_violations(tracked)
    if violations:
        for path, reason in violations:
            print(f"FAIL [artifacts] tracked {path} looks like a committed {reason}")
        return False
    print(
        f"OK [artifacts] scanned {len(tracked)} tracked files; no .env, *.key, "
        "browser_profile/, or *.db artifacts are committed."
    )
    return True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Proxima CI quality gate checks")
    parser.add_argument(
        "check",
        nargs="?",
        choices=("all", "config", "artifacts"),
        default="all",
        help="which check to run (default: all)",
    )
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parents[1],
        help="repository root (default: parent of scripts/)",
    )
    args = parser.parse_args(argv)
    root = args.root.resolve()
    passed = True
    if args.check in ("all", "config"):
        passed = run_config_check(root) and passed
    if args.check in ("all", "artifacts"):
        passed = run_artifact_check(root) and passed
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
