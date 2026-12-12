//! Variance-based sensitivity: Sobol first-order and total-effect indices by the Saltelli scheme, with bootstrap confidence intervals.
//!
//! An analysis costs `samples * (dimension + 2)` evaluations in all.

use crate::error::{Error, Result};
use crate::js;
use crate::rng::Rng;
use crate::search::linear_algebra::{at, times};
use crate::search::replicates::mean;
use crate::search::searchers::sobol::{SOBOL_MAX_DIMENSIONS, SobolSequence};
use crate::search::seeds::{SEARCHER_STREAM, mix_seed};

/// Separate streams for the Sobol design's digital shifts and the bootstrap, so neither disturbs the other and neither repeats a search's draws.
const DESIGN_STREAM_TAG: u32 = 0x5342_5f44;
const BOOTSTRAP_STREAM_TAG: u32 = 0x5342_5f42;
const DESIGN_STREAM: u32 = SEARCHER_STREAM ^ DESIGN_STREAM_TAG;
const BOOTSTRAP_STREAM: u32 = SEARCHER_STREAM ^ BOOTSTRAP_STREAM_TAG;
/// The tails left outside the 95% bootstrap interval.
const LOWER_QUANTILE: f64 = 0.025;
const UPPER_QUANTILE: f64 = 0.975;
/// The bootstrap resamples drawn when `resamples` is not given.
pub const DEFAULT_RESAMPLES: usize = 200;

/// What shapes a Sobol sensitivity analysis.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SobolIndicesOptions {
    /// The number of parameters; at most half of [`SOBOL_MAX_DIMENSIONS`], since the two sample matrices come from one sequence of twice the dimension.
    pub dimension: usize,
    /// The rows N of each sample matrix, at least 2. The model is evaluated `N * (dimension + 2)` times; a power of two keeps the Sobol sequence balanced.
    pub samples: usize,
    /// The seed of the design and the bootstrap.
    pub seed: u32,
    /// The bootstrap resamples behind the confidence intervals, at least 2. `None` means [`DEFAULT_RESAMPLES`].
    pub resamples: Option<usize>,
}

/// The sample matrices of the Saltelli scheme: A and B are independent samples of the unit cube and `ab[i]` is A with its column i taken from B.
#[derive(Debug, Clone, PartialEq)]
pub struct SobolDesign {
    /// The matrix A.
    pub a: Vec<Vec<f64>>,
    /// The matrix B.
    pub b: Vec<Vec<f64>>,
    /// The matrices `AB_i`, one per parameter.
    pub ab: Vec<Vec<Vec<f64>>>,
}

/// The model outputs at the rows of a [`SobolDesign`].
#[derive(Debug, Clone, PartialEq)]
pub struct SobolOutputs {
    /// The outputs at the rows of A.
    pub a: Vec<f64>,
    /// The outputs at the rows of B.
    pub b: Vec<f64>,
    /// `ab[i][j]` is the output at row j of `design.ab[i]`.
    pub ab: Vec<Vec<f64>>,
}

/// An index with its 95% bootstrap percentile interval.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct IndexEstimate {
    /// The point estimate.
    pub value: f64,
    /// The 2.5% to 97.5% percentile range of the bootstrap estimates.
    pub interval: [f64; 2],
}

/// The variance-based indices of every parameter.
#[derive(Debug, Clone, PartialEq)]
pub struct SobolIndices {
    /// The share of the output variance that the parameter alone explains.
    pub first_order: Vec<IndexEstimate>,
    /// The share of the output variance that involves the parameter, alone or in interaction.
    pub total: Vec<IndexEstimate>,
    /// The variance of the output over the A and B samples together.
    pub variance: f64,
}

fn check_options(options: &SobolIndicesOptions) -> Result<()> {
    if options.dimension < 1 || 2 * options.dimension > SOBOL_MAX_DIMENSIONS {
        return Err(Error::Range(format!(
            "the dimension must be an integer in [1, {}]",
            SOBOL_MAX_DIMENSIONS / 2
        )));
    }
    if options.samples < 2 {
        return Err(Error::Range("at least two samples are needed".to_owned()));
    }
    if options.resamples.is_some_and(|resamples| resamples < 2) {
        return Err(Error::Range("at least two bootstrap resamples are needed".to_owned()));
    }
    Ok(())
}

