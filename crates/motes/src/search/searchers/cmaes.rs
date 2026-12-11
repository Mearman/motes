//! CMA-ES: the covariance matrix adaptation evolution strategy for one objective on the unit cube.
//!
//! The method is that of Hansen and Ostermeier (2001) and Hansen, "The CMA Evolution Strategy: A Tutorial" (2016), with weighted recombination, cumulative step-size adaptation and the rank-one and rank-mu covariance updates. Each generation draws a population of points from a Gaussian with the current mean, step size and covariance; once all are evaluated, the best half move the mean, the step size follows the length of the evolution path of the mean and the covariance learns the directions of successful steps.

use crate::error::{Error, Result};
use crate::js;
use crate::math;
use crate::rng::{Rng, RngState};
use crate::search::linear_algebra::{Matrix, at, dot, identity, symmetric_eigen, times};
use crate::search::parameter::{Candidate, decode_unit, validate_space};
use crate::search::searcher::{Evaluation, Searcher, SearcherContext};
use crate::search::seeds::{SEARCHER_STREAM, mix_seed};
use crate::search::state::{restore, restore_rng};
use crate::search::variation::gaussian;
use core::cmp::Ordering;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The population size is `DEFAULT_POPULATION_BASE + floor(DEFAULT_POPULATION_LOG_FACTOR * ln n)` for n parameters, Hansen's default.
const DEFAULT_POPULATION_BASE: f64 = 4.0;
const DEFAULT_POPULATION_LOG_FACTOR: f64 = 3.0;
/// The default initial step size, a third of the unit cube's side (Hansen recommends about 0.3 of the search range).
const DEFAULT_SIGMA: f64 = 0.3;
/// The constant in the damping-free part of the step-size path's learning rate, `c_sigma = (mu_eff + 2) / (n + mu_eff + STEP_PATH_SHIFT)`.
const STEP_PATH_SHIFT: f64 = 5.0;
/// The constant in the covariance path's learning rate, `c_c = (COVARIANCE_PATH_BASE + mu_eff / n) / (n + COVARIANCE_PATH_BASE + 2 mu_eff / n)`.
const COVARIANCE_PATH_BASE: f64 = 4.0;
/// The offset in the rank-one learning rate, `c_1 = 2 / ((n + RANK_ONE_OFFSET)^2 + mu_eff)`.
const RANK_ONE_OFFSET: f64 = 1.3;
/// The coefficients of the expected length of a standard normal vector, `E|z| ~ sqrt(n) (1 - 1 / (4 n) + 1 / (21 n^2))`.
const NORM_QUARTER: f64 = 4.0;
const NORM_TWENTY_FIRST: f64 = 21.0;
/// The step-size path is declared stalled, and the covariance path not updated, when its normalised length reaches `STALL_BASE + 2 / (n + 1)` times the expected length.
const STALL_BASE: f64 = 1.4;
/// Eigenvalues below this fraction of the largest are raised to it, which bounds the condition number of the sampling distribution.
const EIGENVALUE_FLOOR_RATIO: f64 = 1e-14;
const TWO: f64 = 2.0;

/// What shapes a CMA-ES run beyond the search context.
#[derive(Debug, Clone, PartialEq)]
pub struct CmaesOptions {
    /// The space, the objective count (which must be one) and the seed.
    pub context: SearcherContext,
    /// The offspring per generation, at least 2. `None` means `4 + floor(3 ln n)`; a larger population smooths a multimodal landscape.
    pub population_size: Option<usize>,
    /// The initial step size in the units of the unit cube. `None` means 0.3.
    pub initial_sigma: Option<f64>,
    /// The initial mean, one coordinate in `[0, 1]` per parameter. `None` means a point drawn uniformly from the search seed.
    pub initial_mean: Option<Vec<f64>>,
}

impl CmaesOptions {
    /// Options with every setting at its default.
    #[must_use]
    pub const fn new(context: SearcherContext) -> Self {
        Self { context, population_size: None, initial_sigma: None, initial_mean: None }
    }

