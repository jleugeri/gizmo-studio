#!/usr/bin/env bash
# Run this Studio locally: build the site (scripts/build.sh) and this `gizmo`, serve Studio,
# open it in the browser. Ctrl+C stops the server.
#
#   scripts/run.sh [<folder>] [--port <n>] [--no-build]
#
#   <folder>     a project folder: Studio works on its instances and saves to it
#                (default: none, Studio keeps instances in the browser)
#   --port <n>   default 4175
#   --no-build   serve what was built last (after a Rust change, build again)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PORT=4175
BUILD=1
FOLDER=""
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --no-build) BUILD=0; shift ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) FOLDER="$(cd "$1" && pwd)"; shift ;;
  esac
done

if [ "$BUILD" = 1 ]; then
  ./scripts/build.sh
  # With local checkouts (.cargo/config.toml), Cargo moves the lock to them: the committed one is
  # put back afterwards, as build.sh does.
  LOCK_SAVED="$(mktemp)"
  cp Cargo.lock "$LOCK_SAVED"
  cargo build -q --bin gizmo || { cp "$LOCK_SAVED" Cargo.lock; rm -f "$LOCK_SAVED"; exit 1; }
  cp "$LOCK_SAVED" Cargo.lock
  rm -f "$LOCK_SAVED"
fi
[ -x target/debug/gizmo ] || { echo "No target/debug/gizmo yet: run without --no-build." >&2; exit 1; }

URL="http://127.0.0.1:$PORT/studio.html"
[ -n "$FOLDER" ] && URL="$URL?workspace=1"

# (macOS's bash 3.2: no empty arrays under `set -u`.)
if [ -n "$FOLDER" ]; then
  ./target/debug/gizmo studio "$FOLDER" --web web --port "$PORT" &
else
  ./target/debug/gizmo studio --web web --port "$PORT" &
fi
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true; wait "$SERVER" 2>/dev/null || true; echo; echo "Studio stopped."' EXIT
trap 'exit 130' INT TERM

# Open the page once the server answers.
for _ in $(seq 50); do
  curl -sf -o /dev/null "$URL" && break
  kill -0 "$SERVER" 2>/dev/null || exit 1
  sleep 0.2
done
echo "Studio: $URL   (Ctrl+C stops it)"
if command -v open >/dev/null; then open "$URL"; elif command -v xdg-open >/dev/null; then xdg-open "$URL"; fi
wait "$SERVER"
