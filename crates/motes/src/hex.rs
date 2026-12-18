//! Hexagonal lattices of pointy-top hexagons in axial coordinates, computed implicitly in O(1) memory.

use crate::error::{Error, Result};
use crate::js;
use crate::pen::{Seam, split_at_seams};
use crate::topology::{
    CellId, Space, SpaceKind, Topology, check_cell_limit, coordinates, fold_wrapped, no_cell,
    sort_and_dedup_tail,
};

const THREE: f64 = 3.0;
const ROW_SPACING: f64 = 1.5;
const HALF: f64 = 0.5;
const POINT_LENGTH: usize = 2;

/// The six axial steps to the adjacent hexagons.
const STEPS: [(i64, i64); 6] = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, -1), (-1, 1)];

/// The shape of a hexagonal lattice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HexLatticeOptions {
    /// The number of cells along the q axis. At least 1.
    pub columns: u64,
    /// The number of cells along the r axis. At least 1.
    pub rows: u64,
    /// Whether the q axis wraps around.
    pub wrap_q: bool,
    /// Whether the r axis wraps around.
    pub wrap_r: bool,
}

/// An implicit space of pointy-top hexagons of circumradius 1 in axial coordinates (q, r).
///
/// Cell `q + r * columns` is centred at x = sqrt(3) (q + r / 2), y = 1.5 r. A wrapped axis makes the grid a periodic parallelogram. Neighbours are computed on the fly in O(1) memory, supporting grids up to `2^53 - 1` cells.
///
/// ```
/// use motes::hex::{HexLattice, HexLatticeOptions};
/// use motes::Space;
/// let hex = HexLattice::new(HexLatticeOptions { columns: 5, rows: 4, wrap_q: true, wrap_r: true })?;
/// assert_eq!(hex.neighbours(6)?.len(), 6);
/// let centre = hex.centre_of(6)?;
/// assert_eq!(hex.cell_containing(&centre)?, Some(6));
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone, PartialEq)]
pub struct HexLattice {
    options: HexLatticeOptions,
    cell_count: u64,
    sqrt_three: f64,
}

impl HexLattice {
    /// Creates an implicit hexagonal lattice, cells numbered q fastest. No per-cell neighbour array is allocated.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when a size is 0 or the cell count exceeds the 53-bit limit.
    pub fn new(options: HexLatticeOptions) -> Result<Self> {
        for (name, size) in [("columns", options.columns), ("rows", options.rows)] {
            if size < 1 {
                return Err(Error::InvalidSpec(format!(
                    "{name} must be a positive integer, received 0"
                )));
            }
        }
        let cell_count = options
            .columns
            .checked_mul(options.rows)
            .ok_or_else(|| Error::InvalidSpec("the lattice has too many cells".to_owned()))?;
        check_cell_limit(cell_count)?;
        Ok(Self { options, cell_count, sqrt_three: THREE.sqrt() })
    }

    /// The options the lattice was built from.
    #[must_use]
    pub const fn options(&self) -> HexLatticeOptions {
        self.options
    }

    /// Materialises a bounded CSR [`Topology`] for this lattice.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `cell_count() > max_cells`.
    pub fn to_topology(&self, max_cells: u64) -> Result<Topology> {
        Topology::materialize(self, max_cells)
    }

    /// The axial coordinates (q, r) of a cell, with q in `0..columns` and r in `0..rows`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when the cell is not in the lattice.
    pub fn coordinates_of(&self, cell: CellId) -> Result<(u64, u64)> {
        if cell >= self.cell_count {
            return Err(no_cell(cell));
        }
        Ok(self.coordinates_unchecked(cell))
    }

    /// The point in the plane of axial coordinates `[q, r]`, which need not be whole: `x = sqrt(3) (q + r / 2)`, `y = 1.5 r`.
    fn plane(&self, axial: &[f64]) -> Result<Vec<f64>> {
        let [q, r] = coordinates::<POINT_LENGTH>(axial)?;
        let shifted = r * HALF;
        Ok(vec![self.sqrt_three * (q + shifted), ROW_SPACING * r])
    }

    const fn coordinates_unchecked(&self, cell: CellId) -> (u64, u64) {
        (cell % self.options.columns, cell / self.options.columns)
    }

    /// The cell at some axial coordinates. A wrapping axis folds an out-of-range value back into range; `None` when a non-wrapping axis is out of range.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when a size does not fit an `i64`.
    pub fn cell_at(&self, q: i64, r: i64) -> Result<Option<CellId>> {
        let folded_q = fold(q, self.options.columns, self.options.wrap_q)?;
        let folded_r = fold(r, self.options.rows, self.options.wrap_r)?;
        Ok(folded_q.zip(folded_r).map(|(q, r)| q + r * self.options.columns))
    }
}

