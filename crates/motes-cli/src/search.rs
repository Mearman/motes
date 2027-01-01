//! `motes search`: a parameter search over a model, and the merge of shard logs.

use crate::args::{
    AggregateKind, DEFAULT_FINAL_TEMPERATURE, DEFAULT_INITIAL_TEMPERATURE, DEFAULT_STEP_SIZE,
    MergeArgs, SearchArgs, SearcherKind,
};
use crate::error::{CliError, Result};
use crate::log;
use crate::output;
use crate::params::{
    bounded, check_observation, chosen_values, lookup_model, metric_names, observing_flag,
    require_metric, search_space,
};
use crate::shard::{Shard, ShardExecutor};
use crate::stream::{LogWriter, Progress, recorded};
use motes::js;
use motes::model::link::RunLinks;
use motes::model::observe_model;
use motes::search::parameter::{ParameterSpace, ParameterSpec, Values};
use motes::search::run::{
    EvaluationRecord, Executor, Model, SearchOptions, SearcherFactory, SequentialExecutor,
    resume_from,
};
use motes::search::searcher::{Searcher, SearcherContext};
use motes::search::searchers::annealing::{AnnealingOptions, AnnealingSearcher};
use motes::search::searchers::bayesian::{BayesianOptions, BayesianSearcher};
use motes::search::searchers::cmaes::{CmaesOptions, CmaesSearcher};
use motes::search::searchers::genetic::{GeneticOptions, GeneticSearcher};
use motes::search::searchers::grid::{GridOptions, GridSearcher};
use motes::search::searchers::latin_hypercube::{LatinHypercubeOptions, LatinHypercubeSearcher};
use motes::search::searchers::nsga2::{Nsga2Options, Nsga2Searcher};
use motes::search::searchers::random::RandomSearcher;
use motes::search::searchers::sobol::{SobolOptions, SobolSearcher};
use motes::search::threaded::ThreadedExecutor;
use std::io::{IsTerminal, Write, stderr, stdout};
use std::path::PathBuf;
use std::sync::Arc;

/// What the searcher factory needs beyond the context the library gives it.
#[derive(Debug, Clone)]
struct Settings {
    kind: SearcherKind,
    levels: usize,
    samples: usize,
    population: Option<usize>,
    cooling_moves: u32,
    initial_temperature: f64,
    final_temperature: f64,
    step_size: f64,
}

fn build_searcher(
    settings: &Settings,
    context: &SearcherContext,
) -> motes::Result<Box<dyn Searcher>> {
    let context = context.clone();
    Ok(match settings.kind {
        SearcherKind::Grid => {
            Box::new(GridSearcher::new(GridOptions::new(context, settings.levels))?)
        }
        SearcherKind::Random => Box::new(RandomSearcher::new(context)?),
        SearcherKind::Lhs => Box::new(LatinHypercubeSearcher::new(LatinHypercubeOptions {
            context,
            samples: settings.samples,
        })?),
        SearcherKind::Sobol => Box::new(SobolSearcher::new(SobolOptions::new(context))?),
        SearcherKind::Annealing => Box::new(AnnealingSearcher::new(AnnealingOptions {
            context,
            initial_temperature: settings.initial_temperature,
            final_temperature: settings.final_temperature,
            cooling_moves: settings.cooling_moves,
            step_size: settings.step_size,
        })?),
        SearcherKind::Genetic => {
            let mut options = GeneticOptions::new(context);
            if let Some(population) = settings.population {
                options.population_size = population;
            }
            Box::new(GeneticSearcher::new(options)?)
        }
        SearcherKind::Nsga2 => {
            let mut options = Nsga2Options::new(context);
            if let Some(population) = settings.population {
                options.population_size = population;
            }
            Box::new(Nsga2Searcher::new(options)?)
        }
        SearcherKind::Cmaes => {
            let mut options = CmaesOptions::new(context);
            options.population_size = settings.population;
            Box::new(CmaesSearcher::new(options)?)
        }
        SearcherKind::Bayesian => Box::new(BayesianSearcher::new(BayesianOptions::new(context))?),
    })
}

