# The language bindings

> The npm package `@mearman/motes-wasm` and the Python package `motes` expose the Rust engine to other languages. This page is for contributors and for users who want to know how the two packages stay identical.

The Rust crate [`motes`](../crates/motes) is the one implementation of the headless library. The npm package [`@mearman/motes-wasm`](../packages/motes-wasm) and the Python package [`motes`](../crates/motes-py) expose it in two parts:

- The engine: spaces, worlds and behaviours written in the host language.
- The library's registered scenario models, with its search and sensitivity analysis, as plain data.

This page describes the second part. Both packages share it through the crate [`motes-host`](../crates/motes-host).

## One surface, written once

`motes-host` holds everything the two packages expose about models and search. Each package is a thin layer over it, so they cannot drift apart. Its modules are:

- `scenario`: the registry described as data (`listModels` or `motes.models.list`). It also gives a model's world with metrics, snapshots (v3 diff-only), its `SpaceDescription` (avoiding eager `centres` allocations on billion-cell spaces), tiered/windowed projections (`tierCount`, `tierSpace`, `tierView` for the tier a kind is drawn on, `orbitalFrame`, `segmentFrame`, `inspectSegmentCell`, and `centreOf` for one cell's place), and layer readouts. All cell identifiers use validated 64-bit `CellId` integers (`< 2^53`), alongside sparse chunked kinds, multi-channel delayed `Link`s, deterministic `Signal` queues, `NetworkSpace`, `TopopolisSpace`, `OrbitalSystemSpace`, `ContinuousSpace` with radius queries, and coupled `Atlas` hierarchies. The readout covers each agent layer's motes: positions and the fields the model declares for colour, size and heading.
- `request`: a search or analysis as plain data, read from JSON text straight into typed structs. Text is never read through `serde_json::Value`, whose objects sort their keys. The order of a space's parameters is part of the search, so sorting would change it.
- `stepped`: a search driven a step at a time, shard numbering and the merge of shard logs.
- `summary`: the statistics of a search's log, finished or still growing (`summariseLog` or `motes.search.summarise`). They are averaged metrics, the objectives the searcher is told, feasibility, non-dominated rank and replicate confidence intervals.
- `analysis`: Morris and Sobol analysis in two steps, the design's runs and then the indices.

Options and results have the same keys in both packages, in camelCase, such as `batchSize`. A search configured for one therefore runs unchanged in the other. The `motes` command line runs the same search with each option written as a flag, and the names of searchers and directions are accepted everywhere: `latin-hypercube` or `lhs`, `minimise` or `min`, and `maximise` or `max`. The shards share one numbering, `--shard i/n`.

Every double crosses with its bits:

- Results are the engine's JSON text, parsed by `JSON.parse` or `json.loads`.
- Requests are written by `json.dumps` or by the TypeScript layer's writer. That writer keeps the `-0` that `JSON.stringify` drops.

New models need no binding change, because both packages enumerate the registry.

An option `observe` (`{ from, every }`) samples each run on its way and gives every metric its statistics, and `aggregate` (`"mean"` or `"worst"`) says how a candidate's replicates become the value of an objective. The [command line README](../crates/motes-cli/README.md#observing-runs) names the statistics. A caller that performs the runs itself hands the samples it read and the metrics at the end to `observedMetrics(samples, last)` (`motes.search.observed` in Python), which gives the names and bits of the engine's own observed runs.

## Searches a step at a time

A browser runs WebAssembly on one thread. A search over a pool of Web Workers therefore cannot hand the library's driver an executor that waits for results.

Instead `createSearch` (or `motes.search.create`) hands out runs with `ask` and takes records back in any order with `tell`. It can also perform a batch in place with `runBatch`. A worker performs a run of a registered model with `evaluateRun(options, run)` on its own copy of the package.

The step search does not reimplement the driver. Each time a batch completes, it replays the library's `resume_from` over every record known so far. The executor it uses answers known runs from the log. It stops at the first batch holding a run it has not been told, and the runs of that batch are the ones handed out. The log is therefore the one `run_search` writes, whatever order the records arrive in.

The cost is one replay of the searcher, never of the model, per completed batch. So `b` batches replay `b (b + 1) / 2` batches of searcher work in all.

A shard keeps the runs whose log position `candidate * replicates + replicate` leaves remainder `index - 1` on division by `count`. Two kinds of searcher behave differently:

- The grid, random, Latin hypercube and Sobol searchers propose the same candidates whatever the results, so a shard skips the runs of other shards.
- The adaptive searchers need every result to reach the same candidates, so their shards perform every run and keep their own.

`mergeLogs` (or `motes.search.merge`) joins every shard's log into the whole one. It refuses a gap or a duplicate.

Every record of a search or analysis over a registered model has a share link that opens its run in the web app, the `link` `motes search` writes in the record's row: `recordLink(options, record, baseUrl?)` and `recordLinks(options, records, baseUrl?)` (`motes.search.link` and `motes.search.links` in Python, with `base_url`) give it, from the same options the search ran with. `shareLink({ model, values, seed, tick }, baseUrl?)` (`motes.models.link(model, values, seed=..., tick=..., base_url=...)`) gives the link of any run of a model, the text `motes link` prints. The command line and both packages call one encoder, `motes::model::link` in the Rust crate, and their tests compare it with the committed reference the web app's own encoder wrote (`crates/motes-cli/tests/fixtures/link-reference.json`) and with the logs `motes search` wrote (`app/test/fixtures/cli`). A search over a `space` opens no model, so its runs have no link.

A sensitivity analysis shards the same way. Its design is the same whatever the results, so a shard performs only its own runs: the run of design point `p` and replicate `r` is at position `p * replicates + r` and belongs to the shard `index` of `count` when the position leaves remainder `index - 1` on division by `count`. An analysis request takes the same `shard` key as a search; `analysisRuns` then gives only the shard's runs, `analyseShard` (`motes.search.analyse_shard`) performs them and returns their records, and `mergeAnalysisLogs` (`motes.search.merge_analysis`) turns the records of every shard into the indices of the unsharded analysis, bit for bit. It refuses a gap, a duplicate or a record that is not a run of the design. `analysisFinish` takes the records of the whole design and ignores the shard.

## What the tests pin

A single schema-locked manifest, `crates/motes/tests/golden/v3_manifest.json` (`formatVersion: 3` and `schemaHash`), pins every layer:

- Layer-A primitives (`maths`, `rng`, `noise`, `transfers`), `spaces` (`cubic`, `hex`, `geodesic`, `network`, `topopolis`, `orbital`, `continuous`), and golden `worlds`, among them walkers that draw with their pens on every kind of space.
- Registered model `baselines` (metrics and agent-layer readouts), `search` and `searchNumeric` goldens, and `crossLanguageModels` snapshot digests.

They are reproduced to the bit by all suites:

- `motes` (`golden` and `invariants`) and `motes-host` tests.
- The WebAssembly package, under Node and in Chromium, Firefox and WebKit, on a page and in a module worker.
- The Python wheel and Pyodide runtime, on Linux, macOS and Windows.
- `motes-cli` snapshot links and `run` outputs.

Every search runs through the step API with its runs completed in a shuffled order.

The `linearAlgebra` and `gaussianProcess` entries of `searchNumeric` pin numerical building blocks that no search option reaches, so the bindings do not reproduce them.

The clean-consumer smoke test also runs a registered model from each packed artefact. It requires the same digest of its metrics everywhere.
