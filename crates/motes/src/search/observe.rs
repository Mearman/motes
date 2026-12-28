//! What a metric does while a run lasts, rather than what it reads at the end.
//!
//! A run is sampled every so many ticks once it has warmed up, and each metric gains statistics over the samples, named after it with a full stop: `sheep.min` is the fewest sheep any sample saw. The metric's own name keeps the value at the end of the run, so an objective, a bound or an analysis names a statistic as it names any other metric. This is what tells a population that lasts from one that happens to be alive on the last tick, and a cycle from a steady state.

use crate::error::{Error, Result};
use crate::js;
use crate::search::objective::Metrics;
use crate::search::replicates::mean;
use serde::{Deserialize, Serialize};

/// The statistics a sampled metric gains, in name order: the passes from one side of its mean to the other, the mean of the later half of the samples less that of the earlier half, the largest, the mean, the smallest, the population standard deviation and the first sample.
pub const STATISTICS: [&str; 7] = ["crossings", "drift", "max", "mean", "min", "sd", "start"];

/// When a run is sampled: at tick `from` and every `every` ticks after it, up to the last tick of the run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Observation {
    /// The first tick sampled; the ticks before it are the warm-up.
    pub from: u64,
    /// The ticks between samples, at least one.
    pub every: u64,
}

/// The share of a run a [suggested](Observation::suggested) window leaves out as the warm-up: one part in this many.
const WARM_UP_PARTS: u64 = 5;
/// The samples a [suggested](Observation::suggested) window takes at least, when the run has the ticks for them.
const SUGGESTED_SAMPLES: u64 = 20;

impl Observation {
    /// A window that suits a run of so many ticks when nothing more is known of it: it leaves out the first fifth, in which most models still show how they were set up, and samples the rest about twenty times. [`Observation::validate`] accepts it for a run of one or more ticks.
    ///
    /// ```
    /// use motes::search::observe::Observation;
    /// assert_eq!(Observation::suggested(100), Observation { from: 20, every: 4 });
    /// ```
    #[must_use]
    pub const fn suggested(ticks: u64) -> Self {
        let from = ticks / WARM_UP_PARTS;
        let every = (ticks - from) / SUGGESTED_SAMPLES;
        Self { from, every: if every < 1 { 1 } else { every } }
    }

    /// Checks the observation against the length of a run.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when `every` is zero, `from` is after the last tick, or the run is sampled once only: the spread, the drift and the crossings of one sample are 0, which reads as a metric that stands still.
    pub fn validate(self, ticks: u64) -> Result<Self> {
        if self.every < 1 {
            return Err(Error::Range("a run is observed every one or more ticks".to_owned()));
        }
        if self.from > ticks {
            return Err(Error::Range(format!(
                "a run of {ticks} ticks cannot be observed from tick {}",
                self.from
            )));
        }
        if ticks - self.from < self.every {
            return Err(Error::Range(format!(
                "tick {} and every {} after it samples a run of {ticks} ticks once, and a statistic needs two samples or more",
                self.from, self.every
            )));
        }
        Ok(self)
    }
}

/// The name of a metric's statistic: the metric's, a full stop and the statistic's.
#[must_use]
pub fn statistic_name(metric: &str, statistic: &str) -> String {
    format!("{metric}.{statistic}")
}

/// The names an observed run reports for the metrics a model reports: each metric and its [`STATISTICS`].
///
/// ```
/// use motes::search::observe::observed_names;
/// let names = observed_names(["alive"]);
/// assert_eq!(names.len(), 8);
/// assert!(names.contains(&"alive.min".to_owned()));
/// ```
pub fn observed_names<'a>(metrics: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    let mut names: Vec<String> = metrics
        .into_iter()
        .flat_map(|metric| {
            core::iter::once(metric.to_owned())
                .chain(STATISTICS.iter().map(move |statistic| statistic_name(metric, statistic)))
        })
        .collect();
    names.sort();
    names
}

/// Words as a sentence lists them: `a`, `a and b`, `a, b and c`.
fn listed(words: &[String]) -> String {
    match words {
        [] => String::new(),
        [only] => only.clone(),
        [earlier @ .., last] => format!("{} and {last}", earlier.join(", ")),
    }
}

