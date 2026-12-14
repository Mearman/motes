//! Rabbits and grass: a logistic population limited by its food. Bare patches regrow with a fixed probability each tick. Each tick a rabbit steps to a random neighbouring cell, pays one unit of energy, eats the grass there for a fixed gain and dies when it has no energy left. A rabbit that holds at least the birth threshold pays the birth cost and leaves an offspring holding half of it, so reproduction costs energy and the population settles where grass growth balances what the rabbits spend.

use crate::cubic::Neighbourhood;
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{at, count, layer, pick, pick_cell, square_torus};
use crate::model::{
    AgentLayerSpec, LayerRange, ModelCategory, ModelDefinition, ModelInstance, PaletteName,
    define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::world::{SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

#[cfg(test)]
mod tests;

/// The categorical class rabbits are drawn in: sky blue.
const RABBIT_CLASS: u32 = 1;
const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 128.0;
const SIZE_DEFAULT: f64 = 32.0;
const RABBITS_MAX: f64 = 10_000.0;
const RABBITS_DEFAULT: f64 = 100.0;
const GROWTH_DEFAULT: f64 = 0.05;
const GRASS_ENERGY_MAX: f64 = 50.0;
const GRASS_ENERGY_DEFAULT: f64 = 4.0;
const THRESHOLD_MAX: f64 = 200.0;
const THRESHOLD_DEFAULT: f64 = 12.0;
const COST_MAX: f64 = 100.0;
const COST_DEFAULT: f64 = 6.0;
const INITIAL_GRASS_DEFAULT: f64 = 0.5;
const BASELINE_TICKS: u64 = 150;
/// The energy every rabbit pays each tick.
const UPKEEP: f64 = 1.0;
/// Separates the stream that scatters the initial state from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x5eed_0002;

/// The kind of every lattice cell.
pub const PATCH: &str = "patch";
/// The patch's grass: 1 grown, 0 eaten.
pub const GRASS: &str = "grass";
/// The kind of a rabbit.
pub const RABBIT: &str = "rabbit";
/// A rabbit's energy.
pub const ENERGY: &str = "energy";

#[derive(Clone, Copy)]
struct Rules {
    growth: f64,
    grass_energy: f64,
    threshold: f64,
    cost: f64,
}

fn rules(values: &Values) -> Result<Rules> {
    Ok(Rules {
        growth: values.number("grass_growth")?,
        grass_energy: values.number("grass_energy")?,
        threshold: values.number("birth_threshold")?,
        cost: values.number("birth_cost")?,
    })
}

/// The world of a rabbits and grass model with the values' parameters: every patch bare and no rabbit yet.
///
/// It is what [`World::restore`] rebuilds a saved run from. The rabbits and the initial grass are scattered by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or `size` is not a whole number of cells; [`Error::InvalidSpec`] when it is zero.
pub fn rabbits_grass_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let side = count(values, "rabbits-grass", "size")?;
    let space = Arc::new(square_torus(side, Neighbourhood::Moore)?);
    let rules = rules(values)?;
    let grow = SystemSpec::synchronous("grow", PATCH, move |mote| {
        if js::equal(mote.get(GRASS)?, 0.0) && mote.rng().next_float() < rules.growth {
            mote.set(GRASS, 1.0)?;
        }
        Ok(())
    });
    let graze = SystemSpec::sequential("graze", RABBIT, move |mote| {
        let here =
            mote.cell()?.ok_or_else(|| Error::OutOfRange("a rabbit left the world".to_owned()))?;
        let neighbours = mote.space().neighbours(here)?;
        let target = at(&neighbours, pick(mote.rng(), neighbours.len())?, "a neighbouring cell")?;
        let centre = mote.space().centre_of(target)?;
        mote.move_to(&centre)?;
        let mut energy = mote.get(ENERGY)? - UPKEEP;
        if js::equal(mote.read(PATCH, target, GRASS)?, 1.0) {
            mote.write(PATCH, target, GRASS, 0.0)?;
            energy += rules.grass_energy;
        }
        if energy <= 0.0 {
            return mote.kill();
        }
        if energy >= rules.threshold {
            energy -= rules.cost;
            mote.spawn(RABBIT, SpawnInit::at(centre).with(ENERGY, rules.cost / 2.0))?;
        }
        mote.set(ENERGY, energy)
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(PATCH).field(GRASS, FieldSpec::u8(0.0)),
            KindSpec::free(RABBIT).field(ENERGY, FieldSpec::f64(0.0)),
        ],
        systems: vec![grow, graze],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = rabbits_grass_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let rules = rules(values)?;
    let initial_grass = values.number("initial_grass")?;
    let cells = space.cell_count();
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for cell in 0..cells {
        if scatter.next_float() < initial_grass {
            world.write(PATCH, cell, GRASS, 1.0)?;
        }
    }
    for _ in 0..count(values, "rabbits-grass", "initial_rabbits")? {
        let cell = pick_cell(&mut scatter, cells)?;
        let position = space.centre_of(cell)?;
        // Below the birth threshold, so a rabbit's first offspring depends on food it has eaten.
        let energy = 1.0 + js::round(scatter.next_float() * (rules.threshold - 2.0));
        world.spawn(RABBIT, &SpawnInit::at(position).with(ENERGY, energy))?;
    }
    let layers =
        vec![layer(PATCH, GRASS, "Grass", PaletteName::Binary, LayerRange::Fixed([0.0, 1.0]))];
    let agents = vec![
        AgentLayerSpec::class(RABBIT, "Rabbits", RABBIT_CLASS).sized_by(ENERGY, LayerRange::Auto),
    ];
    Ok(ModelInstance::new(world, space, layers, agents, |world| {
        Ok(Metrics::from([
            ("rabbits".to_owned(), js::u64_to_f64(world.count(RABBIT)?)),
            ("grass".to_owned(), world.total(PATCH, GRASS)?),
        ]))
    }))
}

/// The rabbits and grass model.
///
/// Parameters: `size` (cells a side of the torus), `initial_rabbits`, `initial_grass` (the share of patches grown at the start), `grass_growth` (the chance a tick that a bare patch regrows), `grass_energy` (energy from a patch), `birth_threshold` (the energy at which a rabbit reproduces) and `birth_cost` (the energy it pays, half of which the offspring starts with). Metrics: `rabbits` and `grass` (grown patches).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
///
/// ```
/// use motes::model::{evaluate_model, rabbits_grass::rabbits_grass};
/// use motes::search::parameter::Values;
/// let metrics = evaluate_model(&rabbits_grass()?, &Values::new(), 1, 10)?;
/// assert!(metrics["rabbits"] > 0.0);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn rabbits_grass() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "rabbits-grass".to_owned(),
        title: "Rabbits and grass".to_owned(),
        summary: "Rabbits eat regrowing grass and reproduce at an energy cost, so the population settles at a carrying capacity set by the grass.".to_owned(),
        category: ModelCategory::Ecology,
        parameters: ParameterSpace::new()
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("initial_rabbits", ParameterSpec::integer(0.0, RABBITS_MAX))
            .with("initial_grass", ParameterSpec::real(0.0, 1.0))
            .with("grass_growth", ParameterSpec::real(0.0, 1.0))
            .with("grass_energy", ParameterSpec::real(0.0, GRASS_ENERGY_MAX))
            .with("birth_threshold", ParameterSpec::real(3.0, THRESHOLD_MAX))
            .with("birth_cost", ParameterSpec::real(0.0, COST_MAX)),
        defaults: Values::new()
            .with("size", SIZE_DEFAULT)
            .with("initial_rabbits", RABBITS_DEFAULT)
            .with("initial_grass", INITIAL_GRASS_DEFAULT)
            .with("grass_growth", GROWTH_DEFAULT)
            .with("grass_energy", GRASS_ENERGY_DEFAULT)
            .with("birth_threshold", THRESHOLD_DEFAULT)
            .with("birth_cost", COST_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}
