//! Conway's Game of Life on a torus: a dead cell with exactly three living neighbours is born, a living cell with two or three survives, every other cell is dead next tick. Every cell reads the state from the start of the tick, so the rule is applied synchronously.

use crate::cubic::{Axis, CubicLattice, Neighbourhood};
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::{
    LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::world::{SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 256.0;
const SIZE_DEFAULT: f64 = 48.0;
const DENSITY_DEFAULT: f64 = 0.3;
const BIRTH_COUNT: f64 = 3.0;
const SURVIVAL_COUNT: f64 = 2.0;
const BASELINE_TICKS: u64 = 60;
/// Separates the stream that scatters the initial cells from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x2a2a;

/// The kind every cell of the lattice belongs to.
pub const CELL: &str = "cell";
/// The cell's state: 1 alive, 0 dead.
pub const ALIVE: &str = "alive";

fn side(values: &Values) -> Result<usize> {
    let size = values.number("size")?;
    js::exact_usize(size)
        .ok_or_else(|| Error::Range(format!("life.size: {size} is not a cell count")))
}

/// The world of a Game of Life of `values["size"]` cells a side, every cell dead.
///
/// It is what [`World::restore`] rebuilds a saved run from. The initial pattern is scattered by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when `size` is missing or not a whole number of cells; [`Error::InvalidArgument`] when it is zero.
pub fn life_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = side(values)?;
    let space = Arc::new(CubicLattice::new(
        &[Axis::wrapped(size), Axis::wrapped(size)],
        Neighbourhood::Moore,
    )?);
    let rule = SystemSpec::synchronous("life", CELL, |mote| {
        let slot = mote.slot();
        let mut neighbours = 0.0;
        for cell in mote.space().neighbours(slot).to_vec() {
            neighbours += mote.read(CELL, cell, ALIVE)?;
        }
        let alive = js::equal(mote.get(ALIVE)?, 1.0);
        let born = js::equal(neighbours, BIRTH_COUNT);
        let survives = alive && js::equal(neighbours, SURVIVAL_COUNT);
        mote.set(ALIVE, if born || survives { 1.0 } else { 0.0 })
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![KindSpec::anchored(CELL).field(ALIVE, FieldSpec::u8(0.0))],
        systems: vec![rule],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let density = values.number("density")?;
    let spec = life_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for cell in 0..space.cell_count() {
        world.write(CELL, cell, ALIVE, if scatter.next_float() < density { 1.0 } else { 0.0 })?;
    }
    let cell_count = js::usize_to_f64(space.cell_count());
    let layers = vec![LayerSpec {
        kind: CELL.to_owned(),
        field: ALIVE.to_owned(),
        label: "Alive".to_owned(),
        palette: PaletteName::Binary,
        range: LayerRange::Fixed([0.0, 1.0]),
    }];
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| {
        let living = world.total(CELL, ALIVE)?;
        Ok(Metrics::from([
            ("alive".to_owned(), living),
            ("density".to_owned(), living / cell_count),
        ]))
    }))
}

/// The Game of Life model: parameters `density` (the share of cells alive at the start) and `size` (cells a side); metrics `alive` (living cells) and `density` (their share).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
///
/// ```
/// use motes::model::{instantiate, life::{ALIVE, CELL, life}};
/// use motes::search::parameter::Values;
/// let mut instance = instantiate(&life()?, &Values::new().with("size", 8.0).with("density", 0.0), 3)?;
/// for cell in [1, 9, 17] {
///     instance.world.write(CELL, cell, ALIVE, 1.0)?;
/// }
/// instance.world.step()?;
/// assert_eq!(instance.metrics()?["alive"], 3.0);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn life() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "life".to_owned(),
        title: "Game of Life".to_owned(),
        summary: "Conway's Game of Life on a torus: births, survival and death from the count of living neighbours.".to_owned(),
        category: ModelCategory::Lattice,
        parameters: ParameterSpace::new()
            .with("density", ParameterSpec::real(0.0, 1.0))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new().with("density", DENSITY_DEFAULT).with("size", SIZE_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}
