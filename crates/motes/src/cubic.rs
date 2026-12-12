//! Cubic lattices: cells on an N-dimensional integer grid.

use crate::error::{Error, Result};
use crate::js;
use crate::math::pow_int;
use crate::topology::{Space, Topology, check_dimensions, fold_wrapped, no_cell};
use std::collections::BTreeSet;

/// One axis of a cubic lattice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Axis {
    /// The number of cells along the axis. At least 1.
    pub size: usize,
    /// Whether the axis wraps around, so its last cell neighbours its first.
    pub wrap: bool,
}

impl Axis {
    /// An axis of `size` cells that wraps around.
    #[must_use]
    pub const fn wrapped(size: usize) -> Self {
        Self { size, wrap: true }
    }

    /// An axis of `size` cells with two ends.
    #[must_use]
    pub const fn bounded(size: usize) -> Self {
        Self { size, wrap: false }
    }
}

/// Which cells touch a cell.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Neighbourhood {
    /// Those sharing any corner, edge or face: at most 3^N - 1.
    Moore,
    /// Those sharing a face: at most 2N.
    VonNeumann,
}

/// The steps a neighbour offset takes along one axis.
const STEPS: [i64; 3] = [-1, 0, 1];

/// A space whose cells sit on an N-dimensional integer grid.
///
/// The first axis varies fastest in the cell numbering. A cell's centre is its integer coordinates, and a point belongs to the cell whose centre is nearest.
///
/// ```
/// use motes::cubic::{Axis, CubicLattice, Neighbourhood};
/// use motes::Space;
/// let torus = CubicLattice::new(&[Axis::wrapped(4), Axis::wrapped(3)], Neighbourhood::VonNeumann)?;
/// assert_eq!(torus.cell_count(), 12);
/// assert_eq!(torus.neighbours(0), &[1, 3, 4, 8]);
/// assert_eq!(torus.cell_containing(&[-0.6, 2.2])?, Some(11));
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CubicLattice {
    axes: Vec<Axis>,
    strides: Vec<usize>,
    topology: Topology,
}

impl CubicLattice {
    /// Creates a lattice. Where a wrapping axis is so short that two steps reach the same cell (size 1 or 2), the duplicate and the cell itself are dropped, so the topology invariants still hold.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when there is no axis, an axis has size 0, or the cell count overflows.
    pub fn new(axes: &[Axis], neighbourhood: Neighbourhood) -> Result<Self> {
        if axes.is_empty() {
            return Err(Error::InvalidSpec("a lattice needs at least one axis".to_owned()));
        }
        let mut strides = Vec::with_capacity(axes.len());
        let mut cell_count: usize = 1;
        for axis in axes {
            if axis.size < 1 {
                return Err(Error::InvalidSpec(
                    "axis size must be a positive integer, received 0".to_owned(),
                ));
            }
            strides.push(cell_count);
            cell_count = cell_count
                .checked_mul(axis.size)
                .ok_or_else(|| Error::InvalidSpec("the lattice has too many cells".to_owned()))?;
        }
        let offsets = offsets(axes.len(), neighbourhood)?;
        let mut lattice =
            Self { axes: axes.to_vec(), strides, topology: Topology::from_neighbour_lists(&[])? };
        let lists: Vec<Vec<usize>> =
            (0..cell_count).map(|cell| lattice.neighbours_of(cell, &offsets)).collect();
        lattice.topology = Topology::from_neighbour_lists(&lists)?;
        Ok(lattice)
    }

    /// The axes, in coordinate order.
    #[must_use]
    pub fn axes(&self) -> &[Axis] {
        &self.axes
    }

    /// The coordinates of a cell, one per axis, each in `0..size`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when the cell is not in the lattice.
    pub fn coordinates_of(&self, cell: usize) -> Result<Vec<usize>> {
        if cell >= self.topology.cell_count() {
            return Err(no_cell(cell));
        }
        Ok(self.coordinates_unchecked(cell))
    }

    fn coordinates_unchecked(&self, cell: usize) -> Vec<usize> {
        self.axes
            .iter()
            .zip(&self.strides)
            .map(|(axis, stride)| (cell / stride) % axis.size)
            .collect()
    }

