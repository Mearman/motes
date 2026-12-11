# motes

[![GitHub](https://img.shields.io/badge/GitHub-181717?logo=github&logoColor=white)](https://github.com/Mearman/motes) [![npm](https://img.shields.io/badge/npm-CB3837?logo=npm&logoColor=white)](https://www.npmjs.com/package/@mearman/motes) [![Release](https://img.shields.io/github/v/release/Mearman/motes)](https://github.com/Mearman/motes/releases/latest) [![CI](https://img.shields.io/github/actions/workflow/status/Mearman/motes/ci.yml?branch=main)](https://github.com/Mearman/motes/actions)

> Agent-based modelling in TypeScript: one primitive for agents and environment, in any number of dimensions, as an npm package and an installable offline web app that edits the same model as blocks or as code.

A mote is the single primitive. A patch, a turtle and a terrain generator are all motes, anchored to a cell of a space or free to move through it, so the environment is built from the same parts as the agents that act on it.

The web app is at <https://mearman.github.io/motes/>. Its address always holds the whole reproducible state (model, parameters, seed and tick), so a link shares a running system.

## Development

Requires Node 24 or later and pnpm.

```sh
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm --filter motes-app dev
```

Simulation code is deterministic by construction: the core never touches the clock or `Math.random`, and lint enforces it. Commits follow Conventional Commits, and a release is cut from `main` by CI.

## Rust engine

The headless engine is a Rust crate, [`crates/motes`](crates/motes), which builds the same worlds, byte for byte, as the TypeScript engine it was ported from: the same seeded generator, elementary functions built only from correctly rounded arithmetic, spaces, transfers and snapshot format. Its toolchain is pinned in `rust-toolchain.toml`. Its golden files pin every bit it produces and CI checks them on Linux, macOS and Windows. Run `cargo test --workspace` to check it, and `cargo run -p motes --example golden` to regenerate the golden files after a deliberate change.

### Packages

The Rust engine is the one implementation of the headless library, published as three packages at each release's version:

- the crate [`motes`](crates/motes) on crates.io, for Rust;
- the Python package [`motes`](crates/motes-py) on PyPI, native abi3 wheels for Linux, macOS and Windows built with maturin from PyO3 bindings, with behaviours written in Python;
- the npm package [`@mearman/motes-wasm`](packages/motes-wasm), the engine compiled to WebAssembly with a TypeScript layer that has the API of the TypeScript engine, running unchanged in Node, browsers and workers, with behaviours written in TypeScript.

Beside the engine, the npm and Python packages expose the library's registered scenario models and its search and sensitivity analysis as plain data, the same surface in both, so the TypeScript blocks and app and Python users run the Rust models rather than a second engine; a search can be driven a step at a time so a pool of workers performs its runs in any order and still writes the sequential log ([`docs/bindings.md`](docs/bindings.md)). All three reproduce the committed golden worlds bit for bit, and the packages also reproduce every model's stored baseline and the search goldens: CI checks the wheel on Linux, macOS and Windows and the WebAssembly package under Node and in Chromium, Firefox and WebKit. `pnpm build:wasm` builds the npm package into `packages/motes-wasm/pkg` (it needs the `wasm32-unknown-unknown` target, `wasm-bindgen` at the version `crates/motes-wasm/Cargo.toml` pins and binaryen's `wasm-opt`) and `pnpm test:wasm` tests it; in `crates/motes-py`, `uvx maturin build --release --out dist` builds a wheel. [`docs/publishing.md`](docs/publishing.md) describes the release and the one-time registry setup.

## Licence

MIT
