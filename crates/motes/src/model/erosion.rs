//! Erosion: flowing water carries sediment, wearing steep cells down and laying the sediment down where the flow slows.
//!
//! The terrain and the rain are those of [`rain_flow`](super::rain_flow). Every wet cell, taken as the rain arrives and before it runs on, can carry a sediment load that grows with the slope the water runs down and the depth of the water. A cell carrying less than that takes the difference from the ground at its erodibility, never cutting below the cell it drains to; a cell carrying more lays the surplus down. Whatever it then carries moves on to the cell it drains to, and sediment that crosses the edge is exported. Pits receive sediment faster than they can pass it on and fill, ridges are cut, and the terrain smooths.
//!
//! Water is the conserved depth of the other water models. Terrain height and sediment are not conserved fields, because the ground becomes sediment in place, which no transfer can express: both move only in multiples of a power of two, so their sum over the land and the ring is exactly constant. The terrain is generated from the seed and every cell erosion has changed is an edit of it, so a snapshot holds the seed and the edits.

use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::math::exact_power_of_two;
use crate::model::shared::count;
use crate::model::terrain::{
    CELL, DEPTH, HEIGHT, depth_field, flow_system, height_field, is_land, land_values, ledger,
    rain_system, reservoir_water, ring_space, water_depth_range,
};
use crate::model::{
    LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::world::{SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 64.0;
const SIZE_DEFAULT: f64 = 24.0;
const RAIN_MAX: f64 = 0.125;
const RAIN_DEFAULT: f64 = 0.02;
const RELIEF_MAX: f64 = 32.0;
const RELIEF_DEFAULT: f64 = 6.0;
const ERODIBILITY_DEFAULT: f64 = 0.05;
const SPREAD: f64 = 0.25;
const BASELINE_TICKS: u64 = 300;
const SEDIMENT_QUANTUM_EXPONENT: i32 = -10;
/// The sediment a unit of slope carries at unit depth.
const CAPACITY_PER_SLOPE: f64 = 0.5;
/// The depth of water at which a cell carries its full capacity; shallower water carries in proportion.
const WET_REFERENCE: f64 = 0.05;
/// The share of the surplus over a cell's capacity that it lays down each tick.
const DEPOSIT_RATE: f64 = 0.5;
/// The share of its load a cell passes to the cell it drains to each tick.
const CARRY_SHARE: f64 = 0.5;
/// Share of terrain relief used as the upper bound of the sediment palette.
const SEDIMENT_RELIEF_SCALE: f64 = 0.0625;
/// Floor on the sediment palette's upper bound so flat terrain (`relief == 0`) keeps a valid non-empty range.
const SEDIMENT_RANGE_MIN: f64 = 0.25;

/// The sediment a cell carries.
pub const SEDIMENT: &str = "sediment";

fn quantum() -> f64 {
    exact_power_of_two(SEDIMENT_QUANTUM_EXPONENT)
}

/// An amount rounded down to a multiple of the sediment quantum.
fn whole(amount: f64) -> f64 {
    let step = quantum();
    (amount / step).floor() * step
}

/// The world of an erosion model of `values["size"]` land cells a side with the terrain of `seed`.
///
/// It is what [`World::restore`] rebuilds a saved run from. The reservoir is filled by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when `size`, `rain`, `relief` or `erodibility` is missing or malformed; [`Error::InvalidSpec`] when the size is zero.
pub fn erosion_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "erosion", "size")?;
    let rain = values.number("rain")?;
    let relief = values.number("relief")?;
    let erodibility = values.number("erodibility")?;
    let erode = SystemSpec::sequential("erode", CELL, move |mote| {
        let slot = mote.slot();
        if !is_land(slot, size) {
            return Ok(());
        }
        let depth = mote.get(DEPTH)?;
        let height = mote.get(HEIGHT)?;
        let surface = height + depth;
        let mut steepest = 0.0;
        let mut outlet = None;
        let mut floor = height;
        for neighbour in mote.space().neighbours(slot)? {
            let level = if is_land(neighbour, size) {
                let ground = mote.read(CELL, neighbour, HEIGHT)?;
                floor = js::min(floor, ground);
                ground + mote.read(CELL, neighbour, DEPTH)?
            } else {
                height
            };
            if surface - level > steepest {
                steepest = surface - level;
                outlet = Some(neighbour);
            }
        }
        let capacity = CAPACITY_PER_SLOPE * steepest * js::min(depth / WET_REFERENCE, 1.0);
        let load = mote.get(SEDIMENT)?;
        let (mut ground, mut carried) = (height, load);
        if load < capacity {
            let cut = whole(erodibility * (capacity - load));
            let cut = js::min(cut, whole(js::max(height - floor, 0.0) / 2.0));
            ground -= cut;
            carried += cut;
        } else {
            let laid = js::min(whole(DEPOSIT_RATE * (load - capacity)), load);
            ground += laid;
            carried -= laid;
        }
        mote.set(HEIGHT, ground)?;
        match outlet {
            Some(next) => {
                let moved = whole(CARRY_SHARE * carried);
                mote.set(SEDIMENT, carried - moved)?;
                let there = mote.read(CELL, next, SEDIMENT)?;
                mote.write(CELL, next, SEDIMENT, there + moved)
            }
            None => mote.set(SEDIMENT, carried),
        }
    });
    Ok(WorldSpec {
        space: ring_space(size)?,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL)
                .field(HEIGHT, height_field(size, relief, seed))
                .field(DEPTH, depth_field())
                .field(SEDIMENT, FieldSpec::f64(0.0)),
        ],
        systems: vec![rain_system(size, rain), erode, flow_system(size, SPREAD)],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = erosion_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let size = count(values, "erosion", "size")?;
    let relief = values.number("relief")?;
    let mut world = World::new(spec)?;
    world.write(CELL, 0, DEPTH, reservoir_water())?;
    let layers = vec![
        LayerSpec {
            kind: CELL.to_owned(),
            field: HEIGHT.to_owned(),
            label: "Terrain".to_owned(),
            palette: PaletteName::Terrain,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: CELL.to_owned(),
            field: SEDIMENT.to_owned(),
            label: "Sediment".to_owned(),
            palette: PaletteName::Sequential,
            range: LayerRange::Fixed([
                0.0,
                js::max(relief * SEDIMENT_RELIEF_SCALE, SEDIMENT_RANGE_MIN),
            ]),
        },
        LayerSpec {
            kind: CELL.to_owned(),
            field: DEPTH.to_owned(),
            label: "Water depth".to_owned(),
            palette: PaletteName::Water,
            range: water_depth_range(relief),
        },
    ];
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| measure(world, size)))
}

