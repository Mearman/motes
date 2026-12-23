//! The spaces a world can live in: cubic lattices, hexagonal lattices, geodesic spheres, explicit networks, torus-knot topopoleis, orbital systems and continuous N-dimensional spaces.

use crate::errors::{ValidCellId, py_result};
use crate::functions::Rng;
use crate::scenario::{loads, read};
use motes::continuous::{
    ContinuousAxis as EngineContinuousAxis, ContinuousSpace as EngineContinuous,
};
use motes::cubic::{Axis as EngineAxis, CubicLattice as EngineCubic, Neighbourhood};
use motes::geodesic::GeodesicSphere as EngineSphere;
use motes::hex::{HexLattice as EngineHex, HexLatticeOptions};
use motes::network::NetworkSpace as EngineNetwork;
use motes::orbital::{
    OrbitalBodyKind as EngineBodyKind, OrbitalBodySpec as EngineBodySpec,
    OrbitalSystemSpace as EngineOrbital,
};
use motes::topology::{
    AxisSummary, CellId, ContinuousAxisSummary, Link as EngineLink, OrbitalSystemMeta, Space,
    SpaceKind as EngineSpaceKind, Topology as EngineTopology, TopopolisMeta,
};
use motes::topopolis::{
    DEFAULT_SECONDS_PER_TICK, TopopolisCoord as EngineTopoCoord, TopopolisSpace as EngineTopopolis,
    TopopolisSpec as EngineTopoSpec,
};
use motes::{Error, cells_within};
use motes_host::projection::{OrbitalRequest, project_orbital};
use pyo3::exceptions::PyTypeError;
use pyo3::prelude::*;
use pyo3::types::{PyDict, PyList, PyTuple};
use std::sync::Arc;

const MAX_EAGER_EDGES_CELLS: u64 = 65_536;

/// One axis of a cubic lattice: its number of cells and whether it wraps round into a torus.
#[pyclass(frozen, module = "motes", eq, from_py_object)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Axis {
    /// The number of cells along the axis.
    #[pyo3(get)]
    size: u64,
    /// Whether the axis wraps round.
    #[pyo3(get)]
    wrap: bool,
}

#[pymethods]
impl Axis {
    #[new]
    #[pyo3(signature = (size, *, wrap = false))]
    const fn new(size: ValidCellId, wrap: bool) -> Self {
        Self { size: size.0, wrap }
    }

    fn __repr__(&self) -> String {
        format!("Axis(size={}, wrap={})", self.size, if self.wrap { "True" } else { "False" })
    }
}

/// One axis of a continuous space: its length, and whether it wraps round so that a coordinate past one end re-enters at the other.
#[pyclass(frozen, module = "motes", eq, from_py_object)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ContinuousAxis {
    /// The length of the axis: coordinates lie in `[0, extent)`.
    #[pyo3(get)]
    extent: f64,
    /// Whether the axis wraps round.
    #[pyo3(get)]
    wrap: bool,
}

impl From<ContinuousAxisSummary> for ContinuousAxis {
    fn from(axis: ContinuousAxisSummary) -> Self {
        Self { extent: axis.extent, wrap: axis.wrap }
    }
}

#[pymethods]
impl ContinuousAxis {
    #[new]
    #[pyo3(signature = (extent, *, wrap = false))]
    const fn new(extent: f64, wrap: bool) -> Self {
        Self { extent, wrap }
    }

    fn __repr__(&self) -> String {
        format!(
            "ContinuousAxis(extent={:?}, wrap={})",
            self.extent,
            if self.wrap { "True" } else { "False" }
        )
    }
}

/// A directed link leaving a cell on a channel, carrying a propagation delay in ticks.
#[pyclass(frozen, module = "motes", eq, ord, from_py_object)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Link {
    /// Destination cell.
    #[pyo3(get)]
    target: CellId,
    /// Channel identifier.
    #[pyo3(get)]
    channel: u16,
    /// Propagation delay in ticks.
    #[pyo3(get)]
    delay: u32,
}

impl From<EngineLink> for Link {
    fn from(link: EngineLink) -> Self {
        Self { target: link.target, channel: link.channel, delay: link.delay }
    }
}

impl Link {
    pub(crate) const fn to_engine(self) -> EngineLink {
        EngineLink { target: self.target, channel: self.channel, delay: self.delay }
    }
}

#[pymethods]
impl Link {
    #[new]
    #[pyo3(signature = (target, channel = 0, delay = 0))]
    const fn new(target: ValidCellId, channel: u16, delay: u32) -> Self {
        Self { target: target.0, channel, delay }
    }

    fn __repr__(&self) -> String {
        format!("Link(target={}, channel={}, delay={})", self.target, self.channel, self.delay)
    }
}

/// Structural descriptor of any space.
#[pyclass(frozen, module = "motes", eq, from_py_object)]
#[derive(Debug, Clone, PartialEq)]
pub struct SpaceKind {
    inner: EngineSpaceKind,
}

impl SpaceKind {
    fn topopolis_dict<'py>(py: Python<'py>, meta: &TopopolisMeta) -> PyResult<Bound<'py, PyDict>> {
        let dict = PyDict::new(py);
        dict.set_item("kind", "topopolis")?;
        dict.set_item("strands", meta.strands)?;
        dict.set_item("twists", meta.twists)?;
        dict.set_item("segments", meta.segments)?;
        dict.set_item("segmentLengthMiles", meta.segment_length_miles)?;
        dict.set_item("tubeRadiusMiles", meta.tube_radius_miles)?;
        dict.set_item("orbitRadiusAu", meta.orbit_radius_au)?;
        dict.set_item("braidRadiusAu", meta.braid_radius_au)?;
        dict.set_item("axialCells", meta.axial_cells)?;
        dict.set_item("circumferentialCells", meta.circumferential_cells)?;
        dict.set_item("radialShells", meta.radial_shells)?;
        Ok(dict)
    }

    const fn meta(&self) -> Option<&TopopolisMeta> {
        match &self.inner {
            EngineSpaceKind::Topopolis(meta) => Some(meta),
            _ => None,
        }
    }

    const fn orbital_meta(&self) -> Option<&OrbitalSystemMeta> {
        match &self.inner {
            EngineSpaceKind::OrbitalSystem(meta) => Some(meta),
            _ => None,
        }
    }
}

#[pymethods]
impl SpaceKind {
    /// Creates a cubic `SpaceKind`.
    #[staticmethod]
    fn cubic(axes: Vec<Axis>) -> Self {
        Self {
            inner: EngineSpaceKind::Cubic {
                axes: axes
                    .into_iter()
                    .map(|a| AxisSummary { size: a.size, wrap: a.wrap })
                    .collect(),
            },
        }
    }

    /// Creates a hexagonal `SpaceKind`.
    #[staticmethod]
    #[pyo3(signature = (columns, rows, *, wrap_q = false, wrap_r = false))]
    const fn hex(columns: ValidCellId, rows: ValidCellId, wrap_q: bool, wrap_r: bool) -> Self {
        Self { inner: EngineSpaceKind::Hex { columns: columns.0, rows: rows.0, wrap_q, wrap_r } }
    }

