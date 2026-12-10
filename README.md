# Gizmo Studio

Johannes' [Gizmo Studio](https://leugering.science/gizmo-studio/): Studio, the page from
[gizmos](https://github.com/jleugeri/gizmos), with the gizmo packages it has built in:

- gizmos' player packages (`keyframe-inspector`, `fsm`, `trace-player`), each drawing also
  drawable from a schematic;
- schem's schematic editor, from [cmos-gizmos](https://github.com/jleugeri/schem-gizmo);
- dpc's network (any gizmo's drawing, and the trace player's trace, simulated live in the page;
  the blog's dpc figures are the trace player's examples) and its network editor, from
  [dpc-gizmos](https://github.com/jleugeri/dpc-gizmos).

The same packages run in the hosted Studio's WASM module and natively, in this Studio's `gizmo`.
Anyone can assemble a Studio of their own the same way: a crate like this one that names its
packages (`src/lib.rs`) and this repository's scripts.

| Path | |
|------|--|
| `Cargo.toml`, `src/` | The crate: the packages (`packages()`), exported for Studio's module; `gizmo` with them (`src/main.rs`). Everything by git, gizmos included. |
| `scripts/build.sh` | Builds the site into `web/`: Studio's page and the editors (`copy-web.py`), the module with the editors, and the one Studio exports with figures (without them). `--install` also installs this `gizmo`. Needs `wasm-pack`, `python3`; `wasm-opt` if present. |
| `scripts/copy-web.py` | Copies what the crates declare in their Cargo.toml: Studio's page (gizmo-package's `[package.metadata.gizmo.studio]`), each package's editors (`[package.metadata.gizmo.editors.<id>]`), then `site/`. |
| `site/` | This Studio's own files: the front page, the smoke test (`studio/smoke.html`). |
| `scripts/smoke.mjs` | Runs the smoke test in headless Chrome (no dependencies). |
| `.github/workflows/pages.yml` | Builds, runs the smoke test, deploys to Pages. |

## Releases

`Cargo.lock` pins the commit of gizmos and of each package repository this Studio is built from.
Pushing any of them changes nothing here; the hosted Studio moves when the lock does:

```bash
cargo update                      # (without local checkouts: see below)
git commit -am "Studio with gizmos 0.9.0" && git push
```

CI builds, runs the smoke test and deploys only if it passes.

## Working locally

With the repositories side by side (`gizmos/`, `cmos-gizmos/`, `dpc-gizmos/`, `gizmo-studio/`), a
`.cargo/config.toml` here (gitignored) builds from the local checkouts:

```toml
[patch."https://github.com/jleugeri/gizmos"]
gizmo-author = { path = "../gizmos/crates/gizmo-author" }
gizmo-cli = { path = "../gizmos/crates/gizmo-cli" }
gizmo-components = { path = "../gizmos/crates/gizmo-components" }
gizmo-core = { path = "../gizmos/crates/gizmo-core" }
gizmo-keyframes = { path = "../gizmos/crates/gizmo-keyframes" }
gizmo-package = { path = "../gizmos/crates/gizmo-package" }
gizmo-player = { path = "../gizmos/crates/gizmo-player" }
gizmo-timeline = { path = "../gizmos/crates/gizmo-timeline" }

[patch."https://github.com/jleugeri/schem-gizmo"]
schem-gizmo = { path = "../cmos-gizmos/crates/schem-gizmo" }

[patch."https://github.com/jleugeri/dpc-gizmos"]
gizmo-dpc = { path = "../dpc-gizmos/crates/gizmo-dpc" }
```

`scripts/build.sh` then builds from them, whatever their versions (it moves the lock to them for
the build and puts the committed one back afterwards). Studio's page and the editors come from the
same checkouts, so JS edits there need a rebuild (or just `python3 scripts/copy-web.py . web`).

```bash
./scripts/build.sh                                     # the site into web/
cargo run --bin gizmo -- studio --port 4175           # serve it: http://127.0.0.1:4175/studio.html
node --experimental-websocket scripts/smoke.mjs       # the smoke test, headless (another terminal)
```

To update `Cargo.lock` to what is pushed, move `.cargo/config.toml` aside first: with it, Cargo
locks the local checkouts.
