# motes

Agent-based modelling with one primitive for agents and environment, in any number of dimensions, deterministic to the last bit on every platform.

A mote is the single primitive: a patch, a turtle and a terrain generator are all motes, anchored to a cell of a space or free to move through it. A world holds the motes of each kind in structure-of-arrays storage and applies systems to them tick by tick. Every random draw comes from the world's seeded generator and every elementary function from the crate's own `math` module, built only from correctly rounded arithmetic, so the same seed gives the same world, byte for byte, on every platform, and a snapshot resumes the identical run.

The crate is the headless engine of [motes](https://github.com/Mearman/motes). Its committed golden files (`tests/golden/`) pin the exact bits of the random stream, the elementary functions, the spaces, the transfers and whole simulated worlds, and CI checks them on Linux, macOS and Windows.

## Features

Both features are on by default; the core engine needs neither, and `default-features = false` builds it without `serde`.

- `search`: parameter search over a model's inputs (`motes::search`). Parameter spaces with real, logarithmic, integer and choice parameters mapped to and from the unit cube; objectives with optional constraint bounds; replicated runs with common random numbers and confidence intervals; Pareto ranking; the `Searcher` trait every search strategy implements, with its state saved and restored as JSON; and `run_search`, whose log of every model run resumes an interrupted search to the identical result, whatever order an `Executor` completes the runs in.
- `models`: the library of shipped models (`motes::model`), each a `ModelDefinition` whose parameters are a search space, so the same declaration drives an interface, a search and the stored baselines.

## Searching a model and checking an answer

`observe_model` runs a model and samples it on its way, which gives each metric statistics over the samples (`sheep.min` is the fewest sheep in any of them). `Aggregate` says how the runs of one candidate become the value a search compares: their mean, or the worst of them. `run_check` then says whether one set of values holds up: whether each criterion is met under several seeds, there and a small step away along every parameter.

Run `cargo new lasting`, then `cargo add motes` inside the new folder, replace `src/main.rs` with the code below and run `cargo run`:

```rust
use motes::model::{model_by_id, observe_model};
use motes::search::check::{CheckOptions, Criterion, run_check};
use motes::search::objective::{Aggregate, Direction, ObjectiveSpec};
use motes::search::observe::Observation;
use motes::search::parameter::{ParameterSpace, ParameterSpec, Values};
use motes::search::run::{Model, SearchOptions, SequentialExecutor, run_search};
use motes::search::searchers::random::RandomSearcher;
use std::sync::Arc;

const TICKS: u64 = 60;
const BUDGET: usize = 8;
const REPLICATES: u32 = 2;
const SEED: u32 = 1;

fn main() -> motes::Result<()> {
    let model = model_by_id("predator-prey")?;
    // Every run is on a small world, and is read every 5 ticks from tick 20.
    let window = Some(Observation { from: 20, every: 5 });
    let evaluate: Arc<Model> = Arc::new(move |values: &Values, seed: u32| {
        observe_model(&model, &values.clone().with("size", 32.0), seed, TICKS, window)
    });
    let space = ParameterSpace::new().with("sheep_reproduction", ParameterSpec::real(0.05, 0.2));

    // The value under which the sheep never run low, judged by the worse of two runs.
    let search = SearchOptions::new(
        space.clone(),
        vec![ObjectiveSpec::new("sheep.min", Direction::Maximise)],
        Arc::new(|context| Ok(Box::new(RandomSearcher::new(context.clone())?))),
        evaluate.clone(),
        BUDGET,
        REPLICATES,
        SEED,
    )
    .with_aggregate(Aggregate::Worst);
    let found = run_search(&search)?;
    println!("{} runs of {} candidates", found.log.len(), found.evaluations.len());

    // Whether a value keeps at least 10 sheep under 3 seeds, there and 10% either side.
    let points = run_check(&CheckOptions {
        space,
        values: Values::new().with("sheep_reproduction", 0.14),
        criteria: vec![Criterion {
            metric: "sheep.min".to_owned(),
            at_least: Some(10.0),
            at_most: None,
            share: None,
        }],
        evaluate,
        seed: SEED,
        replicates: 3,
        perturb: Some(0.1),
        executor: Arc::new(SequentialExecutor),
    })?;
    for (point, place) in points.iter().zip(["there", "10% below", "10% above"]) {
        for sheep in &point.criteria {
            println!("{place}: {} sheep at the fewest, passed: {}", sheep.lowest, sheep.passed);
        }
    }
    Ok(())
}
```

It prints:

```text
8 runs of 4 candidates
there: 100 sheep at the fewest, passed: true
10% below: 91 sheep at the fewest, passed: true
10% above: 111 sheep at the fewest, passed: true
```

## Model baselines and unified manifest

Every shipped model's baseline metrics and agent-layer readouts (after `baseline_ticks`, at every seed of `BASELINE_SEEDS` in `motes-fixtures`, keyed by seed under each model) live alongside the engine primitives, space fixtures, search goldens, and cross-language digests inside the single schema-locked `tests/golden/v3_manifest.json` (`formatVersion: 3` and `schemaHash`). Each metric is kept twice, as the 16 hex digits of its bit pattern (which tests compare) and as a canonical JSON number. The `models` and `invariants` integration tests check conservation ledgers, observation invariance, sparse-vs-dense bit identity, bounded memory at `1,800,000`-segment scale, pause/resume snapshot parity, finite metrics, unique IDs, and every registered model's baseline at every baseline seed. After a deliberate change to a model or the engine, regenerate the manifest and review the diff:

```sh
cargo run -p motes --example golden
```

## Licence

MIT
