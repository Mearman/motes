//! The spaces a world can live in: cubic lattices, hexagonal lattices, geodesic spheres, explicit networks, continuous torus-knot topopolises, orbital star systems and continuous N-dimensional spaces.

use crate::cell::{
    cell_to_js, cells_to_js, opt_cell_to_js, pack_links, parse_cell_id, parse_safe_i64,
    parse_safe_u64, parse_safe_usize, parse_u32, u64_to_js,
};
use crate::host::to_js;
use core::f64::consts::TAU;
use motes::continuous::{ContinuousAxis, ContinuousSpace};
use motes::cubic::{Axis, CubicLattice, Neighbourhood};
use motes::geodesic::GeodesicSphere;
use motes::hex::{HexLattice, HexLatticeOptions};
use motes::math::{cos, sin};
use motes::network::NetworkSpace;
use motes::orbital::{OrbitalBodyKind, OrbitalBodySpec, OrbitalSystemSpace};
use motes::topopolis::{DEFAULT_SECONDS_PER_TICK, TopopolisCoord, TopopolisSpace, TopopolisSpec};
use motes::{CellId, Error, Link, Rng, Space, Topology, cells_within, js};
use motes_host::projection::{OrbitalRequest, project_orbital};
use motes_host::request::{parse, write};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::sync::Arc;
use wasm_bindgen::prelude::*;

const RING_DIMENSIONS: usize = 2;

/// Which concrete space backs an [`EngineSpace`].
#[derive(Debug, Clone)]
enum Shape {
    Cubic(Arc<CubicLattice>),
    Hex(Arc<HexLattice>),
    Geodesic(Arc<GeodesicSphere>),
    Network(Arc<NetworkSpace>),
    Topopolis(Arc<TopopolisSpace>),
    Orbital(Arc<OrbitalSystemSpace>),
    Continuous(Arc<ContinuousSpace>),
}

/// A space, shared by every world built in it.
#[wasm_bindgen]
#[derive(Debug, Clone)]
pub struct EngineSpace {
    shape: Shape,
}

fn js_result<T>(result: Result<T, Error>) -> Result<T, JsValue> {
    result.map_err(|error| to_js(&error))
}

