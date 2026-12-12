//! Bayesian optimisation of one objective on the unit cube with a Gaussian process surrogate.
//!
//! The first `initial_samples` candidates are a scrambled Sobol design. After that every proposal fits a zero-mean Gaussian process with a Matern 5/2 kernel, one length scale per parameter (automatic relevance determination), a signal variance and an observation noise variance to the standardised objectives, with the hyperparameters set by maximising the log marginal likelihood (a small deterministic grid, then coordinate search, warm-started from the last fit; see [`fit_hyperparameters`]). The noise variance is what lets a replicated, noisy objective be modelled as such.

use crate::error::{Error, Result};
use crate::js;
use crate::rng::{Rng, RngState};
use crate::search::gaussian_process::{
    GaussianProcess, Hyperparameters, expected_improvement, fit_hyperparameters,
};
use crate::search::linear_algebra::times;
use crate::search::parameter::{Candidate, decode_unit, validate_space};
use crate::search::searcher::{Evaluation, Searcher, SearcherContext};
use crate::search::searchers::sobol::{SobolSequence, SobolState};
use crate::search::seeds::{SEARCHER_STREAM, mix_seed};
use crate::search::state::{restore, restore_rng};
use crate::search::variation::{clamp_unit, gaussian};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The initial design has `INITIAL_PER_DIMENSION * (n + 1)` points for n parameters when `initial_samples` is not given.
const INITIAL_PER_DIMENSION: usize = 2;
/// The Sobol candidates scored by expected improvement at every proposal, when `candidate_count` is not given.
const DEFAULT_CANDIDATE_COUNT: usize = 512;
/// The perturbations of the best point so far scored at every proposal, when `local_count` is not given.
const DEFAULT_LOCAL_COUNT: usize = 128;
/// The standard deviations, in the units of the unit cube, of the perturbations of the incumbent, used in turn.
const LOCAL_SCALES: [f64; 3] = [0.1, 0.03, 0.01];
/// Targets with a standard deviation below this are not rescaled, so a constant objective does not divide by zero.
const MIN_SPREAD: f64 = 1e-12;
/// The fewest evaluated points from which a surrogate is fitted.
const MIN_OBSERVATIONS: usize = 2;

/// What shapes a Bayesian optimisation run beyond the search context.
#[derive(Debug, Clone, PartialEq)]
pub struct BayesianOptions {
    /// The space, the objective count (which must be one) and the seed.
    pub context: SearcherContext,
    /// The points of the Sobol initial design, at least 2. `None` means `2 * (n + 1)` for n parameters.
    pub initial_samples: Option<usize>,
    /// The scrambled Sobol points scored by expected improvement at every proposal, at least 1. `None` means 512.
    pub candidate_count: Option<usize>,
    /// The Gaussian perturbations of the best point so far scored at every proposal, in addition to the Sobol points. `None` means 128.
    pub local_count: Option<usize>,
}

impl BayesianOptions {
    /// Options with every setting at its default.
    #[must_use]
    pub const fn new(context: SearcherContext) -> Self {
        Self { context, initial_samples: None, candidate_count: None, local_count: None }
    }

    /// The options with the given size of the initial design.
    #[must_use]
    pub const fn with_initial_samples(mut self, initial_samples: usize) -> Self {
        self.initial_samples = Some(initial_samples);
        self
    }

    /// The options with the given number of Sobol candidates per proposal.
    #[must_use]
    pub const fn with_candidate_count(mut self, candidate_count: usize) -> Self {
        self.candidate_count = Some(candidate_count);
        self
    }

    /// The options with the given number of perturbations of the incumbent per proposal.
    #[must_use]
    pub const fn with_local_count(mut self, local_count: usize) -> Self {
        self.local_count = Some(local_count);
        self
    }
}

/// A point asked and not yet told.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pending {
    /// The candidate's id.
    pub id: u64,
    /// The point of the unit cube.
    pub point: Vec<f64>,
}

