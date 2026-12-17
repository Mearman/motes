//! Light competition: rooted plants that draw soil water and shade one another.
//!
//! Plants stand on the cells of a land inside a ring of sink cells and never move. Rain falls on every land cell from a reservoir and slowly drains from the soil to a drain cell of the ring. Each tick every plant draws water through its roots from its own cell and the four around it, a share of what the soil there holds. How much of that water the plant can use depends on light: each taller plant within reach shades it, so its light is 1 divided by 1 plus the shade strength times the number of taller neighbours. The water the light lets it use becomes growth and the rest is lost to the air.
//!
//! Water only ever moves between cells of the lattice: the soil, the ring corner that holds the water locked up in plants, the corner that holds what was lost to the air, the drain and the reservoir. A plant's mass is a record of what it was given, so the water in plants equals the sum of their masses, and the whole adds up to the reservoir's starting water exactly.

use crate::cells_within::cells_within;
use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{at, count};
use crate::model::terrain::{
    CELL, DEPTH, corner, depth_field, is_land, land_cell, land_values, ledger, rain_system,
    reservoir_water, ring_space, water_quantum,
};
use crate::model::{
    LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::world::{SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 64.0;
const SIZE_DEFAULT: f64 = 24.0;
const RAIN_MAX: f64 = 0.125;
const RAIN_DEFAULT: f64 = 0.02;
const SHADE_MAX: f64 = 4.0;
const SHADE_DEFAULT: f64 = 1.0;
const DENSITY_DEFAULT: f64 = 0.25;
const BASELINE_TICKS: u64 = 300;
/// The share of its water the soil loses to the drain each tick.
const LEAK: f64 = 0.02;
/// The share of the soil water of a cell a plant's roots draw each tick, split over the five cells they reach.
const ROOT_SHARE: f64 = 0.5;
const ROOT_CELLS: f64 = 5.0;
/// The reach of a plant's shade, in cells.
const SHADE_REACH: usize = 2;
/// A new plant's mass: a power of two, so masses stay exact.
const SEEDLING_MASS: f64 = 0.25;
/// Separates the stream that places and sizes the plants from the world's own stream.
const INITIAL_STATE_SALT: u32 = 0x11_9d_71;
/// Steady-state soil water per unit rain rate on bare soil (`1 / LEAK`), used to scale the soil water palette.
const SOIL_WATER_SCALE: f64 = 50.0;
/// Floor on the soil water palette's upper bound so dry runs (`rain == 0`) keep a valid non-empty range.
const SOIL_WATER_RANGE_MIN: f64 = 1.0;

/// The mass of the plant on a cell: 0 where there is none. Mass is how the plant's size and height are measured.
pub const MASS: &str = "mass";
/// Whether a plant stands on the cell: 1 or 0.
pub const ROOTED: &str = "rooted";

/// The ring corner that holds the water locked up in plants: the top right.
#[must_use]
pub fn plant_cell(size: usize) -> CellId {
    corner(size, 1)
}

/// The ring corner that holds the water plants drew and could not use for want of light: the bottom right.
#[must_use]
pub fn air_cell(size: usize) -> CellId {
    corner(size, 2)
}

/// The ring corner that holds the water drained from the soil: the bottom left.
#[must_use]
pub fn drain_cell(size: usize) -> CellId {
    corner(size, 3)
}

/// An amount rounded down to a multiple of the water quantum.
fn whole(amount: f64) -> f64 {
    let step = water_quantum();
    (amount / step).floor() * step
}

/// The world of a light-competition model of `values["size"]` land cells a side, with no plants yet.
///
/// It is what [`World::restore`] rebuilds a saved run from. The reservoir and the plants are put in place by the model's build, after the world exists.
///
/// # Errors
///
/// [`crate::Error::Range`] when `size`, `rain` or `shade` is missing or malformed; [`crate::Error::InvalidSpec`] when the size is zero.
pub fn light_competition_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "light-competition", "size")?;
    let rain = values.number("rain")?;
    let shade = values.number("shade")?;
    let sink = drain_cell(size);
    let locked = plant_cell(size);
    let lost = air_cell(size);
    let leak = SystemSpec::synchronous("leak", CELL, move |mote| {
        if is_land(mote.slot(), size) {
            let water = mote.get(DEPTH)?;
            mote.transfer(DEPTH, mote.slot(), sink, LEAK * water)?;
        }
        Ok(())
    });
    let grow = SystemSpec::synchronous("grow", CELL, move |mote| {
        let slot = mote.slot();
        if !is_land(slot, size) || mote.get(ROOTED)? < 1.0 {
            return Ok(());
        }
        let own = mote.get(MASS)?;
        let mut taller = 0.0;
        for other in cells_within(mote.space(), slot, SHADE_REACH)? {
            if other == slot || !is_land(other, size) || mote.read(CELL, other, ROOTED)? < 1.0 {
                continue;
            }
            let theirs = mote.read(CELL, other, MASS)?;
            if theirs > own || (js::equal(theirs, own) && other < slot) {
                taller += 1.0;
            }
        }
        let dimming = shade * taller;
        let light = 1.0 / (1.0 + dimming);
        let mut reach = mote.space().neighbours(slot)?;
        reach.push(slot);
        let mut grown = 0.0;
        for source in reach {
            if !is_land(source, size) {
                continue;
            }
            let drawn = whole(ROOT_SHARE / ROOT_CELLS * mote.read(CELL, source, DEPTH)?);
            let used = whole(drawn * light);
            mote.transfer(DEPTH, source, locked, used)?;
            mote.transfer(DEPTH, source, lost, drawn - used)?;
            grown += used;
        }
        mote.set(MASS, own + grown)
    });
    Ok(WorldSpec {
        space: ring_space(size)?,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL)
                .field(DEPTH, depth_field())
                .field(MASS, FieldSpec::f64(0.0))
                .field(ROOTED, FieldSpec::u8(0.0)),
        ],
        systems: vec![rain_system(size, rain), leak, grow],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = light_competition_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let size = count(values, "light-competition", "size")?;
    let density = values.number("density")?;
    let rain = values.number("rain")?;
    let mut world = World::new(spec)?;
    world.write(CELL, 0, DEPTH, reservoir_water())?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for y in 0..size {
        for x in 0..size {
            if scatter.next_float() < density {
                let cell = land_cell(size, x, y);
                let spread = whole(scatter.next_float() * SEEDLING_MASS);
                world.write(CELL, cell, ROOTED, 1.0)?;
                world.write(CELL, cell, MASS, SEEDLING_MASS + spread)?;
            }
        }
    }
    let layers = vec![
        LayerSpec {
            kind: CELL.to_owned(),
            field: MASS.to_owned(),
            label: "Plant mass".to_owned(),
            palette: PaletteName::Sequential,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: CELL.to_owned(),
            field: DEPTH.to_owned(),
            label: "Soil water".to_owned(),
            palette: PaletteName::Water,
            range: LayerRange::Fixed([0.0, js::max(rain * SOIL_WATER_SCALE, SOIL_WATER_RANGE_MIN)]),
        },
    ];
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| measure(world, size)))
}