    /// The options with the given population size.
    #[must_use]
    pub const fn with_population_size(mut self, population_size: usize) -> Self {
        self.population_size = Some(population_size);
        self
    }

    /// The options with the given initial step size.
    #[must_use]
    pub const fn with_initial_sigma(mut self, initial_sigma: f64) -> Self {
        self.initial_sigma = Some(initial_sigma);
        self
    }

    /// The options with the given initial mean.
    #[must_use]
    pub fn with_initial_mean(mut self, initial_mean: Vec<f64>) -> Self {
        self.initial_mean = Some(initial_mean);
        self
    }
}

/// The strategy parameters that follow from the dimension and the population size.
#[derive(Debug, Clone, PartialEq)]
pub struct CmaesParameters {
    /// The offspring per generation.
    pub population_size: usize,
    /// The number of parents, `floor(population_size / 2)`.
    pub parents: usize,
    /// The log-rank recombination weights of the parents, positive, decreasing and summing to 1.
    pub weights: Vec<f64>,
    /// The variance effective selection mass, 1 over the sum of squared weights.
    pub effective_mass: f64,
    /// The learning rate of the step-size path.
    pub step_path_rate: f64,
    /// The damping of the step-size update.
    pub step_damping: f64,
    /// The learning rate of the covariance path.
    pub covariance_path_rate: f64,
    /// The learning rate of the rank-one covariance update.
    pub rank_one_rate: f64,
    /// The learning rate of the rank-mu covariance update.
    pub rank_mu_rate: f64,
    /// The expected length of a standard normal vector of this dimension.
    pub expected_norm: f64,
}

/// The state of the CMA-ES searcher: the distribution, its two evolution paths and the generation in progress.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CmaesState {
    /// The generator's words.
    pub rng: RngState,
    /// The number of completed generations.
    pub generation: u64,
    /// The distribution mean.
    pub mean: Vec<f64>,
    /// The step size.
    pub sigma: f64,
    /// The covariance matrix.
    pub covariance: Matrix,
    /// The evolution path of the step size.
    pub step_path: Vec<f64>,
    /// The evolution path of the covariance.
    pub covariance_path: Vec<f64>,
    /// The repaired unit-cube points of the current generation, issued in order from `issued`.
    pub plan: Vec<Vec<f64>>,
    /// The id of the first candidate of the current generation; ids continue consecutively.
    pub plan_start: u64,
    /// How many planned points have been asked for.
    pub issued: usize,
    /// The oriented objective of each planned point, `None` (written `null`) until told.
    pub objectives: Vec<Option<f64>>,
}

