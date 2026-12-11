//! A Gaussian process surrogate with a Matern 5/2 kernel, and the expected improvement acquisition.
//!
//! The kernel has one length scale per input dimension (automatic relevance determination), a signal variance and an independent Gaussian observation noise. Hyperparameters are chosen by maximising the log marginal likelihood with a deterministic search that uses no random numbers. The normal density and distribution function are built from [`math::exp`], so every result is identical on every platform.

use crate::error::{Error, Result};
use crate::js;
use crate::math;
use crate::search::linear_algebra::{
    Matrix, at, cholesky_with_jitter, dot, log_determinant, solve_cholesky, solve_lower, times,
};
use core::f64::consts::{PI, SQRT_2};
use serde::{Deserialize, Serialize};

/// Twice the smoothness of the Matern 5/2 kernel `k(r) = (1 + sqrt(2 nu) r + 2 nu r^2 / 3) exp(-sqrt(2 nu) r)` with nu = 5/2, for the scaled distance r.
const MATERN_TWICE_NU: f64 = 5.0;
/// The denominator of the quadratic term of the Matern 5/2 kernel.
const MATERN_QUADRATIC_DENOMINATOR: f64 = 3.0;
const TWO_PI: f64 = 2.0 * PI;
const TWO: f64 = 2.0;
/// Below this argument (of erf, after scaling by the square root of two) the Taylor series is used; above it the continued fraction of erfc.
const ERF_SERIES_LIMIT: f64 = 2.0;
/// The terms of the erf Taylor series; at the limit above the terms have decayed far below rounding well before this many.
const ERF_SERIES_TERMS: u32 = 60;
/// The depth of the continued fraction of erfc, which converges fast for arguments beyond the series limit.
const ERFC_FRACTION_DEPTH: u32 = 60;

/// The smallest and largest value of one hyperparameter, in the units of the standardised targets: bounds that keep the hyperparameter search in a numerically sane region.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    /// The smallest value.
    pub min: f64,
    /// The largest value.
    pub max: f64,
}

/// The bounds of every length scale.
pub const LENGTH_SCALE_BOUNDS: Bounds = Bounds { min: 0.02, max: 10.0 };
/// The bounds of the signal variance.
pub const SIGNAL_VARIANCE_BOUNDS: Bounds = Bounds { min: 0.01, max: 100.0 };
/// The bounds of the noise variance.
pub const NOISE_VARIANCE_BOUNDS: Bounds = Bounds { min: 1e-8, max: 1.0 };

/// The first step of the coordinate search, in natural-log units of the hyperparameter.
const COORDINATE_COARSE_STEP: f64 = 2.0;
/// How many step sizes the coordinate search uses, each half the last.
const COORDINATE_LEVELS: i32 = 5;
/// At each step size the sweeps repeat while any hyperparameter improved, at most this many times, so a hyperparameter can travel far from the start.
const MAX_SWEEPS_PER_STEP: usize = 12;
/// The common length scales tried, with unit signal variance and a small noise variance, to choose the start of the coordinate search when there is no earlier fit.
const START_LENGTH_SCALES: [f64; 4] = [0.1, 0.3, 1.0, 3.0];
/// The noise variance of the grid start.
const START_NOISE_VARIANCE: f64 = 1e-4;

/// The hyperparameters of a Gaussian process with an automatic relevance determination Matern 5/2 kernel and independent Gaussian observation noise.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Hyperparameters {
    /// One length scale per input dimension: the larger, the less the output depends on that input.
    pub length_scales: Vec<f64>,
    /// The prior variance of the function.
    pub signal_variance: f64,
    /// The variance of the observation noise, added to the diagonal of the covariance of the observations.
    pub noise_variance: f64,
}

/// The posterior of the latent function at a point.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Prediction {
    /// The posterior mean.
    pub mean: f64,
    /// The posterior variance of the function, which excludes observation noise and is never negative.
    pub variance: f64,
}

