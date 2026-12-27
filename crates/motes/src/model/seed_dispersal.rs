//! Seed dispersal: stationary plants that scatter seeds across a torus.
//!
//! A plant is a free mote that never moves. Once it is mature it scatters seeds each tick: each lands a distance from its parent that falls off exponentially, in any direction, pushed downwind by a steady wind. A seed lands on the cell it reaches if no plant stands there, where it anchors as a seedling for good, and is lost if one does. Seedlings die at twice the rate of grown plants until they mature, and every plant dies at random. So at most one plant ever stands on a cell, and where the seeds fall decides how the plants lie: short flights give clumps round the parents, long ones spread the plants out.
//!
//! The kernel is the exponential of a mean distance in cells, plus a drift of the wind's share of that mean along the first axis. Each plant remembers how far it flew and how far it drifted when it was a seed, so the metrics report the dispersal that was realised, not the one asked for.

use crate::cubic::Neighbourhood;
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::math::{cos, log, sin};
use crate::model::shared::{at, count, plane, square_torus};
use crate::model::torus::{Point, mean_nearest_neighbour, torus_distance, wrap_delta};
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::world::{SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 16.0;
const SIZE_MAX: f64 = 128.0;
const SIZE_DEFAULT: f64 = 48.0;
const FOUNDERS_MAX: f64 = 500.0;
const FOUNDERS_DEFAULT: f64 = 60.0;
const FECUNDITY_MAX: f64 = 8.0;
const FECUNDITY_DEFAULT: f64 = 0.25;
const DISPERSAL_MIN: f64 = 0.5;
const DISPERSAL_MAX: f64 = 24.0;
const DISPERSAL_DEFAULT: f64 = 3.0;
const MATURITY_MIN: f64 = 1.0;
const MATURITY_MAX: f64 = 60.0;
const MATURITY_DEFAULT: f64 = 8.0;
const MORTALITY_MAX: f64 = 0.5;
const MORTALITY_DEFAULT: f64 = 0.05;
const BASELINE_TICKS: u64 = 200;
/// Seedlings die at this multiple of the rate grown plants do.
const SEEDLING_RISK: f64 = 2.0;
const TWO_PI: f64 = 2.0 * core::f64::consts::PI;
/// Separates the stream that places the founders from the world's own stream.
const INITIAL_STATE_SALT: u32 = 0x5eed;

/// The kind of the plants.
pub const PLANT: &str = "plant";
/// Ticks since the plant was a seed, or since the start for a founder.
pub const AGE: &str = "age";
/// How far the plant's seed flew from its parent, in cells: 0 for a founder.
pub const FLIGHT: &str = "flight";
/// How far the plant's seed was carried along the first axis, signed: 0 for a founder.
pub const DRIFT: &str = "drift";
/// Whether the plant grew from a seed rather than being placed at the start: 1 or 0.
pub const SEEDED: &str = "seeded";

/// The world of seed dispersal on a torus of `values["size"]` cells a side, with no plants yet.
///
/// It is what [`World::restore`] rebuilds a saved run from. The founders are placed by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or malformed; [`Error::InvalidSpec`] when the size is zero.
pub fn seed_dispersal_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "seed-dispersal", "size")?;
    let fecundity = values.number("fecundity")?;
    let dispersal = values.number("dispersal")?;
    let wind = values.number("wind")?;
    let maturity = values.number("maturity")?;
    let mortality = values.number("mortality")?;
    let span = js::usize_to_f64(size);
    let whole = js::exact_usize(fecundity.floor())
        .ok_or_else(|| Error::Range(format!("fecundity {fecundity} is not a count of seeds")))?;
    let fraction = fecundity - fecundity.floor();
    let space = Arc::new(square_torus(size, Neighbourhood::VonNeumann)?);
    let live = SystemSpec::sequential("live", PLANT, move |mote| {
        let age = mote.get(AGE)? + 1.0;
        mote.set(AGE, age)?;
        let grown = age >= maturity;
        let risk = if grown { mortality } else { mortality * SEEDLING_RISK };
        if mote.rng().next_float() < risk {
            return mote.kill();
        }
        if !grown {
            return Ok(());
        }
        let here = mote.position()?;
        let (x, y) = plane(&here)?;
        let mut seeds = whole;
        if mote.rng().next_float() < fraction {
            seeds += 1;
        }
        for _ in 0..seeds {
            let reach = -dispersal * log(1.0 - mote.rng().next_float());
            let angle = TWO_PI * mote.rng().next_float();
            let drift = wind * dispersal;
            let across = reach * cos(angle)?;
            let along = reach * sin(angle)?;
            let landing = [x + across + drift, y + along];
            let Some(cell) = mote.space().cell_containing(&landing)? else {
                return Err(Error::OutOfRange("a seed left the torus".to_owned()));
            };
            if !mote.occupants(PLANT, cell)?.is_empty() {
                continue;
            }
            let centre = mote.space().centre_of(cell)?;
            let (landed_x, landed_y) = plane(&centre)?;
            let flight = torus_distance(Point { x, y }, Point { x: landed_x, y: landed_y }, span);
            let carried = wrap_delta(landed_x - x, span);
            mote.spawn(
                PLANT,
                SpawnInit::at(centre).with(FLIGHT, flight).with(DRIFT, carried).with(SEEDED, 1.0),
            )?;
        }
        Ok(())
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::free(PLANT)
                .field(AGE, FieldSpec::i32(0.0))
                .field(DRIFT, FieldSpec::f64(0.0))
                .field(FLIGHT, FieldSpec::f64(0.0))
                .field(SEEDED, FieldSpec::u8(0.0)),
        ],
        systems: vec![live],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = seed_dispersal_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let size = count(values, "seed-dispersal", "size")?;
    let founders = count(values, "seed-dispersal", "founders")?;
    let maturity = values.number("maturity")?;
    let mut world = World::new(spec)?;
    let cells = space.cell_count();
    let cell_count = js::cell_to_usize(cells)?;
    let bound = u32::try_from(cell_count)
        .map_err(|_| Error::Range("the torus has too many cells".to_owned()))?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    let mut taken = vec![false; cell_count];
    let mut placed = 0;
    while placed < founders.min(cell_count) {
        let index = usize::try_from(scatter.next_int(bound)?)
            .map_err(|_| Error::Range("a pick is not an index".to_owned()))?;
        if at(&taken, index, "taken cells")? {
            continue;
        }
        if let Some(entry) = taken.get_mut(index) {
            *entry = true;
        }
        let cell = js::usize_to_cell(index)?;
        world.spawn(PLANT, &SpawnInit::at(space.centre_of(cell)?).with(AGE, maturity))?;
        placed += 1;
    }
    let layers = vec![LayerSpec {
        kind: PLANT.to_owned(),
        field: AGE.to_owned(),
        label: "Age".to_owned(),
        palette: PaletteName::Sequential,
        range: LayerRange::Auto,
    }];
    let span = js::usize_to_f64(size);
    let agents = vec![AgentLayerSpec::field(
        PLANT,
        "Plants",
        AGE,
        PaletteName::Sequential,
        LayerRange::Auto,
    )];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| measure(world, cells, span)))
}

