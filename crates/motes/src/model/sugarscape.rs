//! Sugarscape: a small economy on a landscape of sugar. Each patch has a fixed capacity drawn from fractal noise, holds up to that much sugar and regrows a fixed amount each tick. Agents differ in metabolism (the sugar they burn each tick) and vision (how far they see along the lattice). Each tick an agent moves to the unoccupied visible patch with the most sugar (the nearest of equals, then at random), or stays on its own patch when it sees none unoccupied, harvests it, pays its metabolism and dies when its wealth is gone. Quantities are whole numbers, so every sum is exact.

use crate::cells_within::cells_within;
use crate::cubic::Neighbourhood;
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, GeneratorSpec, KindSpec};
use crate::model::shared::{at, count, layer, pick, pick_cell, square_torus};
use crate::model::{
    AgentLayerSpec, LayerRange, ModelCategory, ModelDefinition, ModelInstance, PaletteName,
    define_model,
};
use crate::noise::{FractalOptions, fractal_noise};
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
const SIZE_DEFAULT: f64 = 32.0;
const AGENTS_MAX: f64 = 5000.0;
const AGENTS_DEFAULT: f64 = 150.0;
const WEALTH_MAX: f64 = 1000.0;
const WEALTH_DEFAULT: f64 = 20.0;
const METABOLISM_MAX: f64 = 10.0;
const METABOLISM_DEFAULT: f64 = 4.0;
const VISION_MAX: f64 = 10.0;
const VISION_DEFAULT: f64 = 6.0;
const GROWBACK_MAX: f64 = 10.0;
const GROWBACK_DEFAULT: f64 = 1.0;
const CAPACITY_LEVELS: f64 = 5.0;
const BASELINE_TICKS: u64 = 100;
/// How many octaves of noise shape the landscape.
const OCTAVES: u32 = 3;
/// Cells of the lattice per unit of the noise's lattice: the size of the landscape's features.
const FEATURE_SIZE: f64 = 8.0;
/// The noise values mapped to the lowest and highest capacity, fitted to where fractal noise of three octaves mostly lies.
const NOISE_LOW: f64 = 0.3;
const NOISE_HIGH: f64 = 0.7;
/// Separates the stream that scatters the initial agents from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x5eed_0008;

/// The kind of every lattice cell.
pub const PATCH: &str = "patch";
/// The most sugar the patch holds: a whole number from 0 up to four, generated from the seed.
pub const CAPACITY: &str = "capacity";
/// The sugar on the patch now.
pub const SUGAR: &str = "sugar";
/// How many agents stand on the patch, kept for drawing.
pub const AGENTS_HERE: &str = "agents_here";
/// The kind of an agent.
pub const AGENT: &str = "agent";
/// An agent's accumulated sugar.
pub const WEALTH: &str = "wealth";
/// The sugar an agent burns each tick.
pub const METABOLISM: &str = "metabolism";
/// How many steps along the lattice an agent sees.
pub const VISION: &str = "vision";

/// The capacity of a patch: fractal noise over the patch's position, spread over whole levels from 0 to 4.
fn capacity_at(cell: CellId, space: &dyn crate::Space, seed: u32) -> Result<f64> {
    let centre = space.centre_of(cell)?;
    let point: Vec<f64> = centre.iter().map(|coordinate| coordinate / FEATURE_SIZE).collect();
    let noise = fractal_noise(seed, &point, FractalOptions::new(OCTAVES))?;
    let fitted = js::max(0.0, js::min(1.0, (noise - NOISE_LOW) / (NOISE_HIGH - NOISE_LOW)));
    Ok(js::min(CAPACITY_LEVELS - 1.0, (fitted * CAPACITY_LEVELS).floor()))
}

