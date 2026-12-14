//! Evolution of a continuous trait: organisms wander a lattice whose patches hold a regrowing resource. How much of a patch an organism can use depends on how close its heritable trait is to the environment's optimum, so organisms near the optimum gather more, reach the energy needed to reproduce sooner and leave more offspring. An offspring inherits its parent's trait plus a small random mutation, so the population's mean trait moves to the optimum from either side, and its variance is fed only by mutation.

use crate::cubic::Neighbourhood;
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::math::exp;
use crate::model::shared::{approximate_normal, at, count, layer, pick, pick_cell, square_torus};
use crate::model::{
    AgentLayerSpec, LayerRange, ModelCategory, ModelDefinition, ModelInstance, PaletteName,
    define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::world::{SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

#[cfg(test)]
mod tests;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 128.0;
const SIZE_DEFAULT: f64 = 24.0;
const POPULATION_MAX: f64 = 10_000.0;
const POPULATION_DEFAULT: f64 = 300.0;
const OPTIMUM_DEFAULT: f64 = 0.5;
const START_DEFAULT: f64 = 0.2;
const SPREAD_MAX: f64 = 0.5;
const SPREAD_DEFAULT: f64 = 0.1;
const SELECTION_MAX: f64 = 200.0;
const SELECTION_DEFAULT: f64 = 20.0;
const MUTATION_MAX: f64 = 0.2;
const MUTATION_DEFAULT: f64 = 0.02;
const REGROWTH_DEFAULT: f64 = 0.2;
const BASELINE_TICKS: u64 = 200;
/// The energy every organism pays each tick.
const UPKEEP: f64 = 1.0;
/// The energy an organism gets from a patch at full resource and full fitness.
const YIELD: f64 = 4.0;
/// The energy at which an organism reproduces, giving half of it to its offspring.
const BIRTH_ENERGY: f64 = 10.0;
/// The energy a founder starts with.
const FOUNDER_ENERGY: f64 = 5.0;
/// Separates the stream that scatters the initial organisms from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x5eed_0003;

/// The kind of every lattice cell.
pub const PATCH: &str = "patch";
/// The patch's resource, between 0 and 1.
pub const RESOURCE: &str = "resource";
/// The kind of an organism.
pub const ORGANISM: &str = "organism";
/// An organism's heritable trait, between 0 and 1.
pub const TRAIT: &str = "trait";
/// An organism's energy.
pub const ENERGY: &str = "energy";

/// A trait kept inside its range of 0 to 1.
fn bounded(value: f64) -> f64 {
    js::max(0.0, js::min(1.0, value))
}

/// The world of an evolution model with the values' parameters: every patch at full resource and no organism yet.
///
/// It is what [`World::restore`] rebuilds a saved run from. The founders are scattered by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or `size` is not a whole number of cells; [`Error::InvalidSpec`] when it is zero.
pub fn evolution_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let side = count(values, "evolution", "size")?;
    let space = Arc::new(square_torus(side, Neighbourhood::Moore)?);
    let optimum = values.number("optimum")?;
    let selection = values.number("selection")?;
    let mutation = values.number("mutation")?;
    let regrowth = values.number("regrowth")?;
    let regrow = SystemSpec::synchronous("regrow", PATCH, move |mote| {
        let resource = mote.get(RESOURCE)?;
        let recovered = regrowth * (1.0 - resource);
        mote.set(RESOURCE, resource + recovered)
    });
    let forage = SystemSpec::sequential("forage", ORGANISM, move |mote| {
        let here = mote
            .cell()?
            .ok_or_else(|| Error::OutOfRange("an organism left the world".to_owned()))?;
        let neighbours = mote.space().neighbours(here)?;
        let target = at(&neighbours, pick(mote.rng(), neighbours.len())?, "a neighbouring cell")?;
        let centre = mote.space().centre_of(target)?;
        mote.move_to(&centre)?;
        let inherited = mote.get(TRAIT)?;
        let distance = inherited - optimum;
        let fitness = exp(-selection * distance * distance);
        let resource = mote.read(PATCH, target, RESOURCE)?;
        mote.write(PATCH, target, RESOURCE, 0.0)?;
        let intake = YIELD * fitness * resource;
        let mut energy = mote.get(ENERGY)? - UPKEEP + intake;
        if energy <= 0.0 {
            return mote.kill();
        }
        if energy >= BIRTH_ENERGY {
            energy /= 2.0;
            let shift = mutation * approximate_normal(mote.rng());
            let child = bounded(inherited + shift);
            mote.spawn(ORGANISM, SpawnInit::at(centre).with(TRAIT, child).with(ENERGY, energy))?;
        }
        mote.set(ENERGY, energy)
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(PATCH).field(RESOURCE, FieldSpec::f64(1.0)),
            KindSpec::free(ORGANISM)
                .field(TRAIT, FieldSpec::f64(0.0))
                .field(ENERGY, FieldSpec::f64(0.0)),
        ],
        systems: vec![regrow, forage],
    })
}

