//! Geodesic spheres: the vertices of a subdivided icosahedron on the unit sphere.

use crate::error::{Error, Result};
use crate::js;
use crate::topology::{Space, Topology, check_dimensions, no_cell};
use std::collections::{BTreeMap, BTreeSet};

const DIMENSIONS: usize = 3;
const FIVE: f64 = 5.0;
/// The squared length of an icosahedron edge: the corners (0, 1, phi) and (0, -1, phi) are 2 apart.
const EDGE_LENGTH_SQUARED: f64 = 4.0;
/// Far below the gap between the edge length and the next distance between corners, far above rounding error.
const EDGE_TOLERANCE: f64 = 1e-9;
const SIGNS: [f64; 2] = [-1.0, 1.0];

type Vector = [f64; 3];

/// The twelve icosahedron corners, before normalisation: the cyclic permutations of (0, +-1, +-phi), ordered by the sign of the unit coordinate, then the sign of phi, then the permutation. The cell numbering depends on this order.
fn corners() -> Vec<Vector> {
    let sum = 1.0 + FIVE.sqrt();
    let golden_ratio = sum / 2.0;
    let mut corners = Vec::with_capacity(SIGNS.len() * SIGNS.len() * DIMENSIONS);
    for first in SIGNS {
        for second in SIGNS {
            let phi = second * golden_ratio;
            corners.push([0.0, first, phi]);
            corners.push([first, phi, 0.0]);
            corners.push([phi, 0.0, first]);
        }
    }
    corners
}

fn squared_distance(a: Vector, b: Vector) -> f64 {
    let [ax, ay, az] = a;
    let [bx, by, bz] = b;
    let dx = (ax - bx) * (ax - bx);
    let dy = (ay - by) * (ay - by);
    let dz = (az - bz) * (az - bz);
    dx + dy + dz
}

fn adjacent(a: Vector, b: Vector) -> bool {
    (squared_distance(a, b) - EDGE_LENGTH_SQUARED).abs() < EDGE_TOLERANCE
}

/// The twenty faces as corner triples (index and vector): every triple of mutually adjacent corners, in ascending lexicographic order of the indices. The cell numbering depends on this order.
fn faces(corners: &[Vector]) -> Vec<[(usize, Vector); 3]> {
    let mut faces = Vec::new();
    for (a, &corner_a) in corners.iter().enumerate() {
        for (b, &corner_b) in corners.iter().enumerate().skip(a + 1) {
            for (c, &corner_c) in corners.iter().enumerate().skip(b + 1) {
                if adjacent(corner_a, corner_b)
                    && adjacent(corner_b, corner_c)
                    && adjacent(corner_a, corner_c)
                {
                    faces.push([(a, corner_a), (b, corner_b), (c, corner_c)]);
                }
            }
        }
    }
    faces
}

/// A space whose cells are the vertices of a subdivided icosahedron projected onto the unit sphere. Twelve cells (the icosahedron corners) have five neighbours and every other cell has six.
///
/// Each face is subdivided into `frequency` squared small triangles. A vertex is identified by the integer weights it gives the corners of its face, keyed by the corners with a non-zero weight, so a vertex shared by several faces is the same cell whichever face reaches it, with no float comparison. Cells are numbered in order of first appearance, walking the faces in order and, within a face, the weights (a, b, c) with b ascending and then c ascending. A centre is a unit vector, and a point belongs to the cell whose centre has the largest dot product with it.
///
/// ```
/// use motes::geodesic::GeodesicSphere;
/// use motes::Space;
/// let sphere = GeodesicSphere::new(2)?;
/// assert_eq!(sphere.cell_count(), 42);
/// assert_eq!(sphere.neighbours(0).len(), 5);
/// assert_eq!(sphere.cell_containing(&sphere.centre_of(17)?)?, Some(17));
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone, PartialEq)]
pub struct GeodesicSphere {
    frequency: usize,
    centres: Vec<Vector>,
    topology: Topology,
}

