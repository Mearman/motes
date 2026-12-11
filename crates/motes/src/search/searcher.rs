//! The contract every search strategy implements.

use crate::error::Result;
pub use crate::search::objective::Evaluation;
use crate::search::parameter::{Candidate, ParameterSpace};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// What a searcher is built from: the space it explores, the number of objectives it is told about and the seed of the whole search.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearcherContext {
    /// The space.
    pub space: ParameterSpace,
    /// The length of every [`Evaluation::objectives`] the searcher is told.
    pub objective_count: usize,
    /// The seed of the search; a searcher seeds its own generator from `mix_seed(seed, SEARCHER_STREAM)` (see [`seeds`](crate::search::seeds)).
    pub seed: u32,
}

/// A strategy that proposes candidates and learns from their evaluations.
///
/// A searcher is a deterministic function of its construction and of the calls made on it, so a search replays exactly. [`Searcher::state`] is a plain JSON value from which the searcher's own constructor rebuilds an identical searcher.
///
/// # Constructor convention
///
/// The trait is object safe so a search can hold any searcher as a `Box<dyn Searcher>`; construction therefore lives on each implementing type, as two associated functions with the same options type:
///
/// - `fn new(options: Options) -> Result<Self>` builds a fresh searcher;
/// - `fn from_state(options: Options, state: &serde_json::Value) -> Result<Self>` rebuilds one from a value of [`Searcher::state`], given the same options, so that it continues exactly as the original would have.
///
/// `Options` is [`SearcherContext`] for a searcher without settings of its own, or a struct holding a `context: SearcherContext` beside its settings. Both functions return [`Error::Range`](crate::Error::Range) for invalid options or a state that does not fit them. A state passes through JSON text unchanged (the crate parses doubles back to their exact bits), so `from_state(options, &serde_json::from_str(&serde_json::to_string(&searcher.state())?)?)` is the same searcher.
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::searcher::{Searcher, SearcherContext};
/// use motes::search::searchers::random::RandomSearcher;
///
/// let context = SearcherContext {
///     space: ParameterSpace::new().with("x", ParameterSpec::real(0.0, 1.0)),
///     objective_count: 1,
///     seed: 3,
/// };
/// let mut live = RandomSearcher::new(context.clone())?;
/// live.ask(4)?;
/// let mut restored = RandomSearcher::from_state(context, &live.state())?;
/// assert_eq!(restored.ask(2)?, live.ask(2)?);
/// # Ok::<(), motes::Error>(())
/// ```
pub trait Searcher: Send {
    /// A short stable name, such as `random` or `nsga2`.
    fn name(&self) -> &str;

    /// Proposes up to `count` candidates, with ids that continue from the last call: fewer than `count` when the searcher offers no more at the moment, none when it has finished or awaits results.
    ///
    /// # Errors
    ///
    /// [`Error::Range`](crate::Error::Range) when a proposed point cannot be decoded into the space, which a correct searcher never causes.
    fn ask(&mut self, count: usize) -> Result<Vec<Candidate>>;

    /// Reports the evaluations of candidates previously asked, each with oriented objective values.
    ///
    /// # Errors
    ///
    /// [`Error::Range`](crate::Error::Range) when an evaluation is of a candidate the searcher is not awaiting or has the wrong number of objectives.
    fn tell(&mut self, results: &[Evaluation]) -> Result<()>;

    /// Everything needed to resume, as a JSON value (see the constructor convention above).
    fn state(&self) -> Value;
}