/// A Gaussian process posterior fitted to observations.
///
/// ```
/// use motes::search::gaussian_process::{GaussianProcess, Hyperparameters};
/// let hyperparameters =
///     Hyperparameters { length_scales: vec![0.3], signal_variance: 1.0, noise_variance: 1e-10 };
/// let process =
///     GaussianProcess::fit(&[vec![0.0], vec![0.5], vec![1.0]], &[0.0, 1.0, 0.0], &hyperparameters)?;
/// let at_data = process.predict(&[0.5])?;
/// assert!((at_data.mean - 1.0).abs() < 1e-5 && at_data.variance < 1e-6);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone, PartialEq)]
pub struct GaussianProcess {
    points: Vec<Vec<f64>>,
    hyperparameters: Hyperparameters,
    factor: Matrix,
    weights: Vec<f64>,
    /// The log marginal likelihood of the targets under these hyperparameters.
    pub log_marginal_likelihood: f64,
    /// The diagonal jitter that was added to factorise the covariance; zero unless rounding cost it definiteness.
    pub jitter: f64,
}

/// The Matern 5/2 covariance with one length scale per dimension.
///
/// Only the length scales and the signal variance of `hyperparameters` are used. Returns the covariance of the function values at `a` and `b`.
///
/// # Errors
///
/// [`Error::Range`] when `a`, `b` and the length scales differ in length.
///
/// ```
/// use motes::search::gaussian_process::{Hyperparameters, matern52};
/// let unit = Hyperparameters { length_scales: vec![1.0], signal_variance: 2.0, noise_variance: 0.0 };
/// assert_eq!(matern52(&[0.0], &[0.0], &unit)?, 2.0);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn matern52(a: &[f64], b: &[f64], hyperparameters: &Hyperparameters) -> Result<f64> {
    if a.len() != b.len() || a.len() != hyperparameters.length_scales.len() {
        return Err(Error::Range(
            "the inputs and the length scales must have one length".to_owned(),
        ));
    }
    let mut squares = 0.0;
    for ((x, y), scale) in a.iter().zip(b).zip(&hyperparameters.length_scales) {
        let scaled = (x - y) / scale;
        squares += times(scaled, scaled);
    }
    let radius = times(MATERN_TWICE_NU.sqrt(), squares.sqrt());
    let quadratic = times(MATERN_TWICE_NU / MATERN_QUADRATIC_DENOMINATOR, squares);
    let shape = 1.0 + radius + quadratic;
    Ok(times(hyperparameters.signal_variance, shape) * math::exp(-radius))
}

impl GaussianProcess {
    /// Fits a zero-mean Gaussian process to observations.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when there are no inputs, the inputs and targets disagree in number or dimension, or the covariance is not positive definite even with jitter.
    pub fn fit(
        points: &[Vec<f64>],
        targets: &[f64],
        hyperparameters: &Hyperparameters,
    ) -> Result<Self> {
        if points.is_empty() || points.len() != targets.len() {
            return Err(Error::Range(
                "a Gaussian process needs one target per input and at least one input".to_owned(),
            ));
        }
        let mut covariance: Matrix = Vec::with_capacity(points.len());
        for (i, row) in points.iter().enumerate() {
            let mut covariance_row = Vec::with_capacity(points.len());
            for (j, other) in points.iter().enumerate() {
                let noise = if i == j { hyperparameters.noise_variance } else { 0.0 };
                covariance_row.push(matern52(row, other, hyperparameters)? + noise);
            }
            covariance.push(covariance_row);
        }
        let jittered = cholesky_with_jitter(&covariance)?;
        let weights = solve_cholesky(&jittered.factor, targets)?;
        let log_marginal_likelihood = -(dot(targets, &weights)?
            + log_determinant(&jittered.factor)?
            + times(js::usize_to_f64(points.len()), math::log(TWO_PI)))
            / TWO;
        Ok(Self {
            points: points.to_vec(),
            hyperparameters: hyperparameters.clone(),
            factor: jittered.factor,
            weights,
            log_marginal_likelihood,
            jitter: jittered.jitter,
        })
    }

    /// The posterior of the latent function at a point.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the point is not of the training dimension.
    pub fn predict(&self, point: &[f64]) -> Result<Prediction> {
        let cross = self
            .points
            .iter()
            .map(|row| matern52(point, row, &self.hyperparameters))
            .collect::<Result<Vec<f64>>>()?;
        let reduced = solve_lower(&self.factor, &cross)?;
        Ok(Prediction {
            mean: dot(&cross, &self.weights)?,
            variance: js::max(0.0, self.hyperparameters.signal_variance - dot(&reduced, &reduced)?),
        })
    }
}

