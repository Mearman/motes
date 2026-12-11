//! Hexagonal lattices of pointy-top hexagons in axial coordinates.

use crate::error::{Error, Result};
use crate::js;
use crate::topology::{Space, Topology, check_dimensions, fold_wrapped, no_cell};
use std::collections::BTreeSet;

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
    pub columns: usize,
    /// The number of cells along the r axis. At least 1.
    pub rows: usize,
    /// Whether the q axis wraps around.
    pub wrap_q: bool,
    /// Whether the r axis wraps around.
    pub wrap_r: bool,
}

/// A space of pointy-top hexagons of circumradius 1 in axial coordinates (q, r).
///
/// Cell `q + r * columns` is centred at x = sqrt(3) (q + r / 2), y = 1.5 r. A wrapped axis makes the grid a periodic parallelogram. Each interior cell has six neighbours; where a wrapped axis is so short that two steps reach the same cell (size 1 or 2) or the cell itself, the duplicate and the self link are dropped.
///
/// ```
/// use motes::hex::{HexLattice, HexLatticeOptions};
/// use motes::Space;
/// let hex = HexLattice::new(HexLatticeOptions { columns: 5, rows: 4, wrap_q: true, wrap_r: true })?;
/// assert_eq!(hex.neighbours(6).len(), 6);
/// let centre = hex.centre_of(6)?;
/// assert_eq!(hex.cell_containing(&centre)?, Some(6));
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone, PartialEq)]
pub struct HexLattice {
    options: HexLatticeOptions,
    sqrt_three: f64,
    topology: Topology,
}

impl HexLattice {
    /// Creates a hexagonal lattice, cells numbered q fastest.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when a size is 0 or the cell count overflows.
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
        let mut lattice = Self {
            options,
            sqrt_three: THREE.sqrt(),
            topology: Topology::from_neighbour_lists(&[])?,
        };
        let mut lists = Vec::with_capacity(cell_count);
        for cell in 0..cell_count {
            let (q, r) = lattice.coordinates_unchecked(cell);
            let (q, r) = (signed(q)?, signed(r)?);
            let mut found = BTreeSet::new();
            for (dq, dr) in STEPS {
                if let Some(neighbour) = lattice.cell_at(q + dq, r + dr)?
                    && neighbour != cell
                {
                    found.insert(neighbour);
                }
            }
            lists.push(found.into_iter().collect());
        }
        lattice.topology = Topology::from_neighbour_lists(&lists)?;
        Ok(lattice)
    }

    /// The options the lattice was built from.
    #[must_use]
    pub const fn options(&self) -> HexLatticeOptions {
        self.options
    }

    /// The axial coordinates (q, r) of a cell, with q in `0..columns` and r in `0..rows`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when the cell is not in the lattice.
    pub fn coordinates_of(&self, cell: usize) -> Result<(usize, usize)> {
        if cell >= self.topology.cell_count() {
            return Err(no_cell(cell));
        }
        Ok(self.coordinates_unchecked(cell))
    }

    const fn coordinates_unchecked(&self, cell: usize) -> (usize, usize) {
        (cell % self.options.columns, cell / self.options.columns)
    }

    /// The cell at some axial coordinates. A wrapping axis folds an out-of-range value back into range; `None` when a non-wrapping axis is out of range.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when a size does not fit an `i64`.
    pub fn cell_at(&self, q: i64, r: i64) -> Result<Option<usize>> {
        let folded_q = fold(q, self.options.columns, self.options.wrap_q)?;
        let folded_r = fold(r, self.options.rows, self.options.wrap_r)?;
        Ok(folded_q.zip(folded_r).map(|(q, r)| q + r * self.options.columns))
    }
}

fn signed(value: usize) -> Result<i64> {
    i64::try_from(value).map_err(|_| no_cell(value))
}

fn fold(value: i64, size: usize, wrap: bool) -> Result<Option<usize>> {
    let size_signed = signed(size)?;
    let folded = if wrap {
        value.rem_euclid(size_signed)
    } else if (0..size_signed).contains(&value) {
        value
    } else {
        return Ok(None);
    };
    Ok(usize::try_from(folded).ok())
}

/// The reference's fold of an integer-valued double: `None` outside a bounded axis or for a value that is not finite.
fn fold_float(value: f64, size: usize, wrap: bool) -> Option<f64> {
    let size = js::usize_to_f64(size);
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
    fn topology(&self) -> &Topology {
        &self.topology
    }

    fn dimensions(&self) -> usize {
        POINT_LENGTH
    }

    fn centre_of(&self, cell: usize) -> Result<Vec<f64>> {
        let (q, r) = self.coordinates_of(cell)?;
        let (q, r) = (js::usize_to_f64(q), js::usize_to_f64(r));
        let shifted = r * HALF;
        Ok(vec![self.sqrt_three * (q + shifted), ROW_SPACING * r])
    }

    fn cell_containing(&self, point: &[f64]) -> Result<Option<usize>> {
        check_dimensions(point, POINT_LENGTH)?;
        let across = point.first().copied().unwrap_or(0.0);
        let down = point.get(1).copied().unwrap_or(0.0);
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
            let row = r * js::usize_to_f64(self.options.columns);
            js::exact_usize(q + row)
        }))
    }
}
