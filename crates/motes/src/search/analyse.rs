//! Sensitivity analysis of a model over its parameter space: Morris screening and Sobol indices, keyed by parameter name.
//!
//! The model runs at points of the unit cube decoded with [`decode_unit`] (so a logarithmic, integer or choice parameter moves on its own scale), `replicates` times at each with the replicate seeds of a search, through the same [`Executor`] a search uses; the metric analysed is the replicate mean.

use crate::error::{Error, Result};
use crate::search::parameter::{Candidate, ParameterSpace, decode_unit, validate_space};
use crate::search::replicates::{mean, replicate_seed};
use crate::search::run::{EvaluationRecord, Executor, Job, Model, SequentialExecutor, unreported};
use crate::search::sensitivity::morris::{
    MorrisIndices, MorrisOptions, morris_design, morris_indices,
};
use crate::search::sensitivity::sobol_indices::{
    IndexEstimate, SobolIndicesOptions, SobolOutputs, sobol_design, sobol_indices,
};
use std::collections::BTreeMap;
use std::sync::Arc;

/// What every sensitivity analysis of a model needs.
#[derive(Clone)]
pub struct AnalysisOptions {
    /// The parameters.
    pub space: ParameterSpace,
    /// The model: runs once with the given parameter values and seed and returns named metrics, each finite.
    pub evaluate: Arc<Model>,
    /// The metric whose sensitivity to the parameters is analysed.
    pub metric: String,
    /// Model runs per design point, averaged. Replicate r uses the same seed at every point, as in a search.
    pub replicates: u32,
    /// The seed of the design and of the replicates.
    pub seed: u32,
    /// Runs the model; [`SequentialExecutor`] unless changed.
    pub executor: Arc<dyn Executor>,
}

impl core::fmt::Debug for AnalysisOptions {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        formatter
            .debug_struct("AnalysisOptions")
            .field("space", &self.space)
            .field("metric", &self.metric)
            .field("replicates", &self.replicates)
            .field("seed", &self.seed)
            .finish_non_exhaustive()
    }
}

impl AnalysisOptions {
    /// Options with the sequential executor.
    #[must_use]
    pub fn new(
        space: ParameterSpace,
        evaluate: Arc<Model>,
        metric: impl Into<String>,
        replicates: u32,
        seed: u32,
    ) -> Self {
        Self {
            space,
            evaluate,
            metric: metric.into(),
            replicates,
            seed,
            executor: Arc::new(SequentialExecutor),
        }
    }

    /// The options run by another executor.
    #[must_use]
    pub fn with_executor(mut self, executor: Arc<dyn Executor>) -> Self {
        self.executor = executor;
        self
    }
}

/// The options of a Morris screening of a model.
#[derive(Debug, Clone)]
pub struct MorrisAnalysisOptions {
    /// The model, space, metric, replicates and seed.
    pub analysis: AnalysisOptions,
    /// The number of levels per parameter, an even integer of at least 2.
    pub levels: usize,
    /// The number of trajectories, at least 2; each costs one more run per point than there are parameters.
    pub trajectories: usize,
}

/// The options of a Sobol analysis of a model.
#[derive(Debug, Clone)]
pub struct SobolAnalysisOptions {
    /// The model, space, metric, replicates and seed.
    pub analysis: AnalysisOptions,
    /// The rows of each sample matrix, at least 2; the model runs at `samples * (parameters + 2)` points.
    pub samples: usize,
    /// The bootstrap resamples behind the intervals; see [`SobolIndicesOptions`].
    pub resamples: Option<usize>,
}

/// The first-order and total-effect indices of one parameter.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SobolParameterIndices {
    /// The share of the variance the parameter alone explains.
    pub first_order: IndexEstimate,
    /// The share of the variance that involves the parameter.
    pub total: IndexEstimate,
}

/// The design of an analysis: which method, and how large.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AnalysisMethod {
    /// Morris elementary effects along random trajectories.
    Morris {
        /// The grid levels of each unit-cube coordinate, an even integer of at least 2.
        levels: usize,
        /// The number of trajectories, at least 2.
        trajectories: usize,
    },
    /// Sobol first-order and total-effect indices by the Saltelli scheme.
    Sobol {
        /// The rows of each sample matrix, at least 2.
        samples: usize,
        /// The bootstrap resamples behind the intervals; see [`SobolIndicesOptions`].
        resamples: Option<usize>,
    },
}

/// The indices of an analysis, keyed by parameter name.
#[derive(Debug, Clone, PartialEq)]
pub enum AnalysisIndices {
    /// Morris screening.
    Morris(BTreeMap<String, MorrisIndices>),
    /// Sobol indices.
    Sobol {
        /// Each parameter's indices.
        parameters: BTreeMap<String, SobolParameterIndices>,
        /// The variance of the metric over the A and B samples together.
        variance: f64,
    },
}

const fn sobol_options(
    dimension: usize,
    samples: usize,
    resamples: Option<usize>,
    seed: u32,
) -> SobolIndicesOptions {
    SobolIndicesOptions { dimension, samples, seed, resamples }
}

