//! Sensitivity analysis of a model over its parameter space: Morris screening and Sobol indices, keyed by parameter name.
//!
//! The model runs at points of the unit cube decoded with [`decode_unit`] (so a logarithmic, integer or choice parameter moves on its own scale), `replicates` times at each with the replicate seeds of a search, through the same [`Executor`] a search uses; the metric analysed is the replicate mean.

use crate::error::{Error, Result};
use crate::search::parameter::{Candidate, ParameterSpace, decode_unit, validate_space};
use crate::search::replicates::{mean, replicate_seed};
use crate::search::run::{EvaluationRecord, Executor, Job, Model, SequentialExecutor};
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

/// Runs the model at unit-cube points, `replicates` times each with the replicate seeds of a search, and averages the chosen metric. Returns the averaged metric at each point, in order.
fn measure(options: &AnalysisOptions, points: &[Vec<f64>]) -> Result<Vec<f64>> {
    if options.replicates < 1 {
        return Err(Error::Range("replicates must be a positive integer".to_owned()));
    }
    let replicates = usize::try_from(options.replicates)
        .map_err(|_| Error::Range("replicates does not fit a count".to_owned()))?;
    let mut jobs = Vec::with_capacity(points.len() * replicates);
    for (index, point) in points.iter().enumerate() {
        let values = decode_unit(&options.space, point)?;
        let id = u64::try_from(index)
            .map_err(|_| Error::Range("too many design points to number".to_owned()))?;
        for replicate in 0..options.replicates {
            jobs.push(Job { candidate: Candidate { id, values: values.clone() }, replicate });
        }
    }
    let evaluate = Arc::clone(&options.evaluate);
    let seed = options.seed;
    let records = options.executor.map(&jobs, &move |job: &Job| {
        let run_seed = replicate_seed(seed, job.replicate);
        let metrics = evaluate(&job.candidate.values, run_seed)?;
        Ok(EvaluationRecord {
            candidate: job.candidate.clone(),
            replicate: job.replicate,
            seed: run_seed,
            metrics,
        })
    })?;
    let mut values = Vec::with_capacity(records.len());
    for record in &records {
        match record.metrics.get(&options.metric) {
            Some(value) if value.is_finite() => values.push(*value),
            _ => {
                return Err(Error::Range(format!(
                    "the model returned no finite metric {}",
                    options.metric
                )));
            }
        }
    }
    let per_point = usize::try_from(options.replicates)
        .map_err(|_| Error::Range("replicates do not fit a count".to_owned()))?;
    values.chunks(per_point).map(mean).collect()
}

/// Pairs each parameter name with its result.
fn by_name<T>(space: &ParameterSpace, results: Vec<T>) -> BTreeMap<String, T> {
    space.names().map(str::to_owned).zip(results).collect()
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
    let design = morris_design(&MorrisOptions {
        dimension: analysis.space.len(),
        levels: options.levels,
        trajectories: options.trajectories,
        seed: analysis.seed,
    })?;
    let flat: Vec<Vec<f64>> = design.points.iter().flatten().cloned().collect();
    let measured = measure(analysis, &flat)?;
    let size = design
        .points
        .first()
        .ok_or_else(|| Error::Range("the design has no trajectories".to_owned()))?
        .len();
    let outputs: Vec<Vec<f64>> = measured.chunks(size).map(<[f64]>::to_vec).collect();
    Ok(by_name(&analysis.space, morris_indices(&design, &outputs)?))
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
    let index_options = SobolIndicesOptions {
        dimension: analysis.space.len(),
        samples: options.samples,
        seed: analysis.seed,
        resamples: options.resamples,
    };
    let design = sobol_design(&index_options)?;
    let mut rows: Vec<Vec<f64>> = Vec::new();
    rows.extend(design.a.iter().cloned());
    rows.extend(design.b.iter().cloned());
    rows.extend(design.ab.iter().flatten().cloned());
    let measured = measure(analysis, &rows)?;
    let mut columns = measured.chunks(options.samples).map(<[f64]>::to_vec);
    let missing = || Error::Range("the measurements are shorter than the design".to_owned());
    let a = columns.next().ok_or_else(missing)?;
    let b = columns.next().ok_or_else(missing)?;
    let indices = sobol_indices(&index_options, &SobolOutputs { a, b, ab: columns.collect() })?;
    let results = indices
        .first_order
        .into_iter()
        .zip(indices.total)
        .map(|(first_order, total)| SobolParameterIndices { first_order, total })
        .collect();
    Ok(by_name(&analysis.space, results))
}
