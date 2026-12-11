//! Uniform random sampling: the baseline every other searcher is measured against.

use crate::error::Result;
use crate::rng::{Rng, RngState};
use crate::search::parameter::{Candidate, decode_unit, validate_space};
use crate::search::searcher::{Evaluation, Searcher, SearcherContext};
use crate::search::seeds::{SEARCHER_STREAM, mix_seed};
use crate::search::state::{draw_unit_point, restore, restore_rng};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The saved state of a [`RandomSearcher`]: the generator and the next candidate id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RandomState {
    /// The generator's words.
    pub rng: RngState,
    /// The id of the next candidate.
    pub next_id: u64,
}

/// A searcher that samples the space uniformly at random, independently of every result. It never finishes on its own.
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::searcher::{Searcher, SearcherContext};
/// use motes::search::searchers::random::RandomSearcher;
/// let space = ParameterSpace::new().with("x", ParameterSpec::integer(0.0, 9.0));
/// let mut searcher = RandomSearcher::new(SearcherContext { space, objective_count: 1, seed: 1 })?;
/// let ids: Vec<u64> = searcher.ask(3)?.iter().map(|candidate| candidate.id).collect();
/// assert_eq!(ids, [0, 1, 2]);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone)]
pub struct RandomSearcher {
    context: SearcherContext,
    rng: Rng,
    next_id: u64,
}

impl RandomSearcher {
    /// A fresh searcher.
    ///
    /// # Errors
    ///
    /// [`Error::Range`](crate::Error::Range) when the space is invalid.
    pub fn new(context: SearcherContext) -> Result<Self> {
        validate_space(&context.space)?;
        let rng = Rng::new(mix_seed(context.seed, SEARCHER_STREAM));
        Ok(Self { context, rng, next_id: 0 })
    }

    /// A searcher continuing from a value of [`Searcher::state`].
    ///
    /// # Errors
    ///
    /// [`Error::Range`](crate::Error::Range) when the space is invalid or `state` is not a random-searcher state.
    pub fn from_state(context: SearcherContext, state: &Value) -> Result<Self> {
        let mut searcher = Self::new(context)?;
        let saved: RandomState = restore(state, "the random-searcher state")?;
        searcher.rng = restore_rng(saved.rng, "rng")?;
        searcher.next_id = saved.next_id;
        Ok(searcher)
    }
}

impl Searcher for RandomSearcher {
    fn name(&self) -> &'static str {
        "random"
    }

    fn ask(&mut self, count: usize) -> Result<Vec<Candidate>> {
        let dimensions = self.context.space.len();
        (0..count)
            .map(|_| {
                let id = self.next_id;
                self.next_id += 1;
                let values =
                    decode_unit(&self.context.space, &draw_unit_point(&mut self.rng, dimensions))?;
                Ok(Candidate { id, values })
            })
            .collect()
    }

    fn tell(&mut self, _results: &[Evaluation]) -> Result<()> {
        // Random sampling ignores results.
        Ok(())
    }

    fn state(&self) -> Value {
        serde_json::json!({ "rng": self.rng.state(), "nextId": self.next_id })
    }
}