fn signed(value: u64) -> Result<i64> {
    i64::try_from(value).map_err(|_| no_cell(value))
}

fn fold(value: i64, size: u64, wrap: bool) -> Result<Option<u64>> {
    let size_signed = signed(size)?;
    let folded = if wrap {
        value.rem_euclid(size_signed)
    } else if (0..size_signed).contains(&value) {
        value
    } else {
        return Ok(None);
    };
    Ok(u64::try_from(folded).ok())
}

/// The reference's fold of an integer-valued double: `None` outside a bounded axis or for a value that is not finite.
fn fold_float(value: f64, size: u64, wrap: bool) -> Option<f64> {
    let size = js::u64_to_f64(size);
    if !value.is_finite() {
        return None;
    }
    if wrap {
        Some(fold_wrapped(value, size))
    } else if value < 0.0 || value >= size {
        None
    } else {
        Some(value)
    }
}

impl Space for HexLattice {
    fn cell_count(&self) -> u64 {
        self.cell_count
    }

    fn dimensions(&self) -> usize {
        POINT_LENGTH
    }

    fn kind(&self) -> SpaceKind {
        SpaceKind::Hex {
            columns: self.options.columns,
            rows: self.options.rows,
            wrap_q: self.options.wrap_q,
            wrap_r: self.options.wrap_r,
        }
    }

    fn centre_of(&self, cell: CellId) -> Result<Vec<f64>> {
        let (q, r) = self.coordinates_of(cell)?;
        self.plane(&[js::u64_to_f64(q), js::u64_to_f64(r)])
    }

    fn cell_containing(&self, point: &[f64]) -> Result<Option<CellId>> {
        let [across, down] = coordinates::<POINT_LENGTH>(point)?;
        let fractional_r = down / ROW_SPACING;
        let shift = fractional_r * HALF;
        let fractional_q = across / self.sqrt_three - shift;
        // Cube rounding: round all three of q, r and s = -q - r, then recompute the one with the largest rounding error from the other two so that q + r + s stays 0.
        let mut q = js::round(fractional_q);
        let mut r = js::round(fractional_r);
        let s = js::round(-fractional_q - fractional_r);
        let error_q = (q - fractional_q).abs();
        let error_r = (r - fractional_r).abs();
        let error_s = (s + fractional_q + fractional_r).abs();
        if error_q > error_r && error_q > error_s {
            q = -r - s;
        } else if error_r > error_s {
            r = -q - s;
        }
        let folded_q = fold_float(q, self.options.columns, self.options.wrap_q);
        let folded_r = fold_float(r, self.options.rows, self.options.wrap_r);
        Ok(folded_q.zip(folded_r).and_then(|(q, r)| {
            let row = r * js::u64_to_f64(self.options.columns);
            js::exact_u64(q + row).filter(|id| *id < self.cell_count)
        }))
    }

    fn neighbours_into(&self, cell: CellId, out: &mut Vec<CellId>) -> Result<()> {
        let start = out.len();
        let (q, r) = self.coordinates_of(cell)?;
        let (q, r) = (signed(q)?, signed(r)?);
        for (dq, dr) in STEPS {
            if let Some(neighbour) = self.cell_at(q + dq, r + dr)?
                && neighbour != cell
            {
                out.push(neighbour);
            }
        }
        sort_and_dedup_tail(out, start);
        Ok(())
    }

    fn stroke_pieces(&self, from: &[f64], to: &[f64]) -> Result<Vec<(Vec<f64>, Vec<f64>)>> {
        let (Some(start), Some(end)) = (self.cell_containing(from)?, self.cell_containing(to)?)
        else {
            return Ok(Vec::new());
        };
        let axial = |cell: CellId| -> Result<Vec<f64>> {
            let (q, r) = self.coordinates_of(cell)?;
            Ok(vec![js::u64_to_f64(q), js::u64_to_f64(r)])
        };
        let seam = |wrap: bool, size: u64| {
            wrap.then(|| Seam { lower: -HALF, period: js::u64_to_f64(size) })
        };
        let seams = [
            seam(self.options.wrap_q, self.options.columns),
            seam(self.options.wrap_r, self.options.rows),
        ];
        split_at_seams(&axial(start)?, &axial(end)?, &seams)
            .into_iter()
            .map(|(start, end)| Ok((self.plane(&start)?, self.plane(&end)?)))
            .collect()
    }
}
