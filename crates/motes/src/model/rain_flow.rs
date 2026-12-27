//! Rain falling on procedural terrain, running downhill into pools and rivers.
//!
//! The terrain is fractal noise with a tilt, generated from the seed. Each tick every land cell receives some rain from a reservoir, and every wet cell offers a share of the drop in water surface to each lower neighbour, all cells acting on the depths at the start of the tick, so water pools in basins and runs along the slopes between them. The land is ringed by sink cells; water that reaches the edge has drained. Water is only ever moved, so the reservoir, the land and the drain always add up to what the reservoir started with, exactly.

use crate::error::{Error, Result};
use crate::js;
use crate::kind::KindSpec;
use crate::model::shared::count;
use crate::model::terrain::{
    CELL, DEPTH, HEIGHT, WET_DEPTH, depth_field, flow_system, height_field, land_values, ledger,
    rain_system, reservoir_water, ring_space, water_depth_range,
};
use crate::model::{
    LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::world::{World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 64.0;
const SIZE_DEFAULT: f64 = 24.0;
const RAIN_MAX: f64 = 0.125;
const RAIN_DEFAULT: f64 = 0.002;
const RELIEF_MIN: f64 = 0.0;
const RELIEF_MAX: f64 = 32.0;
const RELIEF_DEFAULT: f64 = 6.0;
/// The most water a cell offers each lower neighbour, as a share of the drop: with four neighbours a cell never offers more than it holds.
const SPREAD: f64 = 0.25;
const BASELINE_TICKS: u64 = 300;

/// The world of a rain-flow model of `values["size"]` land cells a side with the terrain of `seed`.
///
/// It is what [`World::restore`] rebuilds a saved run from. The reservoir is filled by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when `size`, `rain` or `relief` is missing or malformed; [`Error::InvalidSpec`] when the size is zero.
pub fn rain_flow_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "rain-flow", "size")?;
    let rain = values.number("rain")?;
    let relief = values.number("relief")?;
    Ok(WorldSpec {
        space: ring_space(size)?,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL)
                .field(HEIGHT, height_field(size, relief, seed))
                .field(DEPTH, depth_field()),
        ],
        systems: vec![rain_system(size, rain), flow_system(size, SPREAD)],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = rain_flow_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let size = count(values, "rain-flow", "size")?;
    let relief = values.number("relief")?;
    let mut world = World::new(spec)?;
    world.write(CELL, 0, DEPTH, reservoir_water())?;
    let layers = vec![
        LayerSpec {
            kind: CELL.to_owned(),
            field: DEPTH.to_owned(),
            label: "Water depth".to_owned(),
            palette: PaletteName::Water,
            range: water_depth_range(relief),
        },
        LayerSpec {
            kind: CELL.to_owned(),
            field: HEIGHT.to_owned(),
            label: "Terrain".to_owned(),
            palette: PaletteName::Terrain,
            range: LayerRange::Auto,
        },
    ];
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| measure(world, size)))
}

/// The water by account, and how it lies on the land.
fn measure(world: &World, size: usize) -> Result<Metrics> {
    let water = ledger(world, size)?;
    let depths = land_values(world, size, DEPTH)?;
    let heights = land_values(world, size, HEIGHT)?;
    let mut wet = 0.0;
    let mut deepest = 0.0;
    for &depth in &depths {
        if depth >= WET_DEPTH {
            wet += 1.0;
        }
        deepest = js::max(deepest, depth);
    }
    let mut ranked: Vec<f64> = heights.clone();
    ranked.sort_by(f64::total_cmp);
    let median = ranked
        .get(ranked.len() / 2)
        .copied()
        .ok_or_else(|| Error::Range("the land has no cells".to_owned()))?;
    let mut low = 0.0;
    for (&height, &depth) in heights.iter().zip(&depths) {
        if height < median {
            low += depth;
        }
    }
    let share = if water.stored > 0.0 { low / water.stored } else { 0.0 };
    Ok(Metrics::from([
        ("deepest".to_owned(), deepest),
        ("drained".to_owned(), water.drained),
        ("lowlandShare".to_owned(), share),
        ("rained".to_owned(), reservoir_water() - water.reservoir),
        ("stored".to_owned(), water.stored),
        ("wetShare".to_owned(), wet / js::usize_to_f64(depths.len())),
    ]))
}

