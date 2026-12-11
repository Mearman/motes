//! Seed mixing for the independent random streams of a search: the searcher's own stream and the replicate seeds never draw from the same sequence.

/// The stream a searcher seeds its generator from: `mix_seed(search_seed, SEARCHER_STREAM)`.
pub const SEARCHER_STREAM: u32 = 0x5ea4_c4e5;
/// The stream the replicate seeds come from.
pub const REPLICATE_STREAM: u32 = 0x7e91_ca7e;

const SPLITMIX_INCREMENT: u32 = 0x9e37_79b9;
const SPLITMIX_MULTIPLIER_A: u32 = 0x85eb_ca6b;
const SPLITMIX_MULTIPLIER_B: u32 = 0xc2b2_ae35;
const SPLITMIX_SHIFT_A: u32 = 16;
const SPLITMIX_SHIFT_B: u32 = 13;
const COMBINE_MULTIPLIER: u32 = 0x2545_f491;

/// The splitmix32 finaliser of `value` plus the golden-ratio increment: a bijection of 32-bit words with full avalanche.
///
/// ```
/// assert_eq!(motes::search::seeds::mix32(0), 2_462_723_854);
/// ```
#[must_use]
pub const fn mix32(value: u32) -> u32 {
    let mut z = value.wrapping_add(SPLITMIX_INCREMENT);
    z = (z ^ (z >> SPLITMIX_SHIFT_A)).wrapping_mul(SPLITMIX_MULTIPLIER_A);
    z = (z ^ (z >> SPLITMIX_SHIFT_B)).wrapping_mul(SPLITMIX_MULTIPLIER_B);
    z ^ (z >> SPLITMIX_SHIFT_A)
}

/// Combines two words into one well-mixed seed. The result depends on the order of the arguments.
///
/// ```
/// use motes::search::seeds::mix_seed;
/// assert_eq!(mix_seed(1, 2), 3_704_973_904);
/// assert_ne!(mix_seed(1, 2), mix_seed(2, 1));
/// ```
#[must_use]
pub const fn mix_seed(first: u32, second: u32) -> u32 {
    mix32(mix32(first) ^ second.wrapping_mul(COMBINE_MULTIPLIER))
}
