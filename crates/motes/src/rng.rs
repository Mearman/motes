//! The seeded generator every random draw of a world comes from: xoshiro128** started by splitmix32.
//!
//! Every operation is exact 32-bit integer arithmetic (plus one division by a power of two for floats), so the same state gives the same stream on every platform.

use crate::error::{Error, Result};

/// The four 32-bit words of a xoshiro128** generator. Serialisable as four unsigned integers, so a run can be snapshotted and resumed.
pub type RngState = [u32; 4];

const TWO_POW_32: f64 = 4_294_967_296.0;

/// splitmix32 constants: the golden-ratio increment and the two finaliser multipliers, and the finaliser shifts.
const SPLITMIX_INCREMENT: u32 = 0x9e37_79b9;
const SPLITMIX_MULTIPLIER_A: u32 = 0x85eb_ca6b;
const SPLITMIX_MULTIPLIER_B: u32 = 0xc2b2_ae35;
const SPLITMIX_SHIFT_A: u32 = 16;
const SPLITMIX_SHIFT_B: u32 = 13;

/// xoshiro128** parameters: the scrambler `rotl(s1 * 5, 7) * 9`, the state shift and the state rotation.
const STARSTAR_MULTIPLIER_INNER: u32 = 5;
const STARSTAR_ROTATION_INNER: u32 = 7;
const STARSTAR_MULTIPLIER_OUTER: u32 = 9;
const STATE_SHIFT: u32 = 9;
const STATE_ROTATION: u32 = 11;

/// One splitmix32 step: the advanced state and the value it yields.
const fn splitmix32(state: u32) -> (u32, u32) {
    let next = state.wrapping_add(SPLITMIX_INCREMENT);
    let mut z = next;
    z = (z ^ (z >> SPLITMIX_SHIFT_A)).wrapping_mul(SPLITMIX_MULTIPLIER_A);
    z = (z ^ (z >> SPLITMIX_SHIFT_B)).wrapping_mul(SPLITMIX_MULTIPLIER_B);
    (next, z ^ (z >> SPLITMIX_SHIFT_A))
}

/// Expands one 32-bit seed into a full generator state with splitmix32, so that nearby seeds give unrelated streams.
///
/// The state is never all zero: the splitmix32 finaliser is a bijection, so of the four distinct consecutive inputs at most one maps to zero.
///
/// ```
/// let state = motes::rng::seed_state(12_345);
/// assert_eq!(state, [1_200_724_404, 818_072_533, 996_137_225, 2_397_394_836]);
/// ```
#[must_use]
pub const fn seed_state(seed: u32) -> RngState {
    let (first_cursor, a) = splitmix32(seed);
    let (second_cursor, b) = splitmix32(first_cursor);
    let (third_cursor, c) = splitmix32(second_cursor);
    let (_, d) = splitmix32(third_cursor);
    [a, b, c, d]
}

/// A deterministic pseudo-random generator (xoshiro128**).
///
/// ```
/// let mut rng = motes::rng::Rng::new(12_345);
/// assert_eq!(rng.next_u32(), 518_667_457);
/// let die = rng.next_int(6)?;
/// assert!(die < 6);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rng {
    words: RngState,
}

impl Rng {
    /// A generator at the start of the stream for `seed`.
    #[must_use]
    pub const fn new(seed: u32) -> Self {
        Self { words: seed_state(seed) }
    }

    /// A generator that continues from a saved state.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when the state is all zero, a fixed point of the generator.
    pub fn from_state(state: RngState) -> Result<Self> {
        if state == [0; 4] {
            return Err(Error::InvalidArgument(
                "an all-zero state is a fixed point of xoshiro128**".to_owned(),
            ));
        }
        Ok(Self { words: state })
    }

    /// The next unsigned 32-bit integer.
    pub const fn next_u32(&mut self) -> u32 {
        let [mut s0, mut s1, mut s2, mut s3] = self.words;
        let result = s1
            .wrapping_mul(STARSTAR_MULTIPLIER_INNER)
            .rotate_left(STARSTAR_ROTATION_INNER)
            .wrapping_mul(STARSTAR_MULTIPLIER_OUTER);
        let t = s1 << STATE_SHIFT;
        s2 ^= s0;
        s3 ^= s1;
        s1 ^= s2;
        s0 ^= s3;
        s2 ^= t;
        s3 = s3.rotate_left(STATE_ROTATION);
        self.words = [s0, s1, s2, s3];
        result
    }

    /// A float in [0, 1) with 32 bits of resolution.
    pub fn next_float(&mut self) -> f64 {
        f64::from(self.next_u32()) / TWO_POW_32
    }

    /// An integer in [0, bound), unbiased by rejection sampling. A bound of 2^32 is [`Rng::next_u32`].
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when `bound` is zero.
    pub fn next_int(&mut self, bound: u32) -> Result<u32> {
        if bound == 0 {
            return Err(Error::InvalidArgument(
                "bound must be an integer in [1, 2^32], received 0".to_owned(),
            ));
        }
        // 2^32 mod bound: draws below it fall in the short final bucket and are redrawn.
        let threshold = bound.wrapping_neg() % bound;
        let mut draw = self.next_u32();
        while draw < threshold {
            draw = self.next_u32();
        }
        Ok(draw % bound)
    }

    /// A copy of the current state.
    #[must_use]
    pub const fn state(&self) -> RngState {
        self.words
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_reference_stream() {
        let mut rng = Rng::new(12_345);
        let stream: Vec<u32> = (0..5).map(|_| rng.next_u32()).collect();
        assert_eq!(stream, [518_667_457, 440_444_462, 4_232_892_992, 3_757_857_622, 3_939_018_813]);
    }

    #[test]
    fn resumes_from_its_state() {
        let mut first = Rng::new(9);
        for _ in 0..10 {
            first.next_u32();
        }
        let mut second = Rng::from_state(first.state()).unwrap_or_else(|_| Rng::new(0));
        assert_eq!(first.next_u32(), second.next_u32());
        assert!(Rng::from_state([0; 4]).is_err());
    }

    #[test]
    fn next_int_stays_below_its_bound_and_rejects_zero() {
        let mut rng = Rng::new(3);
        for bound in [1, 2, 3, 7, 1000, u32::MAX] {
            for _ in 0..200 {
                assert!(rng.next_int(bound).is_ok_and(|value| value < bound));
            }
        }
        assert!(rng.next_int(0).is_err());
    }
}
