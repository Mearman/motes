# motes-cli

`motes` is the command line of [motes](https://github.com/Mearman/motes): it runs the scenario models the library ships, searches their parameters with nine strategies and measures how sensitive a metric is to them. Every command is deterministic, so the same arguments give the same bytes on every platform, and a long search can be split into shards and merged back into exactly the log one process would have written.

Each example below runs as a test: a line starting with `$ motes` is executed, and the lines under it, when there are any, are exactly what it prints.

## Synopsis

```text
motes models list [--json]
motes models show <model> [--json]
motes run <model> [--param NAME=VALUE ...] [--seed N] [--ticks N] [--snapshot FILE] [--metrics-every K] [--resume FILE]
motes search <model> --searcher <grid|random|lhs|sobol|annealing|genetic|nsga2|cmaes|bayesian> --objective METRIC:min|max ... --budget N --param-range NAME=RANGE ... [options]
motes search merge SHARD... [--out FILE] [--expect N]
motes analyse <model> --method <morris|sobol> --objective METRIC --param-range NAME=RANGE ... [options]
motes link <model> [--param NAME=VALUE ...] [--seed N] [--tick N] [--base-url URL]
motes digest <model> [--param NAME=VALUE ...] [--seed N] [--ticks N]
```

`motes <command> --help` prints the flags and examples of one command. Standard output carries the result; errors are one line on standard error. The exit status is 0 on success, 1 when the work failed (a file cannot be read, a log is incomplete, the library refused a run) and 2 when the command line is wrong (an unknown model, a malformed or out-of-range value, a bad shard such as `0/3`).

## Models

`motes models list` prints one line per model with its id, category, title and summary, or a JSON array with `--json`. `motes models show` prints a model's parameters with their ranges and defaults, its layers, the metrics it reports (the names `--objective` takes) and the length of its stored baseline.

```console
$ motes models show life
life: Game of Life (lattice)
Conway's Game of Life on a torus: births, survival and death from the count of living neighbours.

Parameters
  density  real 0 to 1, default 0.3
  size     integer 8 to 256, default 48

Layers
  Alive (cell.alive, binary palette, 0 to 1)

Metrics
  alive, density

The baseline runs 60 ticks.
$ motes models list --json
```

## Running a model

`motes run` builds a model with `--param` values over its defaults and the world seed `--seed` (default 1), runs `--ticks` ticks (default the model's baseline length) and prints the final metrics as one JSON line, `{"tick":T,"metrics":{...}}`. `--metrics-every K` also prints a line at every multiple of K ticks on the way.

```console
$ motes run life --seed 7 --ticks 30 --metrics-every 10
{"tick":10,"metrics":{"alive":454.0,"density":0.1970486111111111}}
{"tick":20,"metrics":{"alive":347.0,"density":0.1506076388888889}}
{"tick":30,"metrics":{"alive":372.0,"density":0.16145833333333334}}
$ motes run life --param size=16 --param density=0.4 --seed 7 --ticks 20
{"tick":20,"metrics":{"alive":24.0,"density":0.09375}}
```

`--snapshot FILE` saves the final world. `--resume FILE` loads a snapshot made by a run of the same model, parameters and seed and continues it for `--ticks` further ticks, so running 15 ticks, saving, and resuming for 15 more prints exactly what running 30 ticks does.

```console
$ motes run life --seed 7 --ticks 30
{"tick":30,"metrics":{"alive":372.0,"density":0.16145833333333334}}
$ motes run life --seed 7 --ticks 15 --snapshot half.bin
{"tick":15,"metrics":{"alive":412.0,"density":0.17881944444444445}}
$ motes run life --seed 7 --ticks 15 --resume half.bin
{"tick":30,"metrics":{"alive":372.0,"density":0.16145833333333334}}
```

## Digest

`motes digest` runs a model and prints the 64-bit FNV-1a hash of its snapshot bytes as 16 hexadecimal digits. Two platforms that print the same digest hold bit-identical worlds.

```console
$ motes digest life --seed 7 --ticks 100
b1b91cd9782406aa
```

## Share links

`motes link` prints the URL fragment that opens a run in the web app, in the encoding the app itself uses; parameters not given by `--param` take their defaults. With `--base-url` it prints a whole URL.

```console
$ motes link life --seed 7 --tick 50
#/run/1.eyJtIjoibGlmZSIsInAiOnsiZGVuc2l0eSI6MC4zLCJzaXplIjo0OH0sInMiOjcsInQiOjUwLCJ2Ijp7ImEiOlswLDFdLCJmIjpbMjQsMjRdLCJsIjowfX0
$ motes link life --param size=16 --base-url https://mearman.github.io/motes/
https://mearman.github.io/motes/#/run/1.eyJtIjoibGlmZSIsInAiOnsiZGVuc2l0eSI6MC4zLCJzaXplIjoxNn0sInMiOjEsInQiOjAsInYiOnsiYSI6WzAsMV0sImYiOls4LDhdLCJsIjowfX0
```

## Searching

`motes search` explores the parameters that have a range (`--param-range NAME=MIN:MAX` for a real or integer parameter, `NAME=A,B,C` to choose among values; a range keeps the scale of the parameter it narrows) and keeps the others at their defaults or at their `--param` value. `--objective METRIC:min` or `METRIC:max` says what to optimise: one objective for annealing, genetic, cmaes and bayesian, any number for grid, random, lhs, sobol and nsga2. `--budget N` is the most model runs to spend, `--replicates R` runs each candidate R times with seeds shared between candidates and averages them, `--seed S` seeds the search and `--ticks` sets the length of each run. The tuning flags are few: `--levels` for grid, `--population` for genetic, nsga2 and cmaes, and `--initial-temperature`, `--final-temperature` and `--step-size` for annealing.

Every model run is one line of JSON with its `index` in the log, its `candidate` and `replicate`, the `seed` the model received, the searched `parameters`, the `metrics` and a `link` that opens the run in the web app. The log is a deterministic function of the flags and does not depend on `--jobs`, the number of worker threads. `--out FILE` writes the log to a file instead of standard output, and `--csv FILE` also writes it as CSV.

```console
$ motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --param size=8 --ticks 5 --budget 2 --seed 3
{"index":0,"candidate":0,"replicate":0,"seed":3815847871,"parameters":{"density":0.4001841981895268},"metrics":{"alive":7.0,"density":0.109375},"link":"#/run/1.eyJtIjoibGlmZSIsInAiOnsiZGVuc2l0eSI6MC40MDAxODQxOTgxODk1MjY4LCJzaXplIjo4fSwicyI6MzgxNTg0Nzg3MSwidCI6NSwidiI6eyJhIjpbMCwxXSwiZiI6WzQsNF0sImwiOjB9fQ"}
{"index":1,"candidate":1,"replicate":0,"seed":3815847871,"parameters":{"density":0.2081180552719161},"metrics":{"alive":33.0,"density":0.515625},"link":"#/run/1.eyJtIjoibGlmZSIsInAiOnsiZGVuc2l0eSI6MC4yMDgxMTgwNTUyNzE5MTYxLCJzaXplIjo4fSwicyI6MzgxNTg0Nzg3MSwidCI6NSwidiI6eyJhIjpbMCwxXSwiZiI6WzQsNF0sImwiOjB9fQ"}
```

The searchers are `grid`, `random`, `lhs` (Latin hypercube), `sobol` (scrambled Sobol sequence), `annealing`, `genetic`, `nsga2`, `cmaes` and `bayesian`. `--batch-size B` is how many candidates the searcher proposes at once, which is part of what makes a search reproducible.

```console
$ motes search life --searcher grid --objective density:min --param-range density=0.1:0.6 --param-range size=8:16 --ticks 5 --budget 16 --out grid.jsonl
$ motes search life --searcher genetic --objective density:max --param-range density=0.1:0.6 --param size=8 --ticks 5 --budget 32 --population 8 --jobs 2 --out genetic.jsonl --csv genetic.csv
```

### Resuming

`--resume FILE` reads the log of an earlier run with the same flags, which may be cut short anywhere, and evaluates only the runs it lacks; the result is the log an uninterrupted search writes. A log whose records do not match what the new flags would have run (another seed, other ranges, a different batch size) is refused with an error.

```console
$ motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --param size=8 --ticks 5 --budget 10 --out ten.jsonl
$ motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --param size=8 --ticks 5 --budget 20 --resume ten.jsonl --out twenty.jsonl
$ motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --param size=8 --ticks 5 --budget 20 --out direct.jsonl
```

### Sharding

The log of a search is numbered from 0 by `index = candidate * replicates + replicate`. `--shard i/n` (with 1 <= i <= n) keeps only the records whose index leaves remainder `i - 1` on division by `n`. The shards are disjoint and cover every record, so merging all `n` of them with `motes search merge` gives the unsharded log byte for byte: the merge sorts the lines by index, keeps each line as it is, and fails when an index is missing or appears twice, when a candidate lacks replicates, or when `--expect N` does not match the count.

`grid`, `random`, `lhs` and `sobol` propose the same candidates whatever the results, so a shard skips every record that is not its own and the shards share the work. The adaptive searchers (`annealing`, `genetic`, `nsga2`, `cmaes`, `bayesian`) choose each batch from the results of the last, so a shard has to run every record to reach the same candidates and only keeps its own slice: it reproduces its part of the log exactly but is not faster. Every shard must be given the same flags, `--batch-size` included.

```console
$ motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --param size=8 --ticks 5 --budget 12 --shard 1/3 --out s1.jsonl
$ motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --param size=8 --ticks 5 --budget 12 --shard 2/3 --out s2.jsonl
$ motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --param size=8 --ticks 5 --budget 12 --shard 3/3 --out s3.jsonl
$ motes search merge s1.jsonl s2.jsonl s3.jsonl --expect 12 --out merged.jsonl
```

## Sensitivity analysis

`motes analyse` measures how sensitive a metric is to the ranged parameters and prints one JSON object with the parameters in the model's order. `--method morris` is Morris screening: `--samples` trajectories (default 10) over `--levels` levels (default 4), reporting each parameter's `mu`, `mu_star`, `sigma` and elementary `effects`. `--method sobol` is Sobol analysis by the Saltelli scheme: `--samples` rows (default 64), reporting each parameter's `first_order` and `total` indices with confidence intervals. `--replicates`, `--seed`, `--ticks` and `--jobs` are as for a search.

```console
$ motes analyse life --method morris --objective density --param-range density=0.1:0.6 --param-range size=8:12 --samples 3 --ticks 5
{"method":"morris","metric":"density","seed":1,"replicates":1,"ticks":5,"samples":3,"levels":4,"parameters":[{"name":"density","mu":0.06296551372308949,"mu_star":0.21172584430160188,"sigma":0.24778588521267716,"effects":[0.20833333333333334,-0.22314049586776857,0.2037037037037037]},{"name":"size","mu":0.07134077517600244,"mu_star":0.07134077517600244,"sigma":0.03943692753163366,"effects":[0.04629629629629629,0.11680010330578514,0.05092592592592594]}]}
$ motes analyse life --method sobol --objective density --param-range density=0.1:0.6 --param-range size=8:12 --samples 8 --ticks 5 --jobs 2
```

## Determinism

Arithmetic goes through the library's exact functions, floats are printed with the shortest digits that read back to the same bits, and no output depends on a hash order, the clock, the number of threads or the platform. The digest of a run and the log of a search are therefore comparable across machines.
