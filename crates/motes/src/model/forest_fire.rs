//! A forest on a torus. An empty cell grows a tree with a small probability each tick, a tree struck by lightning with a small probability or next to a burning tree catches fire, and a burning tree leaves an empty cell. Every cell reads the state from the start of the tick, so fire advances one cell per tick.

use crate::cubic::Neighbourhood;
use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{count, square_torus};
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
const DENSITY_DEFAULT: f64 = 0.5;
const GROWTH_MAX: f64 = 0.2;
const GROWTH_DEFAULT: f64 = 0.01;
const LIGHTNING_MAX: f64 = 0.01;
const LIGHTNING_DEFAULT: f64 = 0.0001;
const BASELINE_TICKS: u64 = 200;
const VON_NEUMANN: &str = "von-neumann";
const MOORE: &str = "moore";
/// Separates the stream that scatters the initial trees from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x3f3f;

/// The kind every cell of the lattice belongs to.
pub const CELL: &str = "cell";
/// The cell's state: [`EMPTY`], [`TREE`] or [`BURNING`].
pub const STATE: &str = "state";
/// How many times the cell has burnt.
pub const BURNT: &str = "burnt";
/// The state of a cell: nothing growing there.
pub const EMPTY: f64 = 0.0;
/// The state of a cell: a tree that can catch fire.
pub const TREE: f64 = 1.0;
/// The state of a cell: a tree on fire, which is empty on the next tick.
pub const BURNING: f64 = 2.0;

/// The world of a forest fire of `values["size"]` cells a side, every cell empty.
///
/// It is what [`World::restore`] rebuilds a saved run from. The initial trees are scattered by the model's build, after the world exists.
///
/// # Errors
///
/// [`crate::Error::Range`] when `size`, `growth`, `lightning` or `neighbourhood` is missing or malformed; [`crate::Error::InvalidSpec`] when the size is zero.
pub fn forest_fire_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "forest-fire", "size")?;
    let growth = values.number("growth")?;
    let lightning = values.number("lightning")?;
    let neighbourhood = if values.text("neighbourhood")? == MOORE {
        Neighbourhood::Moore
    } else {
        Neighbourhood::VonNeumann
    };
    let space = Arc::new(square_torus(size, neighbourhood)?);
    let rule = SystemSpec::synchronous("forest-fire", CELL, move |mote| {
        let state = mote.get(STATE)?;
        if js::equal(state, BURNING) {
            return mote.set(STATE, EMPTY);
        }
        if js::equal(state, EMPTY) {
            if mote.rng().next_float() < growth {
                mote.set(STATE, TREE)?;
            }
            return Ok(());
        }
        let slot = mote.slot();
        let mut ignited = false;
        for neighbour in mote.space().neighbours(slot)? {
            if js::equal(mote.read(CELL, neighbour, STATE)?, BURNING) {
                ignited = true;
                break;
            }
        }
        if ignited || mote.rng().next_float() < lightning {
            mote.set(STATE, BURNING)?;
            let burnt = mote.get(BURNT)?;
            mote.set(BURNT, burnt + 1.0)?;
        }
        Ok(())
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL)
                .field(BURNT, FieldSpec::i32(0.0))
                .field(STATE, FieldSpec::u8(EMPTY)),
        ],
        systems: vec![rule],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = forest_fire_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let density = values.number("density")?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for cell in 0..space.cell_count() {
        world.write(
            CELL,
            cell,
            STATE,
            if scatter.next_float() < density { TREE } else { EMPTY },
        )?;
    }
    let cell_count = js::u64_to_f64(space.cell_count());
    let layers = vec![LayerSpec {
        kind: CELL.to_owned(),
        field: STATE.to_owned(),
        label: "Forest".to_owned(),
        palette: PaletteName::Categorical,
        range: LayerRange::Fixed([EMPTY, BURNING]),
    }];
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| {
        let mut trees = 0.0;
        let mut burning = 0.0;
        for cell in 0..world.count(CELL)? {
            let state = world.read(CELL, cell, STATE)?;
            trees += if js::equal(state, TREE) { 1.0 } else { 0.0 };
            burning += if js::equal(state, BURNING) { 1.0 } else { 0.0 };
        }
        Ok(Metrics::from([
            ("burning".to_owned(), burning),
            ("burnt".to_owned(), world.total(CELL, BURNT)?),
            ("treeFraction".to_owned(), trees / cell_count),
        ]))
    }))
}

