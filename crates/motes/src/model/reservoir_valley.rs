//! A valley with a dam: how high to build it so a storm floods the least land downstream.
//!
//! The valley runs along the land, its floor falling towards the far edge between walls that rise to either side and a wall that closes it at its head, with a little ripple from the seed. The lake can therefore leave the valley over the dam alone. A dam of an adjustable height stands across it two thirds of the way down. A storm rains on the catchment above the dam for a fixed spell and then stops; water runs down to the dam and pools behind it, and once the lake reaches the crest the rest spills over and runs on down the valley, flooding the cells it passes. The dam holds back more of the storm the higher it is, until the lake can hold the whole of it.
//!
//! Every cell that has ever been flooded downstream is marked, so the flooded area is the extent of the flood, not what is wet when the model is read. Water is only moved, so the reservoir, the lake, the valley below and the drain add up to what the reservoir started with, exactly.

use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, GeneratorSpec, KindSpec};
use crate::model::shared::{count, plane};
use crate::model::terrain::{
    CELL, DEPTH, HEIGHT, WET_DEPTH, depth_field, flow_system, is_land, land_values, ledger,
    quantise_height, reservoir_water, ring_space,
};
use crate::model::{
    LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::noise::value_noise;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::world::{SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 12.0;
const SIZE_MAX: f64 = 48.0;
const SIZE_DEFAULT: f64 = 24.0;
/// The highest dam, in height units: below the valley walls at the dam, so a dam is always a plug and never a ridge.
const DAM_MAX: f64 = 8.0;
const DAM_DEFAULT: f64 = 3.0;
const RAIN_MAX: f64 = 0.05;
const RAIN_DEFAULT: f64 = 0.01;
const SPREAD: f64 = 0.25;
const BASELINE_TICKS: u64 = 400;
/// How long the storm rains, in ticks.
const STORM_TICKS: u64 = 120;
/// How far the valley floor falls over the length of the land.
const FLOOR_FALL: f64 = 4.0;
/// How high the walls stand above the floor at the sides and the head of the land: above the crest of the highest dam, so a lake never reaches them.
const WALL_HEIGHT: f64 = 12.0;
/// The height of the ripple the seed adds to the floor.
const RIPPLE: f64 = 0.3;
/// The wavelength of the ripple, in cells.
const RIPPLE_WAVELENGTH: f64 = 3.0;
/// The rain misses this fraction of the land's width at each side, expressed as its divisor.
const CATCHMENT_MARGIN_DIVISOR: u64 = 4;
/// The dam is this many cells thick.
const DAM_THICKNESS: usize = 2;
/// Floor on the water depth palette's upper bound so a zero-height dam keeps a valid non-empty range.
const DEPTH_RANGE_MIN: f64 = 1.0;

/// The kind of cell mark: 1 when the cell has ever been wet.
pub const FLOODED: &str = "flooded";

/// The column the dam stands in: two thirds of the way along the land.
#[must_use]
pub const fn dam_column(size: usize) -> usize {
    size * 2 / 3
}

/// The position of a land cell along and across the land, from 0.
fn position_of(cell: CellId, size: usize) -> Result<(u64, u64)> {
    let size_u64 = js::usize_to_cell(size)?;
    let width = size_u64 + 2;
    Ok(((cell % width).saturating_sub(1), (cell / width).saturating_sub(1)))
}

/// Whether the storm rains on a land cell: the middle of the valley between the head wall and the dam, so that none of it falls on the walls beside the ring, where it would drain without ever reaching the dam.
fn in_catchment(cell: CellId, size: usize) -> Result<bool> {
    let (column, row) = position_of(cell, size)?;
    let size_u64 = js::usize_to_cell(size)?;
    let dam = js::usize_to_cell(dam_column(size))?;
    let margin = size_u64 / CATCHMENT_MARGIN_DIVISOR;
    Ok(column > 0 && column < dam && row >= margin && row < size_u64 - margin)
}

/// The height of the valley at a land cell with a dam of `dam` height: floor plus wall plus ripple, raised by the head wall in the first column and to the crest across the dam.
fn valley_height(cell: CellId, size: usize, dam: f64, seed: u32, x: f64, y: f64) -> Result<f64> {
    let length = js::usize_to_f64(size);
    let centre = (length - 1.0) / 2.0;
    let across = (y - centre) / centre;
    let floor = FLOOR_FALL * (1.0 - x / length);
    let wall = WALL_HEIGHT * across * across;
    let ripple = RIPPLE * value_noise(seed, &[x / RIPPLE_WAVELENGTH, y / RIPPLE_WAVELENGTH]);
    let natural = floor + wall + ripple;
    let (column, _) = position_of(cell, size)?;
    if column == 0 {
        return Ok(quantise_height(natural + WALL_HEIGHT));
    }
    let dam_start = js::usize_to_cell(dam_column(size))?;
    let dam_end = js::usize_to_cell(dam_column(size) + DAM_THICKNESS)?;
    if column >= dam_start && column < dam_end {
        let fall = FLOOR_FALL * (1.0 - js::usize_to_f64(dam_column(size)) / length);
        let crest = fall + dam;
        return Ok(quantise_height(js::max(natural, crest)));
    }
    Ok(quantise_height(natural))
}

/// The world of a valley of `values["size"]` land cells with a dam of `values["damHeight"]`.
///
/// It is what [`World::restore`] rebuilds a saved run from. The reservoir is filled by the model's build, after the world exists.
///
/// # Errors
///
/// [`crate::Error::Range`] when `size`, `rain` or `damHeight` is missing or malformed; [`crate::Error::InvalidSpec`] when the size is zero.
pub fn reservoir_valley_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "reservoir-valley", "size")?;
    let rain = values.number("rain")?;
    let dam = values.number("damHeight")?;
    let heights =
        FieldSpec::f64(0.0).generated(GeneratorSpec::new(seed, 64, move |cell, space, seed| {
            if !is_land(cell, size) {
                return Ok(0.0);
            }
            let (x, y) = plane(&space.centre_of(cell)?)?;
            valley_height(cell, size, dam, seed, x - 1.0, y - 1.0)
        }));
    let storm = SystemSpec::synchronous("storm", CELL, move |mote| {
        let slot = mote.slot();
        if mote.tick() < STORM_TICKS && is_land(slot, size) && in_catchment(slot, size)? {
            mote.transfer(DEPTH, 0, slot, rain)?;
        }
        Ok(())
    });
    let mark = SystemSpec::synchronous("mark", CELL, move |mote| {
        if is_land(mote.slot(), size) && mote.get(DEPTH)? >= WET_DEPTH {
            mote.set(FLOODED, 1.0)?;
        }
        Ok(())
    });
    Ok(WorldSpec {
        space: ring_space(size)?,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL)
                .field(HEIGHT, heights)
                .field(DEPTH, depth_field())
                .field(FLOODED, FieldSpec::u8(0.0)),
        ],
        systems: vec![storm, flow_system(size, SPREAD), mark],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = reservoir_valley_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let size = count(values, "reservoir-valley", "size")?;
    let dam = values.number("damHeight")?;
    let mut world = World::new(spec)?;
    world.write(CELL, 0, DEPTH, reservoir_water())?;
    let layers = vec![
        LayerSpec {
            kind: CELL.to_owned(),
            field: DEPTH.to_owned(),
            label: "Water depth".to_owned(),
            palette: PaletteName::Water,
            range: LayerRange::Fixed([0.0, js::max(dam, DEPTH_RANGE_MIN)]),
        },
        LayerSpec {
            kind: CELL.to_owned(),
            field: HEIGHT.to_owned(),
            label: "Terrain".to_owned(),
            palette: PaletteName::Terrain,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: CELL.to_owned(),
            field: FLOODED.to_owned(),
            label: "Ever flooded".to_owned(),
            palette: PaletteName::Binary,
            range: LayerRange::Fixed([0.0, 1.0]),
        },
    ];
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| measure(world, size)))
}

