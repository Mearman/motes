//! Search benchmarks: where to look, what to minimise and the model that scores a point.
//!
//! The functions are the standard test problems of numerical optimisation (sphere, Rosenbrock, Rastrigin, an ill-conditioned ellipsoid, Branin and a one-dimensional multimodal function). Every score is computed with the crate's deterministic mathematics, so a search over a benchmark is reproducible on every platform.

use motes::Result;
use motes::js;
use motes::math;
use motes::search::linear_algebra::times;
use motes::search::objective::{Direction, ObjectiveSpec};
use motes::search::parameter::{ParameterSpace, ParameterSpec, Values};
use motes::search::run::{Metrics, Model};
use std::sync::Arc;

/// Half-width of the sphere search box, the usual `[-5, 5]`.
const SPHERE_BOUND: f64 = 5.0;
/// Half-width of the Rosenbrock search box.
const ROSENBROCK_BOUND: f64 = 2.048;
/// Half-width of the Rastrigin search box.
const RASTRIGIN_BOUND: f64 = 5.12;
/// The Rosenbrock valley's steepness coefficient.
const ROSENBROCK_STEEPNESS: f64 = 100.0;
/// The Rastrigin amplitude A.
const RASTRIGIN_AMPLITUDE: f64 = 10.0;
const TWO_PI: f64 = 2.0 * core::f64::consts::PI;
/// The ratio between the largest and the smallest weight of the ellipsoid.
const ELLIPSOID_CONDITION: f64 = 1e6;
/// Where the ellipsoid's minimum lies in every coordinate, off the centre of its box.
const ELLIPSOID_OPTIMUM: f64 = 1.0;
/// The minimum of the Branin function.
pub const BRANIN_MINIMUM: f64 = 0.397_887;
/// The minimum of [`multimodal_1d`].
pub const MULTIMODAL_1D_MINIMUM: f64 = -1.48907;

/// A search problem: where to look, what to minimise and the model that scores a point under the metric `value`.
#[derive(Clone)]
pub struct Benchmark {
    /// The parameters.
    pub space: ParameterSpace,
    /// The single objective, `value`, to minimise.
    pub objectives: Vec<ObjectiveSpec>,
    /// The model: the metric `value` at a point, whatever the seed.
    pub evaluate: Arc<Model>,
}

fn single() -> Vec<ObjectiveSpec> {
    vec![ObjectiveSpec::new("value", Direction::Minimise)]
}

fn box_space(dimensions: usize, min: f64, max: f64) -> ParameterSpace {
    (0..dimensions).fold(ParameterSpace::new(), |space, i| {
        space.with(format!("x{i}"), ParameterSpec::real(min, max))
    })
}

/// The values of every parameter in declaration order.
fn coordinates(values: &Values) -> Result<Vec<f64>> {
    values.names().map(|name| values.number(name)).collect()
}

/// A model returning the metric `value` from a function of the coordinates.
fn scored(score: impl Fn(&[f64]) -> Result<f64> + Send + Sync + 'static) -> Arc<Model> {
    Arc::new(move |values: &Values, _seed: u32| {
        let coordinates = coordinates(values)?;
        Ok(Metrics::from([("value".to_owned(), score(&coordinates)?)]))
    })
}

fn square(x: f64) -> f64 {
    x * x
}

/// The sphere function, the sum of squares; minimum 0 at the origin, on `[-5, 5]^d`.
#[must_use]
pub fn sphere(dimensions: usize) -> Benchmark {
    Benchmark {
        space: box_space(dimensions, -SPHERE_BOUND, SPHERE_BOUND),
        objectives: single(),
        evaluate: scored(|x| {
            let mut sum = 0.0;
            for value in x {
                sum += square(*value);
            }
            Ok(sum)
        }),
    }
}

