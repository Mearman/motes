# motes

> Agent-based modelling with one primitive for agents and environment, in any number of dimensions. It ships as libraries for Rust, Python and TypeScript, a command line, and an offline web app, for people who build, study or teach agent-based models.

[![GitHub](https://img.shields.io/badge/GitHub-181717?logo=github&logoColor=white)](https://github.com/Mearman/motes) [![npm](https://img.shields.io/badge/npm-CB3837?logo=npm&logoColor=white)](https://www.npmjs.com/package/@mearman/motes) [![Release](https://img.shields.io/github/v/release/Mearman/motes)](https://github.com/Mearman/motes/releases/latest) [![CI](https://img.shields.io/github/actions/workflow/status/Mearman/motes/ci.yml?branch=main)](https://github.com/Mearman/motes/actions)

One Rust engine implements the library. The same seed gives the same world, byte for byte, on every platform. The Python, WebAssembly and TypeScript packages and the command line all run that engine, so a search or a run gives identical results in each.

## Open the app

The web app is at <https://mearman.uk/motes/>. It installs from the browser as an offline app.

1. Open the URL. The page lists the models under the heading "Models".
2. Under "Lattices", click the card "Game of Life". The model page opens with the grid drawn at tick 0.
3. Press "Play" in the run controls above the grid. The grid animates, the `Tick` counter rises, and the `alive` and `density` metrics update. Press "Pause" to stop.

From there you can change the parameters, and press the "Copy link" button in the run controls above the grid to share the run. In a wide window the parameters are in the side panel, and the Source panel, with the model as blocks and code, is open on a first visit: the "Source" button in the activity bar on the far left hides or shows it. On a phone the parameters are under the grid, and "Source" in the row under the run controls shows the model as blocks and code in place of the grid. [`docs/app.md`](docs/app.md) describes the workbench.

### Make your own model

The "My models" button above the list of models opens the models you make, which stay in the browser you made them in. There are these ways to begin one:

- Press "New block model" for a small model to build on, whose one rule does nothing yet. Press "Save to My models" to keep it.
- Press "Copy to My models" on a library model's page to copy that model as it stands, with your edits.
- Paste TypeScript or Python into the field "A model's code" and press "Open the code", or press "Import a file". Code that the blocks can show opens as blocks and code and is kept in "My models". Other code opens as code alone, kept in its address.

[My models](docs/app.md#my-models) covers templates, saving and sharing.

## Requirements

| Part                        | Supported                                                                                                         |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Node (npm packages)         | 24 or later                                                                                                       |
| Python (`motes`)            | 3.10 or later, wheels for Linux (x86_64 and aarch64), macOS (universal2) and Windows (x64)                        |
| Rust (`motes`, `motes-cli`) | 1.99 or later: the `rust-version` in `Cargo.toml`, and CI builds with the 1.99.1 pinned in `rust-toolchain.toml`  |
| Browsers (app and wasm)     | Chromium, Firefox and WebKit, the three engines CI tests                                                          |
| Command line                | A binary for Linux, macOS and Windows on each GitHub release, or built from source with `cargo install motes-cli` |

## Install a package

Every package is published at the same version as each release. Each one runs the engine, and each can run the shipped models, search their parameters and analyse their sensitivity.

| Language     | Package on its registry                                                           | Install                           | Source                                       |
| ------------ | --------------------------------------------------------------------------------- | --------------------------------- | -------------------------------------------- |
| TypeScript   | [`@mearman/motes` on npm](https://www.npmjs.com/package/@mearman/motes)           | `npm install @mearman/motes`      | [`src`](src)                                 |
| WebAssembly  | [`@mearman/motes-wasm` on npm](https://www.npmjs.com/package/@mearman/motes-wasm) | `npm install @mearman/motes-wasm` | [`packages/motes-wasm`](packages/motes-wasm) |
| Python       | [`motes` on PyPI](https://pypi.org/project/motes/)                                | `pip install motes`               | [`crates/motes-py`](crates/motes-py)         |
| Rust         | [`motes` on crates.io](https://crates.io/crates/motes)                            | `cargo add motes`                 | [`crates/motes`](crates/motes)               |
| Command line | [`motes-cli` on crates.io](https://crates.io/crates/motes-cli)                    | `cargo install motes-cli`         | [`crates/motes-cli`](crates/motes-cli)       |

Two of these are npm packages, so choose between them:

- `@mearman/motes` is the facade: a package that re-exports the engine and adds the models, search, the editor's TypeScript type checker, the block document format and the web viewer. It depends on `@mearman/motes-wasm` at the same version.
- `@mearman/motes-wasm` is the engine alone, for code that needs no renderer, block editor or model helpers beyond the engine's own.

Each snippet below runs the registered `life` model on a grid 16 cells a side, with the starting density 0.4 and the seed 7, for 20 ticks. CI runs every program this documentation shows, as written, and compares what it prints with what is shown, and the command line's tests check the command's output. The expected result is the same everywhere:

```text
{"tick":20,"metrics":{"alive":24.0,"density":0.09375}}
```

That line is what `motes run life --param size=16 --param density=0.4 --seed 7 --ticks 20` prints, and the command line's tests check it. Each language prints the same two numbers, `alive` 24 and `density` 0.09375, in its own notation, because the engine gives the same bits on every platform.

### TypeScript

Before you start: make an empty folder, run `npm init -y` and `npm pkg set type=module` in it, then `npm install @mearman/motes`. Node 24 or later is needed. Save this as `first-run.mjs` and run `node first-run.mjs`.

```js
import { evaluateModel } from "@mearman/motes/models";

const SEED = 7;
const TICKS = 20;
// The parameters are a size of 16 cells and a starting density of 0.4.
console.log(evaluateModel("life", { size: 16, density: 0.4 }, SEED, TICKS));
```

It prints:

```text
{ alive: 24, density: 0.09375 }
```

The arguments are the model id, the parameters, the seed and the number of ticks. For the engine alone, run `npm install @mearman/motes-wasm` instead and import `evaluateModel` from it. The call is the same. The facade also exports the renderers (`@mearman/motes/web`), the editor's TypeScript type checker (`@mearman/motes/blocks`), the block document format (`@mearman/motes/document`, see [`docs/document.md`](docs/document.md)) and search (`@mearman/motes/search`).

The type checker, `@mearman/motes/blocks`, also needs TypeScript. It is an optional peer dependency, so nothing else installs it:

```sh
npm install typescript@~6.0.3
```

### Python

Before you start: make a virtual environment with `python3 -m venv .venv`, activate it with `source .venv/bin/activate` (on Windows, `.venv\Scripts\activate`), then run `pip install motes`. The package is a native wheel, and one wheel serves every supported Python version. Save the code below as `first_run.py` and run `python first_run.py`.

```python
import motes

print(motes.models.evaluate("life", seed=7, ticks=20, size=16, density=0.4))
```

It prints:

```text
{'alive': 24.0, 'density': 0.09375}
```

To write your own behaviours as Python callables, start from the runnable example in the [Python package README](crates/motes-py/README.md). The package's tests run that example.

### Rust

Before you start: run `cargo new first-run`, then `cargo add motes` inside the new folder, and replace `src/main.rs` with the code below. The `motes` crate is the engine itself, with the models and search on by default.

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

`cargo run` prints:

```text
{"alive": 24.0, "density": 0.09375}
```

`Values` lives in the search module because a model's parameters are the same type a search varies, and the crate has no shorter path for it.

### Command line

To try it without compiling, download the binary for your system from the [latest release](https://github.com/Mearman/motes/releases/latest), as [the command line's install section](crates/motes-cli/README.md#install) describes.

To build it instead, install Rust and cargo with [rustup](https://rustup.rs/). The crates need Rust 1.99 or later, so run `rustup update` if `rustc --version` reports an older one. Then `cargo install motes-cli` builds the `motes` binary from source and puts it in `~/.cargo/bin`, which rustup adds to your `PATH`. If your shell says `motes` is not found, open a new shell so it picks up that `PATH`.

```sh
motes models list
motes run life --param size=16 --param density=0.4 --seed 7 --ticks 20
```

`motes models list` prints the id of every model with its category and summary. `motes run` prints the final metrics as one JSON line, the expected result shown above. Add `--metrics-every 10` to print a line every ten ticks. The [command line README](crates/motes-cli/README.md#running-a-model) describes its other flags.

`motes link` prints the share link of a run. It carries the parameters you set with `--param`, and any parameter you leave out takes the model's default:

```sh
motes link life --param size=16 --param density=0.4 --seed 7 --tick 50
```

The link is `#/run/3.` followed by the run's state encoded as text. Decoded, that state holds `"m":"life"`, `"p":{"density":0.4,"size":16}`, `"s":7` and `"t":50`, so the link opens the app on exactly that run.

## Share a run by link

A model opens from a short address, `#/model/<id>`. As soon as its world is drawn, the address holds the whole state of what you are looking at, and follows it as you run and change it: the model, its parameters, the seed, the tick, and what is drawn and from where. Copy that address, or press "Copy link" at any time, and whoever opens it sees the model as you left it.

A link starts with `#/run/3.`. The `3` is the link format's major version, which is not the release version. A shared link opens paused, at the tick it was copied at, so press "Play" to run it on. The app refuses a link with another major version and says so. Any other link opens, and it rebuilds the same run because the engine is deterministic. GitHub Pages serves the latest build only, so there is no per-version address to pin.

The command line writes the same links. `motes link life --seed 7 --tick 50 --base-url https://mearman.uk/motes/` prints a whole URL. Here `--tick` is the position the link opens at, while `--ticks` on `motes run` and `motes search` is how many ticks to run. Without `--base-url` it prints only the fragment that follows the app's address.

## The ideas

A mote is the single primitive: one thing in a world, a record of named numbers. A patch, a turtle and a terrain generator are all motes. A patch is an anchored mote that sits in a cell of a space, such as a `cell` with an `alive` field in the Game of Life. An agent is a free mote that moves through the space, such as a `walker` with a `steps` field.

A few more terms appear throughout:

- **World:** everything that exists in one run: a space, the motes in it and the systems that act on them.
- **Space:** the shape the motes live in, such as a square grid with wrapped edges, a hexagonal grid or a sphere.
- **Cell:** one place in a space. An anchored mote sits in exactly one cell.
- **System:** a rule that runs on every mote of one kind once per tick. In this documentation a "system" is always that rule, and a ready-made world is always a "model".
- **Tick:** one step of the world, in which every system runs once.
- **Seed:** the number that starts the world's random stream. The same seed always gives the same world.
- **Model:** a ready-made world that ships with the library, with parameters you can change. `motes models list` prints the id of every model.
- **Parameter:** an input of a model, such as `size`. A model has defaults for all of its parameters.
- **Metric:** a named number measured from a world, such as `alive` or `density`.
- **Objective:** a metric to minimise or maximise in a search.
- **Searcher:** the strategy that picks which parameter values to try next, such as `random` or `genetic`.
- **Candidate:** one set of parameter values a search tries.
- **Replicate:** one run of a candidate with its own seed. A search can run each candidate more than once and average the metrics.
- **`life`:** Conway's Game of Life on a torus. Its parameters are `size` (cells along each side) and `density` (the chance a cell starts alive). Its metrics are `alive` and `density`.

The name `density` appears twice for `life`. The parameter `density` is the starting density, an input you choose. The metric `density` is the measured density after the run, an output. In a search log they are `parameters.density` and `metrics.density`.

## Run a search from the command line

A search tries many parameter values and logs one line per model run. This one searches the `density` parameter of `life` between 0.1 and 0.6, and asks for the lowest final `density` metric. With no `--out` the log goes to the terminal:

```sh
motes search life --searcher random --objective density:min \
  --param-range density=0.1:0.6 --param size=16 --ticks 20 --budget 3 --seed 3
```

It prints three lines, here with each `link` cut short:

```text
{"index":0,"candidate":0,"replicate":0,"seed":3815847871,"parameters":{"density":0.4001841981895268},"metrics":{"alive":43.0,"density":0.16796875},"link":"#/run/3.eyJtIjoi..."}
{"index":1,"candidate":1,"replicate":0,"seed":3815847871,"parameters":{"density":0.2081180552719161},"metrics":{"alive":53.0,"density":0.20703125},"link":"#/run/3.eyJtIjoi..."}
{"index":2,"candidate":2,"replicate":0,"seed":3815847871,"parameters":{"density":0.3755946296965703},"metrics":{"alive":47.0,"density":0.18359375},"link":"#/run/3.eyJtIjoi..."}
```

The `--objective` flag takes `METRIC:min` or `METRIC:minimise` to minimise a metric, and `METRIC:max` or `METRIC:maximise` to maximise it. The fields of each line are:

| Field        | Meaning                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------- |
| `index`      | The run's position in the log, counted from 0. It equals `candidate * replicates + replicate`.                |
| `candidate`  | Which set of parameter values this run tried, counted from 0.                                                 |
| `replicate`  | Which repeat of the candidate this is, counted from 0. It is always 0 unless `--replicates` is above 1.       |
| `seed`       | The seed the model received, derived from `--seed` and the replicate number.                                  |
| `parameters` | The searched parameters of this candidate. These are inputs, so `parameters.density` is the starting density. |
| `metrics`    | What the run measured. `metrics.density` is the measured density at the end of the run.                       |
| `link`       | The share link of this exact run, to append to the app's address.                                             |

The per-run `seed` is `--seed` mixed with the replicate number by a 32-bit hash (`replicate_seed` in the Rust search code), and never with the candidate. Every candidate's replicate 0 therefore gets the same seed. Candidates are compared on common random numbers, and the same seed rebuilds the same world.

The `--budget` of 3 is the most model runs to spend, so the log has three lines. A larger budget with a smarter searcher shows an actual search. This genetic search spends 24 runs, six candidates at a time, and writes the log to a file:

```sh
motes search life --searcher genetic --objective density:max \
  --param-range density=0.1:0.6 --param size=16 --ticks 20 \
  --budget 24 --population 6 --seed 3 --out search.jsonl
```

The file holds 24 lines. The run with the highest `density` metric is index 17:

```json
{
  "index": 17,
  "candidate": 17,
  "replicate": 0,
  "seed": 3815847871,
  "parameters": { "density": 0.3634206706056884 },
  "metrics": { "alive": 74.0, "density": 0.2890625 },
  "link": "#/run/3.eyJtIjoibGlmZSIs..."
}
```

Append a `link` to the app's address to watch that run. The log depends only on the flags, never on the number of threads.

Two flags help with long searches:

- `--shard i/n` runs only shard `i` of `n`, so a search can be split across machines. `motes search merge` joins the shards' logs into the whole log.
- `--resume FILE` continues from the log of an earlier run with the same flags and evaluates only the runs it lacks.

The command line README shows a search [resumed](crates/motes-cli/README.md#resuming) and one [split into shards](crates/motes-cli/README.md#sharding), and [an analysis split the same way](crates/motes-cli/README.md#sharding-an-analysis).

The nine searchers are `grid`, `random`, `lhs` (also accepted as `latin-hypercube`), `sobol`, `annealing`, `genetic`, `nsga2`, `cmaes` and `bayesian`. `motes analyse` runs Morris and Sobol sensitivity analysis. The [reference](crates/motes-cli/README.md#reference) in the command line README lists every command and flag.

The app's experiments page runs the same search in the browser and writes the same log.

## Documentation

| Part                          | Where                                                            |
| ----------------------------- | ---------------------------------------------------------------- |
| The web app and its workbench | [`docs/app.md`](docs/app.md)                                     |
| The blocks editor             | [`docs/app.md`](docs/app.md#editing-a-model-as-blocks-or-code)   |
| How the source views work     | [`docs/source-reference.md`](docs/source-reference.md)           |
| The block document format     | [`docs/document.md`](docs/document.md)                           |
| The model viewer              | [`docs/viewer.md`](docs/viewer.md)                               |
| Experiments in the app        | [`docs/experiments.md`](docs/experiments.md)                     |
| The language bindings         | [`docs/bindings.md`](docs/bindings.md)                           |
| Declaring models              | [`docs/model-api.md`](docs/model-api.md)                         |
| Developing this repository    | [`docs/development.md`](docs/development.md)                     |
| Upgrading from a release      | [`docs/upgrading.md`](docs/upgrading.md)                         |
| Releases and registry setup   | [`docs/publishing.md`](docs/publishing.md)                       |
| Rust crate                    | [`crates/motes/README.md`](crates/motes/README.md)               |
| Python package                | [`crates/motes-py/README.md`](crates/motes-py/README.md)         |
| WebAssembly package           | [`packages/motes-wasm/README.md`](packages/motes-wasm/README.md) |
| Command line                  | [`crates/motes-cli/README.md`](crates/motes-cli/README.md)       |

## Help

Questions, problems and ideas go to the [issue tracker](https://github.com/Mearman/motes/issues). The app's Help view links there as well.

## Licence

MIT
