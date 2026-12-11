//! Morris elementary-effects screening: a cheap, global ranking of the parameters by influence.
//!
//! A screening costs `trajectories * (dimension + 1)` evaluations in all.

use crate::error::{Error, Result};
use crate::js;
use crate::rng::Rng;
use crate::search::linear_algebra::{at, times};
use crate::search::replicates::mean;
use crate::search::seeds::{SEARCHER_STREAM, mix_seed};

/// The stream that separates a sensitivity analysis's draws from a search with the same seed.
const MORRIS_STREAM_TAG: u32 = 0x6d6f_7272;
const MORRIS_STREAM: u32 = SEARCHER_STREAM ^ MORRIS_STREAM_TAG;

/// What shapes a Morris screening.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MorrisOptions {
    /// The number of parameters, at least 1.
    pub dimension: usize,
    /// The number p of equally spaced levels each coordinate takes in `[0, 1]`, an even integer of at least 2.
    pub levels: usize,
    /// The number r of trajectories, at least 2 so that a spread can be estimated. Each costs `dimension + 1` evaluations.
    pub trajectories: usize,
    /// The seed of the design.
    pub seed: u32,
}

/// The design of a Morris screening: for each trajectory the `dimension + 1` points it visits and the coordinate changed between consecutive points.
#[derive(Debug, Clone, PartialEq)]
pub struct MorrisDesign {
    /// The number of levels.
    pub levels: usize,
    /// `points[t][k]` is the k-th point of trajectory t, with coordinates in `[0, 1]`.
    pub points: Vec<Vec<Vec<f64>>>,
    /// `changed[t][k]` is the coordinate that differs between `points[t][k]` and `points[t][k + 1]`; every coordinate appears once per trajectory.
    pub changed: Vec<Vec<usize>>,
}

/// The sensitivity measures of one parameter.
#[derive(Debug, Clone, PartialEq)]
pub struct MorrisIndices {
    /// The mean of the elementary effects, which cancels when the effect changes sign.
    pub mu: f64,
    /// The mean of the absolute elementary effects (Campolongo et al.), the usual measure of overall influence.
    pub mu_star: f64,
    /// The sample standard deviation of the elementary effects, large for a parameter that interacts or acts non-linearly.
    pub sigma: f64,
    /// The elementary effects themselves, one per trajectory.
    pub effects: Vec<f64>,
}

fn check_options(options: &MorrisOptions) -> Result<()> {
    if options.dimension < 1 {
        return Err(Error::Range("the dimension must be a positive integer".to_owned()));
    }
    if options.levels < 2 || !options.levels.is_multiple_of(2) {
        return Err(Error::Range(
            "the number of levels must be an even integer of at least 2".to_owned(),
        ));
    }
    if options.trajectories < 2 {
        return Err(Error::Range("at least two trajectories are needed".to_owned()));
    }
    Ok(())
}

fn count_to_u32(count: usize) -> Result<u32> {
    u32::try_from(count).map_err(|_| Error::Range("the count does not fit 32 bits".to_owned()))
}

/// Builds the trajectories of a Morris screening.
///
/// The coordinates take the levels `k / (levels - 1)`. A trajectory starts at a uniformly random level in every coordinate and then changes the coordinates one at a time, in a random order, each by the step of `levels / 2` grid levels (`Delta = levels / (2 (levels - 1))`, the step that gives every level the same chance of being visited), upwards when that stays inside `[0, 1]` and downwards otherwise.
///
/// # Errors
///
/// [`Error::Range`] when an option is out of range.
///
/// ```
/// use motes::search::sensitivity::morris::{MorrisOptions, morris_design};
/// let design = morris_design(&MorrisOptions { dimension: 3, levels: 4, trajectories: 5, seed: 1 })?;
/// assert_eq!(design.points.len(), 5);
/// assert!(design.points.iter().all(|trajectory| trajectory.len() == 4));
/// # Ok::<(), motes::Error>(())
/// ```
pub fn morris_design(options: &MorrisOptions) -> Result<MorrisDesign> {
    check_options(options)?;
    let mut rng = Rng::new(mix_seed(options.seed, MORRIS_STREAM));
    let levels = count_to_u32(options.levels)?;
    let top = options.levels - 1;
    let top_value = js::usize_to_f64(top);
    let step = options.levels / 2;
    let mut points: Vec<Vec<Vec<f64>>> = Vec::with_capacity(options.trajectories);
    let mut changed: Vec<Vec<usize>> = Vec::with_capacity(options.trajectories);
    let position = |current: &[usize]| -> Vec<f64> {
        current.iter().map(|level| js::usize_to_f64(*level) / top_value).collect()
    };
    for _ in 0..options.trajectories {
        let mut current = Vec::with_capacity(options.dimension);
        for _ in 0..options.dimension {
            current.push(
                usize::try_from(rng.next_int(levels)?)
                    .map_err(|_| Error::Range("a level does not fit a count".to_owned()))?,
            );
        }
        let mut order: Vec<usize> = (0..options.dimension).collect();
        for i in (1..order.len()).rev() {
            let j = usize::try_from(rng.next_int(count_to_u32(i + 1)?)?)
                .map_err(|_| Error::Range("an index does not fit a count".to_owned()))?;
            order.swap(i, j);
        }
        let mut visited = vec![position(&current)];
        for coordinate in &order {
            let slot = current
                .get_mut(*coordinate)
                .ok_or_else(|| Error::Range("a coordinate is outside the point".to_owned()))?;
            *slot = if *slot + step <= top { *slot + step } else { *slot - step };
            visited.push(position(&current));
        }
        points.push(visited);
        changed.push(order);
    }
    Ok(MorrisDesign { levels: options.levels, points, changed })
}

