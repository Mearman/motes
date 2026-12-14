//! General-purpose explicit graph spaces with optional multi-channel delayed links.

use crate::error::{Error, Result};
use crate::js;
use crate::math::{cos, sin};
use crate::rng::Rng;
use crate::topology::{CellId, Link, Space, SpaceKind, Topology, check_dimensions, no_cell};
use core::f64::consts::TAU;
use std::collections::{BTreeMap, BTreeSet};

const RING_DIMENSIONS: usize = 2;

#[cfg(test)]
mod tests;

/// Alias preserving compatibility with code naming the small-world network type `Network`.
pub type Network = NetworkSpace;

/// An explicit graph of nodes embedded in `dimensions`-dimensional continuous space, with symmetric local adjacency and optional multi-channel delayed [`Link`]s.
#[derive(Debug, Clone, PartialEq)]
pub struct NetworkSpace {
    topology: Topology,
    extra_links: BTreeMap<CellId, Vec<Link>>,
    dimensions: usize,
    centres: Vec<f64>,
}

fn link_pair(a: usize, b: usize, linked: &mut [BTreeSet<CellId>]) -> Result<()> {
    let cell_a = js::usize_to_cell(a)?;
    let cell_b = js::usize_to_cell(b)?;
    if let Some(set) = linked.get_mut(a) {
        set.insert(cell_b);
    }
    if let Some(set) = linked.get_mut(b) {
        set.insert(cell_a);
    }
    Ok(())
}

fn wire_small_world(nodes: usize, reach: usize, rewiring: f64, rng: &mut Rng) -> Result<Topology> {
    if nodes < 2 * reach + 2 {
        return Err(Error::InvalidSpec(format!(
            "a ring of {nodes} nodes cannot hold {reach} links on each side"
        )));
    }
    if !rewiring.is_finite() || !(0.0..=1.0).contains(&rewiring) {
        return Err(Error::InvalidSpec(format!("rewiring must be in [0, 1], received {rewiring}")));
    }
    let bound = u32::try_from(nodes)
        .map_err(|_| Error::InvalidSpec(format!("{nodes} nodes exceed 32-bit rng bound")))?;
    let mut linked: Vec<BTreeSet<CellId>> = vec![BTreeSet::new(); nodes];
    for node in 0..nodes {
        for step in 1..=reach {
            link_pair(node, (node + step) % nodes, &mut linked)?;
        }
    }
    for node in 0..nodes {
        for step in 1..=reach {
            if rng.next_float() >= rewiring {
                continue;
            }
            let far = (node + step) % nodes;
            let far_id = js::usize_to_cell(far)?;
            let node_id = js::usize_to_cell(node)?;
            let target = usize::try_from(rng.next_int(bound)?)
                .map_err(|_| Error::InvalidSpec("target node overflow".to_owned()))?;
            let target_id = js::usize_to_cell(target)?;
            let taken = linked.get(node).is_none_or(|set| set.contains(&target_id));
            if target == node || taken {
                continue;
            }
            if let Some(set) = linked.get_mut(node) {
                set.remove(&far_id);
            }
            if let Some(set) = linked.get_mut(far) {
                set.remove(&node_id);
            }
            link_pair(node, target, &mut linked)?;
        }
    }
    let lists: Vec<Vec<CellId>> = linked.into_iter().map(|set| set.into_iter().collect()).collect();
    Topology::from_neighbour_lists(&lists)
}

impl NetworkSpace {
    /// Builds a network space from an explicit CSR [`Topology`] and flattened node coordinates (`cell_count * dimensions`).
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when `dimensions == 0`, `centres.len()` does not equal `cell_count * dimensions`, or any coordinate is non-finite.
    pub fn from_topology(topology: Topology, dimensions: usize, centres: Vec<f64>) -> Result<Self> {
        if dimensions == 0 {
            return Err(Error::InvalidSpec("a network needs at least one coordinate".to_owned()));
        }
        let cells = js::cell_to_usize(topology.cell_count())?;
        let expected = cells
            .checked_mul(dimensions)
            .ok_or_else(|| Error::InvalidSpec("network coordinates overflow".to_owned()))?;
        if centres.len() != expected {
            return Err(Error::InvalidSpec(format!(
                "expected {expected} coordinate values, received {}",
                centres.len()
            )));
        }
        if centres.iter().any(|value| !value.is_finite()) {
            return Err(Error::InvalidSpec("network coordinates must be finite".to_owned()));
        }
        Ok(Self { topology, extra_links: BTreeMap::new(), dimensions, centres })
    }

