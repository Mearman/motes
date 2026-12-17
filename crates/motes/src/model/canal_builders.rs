//! Canal builders: diggers that reshape the terrain and so redirect the water flowing over it.
//!
//! The terrain and the flow are those of [`rain_flow`](super::rain_flow), but rain falls only on a patch in the top left corner, and a basin, the target, is sunk into the bottom right. Diggers are free motes that start in the rain patch and change the height of the cell they stand on or beside, and nothing else. In `canal` mode a digger walks towards the target and cuts a bed that falls gently all the way there, so water finds a way to the target that the terrain did not offer. In `dam` mode a digger follows the water and raises its lowest neighbour towards the water's surface, holding water back.
//!
//! Digging changes heights, never water, so the reservoir, the land and the drain still add up to what the reservoir started with, exactly, however much is dug.

use crate::error::{Error, Result};
use crate::js;
use crate::kind::KindSpec;
use crate::model::shared::count;
use crate::model::terrain::{
    CELL, DEPTH, HEIGHT, depth_field, flow_system, height_field, is_land, land_cell, land_values,
    ledger, reservoir_water, ring_space, water_depth_range,
};
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::world::{Pass, SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 12.0;
const SIZE_MAX: f64 = 64.0;
const SIZE_DEFAULT: f64 = 24.0;
const DIGGERS_MAX: f64 = 32.0;
const DIGGERS_DEFAULT: f64 = 4.0;
const DIG_MIN: f64 = 0.0625;
const DIG_MAX: f64 = 1.0;
const DIG_DEFAULT: f64 = 0.5;
const RAIN_MAX: f64 = 0.25;
const RAIN_DEFAULT: f64 = 0.05;
const RELIEF_MAX: f64 = 32.0;
const RELIEF_DEFAULT: f64 = 6.0;
const SPREAD: f64 = 0.25;
const BASELINE_TICKS: u64 = 400;
const CANAL: &str = "canal";
const DAM: &str = "dam";
/// How far the target basin is sunk below the terrain it replaces.
const PIT_DEPTH: f64 = 2.0;
/// How many cells, along the grid, the target basin extends from its centre.
const TARGET_REACH: u64 = 1;
/// How much a canal bed falls per cell of distance walked to the target: a power of two, so beds are exact.
const GRADE: f64 = 0.0625;
/// The share of the land's side the rain patch covers.
const PATCH_DENOMINATOR: u64 = 4;
/// Separates the stream that places the diggers from the world's own stream.
const INITIAL_STATE_SALT: u32 = 0x000c_a7a1;

/// The kind of the diggers.
pub const DIGGER: &str = "digger";

/// The cell of the target basin's centre: three quarters of the way across and down the land.
#[must_use]
pub fn target_cell(size: usize) -> CellId {
    land_cell(size, size * 3 / 4, size * 3 / 4)
}

/// Whether a land cell lies in the rain patch.
#[must_use]
pub fn in_patch(cell: CellId, size: usize) -> bool {
    let Ok(size_u64) = u64::try_from(size) else {
        return false;
    };
    let width = size_u64 + 2;
    let x = cell % width;
    let y = cell / width;
    is_land(cell, size) && x <= size_u64 / PATCH_DENOMINATOR && y <= size_u64 / PATCH_DENOMINATOR
}

/// How many cells apart two cells are along the grid.
fn grid_distance(size: usize, from: CellId, to: CellId) -> Result<u64> {
    let width = js::usize_to_cell(size)? + 2;
    Ok((from % width).abs_diff(to % width) + (from / width).abs_diff(to / width))
}

/// Whether a cell belongs to the target basin.
fn in_target(cell: CellId, size: usize) -> Result<bool> {
    Ok(grid_distance(size, cell, target_cell(size))? <= TARGET_REACH)
}

/// One of `options`, chosen uniformly from the pass's generator.
fn pick(pass: &mut Pass<'_>, options: &[CellId]) -> Result<CellId> {
    let bound = u32::try_from(options.len())
        .map_err(|_| Error::Range(format!("{} options are too many", options.len())))?;
    let index = usize::try_from(pass.rng().next_int(bound)?)
        .map_err(|_| Error::Range("a pick is not an index".to_owned()))?;
    options
        .get(index)
        .copied()
        .ok_or_else(|| Error::OutOfRange("a pick needs at least one option".to_owned()))
}

/// A canal digger: cut the cell down to the bed that falls to the target, then step towards the target.
fn canal_step(pass: &mut Pass<'_>, cell: CellId, size: usize, dig: f64) -> Result<()> {
    let target = target_cell(size);
    if in_target(cell, size)? {
        return Ok(());
    }
    let distance = grid_distance(size, cell, target)?;
    let fall = GRADE * js::u64_to_f64(distance);
    let bed = pass.read(CELL, target, HEIGHT)?;
    let level = bed + fall;
    let height = pass.read(CELL, cell, HEIGHT)?;
    if height > level {
        let cut = js::min(dig, height - level);
        return pass.write(CELL, cell, HEIGHT, height - cut);
    }
    let mut nearer = Vec::new();
    for neighbour in pass.space().neighbours(cell)? {
        if is_land(neighbour, size) && grid_distance(size, neighbour, target)? < distance {
            nearer.push(neighbour);
        }
    }
    let next = pick(pass, &nearer)?;
    let centre = pass.space().centre_of(next)?;
    pass.move_to(&centre)
}

/// A dam digger: raise the lowest neighbouring ground towards the water standing here, then follow the water.
fn dam_step(pass: &mut Pass<'_>, cell: CellId, size: usize, dig: f64) -> Result<()> {
    let here = pass.read(CELL, cell, DEPTH)?;
    let surface = pass.read(CELL, cell, HEIGHT)? + here;
    let around: Vec<CellId> = pass
        .space()
        .neighbours(cell)?
        .into_iter()
        .filter(|&neighbour| is_land(neighbour, size))
        .collect();
    let mut lowest = None;
    let mut ground = f64::INFINITY;
    let mut wettest = cell;
    let mut deepest = here;
    for &neighbour in &around {
        let height = pass.read(CELL, neighbour, HEIGHT)?;
        if height < ground {
            ground = height;
            lowest = Some(neighbour);
        }
        let depth = pass.read(CELL, neighbour, DEPTH)?;
        if depth > deepest {
            deepest = depth;
            wettest = neighbour;
        }
    }
    if let Some(dam) = lowest
        && here > 0.0
        && ground < surface
    {
        pass.write(CELL, dam, HEIGHT, ground + js::min(dig, surface - ground))?;
    }
    let next = if wettest != cell {
        wettest
    } else if here > 0.0 {
        cell
    } else {
        pick(pass, &around)?
    };
    let centre = pass.space().centre_of(next)?;
    pass.move_to(&centre)
}

/// The world of canal builders on a land of `values["size"]` cells a side with the terrain of `seed`.
///
/// It is what [`World::restore`] rebuilds a saved run from. The reservoir, the target basin and the diggers are put in place by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when `size`, `rain`, `relief`, `dig` or `mode` is missing or malformed; [`Error::InvalidSpec`] when the size is zero.
pub fn canal_builders_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "canal-builders", "size")?;
    let rain = values.number("rain")?;
    let relief = values.number("relief")?;
    let dig = values.number("dig")?;
    let canal = values.text("mode")? == CANAL;
    let shower = SystemSpec::synchronous("rain", CELL, move |mote| {
        if in_patch(mote.slot(), size) {
            mote.transfer(DEPTH, 0, mote.slot(), rain)?;
        }
        Ok(())
    });
    let dig_system = SystemSpec::sequential("dig", DIGGER, move |mote| {
        let cell = mote
            .cell()?
            .ok_or_else(|| Error::OutOfRange("a digger has left the lattice".to_owned()))?;
        if canal { canal_step(mote, cell, size, dig) } else { dam_step(mote, cell, size, dig) }
    });
    Ok(WorldSpec {
        space: ring_space(size)?,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL)
                .field(HEIGHT, height_field(size, relief, seed))
                .field(DEPTH, depth_field()),
            KindSpec::free(DIGGER),
        ],
        systems: vec![shower, dig_system, flow_system(size, SPREAD)],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = canal_builders_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let size = count(values, "canal-builders", "size")?;
    let diggers = count(values, "canal-builders", "diggers")?;
    let relief = values.number("relief")?;
    let mut world = World::new(spec)?;
    world.write(CELL, 0, DEPTH, reservoir_water())?;
    for cell in 0..space.cell_count() {
        if in_target(cell, size)? && is_land(cell, size) {
            let height = world.read(CELL, cell, HEIGHT)?;
            world.write(CELL, cell, HEIGHT, height - PIT_DEPTH)?;
        }
    }
    let patch: Vec<CellId> = (0..space.cell_count()).filter(|&cell| in_patch(cell, size)).collect();
    let bound = u32::try_from(patch.len())
        .map_err(|_| Error::Range("the rain patch is too large".to_owned()))?;
    let mut place = Rng::new(seed ^ INITIAL_STATE_SALT);
    for _ in 0..diggers {
        let index = usize::try_from(place.next_int(bound)?)
            .map_err(|_| Error::Range("a pick is not an index".to_owned()))?;
        let cell = patch
            .get(index)
            .copied()
            .ok_or_else(|| Error::OutOfRange("the rain patch has no such cell".to_owned()))?;
        world.spawn(DIGGER, &SpawnInit::at(space.centre_of(cell)?))?;
    }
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
    let agents = vec![AgentLayerSpec::class(DIGGER, "Diggers", 0)];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| measure(world, size)))
}