/// The Rosenbrock valley; minimum 0 at `(1, ..., 1)`, on `[-2.048, 2.048]^d` with at least two parameters.
#[must_use]
pub fn rosenbrock(dimensions: usize) -> Benchmark {
    Benchmark {
        space: box_space(dimensions, -ROSENBROCK_BOUND, ROSENBROCK_BOUND),
        objectives: single(),
        evaluate: scored(|x| {
            let mut sum = 0.0;
            for pair in x.windows(2) {
                let (a, b) = (
                    pair.first().copied().unwrap_or(f64::NAN),
                    pair.get(1).copied().unwrap_or(f64::NAN),
                );
                let valley = square(b - square(a));
                let term = times(ROSENBROCK_STEEPNESS, valley) + square(1.0 - a);
                sum += term;
            }
            Ok(sum)
        }),
    }
}

/// The Rastrigin function, a sphere with a lattice of local minima; minimum 0 at the origin, on `[-5.12, 5.12]^d`.
#[must_use]
pub fn rastrigin(dimensions: usize) -> Benchmark {
    Benchmark {
        space: box_space(dimensions, -RASTRIGIN_BOUND, RASTRIGIN_BOUND),
        objectives: single(),
        evaluate: scored(move |x| {
            let mut sum = 0.0;
            for value in x {
                let wave = times(RASTRIGIN_AMPLITUDE, math::cos(times(TWO_PI, *value))?);
                sum += square(*value) - wave;
            }
            Ok(times(RASTRIGIN_AMPLITUDE, js::usize_to_f64(dimensions)) + sum)
        }),
    }
}

/// An axis-parallel ellipsoid with geometrically spaced weights, ill conditioned so that learning the covariance matters; minimum 0 at `(1, ..., 1)`, on `[-5, 5]^d` with at least two parameters.
#[must_use]
pub fn ellipsoid(dimensions: usize) -> Benchmark {
    Benchmark {
        space: box_space(dimensions, -SPHERE_BOUND, SPHERE_BOUND),
        objectives: single(),
        evaluate: scored(move |x| {
            let mut sum = 0.0;
            for (i, value) in x.iter().enumerate() {
                let exponent = js::usize_to_f64(i) / js::usize_to_f64(dimensions - 1);
                sum += times(
                    math::pow(ELLIPSOID_CONDITION, exponent),
                    square(value - ELLIPSOID_OPTIMUM),
                );
            }
            Ok(sum)
        }),
    }
}

/// The Branin function on `x1` in `[-5, 10]` and `x2` in `[0, 15]`; minimum [`BRANIN_MINIMUM`] at three points.
#[must_use]
pub fn branin() -> Benchmark {
    Benchmark {
        space: ParameterSpace::new()
            .with("x1", ParameterSpec::real(-5.0, 10.0))
            .with("x2", ParameterSpec::real(0.0, 15.0)),
        objectives: single(),
        evaluate: Arc::new(|values: &Values, _seed: u32| {
            let first = values.number("x1")?;
            let second = values.number("x2")?;
            let pi = core::f64::consts::PI;
            let slope = 5.1 / (4.0 * pi * pi);
            let rise = 5.0 / pi;
            let cosine_weight = 10.0 * (1.0 - 1.0 / (8.0 * pi));
            let curve = second - times(times(slope, first), first) + times(rise, first) - 6.0;
            let value = square(curve) + times(cosine_weight, math::cos(first)?) + 10.0;
            Ok(Metrics::from([("value".to_owned(), value)]))
        }),
    }
}

/// The function `-(1.4 - 3x) sin(18x)` on `[0, 1.2]`, with about six local minima and the global minimum [`MULTIMODAL_1D_MINIMUM`].
#[must_use]
pub fn multimodal_1d() -> Benchmark {
    Benchmark {
        space: ParameterSpace::new().with("x", ParameterSpec::real(0.0, 1.2)),
        objectives: single(),
        evaluate: Arc::new(|values: &Values, _seed: u32| {
            let x = values.number("x")?;
            let value = -times(1.4 - times(3.0, x), math::sin(times(18.0, x))?);
            Ok(Metrics::from([("value".to_owned(), value)]))
        }),
    }
}