/// The strategy parameters of CMA-ES (Hansen 2016, equations 49 to 58) for a dimension and a population size.
///
/// # Errors
///
/// [`Error::Range`] when the dimension is zero or the population size is below two.
///
/// ```
/// use motes::search::searchers::cmaes::cmaes_parameters;
/// let parameters = cmaes_parameters(2, 6)?;
/// assert_eq!(parameters.parents, 3);
/// assert!((parameters.weights.iter().sum::<f64>() - 1.0).abs() < 1e-12);
/// assert!(cmaes_parameters(2, 1).is_err());
/// # Ok::<(), motes::Error>(())
/// ```
pub fn cmaes_parameters(dimension: usize, population_size: usize) -> Result<CmaesParameters> {
    if dimension < 1 {
        return Err(Error::Range("the dimension must be a positive integer".to_owned()));
    }
    if population_size < 2 {
        return Err(Error::Range(
            "the population size must be an integer of at least 2".to_owned(),
        ));
    }
    let n = js::usize_to_f64(dimension);
    let parents = population_size / 2;
    let half_rank = math::log((js::usize_to_f64(population_size) + 1.0) / TWO);
    let raw: Vec<f64> =
        (0..parents).map(|i| half_rank - math::log(js::usize_to_f64(i) + 1.0)).collect();
    let mut total = 0.0;
    for value in &raw {
        total += value;
    }
    let weights: Vec<f64> = raw.iter().map(|value| value / total).collect();
    let mut squares = 0.0;
    for weight in &weights {
        squares += times(*weight, *weight);
    }
    let effective_mass = 1.0 / squares;
    let step_path_rate = (effective_mass + TWO) / (n + effective_mass + STEP_PATH_SHIFT);
    let step_damping = 1.0
        + times(TWO, js::max(0.0, ((effective_mass - 1.0) / (n + 1.0)).sqrt() - 1.0))
        + step_path_rate;
    let covariance_path_rate = (COVARIANCE_PATH_BASE + effective_mass / n)
        / (n + COVARIANCE_PATH_BASE + times(TWO, effective_mass) / n);
    let rank_one_rate = TWO / (times(n + RANK_ONE_OFFSET, n + RANK_ONE_OFFSET) + effective_mass);
    let rank_mu_rate = js::min(
        1.0 - rank_one_rate,
        times(TWO, effective_mass - TWO + 1.0 / effective_mass)
            / (times(n + TWO, n + TWO) + effective_mass),
    );
    let expected_norm = times(
        n.sqrt(),
        1.0 - 1.0 / times(NORM_QUARTER, n) + 1.0 / times(times(NORM_TWENTY_FIRST, n), n),
    );
    Ok(CmaesParameters {
        population_size,
        parents,
        weights,
        effective_mass,
        step_path_rate,
        step_damping,
        covariance_path_rate,
        rank_one_rate,
        rank_mu_rate,
        expected_norm,
    })
}

/// Repairs a coordinate into `[0, 1]` by reflection: the line is folded at 0 and at 1, so a value just outside lands just inside, however far outside it is.
///
/// ```
/// use motes::search::searchers::cmaes::reflect_unit;
/// assert_eq!(reflect_unit(1.25), 0.75);
/// assert_eq!(reflect_unit(-0.25), 0.25);
/// ```
#[must_use]
pub fn reflect_unit(value: f64) -> f64 {
    let wrapped = value % 2.0;
    let positive = if wrapped < 0.0 { wrapped + 2.0 } else { wrapped };
    if positive > 1.0 { 2.0 - positive } else { positive }
}

/// The sampling distribution of a covariance matrix: its eigenvectors and the square roots of its eigenvalues, the latter floored.
#[derive(Debug, Clone)]
struct Axes {
    directions: Matrix,
    scales: Vec<f64>,
}

fn axes_of(covariance: &[Vec<f64>]) -> Result<Axes> {
    let eigen = symmetric_eigen(covariance)?;
    let largest = eigen.values.iter().copied().fold(f64::NEG_INFINITY, js::max);
    let floor = times(EIGENVALUE_FLOOR_RATIO, largest);
    Ok(Axes {
        directions: eigen.vectors,
        scales: eigen.values.iter().map(|value| js::max(*value, floor).sqrt()).collect(),
    })
}

impl Axes {
    /// The vector sum over j of `coordinates[j]` times direction j: the point with the given coordinates in the basis of the eigenvectors.
    fn combine(&self, coordinates: &[f64], dimension: usize) -> Vec<f64> {
        let mut result = vec![0.0; dimension];
        for (direction, factor) in self.directions.iter().zip(coordinates) {
            for (slot, component) in result.iter_mut().zip(direction) {
                *slot += times(*factor, *component);
            }
        }
        result
    }
}

/// The distribution one generation is drawn from.
struct Model<'a> {
    mean: &'a [f64],
    sigma: f64,
    axes: &'a Axes,
}