impl GeodesicSphere {
    /// Creates a geodesic sphere; frequency 1 is the icosahedron itself.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when the frequency is 0.
    pub fn new(frequency: usize) -> Result<Self> {
        if frequency < 1 {
            return Err(Error::InvalidSpec(
                "frequency must be a positive integer, received 0".to_owned(),
            ));
        }
        let corners = corners();
        let mut centres: Vec<Vector> = Vec::new();
        let mut cell_of_key: BTreeMap<Vec<(usize, usize)>, usize> = BTreeMap::new();
        let mut neighbour_sets: Vec<BTreeSet<usize>> = Vec::new();
        for face in faces(&corners) {
            let mut cell_of = |b: usize, c: usize| -> usize {
                let a = frequency - b - c;
                let [(index_a, vector_a), (index_b, vector_b), (index_c, vector_c)] = face;
                let key: Vec<(usize, usize)> = [(index_a, a), (index_b, b), (index_c, c)]
                    .into_iter()
                    .filter(|(_, weight)| *weight != 0)
                    .collect();
                if let Some(&known) = cell_of_key.get(&key) {
                    return known;
                }
                let (wa, wb, wc) = (js::usize_to_f64(a), js::usize_to_f64(b), js::usize_to_f64(c));
                let combine = |axis: usize| {
                    let pick = |vector: Vector| vector.get(axis).copied().unwrap_or(0.0);
                    let first = wa * pick(vector_a);
                    let second = wb * pick(vector_b);
                    let third = wc * pick(vector_c);
                    first + second + third
                };
                let (x, y, z) = (combine(0), combine(1), combine(2));
                let length = dot([x, y, z], [x, y, z]).sqrt();
                let cell = centres.len();
                centres.push([x / length, y / length, z / length]);
                neighbour_sets.push(BTreeSet::new());
                cell_of_key.insert(key, cell);
                cell
            };
            for b in 0..=frequency {
                for c in 0..=frequency - b {
                    cell_of(b, c);
                }
            }
            let mut links = Vec::new();
            for b in 0..frequency {
                for c in 0..frequency - b {
                    let origin = cell_of(b, c);
                    let along_b = cell_of(b + 1, c);
                    let along_c = cell_of(b, c + 1);
                    links.extend([(origin, along_b), (origin, along_c), (along_b, along_c)]);
                }
            }
            for (a, b) in links {
                if let Some(set) = neighbour_sets.get_mut(a) {
                    set.insert(b);
                }
                if let Some(set) = neighbour_sets.get_mut(b) {
                    set.insert(a);
                }
            }
        }
        let lists: Vec<Vec<usize>> =
            neighbour_sets.into_iter().map(|set| set.into_iter().collect()).collect();
        Ok(Self { frequency, centres, topology: Topology::from_neighbour_lists(&lists)? })
    }

    /// How many segments each icosahedron edge is divided into.
    #[must_use]
    pub const fn frequency(&self) -> usize {
        self.frequency
    }
}

fn dot(a: Vector, b: Vector) -> f64 {
    let [ax, ay, az] = a;
    let [bx, by, bz] = b;
    let first = ax * bx;
    let second = ay * by;
    let third = az * bz;
    first + second + third
}

impl Space for GeodesicSphere {
    fn topology(&self) -> &Topology {
        &self.topology
    }

    fn dimensions(&self) -> usize {
        DIMENSIONS
    }

    fn centre_of(&self, cell: usize) -> Result<Vec<f64>> {
        self.centres.get(cell).map(|centre| centre.to_vec()).ok_or_else(|| no_cell(cell))
    }

    fn cell_containing(&self, point: &[f64]) -> Result<Option<usize>> {
        check_dimensions(point, DIMENSIONS)?;
        let vector = [
            point.first().copied().unwrap_or(0.0),
            point.get(1).copied().unwrap_or(0.0),
            point.get(2).copied().unwrap_or(0.0),
        ];
        if vector.iter().all(|coordinate| *coordinate == 0.0) {
            return Err(Error::InvalidArgument("the zero vector has no direction".to_owned()));
        }
        let mut best = 0;
        let mut best_dot = f64::NEG_INFINITY;
        for (cell, centre) in self.centres.iter().enumerate() {
            let dot = dot(vector, *centre);
            if dot > best_dot {
                best_dot = dot;
                best = cell;
            }
        }
        Ok(Some(best))
    }
}
