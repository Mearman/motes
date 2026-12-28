//! Whether a model does what it is meant to at one set of parameter values: criteria on its metrics, held at every one of several seeds, there and at small steps away along each parameter.
//!
//! A search looks for good values; a check says whether given ones are good, and how close to an edge they lie. With the statistics of [`observe`](crate::search::observe) a criterion says that a behaviour appears and that it lasts.

use crate::error::{Error, Result};
use crate::js;
use crate::search::objective::Metrics;
use crate::search::parameter::{Candidate, ParameterSpace, ParameterSpec, ParameterValue, Values};
use crate::search::replicates::{mean, replicate_seed};
use crate::search::run::{
    EvaluationRecord, Executor, Job, Model, SequentialExecutor, check_metrics, unreported,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// What a metric must read: at least one bound, both of them inclusive.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Criterion {
    /// The metric's name, or a statistic's of an observed run.
    pub metric: String,
    /// The least value that meets the criterion.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at_least: Option<f64>,
    /// The greatest value that meets the criterion.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at_most: Option<f64>,
    /// The least share of the seeds that must meet it; every seed when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub share: Option<f64>,
}

impl Criterion {
    /// Whether a value is within the bounds.
    #[must_use]
    pub fn met_by(&self, value: f64) -> bool {
        self.at_least.is_none_or(|least| value >= least)
            && self.at_most.is_none_or(|most| value <= most)
    }

    /// Checks that the criterion can be judged.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when it has no bound, a bound is not finite, the bounds admit no value or the share is not above 0 and at most 1.
    pub fn validate(&self) -> Result<()> {
        let fail =
            |reason: &str| Err(Error::Range(format!("the criterion on {}: {reason}", self.metric)));
        if self.at_least.is_none() && self.at_most.is_none() {
            return fail("give atLeast, atMost or both");
        }
        if [self.at_least, self.at_most].iter().flatten().any(|bound| !bound.is_finite()) {
            return fail("a bound must be finite");
        }
        if let (Some(least), Some(most)) = (self.at_least, self.at_most)
            && least > most
        {
            return fail("atLeast is above atMost");
        }
        if self.share.is_some_and(|share| !(share > 0.0 && share <= 1.0)) {
            return fail("the share must be above 0 and at most 1");
        }
        Ok(())
    }
}

/// A check: the values, the criteria, the seeds and how far around the values to look.
///
/// [`CheckOptions::new`] makes one that checks the values alone; the `with_` methods and the fields change it.
#[derive(Clone)]
#[non_exhaustive]
pub struct CheckOptions {
    /// The parameters of the model, whose ranges a step never leaves.
    pub space: ParameterSpace,
    /// The value of every parameter.
    pub values: Values,
    /// What the metrics must read.
    pub criteria: Vec<Criterion>,
    /// The model: runs once with a value for every parameter and a seed and returns its metrics.
    pub evaluate: Arc<Model>,
    /// The seed the replicates' seeds are drawn from, as a search draws them.
    pub seed: u32,
    /// The seeds each point runs with, at least one.
    pub replicates: u32,
    /// The size of a step as a share of the parameter's value, or none to check the values alone.
    pub perturb: Option<f64>,
    /// Runs the model.
    pub executor: Arc<dyn Executor>,
}

impl core::fmt::Debug for CheckOptions {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        formatter
            .debug_struct("CheckOptions")
            .field("values", &self.values)
            .field("criteria", &self.criteria)
            .field("seed", &self.seed)
            .field("replicates", &self.replicates)
            .field("perturb", &self.perturb)
            .finish_non_exhaustive()
    }
}

impl CheckOptions {
    /// A check of the values alone, with the sequential executor.
    #[must_use]
    pub fn new(
        space: ParameterSpace,
        values: Values,
        criteria: Vec<Criterion>,
        evaluate: Arc<Model>,
        seed: u32,
        replicates: u32,
    ) -> Self {
        Self {
            space,
            values,
            criteria,
            evaluate,
            seed,
            replicates,
            perturb: None,
            executor: Arc::new(SequentialExecutor),
        }
    }