/// Computes the elementary effects of a Morris design from the model outputs at its points.
///
/// `outputs[t][k]` is the model output at `design.points[t][k]`. Returns one [`MorrisIndices`] per coordinate, in coordinate order.
///
/// # Errors
///
/// [`Error::Range`] when the outputs do not match the design.
pub fn morris_indices(design: &MorrisDesign, outputs: &[Vec<f64>]) -> Result<Vec<MorrisIndices>> {
    if outputs.len() != design.points.len()
        || outputs.iter().zip(&design.points).any(|(row, trajectory)| row.len() != trajectory.len())
    {
        return Err(Error::Range("the outputs must match the design's points".to_owned()));
    }
    let dimension = design
        .changed
        .first()
        .ok_or_else(|| Error::Range("the design has no trajectories".to_owned()))?
        .len();
    let mut effects: Vec<Vec<f64>> = vec![Vec::new(); dimension];
    for ((trajectory, order), outs) in design.points.iter().zip(&design.changed).zip(outputs) {
        for (k, coordinate) in order.iter().enumerate() {
            let before = trajectory
                .get(k)
                .ok_or_else(|| Error::Range("a trajectory is shorter than its order".to_owned()))?;
            let after = trajectory
                .get(k + 1)
                .ok_or_else(|| Error::Range("a trajectory is shorter than its order".to_owned()))?;
            let movement = at(after, *coordinate)? - at(before, *coordinate)?;
            let change = at(outs, k + 1)? - at(outs, k)?;
            effects
                .get_mut(*coordinate)
                .ok_or_else(|| {
                    Error::Range("a changed coordinate is outside the point".to_owned())
                })?
                .push(change / movement);
        }
    }
    effects
        .into_iter()
        .map(|own| {
            let centre = mean(&own)?;
            let mut squares = 0.0;
            for value in &own {
                squares += times(value - centre, value - centre);
            }
            let magnitudes: Vec<f64> = own.iter().map(|value| value.abs()).collect();
            Ok(MorrisIndices {
                mu: centre,
                mu_star: mean(&magnitudes)?,
                sigma: (squares / (js::usize_to_f64(own.len()) - 1.0)).sqrt(),
                effects: own,
            })
        })
        .collect()
}

/// Morris elementary-effects screening of a model on the unit cube.
///
/// `evaluate` is the model: a finite number for a point of the unit cube. Returns one [`MorrisIndices`] per coordinate, in coordinate order.
///
/// # Errors
///
/// [`Error::Range`] when an option is out of range; whatever `evaluate` returns.
///
/// ```
/// use motes::search::sensitivity::morris::{MorrisOptions, morris};
/// let options = MorrisOptions { dimension: 2, levels: 4, trajectories: 4, seed: 1 };
/// let indices = morris(&options, |point| Ok(3.0 * point[0] - 2.0 * point[1]))?;
/// assert!((indices[0].mu_star - 3.0).abs() < 1e-9 && (indices[1].mu_star - 2.0).abs() < 1e-9);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn morris(
    options: &MorrisOptions,
    mut evaluate: impl FnMut(&[f64]) -> Result<f64>,
) -> Result<Vec<MorrisIndices>> {
    let design = morris_design(options)?;
    let outputs = design
        .points
        .iter()
        .map(|trajectory| trajectory.iter().map(|point| evaluate(point)).collect())
        .collect::<Result<Vec<Vec<f64>>>>()?;
    morris_indices(&design, &outputs)
}
