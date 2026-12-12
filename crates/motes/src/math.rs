//! Deterministic elementary functions.
//!
//! A platform's `libm` may approximate `sin`, `exp`, `pow` and the rest in its own way, so the same call can give different last bits on different machines. A shared simulation must reproduce the same world everywhere, so the engine uses only these functions. Each is built from addition, subtraction, multiplication, division and square root, which IEEE 754 requires to be correctly rounded, plus exact operations (floor, truncation, bit access), and no step is fused, so the result is identical on every platform.
//!
//! Accuracy is within a few units in the last place of the true value. Every expression keeps the evaluation order of the reference implementation: a product is bound to a name before it is added, which also keeps the compiler from suggesting a fused multiply-add.

use crate::error::{Error, Result};
use crate::js;
use std::sync::LazyLock;

const BIAS: i32 = 1023;
const FRACTION_BITS: u32 = 52;
const EXPONENT_MASK: u64 = 0x7ff;
const FRACTION_MASK: u64 = (1 << FRACTION_BITS) - 1;
const MAX_NORMAL_EXPONENT: i32 = 1023;
const MIN_NORMAL_EXPONENT: i32 = -1022;
const MIN_SUBNORMAL_EXPONENT: i32 = -1074;
const SUBNORMAL_RESCALE_BITS: i32 = 54;
const HALVES: f64 = 2.0;
const QUADRANTS: f64 = 4.0;

/// Two raised to an integer exponent, exact in the range [-1074, 1023]: zero below it and infinity above.
///
/// ```
/// assert_eq!(motes::math::exact_power_of_two(-20), 1.0 / 1_048_576.0);
/// assert_eq!(motes::math::exact_power_of_two(1024), f64::INFINITY);
/// ```
#[must_use]
pub fn exact_power_of_two(exponent: i32) -> f64 {
    if exponent > MAX_NORMAL_EXPONENT {
        return f64::INFINITY;
    }
    if exponent < MIN_SUBNORMAL_EXPONENT {
        return 0.0;
    }
    if exponent < MIN_NORMAL_EXPONENT {
        // A subnormal power of two has a single set fraction bit.
        return f64::from_bits(1 << (exponent - MIN_SUBNORMAL_EXPONENT).unsigned_abs());
    }
    f64::from_bits(u64::from((exponent + BIAS).unsigned_abs()) << FRACTION_BITS)
}

/// `base` raised to an integer power by repeated squaring, using only multiplication and division, so every intermediate is correctly rounded.
///
/// ```
/// assert_eq!(motes::math::pow_int(3.0, 4), 81.0);
/// assert_eq!(motes::math::pow_int(2.0, -2), 0.25);
/// ```
#[must_use]
pub fn pow_int(base: f64, exponent: i32) -> f64 {
    let mut remaining = exponent.unsigned_abs();
    let mut square = base;
    let mut result = 1.0;
    while remaining > 0 {
        if remaining % 2 == 1 {
            result *= square;
        }
        square *= square;
        remaining /= 2;
    }
    if exponent < 0 { 1.0 / result } else { result }
}

const FACTORIAL_COUNT: usize = 30;
const EXP_TERMS: usize = 17;
const LOG_TERMS: usize = 14;
const TRIG_TERMS: usize = 13;
const ATAN_TERMS: usize = 26;

/// 1/n! for n from 0, each by one division of the running product 1 * 2 * ... * n, so the table is the same on every platform.
static RECIPROCAL_FACTORIALS: LazyLock<[f64; FACTORIAL_COUNT]> = LazyLock::new(|| {
    core::array::from_fn(|n| {
        let mut factorial = 1.0;
        let mut factor = 1.0;
        for _ in 0..n {
            factorial *= factor;
            factor += 1.0;
        }
        1.0 / factorial
    })
});

/// 1/n! at `n`, or zero beyond the table.
fn reciprocal_factorial(n: usize) -> f64 {
    let reciprocal_found = RECIPROCAL_FACTORIALS.get(n).copied();
    reciprocal_found.unwrap_or(0.0)
}

/// The alternating sign of the series terms: + for even `index`, - for odd.
const fn alternating(index: usize) -> f64 {
    if index.is_multiple_of(2) { 1.0 } else { -1.0 }
}

