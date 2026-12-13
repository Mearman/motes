# motes

> Agent-based modelling with one primitive for agents and environment, in any number of dimensions. It ships as libraries for Rust, Python and TypeScript, a command line, and an offline web app, for people who build, study or teach agent-based models.

[![GitHub](https://img.shields.io/badge/GitHub-181717?logo=github&logoColor=white)](https://github.com/Mearman/motes) [![npm](https://img.shields.io/badge/npm-CB3837?logo=npm&logoColor=white)](https://www.npmjs.com/package/@mearman/motes) [![Release](https://img.shields.io/github/v/release/Mearman/motes)](https://github.com/Mearman/motes/releases/latest) [![CI](https://img.shields.io/github/actions/workflow/status/Mearman/motes/ci.yml?branch=main)](https://github.com/Mearman/motes/actions)

A mote is the single primitive. A patch, a turtle and a terrain generator are all motes. Each is anchored to a cell of a space or free to move through it. The environment is therefore built from the same parts as the agents that act on it.

One Rust engine implements the library. The same seed gives the same world, byte for byte, on every platform. The Python, WebAssembly and TypeScript packages and the command line all run that engine, so a search or a run gives identical results in each.

## Open the app

The web app is at <https://mearman.github.io/motes/>. It installs from the browser as an offline app.

In the app you can:

- Run any of the library's models and change their parameters while they run.
- Edit a model as blocks or as code. Both views edit the same program.
- Search a model's parameters with live charts, on the workers of your own device.
- Share a running system as a link.

### Share a run by link

The address of the app always holds the whole state of what you are looking at: the model, its parameters, the seed, the tick, and what is drawn and from where. Copy the address, or use the link button in the status bar, and whoever opens it sees the system as you left it.

The command line writes the same links. `motes link life --seed 7 --tick 50 --base-url https://mearman.github.io/motes/` prints a whole URL. Without `--base-url` it prints only the fragment that follows the app's address.

## Install a package

Every package is published at the same version as each release. Each one runs the engine, and each can run the shipped models, search their parameters and analyse their sensitivity.

| Language     | Package                                             | Install                           |
| ------------ | --------------------------------------------------- | --------------------------------- |
| TypeScript   | [`@mearman/motes`](src) on npm                      | `npm install @mearman/motes`      |
| WebAssembly  | [`@mearman/motes-wasm`](packages/motes-wasm) on npm | `npm install @mearman/motes-wasm` |
| Python       | [`motes`](crates/motes-py) on PyPI                  | `pip install motes`               |
| Rust         | [`motes`](crates/motes) on crates.io                | `cargo add motes`                 |
| Command line | [`motes-cli`](crates/motes-cli) on crates.io        | `cargo install motes-cli`         |

Each snippet below runs the registered `life` model on a grid of 16 cells a side for 10 ticks and prints its metrics.

### TypeScript

`@mearman/motes` needs Node 24 or later. It re-exports the engine from `@mearman/motes-wasm` and adds the renderers (`@mearman/motes/web`), the block editor's model (`@mearman/motes/blocks`), the models (`@mearman/motes/models`) and search (`@mearman/motes/search`).

```ts
import { evaluateModel } from "@mearman/motes/models";

console.log(evaluateModel("life", { size: 16 }, 1, 10));
```

### WebAssembly

`@mearman/motes-wasm` is the engine compiled to WebAssembly. The same import works in Node 24 or later, in bundlers such as Vite and in a Web Worker.

```ts
import { evaluateModel } from "@mearman/motes-wasm";

console.log(evaluateModel("life", { size: 16 }, 1, 10));
```

### Python

The `motes` package is a native wheel for Linux, macOS and Windows. One wheel serves Python 3.9 and later. Behaviours are Python callables.

```python
import motes

print(motes.models.evaluate("life", seed=1, ticks=10, size=16))
```

### Rust

The `motes` crate is the engine itself, with the models and search on by default.

```rust
use motes::model::{evaluate_model, model_by_id};
use motes::search::parameter::Values;

fn main() -> motes::Result<()> {
    let values = Values::new().with("size", 16.0);
    let metrics = evaluate_model(&model_by_id("life")?, &values, 1, 10)?;
    println!("{metrics:?}");
    Ok(())
}
```

### Command line

`cargo install motes-cli` installs the `motes` binary.

```sh
motes models list
motes run life --seed 7 --ticks 30
```

`motes run` prints the final metrics as one JSON line. Add `--metrics-every 10` to print a line every ten ticks.

## Run a search from the command line

This command searches the `density` parameter of `life` for the value that maximises the `density` metric, spending two model runs:

```sh
motes search life --searcher random --objective density:max \
  --param-range density=0.1:0.6 --param size=8 --ticks 5 --budget 2 --seed 3
```

It prints one JSON line per run, with its parameters, its metrics and a `link` that opens that run in the app. The log depends only on the flags, never on the number of threads.

The nine searchers are `grid`, `random`, `lhs`, `sobol`, `annealing`, `genetic`, `nsga2`, `cmaes` and `bayesian`. A search can be resumed from its log, split into shards with `--shard i/n` and merged with `motes search merge`. `motes analyse` runs Morris and Sobol sensitivity analysis. [`crates/motes-cli/README.md`](crates/motes-cli/README.md) covers every command and flag.

The app's experiments page runs the same search in the browser and writes the same log.

## Documentation

| Part                          | Where                                                            |
| ----------------------------- | ---------------------------------------------------------------- |
| The web app and its workbench | [`docs/app.md`](docs/app.md)                                     |
| The model viewer              | [`docs/viewer.md`](docs/viewer.md)                               |
| Experiments in the app        | [`docs/experiments.md`](docs/experiments.md)                     |
| The language bindings         | [`docs/bindings.md`](docs/bindings.md)                           |
| Developing this repository    | [`docs/development.md`](docs/development.md)                     |
| Releases and registry setup   | [`docs/publishing.md`](docs/publishing.md)                       |
| Rust crate                    | [`crates/motes/README.md`](crates/motes/README.md)               |
| Python package                | [`crates/motes-py/README.md`](crates/motes-py/README.md)         |
| WebAssembly package           | [`packages/motes-wasm/README.md`](packages/motes-wasm/README.md) |
| Command line                  | [`crates/motes-cli/README.md`](crates/motes-cli/README.md)       |

## Help

Questions, problems and ideas go to the [issue tracker](https://github.com/Mearman/motes/issues). The app's Help view links there as well.

## Licence

MIT
