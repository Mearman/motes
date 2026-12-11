//! Sensitivity analysis as plain data, in two steps so the caller can perform the runs anywhere: the runs of the design, then the indices from their records.
//!
//! The design and the indices are the library's ([`morris_design`], [`sobol_design`], [`morris_indices`], [`sobol_indices`]); between them every design point runs `replicates` times with the replicate seeds of a search and the metric is the replicate mean, as [`analyse_morris`](motes::search::analyse::analyse_morris) and [`analyse_sobol`](motes::search::analyse::analyse_sobol) measure it, so the indices are theirs bit for bit (the crate's tests compare them).

use crate::request::{RangeRequest, SubjectRequest};
use crate::stepped::RunRequest;
use motes::search::parameter::{Candidate, ParameterSpace, Values, decode_unit, validate_space};
use motes::search::replicates::{mean, replicate_seed};
use motes::search::run::EvaluationRecord;
use motes::search::sensitivity::morris::{MorrisOptions, morris_design, morris_indices};
use motes::search::sensitivity::sobol_indices::{
    IndexEstimate, SobolIndicesOptions, SobolOutputs, sobol_design, sobol_indices,
};
use motes::{Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// The method and its settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(tag = "name", rename_all = "lowercase", deny_unknown_fields)]
pub enum MethodRequest {
    /// Morris elementary effects along random trajectories.
    Morris {
        /// The grid levels of each unit-cube coordinate.
        levels: usize,
        /// The number of trajectories.
        trajectories: usize,
    },
    /// Sobol first-order and total-effect indices by the Saltelli scheme.
    Sobol {
        /// The rows of each base matrix.
        samples: usize,
        /// Bootstrap resamples for the confidence intervals; none when absent.
        resamples: Option<usize>,
    },
}

/// A sensitivity analysis as plain data.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnalysisRequest {
    /// The id of a registered model.
    pub model: Option<String>,
    /// Model parameters held at a value rather than varied.
    pub values: Option<Values>,
    /// Narrower ranges of the model parameters varied; every parameter not fixed by `values` when absent.
    pub ranges: Option<BTreeMap<String, RangeRequest>>,
    /// The ticks a model runs before its metrics are read; its baseline ticks when absent.
    pub ticks: Option<u64>,
    /// The space, when no model is named: the caller evaluates every run.
    pub space: Option<ParameterSpace>,
    /// The metric analysed.
    pub metric: String,
    /// Model runs per design point, averaged; one when absent.
    pub replicates: Option<u32>,
    /// The seed of the design and of the replicates.
    pub seed: u32,
    /// The method.
    pub method: MethodRequest,
}

/// One parameter's Morris indices.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MorrisResult {
    /// The mean elementary effect.
    pub mu: f64,
    /// The mean absolute elementary effect.
    pub mu_star: f64,
    /// The spread of the elementary effects.
    pub sigma: f64,
    /// Every elementary effect, one per trajectory.
    pub effects: Vec<f64>,
}

/// An index and its confidence interval.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Estimate {
    /// The estimate.
    pub value: f64,
    /// The bootstrap interval, or the value twice without resamples.
    pub interval: [f64; 2],
}

impl From<IndexEstimate> for Estimate {
    fn from(estimate: IndexEstimate) -> Self {
        Self { value: estimate.value, interval: estimate.interval }
    }
}

/// One parameter's Sobol indices.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SobolResult {
    /// The share of the variance the parameter alone explains.
    pub first_order: Estimate,
    /// The share of the variance that involves the parameter.
    pub total: Estimate,
}

/// The indices of an analysis, keyed by parameter name.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "method", rename_all = "lowercase")]
pub enum AnalysisOutcome {
    /// Morris screening.
    Morris {
        /// Each parameter's indices.
        parameters: BTreeMap<String, MorrisResult>,
    },
    /// Sobol indices.
    Sobol {
        /// Each parameter's indices.
        parameters: BTreeMap<String, SobolResult>,
        /// The variance of the metric over the base samples.
        variance: f64,
    },
}

impl AnalysisRequest {
    fn subject(&self) -> SubjectRequest {
        SubjectRequest {
            model: self.model.clone(),
            values: self.values.clone(),
            ranges: self.ranges.clone(),
            ticks: self.ticks,
            space: self.space.clone(),
        }
    }

    fn replicates(&self) -> Result<u32> {
        let replicates = self.replicates.unwrap_or(1);
        if replicates < 1 {
            return Err(Error::Range("replicates must be a positive integer".to_owned()));
        }
        Ok(replicates)
    }

    /// The unit-cube points of the design, in the order their means are read.
    fn points(&self, space: &ParameterSpace) -> Result<Vec<Vec<f64>>> {
        validate_space(space)?;
        Ok(match self.method {
            MethodRequest::Morris { levels, trajectories } => morris_design(&MorrisOptions {
                dimension: space.len(),
                levels,
                trajectories,
                seed: self.seed,
            })?
            .points
            .into_iter()
            .flatten()
            .collect(),
            MethodRequest::Sobol { samples, resamples } => {
                let design = sobol_design(&self.sobol_options(space, samples, resamples))?;
                let mut rows = design.a;
                rows.extend(design.b);
                rows.extend(design.ab.into_iter().flatten());
                rows
            }
        })
    }

    const fn sobol_options(
        &self,
        space: &ParameterSpace,
        samples: usize,
        resamples: Option<usize>,
    ) -> SobolIndicesOptions {
        SobolIndicesOptions { dimension: space.len(), samples, seed: self.seed, resamples }
    }