/// The odd number `2 * index + 1` as a double.
fn odd(index: usize) -> f64 {
    let doubled = js::usize_to_f64(index) * HALVES;
    doubled + 1.0
}

static EXP_COEFFICIENTS: LazyLock<[f64; EXP_TERMS]> =
    LazyLock::new(|| core::array::from_fn(reciprocal_factorial));
static ODD_RECIPROCALS: LazyLock<[f64; LOG_TERMS]> =
    LazyLock::new(|| core::array::from_fn(|index| 1.0 / odd(index)));
static SIN_COEFFICIENTS: LazyLock<[f64; TRIG_TERMS]> = LazyLock::new(|| {
    core::array::from_fn(|index| alternating(index) * reciprocal_factorial(2 * index + 1))
});
static COS_COEFFICIENTS: LazyLock<[f64; TRIG_TERMS]> = LazyLock::new(|| {
    core::array::from_fn(|index| alternating(index) * reciprocal_factorial(2 * index))
});
static ATAN_COEFFICIENTS: LazyLock<[f64; ATAN_TERMS]> =
    LazyLock::new(|| core::array::from_fn(|index| alternating(index) / odd(index)));

/// Evaluates the polynomial with the given coefficients (constant term first) at `x` by Horner's rule, each step a rounded product then a rounded sum.
fn horner(coefficients: &[f64], x: f64) -> f64 {
    let mut value = 0.0;
    for coefficient in coefficients.iter().rev() {
        let scaled = value * x;
        value = scaled + coefficient;
    }
    value
}

// Cody-Waite splits, written as bit patterns so no decimal literal is rounded: the leading parts have trailing zero bits, so a product with a small integer is exact.
const LN2: f64 = f64::from_bits(0x3fe6_2e42_fefa_39ef);
const LN2_HIGH: f64 = f64::from_bits(0x3fe6_2e42_fee0_0000);
const LN2_LOW: f64 = f64::from_bits(0x3dea_39ef_3579_3c76);
const PI: f64 = core::f64::consts::PI;
const PI_LOW: f64 = f64::from_bits(0x3ca1_a626_3314_5c07);
const HALF_PI: f64 = PI / HALVES;
const HALF_PI_LOW: f64 = PI_LOW / HALVES;
const QUARTER_PI: f64 = PI / QUADRANTS;
const QUARTER_PI_LOW: f64 = PI_LOW / QUADRANTS;
const TWO_OVER_PI: f64 = f64::from_bits(0x3fe4_5f30_6dc9_c883);
const PIO2_1: f64 = f64::from_bits(0x3ff9_21fb_5440_0000);
const PIO2_2: f64 = f64::from_bits(0x3dd0_b461_1a60_0000);
const PIO2_3: f64 = f64::from_bits(0x3ba3_198a_2e00_0000);
const PIO2_3_TAIL: f64 = f64::from_bits(0x397b_839a_2520_49c1);
const TAN_EIGHTH_PI: f64 = f64::from_bits(0x3fda_8279_99fc_ef32);
const EXP_OVERFLOW: f64 = f64::from_bits(0x4086_2e42_fefa_39ef);
const EXP_UNDERFLOW: f64 = f64::from_bits(0xc087_4910_d52d_3051);

/// The largest argument of [`sin`], [`cos`] and [`tan`]: beyond it the multiple of pi/2 no longer fits the exact reduction.
pub const MAX_TRIG_ARGUMENT: f64 = 1_000_000.0;

/// An integer-valued double in the small range the reductions produce, as an `i32`.
fn small_integer(value: f64) -> i32 {
    js::to_int32(value)
}

/// The exponential function.
///
/// ```
/// assert_eq!(motes::math::exp(0.0), 1.0);
/// assert!((motes::math::exp(1.0) - core::f64::consts::E).abs() < 1e-15);
/// ```
#[must_use]
pub fn exp(x: f64) -> f64 {
    if x.is_nan() {
        return f64::NAN;
    }
    if x > EXP_OVERFLOW {
        return f64::INFINITY;
    }
    if x < EXP_UNDERFLOW {
        return 0.0;
    }
    let k = js::round(x / LN2);
    let high = k * LN2_HIGH;
    let low = k * LN2_LOW;
    let r = x - high - low;
    let half = (k / HALVES).trunc();
    let series = horner(EXP_COEFFICIENTS.as_slice(), r);
    let scaled = series * exact_power_of_two(small_integer(half));
    scaled * exact_power_of_two(small_integer(k - half))
}