/// The Gini coefficient of sizes, 0 for equal sizes and approaching 1 when one holds everything.
fn gini(sizes: &mut [f64]) -> Result<f64> {
    sizes.sort_by(f64::total_cmp);
    let total: f64 = sizes.iter().sum();
    if sizes.len() < 2 || total <= 0.0 {
        return Ok(0.0);
    }
    let n = js::usize_to_f64(sizes.len());
    let mut weighted = 0.0;
    for rank in 0..sizes.len() {
        let twice = 2.0 * js::usize_to_f64(rank + 1);
        let weight = twice - n - 1.0;
        let share = weight * at(sizes, rank, "sizes")?;
        weighted += share;
    }
    Ok(weighted / (n * total))
}

/// The plants, how unequal they are, and the water by account.
fn measure(world: &World, size: usize) -> Result<Metrics> {
    let masses = land_values(world, size, MASS)?;
    let mut plants: Vec<f64> = masses.iter().copied().filter(|&mass| mass > 0.0).collect();
    let count = js::usize_to_f64(plants.len());
    let total: f64 = plants.iter().sum();
    let inequality = gini(&mut plants)?;
    let water = ledger(world, size)?;
    let locked = world.read(CELL, plant_cell(size), DEPTH)?;
    let lost = world.read(CELL, air_cell(size), DEPTH)?;
    let drained = world.read(CELL, drain_cell(size), DEPTH)?;
    Ok(Metrics::from([
        ("air".to_owned(), lost),
        ("drained".to_owned(), drained),
        ("inequality".to_owned(), inequality),
        ("meanMass".to_owned(), if count > 0.0 { total / count } else { 0.0 }),
        ("plantWater".to_owned(), locked),
        ("plants".to_owned(), count),
        ("rained".to_owned(), reservoir_water() - water.reservoir),
        ("soil".to_owned(), water.stored),
        ("totalMass".to_owned(), total),
    ]))
}

