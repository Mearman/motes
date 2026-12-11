//! Simulated annealing for one objective.

use crate::error::{Error, Result};
use crate::js;
use crate::math;
use crate::rng::{Rng, RngState};
use crate::search::parameter::{Candidate, decode_unit, encode_unit, validate_space};
use crate::search::searcher::{Evaluation, Searcher, SearcherContext};
use crate::search::seeds::{SEARCHER_STREAM, mix_seed};
use crate::search::state::{draw_unit_point, restore, restore_rng};
use crate::search::variation::{clamp_unit, gaussian};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// What an [`AnnealingSearcher`] is built from.
#[derive(Debug, Clone, PartialEq)]
pub struct AnnealingOptions {
    /// The space, the seed and the objective count, which must be one.
    pub context: SearcherContext,
    /// The temperature at the first accepted-or-rejected move, in the units of the objective.
    pub initial_temperature: f64,
    /// The temperature the schedule cools to. It must be positive and at most the initial one.
    pub final_temperature: f64,
    /// The number of moves over which the temperature falls geometrically from the initial to the final value; it stays there afterwards. At least one.
    pub cooling_moves: u32,
    /// The standard deviation of a proposal's step in each coordinate of the unit cube. Positive.
    pub step_size: f64,
}

/// The point the walk stands at and its objective.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AnnealingPosition {
    /// The point in the unit cube.
    pub point: Vec<f64>,
    /// Its objective value.
    pub objective: f64,
}

/// The saved state of an [`AnnealingSearcher`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnnealingState {
    /// The generator's words.
    pub rng: RngState,
    /// The id of the next candidate.
    pub next_id: u64,
    /// The current temperature.
    pub temperature: f64,
    /// Where the walk stands; `None` (written `null`) until the starting points have been evaluated.
    pub current: Option<AnnealingPosition>,
}

/// Simulated annealing for one objective on the unit cube.
///
/// The first candidates are uniform random points and the best of them is the start. Each later candidate is the current point plus a clamped Gaussian step of size `step_size` in every coordinate; a move is accepted when it does not worsen the objective, or with probability `exp(-delta / temperature)` when it does, and the temperature falls geometrically after every move. When several candidates are asked for at once they are all proposed from the same current point and judged in id order.
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::searcher::{Searcher, SearcherContext};
/// use motes::search::searchers::annealing::{AnnealingOptions, AnnealingSearcher};
///
/// let space = ParameterSpace::new().with("x", ParameterSpec::real(-1.0, 1.0));
/// let options = AnnealingOptions {
///     context: SearcherContext { space, objective_count: 1, seed: 1 },
///     initial_temperature: 1.0,
///     final_temperature: 0.01,
///     cooling_moves: 100,
///     step_size: 0.1,
/// };
/// let mut searcher = AnnealingSearcher::new(options)?;
/// assert_eq!(searcher.ask(3)?.len(), 3);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone)]
pub struct AnnealingSearcher {
    context: SearcherContext,
    final_temperature: f64,
    step_size: f64,
    cooling: f64,
    rng: Rng,
    next_id: u64,
    temperature: f64,
    current: Option<AnnealingPosition>,
}

impl AnnealingSearcher {
    /// A fresh searcher.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the space is invalid, there is not exactly one objective, or the schedule or step size is invalid.
    pub fn new(options: AnnealingOptions) -> Result<Self> {
        let AnnealingOptions {
            context,
            initial_temperature,
            final_temperature,
            cooling_moves,
            step_size,
        } = options;
        validate_space(&context.space)?;
        if context.objective_count != 1 {
            return Err(Error::Range("annealing optimises one objective".to_owned()));
        }
        // A comparison with NaN is false, so a NaN temperature is refused too.
        let temperatures_fit = final_temperature > 0.0 && initial_temperature >= final_temperature;
        if !temperatures_fit {
            return Err(Error::Range("temperatures must satisfy 0 < final <= initial".to_owned()));
        }
        let step_fits = step_size > 0.0;
        if cooling_moves < 1 || !step_fits {
            return Err(Error::Range(
                "coolingMoves must be a positive integer and stepSize positive".to_owned(),
            ));
        }
        let cooling =
            math::pow(final_temperature / initial_temperature, 1.0 / f64::from(cooling_moves));
        let rng = Rng::new(mix_seed(context.seed, SEARCHER_STREAM));
        Ok(Self {
            context,
            final_temperature,
            step_size,
            cooling,
            rng,
            next_id: 0,
            temperature: initial_temperature,
            current: None,
        })
    }

    /// A searcher continuing from a value of [`Searcher::state`].
    ///
    /// # Errors
    ///
    /// As [`AnnealingSearcher::new`], and [`Error::Range`] when `state` is not an annealing state that fits the space.
    pub fn from_state(options: AnnealingOptions, state: &Value) -> Result<Self> {
        let mut searcher = Self::new(options)?;
        let saved: AnnealingState = restore(state, "the annealing state")?;
        let dimensions = searcher.context.space.len();
        if saved.current.as_ref().is_some_and(|position| position.point.len() != dimensions) {
            return Err(Error::Range("the restored point does not fit the space".to_owned()));
        }
        searcher.rng = restore_rng(saved.rng, "rng")?;
        searcher.next_id = saved.next_id;
        searcher.temperature = saved.temperature;
        searcher.current = saved.current;
        Ok(searcher)
    }
}

impl Searcher for AnnealingSearcher {
    fn name(&self) -> &'static str {
        "annealing"
    }

    fn ask(&mut self, count: usize) -> Result<Vec<Candidate>> {
        let dimensions = self.context.space.len();
        let mut issued = Vec::with_capacity(count);
        for _ in 0..count {
            let point = match &self.current {
                None => draw_unit_point(&mut self.rng, dimensions),
                Some(position) => position
                    .point
                    .iter()
                    .map(|coordinate| {
                        Ok(clamp_unit(coordinate + self.step_size * gaussian(&mut self.rng)?))
                    })
                    .collect::<Result<Vec<f64>>>()?,
            };
            let id = self.next_id;
            self.next_id += 1;
            issued.push(Candidate { id, values: decode_unit(&self.context.space, &point)? });
        }
        Ok(issued)
    }

    fn tell(&mut self, results: &[Evaluation]) -> Result<()> {
        let starting = self.current.is_none();
        for result in results {
            let &[objective] = result.objectives.as_slice() else {
                return Err(Error::Range("annealing optimises one objective".to_owned()));
            };
            let point = encode_unit(&self.context.space, &result.candidate.values)?;
            let moved = AnnealingPosition { point, objective };
            match &self.current {
                None => self.current = Some(moved),
                Some(held) if starting => {
                    if objective < held.objective {
                        self.current = Some(moved);
                    }
                }
                Some(held) => {
                    let change = objective - held.objective;
                    if change <= 0.0
                        || self.rng.next_float() < math::exp(-change / self.temperature)
                    {
                        self.current = Some(moved);
                    }
                    self.temperature =
                        js::max(self.final_temperature, self.temperature * self.cooling);
                }
            }
        }
        Ok(())
    }

    fn state(&self) -> Value {
        serde_json::json!(AnnealingState {
            rng: self.rng.state(),
            next_id: self.next_id,
            temperature: self.temperature,
            current: self.current.clone(),
        })
    }
}