/// The mean height difference between neighbouring land cells.
fn roughness(heights: &[f64], size: usize) -> Result<f64> {
    let mut total = 0.0;
    let mut pairs = 0.0;
    for y in 0..size {
        for x in 0..size {
            let here = at(heights, x + y * size)?;
            if x + 1 < size {
                total += (here - at(heights, x + 1 + y * size)?).abs();
                pairs += 1.0;
            }
            if y + 1 < size {
                total += (here - at(heights, x + (y + 1) * size)?).abs();
                pairs += 1.0;
            }
        }
    }
    Ok(if pairs > 0.0 { total / pairs } else { 0.0 })
}

fn at(values: &[f64], index: usize) -> Result<f64> {
    values.get(index).copied().ok_or_else(|| Error::OutOfRange(format!("no land cell {index}")))
}

/// The terrain's roughness and height, where the sediment is, and the water by account.
fn measure(world: &World, size: usize) -> Result<Metrics> {
    let heights = land_values(world, size, HEIGHT)?;
    let loads = land_values(world, size, SEDIMENT)?;
    let mut ground = 0.0;
    let mut suspended = 0.0;
    let mut highest = f64::NEG_INFINITY;
    for (&height, &load) in heights.iter().zip(&loads) {
        ground += height;
        suspended += load;
        highest = js::max(highest, height);
    }
    let mut exported = 0.0;
    for cell in 0..world.count(CELL)? {
        if !is_land(cell, size) {
            exported += world.read(CELL, cell, SEDIMENT)?;
        }
    }
    let water = ledger(world, size)?;
    Ok(Metrics::from([
        ("drained".to_owned(), water.drained),
        ("exported".to_owned(), exported),
        ("highest".to_owned(), highest),
        ("rained".to_owned(), reservoir_water() - water.reservoir),
        ("roughness".to_owned(), roughness(&heights, size)?),
        ("solid".to_owned(), ground + suspended + exported),
        ("stored".to_owned(), water.stored),
        ("suspended".to_owned(), suspended),
    ]))
}