/// The natural logarithm.
///
/// ```
/// assert_eq!(motes::math::log(1.0), 0.0);
/// assert!(motes::math::log(-1.0).is_nan());
/// assert_eq!(motes::math::log(0.0), f64::NEG_INFINITY);
/// ```
#[must_use]
pub fn log(x: f64) -> f64 {
    if x.is_nan() || x < 0.0 {
        return f64::NAN;
    }
    if x == 0.0 {
        return f64::NEG_INFINITY;
    }
    if x.is_infinite() {
        return x;
    }
    let mut value = x;
    let mut exponent = 0.0;
    if value < exact_power_of_two(MIN_NORMAL_EXPONENT) {
        value *= exact_power_of_two(SUBNORMAL_RESCALE_BITS);
        exponent -= f64::from(SUBNORMAL_RESCALE_BITS);
    }
    let bits = value.to_bits();
    let biased = (bits >> FRACTION_BITS) & EXPONENT_MASK;
    exponent += f64::from(js::low_word(biased)) - f64::from(BIAS);
    let unit_exponent = u64::from(BIAS.unsigned_abs()) << FRACTION_BITS;
    let mut mantissa = f64::from_bits((bits & FRACTION_MASK) | unit_exponent);
    if mantissa > core::f64::consts::SQRT_2 {
        mantissa /= HALVES;
        exponent += 1.0;
    }
    let s = (mantissa - 1.0) / (mantissa + 1.0);
    let twice = HALVES * s;
    let series = twice * horner(ODD_RECIPROCALS.as_slice(), s * s);
    let high = exponent * LN2_HIGH;
    let low = exponent * LN2_LOW;
    high + (low + series)
}

/// The quadrant (0 to 3) and remainder in [-pi/4, pi/4] of an argument, reduced by multiples of pi/2.
fn reduce_quarter_turns(x: f64) -> Result<(i32, f64)> {
    if !x.is_finite() || x.abs() > MAX_TRIG_ARGUMENT {
        return Err(Error::InvalidArgument(format!(
            "the argument must be finite with magnitude at most {MAX_TRIG_ARGUMENT}, received {x}"
        )));
    }
    let n = js::round(x * TWO_OVER_PI);
    let first = n * PIO2_1;
    let second = n * PIO2_2;
    let third = n * PIO2_3;
    let tail = n * PIO2_3_TAIL;
    let remainder = x - first - second - third - tail;
    let quadrant = ((n % QUADRANTS) + QUADRANTS) % QUADRANTS;
    Ok((small_integer(quadrant), remainder))
}

fn sin_kernel(r: f64) -> f64 {
    r * horner(SIN_COEFFICIENTS.as_slice(), r * r)
}

fn cos_kernel(r: f64) -> f64 {
    horner(COS_COEFFICIENTS.as_slice(), r * r)
}

/// The sine of an angle in radians.
///
/// ```
/// assert_eq!(motes::math::sin(0.0)?, 0.0);
/// assert!(motes::math::sin(1e7).is_err());
/// # Ok::<(), motes::Error>(())
/// ```
///
/// # Errors
///
/// [`Error::InvalidArgument`] when `x` is not finite or its magnitude exceeds [`MAX_TRIG_ARGUMENT`].
pub fn sin(x: f64) -> Result<f64> {
    let (quadrant, remainder) = reduce_quarter_turns(x)?;
    Ok(match quadrant {
        0 => sin_kernel(remainder),
        1 => cos_kernel(remainder),
        2 => -sin_kernel(remainder),
        _ => -cos_kernel(remainder),
    })
}

/// The cosine of an angle in radians.
///
/// ```
/// assert_eq!(motes::math::cos(0.0)?, 1.0);
/// # Ok::<(), motes::Error>(())
/// ```
///
/// # Errors
///
/// [`Error::InvalidArgument`] when `x` is not finite or its magnitude exceeds [`MAX_TRIG_ARGUMENT`].
pub fn cos(x: f64) -> Result<f64> {
    let (quadrant, remainder) = reduce_quarter_turns(x)?;
    Ok(match quadrant {
        0 => cos_kernel(remainder),
        1 => -sin_kernel(remainder),
        2 => -cos_kernel(remainder),
        _ => sin_kernel(remainder),
    })
}

