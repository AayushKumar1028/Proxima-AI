"""Local Backup & Restore: Web Crypto core tests plus desktop UI contract."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
DESKTOP = ROOT / "desktop"


def _node_ready() -> bool:
    return bool(shutil.which("node"))


@pytest.mark.skipif(not _node_ready(), reason="Node is needed to run the encrypted backup unit tests")
def test_local_backup_crypto_and_restore_plan_unit_tests():
    proc = subprocess.run(
        ["node", "--test", "tests/local-backup.test.mjs"],
        cwd=DESKTOP,
        capture_output=True,
        text=True,
        timeout=120,
    )
    output = (proc.stdout or "") + "\n" + (proc.stderr or "")
    assert proc.returncode == 0, output
    assert "fail 0" in output
    assert "tests " in output and "pass " in output


def test_desktop_data_privacy_tab_and_backup_controls_exist():
    html = (DESKTOP / "index.html").read_text(encoding="utf-8")
    assert 'id="settings-tab-privacy"' in html
    assert 'data-settings-tab="privacy"' in html
    assert "Data &amp; Privacy" in html
    assert 'id="settings-pane-privacy"' in html
    for token in (
        "Local Backup &amp; Restore",
        'id="backup-export-passphrase"',
        'id="backup-export-confirm"',
        'id="backup-include-sensitive"',
        'id="backup-export-btn"',
        'id="backup-restore-file"',
        'accept=".proxima"',
        'id="backup-restore-choose"',
        'id="backup-restore-passphrase"',
        'id="backup-mode-merge"',
        'id="backup-mode-replace"',
        'id="backup-restore-btn"',
        'name="backup-restore-mode"',
        'id="backup-status"',
        "Export Encrypted Backup",
        "Verify &amp; Restore",
        "Conflict handling",
        "Include sensitive local items",
        "PBKDF2-SHA-256",
        "AES-256-GCM",
        "Web Crypto",
        "AppData",
        "Raw AI session cookies",
        "Backend API keys",
        "MCP config",
    ):
        assert token in html, token
    # The warning checkbox is unchecked by default and Merge is the default mode.
    checkbox = html[html.index('id="backup-include-sensitive"') - 120 : html.index('id="backup-include-sensitive"') + 200]
    assert "checked" not in checkbox
    merge = html[html.index('id="backup-mode-merge"') - 120 : html.index('id="backup-mode-merge"') + 160]
    replace = html[html.index('id="backup-mode-replace"') - 120 : html.index('id="backup-mode-replace"') + 160]
    assert "checked" in merge
    assert "checked" not in replace


def test_desktop_backup_wiring_verifies_before_writing_and_gates_sensitive_files():
    main = (DESKTOP / "src" / "main.js").read_text(encoding="utf-8")
    backup = (DESKTOP / "src" / "backup.js").read_text(encoding="utf-8")
    styles = (DESKTOP / "src" / "styles.css").read_text(encoding="utf-8")
    package = json.loads((DESKTOP / "package.json").read_text(encoding="utf-8"))

    for token in (
        'from "./backup.js"',
        'targets = new Set(["desktop", "providers", "routing", "onboarding", "skills", "prompts", "privacy", "about"])',
        'settingsPanePrivacy: "settings-pane-privacy"',
        "function initBackupRestore()",
        "function exportEncryptedBackup()",
        "function restoreEncryptedBackup()",
        "function showBackupRestoreNotice()",
        "initBackupRestore();",
        "showBackupRestoreNotice();",
        "createBackupArchive(payload, passphrase)",
        "readBackupArchive(text, passphrase)",
        "planRestore({ mode, archive, current })",
        "await applyRestorePlan(plan)",
        "function replacePlanPreview(plan)",
        "function resetReplaceConfirmation()",
        "Confirm Replace",
        "backupReplaceConfirmation !== confirmationToken",
        "async function rollbackRestorePlan(plan, current)",
        "await rollbackRestorePlan(plan, current)",
        "The previous local state was put back.",
        "await appDataWriteText(write.path, write.content)",
        "await appDataRemove(removal.path, Boolean(removal.recursive))",
        "sessionStorage.setItem(BACKUP_NOTICE_KEY, notice)",
        "window.location.reload()",
    ):
        assert token in main, token
    assert 'if (includeSensitive) paths.push(BACKUP_FILES.mcp);' in main
    # Sensitive MCP is only read when the warning checkbox is checked.
    assert 'const includeSensitive = Boolean(dom.backupIncludeSensitive && dom.backupIncludeSensitive.checked);' in main
    # Raw sign-in session files and cookies are never in the managed file list.
    assert "proxima/sessions" not in main
    assert "sessions" not in backup.lower().replace("sessionstorage", "")
    # Restore must decrypt and verify, then plan, then write.
    start = main.index("async function restoreEncryptedBackup()")
    end = main.index("function initBackupRestore()", start)
    body = main[start:end]
    assert body.index("await readBackupArchive(text, passphrase)") < body.index("planRestore({ mode, archive, current })") < body.index("await applyRestorePlan(plan)")
    assert "collectRestoreCurrent()" in body[body.index("planRestore(") - 300 : body.index("planRestore(")]

    assert "export const PBKDF2_ITERATIONS = 600000;" in backup
    assert 'cipher: "AES-256-GCM"' in backup
    assert 'name: "PBKDF2"' in backup
    assert 'hash: "SHA-256"' in backup
    assert "ciphertextSha256" in backup and "plaintextSha256" in backup
    assert "includesSensitive" in backup
    assert "proxima.desktop.backendUrl" in backup
    assert "openai" not in backup.lower()
    assert "API keys stored on the host" in (DESKTOP / "index.html").read_text(encoding="utf-8")

    assert ".backup-card" in styles
    assert ".backup-mode" in styles
    assert ".backup-warning" in styles
    assert "node --check src/backup.js" in package["scripts"]["check:js"]
    assert package["scripts"]["test:backup"] == "node --test tests/local-backup.test.mjs"


def test_backup_module_has_no_network_or_session_storage_access():
    backup = (DESKTOP / "src" / "backup.js").read_text(encoding="utf-8")
    for forbidden in ("fetch(", "XMLHttpRequest", "localStorage", "sessionStorage", "document.cookie", "proxima/sessions"):
        assert forbidden not in backup, forbidden
    assert "Web Crypto" in backup
