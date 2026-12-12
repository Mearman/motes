//! The neighbour relation of a space as compressed sparse rows, and the [`Space`] trait every space implements.

use crate::error::{Error, Result};

/// The shape of a space as a set of cells and a neighbour relation, independent of how the cells are laid out.
///
/// Cubic lattices of any dimension, hexagonal grids and geodesic spheres all build one, so a model is written once against it. The relation is stored as compressed sparse rows: the edges leaving cell `c` are the contiguous range `row_start[c]..row_start[c + 1]` of `targets`, so a per-edge quantity is a flat array indexed by edge. Every topology holds these invariants: a cell is never its own neighbour; the targets of a row are distinct and ascending, so iteration order is deterministic; and the relation is symmetric, with `reverse_edge` mapping each edge to the edge between the same two cells in the opposite direction.
///
/// ```
/// use motes::topology::Topology;
/// let path = Topology::from_neighbour_lists(&[vec![1], vec![0, 2], vec![1]])?;
/// assert_eq!(path.neighbours(1), &[0, 2]);
/// assert_eq!(path.row_start(), &[0, 1, 3, 4]);
/// assert_eq!(path.reverse_edge(), &[1, 0, 3, 2]);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Topology {
    row_start: Vec<usize>,
    targets: Vec<usize>,
    sources: Vec<usize>,
    reverse_edge: Vec<usize>,
}

impl Topology {
    /// Builds the compressed-row form from one neighbour list per cell.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when a list names a cell outside the space or the cell itself, is not strictly ascending, or the relation is not symmetric.
    pub fn from_neighbour_lists(lists: &[Vec<usize>]) -> Result<Self> {
        let cell_count = lists.len();
        let mut row_start = Vec::with_capacity(cell_count + 1);
        let mut targets = Vec::new();
        let mut sources = Vec::new();
        row_start.push(0);
        for (cell, list) in lists.iter().enumerate() {
            let mut previous: Option<usize> = None;
            for &target in list {
                if target >= cell_count {
                    return Err(Error::InvalidSpec(format!(
                        "cell {cell} has the invalid neighbour {target}"
                    )));
                }
                if target == cell {
                    return Err(Error::InvalidSpec(format!("cell {cell} neighbours itself")));
                }
                if previous.is_some_and(|last| target <= last) {
                    return Err(Error::InvalidSpec(format!(
                        "the neighbours of cell {cell} are not distinct and ascending"
                    )));
                }
                previous = Some(target);
                targets.push(target);
                sources.push(cell);
            }
            row_start.push(targets.len());
        }
        let mut reverse_edge = Vec::with_capacity(targets.len());
        for (&from, &to) in sources.iter().zip(&targets) {
            let outside = || {
                Error::InvalidSpec(format!("cell {from} lists {to}, which is outside the space"))
            };
            let start = row_start.get(to).copied().ok_or_else(outside)?;
            let end = row_start.get(to + 1).copied().ok_or_else(outside)?;
            let row = targets.get(start..end).ok_or_else(outside)?;
            let offset = row.binary_search(&from).map_err(|_| {
                Error::InvalidSpec(format!("cell {from} lists {to} but {to} does not list it back"))
            })?;
            reverse_edge.push(start + offset);
        }
        Ok(Self { row_start, targets, sources, reverse_edge })
    }

    /// The number of cells. Cells are the integers `0..cell_count`.
    #[must_use]
    pub const fn cell_count(&self) -> usize {
        self.row_start.len() - 1
    }

    /// The number of directed edges, the length of [`Topology::targets`].
    #[must_use]
    pub const fn edge_count(&self) -> usize {
        self.targets.len()
    }

    /// Length `cell_count + 1`: the edges leaving cell `c` are `row_start[c]..row_start[c + 1]`.
    #[must_use]
    pub fn row_start(&self) -> &[usize] {
        &self.row_start
    }

    /// The cell each edge arrives at.
    #[must_use]
    pub fn targets(&self) -> &[usize] {
        &self.targets
    }

    /// The cell each edge leaves from.
    #[must_use]
    pub fn sources(&self) -> &[usize] {
        &self.sources
    }

    /// The edge from `targets[e]` back to `sources[e]`, so `reverse_edge[reverse_edge[e]] == e`.
    #[must_use]
    pub fn reverse_edge(&self) -> &[usize] {
        &self.reverse_edge
    }

    /// The distinct neighbours of a cell in ascending order, never including the cell; empty for a cell outside the space.
    #[must_use]
    pub fn neighbours(&self, cell: usize) -> &[usize] {
        let (Some(&start), Some(&end)) = (self.row_start.get(cell), self.row_start.get(cell + 1))
        else {
            return &[];
        };
        let Some(row) = self.targets.get(start..end) else {
            return &[];
        };
        row
    }
}

/// A topology with an embedding: a mapping between cells and points of a continuous space of the same dimension, so free motes can move through a space that is not a plain grid.
///
/// Implementations must be pure: the same cell or point always gives the same answer, which is what lets a snapshot be restored on any machine.
pub trait Space: Send + Sync {
    /// The neighbour relation.
    fn topology(&self) -> &Topology;

    /// The number of coordinates of a point.
    fn dimensions(&self) -> usize;

    /// The point at the centre of a cell.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when the cell is not in the space.
    fn centre_of(&self, cell: usize) -> Result<Vec<f64>>;

    /// The cell containing a point, or `None` when the point lies outside a bounded space or is not finite. Wrapping dimensions fold the point back into range.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when the point does not have [`Space::dimensions`] coordinates or has no cell by construction (the zero vector on a sphere).
    fn cell_containing(&self, point: &[f64]) -> Result<Option<usize>>;

    /// The number of cells.
    fn cell_count(&self) -> usize {
        self.topology().cell_count()
    }

    /// The neighbours of a cell, as [`Topology::neighbours`].
    fn neighbours(&self, cell: usize) -> &[usize] {
        self.topology().neighbours(cell)
    }

    /// The number of cells along each axis of a cubic lattice, in axis order; empty for a space without axes, such as a hexagonal lattice or a sphere.
    fn axis_sizes(&self) -> Vec<usize> {
        Vec::new()
    }
}

/// Checks that a point has the space's number of coordinates.
pub(crate) fn check_dimensions(point: &[f64], dimensions: usize) -> Result<()> {
    if point.len() == dimensions {
        Ok(())
    } else {
        Err(Error::InvalidArgument(format!(
            "expected {dimensions} coordinates, received {}",
            point.len()
        )))
    }
}

/// The coordinates of a point of a space of `N` dimensions, as a fixed-size array.
///
/// # Errors
///
/// [`Error::InvalidArgument`] when the point does not have `N` coordinates.
pub fn coordinates<const N: usize>(point: &[f64]) -> Result<[f64; N]> {
    <[f64; N]>::try_from(point).map_err(|_| {
        Error::InvalidArgument(format!("expected {N} coordinates, received {}", point.len()))
    })
}

/// The reference's wrapping fold `((value % size) + size) % size` of an integer-valued double, in double arithmetic.
pub(crate) fn fold_wrapped(value: f64, size: f64) -> f64 {
    ((value % size) + size) % size
}

/// The error for a cell outside a space.
pub(crate) fn no_cell(cell: usize) -> Error {
    Error::OutOfRange(format!("no cell {cell}"))
}