/// The tangent of an angle in radians, as `sin(x) / cos(x)`.
///
/// ```
/// assert_eq!(motes::math::tan(0.0)?, 0.0);
/// # Ok::<(), motes::Error>(())
/// ```
///
/// # Errors
///
/// [`Error::InvalidArgument`] when `x` is not finite or its magnitude exceeds [`MAX_TRIG_ARGUMENT`].
pub fn tan(x: f64) -> Result<f64> {
    Ok(sin(x)? / cos(x)?)
}

/// The arctangent of a value in [0, infinity].
fn atan_non_negative(t: f64) -> f64 {
    if t.is_infinite() {
        return HALF_PI;
    }
    if t > 1.0 {
        return HALF_PI - (atan_non_negative(1.0 / t) - HALF_PI_LOW);
    }
    if t > TAN_EIGHTH_PI {
        let u = (t - 1.0) / (t + 1.0);
        let series = u * horner(ATAN_COEFFICIENTS.as_slice(), u * u);
        return QUARTER_PI + (series + QUARTER_PI_LOW);
    }
    t * horner(ATAN_COEFFICIENTS.as_slice(), t * t)
}

/// The arctangent, in (-pi/2, pi/2).
///
/// ```
/// assert_eq!(motes::math::atan(0.0), 0.0);
/// assert!(motes::math::atan(-0.0).is_sign_negative());
/// ```
#[must_use]
pub fn atan(x: f64) -> f64 {
    if x.is_nan() {
        return f64::NAN;
    }
    if x.is_sign_negative() { -atan_non_negative(-x) } else { atan_non_negative(x) }
}

/// The angle of the point (x, y) from the positive x axis, in [-pi, pi], with the signed-zero and infinity cases of C's `atan2`.
///
/// ```
/// assert_eq!(motes::math::atan2(0.0, -1.0), core::f64::consts::PI);
/// assert_eq!(motes::math::atan2(-0.0, -1.0), -core::f64::consts::PI);
/// ```
#[must_use]
pub fn atan2(y: f64, x: f64) -> f64 {
    if x.is_nan() || y.is_nan() {
        return f64::NAN;
    }
    let negative_y = y.is_sign_negative();
    let negative_x = x.is_sign_negative();
    let signed = |magnitude: f64| if negative_y { -magnitude } else { magnitude };
    if y == 0.0 {
        return if negative_x { signed(PI) } else { signed(0.0) };
    }
    if x == 0.0 {
        return signed(HALF_PI);
    }
    if y.is_infinite() {
        if x.is_infinite() {
            return signed(if negative_x { PI - QUARTER_PI } else { QUARTER_PI });
        }
        return signed(HALF_PI);
    }
    if x.is_infinite() {
        return if negative_x { signed(PI) } else { signed(0.0) };
    }
    let angle = atan_non_negative(y.abs() / x.abs());
    signed(if negative_x { PI - (angle - PI_LOW) } else { angle })
}

/// The square root of `(1 - x)(1 + x)`, the cosine of the arcsine of `x`.
fn complement(x: f64) -> f64 {
    let below = 1.0 - x;
    let above = 1.0 + x;
    (below * above).sqrt()
}

/// The arcsine, in [-pi/2, pi/2]; NaN outside [-1, 1].
///
/// ```
/// assert_eq!(motes::math::asin(0.0), 0.0);
/// assert!(motes::math::asin(2.0).is_nan());
/// ```
#[must_use]
pub fn asin(x: f64) -> f64 {
    if x.is_nan() || x.abs() > 1.0 {
        return f64::NAN;
    }
    atan2(x, complement(x))
}

/// The arccosine, in [0, pi]; NaN outside [-1, 1].
///
/// ```
/// assert_eq!(motes::math::acos(1.0), 0.0);
/// ```
#[must_use]
pub fn acos(x: f64) -> f64 {
    if x.is_nan() || x.abs() > 1.0 {
        return f64::NAN;
    }
    atan2(complement(x), x)
}

