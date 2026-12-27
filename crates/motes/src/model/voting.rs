//! The voter model and its majority-rule variant: every cell of a torus holds one of two opinions. Under the voter rule a cell, visited in a random order, copies the opinion of a random neighbour; under the majority rule it adopts the opinion held by most of the group made of itself and its neighbours. Consensus is absorbing under both, and in two dimensions the domains of agreement coarsen so that the boundaries between them fall over time.

use crate::cubic::Neighbourhood;
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{count, layer, pick, square_torus};
use crate::model::{
    LayerRange, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::world::{SystemSpec, World, WorldSpec};
use std::sync::Arc;

#[cfg(test)]
mod tests;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 256.0;
const SIZE_DEFAULT: f64 = 32.0;
const SHARE_DEFAULT: f64 = 0.5;
const BASELINE_TICKS: u64 = 100;
/// Separates the stream that scatters the initial opinions from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x5eed_0005;

/// The kind of every lattice cell.
pub const CELL: &str = "cell";
/// The cell's opinion: 0 or 1.
pub const OPINION: &str = "opinion";
/// The rule under which a cell copies one random neighbour.
pub const VOTER: &str = "voter";
/// The rule under which a cell adopts its neighbours' majority.
pub const MAJORITY: &str = "majority";

/// The world of a voting model of `values["size"]` cells a side under `values["rule"]`: every opinion 0.
///
/// It is what [`World::restore`] rebuilds a saved run from. The opinions are scattered by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing, `size` is not a whole number of cells or `rule` is neither `voter` nor `majority`; [`Error::InvalidSpec`] when `size` is zero.
pub fn voting_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let side = count(values, "voting", "size")?;
    let space = Arc::new(square_torus(side, Neighbourhood::Moore)?);
    let majority = match values.text("rule")? {
        MAJORITY => true,
        VOTER => false,
        other => return Err(Error::Range(format!("voting.rule: {other} is not a rule"))),
    };
    let update = SystemSpec::sequential("update", CELL, move |mote| {
        let neighbours = mote.space().neighbours(mote.slot())?;
        if majority {
            // The cell votes with its neighbours, so the group is odd and never ties.
            let mut ones = mote.get(OPINION)?;
            for &neighbour in &neighbours {
                ones += mote.read(CELL, neighbour, OPINION)?;
            }
            let group = js::usize_to_f64(neighbours.len() + 1);
            mote.set(OPINION, if ones * 2.0 > group { 1.0 } else { 0.0 })
        } else {
            let chosen = neighbours.get(pick(mote.rng(), neighbours.len())?).copied();
            match chosen {
                Some(neighbour) => {
                    let opinion = mote.read(CELL, neighbour, OPINION)?;
                    mote.set(OPINION, opinion)
                }
                None => Ok(()),
            }
        }
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![KindSpec::anchored(CELL).field(OPINION, FieldSpec::u8(0.0))],
        systems: vec![update],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = voting_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let share = values.number("initial_share")?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for cell in 0..space.cell_count() {
        world.write(CELL, cell, OPINION, if scatter.next_float() < share { 1.0 } else { 0.0 })?;
    }
    let layers =
        vec![layer(CELL, OPINION, "Opinion", PaletteName::Binary, LayerRange::Fixed([0.0, 1.0]))];
    let measured_space = Arc::clone(&space);
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| {
        let cells = measured_space.cell_count();
        let mut ones = 0.0;
        let mut pairs = 0.0;
        let mut split = 0.0;
        for cell in 0..cells {
            let opinion = world.read(CELL, cell, OPINION)?;
            ones += opinion;
            for neighbour in measured_space.neighbours(cell)? {
                pairs += 1.0;
                if !js::equal(opinion, world.read(CELL, neighbour, OPINION)?) {
                    split += 1.0;
                }
            }
        }
        let total = js::u64_to_f64(cells);
        let unanimous = js::equal(ones, 0.0) || js::equal(ones, total);
        Ok(Metrics::from([
            ("consensus".to_owned(), if unanimous { 1.0 } else { 0.0 }),
            ("interface".to_owned(), if pairs > 0.0 { split / pairs } else { 0.0 }),
            ("share".to_owned(), ones / total),
        ]))
    }))
}

/// The voting model.
///
/// Parameters: `size` (cells a side of the torus), `initial_share` (the share of cells starting with opinion 1) and `rule` (`voter` or `majority`). Metrics: `share` (of opinion 1), `interface` (the share of neighbouring pairs that disagree, the density of domain boundaries) and `consensus` (1 once every cell agrees).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
///
/// ```
/// use motes::model::{evaluate_model, voting::voting};
/// use motes::search::parameter::Values;
/// let metrics = evaluate_model(&voting()?, &Values::new(), 1, 10)?;
/// assert!(metrics["interface"] < 0.5);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn voting() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "voting".to_owned(),
        title: "Voting".to_owned(),
        summary: "Cells copy a random neighbour's opinion, or adopt the neighbourhood's majority: domains of agreement coarsen until one opinion remains, or under the majority rule until no cell is outvoted.".to_owned(),
        category: ModelCategory::Social,
        parameters: ParameterSpace::new()
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("initial_share", ParameterSpec::real(0.0, 1.0))
            .with("rule", ParameterSpec::choice([VOTER, MAJORITY])),
        defaults: Values::new()
            .with("size", SIZE_DEFAULT)
            .with("initial_share", SHARE_DEFAULT)
            .with("rule", VOTER),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}
