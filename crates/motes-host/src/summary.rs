//! The statistics of a search's log as plain data, for a log that is still growing as well as a finished one.
//!
//! A host that shows a search while it runs (the web app's experiment panel) needs each candidate's averaged metrics, objectives, replicate spread and Pareto rank before the search is done, when [`SteppedSearch::outcome`](crate::stepped::SteppedSearch::outcome) still refuses. [`summarise_log`] computes them from whatever records are known, with the library's own averaging ([`mean`]), orientation and bound penalty ([`objective_values`]), confidence intervals ([`summarise`]) and non-dominated sort ([`non_dominated_sort`]), so no binding reimplements any of them.

use crate::request::SearchRequest;
use motes::search::objective::{objective_values, validate_objectives, violation};
use motes::search::parameter::Candidate;
use motes::search::pareto::non_dominated_sort;
use motes::search::replicates::{Summary, mean, summarise};
use motes::search::run::{EvaluationRecord, Metrics};
use motes::{Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// One candidate whose every replicate is in the log.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CandidateSummary {
    /// The candidate.
    pub candidate: Candidate,
    /// Each metric averaged over the replicates, in the library's order (the metrics' names sorted).
    pub metrics: Metrics,
    /// The objectives as the searcher is told them: aggregated over the replicates as the request says, oriented so smaller is better, and penalised when a bound is broken.
    pub objectives: Vec<f64>,
    /// Whether every objective's bound holds for the aggregated metrics.
    pub feasible: bool,
    /// The candidate's non-dominated front among the summarised candidates, counted from zero (the Pareto front).
    pub rank: usize,
    /// Each metric's mean, spread and 95% confidence interval over the replicates; empty with a single replicate, which has no spread.
    pub replicates: BTreeMap<String, Summary>,
}

/// The candidates of a log whose replicates are all known, in candidate id order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LogSummary {
    /// One entry per complete candidate.
    pub candidates: Vec<CandidateSummary>,
    /// The runs of candidates still missing a replicate, which the summary leaves out.
    pub pending: usize,
}

/// The samples of one metric over a candidate's records.
fn samples(records: &[&EvaluationRecord], name: &str) -> Result<Vec<f64>> {
    records
        .iter()
        .map(|record| {
            record.metrics.get(name).copied().ok_or_else(|| {
                Error::Range(format!(
                    "candidate {} replicate {} has no metric {name}",
                    record.candidate.id, record.replicate
                ))
            })
        })
        .collect()
}

/// Summarises the complete candidates of a search's log, which may hold any subset of its records in any order.
///
/// A candidate is complete once the log holds each of the request's replicates for it; the others are counted in `pending`. Every complete candidate's metrics are averaged and its objectives computed as the search driver computes the ones it tells the searcher, and the complete candidates are sorted into non-dominated fronts on those objectives.
///
/// # Errors
///
/// [`Error::Range`] when the objectives are invalid, a record appears twice or has a replicate beyond the request's, a candidate's records disagree on its values or metric names, or a metric an objective reads is missing or not finite.
pub fn summarise_log(request: &SearchRequest, records: &[EvaluationRecord]) -> Result<LogSummary> {
    validate_objectives(&request.objectives)?;
    let replicates = request.replicates();
    let mut by_candidate: BTreeMap<u64, BTreeMap<u32, &EvaluationRecord>> = BTreeMap::new();
    for record in records {
        if record.replicate >= replicates {
            return Err(Error::Range(format!(
                "candidate {} has replicate {} of a search of {replicates}",
                record.candidate.id, record.replicate
            )));
        }
        let own = by_candidate.entry(record.candidate.id).or_default();
        if own.insert(record.replicate, record).is_some() {
            return Err(Error::Range(format!(
                "candidate {} replicate {} appears twice",
                record.candidate.id, record.replicate
            )));
        }
    }
    let mut pending = 0;
    let mut candidates = Vec::new();
    for own in by_candidate.values() {
        let complete = (0..replicates).all(|replicate| own.contains_key(&replicate));
        if !complete {
            pending += own.len();
            continue;
        }
        let own: Vec<&EvaluationRecord> = own.values().copied().collect();
        let [first, ..] = own.as_slice() else {
            return Err(Error::Range("a search has at least one replicate".to_owned()));
        };
        if own.iter().any(|record| record.candidate != first.candidate) {
            return Err(Error::Range(format!(
                "the records of candidate {} disagree on its values",
                first.candidate.id
            )));
        }
        let mut metrics = Metrics::new();
        let mut spreads = BTreeMap::new();
        for name in first.metrics.keys() {
            let values = samples(&own, name)?;
            metrics.insert(name.clone(), mean(&values)?);
            if values.len() > 1 {
                spreads.insert(name.clone(), summarise(&values)?);
            }
        }
        let mut aggregated = Metrics::new();
        for spec in &request.objectives {
            let value = request.aggregate().over(spec.direction, &samples(&own, &spec.name)?)?;
            aggregated.insert(spec.name.clone(), value);
        }
        let objectives = objective_values(&request.objectives, &aggregated)?;
        let feasible = request.objectives.iter().all(|spec| {
            aggregated.get(&spec.name).is_some_and(|value| violation(spec, *value) <= 0.0)
        });
        candidates.push(CandidateSummary {
            candidate: first.candidate.clone(),
            metrics,
            objectives,
            feasible,
            rank: 0,
            replicates: spreads,
        });
    }
    let points: Vec<Vec<f64>> =
        candidates.iter().map(|candidate| candidate.objectives.clone()).collect();
    for (rank, front) in non_dominated_sort(&points)?.into_iter().enumerate() {
        for index in front {
            let candidate = candidates
                .get_mut(index)
                .ok_or_else(|| Error::Range(format!("no candidate at index {index}")))?;
            candidate.rank = rank;
        }
    }
    Ok(LogSummary { candidates, pending })
}
