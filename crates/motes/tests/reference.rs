//! Conformance with the TypeScript engine the crate was ported from.
//!
//! The expected digests were computed once by that engine (its cross-engine digest set and the worlds of its unit tests) and are fixed here as the specification: the same inputs must give the same bits.

#[path = "support/digest.rs"]
mod digest;

use digest::{digest_doubles, fnv1a64};
use motes::math::{acos, asin, atan, atan2, cbrt, cos, exp, hypot, log, pow, sin, tan};
use motes::noise::{FractalOptions, fractal_noise, value_noise};
use motes::{Result, Rng, js};

const GRID: usize = 3001;
const ANGLE_SPAN: f64 = 400.0;
const EXP_SPAN: f64 = 1400.0;
const POSITIVE_FROM: f64 = 1e-9;
const POSITIVE_TO: f64 = 1000.0;
const NOISE_GRID: usize = 40;
const NOISE_STEP_X: f64 = 0.37;
const NOISE_STEP_Y: f64 = 0.41;
const NOISE_SEED: u32 = 5;
const NOISE_OCTAVES: u32 = 4;
const ATAN2_STRIDE: usize = 7;
const HYPOT_SECOND_ARGUMENT: f64 = 3.5;
const POW_CYCLE: usize = 9;
const POW_DIVISOR: f64 = 3.0;
const TAN_SCALE: f64 = 1.5;
const RNG_DRAWS: usize = 5000;
const RNG_SEED: u32 = 12_345;

fn grid(from: f64, to: f64) -> Vec<f64> {
    let last = js::usize_to_f64(GRID - 1);
    (0..GRID)
        .map(|index| {
            let scaled = (to - from) * js::usize_to_f64(index);
            from + scaled / last
        })
        .collect()
}

#[test]
fn elementary_functions_match_the_reference_digests() -> Result<()> {
    let angles = grid(-ANGLE_SPAN / 2.0, ANGLE_SPAN / 2.0);
    let exponents = grid(-EXP_SPAN / 2.0, EXP_SPAN / 2.0);
    let positives = grid(POSITIVE_FROM, POSITIVE_TO);
    let unit = grid(-1.0, 1.0);
    let map = |values: &[f64], function: fn(f64) -> f64| values.iter().map(|x| function(*x)).collect::<Vec<_>>();
    assert_eq!(digest_doubles(&map(&angles, atan)), "01ecc0b30eb58507", "atan");
    let atan2_values: Vec<f64> = angles
        .iter()
        .enumerate()
        .map(|(index, y)| atan2(*y, angles.get((index * ATAN2_STRIDE) % GRID).copied().unwrap_or(1.0)))
        .collect();
    assert_eq!(digest_doubles(&atan2_values), "1acab092f1444daf", "atan2");
    assert_eq!(digest_doubles(&map(&exponents, cbrt)), "360818a5f0363b97", "cbrt");
    assert_eq!(digest_doubles(&map(&exponents, exp)), "33f05a2e45a74d1e", "exp");
    let hypots: Vec<f64> = angles.iter().map(|x| hypot(*x, HYPOT_SECOND_ARGUMENT)).collect();
    assert_eq!(digest_doubles(&hypots), "9bddb8576e8cad82", "hypot");
    let mut inverse = map(&unit, asin);
    inverse.extend(map(&unit, acos));
    assert_eq!(digest_doubles(&inverse), "37a98da66e493204", "asin and acos");
    assert_eq!(digest_doubles(&map(&positives, log)), "6025690e8bb9d6c3", "log");
    let powers: Vec<f64> = positives
        .iter()
        .enumerate()
        .map(|(index, x)| pow(*x, js::usize_to_f64(index % POW_CYCLE) / POW_DIVISOR - 1.0))
        .collect();
    assert_eq!(digest_doubles(&powers), "3212bb1fedf1e145", "pow");
    let mut trigonometry = Vec::new();
    for x in &angles {
        trigonometry.push(sin(*x)?);
    }
    for x in &angles {
        trigonometry.push(cos(*x)?);
    }
    for x in &unit {
        trigonometry.push(tan(x * TAN_SCALE)?);
    }
    assert_eq!(digest_doubles(&trigonometry), "2f2c401e2fc4c392", "sin, cos and tan");
    Ok(())
}

#[test]
fn noise_and_random_stream_match_the_reference_digests() -> Result<()> {
    let mut noise = Vec::new();
    for index in 0..NOISE_GRID * NOISE_GRID {
        let point = [
            js::usize_to_f64(index % NOISE_GRID) * NOISE_STEP_X,
            js::usize_to_f64(index / NOISE_GRID) * NOISE_STEP_Y,
        ];
        noise.push(value_noise(NOISE_SEED, &point));
        noise.push(fractal_noise(NOISE_SEED, &point, FractalOptions::new(NOISE_OCTAVES))?);
    }
    assert_eq!(digest_doubles(&noise), "818c3f3543361e92", "noise");
    let mut rng = Rng::new(RNG_SEED);
    let bytes: Vec<u8> = (0..RNG_DRAWS).flat_map(|_| rng.next_u32().to_le_bytes()).collect();
    assert_eq!(fnv1a64(&bytes), "48755cad63bcce2d", "random stream");
    Ok(())
}
