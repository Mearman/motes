//! The Sobol sequence, a low-discrepancy cover of the unit cube, and the searcher that proposes its points.

use crate::error::{Error, Result};
use crate::rng::Rng;
use crate::search::parameter::{Candidate, decode_unit, validate_space};
use crate::search::searcher::{Evaluation, Searcher, SearcherContext};
use crate::search::seeds::{SEARCHER_STREAM, mix_seed};
use crate::search::state::restore;
use crate::search::tables::SOBOL_DIRECTIONS;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The precision of a Sobol coordinate: points are 32-bit integers divided by 2^32.
const BITS: usize = 32;
/// 2^32, the denominator of a coordinate and the number of points a sequence offers.
const WORD_RANGE: f64 = 4_294_967_296.0;
/// The number of points a sequence offers before its 32-bit index is exhausted.
const POINT_LIMIT: u64 = 1 << BITS;

/// The most dimensions the direction-number table covers.
pub const SOBOL_MAX_DIMENSIONS: usize = SOBOL_DIRECTIONS.len();

/// The saved state of a [`SobolSequence`]: the index of the next point and the current point as 32-bit integers (before any digital shift).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SobolState {
    /// The number of points drawn so far.
    pub index: u64,
    /// The last point drawn, one word per dimension.
    pub point: Vec<u32>,
}

/// The direction numbers `v_1` to `v_32` of one dimension (zero for the first), as 32-bit integers: `v_k = m_k * 2^(32 - k)`.
fn direction_numbers(dimension: usize) -> Result<Vec<u32>> {
    let direction = SOBOL_DIRECTIONS
        .get(dimension)
        .ok_or_else(|| Error::Range(format!("no direction numbers for dimension {dimension}")))?;
    let degree = direction.initial.len();
    let mut m: Vec<u32> = if degree == 0 { vec![1; BITS] } else { direction.initial.to_vec() };
    let missing = || Error::Range("a Sobol recurrence read past its start".to_owned());
    // The first dimension is all ones and needs no recurrence.
    for i in (degree + 1..=BITS).filter(|_| degree > 0) {
        let base = *m.get(i - degree - 1).ok_or_else(missing)?;
        let mut value = base ^ (base << degree);
        for k in 1..degree {
            if (direction.polynomial >> (degree - k)) & 1 == 1 {
                value ^= *m.get(i - k - 1).ok_or_else(missing)? << k;
            }
        }
        m.push(value);
    }
    Ok(m.iter().enumerate().map(|(k, word)| word << (BITS - k - 1)).collect())
}

/// A Sobol sequence in the unit cube, built by the Gray-code construction.
///
/// ```
/// use motes::search::searchers::sobol::SobolSequence;
/// let mut sequence = SobolSequence::new(2, None)?;
/// assert_eq!(sequence.next_point()?, [0.0, 0.0]);
/// assert_eq!(sequence.next_point()?, [0.5, 0.5]);
/// assert_eq!(sequence.next_point()?, [0.75, 0.25]);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone)]
pub struct SobolSequence {
    directions: Vec<Vec<u32>>,
    shifts: Option<Vec<u32>>,
    index: u64,
    point: Vec<u32>,
}

impl SobolSequence {
    /// A sequence at its first point, which is the origin unless shifted.
    ///
    /// `shifts` holds a 32-bit digital shift per dimension, combined by exclusive or into every point; it keeps the net structure of every prefix of 2^k points.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when `dimensions` is zero or beyond [`SOBOL_MAX_DIMENSIONS`], or `shifts` does not hold one word per dimension.
    pub fn new(dimensions: usize, shifts: Option<Vec<u32>>) -> Result<Self> {
        if !(1..=SOBOL_MAX_DIMENSIONS).contains(&dimensions) {
            return Err(Error::Range(format!(
                "Sobol dimensions must be an integer in [1, {SOBOL_MAX_DIMENSIONS}]"
            )));
        }
        if shifts.as_ref().is_some_and(|words| words.len() != dimensions) {
            return Err(Error::Range("one digital shift per dimension is required".to_owned()));
        }
        let directions = (0..dimensions).map(direction_numbers).collect::<Result<_>>()?;
        Ok(Self { directions, shifts, index: 0, point: vec![0; dimensions] })
    }

    /// A sequence continuing from a value of [`SobolSequence::state`].
    ///
    /// # Errors
    ///
    /// As [`SobolSequence::new`], and [`Error::Range`] when the state's point has the wrong number of dimensions or its index lies beyond the sequence.
    pub fn from_state(
        dimensions: usize,
        shifts: Option<Vec<u32>>,
        state: SobolState,
    ) -> Result<Self> {
        let mut sequence = Self::new(dimensions, shifts)?;
        if state.point.len() != dimensions {
            return Err(Error::Range(
                "the restored point has the wrong number of dimensions".to_owned(),
            ));
        }
        if state.index > POINT_LIMIT {
            return Err(Error::Range("the restored index lies beyond the sequence".to_owned()));
        }
        sequence.index = state.index;
        sequence.point = state.point;
        Ok(sequence)
    }