    /// Creates a geodesic `SpaceKind`.
    #[staticmethod]
    const fn geodesic(frequency: u32) -> Self {
        Self { inner: EngineSpaceKind::Geodesic { frequency } }
    }

    /// Creates a network `SpaceKind`.
    #[staticmethod]
    const fn network(node_count: ValidCellId) -> Self {
        Self { inner: EngineSpaceKind::Network { node_count: node_count.0 } }
    }

    /// Creates a topopolis `SpaceKind` from a `TopopolisSpec`.
    #[staticmethod]
    const fn topopolis(spec: &TopopolisSpec) -> Self {
        Self {
            inner: EngineSpaceKind::Topopolis(TopopolisMeta {
                strands: spec.spec.strands,
                twists: spec.spec.twists,
                segments: spec.spec.segments,
                segment_length_miles: spec.spec.segment_length_miles,
                tube_radius_miles: spec.spec.tube_radius_miles,
                orbit_radius_au: spec.spec.orbit_radius_au,
                braid_radius_au: spec.spec.braid_radius_au,
                axial_cells: spec.spec.axial_cells,
                circumferential_cells: spec.spec.circumferential_cells,
                radial_shells: spec.spec.radial_shells,
            }),
        }
    }

    /// Creates a continuous `SpaceKind` from its axes and the side of its bins.
    #[staticmethod]
    #[pyo3(name = "continuous")]
    fn continuous_kind(axes: Vec<ContinuousAxis>, bin_size: f64) -> Self {
        Self {
            inner: EngineSpaceKind::Continuous {
                axes: axes
                    .into_iter()
                    .map(|axis| ContinuousAxisSummary { extent: axis.extent, wrap: axis.wrap })
                    .collect(),
                bin: bin_size,
            },
        }
    }

    /// Creates an orbital-system `SpaceKind`.
    #[staticmethod]
    const fn orbital_system(
        star_name: String,
        body_count: u32,
        topopolis_sectors: u32,
        dock_count: u32,
    ) -> Self {
        Self {
            inner: EngineSpaceKind::OrbitalSystem(OrbitalSystemMeta {
                star_name,
                body_count,
                topopolis_sectors,
                dock_count,
            }),
        }
    }

    /// The discriminant tag (`"cubic"`, `"hex"`, `"geodesic"`, `"network"`, `"topopolis"`, `"orbitalSystem"`, or `"continuous"`).
    #[getter]
    const fn kind(&self) -> &'static str {
        match &self.inner {
            EngineSpaceKind::Cubic { .. } => "cubic",
            EngineSpaceKind::Hex { .. } => "hex",
            EngineSpaceKind::Geodesic { .. } => "geodesic",
            EngineSpaceKind::Network { .. } => "network",
            EngineSpaceKind::Topopolis(_) => "topopolis",
            EngineSpaceKind::OrbitalSystem(_) => "orbitalSystem",
            EngineSpaceKind::Continuous { .. } => "continuous",
        }
    }

    /// The axes of a cubic lattice, or None.
    #[getter]
    fn axes(&self) -> Option<Vec<Axis>> {
        match &self.inner {
            EngineSpaceKind::Cubic { axes } => {
                Some(axes.iter().map(|a| Axis { size: a.size, wrap: a.wrap }).collect())
            }
            _ => None,
        }
    }

    /// The axes of a continuous space, or None.
    #[getter]
    fn continuous_axes(&self) -> Option<Vec<ContinuousAxis>> {
        match &self.inner {
            EngineSpaceKind::Continuous { axes, .. } => {
                Some(axes.iter().copied().map(ContinuousAxis::from).collect())
            }
            _ => None,
        }
    }

    /// The side of a bin of a continuous space, or None.
    #[getter]
    const fn bin(&self) -> Option<f64> {
        match &self.inner {
            EngineSpaceKind::Continuous { bin, .. } => Some(*bin),
            _ => None,
        }
    }

    /// The column count of a hexagonal lattice, or None.
    #[getter]
    const fn columns(&self) -> Option<u64> {
        match &self.inner {
            EngineSpaceKind::Hex { columns, .. } => Some(*columns),
            _ => None,
        }
    }

    /// The row count of a hexagonal lattice, or None.
    #[getter]
    const fn rows(&self) -> Option<u64> {
        match &self.inner {
            EngineSpaceKind::Hex { rows, .. } => Some(*rows),
            _ => None,
        }
    }

    /// Whether a hexagonal lattice wraps along q, or None.
    #[getter]
    const fn wrap_q(&self) -> Option<bool> {
        match &self.inner {
            EngineSpaceKind::Hex { wrap_q, .. } => Some(*wrap_q),
            _ => None,
        }
    }

    /// Whether a hexagonal lattice wraps along r, or None.
    #[getter]
    const fn wrap_r(&self) -> Option<bool> {
        match &self.inner {
            EngineSpaceKind::Hex { wrap_r, .. } => Some(*wrap_r),
            _ => None,
        }
    }

    /// The subdivision frequency of a geodesic sphere, or None.
    #[getter]
    const fn frequency(&self) -> Option<u32> {
        match &self.inner {
            EngineSpaceKind::Geodesic { frequency } => Some(*frequency),
            _ => None,
        }
    }

    /// The node count of a network space, or None.
    #[getter]
    const fn node_count(&self) -> Option<u64> {
        match &self.inner {
            EngineSpaceKind::Network { node_count } => Some(*node_count),
            _ => None,
        }
    }

    /// Torus-knot strands of a topopolis, or None.
    #[getter]
    fn strands(&self) -> Option<u32> {
        self.meta().map(|m| m.strands)
    }

    /// Torus-knot twists of a topopolis, or None.
    #[getter]
    fn twists(&self) -> Option<u32> {
        self.meta().map(|m| m.twists)
    }

    /// Segment count of a topopolis, or None.
    #[getter]
    fn segments(&self) -> Option<u64> {
        self.meta().map(|m| m.segments)
    }

    /// Segment length in miles of a topopolis, or None.
    #[getter]
    fn segment_length_miles(&self) -> Option<f64> {
        self.meta().map(|m| m.segment_length_miles)
    }

    /// Tube radius in miles of a topopolis, or None.
    #[getter]
    fn tube_radius_miles(&self) -> Option<f64> {
        self.meta().map(|m| m.tube_radius_miles)
    }

    /// Mean orbital radius in AU of a topopolis, or None.
    #[getter]
    fn orbit_radius_au(&self) -> Option<f64> {
        self.meta().map(|m| m.orbit_radius_au)
    }

    /// Braid minor radius in AU of a topopolis, or None.
    #[getter]
    fn braid_radius_au(&self) -> Option<f64> {
        self.meta().map(|m| m.braid_radius_au)
    }

    /// Axial cells per segment of a topopolis, or None.
    #[getter]
    fn axial_cells(&self) -> Option<u32> {
        self.meta().map(|m| m.axial_cells)
    }

    /// Circumferential cells of a topopolis, or None.
    #[getter]
    fn circumferential_cells(&self) -> Option<u32> {
        self.meta().map(|m| m.circumferential_cells)
    }

    /// Radial shells of a topopolis, or None.
    #[getter]
    fn radial_shells(&self) -> Option<u32> {
        self.meta().map(|m| m.radial_shells)
    }

    /// Central star name of an orbital system, or None.
    #[getter]
    fn star_name(&self) -> Option<String> {
        self.orbital_meta().map(|m| m.star_name.clone())
    }

    /// Celestial body count of an orbital system, or None.
    #[getter]
    fn body_count(&self) -> Option<u32> {
        self.orbital_meta().map(|m| m.body_count)
    }

    /// Macro topopolis sector count of an orbital system, or None.
    #[getter]
    fn topopolis_sectors(&self) -> Option<u32> {
        self.orbital_meta().map(|m| m.topopolis_sectors)
    }

    /// Outer-shell space dock count of an orbital system, or None.
    #[getter]
    fn dock_count(&self) -> Option<u32> {
        self.orbital_meta().map(|m| m.dock_count)
    }

    /// Converts this space kind into a plain dict matching `SpaceDescription["spaceKind"]`.
    fn to_dict<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyDict>> {
        let dict = PyDict::new(py);
        match &self.inner {
            EngineSpaceKind::Cubic { axes } => {
                dict.set_item("kind", "cubic")?;
                let list = PyList::empty(py);
                for axis in axes {
                    let entry = PyDict::new(py);
                    entry.set_item("size", axis.size)?;
                    entry.set_item("wrap", axis.wrap)?;
                    list.append(entry)?;
                }
                dict.set_item("axes", list)?;
            }
            EngineSpaceKind::Hex { columns, rows, wrap_q, wrap_r } => {
                dict.set_item("kind", "hex")?;
                dict.set_item("columns", columns)?;
                dict.set_item("rows", rows)?;
                dict.set_item("wrap_q", wrap_q)?;
                dict.set_item("wrap_r", wrap_r)?;
            }
            EngineSpaceKind::Geodesic { frequency } => {
                dict.set_item("kind", "geodesic")?;
                dict.set_item("frequency", frequency)?;
            }
            EngineSpaceKind::Network { node_count } => {
                dict.set_item("kind", "network")?;
                dict.set_item("node_count", node_count)?;
            }
            EngineSpaceKind::Topopolis(meta) => return Self::topopolis_dict(py, meta),
            EngineSpaceKind::OrbitalSystem(meta) => {
                dict.set_item("kind", "orbitalSystem")?;
                dict.set_item("starName", &meta.star_name)?;
                dict.set_item("bodyCount", meta.body_count)?;
                dict.set_item("topopolisSectors", meta.topopolis_sectors)?;
                dict.set_item("dockCount", meta.dock_count)?;
            }
            EngineSpaceKind::Continuous { axes, bin } => {
                dict.set_item("kind", "continuous")?;
                let list = PyList::empty(py);
                for axis in axes {
                    let entry = PyDict::new(py);
                    entry.set_item("extent", axis.extent)?;
                    entry.set_item("wrap", axis.wrap)?;
                    list.append(entry)?;
                }
                dict.set_item("axes", list)?;
                dict.set_item("bin", bin)?;
            }
        }
        Ok(dict)
    }

    fn __repr__(&self) -> String {
        format!("SpaceKind({:?})", self.inner)
    }
}

