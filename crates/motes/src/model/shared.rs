//! Helpers the shipped models share: reading counts from parameter values, building the square torus most of them live on, drawing indices and normal variates, and describing layers.

use crate::cubic::{Axis, CubicLattice, Neighbourhood};
use crate::error::{Error, Result};
use crate::js;
use crate::model::{LayerRange, LayerSpec, PaletteName};
use crate::rng::Rng;
use crate::search::parameter::Values;
use crate::topology::CellId;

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

/// A whole number parameter fitting JS safe integer `u64` (`0..=MAX_CELL_ID`).
///
/// # Errors
///
/// [`Error::Range`] when the parameter is missing, not a number, or not a whole count.
pub fn count_u64(values: &Values, model: &str, name: &str) -> Result<u64> {
    let number = values.number(name)?;
    js::exact_u64(number)
        .ok_or_else(|| Error::Range(format!("{model}.{name}: {number} is not a whole count")))
}

/// A square lattice of `size` cells a side whose both axes wrap.
///
/// # Errors
///
/// As [`CubicLattice::new`].
pub fn square_torus(size: usize, neighbourhood: Neighbourhood) -> Result<CubicLattice> {
    let length = js::usize_to_cell(size)?;
    CubicLattice::new(&[Axis::wrapped(length), Axis::wrapped(length)], neighbourhood)
}

/// A uniform index in `0..bound`.
///
/// # Errors
///
/// [`Error::InvalidArgument`] when `bound` is zero or beyond 32 bits.
pub fn pick(rng: &mut Rng, bound: usize) -> Result<usize> {
    let bound = u32::try_from(bound)
        .map_err(|_| Error::InvalidArgument(format!("{bound} is beyond a 32-bit bound")))?;
    let drawn = rng.next_int(bound)?;
    usize::try_from(drawn).map_err(|_| Error::InvalidArgument("index overflow".to_owned()))
}

/// A uniform cell index in `0..bound`.
///
/// # Errors
///
/// [`Error::InvalidArgument`] when `bound` is zero or exceeds `MAX_CELL_ID`.
pub fn pick_cell(rng: &mut Rng, bound: u64) -> Result<CellId> {
    if let Ok(limit) = u32::try_from(bound) {
        Ok(u64::from(rng.next_int(limit)?))
    } else {
        let low_bound = u32::MAX;
        let a = u64::from(rng.next_int(low_bound)?);
        let b = u64::from(rng.next_int(low_bound)?);
        Ok(((a << 21) ^ b) % bound)
    }
}

/// A layer over a field of a kind.
pub fn layer(
    kind: &str,
    field: &str,
    label: &str,
    palette: PaletteName,
    range: LayerRange,
) -> LayerSpec {
    LayerSpec {
        kind: kind.to_owned(),
        field: field.to_owned(),
        label: label.to_owned(),
        palette,
        range,
    }
}

/// An approximately standard normal draw: the sum of twelve uniform draws less six (Irwin-Hall), which needs no transcendental function and so is identical on every platform.
pub fn approximate_normal(rng: &mut Rng) -> f64 {
    let mut total = 0.0;
    for _ in 0..IRWIN_HALL_TERMS {
        total += rng.next_float();
    }
    total - IRWIN_HALL_TERMS_F64 / 2.0
}

const IRWIN_HALL_TERMS: u32 = 12;
const IRWIN_HALL_TERMS_F64: f64 = 12.0;
/// The first two coordinates of a point of a plane.
///
/// # Errors
///
/// [`Error::InvalidArgument`] when the point has fewer than two coordinates.
pub fn plane(point: &[f64]) -> Result<(f64, f64)> {
    match point {
        [x, y, ..] => Ok((*x, *y)),
        _ => Err(Error::InvalidArgument(format!(
            "a point of a plane has two coordinates, received {}",
            point.len()
        ))),
    }
}

/// The item of a slice at an index.
///
/// # Errors
///
/// [`Error::OutOfRange`] when the index is beyond the slice, naming what was indexed.
pub fn at<T: Copy>(items: &[T], index: usize, what: &str) -> Result<T> {
    items
        .get(index)
        .copied()
        .ok_or_else(|| Error::OutOfRange(format!("{what}: no item {index} of {}", items.len())))
}
