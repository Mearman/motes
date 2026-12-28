//! The search driver: asks a searcher for candidates, runs the model on each with every replicate seed through an executor, logs every run and tells the searcher the objectives over the replicates.

use crate::error::{Error, Result};
use crate::search::objective::Evaluation;
pub use crate::search::objective::Metrics;
use crate::search::objective::{Aggregate, ObjectiveSpec, objective_values, validate_objectives};
use crate::search::observe::missing_metric;
use crate::search::parameter::{Candidate, ParameterSpace, Values, validate_space};
use crate::search::replicates::replicate_seed;
use crate::search::searcher::{Searcher, SearcherContext};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::Arc;

/// The model under search: runs once with the given parameter values and seed and returns named metrics.
pub type Model = dyn Fn(&Values, u32) -> Result<Metrics> + Send + Sync;

/// Builds the searcher of a search from its context. It is called afresh for every run, so a resumed search starts from a new searcher and replays the log into it.
pub type SearcherFactory = dyn Fn(&SearcherContext) -> Result<Box<dyn Searcher>> + Send + Sync;

/// The work an executor runs over each job: one run of the model. It may borrow, so an executor can hand its own work over to another around the work it was given.
pub type Work<'a> = dyn Fn(&Job) -> Result<EvaluationRecord> + Send + Sync + 'a;

/// One run to perform: a candidate and which replicate it is.
#[derive(Debug, Clone, PartialEq)]
pub struct Job {
    /// The candidate.
    pub candidate: Candidate,
    /// The replicate index, from zero.
    pub replicate: u32,
}

/// One run of the model: the candidate, which replicate it was, the seed the model received and the metrics it returned. Serialises as plain JSON.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvaluationRecord {
    /// The candidate.
    pub candidate: Candidate,
    /// The replicate index, from zero.
    pub replicate: u32,
    /// The seed the model received.
    pub seed: u32,
    /// The metrics the model returned.
    pub metrics: Metrics,
}

/// Runs work over jobs and returns the results in the order of the jobs, however the work is scheduled. A thread pool or a remote queue plugs in here; the search's result does not depend on the order in which the work completes.
pub trait Executor: Send + Sync {
    /// Runs `work` on every job and returns one result per job, aligned with `jobs`.
    ///
    /// # Errors
    ///
    /// The first error `work` returns, or the executor's own failure.
    fn map(&self, jobs: &[Job], work: &Work<'_>) -> Result<Vec<EvaluationRecord>>;
}

/// Runs the work one job at a time, in order.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SequentialExecutor;

impl Executor for SequentialExecutor {
    fn map(&self, jobs: &[Job], work: &Work<'_>) -> Result<Vec<EvaluationRecord>> {
        jobs.iter().map(work).collect()
    }
}

/// The number of candidates asked for at once unless [`SearchOptions::batch_size`] is changed.
pub const DEFAULT_BATCH_SIZE: usize = 8;

/// A search: the space, the objectives, the searcher, the model and how much to spend.
///
/// [`SearchOptions::new`] makes one, with the settings most searches leave alone at their defaults; the `with_` methods and the fields change them.
#[derive(Clone)]
#[non_exhaustive]
pub struct SearchOptions {
    /// The parameters.
    pub space: ParameterSpace,
    /// The objectives, in order.
    pub objectives: Vec<ObjectiveSpec>,
    /// Builds the searcher.
    pub searcher: Arc<SearcherFactory>,
    /// The model.
    pub evaluate: Arc<Model>,
    /// The most model runs to spend. A candidate costs `replicates` of them, so the search ends after `budget / replicates` candidates (rounded down).
    pub budget: usize,
    /// Model runs per candidate. Replicate `r` uses the same seed for every candidate.
    pub replicates: u32,
    /// How the replicates of a candidate become the value of each objective; [`Aggregate::Mean`] unless changed. A search refuses [`Aggregate::Worst`] of one replicate, which is its mean too.
    pub aggregate: Aggregate,
    /// The seed of the search.
    pub search_seed: u32,
    /// Runs the model; [`SequentialExecutor`] unless changed.
    pub executor: Arc<dyn Executor>,
    /// How many candidates are asked for at once; a larger batch gives an executor more to run in parallel. The batch boundaries are part of what makes a search reproducible, so a resumed search needs the same value. [`DEFAULT_BATCH_SIZE`] unless changed.
    pub batch_size: usize,
}

impl core::fmt::Debug for SearchOptions {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        formatter
            .debug_struct("SearchOptions")
            .field("space", &self.space)
            .field("objectives", &self.objectives)
            .field("budget", &self.budget)
            .field("replicates", &self.replicates)
            .field("aggregate", &self.aggregate)
            .field("search_seed", &self.search_seed)
            .field("batch_size", &self.batch_size)
            .finish_non_exhaustive()
    }
}

