//! `motes search`: a parameter search over a model, and the merge of shard logs.

use crate::args::{SearchArgs, SearcherKind};
use crate::error::{CliError, Result};
use crate::link::{LinkState, View, share_link, view_sizes};
use crate::log::{self, Row};
use crate::output;
use crate::params::{
    chosen_values, lookup_model, merged, metric_names, require_metric, search_space,
};
use crate::shard::{Shard, ShardExecutor, record_index};
use motes::js;
use motes::model::{ModelDefinition, evaluate_model, instantiate};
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
use std::collections::BTreeMap;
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
        |path| Ok(log::read(path)?.into_iter().map(|(_, row)| row.record()).collect()),
    )
}

fn check_counts(args: &SearchArgs) -> Result<()> {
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

/// The rows of the shard's records of a log, each with the share link that opens its run, which begins with `base_url` when it is given. The index of a record counts `replicates` per candidate.
pub(crate) fn build_rows(
    model: &ModelDefinition,
    fixed: &Values,
    log: &[EvaluationRecord],
    replicates: u32,
    shard: Shard,
    base_url: Option<&str>,
    ticks: u64,
) -> Result<Vec<Row>> {
    let mut axis_sizes: BTreeMap<String, Vec<u64>> = BTreeMap::new();
    let mut rows = Vec::new();
    for record in log {
        let index = record_index(record.candidate.id, record.replicate, replicates);
        if !shard.owns(index) {
            continue;
        }
        let values = merged(model, fixed, &record.candidate.values)?;
        let key = serde_json::to_string(&values)?;
        if !axis_sizes.contains_key(&key) {
            let sizes = view_sizes(instantiate(model, &values, record.seed)?.space.as_ref());
            axis_sizes.insert(key.clone(), sizes);
        }
        let view = View::default_for(axis_sizes.get(&key).map_or(&[][..], Vec::as_slice));
        let link = share_link(
            &LinkState {
                model: &model.id,
                values: &values,
                seed: record.seed,
                tick: ticks,
                view: &view,
            },
            base_url,
        )?;
        rows.push(Row {
            index,
            candidate: record.candidate.id,
            replicate: record.replicate,
            seed: record.seed,
            parameters: record.candidate.values.clone(),
            metrics: record.metrics.clone(),
            link,
        });
    }
    Ok(rows)
}

/// Runs a search and writes its log.
///
/// # Errors
///
/// [`CliError::Usage`] for bad arguments; [`CliError::Failure`] when a file cannot be read or written or the search fails.
pub fn search(args: &SearchArgs) -> Result<()> {
    let model = lookup_model(&args.model.model)?;
    let fixed = chosen_values(&model, &args.model.param)?;
    let space = search_space(&model, &fixed, &args.param_range)?;
    check_counts(args)?;
    let known = metric_names(&model, &fixed)?;
    for objective in &args.objective {
        require_metric(&known, &model.id, &objective.name)?;
    }
    let ticks = args.ticks.unwrap_or(model.baseline_ticks);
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
        Arc::new(move |values: &Values, seed: u32| {
            let mut chosen = fixed.clone();
            for (name, value) in values.iter() {
                chosen.insert(name, value.clone());
            }
            evaluate_model(&model, &chosen, seed, ticks)
        })
    };
    let context = SearcherContext {
        space: space.clone(),
        objective_count: args.objective.len(),
        seed: args.seed,
    };
    // Built once here so that a setting the searcher refuses (a population of one, a final temperature above the initial one) is a usage error.
    build_searcher(&settings, &context).map_err(|error| CliError::usage(error.to_string()))?;
    let factory: Arc<SearcherFactory> =
        Arc::new(move |context: &SearcherContext| build_searcher(&settings, context));
    let sharded = ShardExecutor::new(
        executor(args.jobs)?,
        args.shard,
        args.replicates,
        args.seed,
        args.objective.iter().map(|objective| objective.name.clone()).collect(),
        args.searcher.is_adaptive(),
    );
    let options = SearchOptions::new(
        space,
        args.objective.clone(),
        factory,
        evaluate,
        args.budget,
        args.replicates,
        args.seed,
    )
    .with_executor(Arc::new(sharded))
    .with_batch_size(args.batch_size);
    let result = resume_from(&options, &read_prior(args.resume.as_ref())?)?;

    let rows = build_rows(
        &model,
        &fixed,
        &result.log,
        args.replicates,
        args.shard,
        args.base_url.as_deref(),
        ticks,
    )?;
    let text: String = rows
        .iter()
        .map(|row| serde_json::to_string(row).map(|line| format!("{line}\n")))
        .collect::<core::result::Result<_, _>>()?;
    if let Some(path) = &args.csv {
        log::write(path, &log::csv(&rows)?)?;
    }
    args.out.as_ref().map_or_else(|| output::text(&text), |path| log::write(path, &text))
}

/// Merges shard logs into the unsharded log.
///
/// # Errors
///
/// [`CliError::Failure`] when a log cannot be read, the logs do not together hold every record exactly once, or the output cannot be written.
pub fn merge(inputs: &[PathBuf], out: Option<&PathBuf>, expect: Option<u64>) -> Result<()> {
    let mut lines = Vec::new();
    for input in inputs {
        lines.extend(log::read(input)?);
    }
    let text = log::merge(lines, expect)?;
    out.map_or_else(|| output::text(&text), |path| log::write(path, &text))
}
