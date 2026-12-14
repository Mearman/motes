//! Exact number semantics of the reference engine, which the crate reproduces bit for bit.
//!
//! The rounding, comparison and integer conversions of JavaScript differ from Rust's standard library in their edge cases: `Math.round` rounds half towards positive infinity where `f64::round` rounds half away from zero, `Math.max` propagates NaN and orders the zeros where `f64::max` does neither, and typed-array stores wrap modulo a power of two where an `as` cast saturates. Every place the engine needs one of these operations calls the function here, and the crate's lint configuration bans the standard functions, so a result never depends on which semantics a line happened to use.

use core::cmp::Ordering;

const EXPONENT_BITS: u32 = 11;
const FRACTION_BITS: u32 = 52;
const EXPONENT_MASK: u64 = (1 << EXPONENT_BITS) - 1;
const FRACTION_MASK: u64 = (1 << FRACTION_BITS) - 1;
const HIDDEN_BIT: u64 = 1 << FRACTION_BITS;
/// The biased exponent of 1.0 plus the fraction width: a finite double is `significand * 2^(biased - UNIT_EXPONENT)`.
const UNIT_EXPONENT: i64 = 1075;
const WORD_BITS: u32 = 32;
const TWO_POW_32: f64 = 4_294_967_296.0;
const HALF: f64 = 0.5;
/// The largest integer below which every integer is exactly representable as a double: 2^53.
const SAFE_INTEGER_LIMIT: u64 = 1 << 53;

/// `Math.round`: the nearest integer, halves rounded towards positive infinity, with the sign of zero kept for arguments in [-0.5, 0].
///
/// ```
/// assert_eq!(motes::js::round(2.5), 3.0);
/// assert_eq!(motes::js::round(-2.5), -2.0);
/// assert!(motes::js::round(-0.25).is_sign_negative());
/// ```
#[must_use]
pub fn round(x: f64) -> f64 {
    if !x.is_finite() || x == 0.0 {
        return x;
    }
    if (-HALF..0.0).contains(&x) {
        return -0.0;
    }
    let floor = x.floor();
    // `x - floor` is exact: both lie in the same binade or `x` is an integer.
    if x - floor >= HALF { floor + 1.0 } else { floor }
}

/// `Math.max` of two numbers: NaN when either is NaN, and +0 above -0.
///
/// ```
/// assert!(motes::js::max(f64::NAN, 1.0).is_nan());
/// assert!(motes::js::max(-0.0, 0.0).is_sign_positive());
/// ```
#[must_use]
pub fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    match a.partial_cmp(&b) {
        Some(Ordering::Greater) => a,
        Some(Ordering::Less) => b,
        // Equal, so either both are the same number or they are +0 and -0.
        _ => {
            if a.is_sign_positive() {
                a
            } else {
                b
            }
        }
    }
}

/// `Math.min` of two numbers: NaN when either is NaN, and -0 below +0.
///
/// ```
/// assert!(motes::js::min(f64::NAN, 1.0).is_nan());
/// assert!(motes::js::min(0.0, -0.0).is_sign_negative());
/// ```
#[must_use]
pub fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    match a.partial_cmp(&b) {
        Some(Ordering::Less) => a,
        Some(Ordering::Greater) => b,
        _ => {
            if a.is_sign_negative() {
                a
            } else {
                b
            }
        }
    }
}

/// IEEE equality: false when either is NaN, true for +0 and -0.
#[must_use]
pub fn equal(a: f64, b: f64) -> bool {
    matches!(a.partial_cmp(&b), Some(Ordering::Equal))
}

/// `Object.is`: identical numbers, where every NaN is the same and +0 differs from -0.
#[must_use]
pub const fn same_value(a: f64, b: f64) -> bool {
    (a.is_nan() && b.is_nan()) || a.to_bits() == b.to_bits()
}

/// Whether a number is an integer: finite with no fraction (`Number.isInteger`).
#[must_use]
pub fn is_integer(x: f64) -> bool {
    x.is_finite() && equal(x.trunc(), x)
}