/// Explicit compressed-sparse-row (CSR) neighbour relation for small graphs, geodesic meshes, or bounded materialisations.
#[pyclass(frozen, module = "motes", eq, from_py_object)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Topology {
    inner: EngineTopology,
}

#[pymethods]
impl Topology {
    #[new]
    fn new(lists: Vec<Vec<ValidCellId>>) -> PyResult<Self> {
        let converted: Vec<Vec<CellId>> =
            lists.into_iter().map(|row| row.into_iter().map(|c| c.0).collect()).collect();
        Ok(Self { inner: py_result(EngineTopology::from_neighbour_lists(&converted))? })
    }

    /// Builds a CSR topology from one ascending neighbour list per cell.
    #[staticmethod]
    fn from_neighbour_lists(lists: Vec<Vec<ValidCellId>>) -> PyResult<Self> {
        Self::new(lists)
    }

    /// Materialises a bounded CSR topology from any space up to `max_cells`.
    #[staticmethod]
    #[pyo3(signature = (space, max_cells = ValidCellId(65_536)))]
    fn materialize(space: &Bound<'_, PyAny>, max_cells: ValidCellId) -> PyResult<Self> {
        let shared = shared_space(space)?;
        Ok(Self { inner: py_result(EngineTopology::materialize(shared.as_ref(), max_cells.0))? })
    }

    /// The number of cells.
    #[getter]
    const fn cell_count(&self) -> u64 {
        self.inner.cell_count()
    }

    /// The number of directed edges.
    #[getter]
    const fn edge_count(&self) -> usize {
        self.inner.edge_count()
    }

    /// Length `cell_count + 1`: the edges leaving cell `c` are `row_start[c]..row_start[c + 1]`.
    #[getter]
    fn row_start(&self) -> Vec<usize> {
        self.inner.row_start().to_vec()
    }

    /// The cell each edge arrives at.
    #[getter]
    fn targets(&self) -> Vec<CellId> {
        self.inner.targets().to_vec()
    }

    /// The cell each edge leaves from.
    #[getter]
    fn sources(&self) -> Vec<CellId> {
        self.inner.sources().to_vec()
    }

    /// The reverse edge index of each edge.
    #[getter]
    fn reverse_edge(&self) -> Vec<usize> {
        self.inner.reverse_edge().to_vec()
    }

    /// The distinct neighbours of a cell in ascending order.
    fn neighbours(&self, cell: ValidCellId) -> Vec<CellId> {
        self.inner.neighbours(cell.0).to_vec()
    }
}

/// The queries every space answers, shared by the space classes.
fn space_of(space: &dyn Space) -> &dyn Space {
    space
}

/// Computes directed edge count, either from an explicit dense topology or by summing degrees on small spaces.
fn count_edges(space: &dyn Space) -> PyResult<usize> {
    if let Some(topology) = space.dense_topology() {
        return Ok(topology.edge_count());
    }
    let count = space.cell_count();
    if count > MAX_EAGER_EDGES_CELLS {
        return py_result(Err(Error::NotAllowed(format!(
            "cannot count edges eagerly over {count} cells (limit {MAX_EAGER_EDGES_CELLS})"
        ))));
    }
    let mut total: usize = 0;
    let mut scratch = Vec::new();
    for cell in 0..count {
        scratch.clear();
        py_result(space.neighbours_into(cell, &mut scratch))?;
        total += scratch.len();
    }
    Ok(total)
}

/// A space whose cells sit on an N-dimensional integer grid. The first axis varies fastest in the cell numbering, a cell's centre is its integer coordinates, and a point belongs to the cell whose centre is nearest.
#[pyclass(frozen, module = "motes")]
#[derive(Debug, Clone)]
pub struct CubicLattice {
    lattice: Arc<EngineCubic>,
}

/// A hexagonal lattice in axial coordinates, each axis optionally wrapping.
#[pyclass(frozen, module = "motes")]
#[derive(Debug, Clone)]
pub struct HexLattice {
    lattice: Arc<EngineHex>,
}

