//! The command line: every subcommand, flag and help text.

use crate::params::{parse_bound, parse_objective, parse_observation, parse_share, parse_whole};
use crate::shard::Shard;
use clap::builder::{PossibleValue, PossibleValuesParser, TypedValueParser};
use clap::{Args, Parser, Subcommand, ValueEnum};
use motes::search::objective::{Aggregate, ObjectiveSpec};
use motes::search::observe::Observation;
use std::path::PathBuf;

const TOP_HELP: &str = "\
Examples:
  motes models list
  motes run life --seed 7 --ticks 100
  motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --budget 40 --out results.jsonl
  motes analyse life --method morris --objective density --param-range density=0.1:0.6 --param-range size=8:24
  motes link life --seed 7 --tick 50
  motes digest life --seed 7 --ticks 100
  motes check life.json

Every command is deterministic: the same arguments give the same bytes on every platform.
Run `motes <command> --help` for the flags and examples of one command.";

const LIST_HELP: &str = "\
Examples:
  motes models list
  motes models list --json";

const SHOW_HELP: &str = "\
Examples:
  motes models show life
  motes models show life --json";

const RUN_HELP: &str = "\
Prints one JSON line {\"tick\":T,\"metrics\":{...}} for the final tick, and one for every multiple of --metrics-every on the way. When --tier or --segment is given, the final line also carries tierSpace or segmentFrame. With --drawing it also carries strokes: every stroke the pens of the world drew and did not clear, in the order drawn, each {\"mote\":ID,\"tick\":T,\"start\":[...],\"end\":[...],\"colour\":C,\"width\":W}. A snapshot holds the drawing, so a resumed run carries on drawing where the saved one stopped.

Examples:
  motes run life
  motes run life --param size=16 --param density=0.4 --seed 7 --ticks 100
  motes run life --seed 7 --ticks 100 --metrics-every 25
  motes run life --seed 7 --ticks 60 --snapshot saved.bin
  motes run life --seed 7 --ticks 40 --resume saved.bin
  motes run heavens-river --ticks 20 --tier 1 --segment 900000
  motes run trails --seed 7 --ticks 30 --drawing";

const SEARCH_HELP: &str = "\
Every model run is one line of JSON: its index in the log, candidate, replicate, seed, searched parameters, metrics and a share link. The log is a deterministic function of the flags, in the same order whatever --jobs is. Each line is written once its run and those before it have finished, so a search that is stopped keeps what it did, and --resume carries on from there.

--observe FROM:EVERY also samples each run on the way, at tick FROM and every EVERY ticks after it, and gives every metric statistics over the samples: alive.min, alive.max, alive.mean, alive.sd, alive.start, alive.drift (the mean of the later half less that of the earlier) and alive.crossings (the passes through the mean). An objective or a bound names them as it names a metric. --aggregate worst takes the worst replicate as a candidate's value rather than the mean, so a --bound holds at every seed; it needs two replicates or more.

A parameter is searched by giving it a range: NAME=MIN:MAX for a real or integer parameter, or NAME=A,B,C to choose among values. Parameters without a range keep their default, or the value of --param.

Sharding: the log is numbered from 0 by index = candidate * replicates + replicate. `--shard i/n` keeps the records whose index leaves remainder i-1 on division by n, so `motes search merge` of all n shards gives the unsharded log byte for byte. Grid, random, lhs and sobol shards skip the records they do not keep; the adaptive searchers (annealing, genetic, nsga2, cmaes, bayesian) run every record to reach the same candidates and only keep their slice. Every shard needs the same flags, including --batch-size.

`motes search merge` takes the shard logs and flags of its own, which `motes search merge --help` prints.

Examples:
  motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --budget 40
  motes search life --searcher grid --objective density:min --param-range density=0.1:0.6 --param-range size=8:16 --budget 16 --out all.jsonl
  motes search life --searcher genetic --objective density:max --param-range density=0.1:0.6 --budget 64 --jobs 4 --out genetic.jsonl --csv genetic.csv
  motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --budget 40 --shard 2/4 --out shard2.jsonl
  motes search life --searcher lhs --objective alive.min:max --bound alive.min=10 --aggregate worst --observe 100:10 --ticks 600 --replicates 4 --param-range density=0.05:0.95 --budget 64
  motes search merge shard1.jsonl shard2.jsonl shard3.jsonl shard4.jsonl --out merged.jsonl
  motes search life --searcher random --objective density:max --param-range density=0.1:0.6 --budget 80 --resume merged.jsonl --out longer.jsonl";

