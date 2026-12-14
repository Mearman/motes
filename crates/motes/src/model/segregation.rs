//! Schelling's segregation model: two kinds of agent and some vacancies on a torus. An agent is unhappy when the share of its occupied neighbouring cells holding its own kind is below the tolerance, and an unhappy agent moves to a random vacant cell. Agents are never created or destroyed, so mild preferences alone sort the lattice into clusters.

use crate::cubic::Neighbourhood;
use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{at, count, layer, pick, square_torus};
use crate::model::{
    LayerRange, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::{CellId, Space};
use crate::world::{SystemSpec, World, WorldSpec};
use std::sync::Arc;

#[cfg(test)]
mod tests;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 128.0;
const SIZE_DEFAULT: f64 = 32.0;
const VACANCY_DEFAULT: f64 = 0.1;
const VACANCY_MAX: f64 = 0.9;
const TOLERANCE_DEFAULT: f64 = 0.375;
const BASELINE_TICKS: u64 = 40;
/// Separates the stream that scatters the initial agents from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x5eed_0004;

/// The kind of every lattice cell.
pub const CELL: &str = "cell";
/// What stands on the cell: 0 vacant, 1 the first kind of agent, 2 the second.
pub const GROUP: &str = "group";

/// The share of the occupied cells among `others` that hold `group`, or `None` when none is occupied.
fn like_share(others: &[f64], group: f64) -> Option<f64> {
    let occupied = others.iter().filter(|&&other| other > 0.0).count();
    let alike = others.iter().filter(|&&other| js::equal(other, group)).count();
    (occupied > 0).then(|| js::usize_to_f64(alike) / js::usize_to_f64(occupied))
}

/// The groups on the cells around a cell.
fn around(world: &World, space: &dyn Space, cell: CellId) -> Result<Vec<f64>> {
    space
        .neighbours(cell)?
        .into_iter()
        .map(|neighbour| world.read(CELL, neighbour, GROUP))
        .collect()
}

/// The world of a Schelling model of `values["size"]` cells a side with the values' tolerance: every cell vacant.
///
/// It is what [`World::restore`] rebuilds a saved run from. The agents are scattered by the model's build, after the world exists.
///
/// # Errors
///
/// [`crate::Error::Range`] when a parameter is missing or `size` is not a whole number of cells; [`crate::Error::InvalidSpec`] when it is zero.
pub fn segregation_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let side = count(values, "segregation", "size")?;
    let space = Arc::new(square_torus(side, Neighbourhood::Moore)?);
    let tolerance = values.number("tolerance")?;
    let relocate = SystemSpec::sequential("relocate", CELL, move |mote| {
        let group = mote.get(GROUP)?;
        if group <= 0.0 {
            return Ok(());
        }
        let slot = mote.slot();
        let neighbours = mote.space().neighbours(slot)?;
        let mut others = Vec::with_capacity(neighbours.len());
        for &neighbour in &neighbours {
            others.push(mote.read(CELL, neighbour, GROUP)?);
        }
        if like_share(&others, group).is_none_or(|share| share >= tolerance) {
            return Ok(());
        }
        let cells = mote.space().cell_count();
        let mut vacant = Vec::new();
        for cell in 0..cells {
            if mote.read(CELL, cell, GROUP)? <= 0.0 {
                vacant.push(cell);
            }
        }
        if vacant.is_empty() {
            return Ok(());
        }
        let target = at(&vacant, pick(mote.rng(), vacant.len())?, "a vacant cell")?;
        mote.write(CELL, target, GROUP, group)?;
        mote.set(GROUP, 0.0)
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![KindSpec::anchored(CELL).field(GROUP, FieldSpec::u8(0.0))],
        systems: vec![relocate],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = segregation_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let vacancy = values.number("vacancy")?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for cell in 0..space.cell_count() {
        if scatter.next_float() >= vacancy {
            world.write(CELL, cell, GROUP, if scatter.next_float() < 0.5 { 1.0 } else { 2.0 })?;
        }
    }
    let tolerance = values.number("tolerance")?;
    let layers =
        vec![layer(CELL, GROUP, "Group", PaletteName::Categorical, LayerRange::Fixed([0.0, 2.0]))];
    let measured_space = Arc::clone(&space);
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| {
        let cells = measured_space.cell_count();
        let mut agents = 0.0;
        let mut unhappy = 0.0;
        let mut shares = 0.0;
        let mut with_neighbours = 0.0;
        for cell in 0..cells {
            let group = world.read(CELL, cell, GROUP)?;
            if group <= 0.0 {
                continue;
            }
            agents += 1.0;
            let others = around(world, measured_space.as_ref(), cell)?;
            if let Some(share) = like_share(&others, group) {
                shares += share;
                with_neighbours += 1.0;
                if share < tolerance {
                    unhappy += 1.0;
                }
            }
        }
        Ok(Metrics::from([
            ("agents".to_owned(), agents),
            (
                "segregation".to_owned(),
                if with_neighbours > 0.0 { shares / with_neighbours } else { 0.0 },
            ),
            ("unhappy".to_owned(), unhappy),
        ]))
    }))
}

/// Schelling's segregation model.
///
/// Parameters: `size` (cells a side of the torus), `vacancy` (the share of cells empty), and `tolerance` (the least share of like neighbours an agent accepts). Metrics: `agents`, `segregation` (the mean share of like neighbours over agents with any neighbour) and `unhappy` (agents below their tolerance).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
///
/// ```
/// use motes::model::{evaluate_model, segregation::segregation};
/// use motes::search::parameter::Values;
/// let metrics = evaluate_model(&segregation()?, &Values::new(), 1, 10)?;
/// assert!(metrics["segregation"] > 0.5);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn segregation() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "segregation".to_owned(),
        title: "Segregation".to_owned(),
        summary: "Schelling's model: agents that tolerate only a few unlike neighbours move away and sort themselves into clusters.".to_owned(),
        category: ModelCategory::Social,
        parameters: ParameterSpace::new()
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("vacancy", ParameterSpec::real(0.0, VACANCY_MAX))
            .with("tolerance", ParameterSpec::real(0.0, 1.0)),
        defaults: Values::new()
            .with("size", SIZE_DEFAULT)
            .with("vacancy", VACANCY_DEFAULT)
            .with("tolerance", TOLERANCE_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}
