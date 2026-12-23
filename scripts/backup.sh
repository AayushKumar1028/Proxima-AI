#!/usr/bin/env bash
# Create a safe, timestamped Proxima backup archive under backups/.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$ROOT/backups"
mkdir -p "$BACKUP_DIR"
ARCHIVE="$BACKUP_DIR/proxima-backup-$STAMP.zip"
rm -f "$ARCHIVE"

LIST_FILE="$(mktemp "${TMPDIR:-/tmp}/proxima-backup-files.XXXXXX")"
cleanup() {
  rm -f "$LIST_FILE"
}
trap cleanup EXIT

CANDIDATES=(
  "backend/MEMORY.md"
  "backend/templates.json"
  ".agents/skills"
  ".agents/mcp.json"
  "output"
  "outputs"
  "generated"
  "artifacts"
  "backend/output"
  "backend/outputs"
  "backend/generated"
  "backend/artifacts"
  "backend/exports"
  "exports"
)
SOURCES=()
for candidate in "${CANDIDATES[@]}"; do
  if [ -e "$candidate" ]; then
    SOURCES+=("$candidate")
  fi
done

if [ "${#SOURCES[@]}" -eq 0 ]; then
  echo "Nothing to back up: none of the Proxima data files or folders were found." >&2
  exit 1
fi

while IFS= read -r -d '' file; do
  rel="${file#./}"
  # Exclude secrets, Python envs, browser sessions, and caches anywhere in the tree.
  case "/$rel/" in
    */.env/*|*/.env.*/*|*/.venv/*|*/browser_profile/*|*/__pycache__/*|*/node_modules/*)
      continue
      ;;
  esac
  printf '%s\n' "$rel" >> "$LIST_FILE"
done < <(
  find "${SOURCES[@]}" -type f \
    ! -name '.env' \
    ! -name '.env.*' \
    ! -path '*/.venv/*' \
    ! -path '*/browser_profile/*' \
    ! -path '*/__pycache__/*' \
    ! -path '*/node_modules/*' \
    -print0 2>/dev/null
)

if [ -s "$LIST_FILE" ]; then
  sort -u "$LIST_FILE" -o "$LIST_FILE"
fi
COUNT="$(wc -l < "$LIST_FILE" | tr -d '[:space:]')"

if [ "$COUNT" -gt 0 ] && command -v zip >/dev/null 2>&1; then
  (cd "$ROOT" && zip -q "$ARCHIVE" -@ < "$LIST_FILE")
elif command -v python3 >/dev/null 2>&1; then
  python3 - "$ROOT" "$ARCHIVE" "$LIST_FILE" <<'PY'
import sys
import zipfile
from pathlib import Path

root = Path(sys.argv[1])
archive = Path(sys.argv[2])
listing = Path(sys.argv[3])
names = [line.strip() for line in listing.read_text(encoding="utf-8").splitlines() if line.strip()]
with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zf:
    for name in names:
        path = root / name
        if path.is_file():
            zf.write(path, name)
PY
else
  echo "zip or python3 is required to create the backup archive." >&2
  exit 1
fi

SIZE_BYTES="$(wc -c < "$ARCHIVE" | tr -d '[:space:]')"
if [ "$SIZE_BYTES" -ge 1048576 ]; then
  SIZE="$(awk -v bytes="$SIZE_BYTES" 'BEGIN { printf "%.2f MB", bytes / 1048576 }')"
elif [ "$SIZE_BYTES" -ge 1024 ]; then
  SIZE="$(awk -v bytes="$SIZE_BYTES" 'BEGIN { printf "%.1f KB", bytes / 1024 }')"
else
  SIZE="${SIZE_BYTES} B"
fi

echo "Archive: $ARCHIVE"
echo "Files: $COUNT"
echo "Size: $SIZE ($SIZE_BYTES bytes)"