/// Builds the sample matrices of the Saltelli scheme from a scrambled Sobol sequence of twice the dimension: the first half of each point is a row of A and the second half the matching row of B.
///
/// # Errors
///
/// [`Error::Range`] when an option is out of range.
///
/// ```
/// use motes::search::sensitivity::sobol_indices::{SobolIndicesOptions, sobol_design};
/// let options = SobolIndicesOptions { dimension: 2, samples: 8, seed: 1, resamples: None };
/// let design = sobol_design(&options)?;
/// assert_eq!((design.a.len(), design.b.len(), design.ab.len()), (8, 8, 2));
/// # Ok::<(), motes::Error>(())
/// ```
pub fn sobol_design(options: &SobolIndicesOptions) -> Result<SobolDesign> {
    check_options(options)?;
    let mut rng = Rng::new(mix_seed(options.seed, DESIGN_STREAM));
    let width = 2 * options.dimension;
    let shifts: Vec<u32> = (0..width).map(|_| rng.next_u32()).collect();
    let mut sequence = SobolSequence::new(width, Some(shifts))?;
    let mut a = Vec::with_capacity(options.samples);
    let mut b = Vec::with_capacity(options.samples);
    for _ in 0..options.samples {
        let row = sequence.next_point()?;
        let (first, second) = row.split_at(options.dimension);
        a.push(first.to_vec());
        b.push(second.to_vec());
    }
    let ab = (0..options.dimension)
        .map(|i| {
            a.iter()
                .zip(&b)
                .map(|(a_row, b_row)| {
                    a_row
                        .iter()
                        .zip(b_row)
                        .enumerate()
                        .map(|(k, (from_a, from_b))| if k == i { *from_b } else { *from_a })
                        .collect()
                })
                .collect()
        })
        .collect();
    Ok(SobolDesign { a, b, ab })
}

/// The point estimates of the first-order and total indices.
struct Estimate {
    first: Vec<f64>,
    total: Vec<f64>,
    variance: f64,
}

/// The point estimates over the rows `rows`, which may repeat, for a bootstrap resample.
fn estimate(outputs: &SobolOutputs, rows: &[usize]) -> Result<Estimate> {
    let fa = rows.iter().map(|row| at(&outputs.a, *row)).collect::<Result<Vec<f64>>>()?;
    let fb = rows.iter().map(|row| at(&outputs.b, *row)).collect::<Result<Vec<f64>>>()?;
    let both: Vec<f64> = fa.iter().chain(&fb).copied().collect();
    let centre = mean(&both)?;
    let deviations: Vec<f64> =
        both.iter().map(|value| times(value - centre, value - centre)).collect();
    let variance = mean(&deviations)?;
    let mut first = Vec::with_capacity(outputs.ab.len());
    let mut total = Vec::with_capacity(outputs.ab.len());
    for column in &outputs.ab {
        let mut products = Vec::with_capacity(rows.len());
        let mut squares = Vec::with_capacity(rows.len());
        for ((row, from_a), from_b) in rows.iter().zip(&fa).zip(&fb) {
            let shifted = at(column, *row)?;
            products.push(times(*from_b, shifted - from_a));
            squares.push(times(from_a - shifted, from_a - shifted));
        }
        first.push(mean(&products)? / variance);
        total.push(mean(&squares)? / times(2.0, variance));
    }
    Ok(Estimate { first, total, variance })
}

/// The q-quantile of sorted values by linear interpolation between neighbours.
fn quantile(sorted: &[f64], q: f64) -> Result<f64> {
    let position = times(q, js::usize_to_f64(sorted.len()) - 1.0);
    let lower = position.floor();
    let upper = position.ceil();
    let index = |value: f64| {
        js::exact_usize(value)
            .ok_or_else(|| Error::Range("a quantile position is not an index".to_owned()))
    };
    let low = at(sorted, index(lower)?)?;
    let high = at(sorted, index(upper)?)?;
    Ok(low + times(position - lower, high - low))
}