/// An evaluated point of the unit cube with its oriented objective.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Observation {
    /// The point of the unit cube.
    pub point: Vec<f64>,
    /// The oriented objective, smaller better.
    pub objective: f64,
}

/// The state of the Bayesian searcher: the design in progress, the observations, the points awaiting results and the last fitted hyperparameters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BayesianState {
    /// The generator's words.
    pub rng: RngState,
    /// The id of the next candidate.
    pub next_id: u64,
    /// The Sobol design sequence.
    pub design: SobolState,
    /// How many design points have been issued.
    pub design_issued: usize,
    /// The points awaiting results.
    pub pending: Vec<Pending>,
    /// The evaluated points.
    pub observations: Vec<Observation>,
    /// The hyperparameters of the last fit, `None` before the first.
    pub hyperparameters: Option<Hyperparameters>,
}

/// Bayesian optimisation of one objective on the unit cube.
///
/// The proposal maximises expected improvement over the best predicted value among a freshly scrambled Sobol candidate set plus Gaussian perturbations of the best evaluated point, all drawn from the seeded generator. A batch of several proposals is built one point at a time, each later point assuming the earlier ones took their predicted values (the kriging believer), so a batch spreads out.
///
/// Cost grows cubically with the number of evaluated points, so it suits the expensive models and small budgets it is meant for, not thousands of evaluations. A searcher asked for proposals while earlier candidates still await results offers none. It follows the [`Searcher`] constructor convention with [`BayesianOptions`] as its options and a [`BayesianState`] as its state.
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::searcher::{Evaluation, Searcher, SearcherContext};
/// use motes::search::searchers::bayesian::{BayesianOptions, BayesianSearcher};
/// let space = ParameterSpace::new().with("x", ParameterSpec::real(0.0, 1.0));
/// let context = SearcherContext { space, objective_count: 1, seed: 1 };
/// let options = BayesianOptions::new(context).with_candidate_count(32).with_local_count(8);
/// let mut searcher = BayesianSearcher::new(options)?;
/// for _ in 0..6 {
///     let results: Vec<Evaluation> = searcher
///         .ask(1)?
///         .into_iter()
///         .map(|candidate| {
///             let x = candidate.values.number("x")?;
///             Ok(Evaluation { candidate, objectives: vec![(x - 0.3) * (x - 0.3)] })
///         })
///         .collect::<motes::Result<_>>()?;
///     searcher.tell(&results)?;
/// }
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone)]
pub struct BayesianSearcher {
    context: SearcherContext,
    initial_samples: usize,
    candidate_count: usize,
    local_count: usize,
    rng: Rng,
    next_id: u64,
    design: SobolSequence,
    design_issued: usize,
    pending: Vec<Pending>,
    observations: Vec<Observation>,
    hyperparameters: Option<Hyperparameters>,
}

/// One 32-bit digital shift per dimension, the next words of a generator.
fn draw_shifts(rng: &mut Rng, dimension: usize) -> Vec<u32> {
    (0..dimension).map(|_| rng.next_u32()).collect()
}

fn check_count(name: &str, value: usize, least: usize) -> Result<usize> {
    if value < least {
        return Err(Error::Range(format!("{name} must be an integer of at least {least}")));
    }
    Ok(value)
}

impl BayesianSearcher {
    /// A fresh searcher.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the space is invalid or has more parameters than a Sobol sequence covers, there is not exactly one objective, or an option is invalid (fewer than two initial samples, no candidates).
    pub fn new(options: BayesianOptions) -> Result<Self> {
        validate_space(&options.context.space)?;
        if options.context.objective_count != 1 {
            return Err(Error::Range("Bayesian optimisation optimises one objective".to_owned()));
        }
        let dimension = options.context.space.len();
        let requested_samples =
            options.initial_samples.unwrap_or(INITIAL_PER_DIMENSION * (dimension + 1));
        let initial_samples = check_count("initialSamples", requested_samples, MIN_OBSERVATIONS)?;
        let requested_candidates = options.candidate_count.unwrap_or(DEFAULT_CANDIDATE_COUNT);
        let candidate_count = check_count("candidateCount", requested_candidates, 1)?;
        let local_count = options.local_count.unwrap_or(DEFAULT_LOCAL_COUNT);
        let mut rng = Rng::new(mix_seed(options.context.seed, SEARCHER_STREAM));
        let design = SobolSequence::new(dimension, Some(draw_shifts(&mut rng, dimension)))?;
        Ok(Self {
            context: options.context,
            initial_samples,
            candidate_count,
            local_count,
            rng,
            next_id: 0,
            design,
            design_issued: 0,
            pending: Vec::new(),
            observations: Vec::new(),
            hyperparameters: None,
        })
    }