    /// The check with a step along each parameter, as a share of its value.
    #[must_use]
    pub const fn with_perturb(mut self, perturb: f64) -> Self {
        self.perturb = Some(perturb);
        self
    }

    /// The check run by another executor.
    #[must_use]
    pub fn with_executor(mut self, executor: Arc<dyn Executor>) -> Self {
        self.executor = executor;
        self
    }

    /// Checks that the check can be run, short of running it: [`run_check`] refuses the same options.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when there are no replicates or no criteria, or a criterion or the step is not one.
    pub fn validate(&self) -> Result<()> {
        if self.replicates < 1 {
            return Err(Error::Range("replicates must be a positive integer".to_owned()));
        }
        if self.criteria.is_empty() {
            return Err(Error::Range("a check needs at least one criterion".to_owned()));
        }
        self.criteria.iter().try_for_each(Criterion::validate)?;
        self.perturb.map_or(Ok(()), check_step)
    }
}

/// How one criterion fared at one point.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CriterionOutcome {
    /// The criterion.
    #[serde(flatten)]
    pub criterion: Criterion,
    /// The seeds whose run met it.
    pub held: u32,
    /// The smallest value over the seeds.
    pub lowest: f64,
    /// The mean over the seeds.
    pub mean: f64,
    /// The largest value over the seeds.
    pub highest: f64,
    /// Whether enough of the seeds met it.
    pub passed: bool,
}

/// How the criteria fared at one point: the values themselves, or a step away along one parameter.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PointOutcome {
    /// The parameter moved and the value it was moved to; empty at the values themselves.
    pub moved: Values,
    /// Each criterion's outcome, in order.
    pub criteria: Vec<CriterionOutcome>,
    /// Whether every criterion passed.
    pub passed: bool,
}

/// The significant digits a moved value keeps: more than a share of a value is ever given with, and few enough to leave out what the arithmetic of doubles adds, as in 0.32999999999999996.
const MOVED_DIGITS: usize = 12;

fn check_step(perturb: f64) -> Result<()> {
    if perturb.is_finite() && perturb > 0.0 {
        return Ok(());
    }
    Err(Error::Range(
        "perturb must be a share above 0, or absent to check the values alone".to_owned(),
    ))
}

/// A number rounded to [`MOVED_DIGITS`] significant digits.
fn tidied(value: f64) -> Result<f64> {
    format!("{value:.places$e}", places = MOVED_DIGITS - 1)
        .parse()
        .map_err(|_| Error::Range(format!("a step to {value} is no number")))
}

/// The points a step of `perturb` away from the values: down and then up along each numeric parameter in the space's order.
///
/// A step is that share of the parameter's value, or of its range where the value is zero. Where it lands is rounded to 12 significant digits, so the value a report prints is short and is the one that ran. It stops at the ends of the range, and an integer moves to the nearest whole number. A step that leaves the value where it is gives no point, so an integer too small to change by the share stays put, as does a choice, which has no small step.
///
/// # Errors
///
/// [`Error::Range`] when `perturb` is not a positive finite number or a parameter has no value.
pub fn steps_around(space: &ParameterSpace, values: &Values, perturb: f64) -> Result<Vec<Values>> {
    check_step(perturb)?;
    let mut points = Vec::new();
    for (name, spec) in space.iter() {
        let (min, max, integer) = match spec {
            ParameterSpec::Choice { .. } => continue,
            ParameterSpec::Integer { min, max, .. } => (*min, *max, true),
            ParameterSpec::Real { min, max, .. } => (*min, *max, false),
        };
        let value = values.number(name)?;
        let reach = if js::equal(value, 0.0) { max - min } else { value.abs() };
        let step = perturb * reach;
        for moved in [value - step, value + step] {
            let within = js::max(min, js::min(max, tidied(moved)?));
            let there = if integer { js::round(within) } else { within };
            if !js::equal(there, value) {
                points.push(Values::new().with(name, ParameterValue::Number(there)));
            }
        }
    }
    Ok(points)
}

