# The language bindings

The Rust crate [`motes`](../crates/motes) is the one implementation of the headless library. The npm package [`@mearman/motes-wasm`](../packages/motes-wasm) and the Python package [`motes`](../crates/motes-py) expose it in two parts: the engine (spaces, worlds and behaviours written in the host language), and the library's registered scenario models with its search and sensitivity analysis, as plain data. This page describes the second part, which both packages share through the crate [`motes-host`](../crates/motes-host).

## One surface, written once

`motes-host` holds everything the two packages expose about models and search, and each package is a thin layer over it, so they cannot drift apart:

- `scenario`: the registry described as data (`listModels` / `motes.models.list`), and a model's world with metrics, snapshots, its space (dimensions, cell count, cell centres, axis sizes, the cell containing a point), layer readout, and each agent layer's motes (positions and the fields the model declares for colour, size and heading).
- `request`: a search or analysis as plain data, read from JSON text straight into typed structs. Text is never read through `serde_json::Value`, whose objects sort their keys, because the order of a space's parameters is part of the search.
- `stepped`: a search driven a step at a time, shard numbering and the merge of shard logs.
- `summary`: the statistics of a search's log, finished or still growing: averaged metrics, the objectives the searcher is told, feasibility, non-dominated rank and replicate confidence intervals (`summariseLog` / `motes.search.summarise`).
- `analysis`: Morris and Sobol analysis in two steps, the design's runs and then the indices.

Options and results have the same keys in both packages (camelCase, such as `batchSize`), so a search configured for one runs unchanged in the other and in the `motes` command line, whose `--shard i/n` numbering the shards share. Every double crosses with its bits: results are the engine's JSON text parsed by `JSON.parse` or `json.loads`, and requests are written by `json.dumps` or by the TypeScript layer's writer, which keeps the `-0` that `JSON.stringify` drops. New models need no binding change: both packages enumerate the registry.

## Searches a step at a time

A browser runs WebAssembly on one thread, so a search over a pool of Web Workers cannot hand the library's driver an executor that waits for results. Instead `createSearch` (or `motes.search.create`) hands out runs with `ask`, takes records back in any order with `tell`, and can perform a batch in place with `runBatch`. A worker performs a run of a registered model with `evaluateRun(options, run)` on its own copy of the package.

The step search does not reimplement the driver. Each time a batch completes it replays the library's `resume_from` over every record known so far, through an executor that answers known runs from the log and stops at the first batch holding a run it has not been told; the runs of that batch are the ones handed out. The log is therefore the one `run_search` writes, whatever order the records arrive in. The cost is one replay of the searcher (never of the model) per completed batch, so `b` batches replay `b (b + 1) / 2` batches of searcher work in all.

A shard keeps the runs whose log position `candidate * replicates + replicate` leaves remainder `index - 1` on division by `count`. The grid, random, Latin hypercube and Sobol searchers propose the same candidates whatever the results, so a shard skips the runs of other shards; the adaptive searchers need every result to reach the same candidates, so their shards perform every run and keep their own. `mergeLogs` (or `motes.search.merge`) joins every shard's log into the whole one and refuses a gap or a duplicate.

## What the tests pin

The committed baselines (`crates/motes/tests/baselines/models.json`: each model's metrics and, for each agent layer, the number of motes and a digest of every array of its readout) and search goldens (`crates/motes/tests/golden/search.json` and the search and sensitivity entries of `search_numeric.json`) are reproduced to the bit by `motes-host`'s own tests, by the WebAssembly package under Node and in Chromium, Firefox and WebKit (on a page and in a module worker), and by the wheel on Linux, macOS and Windows. Every search runs through the step API with its runs completed in a shuffled order. The `linearAlgebra` and `gaussianProcess` entries of `search_numeric.json` pin numerical building blocks that no search option reaches, so the bindings do not reproduce them. The clean-consumer smoke test also runs a registered model from each packed artefact and requires the same digest of its metrics everywhere.
