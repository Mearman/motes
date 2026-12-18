//! Cubic lattices: cells on an N-dimensional integer grid, computed implicitly in O(1) memory.

use crate::error::{Error, Result};
use crate::js;
use crate::math::pow_int;
use crate::pen::{Seam, split_at_seams};
use crate::topology::{
    AxisSummary, CellId, Space, SpaceKind, Topology, check_cell_limit, check_dimensions,
    fold_wrapped, no_cell, sort_and_dedup_tail,
};

/// Half a cell: a cell's centre lies half a cell from each of its faces, so a wrapped axis's seam lies half a cell before its first centre.
const HALF_CELL: f64 = 0.5;

/// One axis of a cubic lattice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Axis {
    /// The number of cells along the axis. At least 1.
    pub size: u64,
    /// Whether the axis wraps around, so its last cell neighbours its first.
    pub wrap: bool,
}

impl Axis {
    /// An axis of `size` cells that wraps around.
    #[must_use]
    pub const fn wrapped(size: u64) -> Self {
        Self { size, wrap: true }
    }

    /// An axis of `size` cells with two ends.
    #[must_use]
    pub const fn bounded(size: u64) -> Self {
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
const STEPS: [i8; 3] = [-1, 0, 1];

/// An implicit space whose cells sit on an N-dimensional integer grid.
///
/// The first axis varies fastest in the cell numbering. A cell's centre is its integer coordinates, and a point belongs to the cell whose centre is nearest. Neighbours are computed on the fly in O(degree) time and O(1) memory, supporting lattices up to `2^53 - 1` cells.
///
/// ```
/// use motes::cubic::{Axis, CubicLattice, Neighbourhood};
/// use motes::Space;
/// let torus = CubicLattice::new(&[Axis::wrapped(4), Axis::wrapped(3)], Neighbourhood::VonNeumann)?;
/// assert_eq!(torus.cell_count(), 12);
/// assert_eq!(torus.neighbours(0)?, vec![1, 3, 4, 8]);
/// assert_eq!(torus.cell_containing(&[-0.6, 2.2])?, Some(11));
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CubicLattice {
    axes: Vec<Axis>,
    strides: Vec<u64>,
    cell_count: u64,
    neighbourhood: Neighbourhood,
    offsets: Vec<i8>,
    dims: usize,
    all_axes_ge_3: bool,
}

impl CubicLattice {
    /// Creates an implicit lattice. No per-cell neighbour array is allocated.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when there is no axis, an axis has size 0, or the cell count exceeds the 53-bit limit.
    pub fn new(axes: &[Axis], neighbourhood: Neighbourhood) -> Result<Self> {
        if axes.is_empty() {
            return Err(Error::InvalidSpec("a lattice needs at least one axis".to_owned()));
        }
        let mut strides = Vec::with_capacity(axes.len());
        let mut cell_count: u64 = 1;
        let mut all_axes_ge_3 = true;
        for axis in axes {
            if axis.size < 1 {
                return Err(Error::InvalidSpec(
                    "axis size must be a positive integer, received 0".to_owned(),
                ));
            }
            all_axes_ge_3 &= axis.size >= 3;
            strides.push(cell_count);
            cell_count = cell_count
                .checked_mul(axis.size)
                .ok_or_else(|| Error::InvalidSpec("the lattice has too many cells".to_owned()))?;
            check_cell_limit(cell_count)?;
        }
        let dims = axes.len();
        let offsets = offsets(dims, neighbourhood)?;
        Ok(Self {
            axes: axes.to_vec(),
            strides,
            cell_count,
            neighbourhood,
            offsets,
            dims,
            all_axes_ge_3,
        })
    }

    /// The axes, in coordinate order.
    #[must_use]
    pub fn axes(&self) -> &[Axis] {
        &self.axes
    }

    /// The neighbourhood rule.
    #[must_use]
    pub const fn neighbourhood(&self) -> Neighbourhood {
        self.neighbourhood
    }

    /// Materialises a bounded CSR [`Topology`] for this lattice.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `cell_count() > max_cells`.
    pub fn to_topology(&self, max_cells: u64) -> Result<Topology> {
        Topology::materialize(self, max_cells)
    }

    /// The coordinates of a cell, one per axis, each in `0..size`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when the cell is not in the lattice.
    pub fn coordinates_of(&self, cell: CellId) -> Result<Vec<u64>> {
        if cell >= self.cell_count {
            return Err(no_cell(cell));
        }
        Ok(self.coordinates_unchecked(cell))
    }

    fn coordinates_unchecked(&self, cell: CellId) -> Vec<u64> {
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
    pub fn cell_at(&self, coordinates: &[i64]) -> Result<Option<CellId>> {
        if coordinates.len() != self.axes.len() {
            return Err(Error::InvalidArgument(format!(
                "expected {} coordinates, received {}",
                self.axes.len(),
                coordinates.len()
            )));
        }
        let mut cell: u64 = 0;
        for ((axis, stride), &raw) in self.axes.iter().zip(&self.strides).zip(coordinates) {
            let size = i64::try_from(axis.size).map_err(|_| no_cell(axis.size))?;
            let value = if axis.wrap {
                raw.rem_euclid(size)
            } else if (0..size).contains(&raw) {
                raw
            } else {
                return Ok(None);
            };
            let value = u64::try_from(value).map_err(|_| no_cell(axis.size))?;
            cell += value * stride;
        }
        Ok(Some(cell))
    }

    fn fill_neighbours(&self, cell: CellId, out: &mut Vec<CellId>) {
        let start = out.len();
        let dims = self.dims;
        out.reserve(self.offsets.len() / dims);
        let mut stack_origin = [0_u64; 8];
        let heap_origin;
        let origin: &[u64] = if dims <= stack_origin.len() {
            for d in 0..dims {
                if let (Some(dst), Some(axis), Some(&stride)) =
                    (stack_origin.get_mut(d), self.axes.get(d), self.strides.get(d))
                {
                    *dst = (cell / stride) % axis.size;
                }
            }
            &stack_origin
        } else {
            heap_origin = self.coordinates_unchecked(cell);
            &heap_origin
        };
        let mut wrapped = false;
        for offset in self.offsets.chunks_exact(dims) {
            let mut neighbour: u64 = 0;
            let mut inside = true;
            for d in 0..dims {
                let (Some(axis), Some(&stride), Some(&coordinate), Some(&step)) =
                    (self.axes.get(d), self.strides.get(d), origin.get(d), offset.get(d))
                else {
                    inside = false;
                    break;
                };
                let size = axis.size;
                let value = match (step, axis.wrap) {
                    (-1, true) => {
                        if coordinate == 0 {
                            wrapped = true;
                            size - 1
                        } else {
                            coordinate - 1
                        }
                    }
                    (1, true) => {
                        if coordinate + 1 == size {
                            wrapped = true;
                            0
                        } else {
                            coordinate + 1
                        }
                    }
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
                out.push(neighbour);
            }
        }
        if !self.all_axes_ge_3 || wrapped {
            sort_and_dedup_tail(out, start);
        }
    }
}

/// Every combination of steps (-1, 0, 1) per axis except the all-zero one, the first axis varying fastest, and for a von Neumann neighbourhood only those that move along exactly one axis.
fn offsets(dimensions: usize, neighbourhood: Neighbourhood) -> Result<Vec<i8>> {
    let exponent = i32::try_from(dimensions)
        .map_err(|_| Error::InvalidSpec("the lattice has too many axes".to_owned()))?;
    let combinations = js::exact_u64(pow_int(js::usize_to_f64(STEPS.len()), exponent))
        .ok_or_else(|| Error::InvalidSpec("the lattice has too many axes".to_owned()))?;
    let outside = || Error::InvalidSpec("a lattice step is outside the table of steps".to_owned());
    let step_count = u64::try_from(STEPS.len()).map_err(|_| outside())?;
    let mut offsets = Vec::new();
    let mut current = Vec::with_capacity(dimensions);
    for count in 0..combinations {
        let mut remainder = count;
        current.clear();
        for _ in 0..dimensions {
            let index = usize::try_from(remainder % step_count).map_err(|_| outside())?;
            current.push(STEPS.get(index).copied().ok_or_else(outside)?);
            remainder /= step_count;
        }
        let moved = current.iter().filter(|step| **step != 0).count();
        if moved > 0 && (neighbourhood == Neighbourhood::Moore || moved == 1) {
            offsets.extend_from_slice(&current);
        }
    }
    Ok(offsets)
}

impl Space for CubicLattice {
    fn cell_count(&self) -> u64 {
        self.cell_count
    }

    fn dimensions(&self) -> usize {
        self.axes.len()
    }

    fn axis_sizes(&self) -> Vec<u64> {
        self.axes.iter().map(|axis| axis.size).collect()
    }

    fn kind(&self) -> SpaceKind {
        SpaceKind::Cubic {
            axes: self
                .axes
                .iter()
                .map(|axis| AxisSummary { size: axis.size, wrap: axis.wrap })
                .collect(),
        }
    }

    fn centre_of(&self, cell: CellId) -> Result<Vec<f64>> {
        Ok(self.coordinates_of(cell)?.into_iter().map(js::u64_to_f64).collect())
    }

    fn cell_containing(&self, point: &[f64]) -> Result<Option<CellId>> {
        check_dimensions(point, self.axes.len())?;
        let mut cell = 0.0;
        for ((axis, stride), &coordinate) in self.axes.iter().zip(&self.strides).zip(point) {
            let raw = js::round(coordinate);
            if !raw.is_finite() {
                return Ok(None);
            }
            let size = js::u64_to_f64(axis.size);
            let value = if axis.wrap {
                fold_wrapped(raw, size)
            } else if raw < 0.0 || raw >= size {
                return Ok(None);
            } else {
                raw
            };
            let offset = value * js::u64_to_f64(*stride);
            cell += offset;
        }
        Ok(js::exact_u64(cell).filter(|id| *id < self.cell_count))
    }

    fn neighbours_into(&self, cell: CellId, out: &mut Vec<CellId>) -> Result<()> {
        if cell >= self.cell_count {
            return Err(no_cell(cell));
        }
        self.fill_neighbours(cell, out);
        Ok(())
    }

    fn stroke_pieces(&self, from: &[f64], to: &[f64]) -> Result<Vec<(Vec<f64>, Vec<f64>)>> {
        let (Some(start), Some(end)) = (self.cell_containing(from)?, self.cell_containing(to)?)
        else {
            return Ok(Vec::new());
        };
        let seams: Vec<Option<Seam>> = self
            .axes
            .iter()
            .map(|axis| {
                axis.wrap.then(|| Seam { lower: -HALF_CELL, period: js::u64_to_f64(axis.size) })
            })
            .collect();
        Ok(split_at_seams(&self.centre_of(start)?, &self.centre_of(end)?, &seams))
    }
}