fn data<T: Serialize>(result: Result<T, Error>) -> Result<JsValue, JsValue> {
    let text = result.and_then(|value| write(&value)).map_err(|error| to_js(&error))?;
    js_sys::JSON::parse(&text)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TopopolisSpecRequest {
    strands: f64,
    twists: f64,
    segments: f64,
    segment_length_miles: f64,
    tube_radius_miles: f64,
    orbit_radius_au: f64,
    braid_radius_au: f64,
    axial_cells: f64,
    circumferential_cells: f64,
    radial_shells: f64,
    seconds_per_tick: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OrbitalBodyRequest {
    name: String,
    body_kind: OrbitalBodyKind,
    semi_major_au: f64,
    initial_angle_rad: f64,
    angular_velocity_rad_per_tick: f64,
    z_au: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OrbitalSystemRequest {
    star_name: String,
    bodies: Vec<OrbitalBodyRequest>,
    seconds_per_tick: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RingSystemRequest {
    star_name: String,
    planets: Vec<OrbitalBodyRequest>,
    sectors: f64,
    spin: f64,
    seconds_per_tick: Option<f64>,
}

impl From<OrbitalBodyRequest> for OrbitalBodySpec {
    fn from(body: OrbitalBodyRequest) -> Self {
        Self {
            name: body.name,
            body_kind: body.body_kind,
            semi_major_au: body.semi_major_au,
            initial_angle_rad: body.initial_angle_rad,
            angular_velocity_rad_per_tick: body.angular_velocity_rad_per_tick,
            z_au: body.z_au,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OrbitalBodyResponse<'a> {
    name: &'a str,
    body_kind: OrbitalBodyKind,
    semi_major_au: f64,
    initial_angle_rad: f64,
    angular_velocity_rad_per_tick: f64,
    z_au: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TopopolisSpecResponse {
    strands: u32,
    twists: u32,
    segments: u64,
    segment_length_miles: f64,
    tube_radius_miles: f64,
    orbit_radius_au: f64,
    braid_radius_au: f64,
    axial_cells: u32,
    circumferential_cells: u32,
    radial_shells: u32,
}

fn ring_centres(nodes: usize) -> Result<Vec<f64>, Error> {
    let count = js::usize_to_f64(nodes);
    let mut centres = Vec::with_capacity(nodes * RING_DIMENSIONS);
    for index in 0..nodes {
        let angle = TAU * js::usize_to_f64(index) / count;
        centres.push(cos(angle)?);
        centres.push(sin(angle)?);
    }
    Ok(centres)
}

fn pack_topology(topology: &Topology) -> Result<Vec<f64>, Error> {
    let mut out = Vec::with_capacity(
        4 + topology.row_start().len()
            + topology.targets().len()
            + topology.sources().len()
            + topology.reverse_edge().len(),
    );
    let row_start = topology.row_start();
    let targets = topology.targets();
    let sources = topology.sources();
    let reverse_edge = topology.reverse_edge();
    out.push(js::usize_to_f64(row_start.len()));
    for &entry in row_start {
        out.push(js::usize_to_f64(entry));
    }
    out.push(js::usize_to_f64(targets.len()));
    for &cell in targets {
        out.push(cell_to_js(cell)?);
    }
    out.push(js::usize_to_f64(sources.len()));
    for &cell in sources {
        out.push(cell_to_js(cell)?);
    }
    out.push(js::usize_to_f64(reverse_edge.len()));
    for &entry in reverse_edge {
        out.push(js::usize_to_f64(entry));
    }
    Ok(out)
}

fn build_topopolis_from_request(raw: &TopopolisSpecRequest) -> Result<TopopolisSpace, Error> {
    let spec = TopopolisSpec {
        strands: parse_u32(raw.strands, "strands")?,
        twists: parse_u32(raw.twists, "twists")?,
        segments: parse_safe_u64(raw.segments, "segments")?,
        segment_length_miles: raw.segment_length_miles,
        tube_radius_miles: raw.tube_radius_miles,
        orbit_radius_au: raw.orbit_radius_au,
        braid_radius_au: raw.braid_radius_au,
        axial_cells: parse_u32(raw.axial_cells, "axialCells")?,
        circumferential_cells: parse_u32(raw.circumferential_cells, "circumferentialCells")?,
        radial_shells: parse_u32(raw.radial_shells, "radialShells")?,
    };
    let space = TopopolisSpace::new(spec)?;
    match raw.seconds_per_tick {
        Some(seconds) => space.with_seconds_per_tick(seconds),
        None => Ok(space),
    }
}

impl EngineSpace {
    /// The space as the engine uses it.
    #[must_use]
    pub fn shared(&self) -> Arc<dyn Space> {
        match &self.shape {
            Shape::Cubic(space) => space.clone(),
            Shape::Hex(space) => space.clone(),
            Shape::Geodesic(space) => space.clone(),
            Shape::Network(space) => space.clone(),
            Shape::Topopolis(space) => space.clone(),
            Shape::Orbital(space) => space.clone(),
            Shape::Continuous(space) => space.clone(),
        }
    }

    fn continuous(&self) -> Result<&ContinuousSpace, Error> {
        match &self.shape {
            Shape::Continuous(space) => Ok(space.as_ref()),
            _ => Err(Error::NotAllowed("this space is not a ContinuousSpace".to_owned())),
        }
    }

    fn as_topopolis(&self) -> Result<&TopopolisSpace, Error> {
        match &self.shape {
            Shape::Topopolis(space) => Ok(space.as_ref()),
            _ => Err(Error::NotAllowed("this space is not a TopopolisSpace".to_owned())),
        }
    }

    fn orbital(&self) -> Result<&OrbitalSystemSpace, Error> {
        match &self.shape {
            Shape::Orbital(space) => Ok(space.as_ref()),
            _ => Err(Error::NotAllowed("this space is not an OrbitalSystemSpace".to_owned())),
        }
    }
}

#[wasm_bindgen]
impl EngineSpace {
    /// A cubic lattice with one axis per size; `wraps` holds 1 for each axis that wraps.
    ///
    /// # Errors
    ///
    /// A `RangeError` for mismatched lists, an invalid size or an invalid lattice.
    pub fn cubic(sizes: &[f64], wraps: &[u8], moore: bool) -> Result<Self, JsValue> {
        if sizes.len() != wraps.len() {
            return Err(to_js(&Error::InvalidArgument(
                "every axis needs a size and a wrap".to_owned(),
            )));
        }
        let axes = sizes
            .iter()
            .zip(wraps)
            .map(|(size, wrap)| {
                Ok(Axis { size: parse_safe_u64(*size, "axis size")?, wrap: *wrap != 0 })
            })
            .collect::<Result<Vec<_>, Error>>();
        let neighbourhood = if moore { Neighbourhood::Moore } else { Neighbourhood::VonNeumann };
        let lattice = js_result(axes.and_then(|axes| CubicLattice::new(&axes, neighbourhood)))?;
        Ok(Self { shape: Shape::Cubic(Arc::new(lattice)) })
    }

    /// A continuous space with one axis per extent, binned into cubes of side `bin`; `wraps` holds 1 for each axis that wraps.
    ///
    /// # Errors
    ///
    /// A `RangeError` for mismatched lists, no axis, an extent or bin that is not finite and positive, or too many bins.
    #[wasm_bindgen(js_name = continuousSpace)]
    pub fn continuous_space(extents: &[f64], wraps: &[u8], bin: f64) -> Result<Self, JsValue> {
        if extents.len() != wraps.len() {
            return Err(to_js(&Error::InvalidArgument(
                "every axis needs an extent and a wrap".to_owned(),
            )));
        }
        let axes: Vec<ContinuousAxis> = extents
            .iter()
            .zip(wraps)
            .map(|(&extent, &wrap)| ContinuousAxis { extent, wrap: wrap != 0 })
            .collect();
        let space = js_result(ContinuousSpace::new(&axes, bin))?;
        Ok(Self { shape: Shape::Continuous(Arc::new(space)) })
    }

    /// The position a free mote asked to be at `point` is held at in a continuous space: folded along each wrapped axis.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a space that is not continuous, a point of the wrong dimension, a coordinate that is not finite or one outside a bounded axis.
    #[wasm_bindgen(js_name = foldPoint)]
    pub fn fold_point(&self, point: &[f64]) -> Result<Vec<f64>, JsValue> {
        js_result(self.continuous().and_then(|space| Ok(space.fold_point(point)?.into_owned())))
    }

    /// The squared distance between two points of a continuous space, the shorter way round on each wrapped axis.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a space that is not continuous or a point it cannot hold.
    #[wasm_bindgen(js_name = squaredDistance)]
    pub fn squared_distance(&self, a: &[f64], b: &[f64]) -> Result<f64, JsValue> {
        js_result(self.continuous().and_then(|space| space.squared_distance(a, b)))
    }

    /// A hexagonal lattice of axial coordinates.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an invalid size or lattice.
    pub fn hex(columns: f64, rows: f64, wrap_q: bool, wrap_r: bool) -> Result<Self, JsValue> {
        let lattice = js_result((|| {
            let options = HexLatticeOptions {
                columns: parse_safe_u64(columns, "columns")?,
                rows: parse_safe_u64(rows, "rows")?,
                wrap_q,
                wrap_r,
            };
            HexLattice::new(options)
        })())?;
        Ok(Self { shape: Shape::Hex(Arc::new(lattice)) })
    }

    /// A geodesic sphere of a frequency.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an invalid frequency.
    pub fn geodesic(frequency: f64) -> Result<Self, JsValue> {
        let sphere =
            js_result(parse_safe_usize(frequency, "frequency").and_then(GeodesicSphere::new))?;
        Ok(Self { shape: Shape::Geodesic(Arc::new(sphere)) })
    }

    /// A regular ring network of `nodes` embedded on the unit circle, each node linked to `reach` neighbours on each side.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `nodes < 3`, `reach < 1`, or `2 * reach >= nodes`.
    #[wasm_bindgen(js_name = networkRing)]
    pub fn network_ring(nodes: f64, reach: f64) -> Result<Self, JsValue> {
        let net = js_result((|| {
            let nodes = parse_safe_usize(nodes, "nodes")?;
            let reach = parse_safe_usize(reach, "reach")?;
            if reach < 1 || nodes < 3 || 2 * reach >= nodes {
                return Err(Error::InvalidSpec(format!(
                    "a ring of {nodes} nodes cannot hold reach {reach}"
                )));
            }
            let mut linked: Vec<BTreeSet<CellId>> = vec![BTreeSet::new(); nodes];
            for node in 0..nodes {
                for step in 1..=reach {
                    let other = (node + step) % nodes;
                    let cell_a = js::usize_to_cell(node)?;
                    let cell_b = js::usize_to_cell(other)?;
                    if let Some(set) = linked.get_mut(node) {
                        set.insert(cell_b);
                    }
                    if let Some(set) = linked.get_mut(other) {
                        set.insert(cell_a);
                    }
                }
            }
            let lists: Vec<Vec<CellId>> =
                linked.into_iter().map(|set| set.into_iter().collect()).collect();
            let topology = Topology::from_neighbour_lists(&lists)?;
            let centres = ring_centres(nodes)?;
            NetworkSpace::from_topology(topology, RING_DIMENSIONS, centres)
        })())?;
        Ok(Self { shape: Shape::Network(Arc::new(net)) })
    }

    /// A Watts-Strogatz small-world network on a 2D unit circle.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid node/reach/rewiring arguments.
    #[wasm_bindgen(js_name = networkSmallWorld)]
    pub fn network_small_world(
        nodes: f64,
        reach: f64,
        rewiring: f64,
        seed: f64,
    ) -> Result<Self, JsValue> {
        let net = js_result((|| {
            let nodes = parse_safe_usize(nodes, "nodes")?;
            let reach = parse_safe_usize(reach, "reach")?;
            let mut rng = Rng::new(js::to_uint32(seed));
            NetworkSpace::small_world(nodes, reach, rewiring, &mut rng)
        })())?;
        Ok(Self { shape: Shape::Network(Arc::new(net)) })
    }

    /// A 1D small-world network: a ring of `nodes` each linked to `reach` nodes either side, then each link to a farther node rewired with probability `rewiring` using a stream seeded `seed`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid node/reach/rewiring arguments or a count beyond the platform's size.
    #[wasm_bindgen(js_name = smallWorld)]
    pub fn small_world(nodes: f64, reach: f64, rewiring: f64, seed: f64) -> Result<Self, JsValue> {
        let net = js_result((|| {
            let nodes = parse_safe_usize(nodes, "nodes")?;
            let reach = parse_safe_usize(reach, "reach")?;
            NetworkSpace::seeded(nodes, reach, rewiring, js::to_uint32(seed))
        })())?;
        Ok(Self { shape: Shape::Network(Arc::new(net)) })
    }

    /// An explicit network built from undirected `(u, v)` edge pairs and node coordinates.
    ///
    /// When `centres` is empty and `dimensions == 2`, nodes are placed on the unit circle.
    ///
    /// # Errors
    ///
    /// A `RangeError` for malformed edges, self-loops, out-of-range endpoints or invalid coordinates.
    #[wasm_bindgen(js_name = networkFromEdges)]
    pub fn network_from_edges(
        node_count: f64,
        edges: &[f64],
        dimensions: usize,
        centres: &[f64],
    ) -> Result<Self, JsValue> {
        let net = js_result((|| {
            let nodes = parse_safe_usize(node_count, "nodeCount")?;
            let (pairs, rest) = edges.as_chunks::<2>();
            if !rest.is_empty() {
                return Err(Error::InvalidArgument(
                    "edges must be a flat list of (source, target) pairs".to_owned(),
                ));
            }
            let mut linked: Vec<BTreeSet<CellId>> = vec![BTreeSet::new(); nodes];
            for [raw_a, raw_b] in pairs {
                let a = parse_cell_id(*raw_a, "edge source")?;
                let b = parse_cell_id(*raw_b, "edge target")?;
                let idx_a = js::cell_to_usize(a)?;
                let idx_b = js::cell_to_usize(b)?;
                if idx_a >= nodes || idx_b >= nodes {
                    return Err(Error::OutOfRange(format!(
                        "edge ({a}, {b}) is outside 0..{nodes}"
                    )));
                }
                if a == b {
                    return Err(Error::InvalidSpec(format!("node {a} cannot link to itself")));
                }
                if let Some(set) = linked.get_mut(idx_a) {
                    set.insert(b);
                }
                if let Some(set) = linked.get_mut(idx_b) {
                    set.insert(a);
                }
            }
            let lists: Vec<Vec<CellId>> =
                linked.into_iter().map(|set| set.into_iter().collect()).collect();
            let topology = Topology::from_neighbour_lists(&lists)?;
            let final_centres = if centres.is_empty() && dimensions == RING_DIMENSIONS {
                ring_centres(nodes)?
            } else {
                centres.to_vec()
            };
            NetworkSpace::from_topology(topology, dimensions, final_centres)
        })())?;
        Ok(Self { shape: Shape::Network(Arc::new(net)) })
    }

    /// Returns a copy of a [`NetworkSpace`] with multi-channel delayed links attached.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a non-network space, mismatched arrays or out-of-range cells.
    #[wasm_bindgen(js_name = withLinks)]
    pub fn with_links(
        &self,
        sources: &[f64],
        targets: &[f64],
        channels: &[u16],
        delays: &[u32],
    ) -> Result<Self, JsValue> {
        let updated = js_result((|| {
            let Shape::Network(network) = &self.shape else {
                return Err(Error::NotAllowed(
                    "withLinks is only supported on a NetworkSpace".to_owned(),
                ));
            };
            if sources.len() != targets.len()
                || sources.len() != channels.len()
                || sources.len() != delays.len()
            {
                return Err(Error::InvalidArgument(
                    "link sources, targets, channels and delays must have equal length".to_owned(),
                ));
            }
            let mut pairs = Vec::with_capacity(sources.len());
            for (((&raw_src, &raw_dst), &channel), &delay) in
                sources.iter().zip(targets).zip(channels).zip(delays)
            {
                let src = parse_cell_id(raw_src, "link source")?;
                let dst = parse_cell_id(raw_dst, "link target")?;
                pairs.push((src, Link::new(dst, channel, delay)));
            }
            network.as_ref().clone().with_links(&pairs)
        })())?;
        Ok(Self { shape: Shape::Network(Arc::new(updated)) })
    }

    /// Builds a [`TopopolisSpace`] from a JSON specification.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid JSON or topopolis parameters.
    pub fn topopolis(spec_json: &str) -> Result<Self, JsValue> {
        let space = js_result(
            parse::<TopopolisSpecRequest>(spec_json)
                .and_then(|req| build_topopolis_from_request(&req)),
        )?;
        Ok(Self { shape: Shape::Topopolis(Arc::new(space)) })
    }

    /// Builds the canonical 1,800,000-segment macro Heaven's River topopolis space.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `secondsPerTick` is non-positive or non-finite.
    #[wasm_bindgen(js_name = canonicalMacroTopopolis)]
    pub fn canonical_macro_topopolis(seconds_per_tick: Option<f64>) -> Result<Self, JsValue> {
        let space = js_result((|| {
            let base = TopopolisSpace::new(TopopolisSpec::canonical_macro())?;
            match seconds_per_tick {
                Some(seconds) => base.with_seconds_per_tick(seconds),
                None => Ok(base),
            }
        })())?;
        Ok(Self { shape: Shape::Topopolis(Arc::new(space)) })
    }

    /// Builds a canonical interior Heaven's River topopolis space with `axialCells x circumferentialCells` per segment.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid dimensions or `secondsPerTick`.
    #[wasm_bindgen(js_name = canonicalInteriorTopopolis)]
    pub fn canonical_interior_topopolis(
        axial_cells: u32,
        circumferential_cells: u32,
        seconds_per_tick: Option<f64>,
    ) -> Result<Self, JsValue> {
        let space = js_result((|| {
            let base = TopopolisSpace::new(TopopolisSpec::canonical_interior(
                axial_cells,
                circumferential_cells,
            ))?;
            match seconds_per_tick {
                Some(seconds) => base.with_seconds_per_tick(seconds),
                None => Ok(base),
            }
        })())?;
        Ok(Self { shape: Shape::Topopolis(Arc::new(space)) })
    }

    /// Builds an [`OrbitalSystemSpace`] from a JSON specification.
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid JSON, empty bodies or invalid orbital coordinates.
    #[wasm_bindgen(js_name = orbitalSystem)]
    pub fn orbital_system(spec_json: &str) -> Result<Self, JsValue> {
        let space = js_result((|| {
            let req: OrbitalSystemRequest = parse(spec_json)?;
            let bodies = req.bodies.into_iter().map(OrbitalBodySpec::from).collect();
            let seconds = req.seconds_per_tick.unwrap_or(DEFAULT_SECONDS_PER_TICK);
            OrbitalSystemSpace::new(req.star_name, bodies, seconds)
        })())?;
        Ok(Self { shape: Shape::Orbital(Arc::new(space)) })
    }

    /// Builds the star system of a topopolis ring from a JSON specification: its star and planets, then its sectors and docks placed along `ring` ([`OrbitalSystemSpace::around_ring`]).
    ///
    /// # Errors
    ///
    /// A `RangeError` for invalid JSON, a `ring` that is not a topopolis, no sectors, or invalid orbital coordinates.
    #[wasm_bindgen(js_name = orbitalAroundRing)]
    pub fn orbital_around_ring(spec_json: &str, ring: &Self) -> Result<Self, JsValue> {
        let space = js_result((|| {
            let req: RingSystemRequest = parse(spec_json)?;
            let planets = req.planets.into_iter().map(OrbitalBodySpec::from).collect();
            let seconds = req.seconds_per_tick.unwrap_or(DEFAULT_SECONDS_PER_TICK);
            OrbitalSystemSpace::around_ring(
                req.star_name,
                planets,
                ring.as_topopolis()?,
                parse_safe_usize(req.sectors, "sectors")?,
                req.spin,
                seconds,
            )
        })())?;
        Ok(Self { shape: Shape::Orbital(Arc::new(space)) })
    }

    /// The number of coordinates of a point.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn dimensions(&self) -> usize {
        self.shared().dimensions()
    }

    /// The number of cells, as an exact 53-bit integer.
    ///
    /// # Errors
    ///
    /// A `RangeError` if the count exceeds 53 bits.
    #[wasm_bindgen(getter, js_name = cellCount)]
    pub fn cell_count(&self) -> Result<f64, JsValue> {
        js_result(cell_to_js(self.shared().cell_count()))
    }

    /// The number of directed neighbour edges for explicit graph/geodesic spaces, `undefined` for implicit spaces.
    #[wasm_bindgen(getter, js_name = edgeCount)]
    #[must_use]
    pub fn edge_count(&self) -> Option<usize> {
        self.shared().dense_topology().map(Topology::edge_count)
    }

    /// Structural metadata describing this space.
    ///
    /// # Errors
    ///
    /// Never in practice.
    pub fn kind(&self) -> Result<JsValue, JsValue> {
        data(Ok(self.shared().kind()))
    }

    /// Packed explicit CSR arrays `[rowStartLen, ...rowStart, targetsLen, ...targets, sourcesLen, ...sources, reverseEdgeLen, ...reverseEdge]` when this space stores an eager topology, or `undefined`.
    ///
    /// # Errors
    ///
    /// A `RangeError` when an entry exceeds 53 bits.
    #[wasm_bindgen(js_name = denseTopologyArrays)]
    pub fn dense_topology_arrays(&self) -> Result<Option<Vec<f64>>, JsValue> {
        let shared = self.shared();
        shared
            .dense_topology()
            .map_or_else(|| Ok(None), |topology| js_result(pack_topology(topology)).map(Some))
    }

    /// Materialises a bounded explicit CSR topology up to `maxCells`, packed identically to `denseTopologyArrays`.
    ///
    /// # Errors
    ///
    /// A `RangeError` when `cellCount > maxCells` or `maxCells` is invalid.
    #[wasm_bindgen(js_name = materializeTopology)]
    pub fn materialize_topology(&self, max_cells: f64) -> Result<Vec<f64>, JsValue> {
        js_result((|| {
            let max_cells = parse_safe_u64(max_cells, "maxCells")?;
            let topology = Topology::materialize(self.shared().as_ref(), max_cells)?;
            pack_topology(&topology)
        })())
    }

    /// The local channel-0 neighbours of `cell` in ascending order.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an invalid or out-of-range cell id.
    pub fn neighbours(&self, cell: f64) -> Result<Vec<f64>, JsValue> {
        js_result((|| {
            let cell = parse_cell_id(cell, "cell")?;
            cells_to_js(self.shared().neighbours(cell)?)
        })())
    }

    /// Multi-channel delayed links leaving `cell`, optionally filtered by `channel`, packed as `[target, channel, delay, ...]`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an invalid or out-of-range cell id.
    pub fn links(&self, cell: f64, channel: Option<u16>) -> Result<Vec<f64>, JsValue> {
        js_result((|| {
            let cell = parse_cell_id(cell, "cell")?;
            pack_links(&self.shared().links(cell, channel)?)
        })())
    }

    /// The point at the centre of `cell`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an invalid or out-of-range cell id.
    #[wasm_bindgen(js_name = centreOf)]
    pub fn centre_of(&self, cell: f64) -> Result<Vec<f64>, JsValue> {
        js_result((|| {
            let cell = parse_cell_id(cell, "cell")?;
            self.shared().centre_of(cell)
        })())
    }

    /// The cell containing `point`, `undefined` outside a bounded space.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a point of the wrong dimension or on the zero vector of a sphere.
    #[wasm_bindgen(js_name = cellContaining)]
    pub fn cell_containing(&self, point: &[f64]) -> Result<Option<f64>, JsValue> {
        js_result((|| opt_cell_to_js(self.shared().cell_containing(point)?))())
    }

    /// The cells within `rings` neighbour steps of `cell`.
    ///
    /// # Errors
    ///
    /// A `RangeError` for an invalid or out-of-range cell id or invalid `rings`.
    #[wasm_bindgen(js_name = cellsWithin)]
    pub fn cells_within(&self, cell: f64, rings: f64) -> Result<Vec<f64>, JsValue> {
        js_result((|| {
            let cell = parse_cell_id(cell, "cell")?;
            let rings = parse_safe_usize(rings, "rings")?;
            cells_to_js(cells_within(self.shared().as_ref(), cell, rings)?)
        })())
    }

    /// The axis sizes of a cubic lattice or topopolis, empty for another space.
    ///
    /// # Errors
    ///
    /// A `RangeError` when a size exceeds 53 bits.
    #[wasm_bindgen(js_name = axisSizes)]
    pub fn axis_sizes(&self) -> Result<Vec<f64>, JsValue> {
        js_result(cells_to_js(self.shared().axis_sizes()))
    }

    /// Which axes of a cubic lattice wrap, 1 for each that does, empty for another space.
    #[wasm_bindgen(js_name = axisWraps)]
    #[must_use]
    pub fn axis_wraps(&self) -> Vec<u8> {
        match &self.shape {
            Shape::Cubic(lattice) => {
                lattice.axes().iter().map(|axis| u8::from(axis.wrap)).collect()
            }
            _ => Vec::new(),
        }
    }

    /// The integer coordinates of a cell of a cubic or hexagonal lattice.
    ///
    /// # Errors
    ///
    /// A `RangeError` for a cell outside the space or a space without lattice coordinates.
    #[wasm_bindgen(js_name = coordinatesOf)]
    pub fn coordinates_of(&self, cell: f64) -> Result<Vec<f64>, JsValue> {
        js_result((|| {
            let cell = parse_cell_id(cell, "cell")?;
            let coords = match &self.shape {
                Shape::Cubic(lattice) => lattice.coordinates_of(cell)?,
                Shape::Hex(lattice) => {
                    let (q, r) = lattice.coordinates_of(cell)?;
                    vec![q, r]
                }
                _ => {
                    return Err(Error::NotAllowed(
                        "this space has no lattice coordinates".to_owned(),
                    ));
                }
            };
            cells_to_js(coords)
        })())
    }

    /// The cell at integer coordinates of a cubic or hexagonal lattice, `undefined` outside a bounded one.
    ///
    /// # Errors
    ///
    /// A `RangeError` for non-integer coordinates, the wrong number of coordinates, or a non-lattice space.
    #[wasm_bindgen(js_name = cellAt)]
    pub fn cell_at(&self, coordinates: &[f64]) -> Result<Option<f64>, JsValue> {
        js_result((|| {
            let mut wide = Vec::with_capacity(coordinates.len());
            for &coord in coordinates {
                wide.push(parse_safe_i64(coord, "coordinate")?);
            }
            let cell = match (&self.shape, wide.as_slice()) {
                (Shape::Cubic(lattice), _) => lattice.cell_at(&wide)?,
                (Shape::Hex(lattice), [q, r]) => lattice.cell_at(*q, *r)?,
                (Shape::Hex(_), _) => {
                    return Err(Error::InvalidArgument(
                        "a hexagonal cell has two coordinates".to_owned(),
                    ));
                }
                _ => {
                    return Err(Error::NotAllowed(
                        "this space has no lattice coordinates".to_owned(),
                    ));
                }
            };
            opt_cell_to_js(cell)
        })())
    }

    /// The frequency of a geodesic sphere, `undefined` for another space.
    #[must_use]
    pub fn frequency(&self) -> Option<usize> {
        match &self.shape {
            Shape::Geodesic(sphere) => Some(sphere.frequency()),
            _ => None,
        }
    }

    /// The specification of a [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when this space is not a `TopopolisSpace`.
    #[wasm_bindgen(js_name = topopolisSpec)]
    pub fn topopolis_spec(&self) -> Result<JsValue, JsValue> {
        let topo = js_result(self.as_topopolis())?;
        let spec = topo.spec();
        data(Ok(TopopolisSpecResponse {
            strands: spec.strands,
            twists: spec.twists,
            segments: spec.segments,
            segment_length_miles: spec.segment_length_miles,
            tube_radius_miles: spec.tube_radius_miles,
            orbit_radius_au: spec.orbit_radius_au,
            braid_radius_au: spec.braid_radius_au,
            axial_cells: spec.axial_cells,
            circumferential_cells: spec.circumferential_cells,
            radial_shells: spec.radial_shells,
        }))
    }

    /// Number of cells inside a single segment of a [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace`.
    #[wasm_bindgen(js_name = segmentStride)]
    pub fn segment_stride(&self) -> Result<f64, JsValue> {
        js_result(self.as_topopolis().and_then(|t| u64_to_js(t.segment_stride(), "segmentStride")))
    }

    /// Total cylinder length in miles for a [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace`.
    #[wasm_bindgen(js_name = totalLengthMiles)]
    pub fn total_length_miles(&self) -> Result<f64, JsValue> {
        js_result(self.as_topopolis().map(TopopolisSpace::total_length_miles))
    }

    /// Total interior surface area in square miles for a [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace`.
    #[wasm_bindgen(js_name = totalSurfaceSqMiles)]
    pub fn total_surface_sq_miles(&self) -> Result<f64, JsValue> {
        js_result(self.as_topopolis().map(TopopolisSpace::total_surface_sq_miles))
    }

    /// Packs `(segment, axial, circ, shell)` into a `CellId` for a [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace` or coordinates are out of range.
    #[wasm_bindgen(js_name = cellId)]
    pub fn cell_id(&self, segment: f64, axial: u32, circ: u32, shell: u32) -> Result<f64, JsValue> {
        js_result((|| {
            let topo = self.as_topopolis()?;
            let segment = parse_safe_u64(segment, "segment")?;
            let cell = topo.cell_id(TopopolisCoord { segment, axial, circ, shell })?;
            cell_to_js(cell)
        })())
    }

    /// Unpacks a `CellId` into `[segment, axial, circ, shell]` for a [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace` or `cell` is out of range.
    pub fn decode(&self, cell: f64) -> Result<Vec<f64>, JsValue> {
        js_result((|| {
            let topo = self.as_topopolis()?;
            let cell = parse_cell_id(cell, "cell")?;
            let coord = topo.decode(cell)?;
            Ok(vec![
                u64_to_js(coord.segment, "segment")?,
                f64::from(coord.axial),
                f64::from(coord.circ),
                f64::from(coord.shell),
            ])
        })())
    }

    /// River quadrant index `0..=3` for circumferential index `circ` in a [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace`.
    #[wasm_bindgen(js_name = riverQuadrant)]
    pub fn river_quadrant(&self, circ: u32) -> Result<u8, JsValue> {
        js_result(self.as_topopolis().map(|topo| topo.river_quadrant(circ)))
    }

    /// Segment index of outer-shell space dock `dockIndex` in a [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace`.
    #[wasm_bindgen(js_name = dockSegment)]
    pub fn dock_segment(&self, dock_index: u32) -> Result<f64, JsValue> {
        js_result(
            self.as_topopolis()
                .and_then(|topo| u64_to_js(topo.dock_segment(dock_index), "dockSegment")),
        )
    }

    /// Shortest wrapped distance along the cylinder centerline between two segments, in miles.
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace` or segment numbers are invalid.
    #[wasm_bindgen(js_name = alongTubeMiles)]
    pub fn along_tube_miles(&self, seg_a: f64, seg_b: f64) -> Result<f64, JsValue> {
        js_result((|| {
            let topo = self.as_topopolis()?;
            let a = parse_safe_u64(seg_a, "segA")?;
            let b = parse_safe_u64(seg_b, "segB")?;
            Ok(topo.along_tube_miles(a, b))
        })())
    }

    /// Bit-exact 3D centerline point `[x, y, z]` in AU along a [`TopopolisSpace`] torus knot.
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace` or trigonometric reduction refuses the angle.
    #[wasm_bindgen(js_name = centerlineAu)]
    pub fn centerline_au(&self, segment_pos: f64) -> Result<Vec<f64>, JsValue> {
        js_result(
            self.as_topopolis()
                .and_then(|topo| topo.centerline_au(segment_pos))
                .map(|p| p.to_vec()),
        )
    }

    /// Bit-exact Frenet-like parallel frame `[tx, ty, tz, n1x, n1y, n1z, n2x, n2y, n2z]` along a [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace` or trigonometric reduction refuses the angle.
    #[wasm_bindgen(js_name = frameAt)]
    pub fn frame_at(&self, segment_pos: f64) -> Result<Vec<f64>, JsValue> {
        js_result((|| {
            let (t, n1, n2) = self.as_topopolis()?.frame_at(segment_pos)?;
            let mut out = Vec::with_capacity(9);
            out.extend(t);
            out.extend(n1);
            out.extend(n2);
            Ok(out)
        })())
    }

    /// 3D point `[x, y, z]` in AU on the cylinder surface of a [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace` or trigonometric reduction refuses an angle.
    #[wasm_bindgen(js_name = point3dAu)]
    pub fn point_3d_au(
        &self,
        segment_pos: f64,
        theta_rad: f64,
        radial_offset_miles: f64,
        radius_exaggeration: f64,
    ) -> Result<Vec<f64>, JsValue> {
        js_result(
            self.as_topopolis()
                .and_then(|topo| {
                    topo.point_3d_au(
                        segment_pos,
                        theta_rad,
                        radial_offset_miles,
                        radius_exaggeration,
                    )
                })
                .map(|p| p.to_vec()),
        )
    }

    /// Physical light-speed communication delay in ticks between two segments of a [`TopopolisSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace` or segment numbers are invalid.
    #[wasm_bindgen(js_name = topopolisLightDelayTicks)]
    pub fn topopolis_light_delay_ticks(&self, seg_a: f64, seg_b: f64) -> Result<u32, JsValue> {
        js_result((|| {
            let topo = self.as_topopolis()?;
            let a = parse_safe_u64(seg_a, "segA")?;
            let b = parse_safe_u64(seg_b, "segB")?;
            topo.light_delay_ticks(a, b)
        })())
    }

    /// All bodies of an [`OrbitalSystemSpace`] in cell order.
    ///
    /// # Errors
    ///
    /// A `RangeError` when not an `OrbitalSystemSpace`.
    #[wasm_bindgen(js_name = orbitalBodies)]
    pub fn orbital_bodies(&self) -> Result<JsValue, JsValue> {
        let orbital = js_result(self.orbital())?;
        let bodies: Vec<OrbitalBodyResponse<'_>> = orbital
            .bodies()
            .iter()
            .map(|b| OrbitalBodyResponse {
                name: &b.name,
                body_kind: b.body_kind,
                semi_major_au: b.semi_major_au,
                initial_angle_rad: b.initial_angle_rad,
                angular_velocity_rad_per_tick: b.angular_velocity_rad_per_tick,
                z_au: b.z_au,
            })
            .collect();
        data(Ok(bodies))
    }

    /// Starting cell index of the macro topopolis sectors in an [`OrbitalSystemSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not an `OrbitalSystemSpace`.
    #[wasm_bindgen(js_name = sectorStart)]
    pub fn sector_start(&self) -> Result<usize, JsValue> {
        js_result(self.orbital().map(OrbitalSystemSpace::sector_start))
    }

    /// Number of macro topopolis sectors in an [`OrbitalSystemSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not an `OrbitalSystemSpace`.
    #[wasm_bindgen(js_name = sectorCount)]
    pub fn sector_count(&self) -> Result<usize, JsValue> {
        js_result(self.orbital().map(OrbitalSystemSpace::sector_count))
    }

    /// Starting cell index of the outer-shell space docks in an [`OrbitalSystemSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not an `OrbitalSystemSpace`.
    #[wasm_bindgen(js_name = dockStart)]
    pub fn dock_start(&self) -> Result<usize, JsValue> {
        js_result(self.orbital().map(OrbitalSystemSpace::dock_start))
    }

    /// Number of outer-shell space docks in an [`OrbitalSystemSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not an `OrbitalSystemSpace`.
    #[wasm_bindgen(js_name = dockCount)]
    pub fn dock_count(&self) -> Result<usize, JsValue> {
        js_result(self.orbital().map(OrbitalSystemSpace::dock_count))
    }

    /// Deterministic Keplerian 3D position `[x, y, z]` in AU for `cell` at `tick` in an [`OrbitalSystemSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not an `OrbitalSystemSpace`, or `cell`/`tick` is invalid.
    #[wasm_bindgen(js_name = positionAtTick)]
    pub fn position_at_tick(&self, cell: f64, tick: f64) -> Result<Vec<f64>, JsValue> {
        js_result((|| {
            let orbital = self.orbital()?;
            let cell = parse_cell_id(cell, "cell")?;
            let tick = parse_safe_u64(tick, "tick")?;
            orbital.position_at_tick(cell, tick).map(|p| p.to_vec())
        })())
    }

    /// Physical light-speed delay in ticks between `cellA` and `cellB` at `tick` in an [`OrbitalSystemSpace`].
    ///
    /// # Errors
    ///
    /// A `RangeError` when not an `OrbitalSystemSpace`, or any argument is invalid.
    #[wasm_bindgen(js_name = orbitalLightDelayTicks)]
    pub fn orbital_light_delay_ticks(
        &self,
        cell_a: f64,
        cell_b: f64,
        tick: f64,
    ) -> Result<u32, JsValue> {
        js_result((|| {
            let orbital = self.orbital()?;
            let a = parse_cell_id(cell_a, "cellA")?;
            let b = parse_cell_id(cell_b, "cellB")?;
            let tick = parse_safe_u64(tick, "tick")?;
            orbital.light_delay_ticks(a, b, tick)
        })())
    }

    /// The orbital frame of this [`TopopolisSpace`] from what was read of its world (JSON text), with the bodies of `system`; a `system` that is no star system, as this space itself, gives a frame without bodies.
    ///
    /// # Errors
    ///
    /// A `RangeError` when not a `TopopolisSpace`, for invalid JSON or for a signal between cells `system` lacks.
    #[wasm_bindgen(js_name = orbitalFrame)]
    pub fn orbital_frame(&self, system: &Self, request_json: &str) -> Result<JsValue, JsValue> {
        data((|| {
            let request: OrbitalRequest = parse(request_json)?;
            project_orbital(&request, self.as_topopolis()?, system.orbital().ok())
        })())
    }
}