/// The trait of every living organism.
fn traits(world: &World, cells: CellId) -> Result<Vec<f64>> {
    let mut found = Vec::new();
    for cell in 0..cells {
        for slot in world.occupants(ORGANISM, cell)? {
            found.push(world.read(ORGANISM, slot, TRAIT)?);
        }
    }
    Ok(found)
}

/// The mean and the population variance of some numbers, both 0 for none.
fn mean_and_variance(numbers: &[f64]) -> (f64, f64) {
    if numbers.is_empty() {
        return (0.0, 0.0);
    }
    let total = js::usize_to_f64(numbers.len());
    let mean = numbers.iter().sum::<f64>() / total;
    let variance = numbers.iter().map(|value| (value - mean) * (value - mean)).sum::<f64>() / total;
    (mean, variance)
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = evolution_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let start = values.number("initial_trait")?;
    let spread = values.number("initial_spread")?;
    let cells = space.cell_count();
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for _ in 0..count(values, "evolution", "initial_population")? {
        let position = space.centre_of(pick_cell(&mut scatter, cells)?)?;
        let shift = spread * approximate_normal(&mut scatter);
        let inherited = bounded(start + shift);
        world.spawn(
            ORGANISM,
            &SpawnInit::at(position).with(TRAIT, inherited).with(ENERGY, FOUNDER_ENERGY),
        )?;
    }
    let layers = vec![layer(
        PATCH,
        RESOURCE,
        "Resource",
        PaletteName::Sequential,
        LayerRange::Fixed([0.0, 1.0]),
    )];
    let agents = vec![
        AgentLayerSpec::field(
            ORGANISM,
            "Organisms",
            TRAIT,
            PaletteName::Sequential,
            LayerRange::Fixed([0.0, 1.0]),
        )
        .sized_by(ENERGY, LayerRange::Auto),
    ];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| {
        let (mean, variance) = mean_and_variance(&traits(world, cells)?);
        Ok(Metrics::from([
            ("mean_trait".to_owned(), mean),
            ("population".to_owned(), js::u64_to_f64(world.count(ORGANISM)?)),
            ("variance".to_owned(), variance),
        ]))
    }))
}

/// The evolution model.
///
/// Parameters: `size` (cells a side of the torus), `initial_population`, `initial_trait` and `initial_spread` (the mean and spread of the founders' trait), `optimum` (the trait best suited to the environment), `selection` (how fast fitness falls with distance from the optimum; 0 makes every trait equally fit), `mutation` (the spread of an offspring's trait around its parent's) and `regrowth` (the share of a patch's missing resource that returns each tick). Metrics: `mean_trait`, `variance` and `population`.
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
///
/// ```
/// use motes::model::{evaluate_model, evolution::evolution};
/// use motes::search::parameter::Values;
/// let metrics = evaluate_model(&evolution()?, &Values::new(), 1, 10)?;
/// assert!(metrics["population"] > 0.0);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn evolution() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "evolution".to_owned(),
        title: "Evolution".to_owned(),
        summary: "A heritable trait under selection and mutation on a regrowing resource: the population's mean trait climbs to the optimum from either side.".to_owned(),
        category: ModelCategory::Ecology,
        parameters: ParameterSpace::new()
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("initial_population", ParameterSpec::integer(0.0, POPULATION_MAX))
            .with("initial_trait", ParameterSpec::real(0.0, 1.0))
            .with("initial_spread", ParameterSpec::real(0.0, SPREAD_MAX))
            .with("optimum", ParameterSpec::real(0.0, 1.0))
            .with("selection", ParameterSpec::real(0.0, SELECTION_MAX))
            .with("mutation", ParameterSpec::real(0.0, MUTATION_MAX))
            .with("regrowth", ParameterSpec::real(0.0, 1.0)),
        defaults: Values::new()
            .with("size", SIZE_DEFAULT)
            .with("initial_population", POPULATION_DEFAULT)
            .with("initial_trait", START_DEFAULT)
            .with("initial_spread", SPREAD_DEFAULT)
            .with("optimum", OPTIMUM_DEFAULT)
            .with("selection", SELECTION_DEFAULT)
            .with("mutation", MUTATION_DEFAULT)
            .with("regrowth", REGROWTH_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}