/// Why runs that report the metrics `reported` cannot be judged by `metric`, which is not one of them.
///
/// A statistic of a metric they do report is missing because the runs are not observed, so the message ends with `observing`, which says how the caller observes them. For any other name it lists the metrics there are, once each with the statistics apart. `subject` is what reports them, such as the model's id.
///
/// ```
/// use motes::search::observe::missing_metric;
/// assert_eq!(
///     missing_metric("life", ["alive", "density"], "alive.min", "give observe"),
///     "life reports no metric alive.min: it is a statistic of an observed run, so give observe"
/// );
/// assert_eq!(
///     missing_metric("life", ["alive", "density"], "cells", "give observe"),
///     "life reports no metric cells; its metrics are alive and density"
/// );
/// ```
#[must_use]
pub fn missing_metric<'a>(
    subject: &str,
    reported: impl IntoIterator<Item = &'a str>,
    metric: &str,
    observing: &str,
) -> String {
    let reported: Vec<&str> = reported.into_iter().collect();
    let is_statistic = |name: &str| {
        name.rsplit_once('.').is_some_and(|(base, statistic)| {
            STATISTICS.contains(&statistic) && reported.contains(&base)
        })
    };
    let missing = format!("{subject} reports no metric {metric}");
    if is_statistic(metric) {
        return format!("{missing}: it is a statistic of an observed run, so {observing}");
    }
    let (statistics, metrics): (Vec<&str>, Vec<&str>) =
        reported.iter().copied().partition(|name| is_statistic(name));
    let named: Vec<String> = metrics.into_iter().map(str::to_owned).collect();
    match (named.as_slice(), statistics.is_empty()) {
        ([], _) => format!("{missing}; it reports none"),
        ([only], true) => format!("{missing}; its metric is {only}"),
        (_, true) => format!("{missing}; its metrics are {}", listed(&named)),
        (_, false) => format!(
            "{missing}; its metrics are {}, each with the statistics {}",
            listed(&named),
            listed(&STATISTICS.map(|statistic| format!(".{statistic}")))
        ),
    }
}

/// The statistics of one metric's samples, in the order of [`STATISTICS`].
fn statistics(samples: &[f64]) -> Result<[f64; 7]> {
    let centre = mean(samples)?;
    let (mut least, mut most, mut squares) = (f64::INFINITY, f64::NEG_INFINITY, 0.0);
    let mut crossings = 0.0;
    let mut above = None;
    for &sample in samples {
        least = js::min(least, sample);
        most = js::max(most, sample);
        let deviation = sample - centre;
        let square = deviation * deviation;
        squares += square;
        if !js::equal(deviation, 0.0) {
            let side = deviation > 0.0;
            if above.is_some_and(|before| before != side) {
                crossings += 1.0;
            }
            above = Some(side);
        }
    }
    let half = samples.len() / 2;
    let (earlier, _) = samples.split_at(half);
    let (_, later) = samples.split_at(samples.len() - half);
    let drift = if half == 0 { 0.0 } else { mean(later)? - mean(earlier)? };
    let spread = (squares / js::usize_to_f64(samples.len())).sqrt();
    let start = samples
        .first()
        .copied()
        .ok_or_else(|| Error::Range("an observed run has at least one sample".to_owned()))?;
    Ok([crossings, drift, most, centre, least, spread, start])
}

/// The metrics of an observed run: those read at its end, and each one's [`STATISTICS`] over the samples.
///
/// It is a pure function of its arguments, so a host that runs a model itself gives the samples it read and gets the names and bits the engine's own runs report.
///
/// # Errors
///
/// [`Error::Range`] when there are no samples, or a sample lacks one of the final metrics.
///
/// ```
/// use motes::search::objective::Metrics;
/// use motes::search::observe::observed_metrics;
/// let read = |alive: f64| Metrics::from([("alive".to_owned(), alive)]);
/// let metrics = observed_metrics(&[read(1.0), read(5.0), read(3.0)], &read(3.0))?;
/// assert_eq!((metrics["alive"], metrics["alive.min"], metrics["alive.mean"]), (3.0, 1.0, 3.0));
/// # Ok::<(), motes::Error>(())
/// ```
pub fn observed_metrics(samples: &[Metrics], last: &Metrics) -> Result<Metrics> {
    let mut observed = last.clone();
    for name in last.keys() {
        let series = samples
            .iter()
            .map(|sample| {
                sample
                    .get(name)
                    .copied()
                    .ok_or_else(|| Error::Range(format!("a sample has no metric {name}")))
            })
            .collect::<Result<Vec<f64>>>()?;
        for (statistic, value) in STATISTICS.iter().zip(statistics(&series)?) {
            observed.insert(statistic_name(name, statistic), value);
        }
    }
    Ok(observed)
}
