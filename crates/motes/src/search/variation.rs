//! Variation operators on points of the unit cube: the Gaussian deviate, simulated binary crossover and polynomial mutation the evolutionary searchers share.

use crate::error::{Error, Result};
use crate::js;
use crate::math;
use crate::rng::Rng;

const TWO_PI: f64 = 2.0 * core::f64::consts::PI;
const HALF: f64 = 0.5;
const RADIUS_FACTOR: f64 = -2.0;
/// Genes closer than this are copied unchanged by crossover, which cannot separate them.
const CROSSOVER_GENE_TOLERANCE: f64 = 1e-14;

/// How simulated binary crossover spreads its children and how often it applies.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CrossoverShape {
    /// The distribution index: larger keeps children nearer their parents.
    pub index: f64,
    /// The probability that a pair crosses at all; otherwise the children are copies.
    pub probability: f64,
}

/// Limits a number to `[0, 1]` (NaN stays NaN, as `Math.min(1, Math.max(0, value))`).
///
/// ```
/// assert_eq!(motes::search::variation::clamp_unit(1.5), 1.0);
/// ```
#[must_use]
pub fn clamp_unit(value: f64) -> f64 {
    js::min(1.0, js::max(0.0, value))
}

/// A standard normal deviate by the Box-Muller transform, from two uniform draws. A draw can be zero, so the logarithm takes one minus the first draw, which lies in `(0, 1]`.
///
/// # Errors
///
/// Never in practice: [`math::cos`] refuses only a non-finite angle.
pub fn gaussian(rng: &mut Rng) -> Result<f64> {
    let radius = (RADIUS_FACTOR * math::log(1.0 - rng.next_float())).sqrt();
    Ok(radius * math::cos(TWO_PI * rng.next_float())?)
}

/// Simulated binary crossover (Deb and Agrawal) on points of the unit cube.
///
/// With the shape's probability the pair crosses, and then each gene crosses with probability one half, the children spreading about the parents by a polynomial distribution whose sharpness is the distribution index. Returns the two children, clamped to the unit cube.
///
/// # Errors
///
/// [`Error::Range`] when the parents have different lengths.
pub fn simulated_binary_crossover(
    rng: &mut Rng,
    first: &[f64],
    second: &[f64],
    shape: CrossoverShape,
) -> Result<(Vec<f64>, Vec<f64>)> {
    if first.len() != second.len() {
        return Err(Error::Range(format!(
            "crossover needs parents of one length, received {} and {}",
            first.len(),
            second.len()
        )));
    }
    let mut child_a = first.to_vec();
    let mut child_b = second.to_vec();
    if rng.next_float() >= shape.probability {
        return Ok((child_a, child_b));
    }
    let exponent = 1.0 / (shape.index + 1.0);
    for ((a, b), (gene_a, gene_b)) in
        first.iter().zip(second).zip(child_a.iter_mut().zip(child_b.iter_mut()))
    {
        if rng.next_float() < HALF && (a - b).abs() > CROSSOVER_GENE_TOLERANCE {
            let u = rng.next_float();
            let spread = if u <= HALF {
                math::pow(2.0 * u, exponent)
            } else {
                math::pow(1.0 / (2.0 * (1.0 - u)), exponent)
            };
            *gene_a = clamp_unit(HALF * ((1.0 + spread) * a + (1.0 - spread) * b));
            *gene_b = clamp_unit(HALF * ((1.0 - spread) * a + (1.0 + spread) * b));
        }
    }
    Ok((child_a, child_b))
}

/// Polynomial mutation (Deb) on a point of the unit cube: each gene mutates with the given probability by a perturbation whose scale is set by the distribution index (larger gives smaller perturbations). Returns the mutated copy, clamped to the unit cube.
#[must_use]
pub fn polynomial_mutation(rng: &mut Rng, point: &[f64], index: f64, probability: f64) -> Vec<f64> {
    let exponent = 1.0 / (index + 1.0);
    point
        .iter()
        .map(|gene| {
            if rng.next_float() >= probability {
                return *gene;
            }
            let u = rng.next_float();
            let delta = if u < HALF {
                math::pow(2.0 * u, exponent) - 1.0
            } else {
                1.0 - math::pow(2.0 * (1.0 - u), exponent)
            };
            clamp_unit(gene + delta)
        })
        .collect()
}
