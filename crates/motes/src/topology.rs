//! The neighbour relation, multi-channel links, and the implicit v3 [`Space`] trait every space implements.

use crate::continuous::ContinuousSpace;
use crate::error::{Error, Result};
use crate::js;
use crate::pen::same_bits;
use std::borrow::Cow;

/// Canonical cell identifier across every space, always at most [`MAX_CELL_ID`] (`2^53 - 1`) for exact IEEE-754 interoperability across Rust, Python, JavaScript, WebAssembly, and JSON.
pub type CellId = u64;

/// Largest valid [`CellId`] (`2^53 - 1`).
pub const MAX_CELL_ID: u64 = (1_u64 << 53) - 1;

/// A directed link leaving a cell on a channel, carrying a propagation delay in ticks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Link {
    /// Destination cell.
    pub target: CellId,
    /// Channel identifier (`0` is local surface adjacency; higher numbers carry rivers, stays, monorails, docks, or comms).
    pub channel: u16,
    /// Propagation delay in ticks (`0` for immediate adjacency).
    pub delay: u32,
}

impl Link {
    /// Creates a directed link.
    #[must_use]
    pub const fn new(target: CellId, channel: u16, delay: u32) -> Self {
        Self { target, channel, delay }
    }
}

/// Summary of one axis of a cubic lattice, for describing a space without leaking implementation details.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "search", derive(serde::Serialize, serde::Deserialize))]
pub struct AxisSummary {
    /// Number of cells along the axis.
    pub size: u64,
    /// Whether the axis wraps around.
    pub wrap: bool,
}

/// Summary of one axis of a [`ContinuousSpace`].
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "search", derive(serde::Serialize, serde::Deserialize))]
pub struct ContinuousAxisSummary {
    /// The length of the axis: coordinates lie in `[0, extent)`.
    pub extent: f64,
    /// Whether the axis wraps around.
    pub wrap: bool,
}

/// Metadata describing a [`crate::topopolis::TopopolisSpace`].
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "search", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "search", serde(rename_all = "camelCase"))]
pub struct TopopolisMeta {
    /// Number of loops around the star (`p` in the torus knot).
    pub strands: u32,
    /// Number of meridional twists (`q` in the torus knot, coprime to `strands`).
    pub twists: u32,
    /// Number of structural segments around the continuous loop.
    pub segments: u64,
    /// Axial length of each segment in miles.
    pub segment_length_miles: f64,
    /// Inner cylinder radius in miles.
    pub tube_radius_miles: f64,
    /// Mean orbital radius around the star in AU.
    pub orbit_radius_au: f64,
    /// Torus-knot braid minor radius in AU.
    pub braid_radius_au: f64,
    /// Axial patch cells per segment.
    pub axial_cells: u32,
    /// Circumferential patch cells around the cylinder.
    pub circumferential_cells: u32,
    /// Radial shells per segment position.
    pub radial_shells: u32,
}

/// Metadata describing an [`crate::orbital::OrbitalSystemSpace`].
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "search", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "search", serde(rename_all = "camelCase"))]
pub struct OrbitalSystemMeta {
    /// Central star name.
    pub star_name: String,
    /// Number of discrete celestial bodies (star + planets).
    pub body_count: u32,
    /// Number of macro topopolis sectors around the knot.
    pub topopolis_sectors: u32,
    /// Number of outer-shell space docks.
    pub dock_count: u32,
}

/// Structural descriptor of any [`Space`].
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "search", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "search", serde(tag = "kind", rename_all = "camelCase"))]
pub enum SpaceKind {
    /// An N-dimensional cubic lattice.
    Cubic {
        /// Axes in coordinate order.
        axes: Vec<AxisSummary>,
    },
    /// A 2D axial hexagonal lattice.
    Hex {
        /// Columns along `q`.
        columns: u64,
        /// Rows along `r`.
        rows: u64,
        /// Whether `q` wraps.
        wrap_q: bool,
        /// Whether `r` wraps.
        wrap_r: bool,
    },
    /// A subdivided icosahedral geodesic sphere.
    Geodesic {
        /// Edge subdivision frequency.
        frequency: u32,
    },
    /// An explicit graph/network of nodes.
    Network {
        /// Number of nodes.
        node_count: u64,
    },
    /// A continuous torus-knot topopolis megastructure.
    Topopolis(TopopolisMeta),
    /// A stellar system with orbiting planets, topopolis sectors, and space docks.
    OrbitalSystem(OrbitalSystemMeta),
    /// An N-dimensional continuous space binned into uniform cells.
    Continuous {
        /// Axes in coordinate order.
        axes: Vec<ContinuousAxisSummary>,
        /// The side of a bin along every axis.
        bin: f64,
    },
}

