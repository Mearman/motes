//! A small-world network: a ring of nodes each joined to its nearest neighbours, whose links are rewired to random nodes with a fixed probability (the Watts and Strogatz construction), as a space whose cells are the nodes.

use crate::error::{Error, Result};
use crate::js;
use crate::rng::Rng;
use crate::topology::{Space, Topology, coordinates};
use std::collections::BTreeSet;

#[cfg(test)]
mod tests;

/// A uniformly random index below `bound`, one draw of the stream.
fn index_below(rng: &mut Rng, bound: usize) -> Result<usize> {
    let bound = u32::try_from(bound)
        .map_err(|_| Error::InvalidArgument(format!("{bound} is beyond a 32-bit bound")))?;
    usize::try_from(rng.next_int(bound)?)
        .map_err(|_| Error::InvalidArgument("index overflow".to_owned()))
}

/// A network of nodes laid out round a ring for drawing, with whatever links its topology holds.
#[derive(Debug, Clone)]
pub struct Network {
    topology: Topology,
}

/// Links two nodes both ways.
fn link(a: usize, b: usize, linked: &mut [BTreeSet<usize>]) {
    if let Some(set) = linked.get_mut(a) {
        set.insert(b);
    }
    if let Some(set) = linked.get_mut(b) {
        set.insert(a);
    }
}

impl Network {
    /// A small-world network wired from a stream of its own, seeded with `seed`: the same ring, rewiring and draws as [`Network::small_world`] given `Rng::new(seed)`. A world's model passes its seed combined with a salt, so the stream is separate from the world's own.
    ///
    /// # Errors
    ///
    /// As [`Network::small_world`].
    pub fn seeded(nodes: usize, reach: usize, rewiring: f64, seed: u32) -> Result<Self> {
        Self::small_world(nodes, reach, rewiring, &mut Rng::new(seed))
    }

    /// A ring of `nodes` where each node is linked to the `reach` nodes either side, then each link to a farther node is rewired with probability `rewiring` to a uniformly random node that is neither the node itself nor already linked to it, drawing from `rng`.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when `reach` links on each side cannot fit round the ring (the ring needs at least `2 * reach + 2` nodes) or `rewiring` is not a probability from 0 to 1.
    pub fn small_world(nodes: usize, reach: usize, rewiring: f64, rng: &mut Rng) -> Result<Self> {
        if !(0.0..=1.0).contains(&rewiring) {
            return Err(Error::InvalidSpec(format!("the rewiring {rewiring} is not from 0 to 1")));
        }
        if nodes < 2 * reach + 2 {
            return Err(Error::InvalidSpec(format!(
                "a ring of {nodes} nodes cannot hold {reach} links on each side"
            )));
        }
        let mut linked: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); nodes];
        for node in 0..nodes {
            for step in 1..=reach {
                link(node, (node + step) % nodes, &mut linked);
            }
        }
        for node in 0..nodes {
            for step in 1..=reach {
                if rng.next_float() >= rewiring {
                    continue;
                }
                let far = (node + step) % nodes;
                let target = index_below(rng, nodes)?;
                let taken = linked.get(node).is_none_or(|set| set.contains(&target));
                if target == node || taken {
                    continue;
                }
                if let Some(set) = linked.get_mut(node) {
                    set.remove(&far);
                }
                if let Some(set) = linked.get_mut(far) {
                    set.remove(&node);
                }
                link(node, target, &mut linked);
            }
        }
        let lists: Vec<Vec<usize>> =
            linked.into_iter().map(|set| set.into_iter().collect()).collect();
        Ok(Self { topology: Topology::from_neighbour_lists(&lists)? })
    }
}

impl Space for Network {
    fn topology(&self) -> &Topology {
        &self.topology
    }

    fn dimensions(&self) -> usize {
        1
    }

    fn centre_of(&self, cell: usize) -> Result<Vec<f64>> {
        if cell >= self.topology.cell_count() {
            return Err(Error::OutOfRange(format!("no cell {cell}")));
        }
        Ok(vec![js::usize_to_f64(cell)])
    }

    fn cell_containing(&self, point: &[f64]) -> Result<Option<usize>> {
        let [coordinate] = coordinates::<1>(point)?;
        let nearest = js::round(coordinate);
        Ok(js::exact_usize(nearest).filter(|&cell| cell < self.topology.cell_count()))
    }
}
