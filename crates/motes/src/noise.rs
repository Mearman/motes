//! Deterministic hashing and value noise for generated terrain.

use crate::error::{Error, Result};
use crate::js;

const HASH_MULTIPLIER_A: u32 = 0x9e37_79b1;
const HASH_MULTIPLIER_B: u32 = 0x85eb_ca77;
const HASH_MULTIPLIER_C: u32 = 0xc2b2_ae3d;
const SHIFT_A: u32 = 15;
const SHIFT_B: u32 = 13;
const SHIFT_C: u32 = 16;
const TWO_POW_32: f64 = 4_294_967_296.0;
const SMOOTH_LINEAR: f64 = 3.0;
const SMOOTH_QUADRATIC: f64 = 2.0;
/// The shift count of a 32-bit shift wraps modulo this, as the reference's `<<` and `>>` do.
const SHIFT_MODULUS: usize = 32;

/// Mixes the coordinates into the seed and finalises the hash.
fn hash_words(seed: u32, coordinates: impl IntoIterator<Item = u32>) -> f64 {
    let mut hash = seed;
    for coordinate in coordinates {
        hash ^= coordinate;
        hash = hash.wrapping_mul(HASH_MULTIPLIER_A);
        hash ^= hash >> SHIFT_A;
        hash = hash.wrapping_mul(HASH_MULTIPLIER_B);
        hash ^= hash >> SHIFT_B;
    }
    hash = (hash ^ (hash >> SHIFT_C)).wrapping_mul(HASH_MULTIPLIER_C);
    hash ^= hash >> SHIFT_C;
    f64::from(hash) / TWO_POW_32
}

/// Hashes a seed and integer lattice coordinates to a float in [0, 1).
///
/// It uses only 32-bit integer operations and one division by a power of two. A negative coordinate is passed as its two's complement (`coordinate as u32`).
///
/// ```
/// let value = motes::noise::hash_to_unit(1, &[2, 3]);
/// assert!((0.0..1.0).contains(&value));
/// assert_eq!(value, motes::noise::hash_to_unit(1, &[2, 3]));
/// ```
#[must_use]
pub fn hash_to_unit(seed: u32, coordinates: &[u32]) -> f64 {
    hash_words(seed, coordinates.iter().copied())
}

/// The smoothstep weight `t^2 (3 - 2t)`.
fn smooth(t: f64) -> f64 {
    let square = t * t;
    let doubled = SMOOTH_QUADRATIC * t;
    square * (SMOOTH_LINEAR - doubled)
}

/// Smooth value noise in any number of dimensions, in [0, 1).
///
/// Random values at the integer lattice points, blended with a smoothstep weight. A continuous function of the point, in [0, 1). The cost is 2^N lattice lookups, so N should stay small; as in the reference, the corner count is `1 << N` in 32-bit arithmetic.
///
/// ```
/// let value = motes::noise::value_noise(1, &[0.5, 0.25]);
/// assert_eq!(value, 0.314_046_124_080_050_5);
/// ```
#[must_use]
pub fn value_noise(seed: u32, point: &[f64]) -> f64 {
    let base: Vec<f64> = point.iter().map(|coordinate| coordinate.floor()).collect();
    let weights: Vec<f64> =
        point.iter().zip(&base).map(|(coordinate, origin)| smooth(coordinate - origin)).collect();
    let corners = corner_count(point.len());
    let mut total = 0.0;
    for corner in 0..corners {
        let mut weight = 1.0;
        let mut lattice = Vec::with_capacity(base.len());
        for (axis, (origin, smooth_weight)) in base.iter().zip(&weights).enumerate() {
            let upper = (corner >> (axis % SHIFT_MODULUS)) & 1;
            weight *= if upper == 1 { *smooth_weight } else { 1.0 - smooth_weight };
            lattice.push(js::to_uint32(origin + f64::from(upper)));
        }
        let contribution = weight * hash_words(seed, lattice);
        total += contribution;
    }
    total
}

/// `1 << dimensions` with the reference's 32-bit semantics: the shift wraps modulo 32 and a negative result visits no corner.
const fn corner_count(dimensions: usize) -> u32 {
    let shift = js::usize_low_word(dimensions % SHIFT_MODULUS);
    let corners = 1_i32.wrapping_shl(shift);
    if corners < 0 { 0 } else { corners.cast_unsigned() }
}

/// The shape of fractal noise.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FractalOptions {
    /// How many layers to add, at least 1.
    pub octaves: u32,
    /// The frequency multiplier from one octave to the next.
    pub lacunarity: f64,
    /// The amplitude multiplier from one octave to the next.
    pub gain: f64,
}

impl FractalOptions {
    /// `octaves` layers, each at twice the frequency and half the amplitude of the last.
    #[must_use]
    pub const fn new(octaves: u32) -> Self {
        Self { octaves, lacunarity: SMOOTH_QUADRATIC, gain: 1.0 / SMOOTH_QUADRATIC }
    }
}

/// Fractal noise: several octaves of value noise, each at a higher frequency and lower amplitude, normalised to stay in [0, 1). Each octave derives its own seed from `seed`.
///
/// ```
/// use motes::noise::{fractal_noise, value_noise, FractalOptions};
/// let one = fractal_noise(2, &[1.5, 2.5], FractalOptions::new(1))?;
/// assert_eq!(one, value_noise(2_u32.wrapping_mul(0x9e37_79b1), &[1.5, 2.5]));
/// # Ok::<(), motes::Error>(())
/// ```
///
/// # Errors
///
/// [`Error::InvalidArgument`] when `options.octaves` is zero.
pub fn fractal_noise(seed: u32, point: &[f64], options: FractalOptions) -> Result<f64> {
    if options.octaves < 1 {
        return Err(Error::InvalidArgument(
            "octaves must be a positive integer, received 0".to_owned(),
        ));
    }
    let mut total = 0.0;
    let mut amplitude = 1.0;
    let mut amplitude_sum = 0.0;
    let mut frequency = 1.0;
    let mixed = seed.wrapping_mul(HASH_MULTIPLIER_A);
    for octave in 0..options.octaves {
        let scaled: Vec<f64> = point.iter().map(|coordinate| coordinate * frequency).collect();
        let layer = amplitude * value_noise(mixed.wrapping_add(octave), &scaled);
        total += layer;
        amplitude_sum += amplitude;
        amplitude *= options.gain;
        frequency *= options.lacunarity;
    }
    Ok(total / amplitude_sum)
}