/// Draws one generation of unit-cube points: `x = mean + sigma B D z`, repaired by reflection.
fn sample(rng: &mut Rng, model: &Model<'_>, population_size: usize) -> Result<Vec<Vec<f64>>> {
    let dimension = model.mean.len();
    let mut points = Vec::with_capacity(population_size);
    for _ in 0..population_size {
        let mut z = Vec::with_capacity(dimension);
        for scale in model.axes.scales.iter().take(dimension) {
            z.push(times(*scale, gaussian(rng)?));
        }
        let step = model.axes.combine(&z, dimension);
        points.push(
            model
                .mean
                .iter()
                .zip(&step)
                .map(|(centre, offset)| reflect_unit(centre + times(model.sigma, *offset)))
                .collect(),
        );
    }
    Ok(points)
}

/// The learning rates of one covariance update: the weight kept, the rank-one rate and the rank-mu rate.
struct CovarianceRates {
    keep: f64,
    rank_one: f64,
    rank_mu: f64,
}

/// What a covariance update learns from: the covariance path, the parents' steps and their weights.
struct CovarianceInputs<'a> {
    path: &'a [f64],
    steps: &'a [Vec<f64>],
    weights: &'a [f64],
}

/// The covariance after one generation: the old matrix kept in part, plus the rank-one term of the path and the rank-mu term of the weighted parent steps.
fn updated_covariance(
    covariance: &[Vec<f64>],
    inputs: &CovarianceInputs<'_>,
    rates: &CovarianceRates,
) -> Result<Matrix> {
    let mut updated_rows: Matrix = Vec::with_capacity(covariance.len());
    for (i, row) in covariance.iter().enumerate() {
        let path_i = at(inputs.path, i)?;
        let mut updated = Vec::with_capacity(row.len());
        for (j, value) in row.iter().enumerate() {
            let path_j = at(inputs.path, j)?;
            let mut rank_mu = 0.0;
            for (weight, step) in inputs.weights.iter().zip(inputs.steps) {
                rank_mu += times(times(*weight, at(step, i)?), at(step, j)?);
            }
            updated.push(
                times(rates.keep, *value)
                    + times(times(rates.rank_one, path_i), path_j)
                    + times(rates.rank_mu, rank_mu),
            );
        }
        updated_rows.push(updated);
    }
    Ok(updated_rows)
}

/// CMA-ES for one objective on the unit cube.
///
/// Boundary handling is repair by reflection: a sampled coordinate outside `[0, 1]` is folded back into the cube (see [`reflect_unit`]), the folded point is what is evaluated, and the update uses the folded point's displacement from the mean, so the distribution adapts to the boundary. The covariance is decomposed by the Jacobi method of [`symmetric_eigen`] every generation; eigenvalues below 1e-14 times the largest are raised to that floor.
///
/// Objectives from replicates are averaged before the searcher sees them, so a noisy model works, though CMA-ES is then best given a larger population. It follows the [`Searcher`] constructor convention with [`CmaesOptions`] as its options and a [`CmaesState`] as its state.
///
/// ```
/// use motes::search::parameter::{ParameterSpace, ParameterSpec};
/// use motes::search::searcher::{Evaluation, Searcher, SearcherContext};
/// use motes::search::searchers::cmaes::{CmaesOptions, CmaesSearcher};
/// let space = ParameterSpace::new().with("x", ParameterSpec::real(-5.0, 5.0));
/// let context = SearcherContext { space, objective_count: 1, seed: 1 };
/// let mut searcher = CmaesSearcher::new(CmaesOptions::new(context))?;
/// let mut best = f64::INFINITY;
/// for _ in 0..30 {
///     let candidates = searcher.ask(8)?;
///     let results: Vec<Evaluation> = candidates
///         .into_iter()
///         .map(|candidate| {
///             let x = candidate.values.number("x")?;
///             best = best.min(x * x);
///             Ok(Evaluation { candidate, objectives: vec![x * x] })
///         })
///         .collect::<motes::Result<_>>()?;
///     searcher.tell(&results)?;
/// }
/// assert!(best < 1e-6);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone)]
pub struct CmaesSearcher {
    options: CmaesOptions,
    strategy: CmaesParameters,
    rng: Rng,
    generation: u64,
    mean: Vec<f64>,
    sigma: f64,
    covariance: Matrix,
    step_path: Vec<f64>,
    covariance_path: Vec<f64>,
    axes: Axes,
    plan: Vec<Vec<f64>>,
    plan_start: u64,
    issued: usize,
    objectives: Vec<Option<f64>>,
}

