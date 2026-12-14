//! The engine's pure functions: elementary functions that round identically everywhere, noise, the random generator, and dense & sparse transfer settlement.

use crate::cell::{cell_to_js, parse_cell_id};
use crate::host::to_js;
use motes::model::torus::{group_sizes, mean_nearest_neighbour, points_from_pairs};
use motes::noise::{FractalOptions, fractal_noise};
use motes::transfer::{Transfer, settle_transfers, settle_transfers_sparse};
use motes::{CellId, Error, Rng, math, noise, rng};
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

fn js_result<T>(result: Result<T, Error>) -> Result<T, JsValue> {
    result.map_err(|error| to_js(&error))
}

/// The sine of `x`.
///
/// # Errors
///
/// A `RangeError` for an argument beyond `maxTrigArgument` or not finite.
#[wasm_bindgen]
pub fn sin(x: f64) -> Result<f64, JsValue> {
    js_result(math::sin(x))
}

/// The cosine of `x`.
///
/// # Errors
///
/// As `sin`.
#[wasm_bindgen]
pub fn cos(x: f64) -> Result<f64, JsValue> {
    js_result(math::cos(x))
}

/// The tangent of `x`.
///
/// # Errors
///
/// As `sin`.
#[wasm_bindgen]
pub fn tan(x: f64) -> Result<f64, JsValue> {
    js_result(math::tan(x))
}

/// The arcsine of `x`.
#[wasm_bindgen]
#[must_use]
pub fn asin(x: f64) -> f64 {
    math::asin(x)
}

/// The arccosine of `x`.
#[wasm_bindgen]
#[must_use]
pub fn acos(x: f64) -> f64 {
    math::acos(x)
}

/// The arctangent of `x`.
#[wasm_bindgen]
#[must_use]
pub fn atan(x: f64) -> f64 {
    math::atan(x)
}

/// The angle of the point `(x, y)`.
#[wasm_bindgen]
#[must_use]
pub fn atan2(y: f64, x: f64) -> f64 {
    math::atan2(y, x)
}

/// The exponential of `x`.
#[wasm_bindgen]
#[must_use]
pub fn exp(x: f64) -> f64 {
    math::exp(x)
}

/// The natural logarithm of `x`.
#[wasm_bindgen]
#[must_use]
pub fn log(x: f64) -> f64 {
    math::log(x)
}

/// `base` raised to `exponent`.
#[wasm_bindgen]
#[must_use]
pub fn pow(base: f64, exponent: f64) -> f64 {
    math::pow(base, exponent)
}

/// `base` raised to an integer `exponent`.
#[wasm_bindgen(js_name = powInt)]
#[must_use]
pub fn pow_int(base: f64, exponent: i32) -> f64 {
    math::pow_int(base, exponent)
}

/// Two raised to an integer `exponent`, exactly.
#[wasm_bindgen(js_name = exactPowerOfTwo)]
#[must_use]
pub fn exact_power_of_two(exponent: i32) -> f64 {
    math::exact_power_of_two(exponent)
}

/// The length of the vector `(x, y)`.
#[wasm_bindgen]
#[must_use]
pub fn hypot(x: f64, y: f64) -> f64 {
    math::hypot(x, y)
}

/// The cube root of `x`.
#[wasm_bindgen]
#[must_use]
pub fn cbrt(x: f64) -> f64 {
    math::cbrt(x)
}

/// A double in `[0, 1)` hashed from a seed and integer coordinates.
#[wasm_bindgen(js_name = hashToUnit)]
#[must_use]
pub fn hash_to_unit(seed: u32, coordinates: &[u32]) -> f64 {
    noise::hash_to_unit(seed, coordinates)
}

/// Smoothly interpolated value noise at a point.
#[wasm_bindgen(js_name = valueNoise)]
#[must_use]
pub fn value_noise(seed: u32, point: &[f64]) -> f64 {
    noise::value_noise(seed, point)
}

/// The default lacunarity and gain of fractal noise of some octaves.
#[wasm_bindgen(js_name = fractalDefaults)]
#[must_use]
pub fn fractal_defaults(octaves: u32) -> Vec<f64> {
    let defaults = FractalOptions::new(octaves);
    vec![defaults.lacunarity, defaults.gain]
}

/// Octaves of value noise summed; `shape` holds the lacunarity and the gain.
///
/// # Errors
///
/// A `RangeError` for invalid options.
#[wasm_bindgen(js_name = fractalNoise)]
pub fn fractal_noise_at(
    seed: u32,
    point: &[f64],
    octaves: u32,
    shape: &[f64],
) -> Result<f64, JsValue> {
    let [lacunarity, gain] = shape else {
        return Err(to_js(&Error::InvalidArgument(
            "fractal noise needs a lacunarity and a gain".to_owned(),
        )));
    };
    js_result(fractal_noise(
        seed,
        point,
        FractalOptions { octaves, lacunarity: *lacunarity, gain: *gain },
    ))
}

/// The mean over points of the distance to the nearest other point on a square torus of side `size`, or 0 for fewer than two points. `points` holds an `x` then a `y` for each point, in the order they are summed.
///
/// # Errors
///
/// A `RangeError` when the coordinates do not come in pairs.
#[wasm_bindgen(js_name = meanNearestNeighbour)]
pub fn mean_nearest_neighbour_of(points: &[f64], size: f64) -> Result<f64, JsValue> {
    js_result(points_from_pairs(points).map(|found| mean_nearest_neighbour(&found, size)))
}