    /// Builds a small-world network wired from `Rng::new(seed)` with 1D node coordinates `0..nodes`.
    ///
    /// # Errors
    ///
    /// As [`NetworkSpace::small_world`].
    pub fn seeded(nodes: usize, reach: usize, rewiring: f64, seed: u32) -> Result<Self> {
        let topology = wire_small_world(nodes, reach, rewiring, &mut Rng::new(seed))?;
        let centres = (0..nodes).map(js::usize_to_f64).collect();
        Self::from_topology(topology, 1, centres)
    }

    /// Builds a Watts–Strogatz small-world network on a unit ring in 2D.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when `nodes < 2 * reach + 2`, `rewiring` is outside `[0, 1]`, or `nodes` exceeds platform capacity.
    pub fn small_world(nodes: usize, reach: usize, rewiring: f64, rng: &mut Rng) -> Result<Self> {
        let topology = wire_small_world(nodes, reach, rewiring, rng)?;
        let count = js::usize_to_f64(nodes);
        let mut centres = Vec::with_capacity(nodes * RING_DIMENSIONS);
        for index in 0..nodes {
            let angle = TAU * js::usize_to_f64(index) / count;
            centres.push(cos(angle)?);
            centres.push(sin(angle)?);
        }
        Self::from_topology(topology, RING_DIMENSIONS, centres)
    }

    /// Attaches directed multi-channel delayed links to the network.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfRange`] when any source or target cell is outside the network.
    pub fn with_links(mut self, links: &[(CellId, Link)]) -> Result<Self> {
        let count = self.topology.cell_count();
        for &(source, link) in links {
            if source >= count {
                return Err(no_cell(source));
            }
            if link.target >= count {
                return Err(no_cell(link.target));
            }
            self.extra_links.entry(source).or_default().push(link);
        }
        for list in self.extra_links.values_mut() {
            list.sort();
        }
        Ok(self)
    }

    /// The underlying explicit CSR [`Topology`].
    #[must_use]
    pub const fn topology(&self) -> &Topology {
        &self.topology
    }
}

impl Space for NetworkSpace {
    fn cell_count(&self) -> u64 {
        self.topology.cell_count()
    }

    fn dimensions(&self) -> usize {
        self.dimensions
    }

    fn dense_topology(&self) -> Option<&Topology> {
        Some(&self.topology)
    }

    fn kind(&self) -> SpaceKind {
        SpaceKind::Network { node_count: self.topology.cell_count() }
    }

    fn centre_of(&self, cell: CellId) -> Result<Vec<f64>> {
        if cell >= self.cell_count() {
            return Err(no_cell(cell));
        }
        let idx = js::cell_to_usize(cell)?;
        let start = idx * self.dimensions;
        self.centres
            .get(start..start + self.dimensions)
            .map(<[f64]>::to_vec)
            .ok_or_else(|| no_cell(cell))
    }

    fn cell_containing(&self, point: &[f64]) -> Result<Option<CellId>> {
        check_dimensions(point, self.dimensions)?;
        if point.iter().any(|value| !value.is_finite()) {
            return Ok(None);
        }
        let nodes = js::cell_to_usize(self.cell_count())?;
        let mut best: Option<CellId> = None;
        let mut best_distance = f64::INFINITY;
        for index in 0..nodes {
            let start = index * self.dimensions;
            let Some(centre) = self.centres.get(start..start + self.dimensions) else {
                continue;
            };
            let mut dist_sq = 0.0;
            for (a, b) in point.iter().zip(centre) {
                let d = a - b;
                let sq = d * d;
                dist_sq += sq;
            }
            if dist_sq < best_distance {
                best_distance = dist_sq;
                best = Some(js::usize_to_cell(index)?);
            }
        }
        Ok(best)
    }

    fn neighbours_into(&self, cell: CellId, out: &mut Vec<CellId>) -> Result<()> {
        if cell >= self.cell_count() {
            return Err(no_cell(cell));
        }
        out.extend_from_slice(self.topology.neighbours(cell));
        Ok(())
    }

    fn links_into(&self, cell: CellId, channel: Option<u16>, out: &mut Vec<Link>) -> Result<()> {
        if cell >= self.cell_count() {
            return Err(no_cell(cell));
        }
        if let Some(list) = self.extra_links.get(&cell) {
            for &link in list {
                if channel.is_none_or(|wanted| link.channel == wanted) {
                    out.push(link);
                }
            }
        }
        Ok(())
    }
}
