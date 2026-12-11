# motes

Agent-based modelling with one primitive for agents and environment, in any number of dimensions, deterministic to the last bit on every platform.

A mote is the single primitive: a patch, a turtle and a terrain generator are all motes, anchored to a cell of a space or free to move through it. A world holds the motes of each kind in structure-of-arrays storage and applies systems to them tick by tick. Every random draw comes from the world's seeded generator and every elementary function from the crate's own `math` module, built only from correctly rounded arithmetic, so the same seed gives the same world, byte for byte, on every platform, and a snapshot resumes the identical run.

The crate is the headless engine of [motes](https://github.com/Mearman/motes). Its committed golden files (`tests/golden/`) pin the exact bits of the random stream, the elementary functions, the spaces, the transfers and whole simulated worlds, and CI checks them on Linux, macOS and Windows.

## Features

Both features are on by default; the core engine needs neither, and `default-features = false` builds it without `serde`.

- `search`: parameter search over a model's inputs (`motes::search`). Parameter spaces with real, logarithmic, integer and choice parameters mapped to and from the unit cube; objectives with optional constraint bounds; replicated runs with common random numbers and confidence intervals; Pareto ranking; the `Searcher` trait every search strategy implements, with its state saved and restored as JSON; and `run_search`, whose log of every model run resumes an interrupted search to the identical result, whatever order an `Executor` completes the runs in.
- `models`: the library of shipped models (`motes::model`), each a `ModelDefinition` whose parameters are a search space, so the same declaration drives an interface, a search and the stored baselines.

## Licence

MIT