const CHECK_HELP: &str = "\
A check file is a JSON object naming a model, its behaviour in words and its cases. A case has a name, the values that differ from the model's defaults, the ticks of a run, when to observe it, the criteria its metrics must meet, a seed and a number of replicates:

  {\"model\":\"life\",\"behaviour\":\"Some cells go on living.\",\"cases\":[{\"name\":\"defaults\",\"ticks\":600,\"observe\":{\"from\":100,\"every\":10},\"criteria\":[{\"metric\":\"alive.min\",\"atLeast\":1}],\"seed\":1,\"replicates\":4}]}

A criterion has atLeast, atMost or both, and holds when every seed's run is within them, or the share of the seeds that share gives. Each point prints one line of JSON with the seeds that met each criterion and the lowest, mean and highest value. The exit status is 0 when every point passed and 1 when one failed.

With a step (--perturb 0.1, or perturb in the case) the case also runs with each numeric parameter moved down and up by that share of its value, one at a time, within its range. An integer moves to the nearest whole number and is left out when that is where it is. --perturb 0 switches a case's own step off.

Every file is read and checked before any case runs, and the last line, on standard error, says how many points passed.

Examples:
  motes check life.json --jobs 4
  motes check life.json virus.json --perturb 0.1 --seed 2 --replicates 8
  motes check life.json --case defaults --param density=0.2 --perturb 0";

const MERGE_HELP: &str = "\
Reads the shard logs, checks that together they hold every record of one search exactly once, and writes them in index order, each line unchanged. A gap or a duplicate is an error.

Examples:
  motes search merge shard1.jsonl shard2.jsonl --out merged.jsonl
  motes search merge shard1.jsonl shard2.jsonl --expect 40";

const ANALYSE_HELP: &str = "\
Prints the sensitivity of a metric to the ranged parameters as one JSON object. Morris screening uses --samples trajectories (default 10) over --levels levels (default 4) and costs samples * (parameters + 1) points; Sobol uses --samples rows (default 64) and costs samples * (parameters + 2) points. Each point runs --replicates times.

Sharding: the model runs of the design are numbered from 0 by index = point * replicates + replicate, the points in the order of the design (Morris trajectory after trajectory, Sobol the rows of A, then B, then each AB). `--shard i/n` runs only the runs whose index leaves remainder i-1 on division by n and writes them as a log: a header line naming the analysis, then one row per run as in a search log, with the share link that opens it. `motes analyse merge` of all n logs prints the object of the unsharded analysis byte for byte. Every shard needs the same flags.

`motes analyse merge` takes the shard logs and flags of its own, which `motes analyse merge --help` prints.

Examples:
  motes analyse life --method morris --objective density --param-range density=0.1:0.6 --param-range size=8:24
  motes analyse life --method sobol --samples 16 --objective density --param-range density=0.1:0.6 --param-range size=8:24 --jobs 2
  motes analyse life --method sobol --objective density --param-range density=0.1:0.6 --shard 2/4 --out shard2.jsonl
  motes analyse merge shard1.jsonl shard2.jsonl shard3.jsonl shard4.jsonl --out indices.json";

const ANALYSE_MERGE_HELP: &str = "\
Reads the shard logs of one analysis, checks that they are of the same analysis and together hold every run of its design exactly once, and prints the object `motes analyse` prints for the whole analysis. A gap, a duplicate or a log of another analysis is an error.

Examples:
  motes analyse merge shard1.jsonl shard2.jsonl --out indices.json
  motes analyse merge shard1.jsonl shard2.jsonl shard3.jsonl";

const LINK_HELP: &str = "\
Prints the URL fragment that opens a run in the web app: `#/run/` and the encoded state, or a whole URL when --base-url is given. Every parameter not set with --param takes its default.

Examples:
  motes link life --seed 7 --tick 50
  motes link life --param size=16 --base-url https://mearman.uk/motes/";

const DIGEST_HELP: &str = "\
Runs the model and prints the 64-bit FNV-1a hash of its snapshot bytes as 16 hexadecimal digits. The snapshot holds the drawing of a model whose motes carry pens, so the digest covers every stroke. Equal digests on two platforms mean bit-identical worlds.

Examples:
  motes digest life --seed 7 --ticks 100
  motes digest trails --seed 7 --ticks 30";

/// The command line of `motes`.
#[derive(Debug, Parser)]
#[command(
    name = "motes",
    version,
    about = "Run motes models, parameter searches and sensitivity analyses from the command line",
    long_about = "Run the scenario models that ship with motes, search their parameters and analyse their sensitivity. Everything is deterministic: the same arguments give the same bytes on every platform, and long searches can be split into shards and merged.",
    after_help = TOP_HELP,
    disable_help_subcommand = true
)]
pub struct Cli {
    /// What to do.
    #[command(subcommand)]
    pub command: Command,
}