/// Estimates the first-order and total-effect Sobol indices from the outputs at a design, with bootstrap confidence intervals.
///
/// The first-order index is the Saltelli (2010) estimator `mean(f(B) (f(AB_i) - f(A))) / Var` and the total-effect index is the Jansen estimator `mean((f(A) - f(AB_i))^2) / (2 Var)`, where Var is the variance of the outputs over A and B together. The bootstrap redraws the N rows with replacement (using the seeded generator) and recomputes both from the outputs already in hand, so it costs no further evaluations; the interval is the 2.5% to 97.5% percentile range of the resampled indices.
///
/// # Errors
///
/// [`Error::Range`] when an option is out of range, the outputs do not match the options or the output variance is zero.
///
/// ```
/// use motes::search::sensitivity::sobol_indices::{SobolIndicesOptions, SobolOutputs, sobol_indices};
/// let options = SobolIndicesOptions { dimension: 1, samples: 2, seed: 1, resamples: Some(2) };
/// let outputs = SobolOutputs { a: vec![0.0, 1.0], b: vec![1.0, 3.0], ab: vec![vec![1.0, 3.0]] };
/// let indices = sobol_indices(&options, &outputs)?;
/// assert!((indices.variance - 1.1875).abs() < 1e-12);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn sobol_indices(
    options: &SobolIndicesOptions,
    outputs: &SobolOutputs,
) -> Result<SobolIndices> {
    check_options(options)?;
    if outputs.a.len() != options.samples
        || outputs.b.len() != options.samples
        || outputs.ab.len() != options.dimension
        || outputs.ab.iter().any(|column| column.len() != options.samples)
    {
        return Err(Error::Range(
            "the outputs must match the dimension and the number of samples".to_owned(),
        ));
    }
    let all: Vec<usize> = (0..options.samples).collect();
    let full = estimate(outputs, &all)?;
    if full.variance.is_nan() || full.variance <= 0.0 {
        return Err(Error::Range(
            "the output has no variance, so its sensitivity is undefined".to_owned(),
        ));
    }
    let mut rng = Rng::new(mix_seed(options.seed, BOOTSTRAP_STREAM));
    let bound = u32::try_from(options.samples)
        .map_err(|_| Error::Range("the number of samples does not fit 32 bits".to_owned()))?;
    let resample_count = options.resamples.unwrap_or(DEFAULT_RESAMPLES);
    let mut resampled = Vec::with_capacity(resample_count);
    for _ in 0..resample_count {
        let mut rows = Vec::with_capacity(options.samples);
        for _ in 0..options.samples {
            rows.push(
                usize::try_from(rng.next_int(bound)?)
                    .map_err(|_| Error::Range("a row index does not fit a count".to_owned()))?,
            );
        }
        resampled.push(estimate(outputs, &rows)?);
    }
    let interval = |pick: &dyn Fn(&Estimate) -> &[f64], i: usize| -> Result<[f64; 2]> {
        let mut sorted =
            resampled.iter().map(|draw| at(pick(draw), i)).collect::<Result<Vec<f64>>>()?;
        // `total_cmp` orders every value, NaN included, so a degenerate resample cannot make the order depend on the sort.
        sorted.sort_by(f64::total_cmp);
        Ok([quantile(&sorted, LOWER_QUANTILE)?, quantile(&sorted, UPPER_QUANTILE)?])
    };
    let estimates =
        |values: &[f64], pick: &dyn Fn(&Estimate) -> &[f64]| -> Result<Vec<IndexEstimate>> {
            values
                .iter()
                .enumerate()
                .map(|(i, value)| Ok(IndexEstimate { value: *value, interval: interval(pick, i)? }))
                .collect()
        };
    Ok(SobolIndices {
        first_order: estimates(&full.first, &|draw| draw.first.as_slice())?,
        total: estimates(&full.total, &|draw| draw.total.as_slice())?,
        variance: full.variance,
    })
}

/// Sobol first-order and total-effect indices of a model on the unit cube, `samples * (dimension + 2)` evaluations in all.
///
/// `evaluate` is the model: a finite number for a point of the unit cube. Returns the indices with bootstrap intervals.
///
/// # Errors
///
/// [`Error::Range`] when an option is out of range or the model's output is constant; whatever `evaluate` returns.
///
/// ```
/// use motes::search::sensitivity::sobol_indices::{SobolIndicesOptions, sobol};
/// let options = SobolIndicesOptions { dimension: 2, samples: 256, seed: 1, resamples: Some(20) };
/// let indices = sobol(&options, |point| Ok(point[0] + 2.0 * point[1]))?;
/// assert!((indices.first_order[0].value - 0.2).abs() < 0.05);
/// assert!((indices.first_order[1].value - 0.8).abs() < 0.05);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn sobol(
    options: &SobolIndicesOptions,
    mut evaluate: impl FnMut(&[f64]) -> Result<f64>,
) -> Result<SobolIndices> {
    let design = sobol_design(options)?;
    let mut run =
        |rows: &[Vec<f64>]| -> Result<Vec<f64>> { rows.iter().map(|row| evaluate(row)).collect() };
    let outputs = SobolOutputs {
        a: run(&design.a)?,
        b: run(&design.b)?,
        ab: design.ab.iter().map(|matrix| run(matrix)).collect::<Result<_>>()?,
    };
    sobol_indices(options, &outputs)
}