/// The forest fire model.
///
/// Parameters: `density` (the share of cells that start as trees), `growth` (the chance an empty cell grows a tree each tick), `lightning` (the chance a tree is struck each tick), `neighbourhood` (`"von-neumann"` or `"moore"`) and `size` (cells a side). Metrics: `burning` (cells on fire), `burnt` (burns so far, summed over cells) and `treeFraction` (the share of cells holding an unburning tree).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn forest_fire() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "forest-fire".to_owned(),
        title: "Forest fire".to_owned(),
        summary: "A forest on a torus where trees grow, lightning ignites them at random and fire spreads to neighbouring trees, leaving empty ground.".to_owned(),
        category: ModelCategory::Lattice,
        parameters: ParameterSpace::new()
            .with("density", ParameterSpec::real(0.0, 1.0))
            .with("growth", ParameterSpec::real(0.0, GROWTH_MAX))
            .with("lightning", ParameterSpec::real(0.0, LIGHTNING_MAX))
            .with("neighbourhood", ParameterSpec::choice([VON_NEUMANN, MOORE]))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new()
            .with("density", DENSITY_DEFAULT)
            .with("growth", GROWTH_DEFAULT)
            .with("lightning", LIGHTNING_DEFAULT)
            .with("neighbourhood", VON_NEUMANN)
            .with("size", SIZE_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};
    use crate::topology::CellId;

    const SIDE: u64 = 12;
    const SEEDS: u32 = 5;
    const RUN_TICKS: u64 = 60;
    const PAUSE: u64 = 25;
    const GROWTH_TICKS: u64 = 30;
    const GROWTH: f64 = 0.1;
    /// The cell count, which also bounds the ticks a one-spark fire needs to cross the torus. The spark itself is placed, not ignited, so it is not counted as a burn.
    const FULL_BURN_BOUND: u64 = 144;
    const STEADY_TICKS: u64 = 400;
    const STEADY_GROWTH: f64 = 0.05;
    const STEADY_LIGHTNING: f64 = 0.001;
    /// Over seeds 1 to 40 on the 12-cell torus the steady tree fraction ranged from 0.153 to 0.785; the bounds leave a margin of 0.05 and 0.16 beyond those extremes.
    const STEADY_FLOOR: f64 = 0.1;
    const STEADY_CEILING: f64 = 0.95;
    const DIAGONAL_CELL: CellId = SIDE + 1;
    const ORIGIN: CellId = 0;

    fn base() -> Values {
        Values::new()
            .with("density", 0.0)
            .with("growth", 0.0)
            .with("lightning", 0.0)
            .with("neighbourhood", VON_NEUMANN)
            .with("size", js::u64_to_f64(SIDE))
    }

    fn build_with(extra: &[(&str, f64)], seed: u32) -> Result<ModelInstance> {
        let mut values = base();
        for (name, value) in extra {
            values.insert(*name, *value);
        }
        instantiate(&forest_fire()?, &values, seed)
    }

    #[test]
    fn burns_a_whole_dense_forest_from_one_spark_and_leaves_bare_ground() -> TestResult {
        let mut failures = Vec::new();
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[("density", 1.0)], seed)?;
            instance.world_mut()?.write(CELL, ORIGIN, STATE, BURNING)?;
            instance.run(FULL_BURN_BOUND)?;
            let metrics = instance.metrics()?;
            let expected_burnt = js::u64_to_f64(SIDE * SIDE - 1);
            if !js::equal(metric(&metrics, "burning")?, 0.0)
                || !js::equal(metric(&metrics, "treeFraction")?, 0.0)
                || !js::equal(metric(&metrics, "burnt")?, expected_burnt)
            {
                failures.push(seed);
            }
        }
        assert!(failures.is_empty(), "seeds {failures:?}");
        Ok(())
    }

    #[test]
    fn lets_fire_cross_a_diagonal_only_in_a_moore_neighbourhood() -> TestResult {
        let mut wrong = Vec::new();
        for seed in seeds(SEEDS) {
            let mut states = Vec::new();
            for neighbourhood in [VON_NEUMANN, MOORE] {
                let mut values = base();
                values.insert("neighbourhood", neighbourhood);
                let mut instance = instantiate(&forest_fire()?, &values, seed)?;
                instance.world_mut()?.write(CELL, DIAGONAL_CELL, STATE, TREE)?;
                instance.world_mut()?.write(CELL, ORIGIN, STATE, BURNING)?;
                instance.run(2)?;
                states.push(instance.world()?.read(CELL, DIAGONAL_CELL, STATE)?);
            }
            if states != [TREE, EMPTY] {
                wrong.push(seed);
            }
        }
        assert!(wrong.is_empty(), "seeds {wrong:?}");
        Ok(())
    }

    #[test]
    fn never_lights_a_forest_without_lightning_or_a_spark() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[("density", 1.0), ("growth", GROWTH)], seed)?;
            instance.run(GROWTH_TICKS)?;
            let metrics = instance.metrics()?;
            assert!(js::equal(metric(&metrics, "burnt")?, 0.0), "seed {seed}");
            assert!(js::equal(metric(&metrics, "treeFraction")?, 1.0), "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn regrows_an_empty_forest_at_the_growth_probability() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[("growth", GROWTH)], seed)?;
            let before = metric(&instance.metrics()?, "treeFraction")?;
            instance.run(GROWTH_TICKS)?;
            let after = metric(&instance.metrics()?, "treeFraction")?;
            // A cell is a tree after 30 ticks at 0.1 with probability 1 - 0.9^30, about 0.96, so a gain below 0.8 is a regrowth rule gone wrong.
            assert!(after - before > 0.8, "seed {seed}: {before} to {after}");
        }
        Ok(())
    }

    #[test]
    fn keeps_a_partly_forested_steady_state_under_growth_and_lightning() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(
                &[("density", 0.5), ("growth", STEADY_GROWTH), ("lightning", STEADY_LIGHTNING)],
                seed,
            )?;
            instance.run(STEADY_TICKS)?;
            let metrics = instance.metrics()?;
            let fraction = metric(&metrics, "treeFraction")?;
            assert!((STEADY_FLOOR..=STEADY_CEILING).contains(&fraction), "seed {seed}: {fraction}");
            assert!(metric(&metrics, "burnt")? > 0.0, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = forest_fire()?;
        let first = evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, RUN_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = forest_fire()?;
        let chosen = Values::new().with("lightning", 0.005).with("size", js::u64_to_f64(SIDE));
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, forest_fire_spec, &chosen, seed, RUN_TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }
}
