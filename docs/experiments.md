# Experiments in the web app

The web app's experiments page (`#/experiments`, opened from the workbench's Experiments activity, the command palette, or a model's Parameters tab with "Search these parameters in an experiment") searches a model's parameters for the values that best meet one or more objectives, running the model in parallel module workers on the reader's own device. It is built on [`@mearman/motes-wasm`](../packages/motes-wasm) alone: the search, the replicates, the Pareto sorting, the confidence intervals and the sensitivity indices are the Rust library's, so a search in the browser gives exactly the log `motes search` writes.

The page sits in the workbench's main area and scrolls inside it. The form's problems are listed in an alert above the Run button, which stays disabled until they are fixed; a run's progress is announced in the status line under the run controls, and a failed run or a refused log is shown as an alert where it happened.

## Setting up an experiment

Each of the model's declared parameters is either held at a value or varied over a range within its declared one; a log-scaled real parameter is searched and drawn on its logarithm. Each objective names a metric, a direction (minimise or maximise) and optionally a bound: a candidate whose mean breaks a bound is infeasible, which the searchers penalise and the views mark. The searcher is one of grid, random, Latin hypercube, Sobol sequence, simulated annealing, genetic algorithm, NSGA-II, CMA-ES and Bayesian optimisation; annealing, the genetic algorithm, CMA-ES and Bayesian optimisation optimise a single objective. An empty searcher setting takes the searcher's own default, the same default the command line uses. The budget is the most model runs to spend, each candidate costing one run per replicate; every replicate index uses the same seed for every candidate (common random numbers). The batch size and the shard (`i` of `n`) are part of what makes the search reproducible, as with `motes search --batch-size` and `--shard`.

The page shows the `motes search` command for the experiment under "The same search on the command line", and names any setting the command line has no flag for (an objective's bound, and searcher settings other than levels, population and the annealing temperatures and step size), since with one of those the command runs a different search.

## Links

Everything an experiment is (the model, the fixed values, the ranges, the objectives, the searcher and its settings, the budget, replicates, seed, batch size, shard, ticks per run and the sensitivity analysis) lives in the address as `#/experiment/1.<payload>`: the payload is the experiment's JSON with every object's keys sorted, compressed with raw deflate and written in unpadded base64url, the conventions of the run links (`#/run/...`) in [`src/web/url-state.ts`](../src/web/url-state.ts). The `1` is the format's version; a link of another version is refused with a message rather than misread. The address follows the form as it is edited, replacing the current history entry rather than adding one per change, so it is always a link that reruns the same search to the same results.

## Running

The page starts one module worker per logical processor the browser reports (`navigator.hardwareConcurrency`, at most 16), and the count can be changed before a run; it changes only how fast the search runs. Each worker loads the engine once and performs runs with `evaluateRun`. The page's main thread owns the step search (`createSearch`): it hands the runs of each batch to idle workers and tells their records back in whatever order they finish, and because the engine replays its own search driver over the records it holds, the log is byte for byte the sequential one whatever the number of workers or their order. Pause stops handing out runs (those already out finish), Resume continues, and Cancel stops the workers.

A log file (JSON lines, from this page or `motes search --out`) chosen or dropped on "Resume from a log" continues a search where it stopped: the page tells the search the records the log holds, batch by batch, and performs only the runs it lacks, reproducing the uninterrupted log. A log of another experiment is refused, because its records do not match the runs the search hands out. Several files are merged as the shards of one search (`mergeLogs`), and the merge refuses a gap or a duplicate with the run it found missing or repeated.

## What the page shows

- Best so far, for one objective: the best feasible candidate (the first on a tie, as the library picks it) with a link that opens its first run in the viewer. For several objectives, the Pareto front, each member with its link.
- Convergence: the best value of the first objective against the model runs spent.
- Parallel coordinates: every candidate as a line through its parameters (on their declared ranges, log scale respected) and its objectives; Pareto-front candidates are thick solid lines and infeasible ones are dashed.
- Pareto front, for two or more objectives: the feasible candidates in the plane of two chosen objectives, front members as filled diamonds that link to their runs and the rest as hollow circles.
- Replicate summaries, with two or more replicates: each objective metric's mean, standard deviation and 95% confidence interval per candidate (Student's t up to 30 degrees of freedom), from the library's `summarise`.
- Every run: its position in the log, candidate, replicate, seed, parameters and metrics, and an Open link: a run link holding the model, every parameter, the run's seed and the experiment's tick count, which opens the viewer on exactly that run.
- Sensitivity: a Morris (mu* and sigma) or Sobol (first-order and total-effect indices with bootstrap intervals) analysis of one metric over the varied parameters, run on the same workers.

Each chart is labelled for assistive technology, uses shape and line style as well as colour, and has the same numbers as a table under "The numbers as a table". The charts are drawn by the page's own SVG code, as the viewer's metric plot is, with no charting dependency.

## Downloads

Once a search is done, the log downloads as JSON lines and as CSV, byte for byte what `motes search --out` and `--csv` write for the same experiment with `--base-url` set to the app's address: the same keys and columns in the same order, metrics by name, doubles spelled as the command line spells them, and each row's link. The command line's own test (`crates/motes-cli/tests/cli/app_logs.rs`) keeps the files the app's tests compare against (`app/test/fixtures/cli`) equal to what it writes.

## Worked examples

The page ships three worked examples (`app/src/experiments/presets.json`), each opening filled in and runnable with one click:

- Predator and prey: which sheep and wolf reproduction rates keep both populations alive, a Latin hypercube with both populations maximised and bounded below by one, drawn as a Pareto front.
- Sandpile: a grid over the pile's size and how it is fed, showing where toppling starts.
- Reservoir valley: a grid over every whole dam height for the flooded area downstream; the lowest dam with no flood is height 4, which a Rust test (`crates/motes-host/tests/app_presets.rs`) checks the preset's search finds.
