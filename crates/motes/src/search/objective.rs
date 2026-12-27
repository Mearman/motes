//! Objectives and constraints: which metrics a search optimises, in which direction, and which bounds a candidate must respect.

use crate::error::{Error, Result};
use crate::js;
use crate::search::parameter::Candidate;
use crate::search::replicates::mean;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Named metrics a model returns, each finite, in name order.
pub type Metrics = BTreeMap<String, f64>;

/// A candidate with its objective values, oriented so that smaller is better (see [`orient`]).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Evaluation {
    /// The candidate.
    pub candidate: Candidate,
    /// One oriented value per objective.
    pub objectives: Vec<f64>,
}

/// Whether a metric is to be made small or large.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    /// Smaller is better. Also read as `min`, the command line's spelling.
    #[serde(alias = "min")]
    Minimise,
    /// Larger is better. Also read as `max`, the command line's spelling.
    #[serde(alias = "max")]
    Maximise,
}

/// An objective, read from the metric of the same name. With a `bound` it is also a constraint: a candidate whose averaged metric is on the wrong side of the bound (above it when minimising, below it when maximising) is infeasible.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ObjectiveSpec {
    /// The metric's name.
    pub name: String,
    /// Whether the metric is minimised or maximised.
    pub direction: Direction,
    /// The constraint's bound, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bound: Option<f64>,
}

impl ObjectiveSpec {
    /// An objective without a bound.
    pub fn new(name: impl Into<String>, direction: Direction) -> Self {
        Self { name: name.into(), direction, bound: None }
    }

    /// The objective constrained by a bound.
    #[must_use]
    pub const fn bounded(mut self, bound: f64) -> Self {
        self.bound = Some(bound);
        self
    }
}

/// How a candidate's replicates become the one value of an objective.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Aggregate {
    /// Their mean, which a few good seeds can lift over a bound the others break.
    #[default]
    Mean,
    /// The worst of them in the objective's direction: the largest when minimising, the smallest when maximising. A bound then holds at every seed.
    Worst,
}

impl Aggregate {
    /// The value of an objective in `direction` over a candidate's replicates.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when there are no samples.
    ///
    /// ```
    /// use motes::search::objective::{Aggregate, Direction};
    /// assert_eq!(Aggregate::Mean.over(Direction::Maximise, &[1.0, 3.0])?, 2.0);
    /// assert_eq!(Aggregate::Worst.over(Direction::Maximise, &[1.0, 3.0])?, 1.0);
    /// assert_eq!(Aggregate::Worst.over(Direction::Minimise, &[1.0, 3.0])?, 3.0);
    /// # Ok::<(), motes::Error>(())
    /// ```
    pub fn over(self, direction: Direction, samples: &[f64]) -> Result<f64> {
        let average = mean(samples)?;
        Ok(match (self, direction) {
            (Self::Mean, _) => average,
            (Self::Worst, Direction::Minimise) => {
                samples.iter().fold(f64::NEG_INFINITY, |worst, &sample| js::max(worst, sample))
            }
            (Self::Worst, Direction::Maximise) => {
                samples.iter().fold(f64::INFINITY, |worst, &sample| js::min(worst, sample))
            }
        })
    }
}

/// The scale of the penalty of an infeasible candidate: every objective becomes this times one plus the total violation, so a feasible candidate whose objectives are all below it beats any infeasible one, and infeasible candidates rank by their violation.
pub const PENALTY_OFFSET: f64 = 1e30;

/// Orients a metric so that smaller is better: the metric itself when minimising, its negation when maximising.
///
/// ```
/// use motes::search::objective::{Direction, orient};
/// assert_eq!(orient(Direction::Maximise, 3.0), -3.0);
/// ```
#[must_use]
pub fn orient(direction: Direction, value: f64) -> f64 {
    match direction {
        Direction::Minimise => value,
        Direction::Maximise => -value,
    }
}

/// How far a metric lies beyond its objective's bound: zero when there is no bound or the bound holds.
///
/// ```
/// use motes::search::objective::{Direction, ObjectiveSpec, violation};
/// assert_eq!(violation(&ObjectiveSpec::new("cost", Direction::Minimise).bounded(10.0), 12.0), 2.0);
/// ```
#[must_use]
pub fn violation(spec: &ObjectiveSpec, value: f64) -> f64 {
    spec.bound.map_or(0.0, |bound| {
        js::max(
            0.0,
            match spec.direction {
                Direction::Minimise => value - bound,
                Direction::Maximise => bound - value,
            },
        )
    })
}

/// Turns the averaged metrics of a candidate into oriented objective values.
///
/// A candidate that breaks a bound is penalised: every objective becomes [`PENALTY_OFFSET`] times one plus the total violation, so infeasible candidates rank among themselves by how far they are from feasibility.
///
/// # Errors
///
/// [`Error::Range`] when a metric is missing or not finite.
///
/// ```
/// use motes::search::objective::{Direction, ObjectiveSpec, objective_values};
/// use motes::search::objective::Metrics;
/// let specs = [ObjectiveSpec::new("cost", Direction::Minimise), ObjectiveSpec::new("yield", Direction::Maximise)];
/// let metrics = Metrics::from([("cost".to_owned(), 4.0), ("yield".to_owned(), 5.0)]);
/// assert_eq!(objective_values(&specs, &metrics)?, [4.0, -5.0]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn objective_values(specs: &[ObjectiveSpec], metrics: &Metrics) -> Result<Vec<f64>> {
    let mut excess = 0.0;
    let mut oriented = Vec::with_capacity(specs.len());
    for spec in specs {
        let value = metrics.get(&spec.name).copied().filter(|value| value.is_finite()).ok_or_else(
            || Error::Range(format!("metric {} is missing or not finite", spec.name)),
        )?;
        excess += violation(spec, value);
        oriented.push(orient(spec.direction, value));
    }
    if excess > 0.0 {
        let penalty = PENALTY_OFFSET * (1.0 + excess);
        return Ok(oriented.iter().map(|_| penalty).collect());
    }
    Ok(oriented)
}

/// Checks a list of objectives.
///
/// # Errors
///
/// [`Error::Range`] when there are none, a name repeats or a bound is not finite.
pub fn validate_objectives(specs: &[ObjectiveSpec]) -> Result<()> {
    if specs.is_empty() {
        return Err(Error::Range("a search needs at least one objective".to_owned()));
    }
    let repeated = specs
        .iter()
        .enumerate()
        .any(|(index, spec)| specs.iter().take(index).any(|earlier| earlier.name == spec.name));
    if repeated {
        return Err(Error::Range("objective names must be distinct".to_owned()));
    }
    if specs.iter().any(|spec| spec.bound.is_some_and(|bound| !bound.is_finite())) {
        return Err(Error::Range("an objective bound must be finite".to_owned()));
    }
    Ok(())
}
