"""Sandboxed Python runner tests: stdout, errors, timeout, images."""
from __future__ import annotations

import base64
import time

PNG_1X1_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII="


def test_stdout_and_stderr_capture(client):
    code = "import sys\nprint('hello from sandbox')\nprint('careful', file=sys.stderr)\n"
    response = client.post("/api/run-python", json={"code": code})
    assert response.status_code == 200
    data = response.json()
    assert data["stdout"] == "hello from sandbox\n"
    assert data["stderr"] == "careful\n"
    assert data["exit_code"] == 0
    assert data["timed_out"] is False
    assert data["images"] == []
    assert data["duration_ms"] >= 0


def test_error_exit_code_and_traceback(client):
    response = client.post("/api/run-python", json={"code": "raise ValueError('boom')\n"})
    assert response.status_code == 200
    data = response.json()
    assert data["exit_code"] != 0
    assert data["timed_out"] is False
    assert "ValueError: boom" in data["stderr"]
    assert data["stdout"] == ""


def test_timeout_is_enforced(client):
    started = time.monotonic()
    response = client.post("/api/run-python", json={"code": "while True:\n    pass\n", "timeout": 1})
    elapsed = time.monotonic() - started
    assert response.status_code == 200
    data = response.json()
    assert data["timed_out"] is True
    assert elapsed < 5.0


def test_png_extraction_from_working_directory(client):
    code = (
        "import base64\n"
        f"open('plot.png', 'wb').write(base64.b64decode('{PNG_1X1_BASE64}'))\n"
        "print('saved')\n"
    )
    response = client.post("/api/run-python", json={"code": code})
    assert response.status_code == 200
    data = response.json()
    assert data["stdout"] == "saved\n"
    assert len(data["images"]) == 1
    image = data["images"][0]
    assert image["name"] == "plot.png"
    assert image["mime"] == "image/png"
    assert base64.b64decode(image["base64"]).startswith(b"\x89PNG\r\n\x1a\n")


def test_matplotlib_show_is_saved_as_png(client):
    try:
        import matplotlib  # noqa: F401
    except Exception:
        import pytest

        pytest.skip("matplotlib is not installed in this test environment")
    code = "import matplotlib.pyplot as plt\nplt.plot([0, 1], [0, 1])\nplt.title('line')\nplt.show()\n"
    response = client.post("/api/run-python", json={"code": code, "timeout": 10})
    assert response.status_code == 200
    data = response.json()
    assert data["timed_out"] is False
    assert len(data["images"]) >= 1
    assert base64.b64decode(data["images"][0]["base64"]).startswith(b"\x89PNG\r\n\x1a\n")


def test_empty_code_rejected(client):
    assert client.post("/api/run-python", json={"code": ""}).status_code == 422
    assert client.post("/api/run-python", json={"code": "print(1)", "timeout": 30}).status_code == 422


def test_large_output_is_capped_and_truncated(client):
    response = client.post("/api/run-python", json={"code": "print('x' * 200000)\n"})
    assert response.status_code == 200
    data = response.json()
    assert data["exit_code"] == 0
    assert data["timed_out"] is False
    assert data["truncated"] is True
    assert len(data["stdout"]) <= server_limit() + 40
    assert data["stdout"].rstrip().endswith("... [output truncated]")


def server_limit():
    import server

    return server.PYTHON_MAX_OUTPUT


def test_runs_in_isolated_tempdir_and_cleans_up(client, monkeypatch, tmp_path):
    marker = tmp_path / "parent-marker.txt"
    marker.write_text("parent", encoding="utf-8")
    monkeypatch.setenv("PROXIMA_TEST_SECRET", "do-not-leak")
    monkeypatch.chdir(tmp_path)
    code = (
        "import os, pathlib\n"
        "pathlib.Path('marker.txt').write_text('inside', encoding='utf-8')\n"
        "print(os.getcwd())\n"
        "print('marker=' + ('inside' if pathlib.Path('marker.txt').is_file() else 'missing'))\n"
        "print('secret=' + os.environ.get('PROXIMA_TEST_SECRET', 'absent'))\n"
    )
    response = client.post("/api/run-python", json={"code": code})
    assert response.status_code == 200
    lines = response.json()["stdout"].strip().splitlines()
    assert len(lines) == 3
    run_dir = __import__("pathlib").Path(lines[0])
    assert run_dir.name.startswith("proxima-python-")
    assert run_dir != tmp_path
    assert lines[1] == "marker=inside"
    assert lines[2] == "secret=absent"
    assert not run_dir.exists()
    assert not (tmp_path / "marker.txt").exists()
    assert marker.read_text(encoding="utf-8") == "parent"


def test_tempdir_is_cleaned_after_failure_and_timeout(client):
    code = (
        "import os, sys, pathlib\n"
        "pathlib.Path('partial.txt').write_text('partial', encoding='utf-8')\n"
        "print(os.getcwd(), flush=True)\n"
        "raise SystemExit(2)\n"
    )
    failed = client.post("/api/run-python", json={"code": code})
    assert failed.status_code == 200
    failed_dir = __import__("pathlib").Path(failed.json()["stdout"].strip())
    assert failed_dir.name.startswith("proxima-python-")
    assert not failed_dir.exists()

    timed = client.post(
        "/api/run-python",
        # The runner imports matplotlib before user code; keep a startup margin on clean installs.
        json={"code": "import os, pathlib, time\npathlib.Path('wait.txt').write_text('x')\nprint(os.getcwd(), flush=True)\ntime.sleep(30)\n", "timeout": 3},
    )
    assert timed.status_code == 200
    data = timed.json()
    assert data["timed_out"] is True
    timed_dir = __import__("pathlib").Path(data["stdout"].strip())
    assert timed_dir.name.startswith("proxima-python-")
    assert not timed_dir.exists()