/// A sphere tiled by a subdivided icosahedron: twelve pentagonal cells and hexagons between them.
#[pyclass(frozen, module = "motes")]
#[derive(Debug, Clone)]
pub struct GeodesicSphere {
    sphere: Arc<EngineSphere>,
}

/// A ring of nodes each linked to its nearest neighbours, some links rewired to random nodes: the cells are the nodes and a point is a node's index.
#[pyclass(frozen, module = "motes")]
#[derive(Debug, Clone)]
pub struct SmallWorld {
    network: Arc<EngineNetwork>,
}

/// An explicit graph of nodes embedded in N-dimensional space with optional multi-channel delayed links.
#[pyclass(frozen, module = "motes")]
#[derive(Debug, Clone)]
pub struct NetworkSpace {
    network: Arc<EngineNetwork>,
}

/// An N-dimensional continuous space: a point is any finite coordinate per axis in `[0, extent)`, held exactly, folded back into range along a wrapped axis and refused outside a bounded one. Its cells are uniform bins of side `bin`, numbered with the first axis varying fastest; two bins are neighbours when they touch.
#[pyclass(frozen, module = "motes")]
#[derive(Debug, Clone)]
pub struct ContinuousSpace {
    space: Arc<EngineContinuous>,
}

/// Integer coordinates of one cell inside a `TopopolisSpace`.
#[pyclass(frozen, module = "motes", eq, ord, from_py_object)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct TopopolisCoord {
    /// Segment index in `0..segments`.
    #[pyo3(get)]
    segment: u64,
    /// Axial patch index within the segment.
    #[pyo3(get)]
    axial: u32,
    /// Circumferential patch index around the cylinder.
    #[pyo3(get)]
    circ: u32,
    /// Radial shell index.
    #[pyo3(get)]
    shell: u32,
}

impl From<EngineTopoCoord> for TopopolisCoord {
    fn from(c: EngineTopoCoord) -> Self {
        Self { segment: c.segment, axial: c.axial, circ: c.circ, shell: c.shell }
    }
}

#[pymethods]
impl TopopolisCoord {
    #[new]
    #[pyo3(signature = (segment, axial = 0, circ = 0, shell = 0))]
    const fn new(segment: ValidCellId, axial: u32, circ: u32, shell: u32) -> Self {
        Self { segment: segment.0, axial, circ, shell }
    }

    fn __repr__(&self) -> String {
        format!(
            "TopopolisCoord(segment={}, axial={}, circ={}, shell={})",
            self.segment, self.axial, self.circ, self.shell
        )
    }
}

/// Specification of a torus-knot topopolis megastructure.
#[pyclass(frozen, module = "motes", eq, from_py_object)]
#[derive(Debug, Clone, PartialEq)]
pub struct TopopolisSpec {
    spec: EngineTopoSpec,
}

/// The parameters of `TopopolisSpec(...)` in positional order; the defaults are in `TopopolisSpec::new`, and `text_signature` there advertises both.
const TOPOPOLIS_PARAMETERS: [&str; 10] = [
    "strands",
    "twists",
    "segments",
    "segment_length_miles",
    "tube_radius_miles",
    "orbit_radius_au",
    "braid_radius_au",
    "axial_cells",
    "circumferential_cells",
    "radial_shells",
];

/// Binds the positional and keyword arguments of `TopopolisSpec(...)` to its ten parameters, as Python binds them.
///
/// A constructor of this arity cannot be a Rust function with one parameter per argument without tripping `clippy::too_many_arguments`, so `PyO3` hands over the raw arguments and this does the binding. It raises `TypeError` for too many positional arguments, an unknown keyword and a parameter given twice, the same errors Python raises for a function with this signature.
fn bind_topopolis<'py>(
    args: &Bound<'py, PyTuple>,
    kwargs: Option<&Bound<'py, PyDict>>,
) -> PyResult<[Option<Bound<'py, PyAny>>; 10]> {
    if args.len() > TOPOPOLIS_PARAMETERS.len() {
        return Err(PyTypeError::new_err(format!(
            "TopopolisSpec() takes at most {} arguments ({} given)",
            TOPOPOLIS_PARAMETERS.len(),
            args.len()
        )));
    }
    let mut slots: [Option<Bound<'py, PyAny>>; 10] = std::array::from_fn(|_| None);
    for (slot, value) in slots.iter_mut().zip(args.iter()) {
        *slot = Some(value);
    }
    if let Some(kwargs) = kwargs {
        for (key, value) in kwargs {
            let name = key.extract::<String>()?;
            let Some((_, slot)) = TOPOPOLIS_PARAMETERS
                .iter()
                .zip(slots.iter_mut())
                .find(|(known, _)| **known == name)
            else {
                return Err(PyTypeError::new_err(format!(
                    "TopopolisSpec() got an unexpected keyword argument '{name}'"
                )));
            };
            if slot.is_some() {
                return Err(PyTypeError::new_err(format!(
                    "TopopolisSpec() got multiple values for argument '{name}'"
                )));
            }
            *slot = Some(value);
        }
    }
    Ok(slots)
}

/// The value bound to one parameter converted to `T`, or `default` when the caller gave none; a conversion error keeps its type and names the parameter, as `PyO3`'s own argument errors do.
fn topopolis_argument<'py, T>(
    slot: Option<&Bound<'py, PyAny>>,
    name: &str,
    default: T,
) -> PyResult<T>
where
    T: for<'a> FromPyObject<'a, 'py>,
    for<'a> <T as FromPyObject<'a, 'py>>::Error: Into<PyErr>,
{
    slot.map_or(Ok(default), |value| {
        value.extract::<T>().map_err(|error| {
            let error: PyErr = error.into();
            PyErr::from_type(error.get_type(value.py()), format!("argument '{name}': {error}"))
        })
    })
}