/// The erosion model.
///
/// Parameters: `erodibility` (the share of a cell's unused carrying capacity it takes from the ground each tick; 0 switches erosion off), `rain` (depth of rain on every land cell each tick), `relief` (the height of the terrain) and `size` (land cells a side). Metrics: `drained` (water that has left over the edge), `exported` (sediment that has left over the edge), `highest` (the highest land), `rained` (all the rain that has fallen), `roughness` (the mean height difference between neighbouring land cells), `solid` (terrain height on the land plus all sediment, which is conserved), `stored` (water on the land) and `suspended` (sediment on the land).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn erosion() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "erosion".to_owned(),
        title: "Erosion".to_owned(),
        summary: "Rain runs over generated terrain carrying sediment: steep cells are cut, the sediment is laid down where the flow slows, and the terrain smooths, with height plus sediment conserved exactly.".to_owned(),
        category: ModelCategory::Fluids,
        parameters: ParameterSpace::new()
            .with("erodibility", ParameterSpec::real(0.0, 1.0))
            .with("rain", ParameterSpec::real(0.0, RAIN_MAX))
            .with("relief", ParameterSpec::real(0.0, RELIEF_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new()
            .with("erodibility", ERODIBILITY_DEFAULT)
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
    use crate::model::{evaluate_model, instantiate, resolve_values};

    const SEEDS: u32 = 5;
    const SIDE: usize = 12;
    const RUN_TICKS: u64 = 300;
    const PAUSE: u64 = 100;
    // The default erodibility smooths slowly: over seeds 1 to 8 the roughness fell at every 100 ticks of a 300-tick run, from about 0.3 to 0.11 at the least and 0.18 at the most.

    fn build_with(extra: &[(&str, f64)], seed: u32) -> Result<ModelInstance> {
        let mut values = Values::new().with("size", js::usize_to_f64(SIDE));
        for (name, value) in extra {
            values.insert(*name, *value);
        }
        instantiate(&erosion()?, &values, seed)
    }

    #[test]
    fn conserves_terrain_plus_sediment_and_water_exactly() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[], seed)?;
            let before = metric(&instance.metrics()?, "solid")?;
            instance.run(RUN_TICKS)?;
            let metrics = instance.metrics()?;
            assert!(js::equal(metric(&metrics, "solid")?, before), "seed {seed}");
            assert!(metric(&metrics, "suspended")? + metric(&metrics, "exported")? > 0.0);
            assert!(
                js::equal(
                    metric(&metrics, "stored")? + metric(&metrics, "drained")?,
                    metric(&metrics, "rained")?
                ),
                "seed {seed}"
            );
        }
        Ok(())
    }

    #[test]
    fn smooths_the_terrain_over_time() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[], seed)?;
            let start = metric(&instance.metrics()?, "roughness")?;
            let top = metric(&instance.metrics()?, "highest")?;
            instance.run(RUN_TICKS / 2)?;
            let middle = metric(&instance.metrics()?, "roughness")?;
            instance.run(RUN_TICKS / 2)?;
            let end = instance.metrics()?;
            assert!(start > middle && middle > metric(&end, "roughness")?, "seed {seed}");
            assert!(metric(&end, "highest")? < top, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn leaves_the_ground_alone_when_it_cannot_erode() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[("erodibility", 0.0)], seed)?;
            let before = land_values(instance.world()?, SIDE, HEIGHT)?;
            instance.run(RUN_TICKS)?;
            assert_eq!(land_values(instance.world()?, SIDE, HEIGHT)?, before, "seed {seed}");
            assert!(js::equal(metric(&instance.metrics()?, "exported")?, 0.0), "seed {seed}");
        }
        Ok(())
    }

    /// The inner cells of the land with how far each stands above its lowest neighbour, negative for a pit.
    fn drops(heights: &[f64]) -> Result<Vec<(usize, f64)>> {
        let mut found = Vec::new();
        for y in 1..SIDE - 1 {
            for x in 1..SIDE - 1 {
                let here = at(heights, x + y * SIDE)?;
                let mut lowest = f64::INFINITY;
                for other in
                    [x - 1 + y * SIDE, x + 1 + y * SIDE, x + (y - 1) * SIDE, x + (y + 1) * SIDE]
                {
                    lowest = js::min(lowest, at(heights, other)?);
                }
                found.push((x + y * SIDE, here - lowest));
            }
        }
        Ok(found)
    }

    #[test]
    fn cuts_the_steep_cells_and_lays_the_sediment_down_on_the_gentle_ones() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[], seed)?;
            let before = land_values(instance.world()?, SIDE, HEIGHT)?;
            instance.run(RUN_TICKS)?;
            let after = land_values(instance.world()?, SIDE, HEIGHT)?;
            let (mut cut, mut laid) = (Vec::new(), Vec::new());
            for (cell, drop) in drops(&before)? {
                let change = at(&after, cell)? - at(&before, cell)?;
                if change < 0.0 {
                    cut.push(drop);
                } else if change > 0.0 {
                    laid.push(drop);
                }
            }
            assert!(!laid.is_empty(), "seed {seed}");
            let mean = |values: &[f64]| values.iter().sum::<f64>() / js::usize_to_f64(values.len());
            assert!(
                mean(&cut) > mean(&laid),
                "seed {seed}: {} against {}",
                mean(&cut),
                mean(&laid)
            );
        }
        Ok(())
    }

    #[test]
    fn keeps_the_carved_terrain_in_a_snapshot_as_edits_of_the_generated_one() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[], seed)?;
            let fresh = land_values(instance.world()?, SIDE, HEIGHT)?;
            instance.run(PAUSE)?;
            let carved = land_values(instance.world()?, SIDE, HEIGHT)?;
            assert_ne!(carved, fresh, "seed {seed}");
            let bytes = instance.serialise()?;
            let values =
                resolve_values(&erosion()?, &Values::new().with("size", js::usize_to_f64(SIDE)))?;
            let restored = World::restore(erosion_spec(&values, seed)?, &bytes)?;
            assert_eq!(land_values(&restored, SIDE, HEIGHT)?, carved, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = erosion()?;
        let first = evaluate_model(&model, &Values::new(), 1, PAUSE)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, PAUSE)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, PAUSE)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = erosion()?;
        let chosen = Values::new().with("size", js::usize_to_f64(SIDE));
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, erosion_spec, &chosen, seed, RUN_TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }
}