/// A subcommand.
#[derive(Debug, Subcommand)]
pub enum Command {
    /// List the shipped models, or show one.
    #[command(disable_help_subcommand = true)]
    Models {
        /// Which listing.
        #[command(subcommand)]
        command: ModelsCommand,
    },
    /// Run a model and print its metrics as JSON lines.
    #[command(after_help = RUN_HELP)]
    Run(RunArgs),
    /// Search a model's parameters. `motes search merge` merges the logs of shards.
    #[command(after_help = SEARCH_HELP)]
    Search(SearchArgs),
    /// Measure how sensitive a metric is to the parameters.
    #[command(after_help = ANALYSE_HELP)]
    Analyse(AnalyseArgs),
    /// Check that models do what their check files say.
    #[command(after_help = CHECK_HELP)]
    Check(CheckArgs),
    /// Print the share link of a run.
    #[command(after_help = LINK_HELP)]
    Link(LinkArgs),
    /// Print the digest of a run's snapshot.
    #[command(after_help = DIGEST_HELP)]
    Digest(DigestArgs),
    /// Print the help of a command: `motes help run`.
    Help(HelpArgs),
}

/// What `motes models` can do.
#[derive(Debug, Subcommand)]
pub enum ModelsCommand {
    /// List every model: id, category, title and summary.
    #[command(after_help = LIST_HELP)]
    List {
        /// Print a JSON array instead of text.
        #[arg(long)]
        json: bool,
    },
    /// Show a model's parameters with ranges and defaults, layers, metrics and baseline length.
    #[command(after_help = SHOW_HELP)]
    Show {
        /// The model's id, as `motes models list` shows it.
        id: String,
        /// Print a JSON object instead of text.
        #[arg(long)]
        json: bool,
    },
    /// Print the help of a command: `motes models help show`.
    Help(HelpArgs),
}

/// The arguments of the `help` subcommands. They replace clap's built-in `help`, which rejects its own `--help`.
#[derive(Debug, Args)]
pub struct HelpArgs {
    /// The command to describe, such as `run` or `models show`; the one the `help` is under when absent.
    #[arg(value_name = "COMMAND")]
    pub topic: Vec<String>,
}

/// The model and the parameters fixed for a run.
#[derive(Debug, Args)]
pub struct ModelArgs {
    /// The model's id, as `motes models list` shows it.
    pub model: String,
    /// Fix a parameter: NAME=VALUE. Repeat for several; the others keep their defaults.
    #[arg(long = "param", value_name = "NAME=VALUE")]
    pub param: Vec<String>,
}

