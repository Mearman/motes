# motes

Agent-based modelling with one primitive for agents and environment, in any number of dimensions, deterministic to the last bit on every platform.

A mote is the single primitive: a patch, a turtle and a terrain generator are all motes, anchored to a cell of a space or free to move through it. A world holds the motes of each kind in structure-of-arrays storage and applies systems to them tick by tick. Every random draw comes from the world's seeded generator and every elementary function from the crate's own `math` module, built only from correctly rounded arithmetic, so the same seed gives the same world, byte for byte, on every platform, and a snapshot resumes the identical run.

The crate is the headless engine of [motes](https://github.com/Mearman/motes). Its committed golden files (`tests/golden/`) pin the exact bits of the random stream, the elementary functions, the spaces, the transfers and whole simulated worlds, and CI checks them on Linux, macOS and Windows.

## Features

Both features are on by default; the core engine needs neither, and `default-features = false` builds it without `serde`.

- `search`: parameter search over a model's inputs (`motes::search`). Parameter spaces with real, logarithmic, integer and choice parameters mapped to and from the unit cube; objectives with optional constraint bounds; replicated runs with common random numbers and confidence intervals; Pareto ranking; the `Searcher` trait every search strategy implements, with its state saved and restored as JSON; and `run_search`, whose log of every model run resumes an interrupted search to the identical result, whatever order an `Executor` completes the runs in.
- `models`: the library of shipped models (`motes::model`), each a `ModelDefinition` whose parameters are a search space, so the same declaration drives an interface, a search and the stored baselines.

## Model baselines

Every shipped model has a stored baseline in `tests/baselines/models.json`: the metrics it reaches from its default parameters with seed 1 after its own `baseline_ticks`, and the readout of each of its agent layers then (the number of motes and an FNV-1a digest of each array). Each metric is kept twice, as the 16 hex digits of its bit pattern (which the test compares) and as a readable JSON number. The `models` integration test checks that every registered model reproduces its baseline exactly, has finite metrics and a unique id, draws every free kind through an agent layer of fields the kind has, and that the file lists exactly the registered models. After a deliberate change to a model, regenerate the file and review the diff, since a baseline moving is a behaviour change:

```sh
cargo run -p motes --example baselines
```

## Licence

MIT