/// The unit-cube points of an analysis's design.
///
/// They come in the order [`indices_from_means`] reads their replicate means back: Morris trajectory after trajectory, Sobol the rows of A, then of B, then of each `AB_i`.
///
/// # Errors
///
/// [`Error::Range`] when the dimension, the seed or the method's sizes are out of range.
pub fn design_points(dimension: usize, method: AnalysisMethod, seed: u32) -> Result<Vec<Vec<f64>>> {
    Ok(match method {
        AnalysisMethod::Morris { levels, trajectories } => {
            morris_design(&MorrisOptions { dimension, levels, trajectories, seed })?
                .points
                .into_iter()
                .flatten()
                .collect()
        }
        AnalysisMethod::Sobol { samples, resamples } => {
            let design = sobol_design(&sobol_options(dimension, samples, resamples, seed))?;
            let mut rows = design.a;
            rows.extend(design.b);
            rows.extend(design.ab.into_iter().flatten());
            rows
        }
    })
}

/// The model runs of a design: every point `replicates` times, the point's position as the candidate id, ordered by point and then replicate.
///
/// The run at position `point * replicates + replicate` is the analysis's equivalent of a search log's record index.
///
/// # Errors
///
/// [`Error::Range`] when `replicates` is zero or a point does not decode in the space.
pub fn design_jobs(
    space: &ParameterSpace,
    points: &[Vec<f64>],
    replicates: u32,
) -> Result<Vec<Job>> {
    if replicates < 1 {
        return Err(Error::Range("replicates must be a positive integer".to_owned()));
    }
    let count = usize::try_from(replicates)
        .map_err(|_| Error::Range("replicates does not fit a count".to_owned()))?;
    let mut jobs = Vec::with_capacity(points.len() * count);
    for (index, point) in points.iter().enumerate() {
        let values = decode_unit(space, point)?;
        let id = u64::try_from(index)
            .map_err(|_| Error::Range("too many design points to number".to_owned()))?;
        for replicate in 0..replicates {
            jobs.push(Job { candidate: Candidate { id, values: values.clone() }, replicate });
        }
    }
    Ok(jobs)
}

/// Runs the jobs of a design (all of them, or one shard's) through the analysis's executor with the replicate seeds of a search, returning a record for each in order.
///
/// # Errors
///
/// Whatever the model or the executor returns.
pub fn run_jobs(options: &AnalysisOptions, jobs: &[Job]) -> Result<Vec<EvaluationRecord>> {
    let evaluate = Arc::clone(&options.evaluate);
    let seed = options.seed;
    options.executor.map(jobs, &move |job: &Job| {
        let run_seed = replicate_seed(seed, job.replicate);
        let metrics = evaluate(&job.candidate.values, run_seed)?;
        Ok(EvaluationRecord {
            candidate: job.candidate.clone(),
            replicate: job.replicate,
            seed: run_seed,
            metrics,
        })
    })
}

/// The mean of the metric over each point's `replicates` records, in point order.
///
/// `records` must be the records of every run of a design, ordered by point and then replicate.
///
/// # Errors
///
/// [`Error::Range`] when `replicates` is zero, the records are not a whole number of points or one lacks the metric as a finite number.
pub fn replicate_means(
    records: &[EvaluationRecord],
    metric: &str,
    replicates: u32,
) -> Result<Vec<f64>> {
    let per_point = usize::try_from(replicates)
        .map_err(|_| Error::Range("replicates do not fit a count".to_owned()))?;
    if per_point < 1 || !records.len().is_multiple_of(per_point) {
        return Err(Error::Range(
            "the records are not a whole number of points of the replicates".to_owned(),
        ));
    }
    let mut values = Vec::with_capacity(records.len());
    for record in records {
        match record.metrics.get(metric) {
            Some(value) if value.is_finite() => values.push(*value),
            Some(_) => return Err(Error::Range(format!("metric {metric} is not finite"))),
            None => return Err(unreported(&record.metrics, metric)),
        }
    }
    values.chunks(per_point).map(mean).collect()
}

