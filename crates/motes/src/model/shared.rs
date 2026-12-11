//! Helpers the shipped models share: reading counts from parameter values and building the square torus most of them live on.

use crate::cubic::{Axis, CubicLattice, Neighbourhood};
use crate::error::{Error, Result};
use crate::js;
use crate::search::parameter::Values;

/// A parameter that must be a whole, non-negative count, such as a lattice side or a number of agents.
///
/// # Errors
///
/// [`Error::Range`] when the parameter is missing, not a number or not a whole count.
pub fn count(values: &Values, model: &str, name: &str) -> Result<usize> {
    let number = values.number(name)?;
    js::exact_usize(number)
        .ok_or_else(|| Error::Range(format!("{model}.{name}: {number} is not a whole count")))
}

/// A square lattice of `size` cells a side whose both axes wrap.
///
/// # Errors
///
/// As [`CubicLattice::new`].
pub fn square_torus(size: usize, neighbourhood: Neighbourhood) -> Result<CubicLattice> {
    CubicLattice::new(&[Axis::wrapped(size), Axis::wrapped(size)], neighbourhood)
}
