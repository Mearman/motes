//! The spaces a world can live in: cubic lattices of any dimension, hexagonal lattices, geodesic spheres and small-world networks.

use crate::host::to_js;
use crate::pass::{index, slots};
use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::geodesic::GeodesicSphere;
use motes::hex::{HexLattice, HexLatticeOptions};
use motes::network::Network;
use motes::{Error, Space, cells_within};
use std::sync::Arc;
use wasm_bindgen::prelude::*;

/// Which space, kept concrete so the lattice-specific queries stay available.
#[derive(Debug, Clone)]
enum Shape {
    Cubic(Arc<CubicLattice>),
    Hex(Arc<HexLattice>),
    Geodesic(Arc<GeodesicSphere>),
    Network(Arc<Network>),
}

/// A space, shared by every world built in it.
#[wasm_bindgen]
#[derive(Debug, Clone)]
pub struct EngineSpace {
    shape: Shape,
}

/// Converts an engine result for JavaScript.
fn js_result<T>(result: Result<T, Error>) -> Result<T, JsValue> {
    result.map_err(|error| to_js(&error))
}

/// One topology array as 32-bit integers, the type the TypeScript layer exposes.
fn int32(values: &[usize]) -> Result<Vec<i32>, JsValue> {
    js_result(
        values
            .iter()
            .map(|value| {
                i32::try_from(*value)
                    .map_err(|_| Error::OutOfRange(format!("{value} exceeds a 32-bit index")))
            })
            .collect(),
    )
}

impl EngineSpace {
    /// The space as the engine uses it.
    pub fn shared(&self) -> Arc<dyn Space> {
        match &self.shape {
            Shape::Cubic(space) => space.clone(),
            Shape::Hex(space) => space.clone(),
            Shape::Geodesic(space) => space.clone(),
            Shape::Network(space) => space.clone(),
        }
    }
}

#[wasm_bindgen]
impl EngineSpace {
    /// A cubic lattice with one axis per size; `wraps` holds 1 for each axis that wraps.
    ///
    /// # Errors
    ///
    /// A `RangeError` for mismatched lists or an invalid lattice.
    pub fn cubic(sizes: &[u32], wraps: &[u8], moore: bool) -> Result<Self, JsValue> {
        if sizes.len() != wraps.len() {
            return Err(to_js(&Error::InvalidArgument(
                "every axis needs a size and a wrap".to_owned(),
            )));
        }
        let axes = sizes
            .iter()
            .zip(wraps)
            .map(|(size, wrap)| Ok(Axis { size: index(*size)?, wrap: *wrap != 0 }))
            .collect::<Result<Vec<_>, Error>>();
        let neighbourhood = if moore { Neighbourhood::Moore } else { Neighbourhood::VonNeumann };
        let lattice = js_result(axes.and_then(|axes| CubicLattice::new(&axes, neighbourhood)))?;
        Ok(Self { shape: Shape::Cubic(Arc::new(lattice)) })
    }

    /// A hexagonal lattice of axial coordinates.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an invalid lattice.
    pub fn hex(columns: u32, rows: u32, wrap_q: bool, wrap_r: bool) -> Result<Self, JsValue> {
        let options = js_result(index(columns).and_then(|columns| {
            Ok(HexLatticeOptions { columns, rows: index(rows)?, wrap_q, wrap_r })
        }))?;
        let lattice = js_result(HexLattice::new(options))?;
        Ok(Self { shape: Shape::Hex(Arc::new(lattice)) })
    }

    /// A geodesic sphere of a frequency.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an invalid frequency.
    pub fn geodesic(frequency: u32) -> Result<Self, JsValue> {
        let sphere = js_result(index(frequency).and_then(GeodesicSphere::new))?;
        Ok(Self { shape: Shape::Geodesic(Arc::new(sphere)) })
    }

    /// A small-world network: a ring of `nodes` each linked to the `reach` nodes either side, then each link to a farther node rewired with probability `rewiring`, from a stream seeded `seed`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a ring that cannot hold the links, a rewiring outside 0 to 1 or a count beyond the platform's size.
    #[wasm_bindgen(js_name = smallWorld)]
    pub fn small_world(nodes: u32, reach: u32, rewiring: f64, seed: u32) -> Result<Self, JsValue> {
        let network = js_result(
            index(nodes).and_then(|nodes| Network::seeded(nodes, index(reach)?, rewiring, seed)),
        )?;
        Ok(Self { shape: Shape::Network(Arc::new(network)) })
    }

    /// The number of coordinates of a point.
    #[wasm_bindgen(getter)]
    pub fn dimensions(&self) -> usize {
        self.shared().dimensions()
    }

    /// The number of cells.
    #[wasm_bindgen(getter, js_name = cellCount)]
    pub fn cell_count(&self) -> usize {
        self.shared().cell_count()
    }

    /// The number of directed neighbour edges.
    #[wasm_bindgen(getter, js_name = edgeCount)]
    pub fn edge_count(&self) -> usize {
        self.shared().topology().edge_count()
    }

