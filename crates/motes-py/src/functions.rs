//! The engine's pure functions: elementary functions that round identically on every platform, noise, the random generator and transfer settlement.

use crate::errors::{ValidCellId, py_result};
use motes::model::torus;
use motes::noise::FractalOptions;
use motes::transfer::Transfer;
use motes::{CellId, Rng as EngineRng, math, noise, rng};
use pyo3::exceptions::PyTypeError;
use pyo3::prelude::*;
use pyo3::types::PyDict;
use std::collections::BTreeMap;

/// The sine of x, identical on every platform.
#[pyfunction]
pub fn sin(x: f64) -> PyResult<f64> {
    py_result(math::sin(x))
}

/// The cosine of x, identical on every platform.
#[pyfunction]
pub fn cos(x: f64) -> PyResult<f64> {
    py_result(math::cos(x))
}

/// The tangent of x, identical on every platform.
#[pyfunction]
pub fn tan(x: f64) -> PyResult<f64> {
    py_result(math::tan(x))
}

/// The arcsine of x, identical on every platform.
#[pyfunction]
#[must_use]
pub fn asin(x: f64) -> f64 {
    math::asin(x)
}

/// The arccosine of x, identical on every platform.
#[pyfunction]
#[must_use]
pub fn acos(x: f64) -> f64 {
    math::acos(x)
}

/// The arctangent of x, identical on every platform.
#[pyfunction]
#[must_use]
pub fn atan(x: f64) -> f64 {
    math::atan(x)
}

/// The angle of the point (x, y), identical on every platform.
#[pyfunction]
#[must_use]
pub fn atan2(y: f64, x: f64) -> f64 {
    math::atan2(y, x)
}

/// The exponential of x, identical on every platform.
#[pyfunction]
#[must_use]
pub fn exp(x: f64) -> f64 {
    math::exp(x)
}

/// The natural logarithm of x, identical on every platform.
#[pyfunction]
#[must_use]
pub fn log(x: f64) -> f64 {
    math::log(x)
}

/// base raised to exponent, identical on every platform; the counterpart of the builtin pow, which a platform may round differently.
#[pyfunction]
#[must_use]
pub fn power(base: f64, exponent: f64) -> f64 {
    math::pow(base, exponent)
}

/// base raised to an integer exponent, identical on every platform.
#[pyfunction]
#[must_use]
pub fn pow_int(base: f64, exponent: i32) -> f64 {
    math::pow_int(base, exponent)
}

/// Two raised to an integer exponent, exactly.
#[pyfunction]
#[must_use]
pub fn exact_power_of_two(exponent: i32) -> f64 {
    math::exact_power_of_two(exponent)
}

/// The length of the vector (x, y), identical on every platform.
#[pyfunction]
#[must_use]
pub fn hypot(x: f64, y: f64) -> f64 {
    math::hypot(x, y)
}

/// The cube root of x, identical on every platform.
#[pyfunction]
#[must_use]
pub fn cbrt(x: f64) -> f64 {
    math::cbrt(x)
}

/// A float in [0, 1) hashed from a seed and integer coordinates.
#[pyfunction]
pub fn hash_to_unit(seed: u32, coordinates: &Bound<'_, PyAny>) -> PyResult<f64> {
    Ok(noise::hash_to_unit(seed, &coordinates.extract::<Vec<u32>>()?))
}

/// Smoothly interpolated value noise at a point.
#[pyfunction]
pub fn value_noise(seed: u32, point: &Bound<'_, PyAny>) -> PyResult<f64> {
    Ok(noise::value_noise(seed, &point.extract::<Vec<f64>>()?))
}

/// Octaves of value noise summed, each at `lacunarity` times the frequency and `gain` times the amplitude of the one before; an omitted lacunarity or gain takes the engine's default.
#[pyfunction]
#[pyo3(signature = (seed, point, octaves, *, lacunarity = None, gain = None))]
pub fn fractal_noise(
    seed: u32,
    point: &Bound<'_, PyAny>,
    octaves: u32,
    lacunarity: Option<f64>,
    gain: Option<f64>,
) -> PyResult<f64> {
    let mut options = FractalOptions::new(octaves);
    if let Some(given) = lacunarity {
        options.lacunarity = given;
    }
    if let Some(given) = gain {
        options.gain = given;
    }
    py_result(noise::fractal_noise(seed, &point.extract::<Vec<f64>>()?, options))
}

