//! Sensitivity analysis as plain data, in two steps so the caller can perform the runs anywhere: the runs of the design, then the indices from their records.
//!
//! The design and the indices are the library's ([`motes::search::analyse::design_points`], [`motes::search::analyse::indices_from_means`]); between them every design point runs `replicates` times with the replicate seeds of a search and the metric is the replicate mean, as [`analyse_morris`](motes::search::analyse::analyse_morris) and [`analyse_sobol`](motes::search::analyse::analyse_sobol) measure it, so the indices are theirs bit for bit (the crate's tests compare them).

use crate::request::{RangeRequest, Shard, SubjectRequest, log_position};
use crate::stepped::{RunRequest, merge_logs};
use motes::search::analyse::{
    AnalysisIndices, AnalysisMethod, design_jobs, design_points, indices_from_means,
    replicate_means,
};
use motes::search::observe::Observation;
use motes::search::parameter::{ParameterSpace, Values, validate_space};
use motes::search::replicates::replicate_seed;
use motes::search::run::EvaluationRecord;
use motes::search::sensitivity::sobol_indices::IndexEstimate;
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
    /// When a run is also sampled on the way, which gives each metric its statistics over the samples; never when absent.
    pub observe: Option<Observation>,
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
    /// The shard of the design's runs the request names, `i/n` as for a search; the whole design when absent.
    pub shard: Option<Shard>,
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

impl From<MethodRequest> for AnalysisMethod {
    fn from(method: MethodRequest) -> Self {
        match method {
            MethodRequest::Morris { levels, trajectories } => Self::Morris { levels, trajectories },
            MethodRequest::Sobol { samples, resamples } => Self::Sobol { samples, resamples },
        }
    }
}

impl AnalysisRequest {
    fn subject(&self) -> SubjectRequest {
        SubjectRequest {
            model: self.model.clone(),
            values: self.values.clone(),
            ranges: self.ranges.clone(),
            ticks: self.ticks,
            observe: self.observe,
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

    fn shard(&self) -> Result<Shard> {
        self.shard.unwrap_or(Shard::WHOLE).validate()
    }

    /// Every run of the design: every point `replicates` times, the point's index as the candidate id, ordered by point and then replicate.
    fn design_runs(&self) -> Result<Vec<RunRequest>> {
        let space = self.subject().resolve()?.space;
        validate_space(&space)?;
        let points = design_points(space.len(), self.method.into(), self.seed)?;
        Ok(design_jobs(&space, &points, self.replicates()?)?
            .into_iter()
            .map(|job| RunRequest {
                seed: replicate_seed(self.seed, job.replicate),
                candidate: job.candidate,
                replicate: job.replicate,
            })
            .collect())
    }

    /// The runs of the design this request's shard keeps, in design order: all of them unsharded. The run of point `p` and replicate `r` is at position `p * replicates + r` and belongs to the shard whose index less one is that position's remainder on division by the shard count, as in a search.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] for an invalid request.
    pub fn runs(&self) -> Result<Vec<RunRequest>> {
        let shard = self.shard()?;
        let replicates = self.replicates()?;
        Ok(self
            .design_runs()?
            .into_iter()
            .filter(|run| shard.owns(log_position(run.candidate.id, run.replicate, replicates)))
            .collect())
    }

    /// The indices from the records of every run of the whole design, in any order, whatever shard the request names: the records of the shards, put together, finish the analysis.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the records are not exactly the design's runs or lack a finite metric; whatever the library's estimators return.
    pub fn finish(&self, records: Vec<EvaluationRecord>) -> Result<AnalysisOutcome> {
        let space = self.subject().resolve()?.space;
        let runs = self.design_runs()?;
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
        let mut ordered = Vec::with_capacity(runs.len());
        for run in &runs {
            let key = (run.candidate.id, run.replicate);
            let record = by_run
                .remove(&key)
                .filter(|record| {
                    record.candidate.values == run.candidate.values && record.seed == run.seed
                })
                .ok_or(Error::LogMismatch { candidate: key.0, replicate: key.1 })?;
            ordered.push(record);
        }
        let means = replicate_means(&ordered, &self.metric, self.replicates()?)?;
        let names: Vec<String> = space.names().map(str::to_owned).collect();
        Ok(match indices_from_means(&names, self.method.into(), self.seed, &means)? {
            AnalysisIndices::Morris(indices) => AnalysisOutcome::Morris {
                parameters: indices
                    .into_iter()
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
            },
            AnalysisIndices::Sobol { parameters, variance } => AnalysisOutcome::Sobol {
                parameters: parameters
                    .into_iter()
                    .map(|(name, own)| {
                        (
                            name,
                            SobolResult {
                                first_order: own.first_order.into(),
                                total: own.total.into(),
                            },
                        )
                    })
                    .collect(),
                variance,
            },
        })
    }
}

/// Performs the runs a request names, a shard's or all, with the model the request names.
fn perform(request: &AnalysisRequest) -> Result<Vec<EvaluationRecord>> {
    let model = request.subject().resolve()?.model.ok_or_else(|| {
        Error::Range("an analysis over a space is evaluated by the caller".to_owned())
    })?;
    model.check_observed(&request.metric)?;
    request
        .runs()?
        .into_iter()
        .map(|run| {
            let metrics = model.evaluate(&run.candidate.values, run.seed)?;
            model.check_metric(&metrics, &request.metric)?;
            Ok(EvaluationRecord {
                candidate: run.candidate,
                replicate: run.replicate,
                seed: run.seed,
                metrics,
            })
        })
        .collect()
}

/// Runs the runs of the request's shard of an analysis of a registered model and returns their records, which [`merge_analysis_logs`] puts together with those of the other shards.
///
/// # Errors
///
/// [`Error::Range`] when the request names no model or is invalid; whatever the model returns.
pub fn run_model_analysis_shard(request: &AnalysisRequest) -> Result<Vec<EvaluationRecord>> {
    perform(request)
}

/// Merges the logs of the shards of one analysis, each the records [`run_model_analysis_shard`] returns, into its indices, as the unsharded analysis gives them bit for bit.
///
/// # Errors
///
/// [`Error::Range`] when a run is in more than one log or the logs lack a run; whatever [`AnalysisRequest::finish`] returns.
pub fn merge_analysis_logs(
    request: &AnalysisRequest,
    logs: Vec<Vec<EvaluationRecord>>,
) -> Result<AnalysisOutcome> {
    request.finish(merge_logs(logs)?)
}

/// Runs an analysis of a registered model to the end.
///
/// # Errors
///
/// [`Error::Range`] when the request names no model or is invalid; whatever the model or the estimators return.
pub fn run_model_analysis(request: &AnalysisRequest) -> Result<AnalysisOutcome> {
    if request.shard()?.count != 1 {
        return Err(Error::Range(
            "a shard of an analysis has no indices of its own: run its records and merge them with the other shards'".to_owned(),
        ));
    }
    request.finish(perform(request)?)
}
