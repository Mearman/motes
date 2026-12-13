//! The spaces a world can live in.

use crate::errors::py_result;
use motes::cubic::{Axis as EngineAxis, CubicLattice as EngineCubic, Neighbourhood};
use motes::geodesic::GeodesicSphere as EngineSphere;
use motes::hex::{HexLattice as EngineHex, HexLatticeOptions};
use motes::network::Network as EngineNetwork;
use motes::{Error, Space};
use pyo3::exceptions::PyTypeError;
use pyo3::prelude::*;
use std::sync::Arc;

/// One axis of a cubic lattice: its number of cells and whether it wraps round into a torus.
#[pyclass(frozen, module = "motes", eq, from_py_object)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Axis {
    /// The number of cells along the axis.
    #[pyo3(get)]
    size: usize,
    /// Whether the axis wraps round.
    #[pyo3(get)]
    wrap: bool,
}

#[pymethods]
impl Axis {
    #[new]
    #[pyo3(signature = (size, *, wrap = false))]
    const fn new(size: usize, wrap: bool) -> Self {
        Self { size, wrap }
    }

    fn __repr__(&self) -> String {
        format!("Axis(size={}, wrap={})", self.size, if self.wrap { "True" } else { "False" })
    }
}

/// The queries every space answers, shared by the space classes.
fn space_of(space: &dyn Space) -> &dyn Space {
    space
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

/// The methods the space classes share, written once.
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

            /// The number of cells.
            #[getter]
            fn cell_count(&self) -> usize {
                space_of(self.$field.as_ref()).cell_count()
            }

            /// The number of directed neighbour edges.
            #[getter]
            fn edge_count(&self) -> usize {
                space_of(self.$field.as_ref()).topology().edge_count()
            }

            /// The neighbours of a cell.
            fn neighbours(&self, cell: usize) -> PyResult<Vec<usize>> {
                let space = space_of(self.$field.as_ref());
                if cell >= space.cell_count() {
                    return py_result(Err(Error::OutOfRange(format!("no cell {cell}"))));
                }
                Ok(space.neighbours(cell).to_vec())
            }

            /// The point at the centre of a cell.
            fn centre_of(&self, cell: usize) -> PyResult<Vec<f64>> {
                py_result(space_of(self.$field.as_ref()).centre_of(cell))
            }

            /// The cell containing a point, or None outside a bounded space.
            fn cell_containing(&self, point: Vec<f64>) -> PyResult<Option<usize>> {
                py_result(space_of(self.$field.as_ref()).cell_containing(&point))
            }

            /// The cells within some rings of a cell, by breadth-first search.
            fn cells_within(&self, cell: usize, rings: usize) -> PyResult<Vec<usize>> {
                py_result(motes::cells_within(space_of(self.$field.as_ref()).topology(), cell, rings))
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
    fn coordinates_of(&self, cell: usize) -> PyResult<Vec<usize>> {
        py_result(self.lattice.coordinates_of(cell))
    }

    /// The cell at integer coordinates, wrapping axes folding them back into range; None outside a bounded axis.
    fn cell_at(&self, coordinates: &Bound<'_, PyAny>) -> PyResult<Option<usize>> {
        py_result(self.lattice.cell_at(&coordinates.extract::<Vec<i64>>()?))
    }
});

space_methods!(HexLattice, lattice, {
    #[new]
    #[pyo3(signature = (columns, rows, *, wrap_q = false, wrap_r = false))]
    fn new(columns: usize, rows: usize, wrap_q: bool, wrap_r: bool) -> PyResult<Self> {
        let options = HexLatticeOptions { columns, rows, wrap_q, wrap_r };
        Ok(Self { lattice: Arc::new(py_result(EngineHex::new(options))?) })
    }

    /// The axial coordinates `(q, r)` of a cell.
    fn coordinates_of(&self, cell: usize) -> PyResult<(usize, usize)> {
        py_result(self.lattice.coordinates_of(cell))
    }

    /// The cell at axial coordinates, or None outside a bounded lattice.
    fn cell_at(&self, q: i64, r: i64) -> PyResult<Option<usize>> {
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
});

space_methods!(SmallWorld, network, {
    #[new]
    fn new(nodes: usize, reach: usize, rewiring: f64, seed: u32) -> PyResult<Self> {
        Ok(Self {
            network: Arc::new(py_result(EngineNetwork::seeded(nodes, reach, rewiring, seed))?),
        })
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
    if let Ok(network) = space.cast::<SmallWorld>() {
        return Ok(network.get().network.clone());
    }
    Err(PyTypeError::new_err("a space is a CubicLattice, HexLattice, GeodesicSphere or SmallWorld"))
}