/// The usage error of settings a searcher refuses, naming the flags at fault: those that, put back to their default alone, let it build, or every flag that differs from its default when no single one does.
fn refused(
    settings: &Settings,
    context: &SearcherContext,
    derived_levels: usize,
    error: &motes::Error,
) -> CliError {
    let mut changed = Vec::new();
    let mut consider = |differs: bool, flag: String, restored: Settings| {
        if differs {
            changed.push((flag, build_searcher(&restored, context).is_ok()));
        }
    };
    consider(
        settings.levels != derived_levels,
        format!("--levels {}", settings.levels),
        Settings { levels: derived_levels, ..settings.clone() },
    );
    if let Some(population) = settings.population {
        consider(
            true,
            format!("--population {population}"),
            Settings { population: None, ..settings.clone() },
        );
    }
    consider(
        settings.initial_temperature.to_bits() != DEFAULT_INITIAL_TEMPERATURE.to_bits(),
        format!("--initial-temperature {}", settings.initial_temperature),
        Settings { initial_temperature: DEFAULT_INITIAL_TEMPERATURE, ..settings.clone() },
    );
    consider(
        settings.final_temperature.to_bits() != DEFAULT_FINAL_TEMPERATURE.to_bits(),
        format!("--final-temperature {}", settings.final_temperature),
        Settings { final_temperature: DEFAULT_FINAL_TEMPERATURE, ..settings.clone() },
    );
    consider(
        settings.step_size.to_bits() != DEFAULT_STEP_SIZE.to_bits(),
        format!("--step-size {}", settings.step_size),
        Settings { step_size: DEFAULT_STEP_SIZE, ..settings.clone() },
    );
    let at_fault = changed.iter().any(|(_, fixes)| *fixes);
    let flags: Vec<&str> = changed
        .iter()
        .filter(|(_, fixes)| *fixes || !at_fault)
        .map(|(flag, _)| flag.as_str())
        .collect();
    if flags.is_empty() {
        CliError::usage(error.to_string())
    } else {
        CliError::usage(format!("{}: {error}", flags.join(" ")))
    }
}

/// A count read as a `usize`, saturating at the largest when it does not fit.
fn saturating_count(count: u32) -> usize {
    let fitting = usize::try_from(count).ok();
    fitting.unwrap_or(usize::MAX)
}

/// The number of points a grid of `levels` levels per real or integer parameter holds.
fn grid_size(space: &ParameterSpace, levels: usize) -> usize {
    space.iter().fold(1_usize, |size, (_, spec)| {
        let along = match spec {
            ParameterSpec::Real { .. } => levels,
            ParameterSpec::Integer { min, max, .. } => {
                // The bounds of an integer parameter are whole numbers, so the count of its values is exact.
                let values = js::max(max - min, 0.0) + 1.0;
                // A count beyond a `usize` is above any number of levels.
                let available_found = js::exact_usize(values);
                let available = available_found.unwrap_or(usize::MAX);
                levels.min(available)
            }
            ParameterSpec::Choice { choices } => choices.len(),
        };
        size.saturating_mul(along)
    })
}

/// The finest grid, at least two levels per real parameter, that fits in `candidates` points; a coarser one when even two levels do not fit.
fn grid_levels(space: &ParameterSpace, candidates: usize) -> usize {
    let mut levels = 2;
    while grid_size(space, levels + 1) <= candidates && levels < candidates {
        levels += 1;
    }
    levels
}

/// The executor that runs the model: sequential for one job, threaded for more.
///
/// # Errors
///
/// [`CliError::Usage`] when `jobs` is zero.
pub fn executor(jobs: usize) -> Result<Arc<dyn Executor>> {
    if jobs < 1 {
        return Err(CliError::usage("--jobs must be at least 1"));
    }
    if jobs == 1 {
        return Ok(Arc::new(SequentialExecutor));
    }
    Ok(Arc::new(ThreadedExecutor::new(jobs)?))
}

fn read_prior(path: Option<&PathBuf>) -> Result<Vec<EvaluationRecord>> {
    path.map_or_else(
        || Ok(Vec::new()),
        |path| {
            let (rows, cut_short) = log::read_unfinished(path).map_err(|error| {
                // Of the files stopped searches left, the one that holds the most rows is the one to go on from.
                let Some(left) = output::furthest_left(path).filter(|_| !path.exists()) else {
                    return error;
                };
                let left = left.display();
                error.followed_by(&format!(
                    "; {left} holds the rows of a search that did not finish: --resume {left}"
                ))
            })?;
            if cut_short {
                writeln!(
                    stderr().lock(),
                    "motes: {}: the last line is cut short, so its run is done again",
                    path.display()
                )?;
            }
            Ok(rows.into_iter().map(|(_, row)| row.record()).collect())
        },
    )
}

/// Checks that the counts of a search go together: a budget that pays for a candidate, objectives the searcher takes and replicates to aggregate.
///
/// # Errors
///
/// [`CliError::Usage`] naming the flags that do not.
pub fn check_counts(args: &SearchArgs) -> Result<()> {
    if args.replicates < 1 {
        return Err(CliError::usage("--replicates must be at least 1"));
    }
    if args.batch_size < 1 {
        return Err(CliError::usage("--batch-size must be at least 1"));
    }
    // Replicates beyond a `usize` are more than any budget affords.
    let affordable = saturating_count(args.replicates);
    if args.budget < affordable {
        return Err(CliError::usage(format!(
            "--budget {} cannot pay for one candidate of {} replicates",
            args.budget, args.replicates
        )));
    }
    if args.aggregate == AggregateKind::Worst && args.replicates < 2 {
        return Err(CliError::usage(
            "--aggregate worst needs --replicates of at least 2: one run is both the worst and the mean",
        ));
    }
    let single = !matches!(
        args.searcher,
        SearcherKind::Nsga2
            | SearcherKind::Grid
            | SearcherKind::Random
            | SearcherKind::Lhs
            | SearcherKind::Sobol
    );
    if single && args.objective.len() != 1 {
        return Err(CliError::usage(format!(
            "this searcher optimises one objective, but {} were given",
            args.objective.len()
        )));
    }
    Ok(())
}

