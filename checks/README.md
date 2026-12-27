# Checks of the shipped models

> What each shipped model is meant to do, written as criteria its default parameters must meet, and the searches the defaults were chosen from. It is for anyone who changes a model or its defaults.

Each JSON file here is a check file of [`motes check`](../crates/motes-cli/README.md#checking-models), named by the model's id. Its `behaviour` says in words what the model exists to show. Its cases say what the metrics must read for that to be so:

- **At the defaults:** the behaviour appears and lasts, at every one of several seeds and over runs of at least ten times the model's baseline. Where the rules draw nothing at random after the start, the seeds still change the world they start from.
- **Around the defaults:** a case with a `perturb` also runs with each numeric parameter moved down and up by that share of its value, so a default never sits on the edge of its region.
- **For each choice a model offers:** a boundary, a neighbourhood, a rule or a number of dimensions has a case of its own where the behaviour must hold there too.
- **As a control:** a case with the mechanism switched off shows that the criteria tell the behaviour from its absence.

Run them with the command line built from this checkout:

```sh
cargo run --release -p motes-cli -- check checks/*.json --jobs 4
```

CI runs the same command. `crates/motes-host/tests/stock_models.rs` fails for a model without a check file, a file that judges no long run at the defaults, or one that asks for more work than its bound.

## Changing a default

Choose a value from the middle of the region where the criteria hold, not the best point of a search. The library's own searches map the region: `--observe` measures what a metric does while a run lasts, and `--aggregate worst` makes a bound hold at every seed.

[`searches.json`](searches/searches.json) holds the searches behind the defaults that were chosen this way, each a `motes search` command with the question it answers. A search is deterministic, so its command gives the same log on every platform. `crates/motes-cli/tests/cli/searches.rs` checks that every one still parses and names a model, parameters and metrics that exist.

A default is written in the model's Rust source and in its document under `src/models/documents`, and the stored baselines and digests follow from it. [Developing motes](../docs/development.md#changing-a-models-defaults) lists what to regenerate.