/// Explicit compressed-sparse-row (CSR) neighbour relation for small graphs, geodesic meshes, or bounded materialisations.
///
/// The edges leaving cell `c` are the contiguous range `row_start[c]..row_start[c + 1]` of `targets`.
/// Every topology holds these invariants: a cell is never its own neighbour; the targets of a row are distinct and ascending; and the relation is symmetric, with `reverse_edge` mapping each edge to its opposite.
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
    cell_count: CellId,
    row_start: Vec<usize>,
    targets: Vec<CellId>,
    sources: Vec<CellId>,
    reverse_edge: Vec<usize>,
}

impl Topology {
    /// Builds the compressed-row form from one neighbour list per cell.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when a list names a cell outside the space or the cell itself, is not strictly ascending, or the relation is not symmetric.
    pub fn from_neighbour_lists(lists: &[Vec<CellId>]) -> Result<Self> {
        let cell_count = js::usize_to_cell(lists.len())?;
        let mut row_start = Vec::with_capacity(lists.len() + 1);
        let mut targets = Vec::new();
        let mut sources = Vec::new();
        row_start.push(0);
        for (cell_index, list) in lists.iter().enumerate() {
            let cell = js::usize_to_cell(cell_index)?;
            let mut previous: Option<CellId> = None;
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
            let to_idx = js::cell_to_usize(to).map_err(|_| outside())?;
            let start = row_start.get(to_idx).copied().ok_or_else(outside)?;
            let end = row_start.get(to_idx + 1).copied().ok_or_else(outside)?;
            let row = targets.get(start..end).ok_or_else(outside)?;
            let offset = row.binary_search(&from).map_err(|_| {
                Error::InvalidSpec(format!("cell {from} lists {to} but {to} does not list it back"))
            })?;
            reverse_edge.push(start + offset);
        }
        Ok(Self { cell_count, row_start, targets, sources, reverse_edge })
    }

    /// Materialises a bounded explicit CSR [`Topology`] from any [`Space`].
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `space.cell_count() > max_cells` or does not fit `usize`.
    pub fn materialize(space: &dyn Space, max_cells: u64) -> Result<Self> {
        let count = space.cell_count();
        if count > max_cells {
            return Err(Error::OutOfRange(format!(
                "cannot materialise topology of {count} cells (limit {max_cells})"
            )));
        }
        let len = js::cell_to_usize(count)?;
        let mut lists = Vec::with_capacity(len);
        for cell in 0..count {
            let mut neighbours = Vec::new();
            space.neighbours_into(cell, &mut neighbours)?;
            lists.push(neighbours);
        }
        Self::from_neighbour_lists(&lists)
    }

    /// The number of cells. Cells are the integers `0..cell_count`.
    #[must_use]
    pub const fn cell_count(&self) -> u64 {
        self.cell_count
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
    pub fn targets(&self) -> &[CellId] {
        &self.targets
    }

    /// The cell each edge leaves from.
    #[must_use]
    pub fn sources(&self) -> &[CellId] {
        &self.sources
    }

    /// The edge from `targets[e]` back to `sources[e]`, so `reverse_edge[reverse_edge[e]] == e`.
    #[must_use]
    pub fn reverse_edge(&self) -> &[usize] {
        &self.reverse_edge
    }

    /// The distinct neighbours of a cell in ascending order, never including the cell; empty for a cell outside the space.
    #[must_use]
    pub fn neighbours(&self, cell: CellId) -> &[CellId] {
        let Ok(index) = usize::try_from(cell) else {
            return &[];
        };
        let (Some(&start), Some(&end)) = (self.row_start.get(index), self.row_start.get(index + 1))
        else {
            return &[];
        };
        let Some(row) = self.targets.get(start..end) else {
            return &[];
        };
        row
    }
}

/// An implicit or explicit topology with a continuous embedding.
///
/// Implementations must be pure: the same cell or point always gives the same answer, which is what lets a snapshot be restored on any machine and lets spaces of up to `2^53 - 1` cells operate in O(1) memory.
pub trait Space: Send + Sync {
    /// The number of cells, at most [`MAX_CELL_ID`].
    fn cell_count(&self) -> u64;

    /// The number of coordinates of a point in the simulation embedding.
    fn dimensions(&self) -> usize;

    /// The point at the centre of a cell.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when the cell is not in the space.
    fn centre_of(&self, cell: CellId) -> Result<Vec<f64>>;

    /// The cell containing a point, or `None` when the point lies outside a bounded space or is not finite. Wrapping dimensions fold the point back into range.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when the point does not have [`Space::dimensions`] coordinates or has no cell by construction (the zero vector on a sphere).
    fn cell_containing(&self, point: &[f64]) -> Result<Option<CellId>>;

    /// Appends the local channel-0 neighbours of `cell` into `out` in strictly ascending order, symmetric and never including `cell`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `cell >= cell_count()`.
    fn neighbours_into(&self, cell: CellId, out: &mut Vec<CellId>) -> Result<()>;

