//! Droplets: water as free motes falling over terrain, settling into cells as depth and spilling out again when a cell is overfull.
//!
//! The terrain is that of [`rain_flow`](super::rain_flow). Rain is a stream of droplets, each a free mote carrying one fixed volume that rolls to the lowest of its neighbours while that is lower than where it is, and settles into its cell as depth when none is. A cell holding more than its capacity releases a droplet that splashes out to the lowest neighbour, whatever its height, and carries on from there, so a pool that is full overflows its rim. A droplet leaving the land settles in the ring and has drained.
//!
//! The depths are conserved, so a droplet is not water itself but a claim on it: the rain still to fall waits in a reservoir ledger, the water in flight is held by an atmosphere ledger at another corner of the ring, and a droplet being made, landing or splashing moves that volume by transfer. The reservoir, the atmosphere, the land and the drain therefore add up to what the reservoir started with exactly, and the atmosphere always holds the volume of the droplets in flight.

use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::count;
use crate::model::terrain::{
    CELL, DEPTH, HEIGHT, WET_DEPTH, corner, depth_field, height_field, is_land, land_values,
    ledger, reservoir_water, ring_space,
};
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::world::{SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 64.0;
const SIZE_DEFAULT: f64 = 24.0;
const RAIN_DEFAULT: f64 = 0.04;
const RELIEF_MAX: f64 = 32.0;
const RELIEF_DEFAULT: f64 = 6.0;
const CAPACITY_MIN: f64 = 0.25;
const CAPACITY_MAX: f64 = 4.0;
const CAPACITY_DEFAULT: f64 = 1.0;
const BASELINE_TICKS: u64 = 300;

/// The kind of the free motes that fall.
pub const DROP: &str = "drop";
/// Whether a droplet has come to rest: 1 or 0.
pub const SETTLED: &str = "settled";
/// Whether a droplet has just been released by an overfull cell and moves to its lowest neighbour whatever its height: 1 or 0.
pub const SPLASH: &str = "splash";
/// The volume of water one droplet stands for: a power of two.
pub const DROP_VOLUME: f64 = 0.25;
/// The corner of the ring that holds the volume of the droplets in flight: the top right.
#[must_use]
pub fn atmosphere_cell(size: usize) -> CellId {
    corner(size, 1)
}

/// The level of the water surface of a cell, or negative infinity for the ring, which swallows anything that reaches it.
fn surface(pass: &crate::world::Pass<'_>, cell: CellId, size: usize) -> Result<f64> {
    if is_land(cell, size) {
        Ok(pass.read(CELL, cell, HEIGHT)? + pass.read(CELL, cell, DEPTH)?)
    } else {
        Ok(f64::NEG_INFINITY)
    }
}

/// The world of droplets falling on a land of `values["size"]` cells a side with the terrain of `seed`.
///
/// It is what [`World::restore`] rebuilds a saved run from. The reservoir is filled by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when `size`, `rain`, `relief` or `capacity` is missing or malformed; [`Error::InvalidSpec`] when the size is zero.
pub fn droplets_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "droplets", "size")?;
    let rain = values.number("rain")?;
    let relief = values.number("relief")?;
    let capacity = values.number("capacity")?;
    let atmosphere = atmosphere_cell(size);
    let shower = SystemSpec::sequential("rain", CELL, move |mote| {
        let slot = mote.slot();
        if is_land(slot, size) && mote.rng().next_float() < rain {
            let centre = mote.space().centre_of(slot)?;
            mote.spawn(DROP, SpawnInit::at(centre))?;
            mote.transfer(DEPTH, 0, atmosphere, DROP_VOLUME)?;
        }
        Ok(())
    });
    let fall = SystemSpec::sequential("fall", DROP, move |mote| {
        let cell = mote
            .cell()?
            .ok_or_else(|| Error::OutOfRange("a droplet has left the lattice".to_owned()))?;
        if !is_land(cell, size) {
            return mote.set(SETTLED, 1.0);
        }
        let splash = mote.get(SPLASH)? > 0.0;
        let mut lowest = if splash { f64::INFINITY } else { surface(mote, cell, size)? };
        let mut target = None;
        for neighbour in mote.space().neighbours(cell)? {
            let level = surface(mote, neighbour, size)?;
            if level < lowest {
                lowest = level;
                target = Some(neighbour);
            }
        }
        match target {
            Some(next) => {
                mote.set(SPLASH, 0.0)?;
                let centre = mote.space().centre_of(next)?;
                mote.move_to(&centre)
            }
            None => mote.set(SETTLED, 1.0),
        }
    });
    let absorb = SystemSpec::sequential("absorb", CELL, move |mote| {
        let slot = mote.slot();
        let mut landed = 0.0;
        for drop in mote.occupants(DROP, slot)? {
            if mote.read(DROP, drop, SETTLED)? > 0.0 {
                mote.kill_mote(DROP, drop)?;
                landed += DROP_VOLUME;
            }
        }
        if landed > 0.0 {
            mote.transfer(DEPTH, atmosphere, slot, landed)?;
        }
        if is_land(slot, size) && mote.get(DEPTH)? > capacity {
            let centre = mote.space().centre_of(slot)?;
            mote.transfer(DEPTH, slot, atmosphere, DROP_VOLUME)?;
            mote.spawn(DROP, SpawnInit::at(centre).with(SPLASH, 1.0))?;
        }
        Ok(())
    });
    Ok(WorldSpec {
        space: ring_space(size)?,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL)
                .field(HEIGHT, height_field(size, relief, seed))
                .field(DEPTH, depth_field()),
            KindSpec::free(DROP)
                .field(SETTLED, FieldSpec::u8(0.0))
                .field(SPLASH, FieldSpec::u8(0.0)),
        ],
        systems: vec![shower, fall, absorb],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = droplets_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let size = count(values, "droplets", "size")?;
    let capacity = values.number("capacity")?;
    let mut world = World::new(spec)?;
    world.write(CELL, 0, DEPTH, reservoir_water())?;
    let layers = vec![
        LayerSpec {
            kind: CELL.to_owned(),
            field: DEPTH.to_owned(),
            label: "Settled water".to_owned(),
            palette: PaletteName::Water,
            range: LayerRange::Fixed([0.0, capacity]),
        },
        LayerSpec {
            kind: CELL.to_owned(),
            field: HEIGHT.to_owned(),
            label: "Terrain".to_owned(),
            palette: PaletteName::Terrain,
            range: LayerRange::Auto,
        },
    ];
    let agents = vec![AgentLayerSpec::field(
        DROP,
        "Droplets",
        SETTLED,
        PaletteName::Categorical,
        LayerRange::Fixed([0.0, 1.0]),
    )];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| measure(world, size)))
}