/// The mean over points of the distance to the nearest other point on a square torus of side `size`, or 0 for fewer than two points; `points` holds an `x` then a `y` for each point, in the order they are summed.
#[pyfunction]
pub fn mean_nearest_neighbour(points: &Bound<'_, PyAny>, size: f64) -> PyResult<f64> {
    py_result(
        torus::points_from_pairs(&points.extract::<Vec<f64>>()?)
            .map(|found| torus::mean_nearest_neighbour(&found, size)),
    )
}

/// The sizes, largest first, of the groups of points linked, directly or through others, by lying within `link` of each other on a square torus of side `size`; `points` holds an `x` then a `y` for each point.
#[pyfunction]
pub fn group_sizes(points: &Bound<'_, PyAny>, size: f64, link: f64) -> PyResult<Vec<usize>> {
    py_result(
        torus::points_from_pairs(&points.extract::<Vec<f64>>()?)
            .map(|found| torus::group_sizes(&found, size, link)),
    )
}

/// The four-word state a seed starts the generator in.
#[pyfunction]
#[must_use]
pub const fn seed_state(seed: u32) -> [u32; 4] {
    rng::seed_state(seed)
}

/// Settles transfer requests `(source, target, amount)` between balances, each amount rounded down to the quantum and scaled down when a source cannot afford all its requests. Returns the change of each balance, which sums to exactly zero.
#[pyfunction]
pub fn settle_transfers(
    balances: &Bound<'_, PyAny>,
    transfers: Vec<(ValidCellId, ValidCellId, f64)>,
    quantum: f64,
) -> PyResult<Vec<f64>> {
    let transfers: Vec<Transfer> = transfers
        .into_iter()
        .map(|(from, to, amount)| Transfer { from: from.0, to: to.0, amount })
        .collect();
    py_result(motes::transfer::settle_transfers(
        &balances.extract::<Vec<f64>>()?,
        &transfers,
        quantum,
    ))
}

/// Settles transfer requests `(source, target, amount)` against a sparse mapping `{cell: balance}`, returning non-zero changes bit-for-bit identical to `settle_transfers`.
#[pyfunction]
pub fn settle_transfers_sparse(
    balances: &Bound<'_, PyAny>,
    transfers: Vec<(ValidCellId, ValidCellId, f64)>,
    quantum: f64,
) -> PyResult<BTreeMap<CellId, f64>> {
    let mut map = BTreeMap::new();
    if let Ok(dict) = balances.cast::<PyDict>() {
        for (key, val) in dict.iter() {
            let cell = key.extract::<ValidCellId>()?.0;
            let amount = val.extract::<f64>()?;
            map.insert(cell, amount);
        }
    } else {
        let items = balances
            .call_method0("items")
            .map_err(|_| PyTypeError::new_err("balances must be a mapping of cell id to float"))?;
        for item in items.try_iter()? {
            let (key, val): (ValidCellId, f64) = item?.extract()?;
            map.insert(key.0, val);
        }
    }
    let transfers: Vec<Transfer> = transfers
        .into_iter()
        .map(|(from, to, amount)| Transfer { from: from.0, to: to.0, amount })
        .collect();
    py_result(motes::transfer::settle_transfers_sparse(&map, &transfers, quantum))
}

/// The engine's random generator, xoshiro128** seeded by splitmix32: the same stream on every platform.
#[pyclass(module = "motes")]
#[derive(Debug, Clone)]
pub struct Rng {
    rng: EngineRng,
}

impl Rng {
    /// Mutable access to the inner generator for internal bindings.
    pub(crate) const fn inner_mut(&mut self) -> &mut EngineRng {
        &mut self.rng
    }
}

#[pymethods]
impl Rng {
    #[new]
    const fn new(seed: u32) -> Self {
        Self { rng: EngineRng::new(seed) }
    }

    /// A generator continuing from a four-word state.
    #[staticmethod]
    fn from_state(state: [u32; 4]) -> PyResult<Self> {
        py_result(EngineRng::from_state(state)).map(|rng| Self { rng })
    }

    /// The next 32 bits as an integer.
    const fn next_u32(&mut self) -> u32 {
        self.rng.next_u32()
    }

    /// The next float in [0, 1).
    fn next_float(&mut self) -> f64 {
        self.rng.next_float()
    }

    /// The next integer in [0, bound).
    fn next_int(&mut self, bound: u32) -> PyResult<u32> {
        py_result(self.rng.next_int(bound))
    }

    /// The four-word state, from which `from_state` continues the same stream.
    const fn state(&self) -> [u32; 4] {
        self.rng.state()
    }
}
