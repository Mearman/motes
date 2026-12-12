//! Replicates: the seeds each candidate is run with and the statistics of the runs.

use crate::error::{Error, Result};
use crate::js;
use crate::search::seeds::{REPLICATE_STREAM, mix_seed};
use crate::search::tables::{NORMAL_QUANTILE_975, T_QUANTILES_975};
use serde::{Deserialize, Serialize};

/// The mean and spread of replicate measurements of one quantity.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    /// The number of samples.
    pub count: usize,
    /// The arithmetic mean.
    pub mean: f64,
    /// The unbiased sample variance.
    pub variance: f64,
    /// The standard error of the mean.
    pub standard_error: f64,
    /// The 95% confidence interval of the mean: Student's t up to 30 degrees of freedom, the normal quantile beyond.
    pub interval: [f64; 2],
}

/// The seed of one replicate.
///
/// It depends on the search seed and the replicate index only, never on the candidate, so every candidate meets the same random numbers (common random numbers) and paired comparisons cancel the noise they share.
///
/// ```
/// use motes::search::replicates::replicate_seed;
/// assert_eq!(replicate_seed(5, 0), replicate_seed(5, 0));
/// assert_ne!(replicate_seed(5, 0), replicate_seed(5, 1));
/// ```
#[must_use]
pub const fn replicate_seed(search_seed: u32, replicate_index: u32) -> u32 {
    mix_seed(mix_seed(search_seed, REPLICATE_STREAM), replicate_index)
}

/// The arithmetic mean, summed in order.
///
/// # Errors
///
/// [`Error::Range`] when there are no samples.
///
/// ```
/// assert_eq!(motes::search::replicates::mean(&[1.0, 2.0, 6.0])?, 3.0);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn mean(samples: &[f64]) -> Result<f64> {
    if samples.is_empty() {
        return Err(Error::Range("the mean of no samples is undefined".to_owned()));
    }
    let mut sum = 0.0;
    for sample in samples {
        sum += sample;
    }
    Ok(sum / js::usize_to_f64(samples.len()))
}

/// Summarises replicate measurements: the count, mean, sample variance, standard error and 95% confidence interval.
///
/// # Errors
///
/// [`Error::Range`] when there are fewer than two samples or any is not finite.
///
/// ```
/// let summary = motes::search::replicates::summarise(&[2.0, 4.0, 4.0, 4.0, 5.0])?;
/// assert_eq!(summary.count, 5);
/// assert!((summary.variance - 1.2).abs() < 1e-12);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn summarise(samples: &[f64]) -> Result<Summary> {
    if samples.len() < 2 {
        return Err(Error::Range("a summary needs at least two samples".to_owned()));
    }
    if samples.iter().any(|sample| !sample.is_finite()) {
        return Err(Error::Range("samples must be finite".to_owned()));
    }
    let count = samples.len();
    let centre = mean(samples)?;
    let mut squares = 0.0;
    for sample in samples {
        let square = (sample - centre) * (sample - centre);
        squares += square;
    }
    let degrees = count - 1;
    let variance = squares / js::usize_to_f64(degrees);
    let standard_error = (variance / js::usize_to_f64(count)).sqrt();
    // Beyond the table the t distribution is taken as the normal one.
    let quantile_found = T_QUANTILES_975.get(degrees - 1).copied();
    let quantile = quantile_found.unwrap_or(NORMAL_QUANTILE_975);
    let half_width = quantile * standard_error;
    Ok(Summary {
        count,
        mean: centre,
        variance,
        standard_error,
        interval: [centre - half_width, centre + half_width],
    })
}