/// The water by account and how it lies on the land.
fn measure(world: &World, size: usize) -> Result<Metrics> {
    let water = ledger(world, size)?;
    let airborne = world.read(CELL, atmosphere_cell(size), DEPTH)?;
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
    let mut ranked = heights.clone();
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
        ("airborne".to_owned(), airborne),
        ("deepest".to_owned(), deepest),
        ("drained".to_owned(), water.drained),
        ("droplets".to_owned(), js::u64_to_f64(world.count(DROP)?)),
        ("lowlandShare".to_owned(), share),
        ("rained".to_owned(), reservoir_water() - water.reservoir),
        ("stored".to_owned(), water.stored),
        ("wetShare".to_owned(), wet / js::usize_to_f64(depths.len())),
    ]))
}

/// The droplets model.
///
/// Parameters: `capacity` (the depth above which a cell releases a droplet), `rain` (the chance each land cell makes a droplet each tick), `relief` (the height of the terrain; 0 is a flat plane) and `size` (land cells a side). Metrics: `airborne` (water in flight), `deepest` (the greatest depth on a land cell), `drained` (water that has left over the edge), `droplets` (in flight), `lowlandShare` (the share of the settled water on the lower half of the terrain), `rained` (all the rain that has been made), `stored` (settled water on the land) and `wetShare` (the share of land cells with standing water).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn droplets() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "droplets".to_owned(),
        title: "Droplets".to_owned(),
        summary: "Rain as free droplets that roll downhill over generated terrain, settle into cells as depth and splash out again when a cell is overfull, with every drop of water accounted for exactly.".to_owned(),
        category: ModelCategory::Fluids,
        parameters: ParameterSpace::new()
            .with("capacity", ParameterSpec::real(CAPACITY_MIN, CAPACITY_MAX))
            .with("rain", ParameterSpec::real(0.0, 1.0))
            .with("relief", ParameterSpec::real(0.0, RELIEF_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new()
            .with("capacity", CAPACITY_DEFAULT)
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

    fn build_with(extra: &[(&str, f64)], seed: u32) -> Result<ModelInstance> {
        let mut values = Values::new().with("size", js::usize_to_f64(SIDE));
        for (name, value) in extra {
            values.insert(*name, *value);
        }
        instantiate(&droplets()?, &values, seed)
    }

    #[test]
    fn accounts_for_every_drop_of_water_exactly() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[], seed)?;
            instance.run(RUN_TICKS)?;
            let metrics = instance.metrics()?;
            assert!(metric(&metrics, "rained")? > 0.0, "seed {seed}");
            assert!(
                js::equal(instance.world()?.total(CELL, DEPTH)?, reservoir_water()),
                "seed {seed}"
            );
            let held = metric(&metrics, "stored")?
                + metric(&metrics, "drained")?
                + metric(&metrics, "airborne")?;
            assert!(js::equal(held, metric(&metrics, "rained")?), "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn holds_in_the_atmosphere_exactly_the_volume_of_the_droplets_in_flight() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[], seed)?;
            for _ in 0..RUN_TICKS {
                instance.step()?;
                let metrics = instance.metrics()?;
                let flying = metric(&metrics, "droplets")? * DROP_VOLUME;
                assert!(js::equal(metric(&metrics, "airborne")?, flying), "seed {seed}");
            }
        }
        Ok(())
    }

    #[test]
    fn rolls_each_droplet_to_its_lowest_lower_neighbour_or_settles_it_in_a_pit() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[("rain", 0.0)], seed)?;
            let mut heights = Vec::new();
            for cell in 0..instance.space.cell_count() {
                heights.push(instance.world()?.read(CELL, cell, HEIGHT)?);
            }
            let inner: Vec<CellId> = (1..SIDE - 1)
                .flat_map(|y| (1..SIDE - 1).map(move |x| land_cell(SIDE, x, y)))
                .collect();
            let mut ids = Vec::new();
            for &cell in &inner {
                let centre = instance.space.centre_of(cell)?;
                ids.push(instance.world_mut()?.spawn(DROP, &SpawnInit::at(centre))?);
            }
            let funded = js::usize_to_f64(inner.len()) * DROP_VOLUME;
            instance.world_mut()?.write(CELL, atmosphere_cell(SIDE), DEPTH, funded)?;
            instance.step()?;
            let (mut rolled, mut pooled) = (0, 0);
            for (&cell, &id) in inner.iter().zip(&ids) {
                let own = level(&heights, cell)?;
                let mut lowest = own;
                let mut expected = None;
                for neighbour in instance.space.neighbours(cell)? {
                    if level(&heights, neighbour)? < lowest {
                        lowest = level(&heights, neighbour)?;
                        expected = Some(neighbour);
                    }
                }
                match (expected, instance.world()?.slot_of(DROP, id)?) {
                    (Some(next), Some(slot)) => {
                        let now = instance.world()?.position_of(DROP, slot)?;
                        assert_eq!(
                            instance.space.cell_containing(&now)?,
                            Some(next),
                            "seed {seed}"
                        );
                        rolled += 1;
                    }
                    (None, None) => {
                        let depth = instance.world()?.read(CELL, cell, DEPTH)?;
                        assert!(depth >= DROP_VOLUME, "seed {seed} cell {cell}");
                        pooled += 1;
                    }
                    _ => rule_broken(seed, cell)?,
                }
            }
            assert!(rolled > 0 && pooled > 0, "seed {seed}: rolled {rolled} pooled {pooled}");
        }
        Ok(())
    }

    fn level(heights: &[f64], cell: CellId) -> Result<f64> {
        let index = js::cell_to_usize(cell)?;
        heights.get(index).copied().ok_or_else(|| Error::OutOfRange(format!("no cell {cell}")))
    }

    fn rule_broken(seed: u32, cell: CellId) -> Result<()> {
        Err(Error::Range(format!("seed {seed} cell {cell}: a droplet did not follow the rule")))
    }

    #[test]
    fn splashes_a_droplet_out_of_an_overfull_cell_to_a_neighbour() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[("rain", 0.0), ("capacity", CAPACITY_MIN)], seed)?;
            let origin = land_cell(SIDE, SIDE / 2, SIDE / 2);
            instance.world_mut()?.write(CELL, origin, DEPTH, 2.0)?;
            instance.run(2)?;
            assert_eq!(instance.world()?.count(DROP)?, 2, "seed {seed}");
            let around = instance.space.neighbours(origin)?;
            let mut away = 0;
            for slot in 0..2 {
                let position = instance.world()?.position_of(DROP, slot)?;
                let cell = instance.space.cell_containing(&position)?;
                if cell.is_some_and(|cell| around.contains(&cell)) {
                    away += 1;
                }
            }
            // The second droplet has just been released and is still where it was made.
            assert_eq!(away, 1, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn gathers_the_water_in_the_low_ground() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(&[], seed)?;
            instance.run(RUN_TICKS)?;
            assert!(metric(&instance.metrics()?, "lowlandShare")? > LOWLAND_FLOOR, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = droplets()?;
        let first = evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, RUN_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = droplets()?;
        let chosen = Values::new().with("size", js::usize_to_f64(SIDE));
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, droplets_spec, &chosen, seed, RUN_TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }

    /// Droplets settle in pits, so less of the water reaches the low ground than in the field model. Over seeds 1 to 40 on the 12-cell land at least 0.52 of the settled water lay on the lower half of the terrain, above the half an even spread would give; the floor is that half.
    const LOWLAND_FLOOR: f64 = 0.5;
}