#[pymethods]
impl TopopolisSpec {
    #[new]
    #[pyo3(
        signature = (*args, **kwargs),
        text_signature = "(strands=3, twists=2, segments=1800000, segment_length_miles=560.0, tube_radius_miles=56.0, orbit_radius_au=1.0, braid_radius_au=0.08, axial_cells=1, circumferential_cells=1, radial_shells=1)"
    )]
    fn new(args: &Bound<'_, PyTuple>, kwargs: Option<&Bound<'_, PyDict>>) -> PyResult<Self> {
        let slots = bind_topopolis(args, kwargs)?;
        let [
            strands,
            twists,
            segments,
            segment_length_miles,
            tube_radius_miles,
            orbit_radius_au,
            braid_radius_au,
            axial_cells,
            circumferential_cells,
            radial_shells,
        ] = &slots;
        Ok(Self {
            spec: EngineTopoSpec {
                strands: topopolis_argument(strands.as_ref(), "strands", 3)?,
                twists: topopolis_argument(twists.as_ref(), "twists", 2)?,
                segments: topopolis_argument(
                    segments.as_ref(),
                    "segments",
                    ValidCellId(1_800_000),
                )?
                .0,
                segment_length_miles: topopolis_argument(
                    segment_length_miles.as_ref(),
                    "segment_length_miles",
                    560.0,
                )?,
                tube_radius_miles: topopolis_argument(
                    tube_radius_miles.as_ref(),
                    "tube_radius_miles",
                    56.0,
                )?,
                orbit_radius_au: topopolis_argument(
                    orbit_radius_au.as_ref(),
                    "orbit_radius_au",
                    1.0,
                )?,
                braid_radius_au: topopolis_argument(
                    braid_radius_au.as_ref(),
                    "braid_radius_au",
                    0.08,
                )?,
                axial_cells: topopolis_argument(axial_cells.as_ref(), "axial_cells", 1)?,
                circumferential_cells: topopolis_argument(
                    circumferential_cells.as_ref(),
                    "circumferential_cells",
                    1,
                )?,
                radial_shells: topopolis_argument(radial_shells.as_ref(), "radial_shells", 1)?,
            },
        })
    }

    /// Canonical macro Heaven's River specification (1,800,000 segments, 1 cell per segment).
    #[staticmethod]
    const fn canonical_macro() -> Self {
        Self { spec: EngineTopoSpec::canonical_macro() }
    }

    /// Canonical interior Heaven's River specification (`axial_cells x circumferential_cells` patches per segment).
    #[staticmethod]
    const fn canonical_interior(axial_cells: u32, circumferential_cells: u32) -> Self {
        Self { spec: EngineTopoSpec::canonical_interior(axial_cells, circumferential_cells) }
    }

    /// Number of loops around the star (`p`).
    #[getter]
    const fn strands(&self) -> u32 {
        self.spec.strands
    }

    /// Number of meridional twists (`q`).
    #[getter]
    const fn twists(&self) -> u32 {
        self.spec.twists
    }

    /// Total number of cylindrical segments.
    #[getter]
    const fn segments(&self) -> u64 {
        self.spec.segments
    }

    /// Length of one segment in miles.
    #[getter]
    const fn segment_length_miles(&self) -> f64 {
        self.spec.segment_length_miles
    }

    /// Inner cylinder radius in miles.
    #[getter]
    const fn tube_radius_miles(&self) -> f64 {
        self.spec.tube_radius_miles
    }

    /// Major orbital radius around the star in AU.
    #[getter]
    const fn orbit_radius_au(&self) -> f64 {
        self.spec.orbit_radius_au
    }

    /// Minor braid radius around the orbital ring in AU.
    #[getter]
    const fn braid_radius_au(&self) -> f64 {
        self.spec.braid_radius_au
    }

    /// Axial cells per segment.
    #[getter]
    const fn axial_cells(&self) -> u32 {
        self.spec.axial_cells
    }

    /// Circumferential cells around the cylinder.
    #[getter]
    const fn circumferential_cells(&self) -> u32 {
        self.spec.circumferential_cells
    }

    /// Radial shells per segment position.
    #[getter]
    const fn radial_shells(&self) -> u32 {
        self.spec.radial_shells
    }
}

/// An implicit, O(1)-RAM (p, q) torus-knot topopolis space with multi-channel rivers, stays, monorail, docks and light-speed comms.
#[pyclass(frozen, module = "motes")]
#[derive(Debug, Clone)]
pub struct TopopolisSpace {
    topo: Arc<EngineTopopolis>,
}

/// Classification of a discrete node in an `OrbitalSystemSpace`.
#[pyclass(frozen, module = "motes", eq, eq_int, from_py_object)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OrbitalBodyKind {
    /// Central star.
    Star,
    /// Dead nuked rocky world.
    RockyDead,
    /// Mined/disassembled rocky world.
    RockyMined,
    /// Intact rocky planet.
    Rocky,
    /// Outer gas giant.
    GasGiant,
    /// Macro sector of the continuous topopolis braid.
    TopopolisSector,
    /// Outer-shell space dock / Spin Transfer complex.
    SpaceDock,
}

impl From<OrbitalBodyKind> for EngineBodyKind {
    fn from(kind: OrbitalBodyKind) -> Self {
        match kind {
            OrbitalBodyKind::Star => Self::Star,
            OrbitalBodyKind::RockyDead => Self::RockyDead,
            OrbitalBodyKind::RockyMined => Self::RockyMined,
            OrbitalBodyKind::Rocky => Self::Rocky,
            OrbitalBodyKind::GasGiant => Self::GasGiant,
            OrbitalBodyKind::TopopolisSector => Self::TopopolisSector,
            OrbitalBodyKind::SpaceDock => Self::SpaceDock,
        }
    }
}

impl From<EngineBodyKind> for OrbitalBodyKind {
    fn from(kind: EngineBodyKind) -> Self {
        match kind {
            EngineBodyKind::Star => Self::Star,
            EngineBodyKind::RockyDead => Self::RockyDead,
            EngineBodyKind::RockyMined => Self::RockyMined,
            EngineBodyKind::Rocky => Self::Rocky,
            EngineBodyKind::GasGiant => Self::GasGiant,
            EngineBodyKind::TopopolisSector => Self::TopopolisSector,
            EngineBodyKind::SpaceDock => Self::SpaceDock,
        }
    }
}

/// Specification of one orbital node in an `OrbitalSystemSpace`.
#[pyclass(frozen, module = "motes", eq, from_py_object)]
#[derive(Debug, Clone, PartialEq)]
pub struct OrbitalBodySpec {
    /// Human-readable body name.
    #[pyo3(get)]
    name: String,
    /// Body classification.
    #[pyo3(get)]
    body_kind: OrbitalBodyKind,
    /// Semi-major orbital radius in AU.
    #[pyo3(get)]
    semi_major_au: f64,
    /// Starting orbital phase angle in radians at tick 0.
    #[pyo3(get)]
    initial_angle_rad: f64,
    /// Orbital angular velocity in radians per tick.
    #[pyo3(get)]
    angular_velocity_rad_per_tick: f64,
    /// Vertical offset in AU.
    #[pyo3(get)]
    z_au: f64,
}

impl OrbitalBodySpec {
    fn to_engine(&self) -> EngineBodySpec {
        EngineBodySpec {
            name: self.name.clone(),
            body_kind: self.body_kind.into(),
            semi_major_au: self.semi_major_au,
            initial_angle_rad: self.initial_angle_rad,
            angular_velocity_rad_per_tick: self.angular_velocity_rad_per_tick,
            z_au: self.z_au,
        }
    }
}

impl From<&EngineBodySpec> for OrbitalBodySpec {
    fn from(spec: &EngineBodySpec) -> Self {
        Self {
            name: spec.name.clone(),
            body_kind: spec.body_kind.into(),
            semi_major_au: spec.semi_major_au,
            initial_angle_rad: spec.initial_angle_rad,
            angular_velocity_rad_per_tick: spec.angular_velocity_rad_per_tick,
            z_au: spec.z_au,
        }
    }
}

#[pymethods]
impl OrbitalBodySpec {
    #[new]
    #[pyo3(signature = (
        name,
        body_kind,
        semi_major_au = 0.0,
        initial_angle_rad = 0.0,
        angular_velocity_rad_per_tick = 0.0,
        z_au = 0.0,
    ))]
    const fn new(
        name: String,
        body_kind: OrbitalBodyKind,
        semi_major_au: f64,
        initial_angle_rad: f64,
        angular_velocity_rad_per_tick: f64,
        z_au: f64,
    ) -> Self {
        Self {
            name,
            body_kind,
            semi_major_au,
            initial_angle_rad,
            angular_velocity_rad_per_tick,
            z_au,
        }
    }
}

