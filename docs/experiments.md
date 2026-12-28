# Experiments in the web app

> The experiments page searches a model's parameters for the values that best meet one or more objectives. It runs in the browser on your own device and is for anyone tuning or exploring a model.

The page lives at `#/experiments`. Open it from the workbench's Experiments activity, from the command palette, or from a model's Parameters tab with "Search them in an experiment".

It runs the model in parallel module Web Workers. It is built on [`@mearman/motes-wasm`](../packages/motes-wasm) alone. The search, the replicates, the Pareto sorting, the confidence intervals and the sensitivity indices are the Rust library's. A search in the browser therefore gives exactly the log `motes search` writes.

## Models

Any model with a parameter can be searched: one of the library's, an edited one, one kept in My models, or one a link carries as blocks or as code. The list on the experiments page offers the library's models and My models; the others start from their own page.

A model that is not one of the library's as shipped runs as a program, in the page's own workers: a document as the program it prints, code of the block dialect as the document it reads as, and other code as it was written, TypeScript on the WebAssembly engine and Python in Pyodide. Those workers have none of the site's storage and none of the browser's network calls. The search, its replicates and its seeds are the same whichever way the model runs, so a program that reproduces a library model writes the same metrics.

Code outside the block dialect that arrives in a link runs only once you say so. The page shows the code first and sets up the experiment after "Run the code". Code you have already run since the page loaded is not asked about again.

The page sits in the workbench's main area and scrolls inside it. Messages appear where they matter:

- The form's problems are listed in an alert above the `Run` button, which stays disabled until they are fixed.
- A run's progress is announced in the status line under the run controls, a `role="status"` region with `aria-live="polite"`.
- A failed run or a refused log is shown as an alert where it happened.

## Setting up an experiment

Each of the model's declared parameters is either held at a value or varied over a range within its declared `min` and `max`. A parameter with a log `scale` is searched and drawn on its logarithm.

Each objective names:

- A metric, such as `density` for `life`.
- A direction, `minimise` or `maximise`.
- Optionally, a bound. A candidate that breaks a bound is infeasible. The searchers penalise it and the views mark it.

A candidate is judged by the mean of its replicates or by its worst one. The worst makes a bound hold at every seed, so one run in which a population dies out rules its candidate out.

A metric is read at the end of a run. "Observe each run on its way" also samples it from a tick on and at every so many ticks after that, and gives every metric statistics over the samples, which the objectives and the sensitivity analysis offer under the metric: `sheep.min`, `sheep.max`, `sheep.mean`, `sheep.sd`, `sheep.start`, `sheep.drift` (the mean of the later half of the samples less that of the earlier half) and `sheep.crossings` (the passes through the mean, which count the swings of a cycle). They tell a behaviour that lasts from one that happens to show on the last tick. The form explains each one.

