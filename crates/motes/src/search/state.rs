//! Reading a searcher's saved state back: the shared helpers behind every `from_state`.
//!
//! A searcher's state is a JSON value built from a `#[derive(Serialize, Deserialize)]` struct; [`restore`] reads it back with every shape error reported as [`Error::Range`] naming what was being read, and [`restore_rng`] turns saved generator words into a generator.

use crate::error::{Error, Result};
use crate::rng::{Rng, RngState};
use serde::de::DeserializeOwned;
use serde_json::Value;

/// Reads a saved state into its typed form.
///
/// # Errors
///
/// [`Error::Range`] naming `what` when the value does not have the type's shape (a missing field, a negative or fractional count, a word beyond 32 bits).
///
/// ```
/// use motes::search::state::restore;
/// let words: [u32; 2] = restore(&serde_json::json!([1, 2]), "a pair")?;
/// assert_eq!(words, [1, 2]);
/// assert!(restore::<[u32; 2]>(&serde_json::json!([1, -2]), "a pair").is_err());
/// # Ok::<(), motes::Error>(())
/// ```
pub fn restore<T: DeserializeOwned>(state: &Value, what: &str) -> Result<T> {
    T::deserialize(state).map_err(|error| Error::Range(format!("{what} is invalid: {error}")))
}

/// A generator continuing from saved words.
///
/// # Errors
///
/// [`Error::Range`] naming `what` when the words are all zero, a fixed point of the generator.
pub fn restore_rng(words: RngState, what: &str) -> Result<Rng> {
    Rng::from_state(words).map_err(|_| {
        Error::Range(format!("{what} must hold four unsigned 32-bit integers, not all zero"))
    })
}

/// A point drawn uniformly from the unit cube, one float per coordinate.
pub fn draw_unit_point(rng: &mut Rng, dimensions: usize) -> Vec<f64> {
    (0..dimensions).map(|_| rng.next_float()).collect()
}