/// A stellar-scale space combining orbiting planets, a ring of macro topopolis sectors and outer-shell space docks.
#[pyclass(frozen, module = "motes")]
#[derive(Debug, Clone)]
pub struct OrbitalSystemSpace {
    orbital: Arc<EngineOrbital>,
}

/// The methods every space class shares, written once.
macro_rules! space_methods {
    ($class:ident, $field:ident, { $($own:tt)* }) => {
        #[pymethods]
        impl $class {
            $($own)*

            /// The number of coordinates of a point.
            #[getter]
            fn dimensions(&self) -> usize {
                space_of(self.$field.as_ref()).dimensions()
            }

            /// The number of cells (`< 2^53`).
            #[getter]
            fn cell_count(&self) -> u64 {
                space_of(self.$field.as_ref()).cell_count()
            }

            /// The number of directed local neighbour edges (for explicit or small spaces).
            #[getter]
            fn edge_count(&self) -> PyResult<usize> {
                count_edges(space_of(self.$field.as_ref()))
            }

            /// The cells along each axis of a cubic/topopolis lattice; empty otherwise.
            #[getter]
            fn axis_sizes(&self) -> Vec<u64> {
                space_of(self.$field.as_ref()).axis_sizes()
            }

            /// Structural descriptor of this space.
            #[getter]
            fn kind(&self) -> SpaceKind {
                SpaceKind { inner: space_of(self.$field.as_ref()).kind() }
            }

            /// The local channel-0 neighbours of a cell in ascending order.
            fn neighbours(&self, cell: ValidCellId) -> PyResult<Vec<CellId>> {
                py_result(space_of(self.$field.as_ref()).neighbours(cell.0))
            }

            /// Multi-channel links leaving a cell, optionally filtered by `channel`.
            #[pyo3(signature = (cell, channel = None))]
            fn links(&self, cell: ValidCellId, channel: Option<u16>) -> PyResult<Vec<Link>> {
                py_result(space_of(self.$field.as_ref()).links(cell.0, channel))
                    .map(|items| items.into_iter().map(Link::from).collect())
            }

            /// The point at the centre of a cell.
            fn centre_of(&self, cell: ValidCellId) -> PyResult<Vec<f64>> {
                py_result(space_of(self.$field.as_ref()).centre_of(cell.0))
            }

            /// The cell containing a point, or None outside a bounded space.
            fn cell_containing(&self, point: Vec<f64>) -> PyResult<Option<CellId>> {
                py_result(space_of(self.$field.as_ref()).cell_containing(&point))
            }

            /// The cells within some rings of a cell, by breadth-first search.
            fn cells_within(&self, cell: ValidCellId, rings: usize) -> PyResult<Vec<CellId>> {
                py_result(cells_within(space_of(self.$field.as_ref()), cell.0, rings))
            }

            /// Materialises a bounded CSR `Topology` for this space up to `max_cells`.
            #[pyo3(signature = (max_cells = ValidCellId(65_536)))]
            fn to_topology(&self, max_cells: ValidCellId) -> PyResult<Topology> {
                Ok(Topology {
                    inner: py_result(EngineTopology::materialize(
                        space_of(self.$field.as_ref()),
                        max_cells.0,
                    ))?,
                })
            }
        }
    };
}

space_methods!(CubicLattice, lattice, {
    #[new]
    #[pyo3(signature = (axes, neighbourhood = "moore"))]
    fn new(axes: &Bound<'_, PyAny>, neighbourhood: &str) -> PyResult<Self> {
        let axes = axes.extract::<Vec<Axis>>()?;
        let neighbourhood = match neighbourhood {
            "moore" => Neighbourhood::Moore,
            "von-neumann" => Neighbourhood::VonNeumann,
            other => {
                return py_result(Err(Error::InvalidArgument(format!(
                    "the neighbourhood is moore or von-neumann, not {other}"
                ))));
            }
        };
        let axes: Vec<EngineAxis> =
            axes.iter().map(|axis| EngineAxis { size: axis.size, wrap: axis.wrap }).collect();
        Ok(Self { lattice: Arc::new(py_result(EngineCubic::new(&axes, neighbourhood))?) })
    }

    /// The axes.
    #[getter]
    fn axes(&self) -> Vec<Axis> {
        self.lattice.axes().iter().map(|axis| Axis { size: axis.size, wrap: axis.wrap }).collect()
    }

    /// The integer coordinates of a cell.
    fn coordinates_of(&self, cell: ValidCellId) -> PyResult<Vec<CellId>> {
        py_result(self.lattice.coordinates_of(cell.0))
    }

    /// The cell at integer coordinates, wrapping axes folding them back into range; None outside a bounded axis.
    fn cell_at(&self, coordinates: &Bound<'_, PyAny>) -> PyResult<Option<CellId>> {
        py_result(self.lattice.cell_at(&coordinates.extract::<Vec<i64>>()?))
    }
});

space_methods!(ContinuousSpace, space, {
    #[new]
    fn new(axes: &Bound<'_, PyAny>, bin_size: f64) -> PyResult<Self> {
        let axes: Vec<EngineContinuousAxis> = axes
            .extract::<Vec<ContinuousAxis>>()?
            .into_iter()
            .map(|axis| EngineContinuousAxis { extent: axis.extent, wrap: axis.wrap })
            .collect();
        Ok(Self { space: Arc::new(py_result(EngineContinuous::new(&axes, bin_size))?) })
    }

    /// The axes, in coordinate order.
    #[getter]
    fn axes(&self) -> Vec<ContinuousAxis> {
        self.space
            .axes()
            .iter()
            .map(|axis| ContinuousAxis { extent: axis.extent, wrap: axis.wrap })
            .collect()
    }

    /// The side of a bin along every axis.
    #[getter]
    fn bin(&self) -> f64 {
        self.space.bin()
    }

    /// The position a free mote asked to be at `point` is held at: folded along each wrapped axis; raises `InvalidArgumentError` for a point of the wrong dimension, a coordinate that is not finite or one outside a bounded axis.
    fn fold_point(&self, point: &Bound<'_, PyAny>) -> PyResult<Vec<f64>> {
        let point = point.extract::<Vec<f64>>()?;
        py_result(self.space.fold_point(&point).map(std::borrow::Cow::into_owned))
    }

    /// The squared distance between two points, the shorter way round on each wrapped axis, in exact arithmetic with no square root.
    fn squared_distance(&self, a: &Bound<'_, PyAny>, b: &Bound<'_, PyAny>) -> PyResult<f64> {
        py_result(self.space.squared_distance(&a.extract::<Vec<f64>>()?, &b.extract::<Vec<f64>>()?))
    }
});

