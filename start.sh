#!/usr/bin/env bash
# One-command Proxima LAN launcher. Always runs the project's backend/.venv Python.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT/backend"
VENV_PY="$ROOT/backend/.venv/bin/python"
PORT=8000

if [ ! -x "$VENV_PY" ]; then
  echo "Missing backend/.venv/bin/python." >&2
  echo "Create the Proxima Python environment first:" >&2
  echo "  cd \"$ROOT\"" >&2
  echo "  python3 -m venv backend/.venv" >&2
  echo "  backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt" >&2
  echo "  backend/.venv/bin/python -m playwright install chromium" >&2
  exit 1
fi

REQUIRED_MODULES=(fastapi uvicorn pptx dotenv httpx playwright)
MISSING_MODULES=()
for module in "${REQUIRED_MODULES[@]}"; do
  if ! "$VENV_PY" -c "import $module" >/dev/null 2>&1; then
    MISSING_MODULES+=("$module")
  fi
done

if [ "${#MISSING_MODULES[@]}" -gt 0 ]; then
  echo "Missing required Python packages in backend/.venv: ${MISSING_MODULES[*]}" >&2
  echo "Fix:" >&2
  echo "  \"$VENV_PY\" -m pip install -r \"$BACKEND_DIR/requirements.txt\"" >&2
  exit 1
fi

if "$VENV_PY" - "$PORT" <<'PY'
import socket
import sys

port = int(sys.argv[1])
sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
try:
    sock.bind(("0.0.0.0", port))
except OSError:
    sys.exit(0)
finally:
    sock.close()
sys.exit(1)
PY
then
  echo "Port $PORT is already in use." >&2
  echo "Stop the old server, then run ./start.sh again." >&2
  echo "Check what is listening: ss -ltnp | grep :$PORT" >&2
  exit 1
fi

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
if [ -z "$LAN_IP" ]; then
  LAN_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i <= NF; i++) if ($i == "src") {print $(i + 1); exit}}')"
fi
if [ -z "$LAN_IP" ]; then
  LAN_IP="<LAN-IP>"
fi

printf '\n'
printf '  PROXIMA  /  LAN STUDIO\n'
printf '  ----------------------\n'
printf '  Local  : http://localhost:8000\n'
printf '  Phone  : http://%s:8000\n' "$LAN_IP"
printf '  Logs   : Settings -> System -> Logs\n'
printf '\n'
printf 'Starting Proxima from %s\n' "$VENV_PY"
printf 'Press Ctrl+C to stop.\n\n'

cd "$BACKEND_DIR"
exec "$VENV_PY" -m uvicorn server:app --host 0.0.0.0 --port 8000