    /// A searcher continuing from a value of [`Searcher::state`].
    ///
    /// # Errors
    ///
    /// As [`BayesianSearcher::new`], and [`Error::Range`] when `state` is not a [`BayesianState`] that fits the space.
    pub fn from_state(options: BayesianOptions, state: &Value) -> Result<Self> {
        let mut searcher = Self::new(options)?;
        let saved: BayesianState = restore(state, "the Bayesian state")?;
        let dimension = searcher.context.space.len();
        let fits = |point: &[f64]| point.len() == dimension;
        if !saved.pending.iter().all(|entry| fits(&entry.point))
            || !saved.observations.iter().all(|entry| fits(&entry.point))
        {
            return Err(Error::Range("a restored point does not fit the space".to_owned()));
        }
        if saved.hyperparameters.as_ref().is_some_and(|h| h.length_scales.len() != dimension) {
            return Err(Error::Range("the restored length scales do not fit the space".to_owned()));
        }
        searcher.rng = restore_rng(saved.rng, "rng")?;
        searcher.next_id = saved.next_id;
        let mut stream = Rng::new(mix_seed(searcher.context.seed, SEARCHER_STREAM));
        let shifts = draw_shifts(&mut stream, dimension);
        searcher.design = SobolSequence::from_state(dimension, Some(shifts), saved.design)?;
        searcher.design_issued = saved.design_issued;
        searcher.pending = saved.pending;
        searcher.observations = saved.observations;
        searcher.hyperparameters = saved.hyperparameters;
        Ok(searcher)
    }

    fn issue(&mut self, points: Vec<Vec<f64>>) -> Result<Vec<Candidate>> {
        let mut candidates = Vec::with_capacity(points.len());
        for point in points {
            let id = self.next_id;
            self.next_id += 1;
            let values = decode_unit(&self.context.space, &point)?;
            self.pending.push(Pending { id, point });
            candidates.push(Candidate { id, values });
        }
        Ok(candidates)
    }

    /// The points to score: a freshly scrambled Sobol set, then perturbations of the incumbent.
    fn candidate_points(&mut self, incumbent: &[f64]) -> Result<Vec<Vec<f64>>> {
        let dimension = self.context.space.len();
        let mut sequence =
            SobolSequence::new(dimension, Some(draw_shifts(&mut self.rng, dimension)))?;
        let mut points = Vec::with_capacity(self.candidate_count + self.local_count);
        for _ in 0..self.candidate_count {
            points.push(sequence.next_point()?);
        }
        for k in 0..self.local_count {
            let scale = LOCAL_SCALES
                .get(k % LOCAL_SCALES.len())
                .copied()
                .ok_or_else(|| Error::Range("the perturbation scales are empty".to_owned()))?;
            let mut point = Vec::with_capacity(dimension);
            for coordinate in incumbent {
                point.push(clamp_unit(coordinate + times(scale, gaussian(&mut self.rng)?)));
            }
            points.push(point);
        }
        Ok(points)
    }