/// The water by account, how much has reached the target and how the diggers have changed the land.
fn measure(world: &World, size: usize) -> Result<Metrics> {
    let water = ledger(world, size)?;
    let depths = land_values(world, size, DEPTH)?;
    let heights = land_values(world, size, HEIGHT)?;
    let mut delivered = 0.0;
    for y in 0..size {
        for x in 0..size {
            if in_target(land_cell(size, x, y), size)?
                && let Some(depth) = depths.get(x + y * size)
            {
                delivered += depth;
            }
        }
    }
    let mean_height = heights.iter().sum::<f64>() / js::usize_to_f64(heights.len());
    Ok(Metrics::from([
        ("delivered".to_owned(), delivered),
        ("drained".to_owned(), water.drained),
        ("meanHeight".to_owned(), mean_height),
        ("rained".to_owned(), reservoir_water() - water.reservoir),
        ("stored".to_owned(), water.stored),
    ]))
}

/// The canal builders model.
///
/// Parameters: `diggers` (how many), `dig` (the most height a digger cuts or raises in a tick), `mode` (`"canal"` diggers cut a bed towards the target basin, `"dam"` diggers follow the water and raise banks), `rain` (depth of rain on each cell of the rain patch each tick), `relief` (the height of the terrain) and `size` (land cells a side). Metrics: `delivered` (water standing in the target basin), `drained` (water that has left over the edge), `meanHeight` (of the land), `rained` (all the rain that has fallen) and `stored` (water on the land).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn canal_builders() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "canal-builders".to_owned(),
        title: "Canal builders".to_owned(),
        summary: "Diggers cut canals towards a target basin or raise dams across the flow, redirecting rain over generated terrain, with all the water accounted for exactly.".to_owned(),
        category: ModelCategory::Fluids,
        parameters: ParameterSpace::new()
            .with("diggers", ParameterSpec::integer(0.0, DIGGERS_MAX))
            .with("dig", ParameterSpec::real(DIG_MIN, DIG_MAX))
            .with("mode", ParameterSpec::choice([CANAL, DAM]))
            .with("rain", ParameterSpec::real(0.0, RAIN_MAX))
            .with("relief", ParameterSpec::real(0.0, RELIEF_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new()
            .with("diggers", DIGGERS_DEFAULT)
            .with("dig", DIG_DEFAULT)
            .with("mode", CANAL)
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
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};

    const SEEDS: u32 = 6;
    const CONSERVATION_SEEDS: u32 = 3;
    /// Standing water at least this deep in the target basin counts as the basin reached. Over seeds 1 to 12 on the 16-cell land the canal diggers left at least 5.6 there, while without diggers 4 of the 12 seeds had 4 or more by the flow of the terrain alone.
    const REACHED: f64 = 4.0;
    const SIDE: usize = 16;
    const RUN_TICKS: u64 = 400;
    const PAUSE: u64 = 150;

    fn build_with(extra: &[(&str, f64)], mode: &str, seed: u32) -> Result<ModelInstance> {
        let mut values = Values::new().with("size", js::usize_to_f64(SIDE)).with("mode", mode);
        for (name, value) in extra {
            values.insert(*name, *value);
        }
        instantiate(&canal_builders()?, &values, seed)
    }

    fn run(extra: &[(&str, f64)], mode: &str, seed: u32) -> Result<Metrics> {
        let mut instance = build_with(extra, mode, seed)?;
        instance.run(RUN_TICKS)?;
        instance.metrics()
    }

    #[test]
    fn conserves_every_drop_of_water_while_digging() -> TestResult {
        for mode in [CANAL, DAM] {
            for seed in seeds(CONSERVATION_SEEDS) {
                let mut instance = build_with(&[], mode, seed)?;
                let before = metric(&instance.metrics()?, "meanHeight")?;
                instance.run(RUN_TICKS)?;
                let metrics = instance.metrics()?;
                assert!(!js::equal(metric(&metrics, "meanHeight")?, before), "{mode} seed {seed}");
                let held = metric(&metrics, "stored")? + metric(&metrics, "drained")?;
                assert!(js::equal(held, metric(&metrics, "rained")?), "{mode} seed {seed}");
                assert!(
                    js::equal(instance.world()?.total(CELL, DEPTH)?, reservoir_water()),
                    "{mode} seed {seed}"
                );
            }
        }
        Ok(())
    }

    #[test]
    fn reaches_the_target_basin_more_often_with_canal_diggers_than_without() -> TestResult {
        let (mut with, mut without) = (0, 0);
        let (mut delivered_with, mut delivered_without) = (0.0, 0.0);
        for seed in seeds(SEEDS) {
            let none = run(&[("diggers", 0.0)], CANAL, seed)?;
            let canal = run(&[], CANAL, seed)?;
            for (metrics, reached, total) in [
                (&none, &mut without, &mut delivered_without),
                (&canal, &mut with, &mut delivered_with),
            ] {
                let delivered = metric(metrics, "delivered")?;
                *total += delivered;
                if delivered >= REACHED {
                    *reached += 1;
                }
            }
            // Cutting a canal lowers the land it crosses.
            assert!(metric(&canal, "meanHeight")? < metric(&none, "meanHeight")?, "seed {seed}");
        }
        assert_eq!(with, SEEDS, "the canal reached the target in {with} of {SEEDS} seeds");
        assert!(with > without, "{with} against {without}");
        assert!(delivered_with > delivered_without, "{delivered_with} against {delivered_without}");
        Ok(())
    }

    #[test]
    fn holds_water_back_on_the_land_with_dam_diggers() -> TestResult {
        let (mut held, mut open) = (0, 0.0);
        let mut drained_with = 0.0;
        for seed in seeds(SEEDS) {
            let none = run(&[("diggers", 0.0)], DAM, seed)?;
            let dams = run(&[], DAM, seed)?;
            assert!(
                metric(&dams, "meanHeight")? > metric(&none, "meanHeight")?,
                "seed {seed}: dams raise the land"
            );
            if metric(&dams, "drained")? < metric(&none, "drained")? {
                held += 1;
            }
            open += metric(&none, "drained")?;
            drained_with += metric(&dams, "drained")?;
        }
        // Over seeds 1 to 12 the dams drained less than the open land in 11, so most of the seeds is demanded, and in total less.
        assert!(held >= SEEDS - 2, "dams drained less in only {held} of {SEEDS} seeds");
        assert!(drained_with < open, "{drained_with} against {open}");
        Ok(())
    }

    #[test]
    fn walks_canal_diggers_towards_the_target_and_changes_nothing_without_diggers() -> TestResult {
        for seed in seeds(CONSERVATION_SEEDS) {
            let mut instance = build_with(&[], CANAL, seed)?;
            let target = target_cell(SIDE);
            let distance = |instance: &ModelInstance| -> Result<u64> {
                let mut total = 0;
                let world = instance.world()?;
                for slot in 0..world.count(DIGGER)? {
                    let position = world.position_of(DIGGER, slot)?;
                    let cell = instance.space.cell_containing(&position)?.ok_or_else(|| {
                        Error::OutOfRange("a digger has left the lattice".to_owned())
                    })?;
                    total += grid_distance(SIDE, cell, target)?;
                }
                Ok(total)
            };
            let start = distance(&instance)?;
            instance.run(RUN_TICKS)?;
            assert!(distance(&instance)? < start, "seed {seed}");
            let mut empty = build_with(&[("diggers", 0.0)], CANAL, seed)?;
            let before = land_values(empty.world()?, SIDE, HEIGHT)?;
            empty.run(PAUSE)?;
            assert_eq!(land_values(empty.world()?, SIDE, HEIGHT)?, before, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = canal_builders()?;
        let first = evaluate_model(&model, &Values::new(), 1, PAUSE)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, PAUSE)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, PAUSE)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = canal_builders()?;
        for mode in [CANAL, DAM] {
            let chosen = Values::new().with("size", js::usize_to_f64(SIDE)).with("mode", mode);
            for seed in seeds(CONSERVATION_SEEDS) {
                assert!(
                    resumes_identically(
                        &model,
                        canal_builders_spec,
                        &chosen,
                        seed,
                        RUN_TICKS,
                        PAUSE
                    )?,
                    "{mode} seed {seed}"
                );
            }
        }
        Ok(())
    }
}
