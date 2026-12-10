#!/usr/bin/env python3
"""Assemble this Studio's site (web/) from the crates it is built with, before its modules are built
into it:

- Studio's page and the page runtime, from gizmos: gizmo-package declares them in its Cargo.toml

      [package.metadata.gizmo.studio]
      path = "../../web"
      files = ["studio.html", "studio", "gizmo-host.js", "gizmo.css"]

- every package's editors, next to Studio's module (engines/studio/editors/<id>/): each crate
  declares their folders

      [package.metadata.gizmo.editors.<id>]
      path = "../../editors/network"
      exclude = ["pkg"]          # optional: top-level entries to leave out

- this repository's own files (site/: the smoke test, the front page), last.

`cargo metadata` says where every dependency's source is (a local checkout when .cargo/config.toml
patches it there, else Cargo's git checkout at the locked revision), so the page and the editors
always match the Rust code they are built with.

Usage: copy-web.py <studio crate dir> <out dir>   (out: web/, emptied first)
"""

import json
import shutil
import subprocess
import sys
from pathlib import Path


def ignore_dotfiles(exclude=(), top=None):
    def ignore(d: str, names: list[str]) -> list[str]:
        at_top = top is not None and Path(d).resolve() == top
        return [n for n in names if n.startswith(".") or (at_top and n in exclude)]

    return ignore


def copy(src: Path, dst: Path, **kw) -> int:
    """Copy a file or folder; the number of files copied."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    if src.is_dir():
        copied = []
        shutil.copytree(src, dst, ignore=ignore_dotfiles(**kw), dirs_exist_ok=True,
                        copy_function=lambda s, d: copied.append(shutil.copy2(s, d)))
        return len(copied)
    shutil.copy2(src, dst)
    return 1


def main() -> None:
    crate, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2])
    meta = json.loads(
        subprocess.run(
            ["cargo", "metadata", "--format-version", "1"],
            cwd=crate, check=True, capture_output=True, text=True,
        ).stdout
    )
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)

    pages = editors = 0
    for pkg in meta["packages"]:
        gizmo = (pkg.get("metadata") or {}).get("gizmo") or {}
        here = Path(pkg["manifest_path"]).parent

        studio = gizmo.get("studio")
        if studio:
            src = (here / studio["path"]).resolve()
            n = sum(copy(src / f, out / f) for f in studio["files"])
            print(f"Studio's page ({pkg['name']} {pkg['version']}): {n} file(s) from {src}")
            pages += 1

        for eid, spec in (gizmo.get("editors") or {}).items():
            src = (here / spec["path"]).resolve()
            if not src.is_dir():
                sys.exit(f"{pkg['name']}: editor `{eid}` has no folder {src}")
            n = copy(src, out / "engines/studio/editors" / eid, exclude=set(spec.get("exclude", [])), top=src)
            print(f"editor {eid} ({pkg['name']}): {n} file(s) from {src}")
            editors += 1

    if pages != 1:
        sys.exit(f"expected Studio's page from exactly one crate (gizmo-package), found {pages}")
    if not editors:
        print("No editors among the dependencies.")

    own = crate / "site"
    if own.is_dir():
        print(f"this Studio's own files: {copy(own, out)} file(s) from {own}")


main()