/// The world of a sugarscape with the values' parameters: each patch full to its generated capacity and no agent yet.
///
/// It is what [`World::restore`] rebuilds a saved run from; the landscape is regenerated from the seed, and only the patches the agents changed are stored. The agents are scattered by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or `size` is not a whole number of cells; [`Error::InvalidSpec`] when it is zero.
pub fn sugarscape_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let side = count(values, "sugarscape", "size")?;
    let space = Arc::new(square_torus(side, Neighbourhood::VonNeumann)?);
    let growback = values.number("growback")?;
    let grow = SystemSpec::synchronous("grow", PATCH, move |mote| {
        let sugar = mote.get(SUGAR)?;
        let capacity = mote.get(CAPACITY)?;
        mote.set(SUGAR, js::min(capacity, sugar + growback))
    });
    let forage = SystemSpec::sequential("forage", AGENT, |mote| {
        let here =
            mote.cell()?.ok_or_else(|| Error::OutOfRange("an agent left the world".to_owned()))?;
        let reach = js::exact_usize(mote.get(VISION)?).ok_or_else(|| {
            Error::OutOfRange("an agent's vision is not a whole number".to_owned())
        })?;
        let me = mote.slot();
        // Rings of cells at growing distance: a richer cell replaces the best so far, and an equally rich one joins it only within the same ring, so the nearest of the richest cells is chosen.
        let mut best = (-1.0, 0, Vec::new());
        let mut visited = Vec::new();
        for ring in 0..=reach {
            let within = cells_within(mote.space(), here, ring)?;
            for &cell in within.iter().filter(|cell| !visited.contains(*cell)) {
                if mote.occupants(AGENT, cell)?.iter().any(|&other| other != me) {
                    continue;
                }
                let sugar = mote.read(PATCH, cell, SUGAR)?;
                if sugar > best.0 {
                    best = (sugar, ring, vec![cell]);
                } else if js::equal(sugar, best.0) && ring == best.1 {
                    best.2.push(cell);
                }
            }
            visited = within;
        }
        // An agent that sees no unoccupied patch, as when the agents outnumber the patches in its sight, stays on its own and forages it; the draw that picks among the best is taken all the same.
        if best.2.is_empty() {
            best.2.push(here);
        }
        let target = at(&best.2, pick(mote.rng(), best.2.len())?, "a cell to forage")?;
        let centre = mote.space().centre_of(target)?;
        mote.move_to(&centre)?;
        let harvest = mote.read(PATCH, target, SUGAR)?;
        mote.write(PATCH, target, SUGAR, 0.0)?;
        let wealth = mote.get(WEALTH)? + harvest - mote.get(METABOLISM)?;
        if wealth <= 0.0 {
            return mote.kill();
        }
        mote.set(WEALTH, wealth)
    });
    let census = SystemSpec::synchronous("census", PATCH, |mote| {
        let slot = mote.slot();
        mote.set(AGENTS_HERE, js::usize_to_f64(mote.occupants(AGENT, slot)?.len()))
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(PATCH)
                .field(
                    CAPACITY,
                    FieldSpec::f64(0.0).generated(GeneratorSpec::new(seed, 256, capacity_at)),
                )
                .field(SUGAR, FieldSpec::f64(0.0))
                .field(AGENTS_HERE, FieldSpec::u8(0.0)),
            KindSpec::free(AGENT)
                .field(WEALTH, FieldSpec::f64(0.0))
                .field(METABOLISM, FieldSpec::f64(0.0))
                .field(VISION, FieldSpec::f64(0.0)),
        ],
        systems: vec![grow, forage, census],
    })
}

/// The Gini coefficient of some non-negative amounts: 0 when all are equal, towards 1 when one holds everything; 0 for none or for amounts summing to nothing.
fn gini(amounts: &mut [f64]) -> f64 {
    amounts.sort_by(f64::total_cmp);
    let total: f64 = amounts.iter().sum();
    if amounts.is_empty() || total <= 0.0 {
        return 0.0;
    }
    let people = js::usize_to_f64(amounts.len());
    let weighted: f64 = amounts
        .iter()
        .enumerate()
        .map(|(rank, amount)| (js::usize_to_f64(rank) + 1.0) * amount)
        .sum();
    2.0 * weighted / (people * total) - (people + 1.0) / people
}

