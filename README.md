# motes

[![GitHub](https://img.shields.io/badge/GitHub-181717?logo=github&logoColor=white)](https://github.com/Mearman/motes) [![npm](https://img.shields.io/badge/npm-CB3837?logo=npm&logoColor=white)](https://www.npmjs.com/package/@mearman/motes) [![Release](https://img.shields.io/github/v/release/Mearman/motes)](https://github.com/Mearman/motes/releases/latest) [![CI](https://img.shields.io/github/actions/workflow/status/Mearman/motes/ci.yml?branch=main)](https://github.com/Mearman/motes/actions)

> Agent-based modelling in TypeScript: one primitive for agents and environment, in any number of dimensions, as an npm package and an installable offline web app that edits the same model as blocks or as code.

A mote is the single primitive. A patch, a turtle and a terrain generator are all motes, anchored to a cell of a space or free to move through it, so the environment is built from the same parts as the agents that act on it.

The web app is at <https://mearman.github.io/motes/>. Its viewer draws a model's patches (a cell layer through a palette) with its free agents over them as dots, or arrows where a model gives a heading, coloured and sized by the fields the model declares; a lattice of three axes opens as a box of cells to orbit, cut away and click, a lattice of four as the same box with a slider that plays through the fourth axis, and the planet's geodesic sphere as a globe of its own cells, while every model keeps its flat view (a cut through two chosen axes, or a sphere's map) ([`docs/viewer.md`](docs/viewer.md)). A legend switches the patches and each agent layer on and off in every view, and clicking a cell or an agent reads out its coordinates and values. Its address always holds the whole reproducible state (model, parameters, seed, tick, what is drawn and from where), so a link shares a running system as it was shown. Its experiments page searches a model's parameters on a pool of workers in the browser, with live charts, downloads identical to `motes search` and links that rerun an experiment ([`docs/experiments.md`](docs/experiments.md)).

## Development

Requires Node 24 or later and pnpm.

```sh
pnpm install
pnpm build:wasm
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm --filter motes-app dev
```

The library, the renderers and the app run on the engine's WebAssembly package, so `pnpm build:wasm` (see [Packages](#packages)) comes before the checks. Model code is deterministic by construction: the engine never touches the clock or an unseeded random source, and lint keeps the clock, `Math.random` and the `Math` functions an engine may approximate out of the TypeScript models in [`examples/typescript`](examples/typescript). Commits follow Conventional Commits, and a release is cut from `main` by CI.

## The app

The app in [`app`](app) is a workbench in the manner of a code editor. An activity bar opens the side panel's views (the models, the worked experiments, settings and help) and toggles the model's source; the side panel, the source pane beside the running model and the output panel below are resizable by pointer or keyboard and collapsible, and their sizes are kept on the device. A status bar shows the run state, the model, its tick, seed and engine version, and holds the colour scheme toggle and the link copier. Below Mantine's `sm` breakpoint the side panel becomes a drawer from the header, the output panel a drawer from the bottom, and the model and its source share the page one at a time. Every route keeps its address format, so links made before the workbench still open.

The command palette (Ctrl+K, or Cmd+K on a Mac) reaches every model, worked example and command: play, pause and step a running model, copy the link, switch the colour scheme, arrange the panes. `?` lists the keyboard shortcuts: Ctrl+B toggles the side panel, Ctrl+J the output panel, Ctrl+Shift+E the source pane and Ctrl+Shift+L the colour scheme, and on a model page Space plays or pauses and the arrow keys step.

The interface is built with [Mantine](https://mantine.dev) and styled with its vanilla-extract integration. Every colour, face, radius and spacing comes from one theme, [`app/src/theme/theme.ts`](app/src/theme/theme.ts), whose `vars` and `workbench` tokens `*.css.ts` files read; the scheme follows the system until the user picks one, which is kept in local storage and applied before the first paint. A test, [`app/test/styling-guard.unit.test.ts`](app/test/styling-guard.unit.test.ts), fails on a colour literal outside the theme, an inline style with a colour, another styling system or a stylesheet, except the files [`app/test/legacy-styles.txt`](app/test/legacy-styles.txt) lists: the viewer and the Source panel, which the migration has not reached yet and whose stylesheet is scoped to them. The list only shrinks: the test fails when a listed file no longer exists. The end-to-end checks render every page in both schemes with no console error and run axe on each.

## Rust engine

The headless engine is a Rust crate, [`crates/motes`](crates/motes), the one implementation of the library: a seeded generator, elementary functions built only from correctly rounded arithmetic, spaces, transfers and a snapshot format that give the same world, byte for byte, on every platform. Its toolchain is pinned in `rust-toolchain.toml`. Its golden files pin every bit it produces and CI checks them on Linux, macOS and Windows. Run `cargo test --workspace` to check it, and `cargo run -p motes --example golden` to regenerate the golden files after a deliberate change.

### Packages

The Rust engine is the one implementation of the headless library, published at each release's version as:

- the crate [`motes`](crates/motes) on crates.io, for Rust;
- the Python package [`motes`](crates/motes-py) on PyPI, native abi3 wheels for Linux, macOS and Windows built with maturin from PyO3 bindings, with behaviours written in Python;
- the npm package [`@mearman/motes-wasm`](packages/motes-wasm), the engine compiled to WebAssembly with a TypeScript layer, running unchanged in Node, browsers and workers, with behaviours written in TypeScript;
- the npm package [`@mearman/motes`](src), the TypeScript package: the engine's surface re-exported from `@mearman/motes-wasm` (`@mearman/motes`, `@mearman/motes/models`, `@mearman/motes/search`) beside the renderers (`@mearman/motes/web`) and the block editor's model (`@mearman/motes/blocks`), depending on `@mearman/motes-wasm` at its own version.

Beside the engine, the npm and Python packages expose the library's registered scenario models and its search and sensitivity analysis as plain data, the same surface in both, so the TypeScript blocks and app and Python users run the Rust models rather than a second engine; a search can be driven a step at a time so a pool of workers performs its runs in any order and still writes the sequential log ([`docs/bindings.md`](docs/bindings.md)). All three reproduce the committed golden worlds bit for bit, and the packages also reproduce every model's stored baseline and the search goldens: CI checks the wheel on Linux, macOS and Windows and the WebAssembly package under Node and in Chromium, Firefox and WebKit. `pnpm build:wasm` builds the npm package into `packages/motes-wasm/pkg` (it needs the `wasm32-unknown-unknown` target, `wasm-bindgen` at the version `crates/motes-wasm/Cargo.toml` pins and binaryen's `wasm-opt`) and `pnpm test:wasm` tests it; in `crates/motes-py`, `uvx maturin build --release --out dist` builds a wheel. [`docs/publishing.md`](docs/publishing.md) describes the release and the one-time registry setup.

## Licence

MIT
