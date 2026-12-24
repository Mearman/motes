# motes-cli

> The `motes` command line runs the scenario models of the motes library, searches their parameters and measures their sensitivity, deterministically. It is for anyone scripting experiments or checking results across machines.

`motes` is the command line of [motes](https://github.com/Mearman/motes): it runs the scenario models the library ships, searches their parameters with nine strategies and measures how sensitive a metric is to them. Every command is deterministic, so the same arguments give the same bytes on every platform, and a long search can be split into shards and merged back into exactly the log one process would have written.

Each example below runs as a test: a line starting with `$ motes` is executed, and the lines under it, when there are any, are exactly what it prints.

Contents: [Install](#install), [Synopsis](#synopsis), [Models](#models), [Running a model](#running-a-model), [Digest](#digest), [Share links](#share-links), [Searching](#searching), [Sensitivity analysis](#sensitivity-analysis), [Reference](#reference), [Determinism](#determinism), [Licence](#licence).

## Install

Install Rust and cargo with [rustup](https://rustup.rs/). The crate needs Rust 1.99 or later, so run `rustup update` when `rustc --version` reports an older version. Then build the `motes` binary from source:

```sh
cargo install motes-cli
```

Releases publish no prebuilt binaries. Check the install with `motes --version`, then try `motes models list`.

## Synopsis

```text
motes models list [--json]
motes models show <model> [--json]
motes run <model> [--param NAME=VALUE ...] [--seed N] [--ticks N] [--snapshot FILE] [--metrics-every K] [--resume FILE] [--tier N] [--segment S] [--drawing]
motes search <model> --searcher <grid|random|lhs|sobol|annealing|genetic|nsga2|cmaes|bayesian> --objective METRIC:min|max ... --budget N --param-range NAME=RANGE ... [options]
motes search merge SHARD... [--out FILE] [--expect N]
motes analyse merge SHARD... [--out FILE]
motes analyse <model> --method <morris|sobol> --objective METRIC --param-range NAME=RANGE ... [options]
motes link <model> [--param NAME=VALUE ...] [--seed N] [--tick N] [--base-url URL]
motes digest <model> [--param NAME=VALUE ...] [--seed N] [--ticks N]
```

`motes <command> --help` prints the flags and examples of one command, and the [Reference](#reference) lists every flag. Standard output carries the result; errors are one line on standard error, and one about a value names its flag, as in `--param size=9999: life.size: 9999 is outside [8, 256]`. A command that writes over an existing file (`--out`, `--snapshot`, `--csv`) does so and says `motes: replaced FILE` on standard error. The exit status is 0 on success, 1 when the work failed (a file cannot be read, a log is incomplete, the library refused a run) and 2 when the command line is wrong (an unknown model, a malformed or out-of-range value, a bad shard such as `0/3`).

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

For multi-tier models such as `heavens-river`, `--tier N` validates the tier index and includes a `tierSpace` summary in the final line, and `--segment S` performs a pure projection of segment `S` on the first model layer and includes `segmentFrame` without mutating simulation state or snapshots. A model that declares no segment templates, climate zones or day phase has no `templateId`, `climateZone` or `dayPhase` key in `segmentFrame`: the key is left out, not set to `null`.

```console
$ motes run heavens-river --ticks 20 --tier 1
{"tick":20,"metrics":{"active_segments":0.0,"boojums":9.0,"crew":8.0,"focus_alert":0.6213349879090152,"focus_resistance":0.1548236686449816,"focus_tech":0.20366039306084868,"interior_mean_surv":0.6236659800500063,"interior_mean_tech":0.2029358525409853,"interior_mean_wind":0.11666666666666581,"monorail_pods":8.0,"orbital_heat":40384.0,"patch_heat":331264.0,"patch_water":1596.0,"quin_ir":0.12415079247827762,"quinlans":24.0,"wildlife":16.0},"tierSpace":{"tier":1,"dimensions":3,"cellCount":1800000,"axisSizes":[1800000,1,1],"spaceKind":{"kind":"topopolis","strands":3,"twists":2,"segments":1800000,"segmentLengthMiles":560.0,"tubeRadiusMiles":56.0,"orbitRadiusAu":1.0,"braidRadiusAu":0.08,"axialCells":1,"circumferentialCells":1,"radialShells":1}}}
$ motes run heavens-river --ticks 20 --tier 1 --segment 900000
```

### Drawings

A model whose motes carry pens leaves a drawing: every stroke a mote drew with its pen down and has not cleared. `--drawing` adds it to the final line as `strokes`, in the order drawn, each with the `mote` that drew it, the `tick` it was drawn in (a run's first tick is tick 0), its `start` and `end` points, and its pen's `colour` (a class of the app's categorical palette) and `width`. These are the fields of a `Stroke` in the Python and WebAssembly packages. A model that never draws prints an empty list, and without the flag the line is as above. The drawing is that of the primary world, tier 0 of a model with tiers. The walkers of `trails` draw their recent paths, as those of `hex-trails` do on a hexagonal lattice, and a move across the seam of the torus is drawn as two strokes, one on each side, as mote 65's move in tick 1 is:

```console
$ motes run trails --param size=8 --param walkers=2 --seed 7 --ticks 3 --drawing
{"tick":3,"metrics":{"explored":6.0,"trail":6.0},"strokes":[{"mote":65,"tick":0,"start":[1.0,5.0],"end":[0.0,5.0],"colour":1,"width":0.3},{"mote":64,"tick":0,"start":[5.0,6.0],"end":[5.0,5.0],"colour":0,"width":0.3},{"mote":65,"tick":1,"start":[0.0,5.0],"end":[-0.5,5.0],"colour":1,"width":0.3},{"mote":65,"tick":1,"start":[7.5,5.0],"end":[7.0,5.0],"colour":1,"width":0.3},{"mote":64,"tick":1,"start":[5.0,5.0],"end":[5.0,4.0],"colour":0,"width":0.3},{"mote":64,"tick":2,"start":[5.0,4.0],"end":[5.0,3.0],"colour":0,"width":0.3},{"mote":65,"tick":2,"start":[7.0,5.0],"end":[6.0,5.0],"colour":1,"width":0.3}]}
```

The drawing is part of the world, so `--snapshot` saves it and `--resume` carries on drawing from it: resuming the saved world prints the same strokes as the uninterrupted run.

```console
$ motes run trails --param size=8 --param walkers=2 --seed 7 --ticks 2 --snapshot drawn.bin
$ motes run trails --param size=8 --param walkers=2 --seed 7 --ticks 1 --resume drawn.bin --drawing
{"tick":3,"metrics":{"explored":6.0,"trail":6.0},"strokes":[{"mote":65,"tick":0,"start":[1.0,5.0],"end":[0.0,5.0],"colour":1,"width":0.3},{"mote":64,"tick":0,"start":[5.0,6.0],"end":[5.0,5.0],"colour":0,"width":0.3},{"mote":65,"tick":1,"start":[0.0,5.0],"end":[-0.5,5.0],"colour":1,"width":0.3},{"mote":65,"tick":1,"start":[7.5,5.0],"end":[7.0,5.0],"colour":1,"width":0.3},{"mote":64,"tick":1,"start":[5.0,5.0],"end":[5.0,4.0],"colour":0,"width":0.3},{"mote":64,"tick":2,"start":[5.0,4.0],"end":[5.0,3.0],"colour":0,"width":0.3},{"mote":65,"tick":2,"start":[7.0,5.0],"end":[6.0,5.0],"colour":1,"width":0.3}]}
```

## Digest

`motes digest` runs a model and prints the 64-bit FNV-1a hash of its snapshot bytes as 16 hexadecimal digits. Two platforms that print the same digest hold bit-identical worlds.

```console
$ motes digest life --seed 7 --ticks 100
9fba0d3e2b46b25b
```

The snapshot holds the drawing, so the digest covers every stroke. The pen width of `trails` changes only what the walkers draw, not where they walk, so these two runs print the same metrics and different digests:

```console
$ motes digest trails --param width=0.3 --seed 7 --ticks 30
5e5c5bd53485fba7
$ motes digest trails --param width=0.5 --seed 7 --ticks 30
8e088109c97bdfc6
```

## Share links

`motes link` prints the URL fragment that opens a run in the web app, in the encoding the app itself uses; parameters not given by `--param` take their defaults. With `--base-url` it prints a whole URL. A link holds the run's model, parameters, seed and tick rather than its world, and the app rebuilds the world from them, so the link of a model that draws opens with its drawing, as does the `link` of every row of a search. The encoder is the Rust crate's `motes::model::link`, which the Python and WebAssembly packages call too, so `motes.models.link` and `shareLink` give the same text, and their record links give the `link` of each row of a search.

```console
$ motes link life --seed 7 --tick 50
#/run/3.eyJtIjoibGlmZSIsInAiOnsiZGVuc2l0eSI6MC4zLCJzaXplIjo0OH0sInMiOjcsInQiOjUwLCJ2Ijp7ImEiOlswLDFdLCJmIjpbMjQsMjRdLCJsIjowfX0
$ motes link life --param size=16 --base-url https://mearman.uk/motes/
https://mearman.uk/motes/#/run/3.eyJtIjoibGlmZSIsInAiOnsiZGVuc2l0eSI6MC4zLCJzaXplIjoxNn0sInMiOjEsInQiOjAsInYiOnsiYSI6WzAsMV0sImYiOls4LDhdLCJsIjowfX0
```

## Searching

`motes search` explores the parameters that have a range and keeps the others at their defaults or at their `--param` value. A range is `--param-range NAME=MIN:MAX` for a real or integer parameter, or `NAME=A,B,C` to choose among values. A range keeps the scale of the parameter it narrows.

`--objective METRIC:min` or `METRIC:max` (also `minimise` and `maximise`) says what to optimise. Use one objective for annealing, genetic, cmaes and bayesian, and any number for grid, random, lhs, sobol and nsga2.

The other flags that shape a search are:

- `--budget N` is the most model runs to spend.
- `--replicates R` runs each candidate R times with seeds shared between candidates, and averages the runs.
- `--seed S` seeds the search.
- `--ticks` sets the length of each run.

The tuning flags are `--levels` for grid, `--population` for genetic, nsga2 and cmaes, and `--initial-temperature`, `--final-temperature` and `--step-size` for annealing.

Every model run is one line of JSON with its `index` in the log, its `candidate` and `replicate`, the `seed` the model received, the searched `parameters`, the `metrics` and a `link` that opens the run in the web app. The log is a deterministic function of the flags and does not depend on `--jobs`, the number of worker threads. `--out FILE` writes the log to a file instead of standard output, and `--csv FILE` also writes it as CSV.

```console
$ motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --param size=8 --ticks 5 --budget 2 --seed 3
{"index":0,"candidate":0,"replicate":0,"seed":3815847871,"parameters":{"density":0.4001841981895268},"metrics":{"alive":7.0,"density":0.109375},"link":"#/run/3.eyJtIjoibGlmZSIsInAiOnsiZGVuc2l0eSI6MC40MDAxODQxOTgxODk1MjY4LCJzaXplIjo4fSwicyI6MzgxNTg0Nzg3MSwidCI6NSwidiI6eyJhIjpbMCwxXSwiZiI6WzQsNF0sImwiOjB9fQ"}
{"index":1,"candidate":1,"replicate":0,"seed":3815847871,"parameters":{"density":0.2081180552719161},"metrics":{"alive":33.0,"density":0.515625},"link":"#/run/3.eyJtIjoibGlmZSIsInAiOnsiZGVuc2l0eSI6MC4yMDgxMTgwNTUyNzE5MTYxLCJzaXplIjo4fSwicyI6MzgxNTg0Nzg3MSwidCI6NSwidiI6eyJhIjpbMCwxXSwiZiI6WzQsNF0sImwiOjB9fQ"}
```

The searchers are `grid`, `random`, `lhs` (Latin hypercube, also `latin-hypercube`), `sobol` (scrambled Sobol sequence), `annealing`, `genetic`, `nsga2`, `cmaes` and `bayesian`. `--batch-size B` is how many candidates the searcher proposes at once, which is part of what makes a search reproducible.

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

The log of a search is numbered from 0 by `index = candidate * replicates + replicate`. `--shard i/n` (with 1 <= i <= n) keeps only the records whose index leaves remainder `i - 1` on division by `n`.

The shards are disjoint and cover every record. Merging all `n` of them with `motes search merge` gives the unsharded log byte for byte. The merge sorts the lines by index and keeps each line as it is. It fails in three cases:

- An index is missing or appears twice.
- A candidate lacks replicates.
- `--expect N` does not match the count.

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

### Sharding an analysis

The runs of an analysis are those of its design: every design point `--replicates` times, numbered from 0 by `index = point * replicates + replicate`, the points in design order (Morris trajectory after trajectory, Sobol the rows of A, then B, then each AB). `--shard i/n` runs only the runs whose index leaves remainder `i - 1` on division by `n` and writes them as a log: a first line naming the analysis, then one row per run in the form of a search log row, with the share link that opens it.

`motes analyse merge` of the `n` logs, in any order, prints the object the unsharded analysis prints, byte for byte. It fails when the logs are of different analyses, when an index is missing or appears twice, or when a run is not a run of the design.

```console
$ motes analyse life --method morris --objective density --param-range density=0.1:0.6 --param-range size=8:12 --samples 3 --ticks 5 --shard 1/2 --out a1.jsonl
$ motes analyse life --method morris --objective density --param-range density=0.1:0.6 --param-range size=8:12 --samples 3 --ticks 5 --shard 2/2 --out a2.jsonl
$ motes analyse merge a1.jsonl a2.jsonl --out merged.json
```

## Reference

Every command, flag and default, in the order `motes <command> --help` lists them. A flag marked "repeat" may appear more than once. A default of "none" means the flag is optional and absent unless given.

Every command accepts `-h` and `--help`, which print its help and exit with status 0. `motes --version` prints the version. `motes help` prints the top-level help, and `motes help <command>` prints the help of one command, such as `motes help run`.

### `motes`

The commands are `models`, `run`, `search`, `analyse`, `link`, `digest` and `help`. `motes search merge` and `motes analyse merge` merge shard logs and are documented under their own headings.

### `motes models`

The subcommands are `list`, `show` and `help`. `motes models help show` prints the help of `motes models show`.

### `motes models list`

Prints one line per model with its id, category, title and summary.

| Flag     | Value | Default | What it does                         |
| -------- | ----- | ------- | ------------------------------------ |
| `--json` | none  | off     | Prints a JSON array instead of text. |

### `motes models show`

Takes one positional argument, the model's id as `motes models list` prints it.

| Flag     | Value | Default | What it does                          |
| -------- | ----- | ------- | ------------------------------------- |
| `--json` | none  | off     | Prints a JSON object instead of text. |

### `motes help`

Takes an optional command path, such as `run` or `models show`, and prints that command's help.

### `motes models help`

Takes an optional command path under `models`, such as `show`, and prints that command's help.

### `motes run`

Takes the model's id as a positional argument and prints the final metrics as one JSON line.

| Flag              | Value        | Default              | What it does                                                                        |
| ----------------- | ------------ | -------------------- | ----------------------------------------------------------------------------------- |
| `--param`         | `NAME=VALUE` | model defaults       | Fixes a parameter. Repeat once per parameter. The others keep their defaults.       |
| `--seed`          | `N`          | `1`                  | The seed of the world.                                                              |
| `--ticks`         | `N`          | the model's baseline | How many ticks to run. With `--resume` these are further ticks.                     |
| `--snapshot`      | `FILE`       | none                 | Saves the final world to this file.                                                 |
| `--metrics-every` | `K`          | none                 | Also prints the metrics at every multiple of `K` ticks.                             |
| `--resume`        | `FILE`       | none                 | Continues the world saved by an earlier run of the same model, parameters and seed. |
| `--tier`          | `N`          | none                 | Simulation tier to inspect in the output (`0` is coarsest).                         |
| `--segment`       | `S`          | none                 | Topopolis segment index to project cleanly at the end of the run.                   |
| `--drawing`       | none         | off                  | Adds the drawing of the final world to the final line as `strokes`.                 |

### `motes search`

Takes the model's id as a positional argument and writes one JSON line per model run.

| Flag                    | Value                          | Default                 | What it does                                                                                          |
| ----------------------- | ------------------------------ | ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `--param`               | `NAME=VALUE`                   | model defaults          | Fixes a parameter. Repeat once per parameter.                                                         |
| `--searcher`            | one of the nine names          | required                | The strategy: `grid`, `random`, `lhs`, `sobol`, `annealing`, `genetic`, `nsga2`, `cmaes`, `bayesian`. |
| `--objective`           | `METRIC:min` or `METRIC:max`   | required, repeat        | What to optimise. One objective for `annealing`, `genetic`, `cmaes` and `bayesian`.                   |
| `--budget`              | `N`                            | required                | The most model runs to spend. A candidate costs `--replicates` of them.                               |
| `--replicates`          | `R`                            | `1`                     | Model runs per candidate, averaged. Replicate `r` uses the same seed for every candidate.             |
| `--seed`                | `S`                            | `1`                     | The seed of the search.                                                                               |
| `--ticks`               | `N`                            | the model's baseline    | How many ticks each run lasts.                                                                        |
| `--param-range`         | `NAME=MIN:MAX` or `NAME=A,B,C` | none, repeat            | Searches a parameter over a range, or over listed choices. At least one is required.                  |
| `--shard`               | `i/n`                          | `1/1`                   | Keeps the records of shard `i` of `n`, with 1 <= i <= n.                                              |
| `--out`                 | `FILE`                         | standard output         | Writes the log here.                                                                                  |
| `--resume`              | `FILE`                         | none                    | Continues from the log of an earlier run with the same flags. Only the runs it lacks are evaluated.   |
| `--csv`                 | `FILE`                         | none                    | Also writes the log as CSV.                                                                           |
| `--batch-size`          | `B`                            | `8`                     | How many candidates the searcher proposes at once. Use the same value to resume or to shard.          |
| `--jobs`                | `J`                            | `1`                     | Worker threads. The log is the same whatever the number.                                              |
| `--levels`              | `L`                            | derived from the budget | Grid levels per parameter. `grid` only.                                                               |
| `--population`          | `P`                            | the searcher's own      | Individuals per generation for `genetic`, `nsga2` and `cmaes`.                                        |
| `--initial-temperature` | `T`                            | `1.0`                   | `annealing`: the temperature at the first move, in the units of the objective.                        |
| `--final-temperature`   | `T`                            | `0.01`                  | `annealing`: the temperature the schedule cools to.                                                   |
| `--step-size`           | `S`                            | `0.1`                   | `annealing`: the standard deviation of a step in each coordinate of the unit cube.                    |
| `--base-url`            | `URL`                          | none                    | Puts this address before every row's share link.                                                      |

### `motes search merge`

Takes the shard logs as positional arguments. It reads them, checks that together they hold every record of one search exactly once, and writes them in index order.

| Flag       | Value  | Default         | What it does                                         |
| ---------- | ------ | --------------- | ---------------------------------------------------- |
| `--out`    | `FILE` | standard output | Writes the merged log here.                          |
| `--expect` | `N`    | none            | Fails unless the merged log has exactly `N` records. |

### `motes analyse`

Takes the model's id as a positional argument and prints one JSON object.

| Flag            | Value                          | Default                         | What it does                                                                                     |
| --------------- | ------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------ |
| `--param`       | `NAME=VALUE`                   | model defaults                  | Fixes a parameter. Repeat once per parameter.                                                    |
| `--method`      | `morris` or `sobol`            | required                        | The analysis method.                                                                             |
| `--objective`   | `METRIC`                       | required                        | The metric whose sensitivity is analysed.                                                        |
| `--samples`     | `N`                            | `10` for Morris, `64` for Sobol | Morris: the number of trajectories. Sobol: the rows of each sample matrix.                       |
| `--levels`      | `L`                            | `4`                             | Morris: the levels per parameter, an even number.                                                |
| `--seed`        | `S`                            | `1`                             | The seed of the design and of the replicates.                                                    |
| `--replicates`  | `R`                            | `1`                             | Model runs per design point, averaged.                                                           |
| `--ticks`       | `N`                            | the model's baseline            | How many ticks each run lasts.                                                                   |
| `--param-range` | `NAME=MIN:MAX` or `NAME=A,B,C` | none, repeat                    | Analyses a parameter. At least one is required.                                                  |
| `--shard`       | `i/n`                          | `1/1`                           | Runs only the model runs of shard `i` of `n` and writes them as a log for `motes analyse merge`. |
| `--out`         | `FILE`                         | standard output                 | Writes the result, or the shard log, here.                                                       |
| `--base-url`    | `URL`                          | none                            | Puts this address before the share link of every run in a shard log.                             |
| `--jobs`        | `J`                            | `1`                             | Worker threads. The result is the same whatever the number.                                      |

### `motes analyse merge`

Takes the shard logs of one analysis as positional arguments. It reads them, checks that they are of the same analysis and together hold every run of its design exactly once, and prints the object `motes analyse` prints for the whole analysis.

| Flag    | Value  | Default         | What it does             |
| ------- | ------ | --------------- | ------------------------ |
| `--out` | `FILE` | standard output | Writes the indices here. |

### `motes link`

Takes the model's id as a positional argument and prints the share link of a run.

| Flag         | Value        | Default        | What it does                                                          |
| ------------ | ------------ | -------------- | --------------------------------------------------------------------- |
| `--param`    | `NAME=VALUE` | model defaults | Fixes a parameter. Repeat once per parameter.                         |
| `--seed`     | `N`          | `1`            | The seed of the world.                                                |
| `--tick`     | `N`          | `0`            | The tick the link opens at. This is a position, not a count of ticks. |
| `--base-url` | `URL`        | none           | Puts this address before the fragment.                                |

### `motes digest`

Takes the model's id as a positional argument and prints the 64-bit FNV-1a hash of the run's snapshot, drawing included, as 16 hexadecimal digits.

| Flag      | Value        | Default              | What it does                                  |
| --------- | ------------ | -------------------- | --------------------------------------------- |
| `--param` | `NAME=VALUE` | model defaults       | Fixes a parameter. Repeat once per parameter. |
| `--seed`  | `N`          | `1`                  | The seed of the world.                        |
| `--ticks` | `N`          | the model's baseline | How many ticks to run.                        |

## Determinism

Arithmetic goes through the library's exact functions, floats are printed with the shortest digits that read back to the same bits, and no output depends on a hash order, the clock, the number of threads or the platform. The digest of a run and the log of a search are therefore comparable across machines.

## Licence

MIT