impl CmaesSearcher {
    /// A fresh searcher with its first generation planned.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the space is invalid, there is not exactly one objective, or an option is invalid (a population below two, a step size that is not positive and finite, an initial mean that is not one coordinate in `[0, 1]` per parameter).
    pub fn new(options: CmaesOptions) -> Result<Self> {
        let mut searcher = Self::blank(options)?;
        if searcher.options.initial_mean.is_none() {
            let dimension = searcher.mean.len();
            searcher.mean = (0..dimension).map(|_| searcher.rng.next_float()).collect();
        }
        searcher.plan = sample(
            &mut searcher.rng,
            &Model { mean: &searcher.mean, sigma: searcher.sigma, axes: &searcher.axes },
            searcher.strategy.population_size,
        )?;
        searcher.objectives = vec![None; searcher.plan.len()];
        Ok(searcher)
    }

    /// A searcher continuing from a value of [`Searcher::state`].
    ///
    /// # Errors
    ///
    /// As [`CmaesSearcher::new`], and [`Error::Range`] when `state` is not a [`CmaesState`] that fits the space and the population size.
    pub fn from_state(options: CmaesOptions, state: &Value) -> Result<Self> {
        let mut searcher = Self::blank(options)?;
        let saved: CmaesState = restore(state, "the CMA-ES state")?;
        let dimension = searcher.mean.len();
        let population = searcher.strategy.population_size;
        let vector_fits = |vector: &[f64]| vector.len() == dimension;
        if !vector_fits(&saved.mean)
            || !vector_fits(&saved.step_path)
            || !vector_fits(&saved.covariance_path)
            || saved.covariance.len() != dimension
            || saved.covariance.iter().any(|row| row.len() != dimension)
            || saved.plan.iter().any(|point| point.len() != dimension)
        {
            return Err(Error::Range(
                "the restored distribution does not fit the space".to_owned(),
            ));
        }
        if saved.plan.len() != population
            || saved.objectives.len() != population
            || saved.issued > population
        {
            return Err(Error::Range(
                "the restored generation does not fit the population size".to_owned(),
            ));
        }
        if !saved.sigma.is_finite() {
            return Err(Error::Range("the restored step size must be finite".to_owned()));
        }
        searcher.rng = restore_rng(saved.rng, "rng")?;
        searcher.generation = saved.generation;
        searcher.mean = saved.mean;
        searcher.sigma = saved.sigma;
        searcher.axes = axes_of(&saved.covariance)?;
        searcher.covariance = saved.covariance;
        searcher.step_path = saved.step_path;
        searcher.covariance_path = saved.covariance_path;
        searcher.plan = saved.plan;
        searcher.plan_start = saved.plan_start;
        searcher.issued = saved.issued;
        searcher.objectives = saved.objectives;
        Ok(searcher)
    }

