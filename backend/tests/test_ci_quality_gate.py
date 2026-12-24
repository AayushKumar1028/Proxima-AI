"""CI Quality Gate contract: workflow, Tauri config guard, and artifact scan."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"
CONFIG_PATH = ROOT / "desktop" / "src-tauri" / "tauri.conf.json"
WORKFLOW_PATH = ROOT / ".github" / "workflows" / "ci.yml"
CONTRIBUTING_PATH = ROOT / "CONTRIBUTING.md"

if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import ci_quality_gate as gate  # noqa: E402


def _load_config() -> dict:
    return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))


def _write_config(tmp_path: Path, data) -> Path:
    config_dir = tmp_path / "desktop" / "src-tauri"
    config_dir.mkdir(parents=True, exist_ok=True)
    path = config_dir / "tauri.conf.json"
    if isinstance(data, str):
        path.write_text(data, encoding="utf-8")
    else:
        path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return path


def test_ci_quality_gate_workflow_contract():
    yaml = pytest.importorskip("yaml")
    assert WORKFLOW_PATH.is_file(), "missing .github/workflows/ci.yml"
    text = WORKFLOW_PATH.read_text(encoding="utf-8")
    workflow = yaml.safe_load(text)
    assert workflow["name"] == "CI Quality Gate"
    assert workflow["permissions"] == {"contents": "read"}
    assert "cancel-in-progress: true" in text

    triggers = workflow.get("on", workflow.get(True))
    assert triggers["push"]["branches"] == ["main"]
    assert triggers["pull_request"]["branches"] == ["main"]
    assert "tags" not in triggers["push"]

    jobs = workflow["jobs"]
    job_runs: dict[str, list[str]] = {}
    job_names: dict[str, list[str]] = {}
    for job_id, job in jobs.items():
        steps = job.get("steps", [])
        job_runs[job_id] = "\n".join(str(step.get("run", "")) for step in steps)
        job_names[job_id] = "\n".join(str(step.get("name", "")) for step in steps)
        assert job.get("runs-on") == "ubuntu-latest"

    backend_id = next(job_id for job_id, run in job_runs.items() if "pytest backend/tests" in run)
    assert "python -m pytest backend/tests" in job_runs[backend_id]
    assert "backend/requirements-dev.txt" in job_runs[backend_id]
    assert "npm ci" in job_runs[backend_id], "backend job must install Node deps for Node-backed pytest checks"
    backend_step_uses = [
        str(step.get("uses", "")) for step in jobs[backend_id].get("steps", [])
    ]
    assert any(use.startswith("actions/setup-node@") for use in backend_step_uses), backend_step_uses

    frontend_id = next(job_id for job_id, run in job_runs.items() if "npm run build" in run)
    frontend_runs = job_runs[frontend_id]
    for marker in (
        "node --check web/sw.js",
        "npm run check:js",
        "npm ci",
        "npm run build",
    ):
        assert marker in frontend_runs, marker
    package = json.loads((ROOT / "desktop" / "package.json").read_text(encoding="utf-8"))
    check_js = package["scripts"]["check:js"]
    for source in (
        "src/main.js",
        "src/quick.js",
        "src/diagnostics.js",
        "src/workers/openscad-worker.js",
    ):
        assert f"node --check {source}" in check_js, source

    quality_id = next(job_id for job_id, run in job_runs.items() if "ci_quality_gate.py config" in run)
    assert "python scripts/ci_quality_gate.py config" in job_runs[quality_id]
    assert "python scripts/ci_quality_gate.py artifacts" in job_runs[quality_id]
    quality_names = job_names[quality_id]
    for marker in (
        "desktop/src-tauri/tauri.conf.json",
        "createUpdaterArtifacts",
        "private keys",
        "placeholders",
        ".env",
        "*.key",
        "browser_profile/",
        "*.db",
    ):
        assert marker in quality_names, marker
    assert "secrets." not in text
    script_text = (SCRIPTS / "ci_quality_gate.py").read_text(encoding="utf-8")
    assert "def validate_tauri_config" in script_text
    assert "def find_artifact_violations" in script_text


def test_tauri_config_passes_and_requires_updater_artifacts(tmp_path):
    assert gate.validate_tauri_config(CONFIG_PATH) == []
    config = _load_config()
    assert config["bundle"]["createUpdaterArtifacts"] is True

    disabled = _load_config()
    disabled["bundle"]["createUpdaterArtifacts"] = False
    errors = gate.validate_tauri_config(_write_config(tmp_path / "disabled", disabled))
    assert any("createUpdaterArtifacts" in error for error in errors), errors

    missing = _load_config()
    del missing["bundle"]["createUpdaterArtifacts"]
    errors = gate.validate_tauri_config(_write_config(tmp_path / "missing", missing))
    assert any("createUpdaterArtifacts" in error for error in errors), errors


def test_tauri_config_rejects_invalid_json_private_keys_and_placeholders(tmp_path):
    errors = gate.validate_tauri_config(_write_config(tmp_path / "invalid", "{ not valid json"))
    assert errors and "parse" in errors[0]

    pem = _load_config()
    pem["plugins"]["updater"]["pubkey"] = "-----BEGIN PRIVATE KEY-----\nMIIEexample\n-----END PRIVATE KEY-----"
    errors = gate.validate_tauri_config(_write_config(tmp_path / "pem", pem))
    assert any("private key" in error.lower() for error in errors), errors

    tauri_private = _load_config()
    tauri_private["plugins"]["updater"]["privateKey"] = (
        "dW50cnVzdGVkIGNvbW1lbnQ6IHJzaWduIGVuY3J5cHRlZCBzZWNyZXQga2V5"
    )
    errors = gate.validate_tauri_config(_write_config(tmp_path / "tauri-private", tauri_private))
    assert any("private key" in error.lower() or "secret field" in error.lower() for error in errors), errors

    placeholder = _load_config()
    placeholder["plugins"]["updater"]["pubkey"] = "REPLACE_WITH_PUBLIC_KEY_FROM_TAURI_SIGNER_GENERATE"
    errors = gate.validate_tauri_config(_write_config(tmp_path / "placeholder-key", placeholder))
    assert errors and any("placeholder" in error.lower() for error in errors), errors

    placeholder_field = _load_config()
    placeholder_field["productName"] = "YOUR_APP_NAME"
    errors = gate.validate_tauri_config(_write_config(tmp_path / "placeholder-name", placeholder_field))
    assert errors and any("placeholder" in error.lower() for error in errors), errors

    empty_pubkey = _load_config()
    empty_pubkey["plugins"]["updater"]["pubkey"] = ""
    errors = gate.validate_tauri_config(_write_config(tmp_path / "empty-pubkey", empty_pubkey))
    assert any("pubkey" in error for error in errors), errors

    for label, bad_key in (("short", "abc"), ("not-minisign", "dGVzdA==")):
        invalid_pubkey = _load_config()
        invalid_pubkey["plugins"]["updater"]["pubkey"] = bad_key
        errors = gate.validate_tauri_config(_write_config(tmp_path / label, invalid_pubkey))
        assert any("pubkey" in error for error in errors), (label, errors)


def test_artifact_scan_matches_secret_patterns_and_allows_env_example():
    allowed = [
        "backend/.env.example",
        "README.md",
        "web/sw.js",
        "desktop/src/main.js",
        "backend/MEMORY.example.md",
    ]
    assert gate.find_artifact_violations(allowed) == []

    blocked = {
        ".env": ".env file",
        "backend/.env": ".env file",
        "backend/.env.local": ".env file",
        "desktop/.env.production": ".env file",
        "certs/release.key": "*.key file",
        "desktop/Proxima.KEY": "*.key file",
        "browser_profile/Default/Cookies": "browser_profile/ directory",
        "nested/browser_profile/Login Data": "browser_profile/ directory",
        "backend/proxima_history.db": "*.db file",
        "data/App.DB": "*.db file",
        "backend/proxima_history.db-wal": "*.db file",
    }
    violations = dict(gate.find_artifact_violations(list(blocked)))
    assert violations == blocked


@pytest.mark.skipif(shutil.which("git") is None, reason="git is needed for tracked-file scans")
def test_cli_config_and_artifacts_in_temp_git_repo(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
    config = _write_config(repo, _load_config())
    (repo / "README.md").write_text("# QA\n", encoding="utf-8")
    (repo / ".env").write_text("SECRET=1\n", encoding="utf-8")
    subprocess.run(["git", "add", "-f", ".env", "README.md"], cwd=repo, check=True)

    script = SCRIPTS / "ci_quality_gate.py"
    config_proc = subprocess.run(
        [sys.executable, str(script), "config", "--root", str(repo)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert config_proc.returncode == 0, config_proc.stdout + config_proc.stderr
    assert "OK [config]" in config_proc.stdout
    assert "WARN [config]" in config_proc.stdout
    assert "generated example public key" in config_proc.stdout

    artifact_proc = subprocess.run(
        [sys.executable, str(script), "artifacts", "--root", str(repo)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert artifact_proc.returncode == 1, artifact_proc.stdout
    assert ".env" in artifact_proc.stdout
    assert "FAIL [artifacts]" in artifact_proc.stdout

    subprocess.run(["git", "rm", "--cached", "-q", ".env"], cwd=repo, check=True)
    (repo / ".env.example").write_text("PROXIMA_BACKEND_URL=http://localhost:8000\n", encoding="utf-8")
    subprocess.run(["git", "add", ".env.example"], cwd=repo, check=True)
    clean_proc = subprocess.run(
        [sys.executable, str(script), "artifacts", "--root", str(repo)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert clean_proc.returncode == 0, clean_proc.stdout + clean_proc.stderr
    assert "OK [artifacts]" in clean_proc.stdout

    broken = _load_config()
    broken["plugins"]["updater"]["pubkey"] = "REPLACE_WITH_PUBLIC_KEY_FROM_TAURI_SIGNER_GENERATE"
    config.write_text(json.dumps(broken, indent=2), encoding="utf-8")
    bad_config_proc = subprocess.run(
        [sys.executable, str(script), "config", "--root", str(repo)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert bad_config_proc.returncode == 1, bad_config_proc.stdout
    assert "FAIL [config]" in bad_config_proc.stdout


def test_release_flow_is_documented_and_release_workflow_is_untouched():
    contributing = CONTRIBUTING_PATH.read_text(encoding="utf-8")
    assert 'git tag -a vX.Y.Z -m "Proxima vX.Y.Z" && git push origin vX.Y.Z' in contributing
    assert "CI Quality Gate" in contributing
    assert ".github/workflows/ci.yml" in contributing
    assert ".github/workflows/release.yml" in contributing
    assert "TAURI_SIGNING_PRIVATE_KEY" in contributing
    release = (ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    for marker in (
        '"v*.*.*"',
        "TAURI_SIGNING_PRIVATE_KEY",
        "TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
        "Prepare updater signing key",
        "scripts/prepare_updater_signing.mjs",
        "uploadUpdaterJson: true",
        "updaterJsonPreferNsis: true",
    ):
        assert marker in release, marker
    yaml = pytest.importorskip("yaml")
    release_data = yaml.safe_load(release)
    release_steps = release_data["jobs"]["release"]["steps"]
    prepare_step = next(step for step in release_steps if step.get("name") == "Prepare updater signing key")
    build_step = next(step for step in release_steps if step.get("name") == "Build Tauri app and update GitHub Release")
    assert prepare_step["env"]["TAURI_SIGNING_PRIVATE_KEY"] == "${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}"
    assert build_step["env"]["TAURI_SIGNING_PRIVATE_KEY"] == "${{ env.TAURI_SIGNING_PRIVATE_KEY }}"
    assert "${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}" not in build_step["env"].values()
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "CI Quality Gate" in readme
    assert "scripts/prepare_updater_signing.mjs" in readme
    assert "git tag -a v1.5.1 -m \"Proxima v1.5.1\" && git push origin v1.5.1" in readme
    signing_script = SCRIPTS / "prepare_updater_signing.mjs"
    assert signing_script.is_file()
    node_proc = subprocess.run(
        ["node", "--test", str(ROOT / "desktop" / "tests" / "updater-signing.test.mjs")],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert node_proc.returncode == 0, node_proc.stderr or node_proc.stdout
