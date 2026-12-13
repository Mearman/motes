# motes

> Agent-based modelling with one primitive for agents and environment, in any number of dimensions. It ships as libraries for Rust, Python and TypeScript, a command line, and an offline web app, for people who build, study or teach agent-based models.

[![GitHub](https://img.shields.io/badge/GitHub-181717?logo=github&logoColor=white)](https://github.com/Mearman/motes) [![npm](https://img.shields.io/badge/npm-CB3837?logo=npm&logoColor=white)](https://www.npmjs.com/package/@mearman/motes) [![Release](https://img.shields.io/github/v/release/Mearman/motes)](https://github.com/Mearman/motes/releases/latest) [![CI](https://img.shields.io/github/actions/workflow/status/Mearman/motes/ci.yml?branch=main)](https://github.com/Mearman/motes/actions)

One Rust engine implements the library. The same seed gives the same world, byte for byte, on every platform. The Python, WebAssembly and TypeScript packages and the command line all run that engine, so a search or a run gives identical results in each.

## The ideas

A mote is the single primitive: one thing in a world, a record of named numbers. A patch, a turtle and a terrain generator are all motes. A patch is an anchored mote that sits in a cell of a space, such as a `cell` with an `alive` field in the Game of Life. An agent is a free mote that moves through the space, such as a `walker` with a `steps` field.

A few more terms appear throughout:

- **Tick:** one step of the world, in which every system runs once.
- **Model:** a ready-made world that ships with the library, with parameters you can change. `motes models list` prints the id of every model.
- **Metric:** a named number measured from a world, such as `alive` or `density`.
- **`life`:** Conway's Game of Life on a torus. Its parameters are `size` (cells along each side) and `density` (the chance a cell starts alive). Its metrics are `alive` and `density`.

## Open the app

The web app is at <https://mearman.github.io/motes/>. It installs from the browser as an offline app.

1. Open the URL. The page lists the models under the heading "Models".
2. Under "Lattices", click the card "Game of Life". The model page opens with the grid drawn at tick 0.
3. Press "Play" in the run controls above the grid. The grid animates, the `Tick` counter below it rises, and the `alive` and `density` metrics update. Press "Pause" to stop.

From there you can change the parameters in the side panel, press "Copy link" to share the system, and open the Source panel with the "Source" button in the activity bar. [`docs/app.md`](docs/app.md) describes the workbench.

### Share a run by link

The address of the app always holds the whole state of what you are looking at: the model, its parameters, the seed, the tick, and what is drawn and from where. Copy the address, or press "Copy link", and whoever opens it sees the system as you left it.

A link starts with `#/run/1.`. The `1` is the link format's major version, which is not the release version. The app refuses a link with another major version and says so. Any other link opens, and it rebuilds the same system because the engine is deterministic. GitHub Pages serves the latest build only, so there is no per-version address to pin.

The command line writes the same links. `motes link life --seed 7 --tick 50 --base-url https://mearman.github.io/motes/` prints a whole URL. Here `--tick` is the position the link opens at, while `--ticks` on `motes run` and `motes search` is how many ticks to run. Without `--base-url` it prints only the fragment that follows the app's address.

## Requirements

| Part                        | Supported                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------- |
| Node (npm packages)         | 24 or later                                                                               |
| Python (`motes`)            | 3.9 or later, wheels for Linux (x86_64 and aarch64), macOS (universal2) and Windows (x64) |
| Rust (`motes`, `motes-cli`) | 1.99 or later, the `rust-version` in `Cargo.toml`                                         |
| Browsers (app and wasm)     | Chromium, Firefox and WebKit, the three engines CI tests                                  |
| Command line                | Built from source with `cargo install motes-cli`; releases publish no prebuilt binaries   |

## Install a package

Every package is published at the same version as each release. Each one runs the engine, and each can run the shipped models, search their parameters and analyse their sensitivity.

| Language     | Package on its registry                                                           | Install                           | Source                                       |
| ------------ | --------------------------------------------------------------------------------- | --------------------------------- | -------------------------------------------- |
| TypeScript   | [`@mearman/motes` on npm](https://www.npmjs.com/package/@mearman/motes)           | `npm install @mearman/motes`      | [`src`](src)                                 |
| WebAssembly  | [`@mearman/motes-wasm` on npm](https://www.npmjs.com/package/@mearman/motes-wasm) | `npm install @mearman/motes-wasm` | [`packages/motes-wasm`](packages/motes-wasm) |
| Python       | [`motes` on PyPI](https://pypi.org/project/motes/)                                | `pip install motes`               | [`crates/motes-py`](crates/motes-py)         |
| Rust         | [`motes` on crates.io](https://crates.io/crates/motes)                            | `cargo add motes`                 | [`crates/motes`](crates/motes)               |
| Command line | [`motes-cli` on crates.io](https://crates.io/crates/motes-cli)                    | `cargo install motes-cli`         | [`crates/motes-cli`](crates/motes-cli)       |

Two npm packages exist:

- `@mearman/motes` is the facade. It holds the models, search, the block editor's model and the web viewer, and it depends on `@mearman/motes-wasm` at the same version.
- `@mearman/motes-wasm` is the engine alone, for code that needs no renderer, block editor or model helpers beyond the engine's own.

Each snippet below runs the registered `life` model on a grid 16 cells a side, with the starting density 0.4 and the seed 7, for 20 ticks. The expected result is the same everywhere:

```text
{"tick":20,"metrics":{"alive":24.0,"density":0.09375}}
```

That line is what `motes run life --param size=16 --param density=0.4 --seed 7 --ticks 20` prints, and the command line's tests check it. Each language prints the same two numbers, `alive` 24 and `density` 0.09375, in its own notation, because the engine gives the same bits on every platform.

### TypeScript

Save this as `first-run.mjs` and run `node first-run.mjs`. It needs Node 24 or later.

```js
import { evaluateModel } from "@mearman/motes/models";

const SEED = 7;
const TICKS = 20;
// The parameters are a size of 16 cells and a starting density of 0.4.
console.log(evaluateModel("life", { size: 16, density: 0.4 }, SEED, TICKS));
```

The arguments are the model id, the parameters, the seed and the number of ticks. For the engine alone, import `evaluateModel` from `@mearman/motes-wasm` instead. The call is the same. The facade also exports the renderers (`@mearman/motes/web`), the block editor's model (`@mearman/motes/blocks`) and search (`@mearman/motes/search`).

### Python

The `motes` package is a native wheel, and one wheel serves every supported Python version. Behaviours are Python callables.

```python
import motes

print(motes.models.evaluate("life", seed=7, ticks=20, size=16, density=0.4))
```

### Rust

The `motes` crate is the engine itself, with the models and search on by default.

```rust
use motes::model::{evaluate_model, model_by_id};
use motes::search::parameter::Values;

const SEED: u32 = 7;
const TICKS: u64 = 20;

fn main() -> motes::Result<()> {
    // A parameter value is a number or a text, and numbers are `f64`, so the size is 16.0.
    let values = Values::new().with("size", 16.0).with("density", 0.4);
    let metrics = evaluate_model(&model_by_id("life")?, &values, SEED, TICKS)?;
    println!("{metrics:?}");
    Ok(())
}
```

`Values` lives in the search module because a model's parameters are the same type a search varies, and the crate has no shorter path for it.

### Command line

`cargo install motes-cli` builds the `motes` binary from source.

```sh
motes models list
motes run life --param size=16 --param density=0.4 --seed 7 --ticks 20
```

`motes models list` prints the id of every model with its category and summary. `motes run` prints the final metrics as one JSON line. Add `--metrics-every 10` to print a line every ten ticks.

## Run a search from the command line

This command searches the `density` parameter of `life` between 0.1 and 0.6 for the value that maximises the final `density` metric. A genetic searcher spends 24 model runs, six candidates at a time:

```sh
motes search life --searcher genetic --objective density:max \
  --param-range density=0.1:0.6 --param size=16 --ticks 20 \
  --budget 24 --population 6 --seed 3 --out search.jsonl
```

The file holds one JSON line per run, 24 in all. Each line has the run's parameters, its metrics and a `link` that opens that run in the app. The run with the highest `density` metric is index 17:

```json
{
  "index": 17,
  "candidate": 17,
  "replicate": 0,
  "seed": 3815847871,
  "parameters": { "density": 0.3634206706056884 },
  "metrics": { "alive": 74.0, "density": 0.2890625 },
  "link": "#/run/1.eyJtIjoibGlmZSIs..."
}
```

Append that `link` to the app's address to watch that run. The log depends only on the flags, never on the number of threads.

The nine searchers are `grid`, `random`, `lhs`, `sobol`, `annealing`, `genetic`, `nsga2`, `cmaes` and `bayesian`. A search can be resumed from its log, split into shards with `--shard i/n` and merged with `motes search merge`. `motes analyse` runs Morris and Sobol sensitivity analysis. [`crates/motes-cli/README.md`](crates/motes-cli/README.md) covers every command and flag.

The app's experiments page runs the same search in the browser and writes the same log.

## Documentation

| Part                          | Where                                                            |
| ----------------------------- | ---------------------------------------------------------------- |
| The web app and its workbench | [`docs/app.md`](docs/app.md)                                     |
| The blocks editor             | [`docs/app.md`](docs/app.md#editing-a-model-as-blocks-or-code)   |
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
