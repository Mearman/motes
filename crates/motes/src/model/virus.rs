//! An epidemic on a small-world network: a susceptible, infected, recovered (SIR) process on a ring of nodes, each joined to its nearest neighbours, whose links are rewired to random nodes with a fixed probability (the Watts and Strogatz construction). Each tick an infected node recovers with a fixed probability and infects each susceptible neighbour with another. An outbreak spreads when transmission is high enough relative to recovery, and rewiring adds shortcuts that carry it across the ring sooner.

use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{count, layer, pick};
use crate::model::{
    LayerRange, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::{Space, Topology, check_dimensions};
use crate::world::{SystemSpec, World, WorldSpec};
use std::collections::BTreeSet;
use std::sync::Arc;

#[cfg(test)]
mod tests;

const NODES_MIN: f64 = 20.0;
const NODES_MAX: f64 = 5000.0;
const NODES_DEFAULT: f64 = 400.0;
const REACH_MAX: f64 = 10.0;
const REACH_DEFAULT: f64 = 2.0;
const REWIRING_DEFAULT: f64 = 0.05;
const TRANSMISSION_DEFAULT: f64 = 0.25;
const RECOVERY_DEFAULT: f64 = 0.1;
const SEEDS_MAX: f64 = 100.0;
const SEEDS_DEFAULT: f64 = 4.0;
const BASELINE_TICKS: u64 = 60;
/// Separates the stream that wires the network from the world's own stream.
const NETWORK_SALT: u32 = 0x5eed_0006;
/// Separates the stream that picks the first infections from the world's own stream and the network's.
const INITIAL_STATE_SALT: u32 = 0x5eed_0007;

/// The kind of every node.
pub const NODE: &str = "node";
/// The node's state: 0 susceptible, 1 infected, 2 recovered.
pub const STATE: &str = "state";
/// The state of a node that can catch the disease.
pub const SUSCEPTIBLE: f64 = 0.0;
/// The state of a node that carries and spreads it.
pub const INFECTED: f64 = 1.0;
/// The state of a node that has recovered and cannot catch it again.
pub const RECOVERED: f64 = 2.0;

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
    /// A ring of `nodes` where each node is linked to the `reach` nodes either side, then each link to a farther node is rewired with probability `rewiring` to a uniformly random node that is neither the node itself nor already linked to it, drawing from `rng`.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidSpec`] when `reach` links on each side cannot fit round the ring (the ring needs at least `2 * reach + 2` nodes).
    pub fn small_world(nodes: usize, reach: usize, rewiring: f64, rng: &mut Rng) -> Result<Self> {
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
                let target = pick(rng, nodes)?;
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
        check_dimensions(point, 1)?;
        let nearest = js::round(point.first().copied().unwrap_or(f64::NAN));
        Ok(js::exact_usize(nearest).filter(|&cell| cell < self.topology.cell_count()))
    }
}

/// The world of an epidemic on a small-world network built from the values and the seed: every node susceptible.
///
/// It is what [`World::restore`] rebuilds a saved run from. The network is wired from the seed; the first infections are chosen by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or not a whole number where one is required; [`Error::InvalidSpec`] when the ring cannot hold the links.
pub fn virus_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let nodes = count(values, "virus", "nodes")?;
    let reach = count(values, "virus", "reach")?;
    let mut wiring = Rng::new(seed ^ NETWORK_SALT);
    let space =
        Arc::new(Network::small_world(nodes, reach, values.number("rewiring")?, &mut wiring)?);
    let transmission = values.number("transmission")?;
    let recovery = values.number("recovery")?;
    let spread = SystemSpec::synchronous("spread", NODE, move |mote| {
        let state = mote.get(STATE)?;
        if js::equal(state, INFECTED) {
            if mote.rng().next_float() < recovery {
                mote.set(STATE, RECOVERED)?;
            }
            return Ok(());
        }
        if !js::equal(state, SUSCEPTIBLE) {
            return Ok(());
        }
        let neighbours = mote.space().neighbours(mote.slot()).to_vec();
        for neighbour in neighbours {
            if js::equal(mote.read(NODE, neighbour, STATE)?, INFECTED)
                && mote.rng().next_float() < transmission
            {
                return mote.set(STATE, INFECTED);
            }
        }
        Ok(())
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![KindSpec::anchored(NODE).field(STATE, FieldSpec::u8(SUSCEPTIBLE))],
        systems: vec![spread],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = virus_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let nodes = space.cell_count();
    let mut choose = Rng::new(seed ^ INITIAL_STATE_SALT);
    let mut infected = 0;
    let wanted = count(values, "virus", "initial_infected")?.min(nodes);
    while infected < wanted {
        let node = pick(&mut choose, nodes)?;
        if js::equal(world.read(NODE, node, STATE)?, SUSCEPTIBLE) {
            world.write(NODE, node, STATE, INFECTED)?;
            infected += 1;
        }
    }
    let layers =
        vec![layer(NODE, STATE, "State", PaletteName::Categorical, LayerRange::Fixed([0.0, 2.0]))];
    let population = js::usize_to_f64(nodes);
    Ok(ModelInstance::new(world, space, layers, move |world| {
        let mut tally = [0.0; 3];
        for node in 0..nodes {
            let state = world.read(NODE, node, STATE)?;
            if let Some(slot) = js::exact_usize(state).and_then(|index| tally.get_mut(index)) {
                *slot += 1.0;
            }
        }
        let [susceptible, infected, recovered] = tally;
        Ok(Metrics::from([
            ("attack_rate".to_owned(), (infected + recovered) / population),
            ("infected".to_owned(), infected),
            ("population".to_owned(), susceptible + infected + recovered),
            ("recovered".to_owned(), recovered),
            ("susceptible".to_owned(), susceptible),
        ]))
    }))
}

/// The epidemic model.
///
/// Parameters: `nodes`, `reach` (links on each side of a node before rewiring), `rewiring` (the chance each link is rewired to a random node), `transmission` (the chance a tick that an infected neighbour passes the disease on), `recovery` (the chance a tick that an infected node recovers) and `initial_infected`. Metrics: `susceptible`, `infected` and `recovered` (node counts), `population` (their sum) and `attack_rate` (the share that has been infected).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
///
/// ```
/// use motes::model::{evaluate_model, virus::virus};
/// use motes::search::parameter::Values;
/// let metrics = evaluate_model(&virus()?, &Values::new(), 1, 10)?;
/// assert_eq!(metrics["population"], 400.0);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn virus() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "virus".to_owned(),
        title: "Virus".to_owned(),
        summary: "An SIR epidemic on a small-world network: it dies out below a transmission threshold, and shortcuts from rewiring make an outbreak peak sooner.".to_owned(),
        category: ModelCategory::Social,
        parameters: ParameterSpace::new()
            .with("nodes", ParameterSpec::integer(NODES_MIN, NODES_MAX))
            .with("reach", ParameterSpec::integer(1.0, REACH_MAX))
            .with("rewiring", ParameterSpec::real(0.0, 1.0))
            .with("transmission", ParameterSpec::real(0.0, 1.0))
            .with("recovery", ParameterSpec::real(0.0, 1.0))
            .with("initial_infected", ParameterSpec::integer(0.0, SEEDS_MAX)),
        defaults: Values::new()
            .with("nodes", NODES_DEFAULT)
            .with("reach", REACH_DEFAULT)
            .with("rewiring", REWIRING_DEFAULT)
            .with("transmission", TRANSMISSION_DEFAULT)
            .with("recovery", RECOVERY_DEFAULT)
            .with("initial_infected", SEEDS_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}