The window starts after a warm-up, a fifth of the run, since a metric read as a run is set up says how it was set up: a `min` over it can never be more than the starting value. It samples the rest about twenty times, and it follows "Ticks per run" until you change it. A window that samples a run only once is refused, because one sample has no spread, drift or crossings. The [command line README](../crates/motes-cli/README.md#observing-runs) describes them under `--observe`.

The searcher is one of grid, random, Latin hypercube, Sobol sequence, simulated annealing, genetic algorithm, NSGA-II, CMA-ES and Bayesian optimisation. Annealing, the genetic algorithm, CMA-ES and Bayesian optimisation optimise a single objective.

An empty searcher setting takes the searcher's own default, the same default `motes search` uses.

The rest of the form sets how much work the search does:

- The `budget` is the most model runs to spend. Each candidate costs one run per replicate.
- Every replicate index uses the same seed for every candidate (common random numbers).
- The batch size and the shard (`i` of `n`) are part of what makes the search reproducible, as with `motes search --batch-size` and `--shard`. The shard also applies to the sensitivity analysis, as with `motes analyse --shard`.

Under "The same search on the command line", the page shows the `motes search` command for the experiment, with `--base-url` set to the app's address so that its log is the page's download. A model that is not the library's has no such command, since the command line searches models by name. The page also names any setting the command line has no flag for, because with one of those the command runs a different search. Those settings are the searcher's other than `--levels`, `--population`, `--initial-temperature`, `--final-temperature` and `--step-size`.

The command line also has `motes check`, which says whether given values meet criteria at every seed, and at small steps around them. The shipped models' defaults were chosen by searches kept in the repository and are held to such criteria in CI: see [`checks`](../checks/README.md).

## Links

Everything an experiment is lives in the address as `#/experiment/1.<payload>`. That covers:

- The model, the fixed values and the ranges. A library model is held by its id; an edited one, a model of the user's own and code are held whole.
- The objectives, the searcher and its settings.
- The budget, replicates, seed, batch size and shard.
- Ticks per run, when a run is observed, how replicates are judged and the sensitivity analysis.

The payload is the experiment's JSON with every object's keys sorted. It is compressed with raw deflate (`deflateCodec` in `@mearman/motes/web`) and written in unpadded base64url. These are the conventions of the run links (`#/run/...`) in [`src/web/url-state.ts`](../src/web/url-state.ts).

The `1` is the format's version. A link of another version is refused with a message rather than misread.

The address follows the form as it is edited. It calls `history.replaceState` rather than adding a history entry per change. It is therefore always a link that reruns the same search to the same results.

## Running

The page starts one module worker per logical processor the browser reports (`navigator.hardwareConcurrency`, at most 16, or 4 for a model written in Python, whose workers each hold an interpreter). You can change the count before a run. It changes only how fast the search runs. Each worker loads the `@mearman/motes-wasm` engine once and performs runs with `evaluateRun`, or by running the model's program ([`program-runs.ts`](../app/src/experiments/program-runs.ts)).

The page's main thread owns the step search (`createSearch`). It hands the runs of each batch to idle workers and tells their records back in whatever order they finish. The engine replays its own search driver over the records it holds. The log is therefore byte for byte the sequential one, whatever the number of workers or their order.

The run controls are:

- `Pause` stops handing out runs. Those already out finish.
- `Resume` continues.
- `Cancel` stops the workers.

### Resuming from a log

A log file is JSON lines (`.jsonl`), from this page or from `motes search --out`. Choose or drop one on "Resume from a log" to continue a search where it stopped. The page tells the search the records the log holds, batch by batch, and performs only the runs it lacks. The result reproduces the uninterrupted log.

A log of another experiment is refused, because its records do not match the runs `createSearch` hands out.

Two or more files are merged as the shards of one search (`mergeLogs`). The merge refuses a gap or a duplicate and names the run it found missing or repeated.

### Sharded sensitivity analysis

With a shard of more than one, "Analyse sensitivity" performs only that shard's runs of the design and offers them as a log to download (JSON lines, the rows of a search log with a share link for each run). Choose the logs of all the shards on "Merge the logs of the analysis's shards" to get the indices of the whole analysis under the settings in the form; the merge refuses a gap or a duplicate, and a log of another analysis, whose runs differ from the design's.

## What the page shows

- **Best so far**, for one objective: the best feasible candidate, with a link that opens its run in the viewer. On a tie the first wins, as `summariseLog` picks it. For two or more objectives, the Pareto front, each member with its link. With two or more replicates the panel says whether each value is their mean or the worst of them, and a link says which replicate it opens: the first under the mean, and under the worst each one that decided an objective.
- **Convergence:** the best value of the first objective against the model runs spent.
- **Parallel coordinates:** every candidate as a line through its parameters and its objectives. Parameters are drawn on their declared ranges, with log scale respected. Pareto-front candidates are thick solid lines and infeasible ones are dashed.
- **Pareto front**, for two or more objectives: the feasible candidates in the plane of two chosen objectives. Front members are filled diamonds that link to their runs, under the worst replicate the one that decided the first objective. The rest are hollow circles.
- **Replicate summaries**, with two or more replicates: each objective metric's worst replicate where that is what judges a candidate, and its mean, standard deviation and 95% confidence interval per candidate (Student's t up to 30 degrees of freedom), from the library's `summarise`.
- **Every run:** its Open link, position in the log, candidate, replicate, seed, parameters and metrics. The link stays in sight as the table scrolls. The statistics of observed runs that no objective reads are shown with "Show every statistic". The Open link is a run link holding the model, every parameter, the run's seed and the experiment's tick count. It opens the viewer on exactly that run.
- **Sensitivity:** a Morris (mu\* and sigma) or Sobol (first-order and total-effect indices with bootstrap intervals) analysis of one metric over the varied parameters. It runs on the same workers.

Each chart is a `role="img"` with a title and description for assistive technology, and uses shape and line style as well as colour. Each has the same numbers as a table under "The numbers as a table". The charts are drawn by the page's own SVG code, as the viewer's metric plot is, with no charting dependency.

## Downloads

Once a search is done, the log downloads as JSON lines and as CSV. The files are byte for byte what `motes search --out` and `--csv` write for the same experiment with `--base-url` set to the app's address. The keys and columns are the same and in the same order, with metrics by name, doubles spelled as the command line spells them, and each row's link.

The command line's own test, `crates/motes-cli/tests/cli/app_logs.rs`, keeps the files the app's tests compare against (`app/test/fixtures/cli`) equal to what it writes.

## Worked examples

The page ships three worked examples in `app/src/experiments/presets.json`. Each opens filled in and runnable with one click:

- **Predator and prey:** which sheep and wolf reproduction rates keep both populations alive. It is a Latin hypercube that maximises the smallest number of each ever sampled, at the worse of two seeds, bounded below by one, drawn as a Pareto front. The same Rust test checks that the bound holds in every run of every candidate it keeps.
- **Sandpile:** a grid over the pile's size and how it is fed, showing where toppling starts.
- **Reservoir valley:** a grid over every whole dam height for the flooded area downstream. The lowest dam with no flood is height 4. A Rust test, `crates/motes-host/tests/app_presets.rs`, checks that the preset's search finds it.