    /// The next point, starting with the origin when unshifted: one coordinate in `[0, 1)` per dimension.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] after 2^32 points, which a 32-bit sequence cannot exceed.
    pub fn next_point(&mut self) -> Result<Vec<f64>> {
        if self.index >= POINT_LIMIT {
            return Err(Error::Range(
                "the Sobol sequence is exhausted after 2^32 points".to_owned(),
            ));
        }
        if self.index > 0 {
            // The point of index n differs from the point of n - 1 by the direction number of the lowest zero bit of n - 1, which is the number of trailing zeros of n.
            let bit = usize::try_from(self.index.trailing_zeros())
                .map_err(|_| Error::Range("a bit position does not fit an index".to_owned()))?;
            for (coordinate, directions) in self.point.iter_mut().zip(&self.directions) {
                *coordinate ^= directions
                    .get(bit)
                    .ok_or_else(|| Error::Range("the Sobol sequence is exhausted".to_owned()))?;
            }
        }
        self.index += 1;
        let coordinate = |word: u32, shift: u32| f64::from(word ^ shift) / WORD_RANGE;
        Ok(match &self.shifts {
            Some(shifts) => self
                .point
                .iter()
                .zip(shifts)
                .map(|(word, shift)| coordinate(*word, *shift))
                .collect(),
            None => self.point.iter().map(|word| coordinate(*word, 0)).collect(),
        })
    }

    /// The number of points drawn so far.
    #[must_use]
    pub const fn index(&self) -> u64 {
        self.index
    }

    /// The position in the sequence, which a [`SobolSequence::from_state`] with the same shifts continues from.
    #[must_use]
    pub fn state(&self) -> SobolState {
        SobolState { index: self.index, point: self.point.clone() }
    }
}

/// What a [`SobolSearcher`] is built from.
#[derive(Debug, Clone, PartialEq)]
pub struct SobolOptions {
    /// The space, the objective count and the seed that draws the digital shift.
    pub context: SearcherContext,
    /// Whether to apply a random digital shift drawn from the search seed; without one the first point is the origin.
    pub scramble: bool,
}

impl SobolOptions {
    /// Options with the digital shift on.
    #[must_use]
    pub const fn new(context: SearcherContext) -> Self {
        Self { context, scramble: true }
    }
}

/// A searcher that proposes the points of a Sobol sequence.
///
/// The sequence is a low-discrepancy cover of the unit cube, digitally shifted by default. The searcher never finishes on its own, but 2^32 points is the limit, and the space has at most [`SOBOL_MAX_DIMENSIONS`] parameters. Its state is a [`SobolState`].
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::searcher::{Searcher, SearcherContext};
/// use motes::search::searchers::sobol::{SobolOptions, SobolSearcher};
///
/// let space = ParameterSpace::new().with("x", ParameterSpec::real(0.0, 1.0));
/// let context = SearcherContext { space, objective_count: 1, seed: 1 };
/// let options = SobolOptions { scramble: false, ..SobolOptions::new(context) };
/// let mut searcher = SobolSearcher::new(options)?;
/// let xs: Vec<f64> = searcher.ask(3)?.iter().filter_map(|c| c.values.number("x").ok()).collect();
/// assert_eq!(xs, [0.0, 0.5, 0.75]);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone)]
pub struct SobolSearcher {
    context: SearcherContext,
    sequence: SobolSequence,
}

fn shifts(options: &SobolOptions) -> Option<Vec<u32>> {
    options.scramble.then(|| {
        let mut rng = Rng::new(mix_seed(options.context.seed, SEARCHER_STREAM));
        (0..options.context.space.len()).map(|_| rng.next_u32()).collect()
    })
}

impl SobolSearcher {
    /// A fresh searcher.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the space is invalid or has more than [`SOBOL_MAX_DIMENSIONS`] parameters.
    pub fn new(options: SobolOptions) -> Result<Self> {
        validate_space(&options.context.space)?;
        let sequence = SobolSequence::new(options.context.space.len(), shifts(&options))?;
        Ok(Self { context: options.context, sequence })
    }

    /// A searcher continuing from a value of [`Searcher::state`].
    ///
    /// # Errors
    ///
    /// As [`SobolSearcher::new`], and [`Error::Range`] when `state` is not a Sobol state that fits the space.
    pub fn from_state(options: SobolOptions, state: &Value) -> Result<Self> {
        validate_space(&options.context.space)?;
        let saved: SobolState = restore(state, "the Sobol state")?;
        let sequence =
            SobolSequence::from_state(options.context.space.len(), shifts(&options), saved)?;
        Ok(Self { context: options.context, sequence })
    }
}

impl Searcher for SobolSearcher {
    fn name(&self) -> &'static str {
        "sobol"
    }

    fn ask(&mut self, count: usize) -> Result<Vec<Candidate>> {
        (0..count)
            .map(|_| {
                let id = self.sequence.index();
                let point = self.sequence.next_point()?;
                Ok(Candidate { id, values: decode_unit(&self.context.space, &point)? })
            })
            .collect()
    }

    fn tell(&mut self, _results: &[Evaluation]) -> Result<()> {
        // A Sobol sequence is not adaptive.
        Ok(())
    }

    fn state(&self) -> Value {
        serde_json::json!(self.sequence.state())
    }
}