/// The light competition model.
///
/// Parameters: `density` (the share of land cells that start with a plant), `rain` (depth of rain on every land cell each tick), `shade` (how strongly each taller neighbour dims a plant), `size` (land cells a side). Metrics: `air` (water drawn and unused for want of light), `drained` (water drained from the soil), `inequality` (the Gini coefficient of plant masses), `meanMass`, `plantWater` (water locked up in plants, equal to the growth in `totalMass`), `plants`, `rained` (all the rain that has fallen), `soil` (water in the soil) and `totalMass`.
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn light_competition() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "light-competition".to_owned(),
        title: "Light competition".to_owned(),
        summary: "Rooted plants draw soil water and shade their shorter neighbours: growth depends on both water and light, so a size hierarchy emerges, with every drop of water accounted for exactly.".to_owned(),
        category: ModelCategory::Plants,
        parameters: ParameterSpace::new()
            .with("density", ParameterSpec::real(0.0, 1.0))
            .with("rain", ParameterSpec::real(0.0, RAIN_MAX))
            .with("shade", ParameterSpec::real(0.0, SHADE_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new()
            .with("density", DENSITY_DEFAULT)
            .with("rain", RAIN_DEFAULT)
            .with("shade", SHADE_DEFAULT)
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

    const SIDE: usize = 14;
    const SEEDS: u32 = 5;
    const RUN_TICKS: u64 = 150;
    const PAUSE: u64 = 60;

    fn build_with(extra: &[(&str, f64)], seed: u32) -> Result<ModelInstance> {
        let mut values = Values::new().with("size", js::usize_to_f64(SIDE));
        for (name, value) in extra {
            values.insert(*name, *value);
        }
        instantiate(&light_competition()?, &values, seed)
    }

    fn run(extra: &[(&str, f64)], seed: u32) -> Result<(f64, Metrics)> {
        let mut instance = build_with(extra, seed)?;
        let start = metric(&instance.metrics()?, "inequality")?;
        instance.run(RUN_TICKS)?;
        Ok((start, instance.metrics()?))
    }

    #[test]
    fn accounts_for_every_drop_of_water_exactly() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[], seed)?;
            let seedlings = metric(&instance.metrics()?, "totalMass")?;
            instance.run(RUN_TICKS)?;
            let metrics = instance.metrics()?;
            assert!(metric(&metrics, "air")? > 0.0 && metric(&metrics, "plantWater")? > 0.0);
            let held = metric(&metrics, "soil")?
                + metric(&metrics, "plantWater")?
                + metric(&metrics, "air")?
                + metric(&metrics, "drained")?;
            assert!(js::equal(held, metric(&metrics, "rained")?), "seed {seed}");
            assert!(
                js::equal(instance.world()?.total(CELL, DEPTH)?, reservoir_water()),
                "seed {seed}"
            );
            // What the plants have grown is the water they were given, so it is what the ledger says.
            assert!(
                js::equal(
                    metric(&metrics, "totalMass")? - seedlings,
                    metric(&metrics, "plantWater")?
                ),
                "seed {seed}"
            );
        }
        Ok(())
    }

    #[test]
    fn dims_the_shorter_of_two_neighbours_and_not_the_taller() -> TestResult {
        let (tall, short) = (land_cell(SIDE, 5, 5), land_cell(SIDE, 6, 5));
        let mut finals = Vec::new();
        for shade in [0.0, SHADE_DEFAULT] {
            let mut instance = build_with(&[("density", 0.0), ("shade", shade)], 1)?;
            for (cell, mass) in [(tall, 2.0), (short, 1.0)] {
                instance.world_mut()?.write(CELL, cell, ROOTED, 1.0)?;
                instance.world_mut()?.write(CELL, cell, MASS, mass)?;
            }
            instance.run(PAIR_TICKS)?;
            finals.push((
                instance.world()?.read(CELL, tall, MASS)?,
                instance.world()?.read(CELL, short, MASS)?,
            ));
        }
        let [(tall_open, short_open), (tall_shaded, short_shaded)] = finals.as_slice() else {
            return Err(Error::Range("two runs were made".to_owned()).into());
        };
        // Without shade the two grow alike from the water they share; with it only the shorter is held back.
        assert!(short_shaded < short_open);
        assert!(tall_shaded >= tall_open);
        assert!(short_shaded - 1.0 < tall_shaded - 2.0);
        Ok(())
    }

    #[test]
    fn lets_a_size_hierarchy_emerge_only_with_shade() -> TestResult {
        for seed in seeds(SEEDS) {
            let (start, shaded) = run(&[("shade", SHADE_DEFAULT)], seed)?;
            let (_, open) = run(&[("shade", 0.0)], seed)?;
            // Over seeds 1 to 8 the Gini coefficient rose from about 0.11 to at least 0.29 with the default shade, and stayed near 0.15 or below without it.
            assert!(metric(&shaded, "inequality")? > start + RISE, "seed {seed}");
            assert!(metric(&open, "inequality")? < start + RISE / 2.0, "seed {seed}");
            assert!(metric(&shaded, "totalMass")? < metric(&open, "totalMass")?, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn grows_nothing_without_rain() -> TestResult {
        for seed in seeds(SEEDS) {
            let (_, metrics) = run(&[("rain", 0.0)], seed)?;
            // Rain is the only water there is, so without it no plant grows: the plants hold what they started with.
            assert!(js::equal(metric(&metrics, "plantWater")?, 0.0), "seed {seed}");
            assert!(js::equal(metric(&metrics, "air")?, 0.0), "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = light_competition()?;
        let first = evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, RUN_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = light_competition()?;
        let chosen = Values::new().with("size", js::usize_to_f64(SIDE));
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(
                    &model,
                    light_competition_spec,
                    &chosen,
                    seed,
                    RUN_TICKS,
                    PAUSE
                )?,
                "seed {seed}"
            );
        }
        Ok(())
    }

    const RISE: f64 = 0.1;
    const PAIR_TICKS: u64 = 40;
}