impl SearchOptions {
    /// A search with the sequential executor and the default batch size.
    #[must_use]
    pub fn new(
        space: ParameterSpace,
        objectives: Vec<ObjectiveSpec>,
        searcher: Arc<SearcherFactory>,
        evaluate: Arc<Model>,
        budget: usize,
        replicates: u32,
        search_seed: u32,
    ) -> Self {
        Self {
            space,
            objectives,
            searcher,
            evaluate,
            budget,
            replicates,
            aggregate: Aggregate::Mean,
            search_seed,
            executor: Arc::new(SequentialExecutor),
            batch_size: DEFAULT_BATCH_SIZE,
        }
    }

    /// The search run by another executor.
    #[must_use]
    pub fn with_executor(mut self, executor: Arc<dyn Executor>) -> Self {
        self.executor = executor;
        self
    }

    /// The search with another way of turning replicates into objectives.
    #[must_use]
    pub const fn with_aggregate(mut self, aggregate: Aggregate) -> Self {
        self.aggregate = aggregate;
        self
    }

    /// The search with another batch size.
    #[must_use]
    pub const fn with_batch_size(mut self, batch_size: usize) -> Self {
        self.batch_size = batch_size;
        self
    }
}

/// The outcome of a search.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SearchResult {
    /// Every model run, ordered by candidate id then replicate; serialisable.
    pub log: Vec<EvaluationRecord>,
    /// One evaluation per candidate, in id order, with objectives aggregated over replicates and oriented so smaller is better.
    pub evaluations: Vec<Evaluation>,
}

/// The metrics of a run, each of which must be finite.
pub(crate) fn check_metrics(metrics: Metrics) -> Result<Metrics> {
    if let Some((name, _)) = metrics.iter().find(|(_, value)| !value.is_finite()) {
        return Err(Error::Range(format!("metric {name} is not finite")));
    }
    Ok(metrics)
}

/// The refusal of a metric a run did not report.
pub(crate) fn unreported(metrics: &Metrics, metric: &str) -> Error {
    let reported = metrics.keys().map(String::as_str);
    Error::Range(missing_metric("the model", reported, metric, "observe the run"))
}

/// Runs a search to its budget or until the searcher has no more to offer.
///
/// It asks the searcher for batches of candidates, evaluates each with every replicate seed through the executor, appends the runs to the log in candidate and replicate order and tells the searcher the aggregated, oriented objectives in candidate id order. The result depends only on the options, never on the order in which the executor completes the work.
///
/// # Errors
///
/// [`Error::Range`] when an option is invalid, or the model returns a non-finite metric or lacks an objective's metric; whatever the model, the searcher or the executor returns.
///
/// ```
/// use std::sync::Arc;
/// use motes::search::objective::{Direction, ObjectiveSpec};
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::run::{Metrics, SearchOptions, best_evaluation, run_search};
/// use motes::search::searchers::random::RandomSearcher;
///
/// let options = SearchOptions::new(
///     ParameterSpace::new().with("x", ParameterSpec::real(-2.0, 2.0)),
///     vec![ObjectiveSpec::new("value", Direction::Minimise)],
///     Arc::new(|context| Ok(Box::new(RandomSearcher::new(context.clone())?))),
///     Arc::new(|values, seed| {
///         let x = values.number("x")?;
///         Ok(Metrics::from([("value".to_owned(), x * x + f64::from(seed % 10) / 100.0)]))
///     }),
///     30,
///     3,
///     1,
/// );
/// let result = run_search(&options)?;
/// assert_eq!(result.log.len(), 30);
/// assert_eq!(result.evaluations.len(), 10);
/// assert!(best_evaluation(&result.evaluations)?.objectives[0] < 2.0);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn run_search(options: &SearchOptions) -> Result<SearchResult> {
    run_with_log(options, &[])
}

/// Resumes a search from the log of an earlier run with the same options.
///
/// The searcher is rebuilt by replaying the log, so only model runs beyond it are evaluated and the result equals an uninterrupted search.
///
/// `log` may be any prefix of the original log, including one cut in the middle of a candidate's replicates or of a batch.
///
/// A record's values are compared in order, so a stored log must keep the order of each candidate's values: read it from JSON text (or another order-preserving form), not through a [`serde_json::Value`], whose objects sort their keys.
///
/// # Errors
///
/// As [`run_search`], and [`Error::LogMismatch`] when a record holds other parameter values or another seed than the run it is replayed into.
pub fn resume_from(options: &SearchOptions, log: &[EvaluationRecord]) -> Result<SearchResult> {
    run_with_log(options, log)
}

