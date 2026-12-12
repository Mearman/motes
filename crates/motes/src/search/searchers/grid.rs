//! Exhaustive search over a regular grid.

use crate::error::{Error, Result};
use crate::js;
use crate::search::parameter::{Candidate, ParameterSpec, decode_unit, validate_space};
use crate::search::searcher::{Evaluation, Searcher, SearcherContext};
use crate::search::state::restore;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

const MIDDLE: f64 = 0.5;

/// How many levels the grid gives each parameter.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GridLevels {
    /// The same number of levels for every real and integer parameter.
    All(usize),
    /// A number of levels for each named real or integer parameter; every such parameter needs an entry and no entry may name another parameter.
    ByName(BTreeMap<String, usize>),
}

/// What a [`GridSearcher`] is built from.
#[derive(Debug, Clone, PartialEq)]
pub struct GridOptions {
    /// The space, the objective count and the seed (which a grid ignores).
    pub context: SearcherContext,
    /// The levels of each parameter. A real's levels are evenly spaced over its range, ends included (one level is the middle); an integer has at most one level per integer; a choice always has one level per choice.
    pub levels: GridLevels,
}

impl GridOptions {
    /// A grid with the same number of levels on every real and integer parameter.
    #[must_use]
    pub const fn new(context: SearcherContext, levels: usize) -> Self {
        Self { context, levels: GridLevels::All(levels) }
    }
}

/// The saved state of a [`GridSearcher`]: how many grid points have been issued.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GridState {
    /// The number of points issued; also the id of the next candidate.
    pub next: usize,
}

fn level_count(name: &str, levels: &GridLevels) -> Result<usize> {
    let count = match levels {
        GridLevels::All(count) => Some(*count),
        GridLevels::ByName(counts) => counts.get(name).copied(),
    };
    match count {
        Some(count) if count >= 1 => Ok(count),
        _ => {
            Err(Error::Range(format!("parameter {name} needs a positive integer number of levels")))
        }
    }
}

fn axis(count: usize) -> Vec<f64> {
    if count == 1 {
        return vec![MIDDLE];
    }
    let last = js::usize_to_f64(count - 1);
    (0..count).map(|level| js::usize_to_f64(level) / last).collect()
}

/// A searcher that visits every point of a regular grid.
///
/// The first parameter varies slowest and the last fastest. The grid is deterministic, ignores the seed and the results, and finishes after the last point.
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::searcher::{Searcher, SearcherContext};
/// use motes::search::searchers::grid::{GridOptions, GridSearcher};
///
/// let space = ParameterSpace::new()
///     .with("a", ParameterSpec::real(0.0, 1.0))
///     .with("b", ParameterSpec::choice(["x", "y"]));
/// let context = SearcherContext { space, objective_count: 1, seed: 0 };
/// let mut grid = GridSearcher::new(GridOptions::new(context, 3))?;
/// assert_eq!(grid.ask(100)?.len(), 6);
/// assert!(grid.ask(1)?.is_empty());
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone)]
pub struct GridSearcher {
    context: SearcherContext,
    axes: Vec<Vec<f64>>,
    total: usize,
    next: usize,
}

impl GridSearcher {
    /// A fresh searcher.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the space is invalid, a parameter has no valid level count, levels are named for an unknown parameter, or the grid has more points than a `usize` counts.
    pub fn new(options: GridOptions) -> Result<Self> {
        let GridOptions { context, levels } = options;
        validate_space(&context.space)?;
        if let GridLevels::ByName(counts) = &levels {
            let unknown: Vec<&str> = counts
                .keys()
                .map(String::as_str)
                .filter(|name| context.space.get(name).is_none())
                .collect();
            if !unknown.is_empty() {
                return Err(Error::Range(format!(
                    "levels given for unknown parameters: {}",
                    unknown.join(", ")
                )));
            }
        }
        let mut axes = Vec::with_capacity(context.space.len());
        for (name, spec) in context.space.iter() {
            axes.push(match spec {
                ParameterSpec::Choice { choices } => {
                    let count = js::usize_to_f64(choices.len());
                    (0..choices.len()).map(|i| (js::usize_to_f64(i) + MIDDLE) / count).collect()
                }
                ParameterSpec::Integer { min, max, .. } => {
                    let requested = level_count(name, &levels)?;
                    // A range too wide for a `usize` is wider than any level count.
                    axis(
                        js::exact_usize(max - min + 1.0)
                            .map_or(requested, |available| requested.min(available)),
                    )
                }
                ParameterSpec::Real { .. } => axis(level_count(name, &levels)?),
            });
        }
        let total =
            axes.iter().try_fold(1_usize, |product, levels| product.checked_mul(levels.len()));
        let total = total
            .ok_or_else(|| Error::Range("the grid has too many points to count".to_owned()))?;
        Ok(Self { context, axes, total, next: 0 })
    }

    /// A searcher continuing from a value of [`Searcher::state`].
    ///
    /// # Errors
    ///
    /// As [`GridSearcher::new`], and [`Error::Range`] when `state` is not a grid state or its position lies beyond the grid.
    pub fn from_state(options: GridOptions, state: &Value) -> Result<Self> {
        let mut searcher = Self::new(options)?;
        let saved: GridState = restore(state, "the grid state")?;
        if saved.next > searcher.total {
            return Err(Error::Range("the restored position is beyond the grid".to_owned()));
        }
        searcher.next = saved.next;
        Ok(searcher)
    }

    /// The unit-cube point of a grid index, read as a mixed-radix number whose last digit is the last parameter's level.
    fn point(&self, index: usize) -> Result<Vec<f64>> {
        let mut remainder = index;
        let mut point = Vec::with_capacity(self.axes.len());
        for levels in self.axes.iter().rev() {
            let coordinate = levels
                .get(remainder % levels.len())
                .ok_or_else(|| Error::Range("a grid axis has no levels".to_owned()))?;
            point.push(*coordinate);
            remainder /= levels.len();
        }
        point.reverse();
        Ok(point)
    }
}

impl Searcher for GridSearcher {
    fn name(&self) -> &'static str {
        "grid"
    }

    fn ask(&mut self, count: usize) -> Result<Vec<Candidate>> {
        let take = count.min(self.total - self.next);
        let mut issued = Vec::with_capacity(take);
        for index in self.next..self.next + take {
            let id = u64::try_from(index)
                .map_err(|_| Error::Range("the grid is too long to number".to_owned()))?;
            issued.push(Candidate {
                id,
                values: decode_unit(&self.context.space, &self.point(index)?)?,
            });
        }
        self.next += take;
        Ok(issued)
    }

    fn tell(&mut self, _results: &[Evaluation]) -> Result<()> {
        // A grid is fixed in advance.
        Ok(())
    }

    fn state(&self) -> Value {
        serde_json::json!(GridState { next: self.next })
    }
}