/// The log marginal likelihood under hyperparameters, or negative infinity when the covariance cannot be factorised, so the search treats such a region as hopeless. The inputs have been validated by the caller, so factorisation is the only way a fit fails.
fn score_of(points: &[Vec<f64>], targets: &[f64], hyperparameters: &Hyperparameters) -> f64 {
    GaussianProcess::fit(points, targets, hyperparameters)
        .map_or(f64::NEG_INFINITY, |process| process.log_marginal_likelihood)
}

fn clamp_log(value: f64, bounds: Bounds) -> f64 {
    js::min(math::log(bounds.max), js::max(math::log(bounds.min), value))
}

/// The hyperparameters as natural logarithms: length scales, then signal variance, then noise variance.
fn to_logs(hyperparameters: &Hyperparameters) -> Vec<f64> {
    let mut logs: Vec<f64> = hyperparameters.length_scales.iter().map(|v| math::log(*v)).collect();
    logs.push(math::log(hyperparameters.signal_variance));
    logs.push(math::log(hyperparameters.noise_variance));
    logs
}

fn from_logs(logs: &[f64], dimension: usize) -> Result<Hyperparameters> {
    Ok(Hyperparameters {
        length_scales: logs.iter().take(dimension).map(|v| math::exp(*v)).collect(),
        signal_variance: math::exp(at(logs, dimension)?),
        noise_variance: math::exp(at(logs, dimension + 1)?),
    })
}

const fn bounds_of(index: usize, dimension: usize) -> Bounds {
    if index < dimension {
        LENGTH_SCALE_BOUNDS
    } else if index == dimension {
        SIGNAL_VARIANCE_BOUNDS
    } else {
        NOISE_VARIANCE_BOUNDS
    }
}

/// The coordinate search in progress: the log hyperparameters and the log marginal likelihood they score.
struct CoordinateSearch {
    logs: Vec<f64>,
    score: f64,
}

/// The data of the fit, shared by every move of the coordinate search.
struct FitData<'a> {
    points: &'a [Vec<f64>],
    targets: &'a [f64],
    dimension: usize,
}

/// Tries moving one log hyperparameter down and up by a step and returns the search after the better move when it raises the likelihood, else the search unchanged.
fn move_coordinate(
    search: &CoordinateSearch,
    data: &FitData<'_>,
    index: usize,
    step: f64,
) -> Result<CoordinateSearch> {
    let original = at(&search.logs, index)?;
    let mut result = CoordinateSearch { logs: search.logs.clone(), score: search.score };
    for direction in [-1.0, 1.0] {
        let moved = clamp_log(original + times(direction, step), bounds_of(index, data.dimension));
        let logs: Vec<f64> = search
            .logs
            .iter()
            .enumerate()
            .map(|(i, value)| if i == index { moved } else { *value })
            .collect();
        let score = score_of(data.points, data.targets, &from_logs(&logs, data.dimension)?);
        if score > result.score {
            result = CoordinateSearch { logs, score };
        }
    }
    Ok(result)
}

/// Chooses hyperparameters by maximising the log marginal likelihood with a deterministic search.
///
/// With no starting point, the best of a small grid of common length scales is the start. Then coordinate search runs at steps of 2, 1, 0.5, 0.25 and 0.125 natural-log units, each step size sweeping the hyperparameters in order (length scales, signal variance, noise variance), trying every one up and down and keeping the better move when it improves the likelihood, until a sweep improves nothing or twelve sweeps have run, with every hyperparameter held within [`LENGTH_SCALE_BOUNDS`], [`SIGNAL_VARIANCE_BOUNDS`] and [`NOISE_VARIANCE_BOUNDS`]. It uses no random numbers.
///
/// `targets` are expected standardised to about zero mean and unit variance, and `start` is the hyperparameters of an earlier fit to continue from.
///
/// # Errors
///
/// [`Error::Range`] when there are no inputs, the inputs differ in dimension or the targets differ in number.
///
/// ```
/// use motes::search::gaussian_process::fit_hyperparameters;
/// let points: Vec<Vec<f64>> = (0..6).map(|i| vec![f64::from(i) / 5.0]).collect();
/// let targets = [0.0, 0.5, 1.0, 0.5, 0.0, -0.5];
/// let fitted = fit_hyperparameters(&points, &targets, None)?;
/// assert_eq!(fitted, fit_hyperparameters(&points, &targets, None)?);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn fit_hyperparameters(
    points: &[Vec<f64>],
    targets: &[f64],
    start: Option<&Hyperparameters>,
) -> Result<Hyperparameters> {
    let dimension = points.first().map_or(0, Vec::len);
    if points.is_empty()
        || points.len() != targets.len()
        || points.iter().any(|p| p.len() != dimension)
    {
        return Err(Error::Range(
            "hyperparameters need one target per input and inputs of one length".to_owned(),
        ));
    }
    let grid: Vec<Hyperparameters> = START_LENGTH_SCALES
        .iter()
        .map(|scale| Hyperparameters {
            length_scales: vec![*scale; dimension],
            signal_variance: 1.0,
            noise_variance: START_NOISE_VARIANCE,
        })
        .collect();
    let first = grid.first().ok_or_else(|| Error::Range("the start grid is empty".to_owned()))?;
    let mut best = start.unwrap_or(first);
    let mut best_score = score_of(points, targets, best);
    if start.is_none() {
        for candidate in &grid {
            let score = score_of(points, targets, candidate);
            if score > best_score {
                best = candidate;
                best_score = score;
            }
        }
    }
    let data = FitData { points, targets, dimension };
    let mut search = CoordinateSearch { logs: to_logs(best), score: best_score };
    for level in 0..COORDINATE_LEVELS {
        let step = COORDINATE_COARSE_STEP / math::pow_int(2.0, level);
        let mut improved = true;
        let mut sweep = 0;
        while improved && sweep < MAX_SWEEPS_PER_STEP {
            let before = search.score;
            for index in 0..search.logs.len() {
                search = move_coordinate(&search, &data, index, step)?;
            }
            improved = search.score > before;
            sweep += 1;
        }
    }
    from_logs(&search.logs, dimension)
}