space_methods!(HexLattice, lattice, {
    #[new]
    #[pyo3(signature = (columns, rows, *, wrap_q = false, wrap_r = false))]
    fn new(columns: ValidCellId, rows: ValidCellId, wrap_q: bool, wrap_r: bool) -> PyResult<Self> {
        let options = HexLatticeOptions { columns: columns.0, rows: rows.0, wrap_q, wrap_r };
        Ok(Self { lattice: Arc::new(py_result(EngineHex::new(options))?) })
    }

    /// The axial coordinates `(q, r)` of a cell.
    fn coordinates_of(&self, cell: ValidCellId) -> PyResult<(CellId, CellId)> {
        py_result(self.lattice.coordinates_of(cell.0))
    }

    /// The cell at axial coordinates, or None outside a bounded lattice.
    fn cell_at(&self, q: i64, r: i64) -> PyResult<Option<CellId>> {
        py_result(self.lattice.cell_at(q, r))
    }
});

space_methods!(GeodesicSphere, sphere, {
    #[new]
    fn new(frequency: usize) -> PyResult<Self> {
        Ok(Self { sphere: Arc::new(py_result(EngineSphere::new(frequency))?) })
    }

    /// The subdivision frequency.
    #[getter]
    fn frequency(&self) -> usize {
        self.sphere.frequency()
    }

    /// The explicit CSR topology of this geodesic sphere.
    #[getter]
    fn topology(&self) -> Topology {
        Topology { inner: self.sphere.topology().clone() }
    }
});

space_methods!(SmallWorld, network, {
    #[new]
    fn new(nodes: usize, reach: usize, rewiring: f64, seed: u32) -> PyResult<Self> {
        Ok(Self {
            network: Arc::new(py_result(EngineNetwork::seeded(nodes, reach, rewiring, seed))?),
        })
    }
});

space_methods!(NetworkSpace, network, {
    #[new]
    fn new(topology: &Bound<'_, PyAny>, dimensions: usize, centres: Vec<f64>) -> PyResult<Self> {
        let topo = if let Ok(explicit) = topology.cast::<Topology>() {
            explicit.get().inner.clone()
        } else {
            let lists: Vec<Vec<ValidCellId>> = topology.extract()?;
            let converted: Vec<Vec<CellId>> =
                lists.into_iter().map(|row| row.into_iter().map(|c| c.0).collect()).collect();
            py_result(EngineTopology::from_neighbour_lists(&converted))?
        };
        Ok(Self {
            network: Arc::new(py_result(EngineNetwork::from_topology(topo, dimensions, centres))?),
        })
    }

    /// Builds a network space from an explicit CSR `Topology` and flattened coordinates.
    #[staticmethod]
    fn from_topology(topology: Topology, dimensions: usize, centres: Vec<f64>) -> PyResult<Self> {
        Ok(Self {
            network: Arc::new(py_result(EngineNetwork::from_topology(
                topology.inner,
                dimensions,
                centres,
            ))?),
        })
    }

    /// Builds a Watts-Strogatz small-world network on a 2D unit ring.
    #[staticmethod]
    fn small_world(
        nodes: usize,
        reach: usize,
        rewiring: f64,
        rng: &Bound<'_, Rng>,
    ) -> PyResult<Self> {
        let mut guard = rng.borrow_mut();
        let net = py_result(EngineNetwork::small_world(nodes, reach, rewiring, guard.inner_mut()))?;
        Ok(Self { network: Arc::new(net) })
    }

    /// Returns a new network with additional directed multi-channel delayed links attached.
    fn with_links(&self, links: Vec<(ValidCellId, Link)>) -> PyResult<Self> {
        let converted: Vec<(CellId, EngineLink)> =
            links.into_iter().map(|(source, link)| (source.0, link.to_engine())).collect();
        let net = py_result((*self.network).clone().with_links(&converted))?;
        Ok(Self { network: Arc::new(net) })
    }

    /// The underlying explicit CSR topology.
    #[getter]
    fn topology(&self) -> Topology {
        Topology { inner: self.network.topology().clone() }
    }
});

space_methods!(TopopolisSpace, topo, {
    #[new]
    #[pyo3(signature = (spec = None, *, seconds_per_tick = None))]
    fn new(spec: Option<TopopolisSpec>, seconds_per_tick: Option<f64>) -> PyResult<Self> {
        let spec = spec.map_or_else(EngineTopoSpec::canonical_macro, |s| s.spec);
        let mut space = py_result(EngineTopopolis::new(spec))?;
        if let Some(seconds) = seconds_per_tick {
            space = py_result(space.with_seconds_per_tick(seconds))?;
        }
        Ok(Self { topo: Arc::new(space) })
    }

    /// Canonical macro Heaven's River space (1,800,000 segments, 1 cell per segment).
    #[staticmethod]
    fn canonical_macro() -> PyResult<Self> {
        Ok(Self {
            topo: Arc::new(py_result(EngineTopopolis::new(EngineTopoSpec::canonical_macro()))?),
        })
    }

    /// Canonical interior Heaven's River space (1,800,000 segments, `axial_cells x circumferential_cells`).
    #[staticmethod]
    fn canonical_interior(axial_cells: u32, circumferential_cells: u32) -> PyResult<Self> {
        Ok(Self {
            topo: Arc::new(py_result(EngineTopopolis::new(EngineTopoSpec::canonical_interior(
                axial_cells,
                circumferential_cells,
            )))?),
        })
    }

    /// Returns a copy with a custom seconds-per-tick scale for physical delays.
    fn with_seconds_per_tick(&self, seconds: f64) -> PyResult<Self> {
        let updated = py_result((*self.topo).clone().with_seconds_per_tick(seconds))?;
        Ok(Self { topo: Arc::new(updated) })
    }

    /// The specification this space was built from.
    #[getter]
    fn spec(&self) -> TopopolisSpec {
        TopopolisSpec { spec: self.topo.spec().clone() }
    }

    /// Number of cells inside a single segment.
    #[getter]
    fn segment_stride(&self) -> u64 {
        self.topo.segment_stride()
    }

    /// Total length of the topopolis cylinder in miles.
    #[getter]
    fn total_length_miles(&self) -> f64 {
        self.topo.total_length_miles()
    }

    /// Total interior surface area in square miles.
    #[getter]
    fn total_surface_sq_miles(&self) -> f64 {
        self.topo.total_surface_sq_miles()
    }

    /// Packs a `TopopolisCoord` into a `CellId`.
    fn cell_id(&self, coord: TopopolisCoord) -> PyResult<CellId> {
        py_result(self.topo.cell_id(EngineTopoCoord {
            segment: coord.segment,
            axial: coord.axial,
            circ: coord.circ,
            shell: coord.shell,
        }))
    }

    /// Unpacks a `CellId` into a `TopopolisCoord`.
    fn decode(&self, cell: ValidCellId) -> PyResult<TopopolisCoord> {
        py_result(self.topo.decode(cell.0)).map(TopopolisCoord::from)
    }

    /// River quadrant index `0..=3`.
    fn river_quadrant(&self, circ: u32) -> u8 {
        self.topo.river_quadrant(circ)
    }

    /// Flow direction along the cylinder axis (`+1` or `-1`) for a river quadrant.
    #[staticmethod]
    const fn river_direction(quadrant: u8) -> i8 {
        EngineTopopolis::river_direction(quadrant)
    }

    /// Segment index of outer-shell space dock `dock_index`.
    fn dock_segment(&self, dock_index: u32) -> u64 {
        self.topo.dock_segment(dock_index)
    }

    /// Shortest wrapped distance along the cylinder centerline between two segments, in miles.
    fn along_tube_miles(&self, seg_a: ValidCellId, seg_b: ValidCellId) -> f64 {
        self.topo.along_tube_miles(seg_a.0, seg_b.0)
    }

    /// Bit-exact 3D centerline point on the `(p, q)` torus knot in AU (`[x, y, z]`).
    fn centerline_au(&self, segment_pos: f64) -> PyResult<[f64; 3]> {
        py_result(self.topo.centerline_au(segment_pos))
    }

    /// Bit-exact parallel frame `(tangent, normal_1, normal_2)` along the torus knot.
    fn frame_at(&self, segment_pos: f64) -> PyResult<([f64; 3], [f64; 3], [f64; 3])> {
        py_result(self.topo.frame_at(segment_pos))
    }

    /// 3D point in AU on the cylinder surface at `(segment_pos, theta_rad, radial_offset_miles)`.
    #[pyo3(signature = (segment_pos, theta_rad, radial_offset_miles, radius_exaggeration = 1.0))]
    fn point_3d_au(
        &self,
        segment_pos: f64,
        theta_rad: f64,
        radial_offset_miles: f64,
        radius_exaggeration: f64,
    ) -> PyResult<[f64; 3]> {
        py_result(self.topo.point_3d_au(
            segment_pos,
            theta_rad,
            radial_offset_miles,
            radius_exaggeration,
        ))
    }

    /// Physical light-speed communication delay in ticks between two segments across 3D space.
    fn light_delay_ticks(&self, seg_a: ValidCellId, seg_b: ValidCellId) -> PyResult<u32> {
        py_result(self.topo.light_delay_ticks(seg_a.0, seg_b.0))
    }

    /// The orbital frame of this ring from what was read of its world: `tick`, `woken` cells, pending `signals` and, where the model has them, `focusSegment` and `focusParameter`; with the bodies of `system` when the ring lies in one.
    #[pyo3(signature = (request, system = None))]
    fn orbital_frame(
        &self,
        py: Python<'_>,
        request: &Bound<'_, PyAny>,
        system: Option<&OrbitalSystemSpace>,
    ) -> PyResult<Py<PyAny>> {
        let request: OrbitalRequest = read(request)?;
        loads(py, project_orbital(&request, &self.topo, system.map(|found| found.orbital.as_ref())))
    }
});