    /// The searcher before its first generation is drawn, with its generator at the start of its stream.
    fn blank(options: CmaesOptions) -> Result<Self> {
        validate_space(&options.context.space)?;
        if options.context.objective_count != 1 {
            return Err(Error::Range("CMA-ES optimises one objective".to_owned()));
        }
        let dimension = options.context.space.len();
        let population_size = if let Some(size) = options.population_size {
            size
        } else {
            let extra =
                times(DEFAULT_POPULATION_LOG_FACTOR, math::log(js::usize_to_f64(dimension)));
            js::exact_usize(DEFAULT_POPULATION_BASE + extra.floor()).ok_or_else(|| {
                Error::Range("the default population size is not a count".to_owned())
            })?
        };
        let strategy = cmaes_parameters(dimension, population_size)?;
        let initial_sigma = options.initial_sigma.unwrap_or(DEFAULT_SIGMA);
        if !(initial_sigma > 0.0 && initial_sigma.is_finite()) {
            return Err(Error::Range("the initial step size must be positive".to_owned()));
        }
        let mean = match &options.initial_mean {
            Some(mean) => {
                if mean.len() != dimension || mean.iter().any(|value| !(0.0..=1.0).contains(value))
                {
                    return Err(Error::Range(
                        "the initial mean needs one coordinate in [0, 1] per parameter".to_owned(),
                    ));
                }
                mean.clone()
            }
            None => vec![0.0; dimension],
        };
        let covariance = identity(dimension);
        let axes = axes_of(&covariance)?;
        let rng = Rng::new(mix_seed(options.context.seed, SEARCHER_STREAM));
        Ok(Self {
            options,
            strategy,
            rng,
            generation: 0,
            mean,
            sigma: initial_sigma,
            covariance,
            step_path: vec![0.0; dimension],
            covariance_path: vec![0.0; dimension],
            axes,
            plan: Vec::new(),
            plan_start: 0,
            issued: 0,
            objectives: Vec::new(),
        })
    }

    /// The recombination, path and covariance updates of one finished generation, then the next generation's plan.
    fn advance(&mut self, values: &[f64]) -> Result<()> {
        let dimension = self.mean.len();
        let strategy = &self.strategy;
        let mut ranking: Vec<(usize, f64)> = values.iter().copied().enumerate().collect();
        // The reference orders by the difference of the values, then by index: a NaN difference (equal infinities, NaN values) falls back to the index.
        ranking.sort_by(|(a, value_a), (b, value_b)| {
            let difference = value_a - value_b;
            let order = if difference > 0.0 {
                Ordering::Greater
            } else if difference < 0.0 {
                Ordering::Less
            } else {
                Ordering::Equal
            };
            order.then(a.cmp(b))
        });
        let mut steps: Vec<Vec<f64>> = Vec::with_capacity(strategy.parents);
        for (index, _) in ranking.iter().take(strategy.parents) {
            let point =
                self.plan.get(*index).ok_or_else(|| Error::Range("no such point".to_owned()))?;
            steps.push(
                point.iter().zip(&self.mean).map(|(x, centre)| (x - centre) / self.sigma).collect(),
            );
        }
        let mut mean_step = vec![0.0; dimension];
        for (weight, step) in strategy.weights.iter().zip(&steps) {
            for (slot, component) in mean_step.iter_mut().zip(step) {
                *slot += times(*weight, *component);
            }
        }
        let step_path_rate = strategy.step_path_rate;
        let covariance_path_rate = strategy.covariance_path_rate;
        let rank_one_rate = strategy.rank_one_rate;
        let rank_mu_rate = strategy.rank_mu_rate;
        let mut whitened = Vec::with_capacity(dimension);
        for (direction, scale) in self.axes.directions.iter().zip(&self.axes.scales) {
            whitened.push(dot(direction, &mean_step)? / scale);
        }
        let inverse_root = self.axes.combine(&whitened, dimension);
        let step_gain =
            times(times(step_path_rate, TWO - step_path_rate), strategy.effective_mass).sqrt();
        self.step_path = self
            .step_path
            .iter()
            .zip(&inverse_root)
            .map(|(value, root)| times(1.0 - step_path_rate, *value) + times(step_gain, *root))
            .collect();
        let step_path_length = dot(&self.step_path, &self.step_path)?.sqrt();
        let exponent = i32::try_from(2 * (self.generation + 1))
            .map_err(|_| Error::Range("too many generations".to_owned()))?;
        let decay = (1.0 - math::pow_int(1.0 - step_path_rate, exponent)).sqrt();
        let stalled = step_path_length / decay / strategy.expected_norm
            >= STALL_BASE + TWO / (js::usize_to_f64(dimension) + 1.0);
        let path_gain = if stalled {
            0.0
        } else {
            times(times(covariance_path_rate, TWO - covariance_path_rate), strategy.effective_mass)
                .sqrt()
        };
        self.covariance_path = self
            .covariance_path
            .iter()
            .zip(&mean_step)
            .map(|(value, step)| {
                times(1.0 - covariance_path_rate, *value) + times(path_gain, *step)
            })
            .collect();
        let stall_correction =
            if stalled { times(covariance_path_rate, TWO - covariance_path_rate) } else { 0.0 };
        let keep = 1.0 + times(rank_one_rate, stall_correction) - rank_one_rate - rank_mu_rate;
        let rates = CovarianceRates { keep, rank_one: rank_one_rate, rank_mu: rank_mu_rate };
        let covariance = updated_covariance(
            &self.covariance,
            &CovarianceInputs {
                path: &self.covariance_path,
                steps: &steps,
                weights: &strategy.weights,
            },
            &rates,
        )?;
        self.covariance = covariance;
        for (centre, step) in self.mean.iter_mut().zip(&mean_step) {
            *centre += times(self.sigma, *step);
        }
        self.sigma *= math::exp(times(
            step_path_rate / strategy.step_damping,
            step_path_length / strategy.expected_norm - 1.0,
        ));
        self.generation += 1;
        self.axes = axes_of(&self.covariance)?;
        self.plan_start += u64::try_from(self.strategy.population_size)
            .map_err(|_| Error::Range("the population is too large to number".to_owned()))?;
        self.issued = 0;
        self.plan = sample(
            &mut self.rng,
            &Model { mean: &self.mean, sigma: self.sigma, axes: &self.axes },
            self.strategy.population_size,
        )?;
        self.objectives = vec![None; self.plan.len()];
        Ok(())
    }
}