/// The indices of an analysis from the replicate mean at each point of its design, in design order.
///
/// `names` are the parameters in the space's order; the design is rebuilt from `names.len()`, `method` and `seed`, which must be those that built the points.
///
/// # Errors
///
/// [`Error::Range`] when an option is out of range, the means do not match the design or the metric is constant.
pub fn indices_from_means(
    names: &[String],
    method: AnalysisMethod,
    seed: u32,
    means: &[f64],
) -> Result<AnalysisIndices> {
    let dimension = names.len();
    match method {
        AnalysisMethod::Morris { levels, trajectories } => {
            let design = morris_design(&MorrisOptions { dimension, levels, trajectories, seed })?;
            let size = design
                .points
                .first()
                .ok_or_else(|| Error::Range("the design has no trajectories".to_owned()))?
                .len();
            if means.len() != size * design.points.len() {
                return Err(Error::Range("the means must match the design's points".to_owned()));
            }
            let outputs: Vec<Vec<f64>> = means.chunks(size).map(<[f64]>::to_vec).collect();
            Ok(AnalysisIndices::Morris(by_name(names, morris_indices(&design, &outputs)?)))
        }
        AnalysisMethod::Sobol { samples, resamples } => {
            let index_options = sobol_options(dimension, samples, resamples, seed);
            if means.len() != samples * (dimension + 2) {
                return Err(Error::Range("the means must match the design's points".to_owned()));
            }
            let mut columns = means.chunks(samples).map(<[f64]>::to_vec);
            let missing =
                || Error::Range("the measurements are shorter than the design".to_owned());
            let a = columns.next().ok_or_else(missing)?;
            let b = columns.next().ok_or_else(missing)?;
            let indices =
                sobol_indices(&index_options, &SobolOutputs { a, b, ab: columns.collect() })?;
            let results = indices
                .first_order
                .into_iter()
                .zip(indices.total)
                .map(|(first_order, total)| SobolParameterIndices { first_order, total })
                .collect();
            Ok(AnalysisIndices::Sobol {
                parameters: by_name(names, results),
                variance: indices.variance,
            })
        }
    }
}

/// Pairs each parameter name with its result.
fn by_name<T>(names: &[String], results: Vec<T>) -> BTreeMap<String, T> {
    names.iter().cloned().zip(results).collect()
}

/// The design's means from running every point of it.
fn measure(options: &AnalysisOptions, points: &[Vec<f64>]) -> Result<Vec<f64>> {
    let jobs = design_jobs(&options.space, points, options.replicates)?;
    replicate_means(&run_jobs(options, &jobs)?, &options.metric, options.replicates)
}

fn space_names(space: &ParameterSpace) -> Vec<String> {
    space.names().map(str::to_owned).collect()
}

/// Morris elementary-effects screening of a model's metric over its parameter space.
///
/// The parameters are moved one at a time along random trajectories of the unit cube. Returns, for each parameter name, the mean (`mu`), mean absolute (`mu_star`) and spread (`sigma`) of its elementary effects, which are changes of the metric per unit of the parameter's unit-cube coordinate.
///
/// # Errors
///
/// [`Error::Range`] when an option is out of range or the model does not return the metric.
///
/// ```
/// use std::sync::Arc;
/// use motes::search::analyse::{AnalysisOptions, MorrisAnalysisOptions, analyse_morris};
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::run::Metrics;
///
/// let space = ParameterSpace::new()
///     .with("a", ParameterSpec::real(0.0, 1.0))
///     .with("b", ParameterSpec::real(0.0, 1.0));
/// let model = Arc::new(|values: &motes::search::parameter::Values, _seed: u32| {
///     Ok(Metrics::from([("out".to_owned(), 4.0 * values.number("a")?)]))
/// });
/// let options = MorrisAnalysisOptions {
///     analysis: AnalysisOptions::new(space, model, "out", 1, 1),
///     levels: 4,
///     trajectories: 4,
/// };
/// let result = analyse_morris(&options)?;
/// assert!((result["a"].mu_star - 4.0).abs() < 1e-9);
/// assert!(result["b"].mu_star.abs() < 1e-9);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn analyse_morris(options: &MorrisAnalysisOptions) -> Result<BTreeMap<String, MorrisIndices>> {
    let analysis = &options.analysis;
    validate_space(&analysis.space)?;
    let method =
        AnalysisMethod::Morris { levels: options.levels, trajectories: options.trajectories };
    let points = design_points(analysis.space.len(), method, analysis.seed)?;
    let means = measure(analysis, &points)?;
    match indices_from_means(&space_names(&analysis.space), method, analysis.seed, &means)? {
        AnalysisIndices::Morris(indices) => Ok(indices),
        AnalysisIndices::Sobol { .. } => {
            Err(Error::Range("a Morris design gave Sobol indices".to_owned()))
        }
    }
}

/// Sobol first-order and total-effect sensitivity analysis of a model's metric over its parameter space, by the Saltelli scheme with bootstrap confidence intervals.
///
/// The metric analysed is the replicate mean. Returns, for each parameter name, its first-order and total-effect indices with intervals.
///
/// # Errors
///
/// [`Error::Range`] when an option is out of range, the model does not return the metric or the metric is constant.
pub fn analyse_sobol(
    options: &SobolAnalysisOptions,
) -> Result<BTreeMap<String, SobolParameterIndices>> {
    let analysis = &options.analysis;
    validate_space(&analysis.space)?;
    let method = AnalysisMethod::Sobol { samples: options.samples, resamples: options.resamples };
    let points = design_points(analysis.space.len(), method, analysis.seed)?;
    let means = measure(analysis, &points)?;
    match indices_from_means(&space_names(&analysis.space), method, analysis.seed, &means)? {
        AnalysisIndices::Sobol { parameters, .. } => Ok(parameters),
        AnalysisIndices::Morris(_) => {
            Err(Error::Range("a Sobol design gave Morris indices".to_owned()))
        }
    }
}