/// The standard normal density.
///
/// ```
/// let peak = motes::search::gaussian_process::normal_pdf(0.0);
/// assert!((peak - 0.398_942_280_401_432_7).abs() < 1e-15);
/// ```
#[must_use]
pub fn normal_pdf(z: f64) -> f64 {
    math::exp(-times(z, z) / TWO) / TWO_PI.sqrt()
}

/// `erf(x)` for x in `[0, ERF_SERIES_LIMIT]` by its Taylor series.
fn erf_series(x: f64) -> f64 {
    let mut term = x;
    let mut sum = x;
    for n in 1..ERF_SERIES_TERMS {
        term *= (-x * x) / f64::from(n);
        sum += term / f64::from(2 * n + 1);
    }
    (TWO / PI.sqrt()) * sum
}

/// `erfc(x)` for x of at least `ERF_SERIES_LIMIT` by the continued fraction `x + (1/2)/(x + 1/(x + (3/2)/(x + ...)))`.
fn erfc_fraction(x: f64) -> f64 {
    let mut tail = x;
    for k in (1..=ERFC_FRACTION_DEPTH).rev() {
        tail = x + f64::from(k) / TWO / tail;
    }
    math::exp(-x * x) / (PI.sqrt() * tail)
}

/// The standard normal cumulative distribution function, accurate to a relative error of about 1e-13 in both tails.
///
/// ```
/// use motes::search::gaussian_process::normal_cdf;
/// assert_eq!(normal_cdf(0.0), 0.5);
/// assert!((normal_cdf(1.96) - 0.975_002_104_851_779_5).abs() < 1e-12);
/// ```
#[must_use]
pub fn normal_cdf(z: f64) -> f64 {
    let scaled = z.abs() / SQRT_2;
    let complement =
        if scaled < ERF_SERIES_LIMIT { 1.0 - erf_series(scaled) } else { erfc_fraction(scaled) };
    if z < 0.0 { complement / TWO } else { 1.0 - complement / TWO }
}

/// The expected improvement of a point below the best value so far, for minimisation.
///
/// Returns the expected amount by which the function at the point falls below `best`, never negative.
///
/// ```
/// use motes::search::gaussian_process::{Prediction, expected_improvement};
/// let at_best = expected_improvement(Prediction { mean: 0.0, variance: 1.0 }, 0.0);
/// assert!((at_best - 0.398_942_280_401_432_7).abs() < 1e-12);
/// ```
#[must_use]
pub fn expected_improvement(prediction: Prediction, best: f64) -> f64 {
    let deviation = prediction.variance.sqrt();
    let gain = best - prediction.mean;
    if deviation == 0.0 {
        return js::max(0.0, gain);
    }
    let z = gain / deviation;
    js::max(0.0, times(gain, normal_cdf(z)) + times(deviation, normal_pdf(z)))
}
