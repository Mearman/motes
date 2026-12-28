# Developing motes

> How to build, test and change this repository: the TypeScript packages, the web app, the Rust engine and the bindings. It is for contributors.

## Setup

The repository needs these tools:

- Node 24 or later, and pnpm, which `corepack enable` provides at the version `package.json` names.
- Rust through [rustup](https://rustup.rs/), which installs the version `rust-toolchain.toml` pins when it is first used in the repository.
- The WebAssembly target, and `wasm-bindgen` at the version the engine's bindings pin:

  ```sh
  rustup target add wasm32-unknown-unknown
  cargo install wasm-bindgen-cli --locked --version "$(sed -n 's/^wasm-bindgen = "=\(.*\)"$/\1/p' crates/motes-wasm/Cargo.toml)"
  ```

- `wasm-opt`, from Binaryen: `brew install binaryen`, or an archive from [its releases](https://github.com/WebAssembly/binaryen/releases). CI uses the version in [`.github/actions/wasm-toolchain/action.yml`](../.github/actions/wasm-toolchain/action.yml), and another may write other bytes for the same engine.
- [uv](https://docs.astral.sh/uv/), to build the Python package the app runs in the browser.

Install the packages, build the engine for the library and for the app, then run the checks and start the app:

```sh
pnpm install
pnpm build:wasm
pnpm build:pyodide
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm --filter motes-app dev
```

The library, the renderers and the app run on the engine's WebAssembly package. `pnpm build:wasm` therefore comes before the checks. The app also serves the Python package built for the browser, from `pnpm build:pyodide`. `pnpm build` compiles the library, and `pnpm --filter motes-app dev` starts the app's development server. See [Building the packages](#building-the-packages).

## Determinism

Model code is deterministic by construction. The engine never touches the clock or an unseeded random source.

Lint keeps three things out of the TypeScript models in [`examples/typescript`](../examples/typescript), and a test out of the programs the document printers write: the clock, `Math.random` and the `Math` functions an engine may approximate.

A registered model with a template under [`src/models/documents`](../src/models/documents) has no program written by hand: its TypeScript and Python are the ones the template prints, and the tests hold them to the registered model's world. The programs in `examples` are written with the model API outside the block dialect, which no template prints.

## Changing a model's defaults

[`checks`](../checks/README.md) says what each shipped model is meant to do at its defaults, and CI holds every model to it. After changing a default, or a rule:

1. Write the value in the model's Rust source under [`crates/motes/src/model`](../crates/motes/src/model) and in its template under [`src/models/documents`](../src/models/documents).
2. Run `cargo run --release -p motes-cli -- check checks/<model>.json --jobs 4`.
3. Regenerate what is pinned to the default world, and review the diff. The scripts need `pnpm build:wasm` and `cargo build --release -p motes-cli` first:

   ```sh
   cargo run --release -p motes --example baselines
   node scripts/print-templates.ts
   node scripts/link-reference.ts
   node scripts/document-link-reference.ts
   node scripts/parameter-shape-digests.ts target/release/motes
   ```

   A log under `app/test/fixtures/cli` whose model changed is written again by `motes search` with the options `searches.json` gives for it.

4. Say in [`upgrading.md`](upgrading.md) which links open another world. A run link holds every parameter's value, so a new default leaves it alone; a changed rule does not, and a link to an edited template is refused once its template changes.

## Commits and releases

Commits follow Conventional Commits. CI cuts a release from `main`. [`publishing.md`](publishing.md) describes the release and the one-time registry setup.

## The Rust engine

The headless engine is the Rust crate [`crates/motes`](../crates/motes). It is the one implementation of the library. It provides:

- A seeded generator.
- Elementary functions built only from correctly rounded arithmetic.
- Spaces, transfers and a snapshot format.

Together these give the same world, byte for byte, on every platform.

The toolchain is pinned in `rust-toolchain.toml`. A single schema-locked manifest (`crates/motes/tests/golden/v3_manifest.json`) pins every bit the engine produces. CI checks it on Linux, macOS and Windows alongside the physical invariant suite (`cargo test --workspace`).

Run `cargo test --workspace` to check the engine. Run `cargo run -p motes --example golden` to regenerate `v3_manifest.json` after a deliberate change.

## Packages

The Rust engine is published at each release's version as these packages:

- The crate [`motes`](../crates/motes) on crates.io, for Rust.
- The Python package [`motes`](../crates/motes-py) on PyPI. It ships native abi3 wheels for Linux, macOS and Windows, built with maturin from PyO3 bindings (plus a Pyodide Emscripten wheel for the browser app). Behaviours are written in Python.
- The npm package [`@mearman/motes-wasm`](../packages/motes-wasm). It is the engine compiled to WebAssembly with a TypeScript layer, and it runs unchanged in Node, browsers and workers. Behaviours are written in TypeScript.
- The npm package [`@mearman/motes`](../src). It re-exports the engine's surface from `@mearman/motes-wasm` through `@mearman/motes`, `@mearman/motes/models` and `@mearman/motes/search`. It adds the renderers (`@mearman/motes/web`), the TypeScript type checker the editor's code view runs in a worker (`@mearman/motes/blocks`, which needs the optional peer `typescript` installed) and the block document format (`@mearman/motes/document`, described in [`document.md`](document.md)). It depends on `@mearman/motes-wasm` at its own version.
- The command line [`motes-cli`](../crates/motes-cli) on crates.io, which installs the `motes` binary.

The npm and Python packages expose the library's registered scenario models, its search and its sensitivity analysis as plain data. The surface is the same in both. TypeScript blocks and the app run the Rust models, and so do Python users, so there is no second engine.

A search can be driven a step at a time. A pool of workers then performs its runs in any order and still writes the sequential log. [`bindings.md`](bindings.md) describes this.

## Building the packages

`pnpm build:wasm` builds the npm package into `packages/motes-wasm/pkg`, with the tools [Setup](#setup) lists. `pnpm test:wasm` tests the package.

To build a native Python wheel, run this in `crates/motes-py`:

```sh
uvx maturin build --release --out dist
```

To build the Pyodide wheel consumed by the browser app's Python runtime tests and offline bundle, run `pnpm build:pyodide`.

### End-to-end checks

The end-to-end checks in [`e2e`](../e2e) run with Playwright. `pnpm e2e` builds the app twice, the second build being the version the update checks offer, previews the first and runs every spec in Chromium, Firefox and WebKit. `MOTES_BROWSERS=chromium` limits a run to the engines that are installed.

The specs compute the results they expect with the engine in Node, so a spec loads only once the WebAssembly package is in `packages/motes-wasm/pkg`: run `pnpm build:wasm`, or unpack the `motes-wasm` artefact of a CI run there. Building the app also needs the Pyodide wheel in `crates/motes-py/dist-pyodide`, from `pnpm build:pyodide` or the `motes-pyodide` artefact.

CI runs each engine's checks as shards in jobs of their own, and divides the tests over an engine's shards by what each costs, in [`e2e/support/shard-costs.json`](../e2e/support/shard-costs.json), so that the shards take about as long as each other.

`test/browser-shards.unit.test.ts` derives each engine's shard count and each shard's expected time from that table and fails when a shard's expected time exceeds 60% of its job's timeout, so a limit never sits just above its work.

The same test fails when a test is added, renamed or removed without the table. To rewrite the table:

1. Download the `shard-timings-*` artefacts of several successful runs on `main` (`gh run download <run> --pattern "shard-timings-*"`). Every CI run keeps each shard's `test-results/playwright.json` in one. The reports of a single run would put its runner's noise in place of the medians.
2. Pass every report to `pnpm shard-costs <report.json ...>`, which takes each test's median across them.

A shard run in a change that adds a test places it as the costliest the table holds, so the change's own run still produces the reports that cost it; the guard fails until the table has it.

Playwright reports a browser process that crashes only as "Target crashed". Every browser job therefore has the system keep the process's stack ([`scripts/browser-crashes.ts`](../scripts/browser-crashes.ts)), and a job that fails holds it as text in `test-results/crash-reports` of its `playwright-failure-*` artefact.

On Linux, WebKit's library has no symbols, so its frames are addresses. Subtract the address the report lists for `libWPEWebKit` from a frame's to get its offset in the `.text` section of that library, in the build of WebKit the Playwright version names.

The report also holds the memory each register pointed at, so an object that was cleared or never filled in can be told from one that was overwritten. A failed assertion of WebKit's passes its source file, line and function as strings there.

A WebKit page that stops answering without crashing is ended by the failed check itself, so its stacks are kept the same way: `abortedForStacks` in the check's `stall-diagnostics` attachment lists the processes, and the reports are named by them. A process killed for want of memory leaves no stack, and the kernel's lines on it are in `kernel.txt`.

[`e2e/offline.e2e.spec.ts`](../e2e/offline.e2e.spec.ts) checks a deployed site in place of a local build when `MOTES_DEPLOYED_URL` names it, as CI does after each deployment. Nothing is built or served locally then, but the WebAssembly package is still needed. The results it expects are the checkout's own, so check out the commit the site's `version.json` names: another commit's models and links can differ. CI leaves a site that a later push has replaced to that push's own run. The address must be the one Pages serves the site at, which CI reads from the Pages API, since the check counts any request to another origin, a redirect's target included, as a fault:

```sh
MOTES_DEPLOYED_URL="$(gh api repos/Mearman/motes/pages --jq .html_url)" pnpm exec playwright test e2e/offline.e2e.spec.ts
```

### Build cache

Local build wrappers (`pnpm build:wasm`, `pnpm build:pyodide`, and `pnpm --filter motes-app build`), incremental TypeScript checks, and Prettier format checks store memoised state under `.cache/`. Pass `--force` to the build wrappers or set `MOTES_NO_CACHE=1` to bypass the cache and force a clean rebuild.

## Styling the app

The interface is built with [Mantine](https://mantine.dev) and styled with its vanilla-extract integration. Every colour, face, radius and spacing comes from one theme, [`app/src/theme/theme.ts`](../app/src/theme/theme.ts). The `*.css.ts` files read its `vars` and `workbench` tokens.

The scheme follows the system until the user picks one. The choice is kept in local storage and applied before the first paint.

The code view's CodeMirror theme and highlighting ([`app/src/theme/code-theme.ts`](../app/src/theme/code-theme.ts)) and the block view's Blockly themes ([`app/src/theme/blockly-theme.ts`](../app/src/theme/blockly-theme.ts)) are built from the same tokens for each scheme. They switch with the scheme in place and keep the editor's text, blocks and undo history. The world's canvases read the theme's CSS variables when they draw, so a switch repaints them.

## Checks on the app's interface

A test, [`app/test/styling-guard.unit.test.ts`](../app/test/styling-guard.unit.test.ts), fails on any of these:

- A colour literal outside the theme.
- An inline `style` with a colour.
- Another styling system.
- A stylesheet.

Its allowlist, [`app/test/legacy-styles.txt`](../app/test/legacy-styles.txt), is empty.

The end-to-end checks in [`e2e`](../e2e) render every page and the Source panel's views in both schemes with no console error. They run axe on each. A page of every kind of space a world can show is opened in every view it offers and with its inspector shown, and held to axe and to the contrast of its text and icons.

They also check three things at window sizes from a phone to a wide desktop, in both schemes and with the source in each dock, and with a panel in every dock:

- The document does not scroll.
- Every control the model needs is in view.
- No control is covered.

## What CI reproduces

All three packages reproduce every golden world, baseline, search golden, and primitive entry in `v3_manifest.json` bit for bit.

CI checks the wheel on Linux, macOS and Windows. It checks the WebAssembly package under Node and in Chromium, Firefox and WebKit.

CI also runs the programs these pages show. A block fenced as `ts`, `js`, `python` or `rust` follows a sentence that names the file to save it as and the command that runs it, and a `text` block after "It prints:" holds its output. `test/doc-examples.unit.test.ts` fails for a program that lacks any of them, and `scripts/run-doc-examples.ts`, which `scripts/consumer-smoke.sh` runs in projects the packages are installed in, fails when a program prints anything else.
