//! Cells within a number of neighbour steps on any [`Space`].

use crate::error::Result;
use crate::topology::{CellId, Space, no_cell};
use std::collections::BTreeSet;

/// The cells within `rings` neighbour steps of a cell, in ascending order.
///
/// Includes the cell itself, its neighbours, their neighbours, and so on, in O(degree^rings) on any implicit or explicit [`Space`].
///
/// ```
/// use motes::{cells_within, cubic::{Axis, CubicLattice, Neighbourhood}};
/// let line = CubicLattice::new(&[Axis::bounded(5)], Neighbourhood::VonNeumann)?;
/// assert_eq!(cells_within(&line, 2, 1)?, vec![1, 2, 3]);
/// # Ok::<(), motes::Error>(())
/// ```
///
/// # Errors
///
/// [`crate::Error::OutOfRange`] when `cell` is not in the space.
pub fn cells_within(space: &dyn Space, cell: CellId, rings: usize) -> Result<Vec<CellId>> {
    if cell >= space.cell_count() {
        return Err(no_cell(cell));
    }
    let mut reached = BTreeSet::from([cell]);
    let mut frontier = vec![cell];
    let mut scratch = Vec::new();
    for _ in 0..rings {
        let mut next = Vec::new();
        for from in frontier {
            scratch.clear();
            space.neighbours_into(from, &mut scratch)?;
            for &to in &scratch {
                if reached.insert(to) {
                    next.push(to);
                }
            }
        }
        frontier = next;
    }
    Ok(reached.into_iter().collect())
}