fn check_positive(name: &str, value: usize) -> Result<()> {
    if value < 1 {
        return Err(Error::Range(format!("{name} must be a positive integer")));
    }
    Ok(())
}

fn run_with_log(options: &SearchOptions, prior_log: &[EvaluationRecord]) -> Result<SearchResult> {
    validate_space(&options.space)?;
    validate_objectives(&options.objectives)?;
    check_positive("budget", options.budget)?;
    if options.replicates < 1 {
        return Err(Error::Range("replicates must be a positive integer".to_owned()));
    }
    if options.aggregate == Aggregate::Worst && options.replicates < 2 {
        return Err(Error::Range(
            "aggregate worst needs replicates of at least 2: one run is both the worst and the mean"
                .to_owned(),
        ));
    }
    check_positive("batchSize", options.batch_size)?;
    let replicates = usize::try_from(options.replicates)
        .map_err(|_| Error::Range("replicates must fit the platform's index".to_owned()))?;
    let prior: BTreeMap<(u64, u32), EvaluationRecord> = prior_log
        .iter()
        .map(|record| ((record.candidate.id, record.replicate), record.clone()))
        .collect();
    let mut searcher = (options.searcher)(&SearcherContext {
        space: options.space.clone(),
        objective_count: options.objectives.len(),
        seed: options.search_seed,
    })?;
    let candidate_limit = options.budget / replicates;
    let evaluate = Arc::clone(&options.evaluate);
    let search_seed = options.search_seed;
    let work = move |job: &Job| -> Result<EvaluationRecord> {
        let seed = replicate_seed(search_seed, job.replicate);
        if let Some(earlier) = prior.get(&(job.candidate.id, job.replicate)) {
            if earlier.seed != seed || earlier.candidate.values != job.candidate.values {
                return Err(Error::LogMismatch {
                    candidate: job.candidate.id,
                    replicate: job.replicate,
                });
            }
            return Ok(earlier.clone());
        }
        let metrics = check_metrics(evaluate(&job.candidate.values, seed)?)?;
        Ok(EvaluationRecord {
            candidate: job.candidate.clone(),
            replicate: job.replicate,
            seed,
            metrics,
        })
    };
    let mut log = Vec::new();
    let mut evaluations = Vec::new();
    let mut asked = 0;
    while asked < candidate_limit {
        let mut candidates = searcher.ask(options.batch_size.min(candidate_limit - asked))?;
        if candidates.is_empty() {
            break;
        }
        asked += candidates.len();
        let jobs: Vec<Job> = candidates
            .iter()
            .flat_map(|candidate| {
                (0..options.replicates)
                    .map(|replicate| Job { candidate: candidate.clone(), replicate })
            })
            .collect();
        let mut records = options.executor.map(&jobs, &work)?;
        records.sort_by_key(|record| (record.candidate.id, record.replicate));
        candidates.sort_by_key(|candidate| candidate.id);
        let mut told = Vec::with_capacity(candidates.len());
        for candidate in candidates {
            let own: Vec<&EvaluationRecord> =
                records.iter().filter(|record| record.candidate.id == candidate.id).collect();
            let mut aggregated = Metrics::new();
            for spec in &options.objectives {
                let samples = own
                    .iter()
                    .map(|record| {
                        record
                            .metrics
                            .get(&spec.name)
                            .copied()
                            .ok_or_else(|| unreported(&record.metrics, &spec.name))
                    })
                    .collect::<Result<Vec<f64>>>()?;
                aggregated
                    .insert(spec.name.clone(), options.aggregate.over(spec.direction, &samples)?);
            }
            let objectives = objective_values(&options.objectives, &aggregated)?;
            told.push(Evaluation { candidate, objectives });
        }
        log.extend(records);
        searcher.tell(&told)?;
        evaluations.extend(told);
    }
    Ok(SearchResult { log, evaluations })
}

/// The best evaluation of a single-objective search: the smallest first objective, the earliest on a tie. An evaluation without objectives counts as infinitely bad.
///
/// # Errors
///
/// [`Error::Range`] when there are no evaluations or an evaluation has no objective.
pub fn best_evaluation(evaluations: &[Evaluation]) -> Result<&Evaluation> {
    let first_objective = |evaluation: &Evaluation| {
        evaluation
            .objectives
            .first()
            .copied()
            .ok_or_else(|| Error::Range("an evaluation has no objective".to_owned()))
    };
    let mut best = evaluations
        .first()
        .ok_or_else(|| Error::Range("there is no best of no evaluations".to_owned()))?;
    for evaluation in evaluations {
        if first_objective(evaluation)? < first_objective(best)? {
            best = evaluation;
        }
    }
    Ok(best)
}
