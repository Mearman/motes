//! Predator and prey: wolves and sheep on a lattice of grass. Sheep eat grass and wolves eat sheep. Every animal steps to a random neighbouring cell each tick, loses one unit of energy, eats if it can, and dies when it has no energy left. A surviving animal reproduces with a fixed probability by giving half its energy to its offspring. Eaten grass regrows after a delay.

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
use crate::topology::CellId;
use crate::world::{Pass, SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

#[cfg(test)]
mod tests;

/// The categorical class sheep are drawn in: sky blue.
const SHEEP_CLASS: u32 = 1;
/// The categorical class wolves are drawn in: vermillion.
const WOLF_CLASS: u32 = 5;
const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 128.0;
const SIZE_DEFAULT: f64 = 32.0;
const ANIMALS_MAX: f64 = 10_000.0;
const SHEEP_DEFAULT: f64 = 100.0;
const WOLVES_DEFAULT: f64 = 30.0;
const SHEEP_GAIN_MAX: f64 = 50.0;
const SHEEP_GAIN_DEFAULT: f64 = 4.0;
const WOLF_GAIN_MAX: f64 = 100.0;
const WOLF_GAIN_DEFAULT: f64 = 30.0;
const SHEEP_REPRODUCTION_DEFAULT: f64 = 0.05;
const WOLF_REPRODUCTION_DEFAULT: f64 = 0.05;
const REGROWTH_MAX: f64 = 1000.0;
const REGROWTH_DEFAULT: f64 = 30.0;
const BASELINE_TICKS: u64 = 100;
/// The energy every animal pays each tick.
const UPKEEP: f64 = 1.0;
/// Separates the stream that scatters the initial animals from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x5eed_0001;

/// The kind of every lattice cell.
pub const PATCH: &str = "patch";
/// The patch's grass: 1 grown, 0 eaten.
pub const GRASS: &str = "grass";
/// Ticks until an eaten patch regrows.
pub const TIMER: &str = "timer";
/// How many sheep stand on the patch, kept for drawing.
pub const SHEEP_HERE: &str = "sheep_here";
/// How many wolves stand on the patch, kept for drawing.
pub const WOLVES_HERE: &str = "wolves_here";
/// The kind of a sheep.
pub const SHEEP: &str = "sheep";
/// The kind of a wolf.
pub const WOLF: &str = "wolf";
/// An animal's energy.
pub const ENERGY: &str = "energy";

#[derive(Clone, Copy)]
struct Rates {
    sheep_gain: f64,
    wolf_gain: f64,
    sheep_reproduction: f64,
    wolf_reproduction: f64,
    regrowth: f64,
}

fn rates(values: &Values) -> Result<Rates> {
    Ok(Rates {
        sheep_gain: values.number("sheep_gain")?,
        wolf_gain: values.number("wolf_gain")?,
        sheep_reproduction: values.number("sheep_reproduction")?,
        wolf_reproduction: values.number("wolf_reproduction")?,
        regrowth: values.number("regrowth_time")?,
    })
}

/// Moves the animal to a random neighbouring cell and returns it.
fn step(mote: &mut Pass<'_>) -> Result<CellId> {
    let here =
        mote.cell()?.ok_or_else(|| Error::OutOfRange("an animal left the world".to_owned()))?;
    let neighbours = mote.space().neighbours(here)?;
    let target = at(&neighbours, pick(mote.rng(), neighbours.len())?, "a neighbouring cell")?;
    let centre = mote.space().centre_of(target)?;
    mote.move_to(&centre)?;
    Ok(target)
}

/// Ends an animal's tick with `energy`: it dies with none left, otherwise it may split off an offspring of `kind` holding half.
fn settle(mote: &mut Pass<'_>, kind: &str, energy: f64, reproduction: f64) -> Result<()> {
    if energy <= 0.0 {
        return mote.kill();
    }
    if mote.rng().next_float() < reproduction {
        let half = energy / 2.0;
        mote.set(ENERGY, half)?;
        let position = mote.position()?;
        return mote.spawn(kind, SpawnInit::at(position).with(ENERGY, half));
    }
    mote.set(ENERGY, energy)
}

/// The world of a predator and prey model with the values' parameters: every patch grown and no animal yet.
///
/// It is what [`World::restore`] rebuilds a saved run from. The animals and the initial grass are scattered by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or `size` is not a whole number of cells; [`Error::InvalidSpec`] when it is zero.
pub fn predator_prey_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let side = count(values, "predator-prey", "size")?;
    let space = Arc::new(square_torus(side, Neighbourhood::Moore)?);
    let rates = rates(values)?;
    let grow = SystemSpec::synchronous("grow", PATCH, |mote| {
        if js::equal(mote.get(GRASS)?, 0.0) {
            let remaining = mote.get(TIMER)? - 1.0;
            if remaining <= 0.0 {
                mote.set(GRASS, 1.0)?;
                mote.set(TIMER, 0.0)?;
            } else {
                mote.set(TIMER, remaining)?;
            }
        }
        Ok(())
    });
    let graze = SystemSpec::sequential("graze", SHEEP, move |mote| {
        let target = step(mote)?;
        let mut energy = mote.get(ENERGY)? - UPKEEP;
        if js::equal(mote.read(PATCH, target, GRASS)?, 1.0) {
            mote.write(PATCH, target, GRASS, 0.0)?;
            mote.write(PATCH, target, TIMER, rates.regrowth)?;
            energy += rates.sheep_gain;
        }
        settle(mote, SHEEP, energy, rates.sheep_reproduction)
    });
    let hunt = SystemSpec::sequential("hunt", WOLF, move |mote| {
        let target = step(mote)?;
        let mut energy = mote.get(ENERGY)? - UPKEEP;
        if let Some(&prey) = mote.occupants(SHEEP, target)?.first() {
            mote.kill_mote(SHEEP, prey)?;
            energy += rates.wolf_gain;
        }
        settle(mote, WOLF, energy, rates.wolf_reproduction)
    });
    let census = SystemSpec::synchronous("census", PATCH, |mote| {
        let slot = mote.slot();
        mote.set(SHEEP_HERE, js::usize_to_f64(mote.occupants(SHEEP, slot)?.len()))?;
        mote.set(WOLVES_HERE, js::usize_to_f64(mote.occupants(WOLF, slot)?.len()))
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(PATCH)
                .field(GRASS, FieldSpec::u8(1.0))
                .field(TIMER, FieldSpec::i32(0.0))
                .field(SHEEP_HERE, FieldSpec::u8(0.0))
                .field(WOLVES_HERE, FieldSpec::u8(0.0)),
            KindSpec::free(SHEEP).field(ENERGY, FieldSpec::f64(0.0)),
            KindSpec::free(WOLF).field(ENERGY, FieldSpec::f64(0.0)),
        ],
        systems: vec![grow, graze, hunt, census],
    })
}