/// The flags of `motes run`.
#[derive(Debug, Args)]
pub struct RunArgs {
    /// The model and its fixed parameters.
    #[command(flatten)]
    pub model: ModelArgs,
    /// The seed of the world.
    #[arg(long, default_value_t = 1, allow_negative_numbers = true, value_parser = parse_whole::<u32>)]
    pub seed: u32,
    /// How many ticks to run; the model's baseline length when absent. With --resume these are further ticks.
    #[arg(long, allow_negative_numbers = true, value_parser = parse_whole::<u64>)]
    pub ticks: Option<u64>,
    /// Save the final world to this file. An existing file is refused unless --force is given.
    #[arg(long, value_name = "FILE")]
    pub snapshot: Option<PathBuf>,
    /// Replace the files the command writes when they exist.
    #[arg(long)]
    pub force: bool,
    /// Also print the metrics at every multiple of this many ticks.
    #[arg(long, value_name = "K", allow_negative_numbers = true, value_parser = parse_whole::<u64>)]
    pub metrics_every: Option<u64>,
    /// Continue the world saved in this file by an earlier run of the same model, parameters and seed.
    #[arg(long, value_name = "FILE")]
    pub resume: Option<PathBuf>,
    /// Simulation tier to inspect in the output (0 is coarsest).
    #[arg(long, value_name = "N", allow_negative_numbers = true, value_parser = parse_whole::<usize>)]
    pub tier: Option<usize>,
    /// Topopolis segment index to project cleanly at the end of the run.
    #[arg(long, value_name = "S", allow_negative_numbers = true, value_parser = parse_whole::<u64>)]
    pub segment: Option<u64>,
    /// Also print the drawing of the final world: every stroke its motes' pens drew and did not clear.
    #[arg(long)]
    pub drawing: bool,
}

/// The flags of `motes digest`.
#[derive(Debug, Args)]
pub struct DigestArgs {
    /// The model and its fixed parameters.
    #[command(flatten)]
    pub model: ModelArgs,
    /// The seed of the world.
    #[arg(long, default_value_t = 1, allow_negative_numbers = true, value_parser = parse_whole::<u32>)]
    pub seed: u32,
    /// How many ticks to run; the model's baseline length when absent.
    #[arg(long, allow_negative_numbers = true, value_parser = parse_whole::<u64>)]
    pub ticks: Option<u64>,
}

/// The flags of `motes link`.
#[derive(Debug, Args)]
pub struct LinkArgs {
    /// The model and its fixed parameters.
    #[command(flatten)]
    pub model: ModelArgs,
    /// The seed of the world.
    #[arg(long, default_value_t = 1, allow_negative_numbers = true, value_parser = parse_whole::<u32>)]
    pub seed: u32,
    /// The tick the link opens at.
    #[arg(long, default_value_t = 0, allow_negative_numbers = true, value_parser = parse_whole::<u64>)]
    pub tick: u64,
    /// Put this address before the fragment, such as <https://mearman.uk/motes/>.
    #[arg(long, value_name = "URL")]
    pub base_url: Option<String>,
}

/// The bindings' name of the `lhs` searcher, which the command line takes too.
const LATIN_HYPERCUBE: &str = "latin-hypercube";

/// A search strategy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum SearcherKind {
    /// Every combination of evenly spaced levels.
    Grid,
    /// Uniform random points.
    Random,
    /// A Latin hypercube design.
    #[value(alias = LATIN_HYPERCUBE)]
    Lhs,
    /// A scrambled Sobol sequence.
    Sobol,
    /// Simulated annealing (one objective).
    Annealing,
    /// A genetic algorithm (one objective).
    Genetic,
    /// NSGA-II (several objectives).
    Nsga2,
    /// CMA-ES (one objective).
    Cmaes,
    /// Bayesian optimisation with a Gaussian process (one objective).
    Bayesian,
}

/// Reads a searcher's name, with the second name of `lhs` listed beside the others: clap leaves an alias out of the values it lists.
fn searcher_names() -> impl TypedValueParser<Value = SearcherKind> {
    let names = SearcherKind::value_variants().iter().filter_map(ValueEnum::to_possible_value);
    let second = PossibleValue::new(LATIN_HYPERCUBE).help("The same as lhs");
    PossibleValuesParser::from(names.chain([second]).collect::<Vec<_>>())
        .try_map(|name| SearcherKind::from_str(&name, false))
}