/// The low 32 bits of an unsigned integer, read from its bytes so no cast or fallible conversion is needed.
pub(crate) const fn low_word(value: u64) -> u32 {
    let [a, b, c, d, ..] = value.to_le_bytes();
    u32::from_le_bytes([a, b, c, d])
}

/// The low 32 bits of a `usize`, read from its bytes as [`low_word`] reads a `u64`'s.
pub(crate) const fn usize_low_word(value: usize) -> u32 {
    let [a, b, c, d, ..] = value.to_le_bytes();
    u32::from_le_bytes([a, b, c, d])
}

/// The integer part of `|x|` modulo 2^64, by reading the bits, so no cast can saturate.
fn truncated_magnitude_bits(x: f64) -> u64 {
    if !x.is_finite() {
        return 0;
    }
    let bits = x.to_bits();
    let biased = (bits >> FRACTION_BITS) & EXPONENT_MASK;
    if biased == 0 {
        // Zero or subnormal: the magnitude is below 1.
        return 0;
    }
    let significand = (bits & FRACTION_MASK) | HIDDEN_BIT;
    let shift = i64::from(low_word(biased)) - UNIT_EXPONENT;
    // The exponent field has 11 bits, so the shift is small; a shift of 64 or more moves every bit out.
    let amount = low_word(shift.unsigned_abs());
    if amount >= u64::BITS {
        0
    } else if shift >= 0 {
        significand << amount
    } else {
        significand >> amount
    }
}

/// ECMAScript `ToUint32` (`x >>> 0`): truncate towards zero, then wrap modulo 2^32; NaN and the infinities give 0.
///
/// ```
/// assert_eq!(motes::js::to_uint32(-1.0), u32::MAX);
/// assert_eq!(motes::js::to_uint32(4_294_967_296.0 + 5.7), 5);
/// ```
#[must_use]
pub fn to_uint32(x: f64) -> u32 {
    let magnitude = low_word(truncated_magnitude_bits(x));
    if x.is_sign_negative() { magnitude.wrapping_neg() } else { magnitude }
}

/// ECMAScript `ToInt32` (`x | 0`, an `Int32Array` store): `to_uint32` read as two's complement.
///
/// ```
/// assert_eq!(motes::js::to_int32(2_147_483_648.0), i32::MIN);
/// assert_eq!(motes::js::to_int32(-3.9), -3);
/// ```
#[must_use]
pub fn to_int32(x: f64) -> i32 {
    to_uint32(x).cast_signed()
}

/// ECMAScript `ToUint8` (a `Uint8Array` store): truncate towards zero, then wrap modulo 256.
///
/// ```
/// assert_eq!(motes::js::to_uint8(-1.5), 255);
/// assert_eq!(motes::js::to_uint8(300.7), 44);
/// ```
#[must_use]
pub fn to_uint8(x: f64) -> u8 {
    let [low, ..] = to_uint32(x).to_le_bytes();
    low
}

/// The exact unsigned integer a double holds, or `None` when it is negative, fractional, not finite or at least 2^64.
#[must_use]
pub fn exact_u64(x: f64) -> Option<u64> {
    if !is_integer(x) || x < 0.0 {
        return None;
    }
    let bits = x.to_bits();
    let biased = (bits >> FRACTION_BITS) & EXPONENT_MASK;
    let shift = i64::from(u32::try_from(biased).ok()?) - UNIT_EXPONENT;
    if shift >= i64::from(WORD_BITS) * 2 - i64::from(FRACTION_BITS) {
        return None;
    }
    Some(truncated_magnitude_bits(x))
}

/// The exact index a double holds, or `None` when it is not a non-negative integer that fits `usize`.
#[must_use]
pub fn exact_usize(x: f64) -> Option<usize> {
    exact_u64(x).and_then(|value| usize::try_from(value).ok())
}

/// An unsigned integer as the nearest double, rounded once: exact below 2^53.
#[must_use]
pub fn u64_to_f64(value: u64) -> f64 {
    let high = low_word(value >> WORD_BITS);
    let low = low_word(value);
    let scaled = f64::from(high) * TWO_POW_32;
    scaled + f64::from(low)
}