/// Scatters half the patches as grown (the rest at a random point of their regrowth), then the animals over random cells with random energy below twice their gain from a meal.
fn scatter(world: &mut World, values: &Values, seed: u32) -> Result<()> {
    let rates = rates(values)?;
    let cells = world.space().cell_count();
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for cell in 0..cells {
        if scatter.next_float() < 0.5 {
            world.write(PATCH, cell, GRASS, 0.0)?;
            let timer = 1.0 + js::round(scatter.next_float() * (rates.regrowth - 1.0));
            world.write(PATCH, cell, TIMER, timer)?;
        }
    }
    for (kind, name, gain) in
        [(SHEEP, "initial_sheep", rates.sheep_gain), (WOLF, "initial_wolves", rates.wolf_gain)]
    {
        for _ in 0..count(values, "predator-prey", name)? {
            let cell = pick_cell(&mut scatter, cells)?;
            let position = world.space().centre_of(cell)?;
            let energy = js::round(scatter.next_float() * 2.0 * gain) + 1.0;
            world.spawn(kind, &SpawnInit::at(position).with(ENERGY, energy))?;
        }
    }
    Ok(())
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = predator_prey_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    scatter(&mut world, values, seed)?;
    let layers = vec![
        layer(PATCH, GRASS, "Grass", PaletteName::Binary, LayerRange::Fixed([0.0, 1.0])),
        layer(PATCH, SHEEP_HERE, "Sheep", PaletteName::Sequential, LayerRange::Fixed([0.0, 4.0])),
        layer(PATCH, WOLVES_HERE, "Wolves", PaletteName::Sequential, LayerRange::Fixed([0.0, 4.0])),
    ];
    let agents = vec![
        AgentLayerSpec::class(SHEEP, "Sheep", SHEEP_CLASS).sized_by(ENERGY, LayerRange::Auto),
        AgentLayerSpec::class(WOLF, "Wolves", WOLF_CLASS).sized_by(ENERGY, LayerRange::Auto),
    ];
    Ok(ModelInstance::new(world, space, layers, agents, |world| {
        Ok(Metrics::from([
            ("sheep".to_owned(), js::u64_to_f64(world.count(SHEEP)?)),
            ("wolves".to_owned(), js::u64_to_f64(world.count(WOLF)?)),
            ("grass".to_owned(), world.total(PATCH, GRASS)?),
        ]))
    }))
}

/// The predator and prey model.
///
/// Parameters: `size` (cells a side of the torus), `initial_sheep`, `initial_wolves`, `sheep_gain` and `wolf_gain` (energy from a meal), `sheep_reproduction` and `wolf_reproduction` (the chance a tick that a surviving animal splits off an offspring) and `regrowth_time` (ticks until eaten grass regrows). Metrics: `sheep`, `wolves` and `grass` (grown patches).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
///
/// ```
/// use motes::model::{evaluate_model, predator_prey::predator_prey};
/// use motes::search::parameter::Values;
/// let metrics = evaluate_model(&predator_prey()?, &Values::new(), 1, 10)?;
/// assert!(metrics["sheep"] > 0.0);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn predator_prey() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "predator-prey".to_owned(),
        title: "Predator and prey".to_owned(),
        summary: "Wolves hunt sheep that graze regrowing grass: the populations rise and fall in lagged cycles.".to_owned(),
        category: ModelCategory::Ecology,
        parameters: ParameterSpace::new()
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("initial_sheep", ParameterSpec::integer(0.0, ANIMALS_MAX))
            .with("initial_wolves", ParameterSpec::integer(0.0, ANIMALS_MAX))
            .with("sheep_gain", ParameterSpec::real(0.0, SHEEP_GAIN_MAX))
            .with("wolf_gain", ParameterSpec::real(0.0, WOLF_GAIN_MAX))
            .with("sheep_reproduction", ParameterSpec::real(0.0, 1.0))
            .with("wolf_reproduction", ParameterSpec::real(0.0, 1.0))
            .with("regrowth_time", ParameterSpec::integer(1.0, REGROWTH_MAX)),
        defaults: Values::new()
            .with("size", SIZE_DEFAULT)
            .with("initial_sheep", SHEEP_DEFAULT)
            .with("initial_wolves", WOLVES_DEFAULT)
            .with("sheep_gain", SHEEP_GAIN_DEFAULT)
            .with("wolf_gain", WOLF_GAIN_DEFAULT)
            .with("sheep_reproduction", SHEEP_REPRODUCTION_DEFAULT)
            .with("wolf_reproduction", WOLF_REPRODUCTION_DEFAULT)
            .with("regrowth_time", REGROWTH_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}