impl SearcherKind {
    /// Whether the candidates the searcher proposes depend on the results it is told, so a shard cannot skip the records it does not keep.
    #[must_use]
    pub const fn is_adaptive(self) -> bool {
        !matches!(self, Self::Grid | Self::Random | Self::Lhs | Self::Sobol)
    }
}

/// The flags of `motes search merge`, which is parsed apart from the other commands: it shares its first word with a search, whose model is a positional argument, and clap cannot tell the two apart.
#[derive(Debug, Parser)]
#[command(
    name = "motes search merge",
    about = "Merge the logs of shards into the unsharded log, checking that none is missing or repeated",
    after_help = MERGE_HELP
)]
pub struct MergeArgs {
    /// The shard logs.
    #[arg(required = true, value_name = "SHARD")]
    pub inputs: Vec<PathBuf>,
    /// Write the merged log here instead of to standard output. An existing file is refused unless --force is given.
    #[arg(long, value_name = "FILE")]
    pub out: Option<PathBuf>,
    /// Replace the files the command writes when they exist.
    #[arg(long)]
    pub force: bool,
    /// Fail unless the merged log has exactly this many records.
    #[arg(long, value_name = "N", allow_negative_numbers = true, value_parser = parse_whole::<u64>)]
    pub expect: Option<u64>,
}

/// The flags of `motes analyse merge`, which is parsed apart from the other commands for the reason `motes search merge` is.
#[derive(Debug, Parser)]
#[command(
    name = "motes analyse merge",
    about = "Merge the logs of the shards of an analysis into the indices of the whole analysis, checking that no run is missing or repeated",
    after_help = ANALYSE_MERGE_HELP
)]
pub struct AnalyseMergeArgs {
    /// The shard logs.
    #[arg(required = true, value_name = "SHARD")]
    pub inputs: Vec<PathBuf>,
    /// Write the indices here instead of to standard output. An existing file is refused unless --force is given.
    #[arg(long, value_name = "FILE")]
    pub out: Option<PathBuf>,
    /// Replace the files the command writes when they exist.
    #[arg(long)]
    pub force: bool,
}

/// The default of `--initial-temperature`.
pub const DEFAULT_INITIAL_TEMPERATURE: f64 = 1.0;
/// The default of `--final-temperature`.
pub const DEFAULT_FINAL_TEMPERATURE: f64 = 0.01;
/// The default of `--step-size`.
pub const DEFAULT_STEP_SIZE: f64 = 0.1;

/// How a candidate's replicates become the value of an objective.
#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum AggregateKind {
    /// Their mean.
    Mean,
    /// The worst of them in the objective's direction.
    Worst,
}

impl From<AggregateKind> for Aggregate {
    fn from(kind: AggregateKind) -> Self {
        match kind {
            AggregateKind::Mean => Self::Mean,
            AggregateKind::Worst => Self::Worst,
        }
    }
}

/// The flags of `motes check`.
#[derive(Debug, Args)]
pub struct CheckArgs {
    /// The check files.
    #[arg(required = true, value_name = "FILE")]
    pub files: Vec<PathBuf>,
    /// Run only the case of this name. Repeat for several.
    #[arg(long, value_name = "NAME")]
    pub case: Vec<String>,
    /// Set a parameter over every case's own values: NAME=VALUE. Repeat for several.
    #[arg(long = "param", value_name = "NAME=VALUE")]
    pub param: Vec<String>,
    /// The seed the replicates' seeds are drawn from; each case's own when absent.
    #[arg(long, allow_negative_numbers = true, value_parser = parse_whole::<u32>)]
    pub seed: Option<u32>,
    /// The seeds each point runs with; each case's own when absent.
    #[arg(long, allow_negative_numbers = true, value_parser = parse_whole::<u32>)]
    pub replicates: Option<u32>,
    /// Also run each case with every numeric parameter moved down and up by this share of its value, or 0 for the values alone; each case's own when absent.
    #[arg(long, value_name = "SHARE", allow_negative_numbers = true, value_parser = parse_share)]
    pub perturb: Option<f64>,
    /// Worker threads. The report is the same whatever the number.
    #[arg(long, default_value_t = 1, allow_negative_numbers = true, value_parser = parse_whole::<usize>)]
    pub jobs: usize,
}