/// A 32-bit unsigned integer as an index.
///
/// # Errors
///
/// [`crate::error::Error::OutOfRange`] on a platform whose `usize` is narrower than 32 bits.
pub fn index_of(value: u32) -> crate::error::Result<usize> {
    usize::try_from(value).map_err(|_| {
        crate::error::Error::OutOfRange(format!("{value} does not fit an index on this platform"))
    })
}

/// Converts a 64-bit cell identifier into a host `usize` index.
///
/// # Errors
///
/// [`crate::error::Error::OutOfRange`] when the cell exceeds `usize::MAX` (for example on 32-bit targets).
pub fn cell_to_usize(cell: u64) -> crate::error::Result<usize> {
    usize::try_from(cell).map_err(|_| {
        crate::error::Error::OutOfRange(format!("cell {cell} does not fit a platform index"))
    })
}

/// Converts a `usize` index into a 64-bit safe cell identifier (`< 2^53`).
///
/// # Errors
///
/// [`crate::error::Error::OutOfRange`] when the index exceeds `2^53 - 1`.
pub fn usize_to_cell(value: usize) -> crate::error::Result<u64> {
    let cell = u64::try_from(value).map_err(|_| {
        crate::error::Error::OutOfRange(format!("{value} does not fit a 64-bit cell id"))
    })?;
    if is_safe_integer(cell) {
        Ok(cell)
    } else {
        Err(crate::error::Error::OutOfRange(format!(
            "cell {cell} exceeds the 53-bit safe integer range"
        )))
    }
}

/// An index as a double, exact below 2^53.
#[must_use]
pub fn usize_to_f64(value: usize) -> f64 {
    u64::try_from(value).map_or(f64::INFINITY, u64_to_f64)
}

/// Whether an unsigned integer is below 2^53, so it survives a round trip through a double.
#[must_use]
pub const fn is_safe_integer(value: u64) -> bool {
    value < SAFE_INTEGER_LIMIT
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_matches_math_round_on_its_edge_cases() {
        let cases: [(f64, f64); 9] = [
            (0.5, 1.0),
            (1.5, 2.0),
            (-0.5, -0.0),
            (-1.5, -1.0),
            (-2.5, -2.0),
            (0.499_999_999_999_999_94, 0.0),
            (4_503_599_627_370_495.5, 4_503_599_627_370_496.0),
            (-0.0, -0.0),
            (-0.7, -1.0),
        ];
        for (input, expected) in cases {
            assert_eq!(round(input).to_bits(), expected.to_bits(), "round({input})");
        }
        assert!(round(f64::NAN).is_nan());
    }

    #[test]
    fn conversions_wrap_like_typed_array_stores() {
        assert_eq!(to_int32(f64::NAN), 0);
        assert_eq!(to_int32(f64::INFINITY), 0);
        assert_eq!(to_int32(-2_147_483_649.0), i32::MAX);
        assert_eq!(to_int32(1e20), 1_661_992_960);
        assert_eq!(to_uint32(-0.9), 0);
        assert_eq!(to_uint8(256.0), 0);
        assert_eq!(to_uint8(-256.5), 0);
        assert_eq!(exact_u64(2.5), None);
        assert_eq!(exact_u64(-1.0), None);
        assert_eq!(exact_u64(crate::math::exact_power_of_two(64)), None);
        assert_eq!(exact_u64(crate::math::exact_power_of_two(63)), Some(1 << 63));
        assert_eq!(
            u64_to_f64(9_007_199_254_740_991).to_bits(),
            9_007_199_254_740_991.0_f64.to_bits()
        );
    }

    #[test]
    fn max_and_min_order_the_zeros_and_propagate_nan() {
        assert!(max(0.0, -0.0).is_sign_positive());
        assert!(min(-0.0, 0.0).is_sign_negative());
        assert!(min(1.0, f64::NAN).is_nan());
        assert_eq!(max(-1.0, 2.0).to_bits(), 2.0_f64.to_bits());
    }
}