/// The plants' number, how clumped they lie and how far their seeds flew.
fn measure(world: &World, cells: CellId, span: f64) -> Result<Metrics> {
    let mut points = Vec::new();
    let (mut flights, mut drifts, mut seeded) = (0.0, 0.0, 0.0);
    for cell in 0..cells {
        for slot in world.occupants(PLANT, cell)? {
            let (x, y) = plane(&world.position_of(PLANT, slot)?)?;
            points.push(Point { x, y });
            if world.read(PLANT, slot, SEEDED)? > 0.0 {
                seeded += 1.0;
                flights += world.read(PLANT, slot, FLIGHT)?;
                drifts += world.read(PLANT, slot, DRIFT)?;
            }
        }
    }
    let population = js::usize_to_f64(points.len());
    let nearest = mean_nearest_neighbour(&points, span);
    // Clark and Evans: a random scatter has a mean nearest-neighbour distance of half the inverse square root of the density, so the ratio of that to the measured distance is above 1 for clumps and below it for even spacing.
    let expected = 0.5 / (population / (span * span)).sqrt();
    let clumping = if population >= 2.0 && nearest > 0.0 { expected / nearest } else { 0.0 };
    Ok(Metrics::from([
        ("clumping".to_owned(), clumping),
        ("meanDrift".to_owned(), if seeded > 0.0 { drifts / seeded } else { 0.0 }),
        ("meanFlight".to_owned(), if seeded > 0.0 { flights / seeded } else { 0.0 }),
        ("population".to_owned(), population),
    ]))
}