/// The flags of a search.
#[derive(Debug, Args)]
pub struct SearchArgs {
    /// The model and its fixed parameters.
    #[command(flatten)]
    pub model: ModelArgs,
    /// The search strategy.
    #[arg(long, value_parser = searcher_names())]
    pub searcher: SearcherKind,
    /// What to optimise: METRIC:min (or METRIC:minimise) or METRIC:max (or METRIC:maximise). Repeat for several objectives.
    #[arg(long, value_name = "METRIC:min|max", required = true, value_parser = parse_objective)]
    pub objective: Vec<ObjectiveSpec>,
    /// A bound on an objective: METRIC=VALUE. A candidate above it when minimising, or below it when maximising, is infeasible. Repeat for several.
    #[arg(long, value_name = "METRIC=VALUE", value_parser = parse_bound)]
    pub bound: Vec<(String, f64)>,
    /// The most model runs to spend. A candidate costs --replicates of them.
    #[arg(long, allow_negative_numbers = true, value_parser = parse_whole::<usize>)]
    pub budget: usize,
    /// Model runs per candidate. Replicate r uses the same seed for every candidate.
    #[arg(long, default_value_t = 1, allow_negative_numbers = true, value_parser = parse_whole::<u32>)]
    pub replicates: u32,
    /// How the replicates of a candidate become the value of each objective; worst needs two or more.
    #[arg(long, value_enum, default_value = "mean")]
    pub aggregate: AggregateKind,
    /// The seed of the search.
    #[arg(long, default_value_t = 1, allow_negative_numbers = true, value_parser = parse_whole::<u32>)]
    pub seed: u32,
    /// How many ticks each run lasts; the model's baseline length when absent.
    #[arg(long, allow_negative_numbers = true, value_parser = parse_whole::<u64>)]
    pub ticks: Option<u64>,
    /// Also sample each run at tick FROM and every EVERY ticks after it, which gives every metric its statistics (METRIC.min and the others).
    #[arg(long, value_name = "FROM:EVERY", value_parser = parse_observation, allow_hyphen_values = true)]
    pub observe: Option<Observation>,
    /// Search a parameter: NAME=MIN:MAX or NAME=A,B,C. Repeat for several; at least one is required.
    #[arg(long, value_name = "NAME=RANGE")]
    pub param_range: Vec<String>,
    /// Keep the records of shard i of n: i/n, with 1 <= i <= n.
    #[arg(long, value_name = "i/n", value_parser = Shard::parse, default_value = "1/1", allow_hyphen_values = true)]
    pub shard: Shard,
    /// Write the log here instead of to standard output. The rows go to FILE.partial as runs finish, which becomes FILE when the search is done, so a search that is stopped leaves them in FILE.partial. An existing file is refused unless --force is given.
    #[arg(long, value_name = "FILE")]
    pub out: Option<PathBuf>,
    /// Continue from the log of an earlier run with the same flags, whole or cut short; only the runs it lacks are evaluated. Name the FILE.partial of a search that was stopped.
    #[arg(long, value_name = "FILE")]
    pub resume: Option<PathBuf>,
    /// Also write the log to this file as CSV, which grows as FILE.partial in the same way. An existing file is refused unless --force is given.
    #[arg(long, value_name = "FILE")]
    pub csv: Option<PathBuf>,
    /// Replace the files the command writes when they exist.
    #[arg(long)]
    pub force: bool,
    /// How many candidates the searcher proposes at once. Part of what makes a search reproducible: use the same value to resume or to shard.
    #[arg(long, default_value_t = motes::search::run::DEFAULT_BATCH_SIZE, allow_negative_numbers = true, value_parser = parse_whole::<usize>)]
    pub batch_size: usize,
    /// Worker threads. The log is the same whatever the number.
    #[arg(long, default_value_t = 1, allow_negative_numbers = true, value_parser = parse_whole::<usize>)]
    pub jobs: usize,
    /// Grid levels per parameter; derived from the budget when absent. Grid only.
    #[arg(long, value_name = "L", allow_negative_numbers = true, value_parser = parse_whole::<usize>)]
    pub levels: Option<usize>,
    /// Individuals per generation for genetic, nsga2 and cmaes; the searcher's default when absent.
    #[arg(long, value_name = "P", allow_negative_numbers = true, value_parser = parse_whole::<usize>)]
    pub population: Option<usize>,
    /// Annealing: the temperature at the first move, in the units of the objective.
    #[arg(long, default_value_t = DEFAULT_INITIAL_TEMPERATURE, value_name = "T", allow_negative_numbers = true)]
    pub initial_temperature: f64,
    /// Annealing: the temperature the schedule cools to.
    #[arg(long, default_value_t = DEFAULT_FINAL_TEMPERATURE, value_name = "T", allow_negative_numbers = true)]
    pub final_temperature: f64,
    /// Annealing: the standard deviation of a step in each coordinate of the unit cube.
    #[arg(long, default_value_t = DEFAULT_STEP_SIZE, value_name = "S", allow_negative_numbers = true)]
    pub step_size: f64,
    /// Put this address before every row's share link.
    #[arg(long, value_name = "URL")]
    pub base_url: Option<String>,
}