/// The wealth of every living agent.
fn wealths(world: &World, cells: CellId) -> Result<Vec<f64>> {
    let mut found = Vec::new();
    for cell in 0..cells {
        for slot in world.occupants(AGENT, cell)? {
            found.push(world.read(AGENT, slot, WEALTH)?);
        }
    }
    Ok(found)
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = sugarscape_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let cells = space.cell_count();
    for cell in 0..cells {
        let capacity = world.read(PATCH, cell, CAPACITY)?;
        world.write(PATCH, cell, SUGAR, capacity)?;
    }
    let wealth = values.number("initial_wealth")?;
    let metabolism = values.number("metabolism")?;
    let vision = values.number("vision")?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for _ in 0..count(values, "sugarscape", "initial_agents")? {
        let position = space.centre_of(pick_cell(&mut scatter, cells)?)?;
        // Metabolism and vision each range over 1 up to the parameter's value.
        let burn = 1.0 + js::round(scatter.next_float() * (metabolism - 1.0));
        let sight = 1.0 + js::round(scatter.next_float() * (vision - 1.0));
        world.spawn(
            AGENT,
            &SpawnInit::at(position)
                .with(WEALTH, wealth)
                .with(METABOLISM, burn)
                .with(VISION, sight),
        )?;
    }
    let layers = vec![
        layer(
            PATCH,
            SUGAR,
            "Sugar",
            PaletteName::Sequential,
            LayerRange::Fixed([0.0, CAPACITY_LEVELS - 1.0]),
        ),
        layer(
            PATCH,
            CAPACITY,
            "Capacity",
            PaletteName::Terrain,
            LayerRange::Fixed([0.0, CAPACITY_LEVELS - 1.0]),
        ),
        layer(PATCH, AGENTS_HERE, "Agents", PaletteName::Sequential, LayerRange::Fixed([0.0, 1.0])),
    ];
    let agents = vec![
        AgentLayerSpec::field(AGENT, "Agents", WEALTH, PaletteName::Sequential, LayerRange::Auto)
            .sized_by(VISION, LayerRange::Auto),
    ];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| {
        let mut held = wealths(world, cells)?;
        let population = js::usize_to_f64(held.len());
        let total: f64 = held.iter().sum();
        Ok(Metrics::from([
            ("gini".to_owned(), gini(&mut held)),
            ("mean_wealth".to_owned(), if held.is_empty() { 0.0 } else { total / population }),
            ("population".to_owned(), population),
            ("sugar".to_owned(), world.total(PATCH, SUGAR)?),
        ]))
    }))
}

/// The sugarscape model.
///
/// Parameters: `size` (cells a side of the torus), `initial_agents`, `initial_wealth` (every agent's starting sugar), `metabolism` and `vision` (the most an agent burns a tick and sees; each agent draws its own from 1 up to it) and `growback` (the sugar a patch regains a tick, up to its capacity). Metrics: `population`, `mean_wealth`, `gini` (inequality of wealth among the living) and `sugar` (on the patches).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
///
/// ```
/// use motes::model::{evaluate_model, sugarscape::sugarscape};
/// use motes::search::parameter::Values;
/// let metrics = evaluate_model(&sugarscape()?, &Values::new(), 1, 10)?;
/// assert!(metrics["population"] > 0.0);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn sugarscape() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "sugarscape".to_owned(),
        title: "Sugarscape".to_owned(),
        summary: "Agents with differing metabolism and vision forage a landscape of regrowing sugar: wealth piles up unequally and the weak starve.".to_owned(),
        category: ModelCategory::Social,
        parameters: ParameterSpace::new()
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("initial_agents", ParameterSpec::integer(0.0, AGENTS_MAX))
            .with("initial_wealth", ParameterSpec::integer(1.0, WEALTH_MAX))
            .with("metabolism", ParameterSpec::integer(1.0, METABOLISM_MAX))
            .with("vision", ParameterSpec::integer(1.0, VISION_MAX))
            .with("growback", ParameterSpec::integer(0.0, GROWBACK_MAX)),
        defaults: Values::new()
            .with("size", SIZE_DEFAULT)
            .with("initial_agents", AGENTS_DEFAULT)
            .with("initial_wealth", WEALTH_DEFAULT)
            .with("metabolism", METABOLISM_DEFAULT)
            .with("vision", VISION_DEFAULT)
            .with("growback", GROWBACK_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}