/// The seed dispersal model.
///
/// Parameters: `dispersal` (the mean distance a seed flies, in cells), `fecundity` (the seeds a grown plant scatters each tick, on average), `founders` (plants placed at the start, already grown), `maturity` (ticks from seed to grown), `mortality` (the chance a grown plant dies each tick; seedlings die at twice the rate), `size` (cells a side) and `wind` (how far downwind the seeds are carried, as a share of `dispersal`). Metrics: `clumping` (the Clark and Evans ratio of the nearest-neighbour distance a random scatter would have to the one measured, above 1 for clumps), `meanDrift` (the mean distance seeds were carried downwind), `meanFlight` (the mean distance seeds flew, from the plants that grew from seeds) and `population`.
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn seed_dispersal() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "seed-dispersal".to_owned(),
        title: "Seed dispersal".to_owned(),
        summary: "Plants that never move scatter seeds across a torus with a wind-biased distance kernel; a seed anchors where it lands if the cell is free, so the dispersal distance sets how clumped the plants lie.".to_owned(),
        category: ModelCategory::Plants,
        parameters: ParameterSpace::new()
            .with("dispersal", ParameterSpec::real(DISPERSAL_MIN, DISPERSAL_MAX))
            .with("fecundity", ParameterSpec::real(0.0, FECUNDITY_MAX))
            .with("founders", ParameterSpec::integer(1.0, FOUNDERS_MAX))
            .with("maturity", ParameterSpec::integer(MATURITY_MIN, MATURITY_MAX))
            .with("mortality", ParameterSpec::real(0.0, MORTALITY_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("wind", ParameterSpec::real(0.0, 1.0)),
        defaults: Values::new()
            .with("dispersal", DISPERSAL_DEFAULT)
            .with("fecundity", FECUNDITY_DEFAULT)
            .with("founders", FOUNDERS_DEFAULT)
            .with("maturity", MATURITY_DEFAULT)
            .with("mortality", MORTALITY_DEFAULT)
            .with("size", SIZE_DEFAULT)
            .with("wind", 0.0),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};

    const SIDE: usize = 24;
    const SEEDS: u32 = 5;
    const RUN_TICKS: u64 = 80;
    const PAUSE: u64 = 30;
    const OCCUPANCY_CHECKS: usize = 12;
    const DIE_OUT_CHECKS: usize = 30;
    const SPREAD_TICKS: u64 = 70;
    const SHORT: f64 = 1.0;
    const LONG: f64 = 8.0;
    const CLUMPED: f64 = 1.3;
    const SPREAD_OUT: f64 = 1.1;
    const CALM_DRIFT: f64 = 0.5;
    const WINDY_DRIFT: f64 = 2.0;

    fn build_with(extra: &[(&str, f64)], seed: u32) -> Result<ModelInstance> {
        // The bounds the tests hold were measured on plants that seed freely and live long, so a small torus fills within a short run.
        let mut values = Values::new()
            .with("size", js::usize_to_f64(SIDE))
            .with("fecundity", 0.5)
            .with("mortality", 0.02);
        for (name, value) in extra {
            values.insert(*name, *value);
        }
        instantiate(&seed_dispersal()?, &values, seed)
    }

    /// The model with few founders and a low fecundity on a roomy torus, so that the plants are still spreading when they are read.
    fn spreading(dispersal: f64, seed: u32) -> Result<ModelInstance> {
        build_with(
            &[("dispersal", dispersal), ("fecundity", 0.15), ("size", 32.0), ("founders", 6.0)],
            seed,
        )
    }

    fn occupancy(instance: &ModelInstance) -> Result<Vec<usize>> {
        let world = instance.world()?;
        (0..instance.space.cell_count())
            .map(|cell| Ok(world.occupants(PLANT, cell)?.len()))
            .collect()
    }

    #[test]
    fn never_puts_two_plants_on_a_cell() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[("fecundity", 4.0), ("size", 16.0)], seed)?;
            for _ in 0..OCCUPANCY_CHECKS {
                instance.run(5)?;
                let crowded = occupancy(&instance)?;
                assert!(crowded.iter().all(|&plants| plants <= 1), "seed {seed}");
                assert_eq!(
                    js::usize_to_cell(crowded.iter().sum::<usize>())?,
                    instance.world()?.count(PLANT)?,
                    "seed {seed}"
                );
            }
            // The torus fills, so the check had crowding to refuse.
            assert!(instance.world()?.count(PLANT)? > 16 * 16 / 2, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn clumps_the_plants_less_the_further_the_seeds_fly() -> TestResult {
        for seed in seeds(SEEDS) {
            let (mut short, mut long) = (spreading(SHORT, seed)?, spreading(LONG, seed)?);
            short.run(SPREAD_TICKS)?;
            long.run(SPREAD_TICKS)?;
            let (near, far) = (short.metrics()?, long.metrics()?);
            // Over seeds 1 to 8 the clumping was at least 1.59 after short flights and at most 0.94 after long ones.
            assert!(metric(&near, "clumping")? > CLUMPED, "seed {seed}");
            assert!(metric(&far, "clumping")? < SPREAD_OUT, "seed {seed}");
            assert!(
                metric(&far, "meanFlight")? > 2.0 * metric(&near, "meanFlight")?,
                "seed {seed}"
            );
        }
        Ok(())
    }

    #[test]
    fn dies_out_when_the_plants_set_no_seed() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance =
                build_with(&[("fecundity", 0.0), ("mortality", 0.1), ("founders", 40.0)], seed)?;
            let mut last = metric(&instance.metrics()?, "population")?;
            for _ in 0..DIE_OUT_CHECKS {
                instance.run(20)?;
                let now = metric(&instance.metrics()?, "population")?;
                assert!(now <= last, "seed {seed}: {last} to {now}");
                last = now;
            }
            assert!(js::equal(last, 0.0), "seed {seed}: {last} plants left");
        }
        Ok(())
    }

    #[test]
    fn never_moves_a_plant() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[("mortality", 0.005)], seed)?;
            let founders: Vec<u64> = (0..12).collect();
            let mut start = Vec::new();
            for &id in &founders {
                let slot = instance
                    .world()?
                    .slot_of(PLANT, id)?
                    .ok_or_else(|| Error::OutOfRange("a founder".to_owned()))?;
                start.push((id, instance.world()?.position_of(PLANT, slot)?));
            }
            instance.run(RUN_TICKS)?;
            let mut survivors = 0;
            for (id, position) in start {
                if let Some(slot) = instance.world()?.slot_of(PLANT, id)? {
                    assert_eq!(
                        instance.world()?.position_of(PLANT, slot)?,
                        position,
                        "seed {seed}"
                    );
                    survivors += 1;
                }
            }
            assert!(survivors > 0, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn carries_the_seeds_downwind_only_when_the_wind_blows() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut calm = build_with(&[("wind", 0.0)], seed)?;
            let mut windy = build_with(&[("wind", 1.0)], seed)?;
            calm.run(RUN_TICKS)?;
            windy.run(RUN_TICKS)?;
            assert!(metric(&calm.metrics()?, "meanDrift")?.abs() < CALM_DRIFT, "seed {seed}");
            // Over seeds 1 to 8 the mean drift with the wind was between 2.5 and 2.9 cells, for a mean flight of 3.
            assert!(metric(&windy.metrics()?, "meanDrift")? > WINDY_DRIFT, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = seed_dispersal()?;
        let first = evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, RUN_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = seed_dispersal()?;
        let chosen = Values::new().with("size", js::usize_to_f64(SIDE)).with("wind", 0.5);
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, seed_dispersal_spec, &chosen, seed, RUN_TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }
}