space_methods!(OrbitalSystemSpace, orbital, {
    #[new]
    #[pyo3(signature = (star_name, bodies, seconds_per_tick = DEFAULT_SECONDS_PER_TICK))]
    fn new(star_name: &str, bodies: Vec<OrbitalBodySpec>, seconds_per_tick: f64) -> PyResult<Self> {
        let converted: Vec<EngineBodySpec> =
            bodies.into_iter().map(|body| body.to_engine()).collect();
        Ok(Self {
            orbital: Arc::new(py_result(EngineOrbital::new(
                star_name,
                converted,
                seconds_per_tick,
            ))?),
        })
    }

    /// The star system of a topopolis ring: `planets` (the star first), then `sectors` sectors along the ring's centreline named `Sector 0` onwards, then a body at each of the ring's docks named `Space Dock 1` onwards, the ring's bodies turning `spin` radians a tick.
    #[staticmethod]
    #[pyo3(signature = (star_name, planets, ring, sectors, spin, seconds_per_tick = DEFAULT_SECONDS_PER_TICK))]
    fn around_ring(
        star_name: &str,
        planets: Vec<OrbitalBodySpec>,
        ring: &TopopolisSpace,
        sectors: usize,
        spin: f64,
        seconds_per_tick: f64,
    ) -> PyResult<Self> {
        let converted: Vec<EngineBodySpec> =
            planets.into_iter().map(|body| body.to_engine()).collect();
        Ok(Self {
            orbital: Arc::new(py_result(EngineOrbital::around_ring(
                star_name,
                converted,
                &ring.topo,
                sectors,
                spin,
                seconds_per_tick,
            ))?),
        })
    }

    /// Central star name.
    #[getter]
    fn star_name(&self) -> Option<String> {
        match self.orbital.kind() {
            EngineSpaceKind::OrbitalSystem(meta) => Some(meta.star_name),
            _ => None,
        }
    }

    /// All bodies in cell order.
    #[getter]
    fn bodies(&self) -> Vec<OrbitalBodySpec> {
        self.orbital.bodies().iter().map(OrbitalBodySpec::from).collect()
    }

    /// Starting cell index of the macro topopolis sectors.
    #[getter]
    fn sector_start(&self) -> usize {
        self.orbital.sector_start()
    }

    /// Number of macro topopolis sectors.
    #[getter]
    fn sector_count(&self) -> usize {
        self.orbital.sector_count()
    }

    /// Starting cell index of the outer-shell space docks.
    #[getter]
    fn dock_start(&self) -> usize {
        self.orbital.dock_start()
    }

    /// Number of outer-shell space docks.
    #[getter]
    fn dock_count(&self) -> usize {
        self.orbital.dock_count()
    }

    /// Deterministic Keplerian 3D position in AU for `cell` at `tick`.
    fn position_at_tick(&self, cell: ValidCellId, tick: u64) -> PyResult<[f64; 3]> {
        py_result(self.orbital.position_at_tick(cell.0, tick))
    }

    /// Physical light-speed delay in ticks between `cell_a` and `cell_b` at `tick`.
    #[pyo3(signature = (cell_a, cell_b, tick = 0))]
    fn light_delay_ticks(
        &self,
        cell_a: ValidCellId,
        cell_b: ValidCellId,
        tick: u64,
    ) -> PyResult<u32> {
        py_result(self.orbital.light_delay_ticks(cell_a.0, cell_b.0, tick))
    }
});

/// The engine's space behind a Python space object.
pub fn shared_space(space: &Bound<'_, PyAny>) -> PyResult<Arc<dyn Space>> {
    if let Ok(lattice) = space.cast::<CubicLattice>() {
        return Ok(lattice.get().lattice.clone());
    }
    if let Ok(lattice) = space.cast::<HexLattice>() {
        return Ok(lattice.get().lattice.clone());
    }
    if let Ok(sphere) = space.cast::<GeodesicSphere>() {
        return Ok(sphere.get().sphere.clone());
    }
    if let Ok(network) = space.cast::<NetworkSpace>() {
        return Ok(network.get().network.clone());
    }
    if let Ok(network) = space.cast::<SmallWorld>() {
        return Ok(network.get().network.clone());
    }
    if let Ok(topo) = space.cast::<TopopolisSpace>() {
        return Ok(topo.get().topo.clone());
    }
    if let Ok(orbital) = space.cast::<OrbitalSystemSpace>() {
        return Ok(orbital.get().orbital.clone());
    }
    if let Ok(continuous) = space.cast::<ContinuousSpace>() {
        return Ok(continuous.get().space.clone());
    }
    Err(PyTypeError::new_err(
        "a space is a CubicLattice, HexLattice, GeodesicSphere, SmallWorld, NetworkSpace, TopopolisSpace, OrbitalSystemSpace or ContinuousSpace",
    ))
}