    /// The local neighbours of a cell in ascending order.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `cell >= cell_count()`.
    fn neighbours(&self, cell: CellId) -> Result<Vec<CellId>> {
        let mut out = Vec::new();
        self.neighbours_into(cell, &mut out)?;
        Ok(out)
    }

    /// Appends non-local or multi-channel links leaving `cell` into `out`, optionally filtered by `channel`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `cell >= cell_count()`.
    fn links_into(&self, cell: CellId, channel: Option<u16>, out: &mut Vec<Link>) -> Result<()> {
        let _ = (channel, out);
        if cell >= self.cell_count() {
            return Err(no_cell(cell));
        }
        Ok(())
    }

    /// Non-local or multi-channel links leaving `cell`.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when `cell >= cell_count()`.
    fn links(&self, cell: CellId, channel: Option<u16>) -> Result<Vec<Link>> {
        let mut out = Vec::new();
        self.links_into(cell, channel, &mut out)?;
        Ok(out)
    }

    /// The explicit CSR [`Topology`] if this space stores one eagerly.
    fn dense_topology(&self) -> Option<&Topology> {
        None
    }

    /// Structural metadata describing this space.
    fn kind(&self) -> SpaceKind;

    /// The number of cells along each axis of a cubic lattice, in axis order; empty for a space without cubic axes.
    fn axis_sizes(&self) -> Vec<u64> {
        Vec::new()
    }

    /// The position a free mote asked to be at `point` is stored at: unchanged by default, and in a [`ContinuousSpace`] folded along each wrapped axis. A space that changes the point folds idempotently, so folding a stored position again leaves it unchanged.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidArgument`] when the space cannot hold the point: in a [`ContinuousSpace`], a point with the wrong number of coordinates, a coordinate that is not finite, or one outside a bounded axis.
    fn fold_point<'point>(&self, point: &'point [f64]) -> Result<Cow<'point, [f64]>> {
        Ok(Cow::Borrowed(point))
    }

    /// This space as a [`ContinuousSpace`], which answers radius queries, or `None` for a space of discrete cells.
    fn as_continuous(&self) -> Option<&ContinuousSpace> {
        None
    }

    /// The straight pieces, each a start and an end, of the stroke a pen draws when a free mote moves from the stored position `from` to the stored position `to`.
    ///
    /// By default the stroke joins the centres of the cells holding the two ends in one piece. A cubic or hexagonal lattice also joins cell centres (in axial coordinates on a hexagonal lattice, mapped to the plane afterwards), and a [`ContinuousSpace`] joins the positions themselves; on both, a wrapped axis is crossed the shorter way round, exactly half the axis going straight, and the stroke is cut where it meets the seam (at `-0.5` and `size - 0.5` on a lattice, `0` and the extent in a continuous space) at `t = (seam - from) / delta`, the other axes at `from + t * delta`, with every later piece shifted back by the lengths of the axes crossed and the last piece ending at `to`. The stroke is empty when either end lies in no cell, and a piece whose ends are equal is left out, so a move within one cell of a lattice draws nothing.
    ///
    /// # Errors
    ///
    /// As [`Space::cell_containing`] and [`Space::centre_of`].
    fn stroke_pieces(&self, from: &[f64], to: &[f64]) -> Result<Vec<(Vec<f64>, Vec<f64>)>> {
        let (Some(start), Some(end)) = (self.cell_containing(from)?, self.cell_containing(to)?)
        else {
            return Ok(Vec::new());
        };
        let (start, end) = (self.centre_of(start)?, self.centre_of(end)?);
        Ok(if same_bits(&start, &end) { Vec::new() } else { vec![(start, end)] })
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
pub(crate) fn no_cell(cell: CellId) -> Error {
    Error::OutOfRange(format!("no cell {cell}"))
}

/// Checks that `count` fits in [`MAX_CELL_ID`].
pub(crate) fn check_cell_limit(count: u64) -> Result<u64> {
    if count <= MAX_CELL_ID {
        Ok(count)
    } else {
        Err(Error::InvalidSpec(format!(
            "cell count {count} exceeds the 53-bit limit ({MAX_CELL_ID})"
        )))
    }
}

/// Sorts and deduplicates elements appended to `out` from `start` onwards without allocating a set.
pub(crate) fn sort_and_dedup_tail(out: &mut Vec<CellId>, start: usize) {
    let Some(tail) = out.get_mut(start..) else {
        return;
    };
    tail.sort_unstable();
    let mut write = 0_usize;
    let mut last: Option<CellId> = None;
    for read in 0..tail.len() {
        let Some(&val) = tail.get(read) else {
            continue;
        };
        if last == Some(val) {
            continue;
        }
        last = Some(val);
        if write != read
            && let Some(slot) = tail.get_mut(write)
        {
            *slot = val;
        }
        write += 1;
    }
    out.truncate(start + write);
}