/// The rain-flow model.
///
/// Parameters: `rain` (depth of rain on every land cell each tick), `relief` (the height of the terrain; 0 is a flat plane) and `size` (land cells a side). Metrics: `deepest` (the greatest depth of water on a land cell), `drained` (water that has left over the edge), `lowlandShare` (the share of the water on land that lies on the lower half of the terrain), `rained` (all the rain that has fallen), `stored` (water on the land) and `wetShare` (the share of land cells with standing water).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn rain_flow() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "rain-flow".to_owned(),
        title: "Rain flow".to_owned(),
        summary: "Rain falls on procedurally generated terrain and runs downhill, pooling in basins and gathering into rivers until it drains over the edge, with every drop accounted for exactly.".to_owned(),
        category: ModelCategory::Fluids,
        parameters: ParameterSpace::new()
            .with("rain", ParameterSpec::real(0.0, RAIN_MAX))
            .with("relief", ParameterSpec::real(RELIEF_MIN, RELIEF_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new()
            .with("rain", RAIN_DEFAULT)
            .with("relief", RELIEF_DEFAULT)
            .with("size", SIZE_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::terrain::land_cell;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};

    const SEEDS: u32 = 5;
    const SIDE: usize = 12;
    const RUN_TICKS: u64 = 120;
    const PAUSE: u64 = 50;
    /// Sixteen height quanta, a power of two, so the edited height is exact.
    const EDIT_STEP: f64 = 0.0625;

    fn build_with(rain: f64, relief: f64, seed: u32) -> Result<ModelInstance> {
        let values = Values::new()
            .with("rain", rain)
            .with("relief", relief)
            .with("size", js::usize_to_f64(SIDE));
        instantiate(&rain_flow()?, &values, seed)
    }

    #[test]
    fn accounts_for_every_drop_exactly() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(RAIN_DEFAULT, RELIEF_DEFAULT, seed)?;
            instance.run(RUN_TICKS)?;
            let metrics = instance.metrics()?;
            let rained = metric(&metrics, "rained")?;
            assert!(rained > 0.0, "seed {seed}");
            assert!(
                js::equal(metric(&metrics, "stored")? + metric(&metrics, "drained")?, rained),
                "seed {seed}"
            );
            assert!(
                js::equal(instance.world()?.total(CELL, DEPTH)?, reservoir_water()),
                "seed {seed}"
            );
        }
        Ok(())
    }

    #[test]
    fn leaves_a_flat_dry_plane_dry() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(0.0, 0.0, seed)?;
            instance.run(RUN_TICKS)?;
            let metrics = instance.metrics()?;
            assert!(js::equal(metric(&metrics, "stored")?, 0.0), "seed {seed}");
            assert!(js::equal(metric(&metrics, "drained")?, 0.0), "seed {seed}");
            assert!(js::equal(metric(&metrics, "deepest")?, 0.0), "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn gathers_the_water_in_the_low_ground() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(RAIN_DEFAULT, RELIEF_DEFAULT, seed)?;
            instance.run(RUN_TICKS)?;
            let metrics = instance.metrics()?;
            assert!(metric(&metrics, "lowlandShare")? > LOWLAND_FLOOR, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn drains_water_off_the_land_over_its_edge() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(RAIN_DEFAULT, RELIEF_DEFAULT, seed)?;
            instance.run(RUN_TICKS)?;
            assert!(metric(&instance.metrics()?, "drained")? > 0.0, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = rain_flow()?;
        let first = evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, RUN_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn snapshots_hold_the_terrain_as_its_seed_and_keep_an_edit_of_it() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(RAIN_DEFAULT, RELIEF_DEFAULT, seed)?;
            let cell = land_cell(SIDE, 3, 4);
            let original = instance.world()?.read(CELL, cell, HEIGHT)?;
            let raised = original + EDIT_STEP;
            instance.world_mut()?.write(CELL, cell, HEIGHT, raised)?;
            instance.run(PAUSE)?;
            let bytes = instance.serialise()?;
            let resolved = crate::model::resolve_values(
                &rain_flow()?,
                &Values::new()
                    .with("rain", RAIN_DEFAULT)
                    .with("relief", RELIEF_DEFAULT)
                    .with("size", js::usize_to_f64(SIDE)),
            )?;
            let restored = World::restore(rain_flow_spec(&resolved, seed)?, &bytes)?;
            let edited = restored.read(CELL, cell, HEIGHT)?;
            assert!(js::equal(edited, raised), "seed {seed}");
            let untouched = land_cell(SIDE, 8, 8);
            let fresh = build_with(RAIN_DEFAULT, RELIEF_DEFAULT, seed)?;
            assert!(
                js::equal(
                    restored.read(CELL, untouched, HEIGHT)?,
                    fresh.world()?.read(CELL, untouched, HEIGHT)?
                ),
                "seed {seed}"
            );
        }
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = rain_flow()?;
        let chosen = Values::new().with("size", js::usize_to_f64(SIDE));
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, rain_flow_spec, &chosen, seed, RUN_TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }

    /// Over seeds 1 to 40 on the 12-cell land the share of water on the lower half of the terrain was at least 0.64; the floor leaves a margin of 0.09 under that and still demands more than half.
    const LOWLAND_FLOOR: f64 = 0.55;
}
