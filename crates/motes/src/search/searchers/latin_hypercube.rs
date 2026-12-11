//! Latin hypercube sampling: a stratified design fixed by the seed.

use crate::error::{Error, Result};
use crate::js;
use crate::rng::Rng;
use crate::search::parameter::{Candidate, decode_unit, validate_space};
use crate::search::searcher::{Evaluation, Searcher, SearcherContext};
use crate::search::seeds::{SEARCHER_STREAM, mix_seed};
use crate::search::state::{draw_unit_point, restore};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// What a [`LatinHypercubeSearcher`] is built from.
#[derive(Debug, Clone, PartialEq)]
pub struct LatinHypercubeOptions {
    /// The space, the objective count and the seed that fixes the design.
    pub context: SearcherContext,
    /// The size of the design: each parameter's unit interval is cut into this many equal strata, each holding exactly one point. At least one.
    pub samples: usize,
}

/// The saved state of a [`LatinHypercubeSearcher`]: how many design points have been issued. The design itself follows from the seed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LatinHypercubeState {
    /// The number of points issued; also the id of the next candidate.
    pub next: usize,
}

/// A Fisher-Yates shuffle of `0..length`, drawn from the end.
fn shuffled(rng: &mut Rng, length: usize) -> Result<Vec<usize>> {
    let mut order: Vec<usize> = (0..length).collect();
    for i in (1..length).rev() {
        let bound = u32::try_from(i + 1)
            .map_err(|_| Error::Range("the design is too large to shuffle".to_owned()))?;
        let j = usize::try_from(rng.next_int(bound)?)
            .map_err(|_| Error::Range("the design is too large to shuffle".to_owned()))?;
        order.swap(i, j);
    }
    Ok(order)
}

/// A searcher that issues a Latin hypercube design, then finishes.
///
/// The design holds one point in each of `samples` equal strata of every parameter, the strata of different parameters paired at random and each point placed uniformly within its cell.
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::searcher::{Searcher, SearcherContext};
/// use motes::search::searchers::latin_hypercube::{LatinHypercubeOptions, LatinHypercubeSearcher};
///
/// let space = ParameterSpace::new().with("x", ParameterSpec::real(0.0, 1.0));
/// let context = SearcherContext { space, objective_count: 1, seed: 5 };
/// let mut design = LatinHypercubeSearcher::new(LatinHypercubeOptions { context, samples: 4 })?;
/// let mut strata = Vec::new();
/// for candidate in design.ask(10)? {
///     strata.push((candidate.values.number("x")? * 4.0).floor());
/// }
/// strata.sort_by(f64::total_cmp);
/// assert_eq!(strata, [0.0, 1.0, 2.0, 3.0]);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone)]
pub struct LatinHypercubeSearcher {
    context: SearcherContext,
    samples: usize,
    points: Vec<Vec<f64>>,
    next: usize,
}

impl LatinHypercubeSearcher {
    /// A fresh searcher with its whole design drawn from the seed.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the space is invalid or `samples` is zero or beyond what the generator can shuffle.
    pub fn new(options: LatinHypercubeOptions) -> Result<Self> {
        let LatinHypercubeOptions { context, samples } = options;
        validate_space(&context.space)?;
        if samples < 1 {
            return Err(Error::Range("samples must be a positive integer".to_owned()));
        }
        let dimensions = context.space.len();
        let mut rng = Rng::new(mix_seed(context.seed, SEARCHER_STREAM));
        let strata: Vec<Vec<usize>> =
            (0..dimensions).map(|_| shuffled(&mut rng, samples)).collect::<Result<_>>()?;
        let cells = js::usize_to_f64(samples);
        let mut cursors: Vec<_> = strata.iter().map(|order| order.iter()).collect();
        let mut points = Vec::with_capacity(samples);
        for _ in 0..samples {
            let jitter = draw_unit_point(&mut rng, dimensions);
            let point = cursors
                .iter_mut()
                .zip(&jitter)
                .map(|(cursor, offset)| {
                    cursor.next().map(|stratum| (js::usize_to_f64(*stratum) + offset) / cells)
                })
                .collect::<Option<Vec<f64>>>()
                .ok_or_else(|| {
                    Error::Range("a stratum order is shorter than the design".to_owned())
                })?;
            points.push(point);
        }
        Ok(Self { context, samples, points, next: 0 })
    }

    /// A searcher continuing from a value of [`Searcher::state`].
    ///
    /// # Errors
    ///
    /// As [`LatinHypercubeSearcher::new`], and [`Error::Range`] when `state` is not a Latin hypercube state or its position lies beyond the design.
    pub fn from_state(options: LatinHypercubeOptions, state: &Value) -> Result<Self> {
        let mut searcher = Self::new(options)?;
        let saved: LatinHypercubeState = restore(state, "the Latin hypercube state")?;
        if saved.next > searcher.samples {
            return Err(Error::Range("the restored position is beyond the design".to_owned()));
        }
        searcher.next = saved.next;
        Ok(searcher)
    }
}

impl Searcher for LatinHypercubeSearcher {
    fn name(&self) -> &'static str {
        "latin-hypercube"
    }

    fn ask(&mut self, count: usize) -> Result<Vec<Candidate>> {
        let take = count.min(self.samples - self.next);
        let mut issued = Vec::with_capacity(take);
        for (row, point) in self.points.iter().enumerate().skip(self.next).take(take) {
            let id = u64::try_from(row)
                .map_err(|_| Error::Range("the design is too long to number".to_owned()))?;
            issued.push(Candidate { id, values: decode_unit(&self.context.space, point)? });
        }
        self.next += take;
        Ok(issued)
    }

    fn tell(&mut self, _results: &[Evaluation]) -> Result<()> {
        // A Latin hypercube design is fixed in advance.
        Ok(())
    }

    fn state(&self) -> Value {
        serde_json::json!(LatinHypercubeState { next: self.next })
    }
}