/// The lake, the flood below the dam and the water by account.
fn measure(world: &World, size: usize) -> Result<Metrics> {
    let water = ledger(world, size)?;
    let depths = land_values(world, size, DEPTH)?;
    let marks = land_values(world, size, FLOODED)?;
    let dam = dam_column(size);
    let (mut lake_area, mut stored_volume, mut flooded_area, mut below) = (0.0, 0.0, 0.0, 0.0);
    for (index, (&depth, &mark)) in depths.iter().zip(&marks).enumerate() {
        let column = index % size;
        if column < dam {
            stored_volume += depth;
            if depth >= WET_DEPTH {
                lake_area += 1.0;
            }
        } else {
            below += depth;
            if column >= dam + DAM_THICKNESS {
                flooded_area += mark;
            }
        }
    }
    Ok(Metrics::from([
        ("drained".to_owned(), water.drained),
        ("floodedArea".to_owned(), flooded_area),
        ("lakeArea".to_owned(), lake_area),
        ("overflow".to_owned(), below + water.drained),
        ("rained".to_owned(), reservoir_water() - water.reservoir),
        ("storedVolume".to_owned(), stored_volume),
    ]))
}

/// The reservoir valley model.
///
/// Parameters: `damHeight` (how high the dam stands above the valley floor), `rain` (depth of rain on each cell of the catchment per tick while the storm lasts) and `size` (land cells a side). Metrics: `drained` (water that has left over the edge), `floodedArea` (cells below the dam that have ever held standing water), `lakeArea` (cells above the dam with standing water), `overflow` (water that has crossed the dam), `rained` (all the rain that has fallen) and `storedVolume` (water in the lake above the dam).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn reservoir_valley() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "reservoir-valley".to_owned(),
        title: "Reservoir valley".to_owned(),
        summary: "A storm rains on a valley with an adjustable dam: the lake behind it fills and the overflow floods the valley below, so the dam height trades stored volume against flooded area.".to_owned(),
        category: ModelCategory::Fluids,
        parameters: ParameterSpace::new()
            .with("damHeight", ParameterSpec::integer(0.0, DAM_MAX))
            .with("rain", ParameterSpec::real(0.0, RAIN_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new()
            .with("damHeight", DAM_DEFAULT)
            .with("rain", RAIN_DEFAULT)
            .with("size", SIZE_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::Error;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};
    use crate::search::objective::{Direction, ObjectiveSpec};
    use crate::search::run::{SearchOptions, SearcherFactory, best_evaluation, run_search};
    use crate::search::searchers::grid::{GridOptions, GridSearcher};
    use crate::search::searchers::random::RandomSearcher;

    const SEEDS: u32 = 3;
    const SWEEP_SEEDS: u32 = 2;
    const SIDE: usize = 16;
    const PAUSE: u64 = 150;
    /// The highest dam of the sweeps, in whole height units, and the number of heights from 0 to it.
    const DAM_STEPS: u32 = 8;
    const DAM_STEPS_INDEX: usize = 8;
    const DAM_STEPS_COUNT: usize = 9;
    const DAM_STEPS_F64: f64 = 8.0;
    const LIGHT_RAIN: f64 = 0.005;
    const HEAVY_RAIN: f64 = 0.02;
    const SEARCH_SEED: u32 = 7;
    const RANDOM_BUDGET: usize = 30;
    /// The lowest whole dam height at which the default storm floods nothing below the dam on the 16-cell land, measured over seeds 1 and 2 (the sweeps show 14 flooded cells at height 3 and none from 4).
    const PINNED_DAM_HEIGHT: f64 = 4.0;

    fn run(dam: f64, rain: f64, seed: u32) -> Result<Metrics> {
        let values = Values::new()
            .with("damHeight", dam)
            .with("rain", rain)
            .with("size", js::usize_to_f64(SIDE));
        evaluate_model(&reservoir_valley()?, &values, seed, BASELINE_TICKS)
    }

    /// The metrics of the storm at each dam height from 0 to the highest the model allows.
    fn sweep(rain: f64, seed: u32) -> Result<Vec<Metrics>> {
        (0..=DAM_STEPS).map(|dam| run(f64::from(dam), rain, seed)).collect()
    }

    fn series(sweep: &[Metrics], name: &str) -> Result<Vec<f64>> {
        sweep.iter().map(|metrics| metric(metrics, name)).collect()
    }

    /// The lowest dam in a sweep whose flooded area is zero.
    fn holding_height(sweep: &[Metrics]) -> Result<Option<usize>> {
        Ok(series(sweep, "floodedArea")?.iter().position(|&area| js::equal(area, 0.0)))
    }

    #[test]
    fn accounts_for_every_drop_of_the_storm_exactly() -> TestResult {
        for seed in seeds(SEEDS) {
            let values = Values::new().with("size", js::usize_to_f64(SIDE));
            let mut instance = instantiate(&reservoir_valley()?, &values, seed)?;
            instance.run(BASELINE_TICKS)?;
            let metrics = instance.metrics()?;
            assert!(metric(&metrics, "rained")? > 0.0, "seed {seed}");
            let held = metric(&metrics, "storedVolume")? + metric(&metrics, "overflow")?;
            assert!(js::equal(held, metric(&metrics, "rained")?), "seed {seed}");
            assert!(
                js::equal(instance.world()?.total(CELL, DEPTH)?, reservoir_water()),
                "seed {seed}"
            );
        }
        Ok(())
    }

    #[test]
    fn stores_more_and_spills_less_as_the_dam_rises() -> TestResult {
        for seed in seeds(SWEEP_SEEDS) {
            let sweep = sweep(RAIN_DEFAULT, seed)?;
            let stored = series(&sweep, "storedVolume")?;
            let spilled = series(&sweep, "overflow")?;
            assert!(
                stored.windows(2).all(|pair| matches!(pair, [a, b] if a <= b)),
                "seed {seed}: {stored:?}"
            );
            assert!(
                spilled.windows(2).all(|pair| matches!(pair, [a, b] if a >= b)),
                "seed {seed}: {spilled:?}"
            );
            let (first, last) = (stored.first().copied(), stored.last().copied());
            assert!(first < last, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn floods_less_land_below_the_dam_once_it_can_hold_the_storm() -> TestResult {
        for seed in seeds(SWEEP_SEEDS) {
            let sweep = sweep(RAIN_DEFAULT, seed)?;
            let flooded = series(&sweep, "floodedArea")?;
            let holding = holding_height(&sweep)?
                .ok_or_else(|| Error::Range(format!("seed {seed}: no dam holds the storm")))?;
            assert!(holding > 0 && holding <= DAM_STEPS_INDEX, "seed {seed}");
            assert!(flooded.first().is_some_and(|&area| area > 0.0), "seed {seed}");
            // From the holding height on, the dam holds the storm and nothing floods; below it a flood always does.
            assert!(flooded.iter().skip(holding).all(|&area| js::equal(area, 0.0)), "seed {seed}");
            assert!(flooded.iter().take(holding).all(|&area| area > 0.0), "seed {seed}");
            let half = flooded.len() / 2;
            let low: f64 = flooded.iter().take(half).sum();
            let high: f64 = flooded.iter().skip(half).sum();
            assert!(low > high, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn needs_a_higher_dam_for_a_heavier_storm() -> TestResult {
        for seed in seeds(SWEEP_SEEDS) {
            let mut holding = Vec::new();
            for rain in [LIGHT_RAIN, RAIN_DEFAULT, HEAVY_RAIN] {
                let height = holding_height(&sweep(rain, seed)?)?
                    .ok_or_else(|| Error::Range(format!("seed {seed}: no dam holds the storm")))?;
                holding.push(height);
            }
            assert!(
                holding.windows(2).all(|pair| matches!(pair, [a, b] if a < b)),
                "seed {seed}: {holding:?}"
            );
        }
        Ok(())
    }

    #[test]
    fn a_dam_above_the_whole_storm_keeps_every_drop_behind_it() -> TestResult {
        // Water leaves the lake over the dam alone, so a dam no storm overtops keeps the lake for good, whatever the size of the land.
        for size in [SIZE_MIN, js::usize_to_f64(SIDE), SIZE_DEFAULT] {
            for seed in seeds(SEEDS) {
                let values = Values::new()
                    .with("damHeight", DAM_MAX)
                    .with("rain", LIGHT_RAIN)
                    .with("size", size);
                let metrics =
                    evaluate_model(&reservoir_valley()?, &values, seed, BASELINE_TICKS * 4)?;
                let (overflow, stored, rained) = (
                    metric(&metrics, "overflow")?,
                    metric(&metrics, "storedVolume")?,
                    metric(&metrics, "rained")?,
                );
                assert!(rained > 0.0, "size {size} seed {seed}");
                assert!(js::equal(overflow, 0.0), "size {size} seed {seed}: {overflow} got past");
                assert!(js::equal(stored, rained), "size {size} seed {seed}");
            }
        }
        Ok(())
    }

    #[test]
    fn floods_nothing_without_rain() -> TestResult {
        let metrics = run(DAM_STEPS_F64 / 2.0, 0.0, 1)?;
        assert!(js::equal(metric(&metrics, "floodedArea")?, 0.0));
        assert!(js::equal(metric(&metrics, "lakeArea")?, 0.0));
        assert!(js::equal(metric(&metrics, "rained")?, 0.0));
        Ok(())
    }

    /// The dam height a search for the smallest flooded area finds, with that area.
    fn searched(factory: Arc<SearcherFactory>, budget: usize) -> Result<(f64, f64)> {
        let model = reservoir_valley()?;
        let options = SearchOptions::new(
            ParameterSpace::new().with("damHeight", ParameterSpec::integer(0.0, DAM_MAX)),
            vec![ObjectiveSpec::new("floodedArea", Direction::Minimise)],
            factory,
            Arc::new(move |values, seed| {
                let mut chosen = values.clone();
                chosen.insert("size", js::usize_to_f64(SIDE));
                evaluate_model(&model, &chosen, seed, BASELINE_TICKS)
            }),
            budget,
            1,
            SEARCH_SEED,
        );
        let result = run_search(&options)?;
        let best = best_evaluation(&result.evaluations)?;
        let first = best
            .objectives
            .first()
            .copied()
            .ok_or_else(|| Error::Range("no objective".to_owned()))?;
        Ok((best.candidate.values.number("damHeight")?, first))
    }

    #[test]
    fn finds_the_lowest_dam_that_holds_the_storm_by_grid_and_by_random_search() -> TestResult {
        // The sweep of the default storm on the 16-cell land has the lowest dam with no flood at height 4; a grid over every integer height finds it, and a random search over the same range finds a dam that holds the storm too, though not necessarily the lowest.
        let grid: Arc<SearcherFactory> = Arc::new(|context| {
            Ok(Box::new(GridSearcher::new(GridOptions::new(context.clone(), DAM_STEPS_COUNT))?))
        });
        let (height, flooded) = searched(grid, DAM_STEPS_COUNT)?;
        assert!(js::equal(height, PINNED_DAM_HEIGHT), "the grid found {height}");
        assert!(js::equal(flooded, 0.0));
        let random: Arc<SearcherFactory> =
            Arc::new(|context| Ok(Box::new(RandomSearcher::new(context.clone())?)));
        let (found, area) = searched(random, RANDOM_BUDGET)?;
        assert!(js::equal(area, 0.0));
        assert!(found >= PINNED_DAM_HEIGHT, "random search found {found}");
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = reservoir_valley()?;
        let first = evaluate_model(&model, &Values::new(), 1, BASELINE_TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, BASELINE_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, BASELINE_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = reservoir_valley()?;
        let chosen = Values::new().with("size", js::usize_to_f64(SIDE));
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(
                    &model,
                    reservoir_valley_spec,
                    &chosen,
                    seed,
                    BASELINE_TICKS,
                    PAUSE
                )?,
                "seed {seed}"
            );
        }
        Ok(())
    }

    #[test]
    fn scales_the_water_depth_layer_with_the_dam_height() -> TestResult {
        let model = reservoir_valley()?;
        let expected = [
            (Values::new(), DAM_DEFAULT),
            (Values::new().with("damHeight", 0.0), DEPTH_RANGE_MIN),
            (Values::new().with("damHeight", DAM_MAX), DAM_MAX),
        ];
        for (values, upper) in expected {
            let instance = instantiate(&model, &values, 1)?;
            let water = instance
                .layers
                .first()
                .ok_or_else(|| Error::Range("no water depth layer".to_owned()))?;
            assert_eq!(water.label, "Water depth");
            assert_eq!(water.range, LayerRange::Fixed([0.0, upper]));
        }
        Ok(())
    }
}