/// The length of the vector (x, y), without intermediate overflow or underflow.
///
/// ```
/// assert_eq!(motes::math::hypot(3.0, 4.0), 5.0);
/// ```
#[must_use]
pub fn hypot(x: f64, y: f64) -> f64 {
    let a = x.abs();
    let b = y.abs();
    if a.is_infinite() || b.is_infinite() {
        return f64::INFINITY;
    }
    let largest = js::max(a, b);
    if largest == 0.0 || largest.is_nan() {
        return largest;
    }
    let ratio_a = a / largest;
    let ratio_b = b / largest;
    let square_a = ratio_a * ratio_a;
    let square_b = ratio_b * ratio_b;
    let sum = square_a + square_b;
    sum.sqrt() * largest
}

/// The real cube root, with the sign of the argument.
///
/// ```
/// assert_eq!(motes::math::cbrt(-27.0), -3.0);
/// ```
#[must_use]
pub fn cbrt(x: f64) -> f64 {
    if x == 0.0 || !x.is_finite() {
        return x;
    }
    let magnitude = x.abs();
    let three = HALVES + 1.0;
    let mut root = exp(log(magnitude) / three);
    let square = root * root;
    let cube = square * root;
    let slope = three * root;
    root -= (cube - magnitude) / (slope * root);
    if x < 0.0 { -root } else { root }
}

/// The exclusive bound on the magnitude of an exponent that [`pow`] treats as an integer: 2^31.
const MAX_EXACT_INTEGER_EXPONENT: f64 = 2_147_483_648.0;

/// `base` to the power `exponent`. Integer exponents use exact repeated multiplication ([`pow_int`]); others use `exp(exponent * log(base))` and so need a non-negative base.
///
/// ```
/// assert_eq!(motes::math::pow(2.0, 10.0), 1024.0);
/// assert!(motes::math::pow(-8.0, 1.0 / 3.0).is_nan());
/// assert_eq!(motes::math::pow(f64::NAN, 0.0), 1.0);
/// ```
#[must_use]
pub fn pow(base: f64, exponent: f64) -> f64 {
    if exponent == 0.0 {
        return 1.0;
    }
    if base.is_nan() || exponent.is_nan() {
        return f64::NAN;
    }
    if js::is_integer(exponent) && exponent.abs() < MAX_EXACT_INTEGER_EXPONENT {
        return pow_int(base, small_integer(exponent));
    }
    if base < 0.0 {
        return f64::NAN;
    }
    if base == 0.0 {
        return if exponent > 0.0 { 0.0 } else { f64::INFINITY };
    }
    exp(exponent * log(base))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_constants_match_their_decimal_definitions() {
        assert_eq!(LN2.to_bits(), core::f64::consts::LN_2.to_bits());
        assert_eq!(TWO_OVER_PI.to_bits(), core::f64::consts::FRAC_2_PI.to_bits());
        assert_eq!(exact_power_of_two(-1074).to_bits(), 1);
        assert_eq!(exact_power_of_two(-1075).to_bits(), 0);
        assert_eq!(exact_power_of_two(0).to_bits(), 1.0_f64.to_bits());
    }

    #[test]
    fn the_series_tables_start_where_the_series_do() {
        assert_eq!(RECIPROCAL_FACTORIALS.first().copied(), Some(1.0));
        assert_eq!(SIN_COEFFICIENTS.get(1).copied(), Some(-1.0 / 6.0));
        assert_eq!(ATAN_COEFFICIENTS.get(1).copied(), Some(-1.0 / 3.0));
        assert_eq!(ODD_RECIPROCALS.get(2).copied(), Some(1.0 / 5.0));
    }

    #[test]
    fn special_values_follow_the_reference() {
        assert_eq!(exp(f64::NEG_INFINITY), 0.0);
        assert_eq!(exp(f64::INFINITY), f64::INFINITY);
        assert!(log(f64::NAN).is_nan());
        assert_eq!(log(f64::INFINITY), f64::INFINITY);
        assert_eq!(atan(f64::INFINITY).to_bits(), HALF_PI.to_bits());
        assert_eq!(atan2(f64::INFINITY, f64::NEG_INFINITY).to_bits(), (PI - QUARTER_PI).to_bits());
        assert_eq!(hypot(f64::NAN, f64::INFINITY), f64::INFINITY);
        assert!(hypot(f64::NAN, 1.0).is_nan());
        assert_eq!(pow(0.0, -0.5), f64::INFINITY);
        assert!(sin(f64::NAN).is_err());
        assert!(cos(MAX_TRIG_ARGUMENT).is_ok());
    }
}