/// The sizes, largest first, of the groups of points linked, directly or through others, by lying within `link` of each other on a square torus of side `size`. `points` holds an `x` then a `y` for each point.
///
/// # Errors
///
/// A `RangeError` when the coordinates do not come in pairs or a size exceeds 32 bits.
#[wasm_bindgen(js_name = groupSizes)]
pub fn group_sizes_of(points: &[f64], size: f64, link: f64) -> Result<Vec<u32>, JsValue> {
    js_result(points_from_pairs(points).and_then(|found| {
        group_sizes(&found, size, link)
            .into_iter()
            .map(|group| {
                u32::try_from(group)
                    .map_err(|_| Error::OutOfRange(format!("{group} exceeds a 32-bit size")))
            })
            .collect()
    }))
}

/// The state a seed starts the generator in, the seed converted to 32 bits as JavaScript's `seed >>> 0` does.
#[wasm_bindgen(js_name = seedState)]
#[must_use]
pub fn seed_state(seed: f64) -> Vec<u32> {
    rng::seed_state(motes::js::to_uint32(seed)).to_vec()
}

fn parse_transfers(requests: &[f64]) -> Result<Vec<Transfer>, Error> {
    let (triples, rest) = requests.as_chunks::<3>();
    if !rest.is_empty() {
        return Err(Error::InvalidArgument(
            "every transfer needs a source, a target and an amount".to_owned(),
        ));
    }
    triples
        .iter()
        .map(|[from, to, amount]| {
            Ok(Transfer {
                from: parse_cell_id(*from, "from")?,
                to: parse_cell_id(*to, "to")?,
                amount: *amount,
            })
        })
        .collect()
}

/// Settles transfer requests between balances; `requests` holds one `(from, to, amount)` triple per request. Returns the change of each balance.
///
/// # Errors
///
/// A `RangeError` for a partial triple, an index that is not a safe whole number, a balance that does not exist or an invalid amount.
#[wasm_bindgen(js_name = settleTransfers)]
pub fn settle(balances: &[f64], requests: &[f64], quantum: f64) -> Result<Vec<f64>, JsValue> {
    let transfers = js_result(parse_transfers(requests))?;
    js_result(settle_transfers(balances, &transfers, quantum))
}

/// Settles transfer requests against sparse balances (`balanceCells` aligned with `balanceValues`), returning flat `[cell, delta, ...]` pairs.
///
/// # Errors
///
/// A `RangeError` for mismatched balance arrays, duplicate or invalid cell ids, missing balance accounts, or invalid transfer amounts.
#[wasm_bindgen(js_name = settleTransfersSparse)]
pub fn settle_sparse(
    balance_cells: &[f64],
    balance_values: &[f64],
    requests: &[f64],
    quantum: f64,
) -> Result<Vec<f64>, JsValue> {
    if balance_cells.len() != balance_values.len() {
        return Err(to_js(&Error::InvalidArgument(
            "sparse balance cells and values must have the same length".to_owned(),
        )));
    }
    let mut balances: BTreeMap<CellId, f64> = BTreeMap::new();
    for (&raw_cell, &value) in balance_cells.iter().zip(balance_values) {
        let cell = js_result(parse_cell_id(raw_cell, "cell"))?;
        if balances.insert(cell, value).is_some() {
            return Err(to_js(&Error::InvalidArgument(format!(
                "duplicate balance for cell {cell}"
            ))));
        }
    }
    let transfers = js_result(parse_transfers(requests))?;
    let deltas = js_result(settle_transfers_sparse(&balances, &transfers, quantum))?;
    let mut out = Vec::with_capacity(deltas.len() * 2);
    for (cell, delta) in deltas {
        out.push(js_result(cell_to_js(cell))?);
        out.push(delta);
    }
    Ok(out)
}

/// The engine's random generator, xoshiro128** seeded by splitmix32.
#[wasm_bindgen]
#[derive(Debug, Clone)]
pub struct EngineRng {
    rng: Rng,
}

#[wasm_bindgen]
impl EngineRng {
    /// A generator from a seed, converted to 32 bits as JavaScript's `seed >>> 0` does.
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new(seed: f64) -> Self {
        Self { rng: Rng::new(motes::js::to_uint32(seed)) }
    }

    /// A generator from a state of four words.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a state that is not four words or is all zero.
    #[wasm_bindgen(js_name = fromState)]
    pub fn from_state(state: &[u32]) -> Result<Self, JsValue> {
        let words: [u32; 4] = state.try_into().map_err(|_| {
            to_js(&Error::InvalidArgument("a generator state has four words".to_owned()))
        })?;
        js_result(Rng::from_state(words)).map(|rng| Self { rng })
    }

    /// The next 32 bits, as a number.
    #[wasm_bindgen(js_name = nextU32)]
    pub fn next_u32(&mut self) -> f64 {
        f64::from(self.rng.next_u32())
    }

    /// The next double in `[0, 1)`.
    #[wasm_bindgen(js_name = nextFloat)]
    pub fn next_float(&mut self) -> f64 {
        self.rng.next_float()
    }

    /// The next integer in `[0, bound)`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a zero bound.
    #[wasm_bindgen(js_name = nextInt)]
    pub fn next_int(&mut self, bound: u32) -> Result<u32, JsValue> {
        js_result(self.rng.next_int(bound))
    }

    /// The state, from which `fromState` continues the same stream.
    #[must_use]
    pub fn state(&self) -> Vec<u32> {
        self.rng.state().to_vec()
    }
}