    /// The cell at some integer coordinates. A wrapping axis folds an out-of-range value back into range; `None` when a non-wrapping axis is out of range.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when the number of coordinates differs from the number of axes.
    pub fn cell_at(&self, coordinates: &[i64]) -> Result<Option<usize>> {
        if coordinates.len() != self.axes.len() {
            return Err(Error::InvalidArgument(format!(
                "expected {} coordinates, received {}",
                self.axes.len(),
                coordinates.len()
            )));
        }
        let mut cell = 0;
        for ((axis, stride), &raw) in self.axes.iter().zip(&self.strides).zip(coordinates) {
            let size = i64::try_from(axis.size).map_err(|_| no_cell(axis.size))?;
            let value = if axis.wrap {
                raw.rem_euclid(size)
            } else if (0..size).contains(&raw) {
                raw
            } else {
                return Ok(None);
            };
            let value = usize::try_from(value).map_err(|_| no_cell(axis.size))?;
            cell += value * stride;
        }
        Ok(Some(cell))
    }

    fn neighbours_of(&self, cell: usize, offsets: &[Vec<i64>]) -> Vec<usize> {
        let origin = self.coordinates_unchecked(cell);
        let mut found = BTreeSet::new();
        for offset in offsets {
            let mut neighbour = 0;
            let mut inside = true;
            for (((axis, stride), &coordinate), &step) in
                self.axes.iter().zip(&self.strides).zip(&origin).zip(offset)
            {
                let size = axis.size;
                let value = match (step, axis.wrap) {
                    (-1, true) => (coordinate + size - 1) % size,
                    (1, true) => (coordinate + 1) % size,
                    (-1, false) if coordinate > 0 => coordinate - 1,
                    (1, false) if coordinate + 1 < size => coordinate + 1,
                    (0, _) => coordinate,
                    _ => {
                        inside = false;
                        break;
                    }
                };
                neighbour += value * stride;
            }
            if inside && neighbour != cell {
                found.insert(neighbour);
            }
        }
        found.into_iter().collect()
    }
}

/// Every combination of steps (-1, 0, 1) per axis except the all-zero one, the first axis varying fastest, and for a von Neumann neighbourhood only those that move along exactly one axis.
fn offsets(dimensions: usize, neighbourhood: Neighbourhood) -> Result<Vec<Vec<i64>>> {
    let exponent = i32::try_from(dimensions)
        .map_err(|_| Error::InvalidSpec("the lattice has too many axes".to_owned()))?;
    let combinations = js::exact_u64(pow_int(js::usize_to_f64(STEPS.len()), exponent))
        .ok_or_else(|| Error::InvalidSpec("the lattice has too many axes".to_owned()))?;
    let outside = || Error::InvalidSpec("a lattice step is outside the table of steps".to_owned());
    let step_count = u64::try_from(STEPS.len()).map_err(|_| outside())?;
    let mut offsets = Vec::new();
    for count in 0..combinations {
        let mut remainder = count;
        let mut offset = Vec::with_capacity(dimensions);
        for _ in 0..dimensions {
            let index = usize::try_from(remainder % step_count).map_err(|_| outside())?;
            offset.push(STEPS.get(index).copied().ok_or_else(outside)?);
            remainder /= step_count;
        }
        let moved = offset.iter().filter(|step| **step != 0).count();
        if moved > 0 && (neighbourhood == Neighbourhood::Moore || moved == 1) {
            offsets.push(offset);
        }
    }
    Ok(offsets)
}

impl Space for CubicLattice {
    fn topology(&self) -> &Topology {
        &self.topology
    }

    fn dimensions(&self) -> usize {
        self.axes.len()
    }

    fn axis_sizes(&self) -> Vec<usize> {
        self.axes.iter().map(|axis| axis.size).collect()
    }

    fn centre_of(&self, cell: usize) -> Result<Vec<f64>> {
        Ok(self.coordinates_of(cell)?.into_iter().map(js::usize_to_f64).collect())
    }

    fn cell_containing(&self, point: &[f64]) -> Result<Option<usize>> {
        check_dimensions(point, self.axes.len())?;
        let mut cell = 0.0;
        for ((axis, stride), &coordinate) in self.axes.iter().zip(&self.strides).zip(point) {
            let raw = js::round(coordinate);
            if !raw.is_finite() {
                return Ok(None);
            }
            let size = js::usize_to_f64(axis.size);
            let value = if axis.wrap {
                fold_wrapped(raw, size)
            } else if raw < 0.0 || raw >= size {
                return Ok(None);
            } else {
                raw
            };
            let offset = value * js::usize_to_f64(*stride);
            cell += offset;
        }
        Ok(js::exact_usize(cell))
    }
}