    /// The `count` best points to try next, by expected improvement.
    fn propose(&mut self, count: usize) -> Result<Vec<Vec<f64>>> {
        let mut points: Vec<Vec<f64>> =
            self.observations.iter().map(|observation| observation.point.clone()).collect();
        let raw: Vec<f64> =
            self.observations.iter().map(|observation| observation.objective).collect();
        let size = js::usize_to_f64(raw.len());
        let mut total = 0.0;
        for value in &raw {
            total += value;
        }
        let centre = total / size;
        let mut squares = 0.0;
        for value in &raw {
            squares += times(value - centre, value - centre);
        }
        let deviation = (squares / size).sqrt();
        let spread = if deviation < MIN_SPREAD { 1.0 } else { deviation };
        let mut targets: Vec<f64> = raw.iter().map(|value| (value - centre) / spread).collect();
        let hyperparameters =
            fit_hyperparameters(&points, &targets, self.hyperparameters.as_ref())?;
        let fitted = GaussianProcess::fit(&points, &targets, &hyperparameters)?;
        let mut best = f64::INFINITY;
        for point in &points {
            best = js::min(best, fitted.predict(point)?.mean);
        }
        let mut incumbent = points.first().ok_or_else(no_observations)?.clone();
        let mut incumbent_objective = raw.first().copied().ok_or_else(no_observations)?;
        for (point, value) in points.iter().zip(&raw) {
            if *value < incumbent_objective {
                incumbent.clone_from(point);
                incumbent_objective = *value;
            }
        }
        self.hyperparameters = Some(hyperparameters.clone());
        let candidates = self.candidate_points(&incumbent)?;
        let mut chosen: Vec<Vec<f64>> = Vec::with_capacity(count);
        for pick in 0..count {
            let process = if pick == 0 {
                fitted.clone()
            } else {
                GaussianProcess::fit(&points, &targets, &hyperparameters)?
            };
            let mut winner = candidates.first().ok_or_else(no_observations)?;
            let mut winner_mean = 0.0;
            let mut winner_score = f64::NEG_INFINITY;
            let mut winner_variance = f64::NEG_INFINITY;
            for candidate in &candidates {
                let prediction = process.predict(candidate)?;
                let score = expected_improvement(prediction, best);
                if score > winner_score
                    || (js::equal(score, winner_score) && prediction.variance > winner_variance)
                {
                    winner = candidate;
                    winner_mean = prediction.mean;
                    winner_score = score;
                    winner_variance = prediction.variance;
                }
            }
            chosen.push(winner.clone());
            points.push(winner.clone());
            targets.push(winner_mean);
            best = js::min(best, winner_mean);
        }
        Ok(chosen)
    }
}

fn no_observations() -> Error {
    Error::Range("a proposal needs observations and candidates".to_owned())
}

impl Searcher for BayesianSearcher {
    fn name(&self) -> &'static str {
        "bayesian"
    }

    fn ask(&mut self, count: usize) -> Result<Vec<Candidate>> {
        if self.design_issued < self.initial_samples {
            let batch = count.min(self.initial_samples - self.design_issued);
            self.design_issued += batch;
            let mut points = Vec::with_capacity(batch);
            for _ in 0..batch {
                points.push(self.design.next_point()?);
            }
            return self.issue(points);
        }
        if !self.pending.is_empty() || self.observations.len() < MIN_OBSERVATIONS {
            return Ok(Vec::new());
        }
        let points = self.propose(count)?;
        self.issue(points)
    }

    fn tell(&mut self, results: &[Evaluation]) -> Result<()> {
        for result in results {
            let Some(index) = self.pending.iter().position(|entry| entry.id == result.candidate.id)
            else {
                return Err(Error::Range(format!(
                    "candidate {} is not pending",
                    result.candidate.id
                )));
            };
            let [objective] = result.objectives.as_slice() else {
                return Err(Error::Range(
                    "Bayesian optimisation optimises one objective".to_owned(),
                ));
            };
            let entry = self.pending.remove(index);
            self.observations.push(Observation { point: entry.point, objective: *objective });
        }
        Ok(())
    }

    fn state(&self) -> Value {
        serde_json::json!({
            "rng": self.rng.state(),
            "nextId": self.next_id,
            "design": self.design.state(),
            "designIssued": self.design_issued,
            "pending": self.pending,
            "observations": self.observations,
            "hyperparameters": self.hyperparameters,
        })
    }
}