/// A sensitivity method.
#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum Method {
    /// Morris elementary effects.
    Morris,
    /// Sobol first-order and total-effect indices.
    Sobol,
}

/// The flags of `motes analyse`.
#[derive(Debug, Args)]
pub struct AnalyseArgs {
    /// The model and its fixed parameters.
    #[command(flatten)]
    pub model: ModelArgs,
    /// The method.
    #[arg(long, value_enum)]
    pub method: Method,
    /// The metric whose sensitivity is analysed.
    #[arg(long, value_name = "METRIC")]
    pub objective: String,
    /// Morris: the number of trajectories (default 10). Sobol: the rows of each sample matrix (default 64).
    #[arg(long, allow_negative_numbers = true, value_parser = parse_whole::<usize>)]
    pub samples: Option<usize>,
    /// Morris: the levels per parameter, an even number.
    #[arg(long, default_value_t = 4, allow_negative_numbers = true, value_parser = parse_whole::<usize>)]
    pub levels: usize,
    /// The seed of the design and of the replicates.
    #[arg(long, default_value_t = 1, allow_negative_numbers = true, value_parser = parse_whole::<u32>)]
    pub seed: u32,
    /// Model runs per design point, averaged.
    #[arg(long, default_value_t = 1, allow_negative_numbers = true, value_parser = parse_whole::<u32>)]
    pub replicates: u32,
    /// How many ticks each run lasts; the model's baseline length when absent.
    #[arg(long, allow_negative_numbers = true, value_parser = parse_whole::<u64>)]
    pub ticks: Option<u64>,
    /// Also sample each run at tick FROM and every EVERY ticks after it, which gives every metric its statistics (METRIC.min and the others).
    #[arg(long, value_name = "FROM:EVERY", value_parser = parse_observation, allow_hyphen_values = true)]
    pub observe: Option<Observation>,
    /// Analyse a parameter: NAME=MIN:MAX or NAME=A,B,C. Repeat for several; at least one is required.
    #[arg(long, value_name = "NAME=RANGE")]
    pub param_range: Vec<String>,
    /// Run only the model runs of shard i of n, i/n with 1 <= i <= n, and write them as a log for `motes analyse merge`.
    #[arg(long, value_name = "i/n", value_parser = Shard::parse, default_value = "1/1", allow_hyphen_values = true)]
    pub shard: Shard,
    /// Write the result here instead of to standard output. An existing file is refused unless --force is given.
    #[arg(long, value_name = "FILE")]
    pub out: Option<PathBuf>,
    /// Replace the files the command writes when they exist.
    #[arg(long)]
    pub force: bool,
    /// Put this address before the share link of every run in a shard log.
    #[arg(long, value_name = "URL")]
    pub base_url: Option<String>,
    /// Worker threads. The result is the same whatever the number.
    #[arg(long, default_value_t = 1, allow_negative_numbers = true, value_parser = parse_whole::<usize>)]
    pub jobs: usize,
}