    /// The runs of the design: every point `replicates` times, the point's index as the candidate id.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] for an invalid request.
    pub fn runs(&self) -> Result<Vec<RunRequest>> {
        let space = self.subject().resolve()?.space;
        let replicates = self.replicates()?;
        let mut runs = Vec::new();
        for (index, point) in self.points(&space)?.iter().enumerate() {
            let values = decode_unit(&space, point)?;
            let id = u64::try_from(index)
                .map_err(|_| Error::Range("too many design points to number".to_owned()))?;
            for replicate in 0..replicates {
                runs.push(RunRequest {
                    candidate: Candidate { id, values: values.clone() },
                    replicate,
                    seed: replicate_seed(self.seed, replicate),
                });
            }
        }
        Ok(runs)
    }

    /// The indices from the records of every run, in any order.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the records are not exactly the design's runs or lack a finite metric; whatever the library's estimators return.
    pub fn finish(&self, records: Vec<EvaluationRecord>) -> Result<AnalysisOutcome> {
        let space = self.subject().resolve()?.space;
        let runs = self.runs()?;
        let mut by_run: BTreeMap<(u64, u32), EvaluationRecord> = BTreeMap::new();
        for record in records {
            let key = (record.candidate.id, record.replicate);
            if by_run.insert(key, record).is_some() {
                return Err(Error::Range(format!(
                    "point {} replicate {} is told twice",
                    key.0, key.1
                )));
            }
        }
        if by_run.len() != runs.len() {
            return Err(Error::Range(format!(
                "the design has {} runs but {} records were told",
                runs.len(),
                by_run.len()
            )));
        }
        let mut values = Vec::with_capacity(runs.len());
        for run in &runs {
            let key = (run.candidate.id, run.replicate);
            let record = by_run
                .get(&key)
                .filter(|record| {
                    record.candidate.values == run.candidate.values && record.seed == run.seed
                })
                .ok_or(Error::LogMismatch { candidate: key.0, replicate: key.1 })?;
            match record.metrics.get(&self.metric) {
                Some(value) if value.is_finite() => values.push(*value),
                _ => {
                    return Err(Error::Range(format!(
                        "the model returned no finite metric {}",
                        self.metric
                    )));
                }
            }
        }
        let per_point = usize::try_from(self.replicates()?)
            .map_err(|_| Error::Range("replicates do not fit a count".to_owned()))?;
        let means = values.chunks(per_point).map(mean).collect::<Result<Vec<f64>>>()?;
        self.indices(&space, &means)
    }

    /// The indices from the replicate mean at every design point, in design order.
    fn indices(&self, space: &ParameterSpace, means: &[f64]) -> Result<AnalysisOutcome> {
        let names = space.names().map(str::to_owned);
        Ok(match self.method {
            MethodRequest::Morris { levels, trajectories } => {
                let design = morris_design(&MorrisOptions {
                    dimension: space.len(),
                    levels,
                    trajectories,
                    seed: self.seed,
                })?;
                let size = design
                    .points
                    .first()
                    .ok_or_else(|| Error::Range("the design has no trajectories".to_owned()))?
                    .len();
                let outputs: Vec<Vec<f64>> = means.chunks(size).map(<[f64]>::to_vec).collect();
                let indices = morris_indices(&design, &outputs)?;
                AnalysisOutcome::Morris {
                    parameters: names
                        .zip(indices)
                        .map(|(name, own)| {
                            (
                                name,
                                MorrisResult {
                                    mu: own.mu,
                                    mu_star: own.mu_star,
                                    sigma: own.sigma,
                                    effects: own.effects,
                                },
                            )
                        })
                        .collect(),
                }
            }
            MethodRequest::Sobol { samples, resamples } => {
                let mut columns = means.chunks(samples).map(<[f64]>::to_vec);
                let missing =
                    || Error::Range("the measurements are shorter than the design".to_owned());
                let a = columns.next().ok_or_else(missing)?;
                let b = columns.next().ok_or_else(missing)?;
                let indices = sobol_indices(
                    &self.sobol_options(space, samples, resamples),
                    &SobolOutputs { a, b, ab: columns.collect() },
                )?;
                AnalysisOutcome::Sobol {
                    parameters: names
                        .zip(indices.first_order.into_iter().zip(indices.total))
                        .map(|(name, (first_order, total))| {
                            (
                                name,
                                SobolResult {
                                    first_order: first_order.into(),
                                    total: total.into(),
                                },
                            )
                        })
                        .collect(),
                    variance: indices.variance,
                }
            }
        })
    }
}

/// Runs an analysis of a registered model to the end.
///
/// # Errors
///
/// [`Error::Range`] when the request names no model or is invalid; whatever the model or the estimators return.
pub fn run_model_analysis(request: &AnalysisRequest) -> Result<AnalysisOutcome> {
    let model = request.subject().resolve()?.model.ok_or_else(|| {
        Error::Range("an analysis over a space is evaluated by the caller".to_owned())
    })?;
    let records = request
        .runs()?
        .into_iter()
        .map(|run| {
            let metrics = model.evaluate(&run.candidate.values, run.seed)?;
            Ok(EvaluationRecord {
                candidate: run.candidate,
                replicate: run.replicate,
                seed: run.seed,
                metrics,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    request.finish(records)
}