/// The runs a search performs at most: those of every candidate its budget pays for, or the shard's when the others can be skipped.
fn runs_at_most(args: &SearchArgs) -> Result<u64> {
    let replicates = saturating_count(args.replicates);
    let runs = u64::try_from(args.budget / replicates * replicates)
        .map_err(|_| CliError::usage(format!("--budget {} is too many runs", args.budget)))?;
    let Shard { position, count } = args.shard;
    Ok(if args.searcher.is_adaptive() {
        runs
    } else {
        runs.saturating_sub(position).div_ceil(count)
    })
}

/// Runs a search and writes its log, a row at a time as the runs finish.
///
/// # Errors
///
/// [`CliError::Usage`] for bad arguments; [`CliError::Failure`] when a file cannot be read or written or the search fails.
pub fn search(args: &SearchArgs) -> Result<()> {
    let model = lookup_model(&args.model.model)?;
    let fixed = chosen_values(&model, &args.model.param)?;
    let space = search_space(&model, &fixed, &args.param_range)?;
    check_counts(args)?;
    output::check(&[("--out", args.out.as_ref()), ("--csv", args.csv.as_ref())], args.force)?;
    let ticks = args.ticks.unwrap_or(model.baseline_ticks);
    check_observation(args.observe, ticks)?;
    let objectives = bounded(&args.objective, &args.bound)?;
    let known = metric_names(&model, &fixed, args.observe)?;
    for objective in &args.objective {
        require_metric(&known, &model.id, &objective.name, &observing_flag(ticks))?;
    }
    let candidates = args.budget / saturating_count(args.replicates);
    let derived_levels = grid_levels(&space, candidates);
    let levels = args.levels.unwrap_or(derived_levels);
    let cooling = u32::try_from(candidates).ok();
    let settings = Settings {
        kind: args.searcher,
        levels,
        samples: candidates,
        population: args.population,
        cooling_moves: cooling.unwrap_or(u32::MAX).max(1),
        initial_temperature: args.initial_temperature,
        final_temperature: args.final_temperature,
        step_size: args.step_size,
    };
    let evaluate: Arc<Model> = {
        let model = model.clone();
        let fixed = fixed.clone();
        let observe = args.observe;
        Arc::new(move |values: &Values, seed: u32| {
            let mut chosen = fixed.clone();
            for (name, value) in values.iter() {
                chosen.insert(name, value.clone());
            }
            observe_model(&model, &chosen, seed, ticks, observe)
        })
    };
    let context = SearcherContext {
        space: space.clone(),
        objective_count: args.objective.len(),
        seed: args.seed,
    };
    // Built once here so that a setting the searcher refuses (a population of one, a final temperature above the initial one) is a usage error.
    build_searcher(&settings, &context)
        .map_err(|error| refused(&settings, &context, derived_levels, &error))?;
    let factory: Arc<SearcherFactory> =
        Arc::new(move |context: &SearcherContext| build_searcher(&settings, context));
    let prior = read_prior(args.resume.as_ref())?;
    // Rows on the terminal show how far the search is, so only a log that goes elsewhere is counted there.
    let counted = stderr().is_terminal() && (args.out.is_some() || !stdout().is_terminal());
    let mut log = LogWriter::open(
        RunLinks::new(&model, &fixed, ticks, args.base_url.as_deref()),
        args.replicates,
        args.shard,
        [args.out.as_ref(), args.csv.as_ref()],
        args.force,
        Progress::new(counted.then(stderr), runs_at_most(args)?),
    )?;
    let outcome = recorded(
        executor(args.jobs)?,
        |executor| {
            let sharded = ShardExecutor::new(
                executor,
                args.shard,
                args.replicates,
                args.seed,
                args.objective.iter().map(|objective| objective.name.clone()).collect(),
                args.searcher.is_adaptive(),
            );
            let options = SearchOptions::new(
                space,
                objectives,
                factory,
                evaluate,
                args.budget,
                args.replicates,
                args.seed,
            )
            .with_executor(Arc::new(sharded))
            .with_batch_size(args.batch_size)
            .with_aggregate(args.aggregate.into());
            resume_from(&options, &prior)?;
            Ok(())
        },
        |record| log.keep(record),
    );
    log.close(outcome)
}

/// Merges shard logs into the unsharded log.
///
/// # Errors
///
/// [`CliError::Usage`] when the output exists and may not be replaced; [`CliError::Failure`] when a log cannot be read, the logs do not together hold every record exactly once, or the output cannot be written.
pub fn merge(args: &MergeArgs) -> Result<()> {
    output::check(&[("--out", args.out.as_ref())], args.force)?;
    let mut lines = Vec::new();
    for input in &args.inputs {
        lines.extend(log::read(input)?);
    }
    let text = log::merge(lines, args.expect)?;
    args.out
        .as_ref()
        .map_or_else(|| output::text(&text), |path| output::file(path, text.as_bytes(), args.force))
}