impl Searcher for CmaesSearcher {
    fn name(&self) -> &'static str {
        "cmaes"
    }

    fn ask(&mut self, count: usize) -> Result<Vec<Candidate>> {
        let batch = count.min(self.strategy.population_size.saturating_sub(self.issued));
        let mut candidates = Vec::with_capacity(batch);
        for offset in 0..batch {
            let point = self.plan.get(self.issued + offset).ok_or_else(|| {
                Error::Range("the plan is shorter than the population".to_owned())
            })?;
            let id = self.plan_start
                + u64::try_from(self.issued + offset)
                    .map_err(|_| Error::Range("the plan is too long to number".to_owned()))?;
            candidates
                .push(Candidate { id, values: decode_unit(&self.options.context.space, point)? });
        }
        self.issued += batch;
        Ok(candidates)
    }

    fn tell(&mut self, results: &[Evaluation]) -> Result<()> {
        for result in results {
            let pending = result
                .candidate
                .id
                .checked_sub(self.plan_start)
                .and_then(|offset| usize::try_from(offset).ok())
                .filter(|index| *index < self.issued);
            let Some(index) = pending else {
                return Err(Error::Range(format!(
                    "candidate {} is not pending",
                    result.candidate.id
                )));
            };
            let slot = self.objectives.get_mut(index).ok_or_else(|| {
                Error::Range(format!("candidate {} is not pending", result.candidate.id))
            })?;
            if slot.is_some() {
                return Err(Error::Range(format!(
                    "candidate {} was already told",
                    result.candidate.id
                )));
            }
            let [objective] = result.objectives.as_slice() else {
                return Err(Error::Range("CMA-ES optimises one objective".to_owned()));
            };
            *slot = Some(*objective);
        }
        let told: Vec<f64> = self.objectives.iter().flatten().copied().collect();
        if told.len() == self.strategy.population_size {
            self.advance(&told)?;
        }
        Ok(())
    }

    fn state(&self) -> Value {
        serde_json::json!({
            "rng": self.rng.state(),
            "generation": self.generation,
            "mean": self.mean,
            "sigma": self.sigma,
            "covariance": self.covariance,
            "stepPath": self.step_path,
            "covariancePath": self.covariance_path,
            "plan": self.plan,
            "planStart": self.plan_start,
            "issued": self.issued,
            "objectives": self.objectives,
        })
    }
}