    /// The neighbour relation as compressed sparse rows: `rowStart`, `targets`, `sources` and `reverseEdge`, concatenated with their lengths first.
    ///
    /// # Errors
    ///
    /// A `RangeError` when an index exceeds 32 bits.
    #[wasm_bindgen(js_name = topologyArrays)]
    pub fn topology_arrays(&self) -> Result<Vec<i32>, JsValue> {
        let shared = self.shared();
        let topology = shared.topology();
        let parts =
            [topology.row_start(), topology.targets(), topology.sources(), topology.reverse_edge()];
        let mut joined = Vec::new();
        for part in parts {
            joined.extend(int32(&[part.len()])?);
            joined.extend(int32(part)?);
        }
        Ok(joined)
    }

    /// The neighbours of a cell.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a cell outside the space.
    pub fn neighbours(&self, cell: usize) -> Result<Vec<u32>, JsValue> {
        let shared = self.shared();
        if cell >= shared.cell_count() {
            return Err(to_js(&Error::OutOfRange(format!("no cell {cell}"))));
        }
        js_result(slots(shared.neighbours(cell).to_vec()))
    }

    /// The point at the centre of a cell.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a cell outside the space.
    #[wasm_bindgen(js_name = centreOf)]
    pub fn centre_of(&self, cell: usize) -> Result<Vec<f64>, JsValue> {
        js_result(self.shared().centre_of(cell))
    }

    /// The cell containing a point, `undefined` outside a bounded space.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a point of the wrong dimension.
    #[wasm_bindgen(js_name = cellContaining)]
    pub fn cell_containing(&self, point: &[f64]) -> Result<Option<usize>, JsValue> {
        js_result(self.shared().cell_containing(point))
    }

    /// The cells within some rings of a cell, by breadth-first search.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a cell outside the space.
    #[wasm_bindgen(js_name = cellsWithin)]
    pub fn cells_within(&self, cell: usize, rings: usize) -> Result<Vec<u32>, JsValue> {
        js_result(cells_within(self.shared().topology(), cell, rings).and_then(slots))
    }

    /// The axis sizes of a cubic lattice, empty for another space.
    ///
    /// # Errors
    ///
    /// A `RangeError` when a size exceeds 32 bits.
    #[wasm_bindgen(js_name = axisSizes)]
    pub fn axis_sizes(&self) -> Result<Vec<u32>, JsValue> {
        match &self.shape {
            Shape::Cubic(lattice) => {
                js_result(slots(lattice.axes().iter().map(|axis| axis.size).collect()))
            }
            Shape::Hex(_) | Shape::Geodesic(_) | Shape::Network(_) => Ok(Vec::new()),
        }
    }

    /// Which axes of a cubic lattice wrap, 1 for each that does, empty for another space.
    #[wasm_bindgen(js_name = axisWraps)]
    pub fn axis_wraps(&self) -> Vec<u8> {
        match &self.shape {
            Shape::Cubic(lattice) => {
                lattice.axes().iter().map(|axis| u8::from(axis.wrap)).collect()
            }
            Shape::Hex(_) | Shape::Geodesic(_) | Shape::Network(_) => Vec::new(),
        }
    }

    /// The integer coordinates of a cell of a cubic or hexagonal lattice.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a cell outside the space or a sphere, which has no lattice coordinates.
    #[wasm_bindgen(js_name = coordinatesOf)]
    pub fn coordinates_of(&self, cell: usize) -> Result<Vec<u32>, JsValue> {
        let coordinates = match &self.shape {
            Shape::Cubic(lattice) => lattice.coordinates_of(cell),
            Shape::Hex(lattice) => lattice.coordinates_of(cell).map(|(q, r)| vec![q, r]),
            Shape::Geodesic(_) => {
                Err(Error::NotAllowed("a geodesic sphere has no lattice coordinates".to_owned()))
            }
            Shape::Network(_) => {
                Err(Error::NotAllowed("a network has no lattice coordinates".to_owned()))
            }
        };
        js_result(coordinates.and_then(slots))
    }

    /// The cell at integer coordinates of a cubic or hexagonal lattice, `undefined` outside a bounded one.
    ///
    /// # Errors
    ///
    /// A `RangeError` for the wrong number of coordinates or a sphere.
    #[wasm_bindgen(js_name = cellAt)]
    pub fn cell_at(&self, coordinates: &[i32]) -> Result<Option<usize>, JsValue> {
        let wide: Vec<i64> = coordinates.iter().map(|value| i64::from(*value)).collect();
        let cell = match (&self.shape, wide.as_slice()) {
            (Shape::Cubic(lattice), _) => lattice.cell_at(&wide),
            (Shape::Hex(lattice), [q, r]) => lattice.cell_at(*q, *r),
            (Shape::Hex(_), _) => {
                Err(Error::InvalidArgument("a hexagonal cell has two coordinates".to_owned()))
            }
            (Shape::Geodesic(_), _) => {
                Err(Error::NotAllowed("a geodesic sphere has no lattice coordinates".to_owned()))
            }
            (Shape::Network(_), _) => {
                Err(Error::NotAllowed("a network has no lattice coordinates".to_owned()))
            }
        };
        js_result(cell)
    }

    /// The frequency of a geodesic sphere, `undefined` for another space.
    #[must_use]
    pub fn frequency(&self) -> Option<usize> {
        match &self.shape {
            Shape::Geodesic(sphere) => Some(sphere.frequency()),
            Shape::Cubic(_) | Shape::Hex(_) | Shape::Network(_) => None,
        }
    }
}