fn judge(criterion: &Criterion, records: &[&EvaluationRecord]) -> Result<CriterionOutcome> {
    let readings = records
        .iter()
        .map(|record| {
            record
                .metrics
                .get(&criterion.metric)
                .copied()
                .ok_or_else(|| unreported(&record.metrics, &criterion.metric))
        })
        .collect::<Result<Vec<f64>>>()?;
    let mut held = 0_u32;
    let (mut lowest, mut highest) = (f64::INFINITY, f64::NEG_INFINITY);
    for &reading in &readings {
        held += u32::from(criterion.met_by(reading));
        lowest = js::min(lowest, reading);
        highest = js::max(highest, reading);
    }
    let needed = criterion.share.unwrap_or(1.0) * js::usize_to_f64(readings.len());
    Ok(CriterionOutcome {
        criterion: criterion.clone(),
        held,
        lowest,
        mean: mean(&readings)?,
        highest,
        passed: f64::from(held) >= needed,
    })
}

/// Runs a check: the values first, then every point of [`steps_around`] when a step is given, each with every seed.
///
/// # Errors
///
/// [`Error::Range`] when an option is invalid or the model returns a non-finite metric or lacks a criterion's; whatever the model or the executor returns.
///
/// ```
/// use std::sync::Arc;
/// use motes::search::check::{CheckOptions, Criterion, run_check};
/// use motes::search::parameter::{ParameterSpace, ParameterSpec, Values};
/// use motes::search::run::Metrics;
///
/// let options = CheckOptions::new(
///     ParameterSpace::new().with("x", ParameterSpec::real(0.0, 10.0)),
///     Values::new().with("x", 2.0),
///     vec![Criterion {
///         metric: "x".to_owned(),
///         at_least: Some(1.9),
///         at_most: None,
///         share: None,
///     }],
///     Arc::new(|values, _seed| Ok(Metrics::from([("x".to_owned(), values.number("x")?)]))),
///     1,
///     2,
/// )
/// .with_perturb(0.1);
/// let passed: Vec<bool> = run_check(&options)?.iter().map(|point| point.passed).collect();
/// assert_eq!(passed, [true, false, true]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn run_check(options: &CheckOptions) -> Result<Vec<PointOutcome>> {
    options.validate()?;
    let mut moves = vec![Values::new()];
    if let Some(perturb) = options.perturb {
        moves.extend(steps_around(&options.space, &options.values, perturb)?);
    }
    let mut jobs = Vec::new();
    for (index, moved) in moves.iter().enumerate() {
        let mut values = options.values.clone();
        for (name, value) in moved.iter() {
            values.insert(name, value.clone());
        }
        let candidate = Candidate { id: js::usize_to_cell(index)?, values };
        jobs.extend(
            (0..options.replicates)
                .map(|replicate| Job { candidate: candidate.clone(), replicate }),
        );
    }
    let evaluate = Arc::clone(&options.evaluate);
    let seed = options.seed;
    let records = options.executor.map(&jobs, &move |job: &Job| {
        let run_seed = replicate_seed(seed, job.replicate);
        let metrics: Metrics = check_metrics(evaluate(&job.candidate.values, run_seed)?)?;
        Ok(EvaluationRecord {
            candidate: job.candidate.clone(),
            replicate: job.replicate,
            seed: run_seed,
            metrics,
        })
    })?;
    moves
        .into_iter()
        .enumerate()
        .map(|(index, moved)| {
            let id = js::usize_to_cell(index)?;
            let own: Vec<&EvaluationRecord> =
                records.iter().filter(|record| record.candidate.id == id).collect();
            let criteria = options
                .criteria
                .iter()
                .map(|criterion| judge(criterion, &own))
                .collect::<Result<Vec<_>>>()?;
            let passed = criteria.iter().all(|criterion| criterion.passed);
            Ok(PointOutcome { moved, criteria, passed })
        })
        .collect()
}
