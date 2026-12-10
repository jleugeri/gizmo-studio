#!/usr/bin/env bash
# Build this Studio's site into web/ (Pages serves it; `gizmo studio` too):
#   - Studio's page and the page runtime, from gizmos      → web/studio.html, web/studio/, …
#   - the editors its packages bring (schem's, dpc's)       → web/engines/studio/editors/<id>/
#   - this repository's own files (site/: smoke test, …)    → web/
#     (scripts/copy-web.py, from what the crates declare in their Cargo.toml)
#   - its WASM module                                        → web/engines/studio/pkg/
#   - per gizmo, the module exported with its figures       → web/engines/studio/runtime/<id>/
#     (that gizmo alone, only what a page runs)
#   - with --install: this Studio's `gizmo` (same packages)  → ~/.cargo/bin/gizmo
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# Fetch the other repositories with the git CLI (your ssh keys / credential helper).
export CARGO_NET_GIT_FETCH_WITH_CLI=true

# Local checkouts patched in by .cargo/config.toml (gitignored) are used only when their version
# matches Cargo.lock, which pins what is pushed; otherwise Cargo skips them with a warning and
# builds the pushed code. So the lock follows the patched crates for this build, and the committed
# one is put back when the script ends.
PATCHED=()
if [ -f .cargo/config.toml ]; then
  while IFS= read -r crate; do
    grep -q "^name = \"$crate\"$" Cargo.lock && PATCHED+=("$crate")
  done < <(sed -n 's/^\([A-Za-z0-9_-]*\) *= *{ *path *=.*/\1/p' .cargo/config.toml)
fi
if [ ${#PATCHED[@]} -gt 0 ]; then
  LOCK_SAVED="$(mktemp)"
  cp Cargo.lock "$LOCK_SAVED"
  trap 'cp "$LOCK_SAVED" "$ROOT/Cargo.lock"; rm -f "$LOCK_SAVED"' EXIT
  echo "==> Local checkouts: ${PATCHED[*]}"
  cargo update -q $(printf -- '-p %s ' "${PATCHED[@]}")
fi

echo "==> Site -> $ROOT/web"
python3 "$ROOT/scripts/copy-web.py" "$ROOT" "$ROOT/web"

# wasm-pack build <out dir> <name> [cargo args]: a module of the packages, shrunk.
build() {
  local out="$1" name="$2"
  shift 2
  echo "==> $name -> $out"
  wasm-pack build --target web --release --out-dir "$out" --out-name "$name" -- "$@"
  rm -f "$out/.gitignore" "$out/package.json" "$out/README.md"
  if command -v wasm-opt >/dev/null; then
    wasm-opt -Oz --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext \
      --enable-mutable-globals --enable-reference-types --enable-multivalue \
      -o "$out/${name}_bg.wasm" "$out/${name}_bg.wasm"
  fi
  echo "    $(du -h "$out/${name}_bg.wasm" | cut -f1)"
}
# Studio's own module, with the packages' editors.
build "$ROOT/web/engines/studio/pkg" gizmo_studio
# Per gizmo, what Studio exports with its published figures.
rm -rf "$ROOT/web/engines/studio/runtime"
for id in keyframe-inspector fsm trace-player dpc-svg; do
  build "$ROOT/web/engines/studio/runtime/$id" gizmo_runtime --no-default-features --features "$id"
done

if [ "${1:-}" = "--install" ]; then
  echo "==> Installing gizmo"
  cargo install --locked --path . --bin gizmo --force
fi
