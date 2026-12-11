//! Cells within a number of neighbour steps.

use crate::error::Result;
use crate::topology::{Topology, no_cell};
use std::collections::BTreeSet;

/// The cells within `rings` steps of a cell along neighbour links: the cell itself, its neighbours, their neighbours and so on, in ascending order. A vision or interaction range that works on any topology.
///
/// ```
/// use motes::{cells_within, cubic::{Axis, CubicLattice, Neighbourhood}, Space};
/// let line = CubicLattice::new(&[Axis::bounded(5)], Neighbourhood::VonNeumann)?;
/// assert_eq!(cells_within(line.topology(), 2, 1)?, vec![1, 2, 3]);
/// # Ok::<(), motes::Error>(())
/// ```
///
/// # Errors
///
/// [`crate::Error::OutOfRange`] when `cell` is not in the topology.
pub fn cells_within(topology: &Topology, cell: usize, rings: usize) -> Result<Vec<usize>> {
    if cell >= topology.cell_count() {
        return Err(no_cell(cell));
    }
    let mut reached = BTreeSet::from([cell]);
    let mut frontier = vec![cell];
    for _ in 0..rings {
        let mut next = Vec::new();
        for from in frontier {
            for &to in topology.neighbours(from) {
                if reached.insert(to) {
                    next.push(to);
                }
            }
        }
        frontier = next;
    }
    Ok(reached.into_iter().collect())
}
