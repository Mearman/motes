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

## Licence

MIT
