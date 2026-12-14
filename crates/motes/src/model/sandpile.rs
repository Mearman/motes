//! The Bak-Tang-Wiesenfeld sandpile on a square pile.
//!
//! Grains are added one at a time, at random or at the centre, whenever the pile is stable. A cell holding four or more grains topples, giving one to each neighbour, and every unstable cell topples at once each tick. Grains that reach the ring of sink cells around the pile are lost to it, and grains are only ever moved, so every grain is accounted for exactly.
//!
//! A behaviour cannot create a conserved quantity, so the grains to be added are a reservoir held by one cell of the sink ring that no toppling reaches; adding a grain is a transfer from it.

use crate::cubic::{Axis, CubicLattice, Neighbourhood};
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::math::exact_power_of_two;
use crate::model::shared::count;
use crate::model::{
    LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::world::{SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 4.0;
const SIZE_MAX: f64 = 128.0;
const SIZE_DEFAULT: f64 = 24.0;
const BASELINE_TICKS: u64 = 2000;
const RESERVOIR_EXPONENT: i32 = 30;
const RANDOM: &str = "random";
const CENTRE: &str = "centre";
/// The grain is a whole number, the smallest amount a transfer can move.
const GRAIN: f64 = 1.0;

/// A cell holding at least this many grains topples, giving one to each of its four neighbours.
pub const TOPPLING_THRESHOLD: f64 = 4.0;
/// The cell that holds the grains yet to be added. It is a corner of the sink ring, which no toppling reaches.
pub const RESERVOIR_CELL: CellId = 0;
/// The kind every cell of the lattice belongs to.
pub const CELL: &str = "cell";
/// The grains a cell holds.
pub const GRAINS: &str = "grains";
/// Whether the cell toppled on the last tick: 1 or 0.
pub const TOPPLED: &str = "toppled";
/// How many times the cell has toppled.
pub const TOPPLINGS: &str = "topplings";

/// The grains the reservoir starts with: a power of two, so every balance stays an exact integer.
#[must_use]
pub fn reservoir_grains() -> f64 {
    exact_power_of_two(RESERVOIR_EXPONENT)
}

/// Whether a cell belongs to the pile rather than to the sink ring around it, for a lattice whose side is the pile's `size` plus the ring on both sides.
#[must_use]
pub fn is_pile_cell(cell: CellId, size: usize) -> bool {
    let Ok(size_u64) = u64::try_from(size) else {
        return false;
    };
    let width = size_u64 + 2;
    let x = cell % width;
    let y = cell / width;
    x >= 1 && x <= size_u64 && y >= 1 && y <= size_u64
}

/// The cell at a position of the pile, from 0 at its left and top edges; the lattice's sink ring adds one cell on every side. A position of -1 is the sink beside the pile.
#[must_use]
pub fn pile_cell(size: usize, x: usize, y: usize) -> CellId {
    let (Ok(sx), Ok(sy), Ok(ss)) = (u64::try_from(x), u64::try_from(y), u64::try_from(size)) else {
        return 0;
    };
    sx + 1 + (sy + 1) * (ss + 2)
}

fn size_of(values: &Values) -> Result<usize> {
    count(values, "sandpile", "size")
}

/// The world of a sandpile of `values["size"]` cells a side inside a ring of sink cells.
///
/// One system adds a grain to the pile whenever it is stable and another topples every unstable cell at once. /// It is what [`World::restore`] rebuilds a saved run from. The reservoir is filled by the model's build, after the world exists.
///
/// # Errors
///
/// [`Error::Range`] when `size` is missing or not a whole number of cells or `drive` is missing; [`Error::InvalidSpec`] when the size is zero.
pub fn sandpile_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = size_of(values)?;
    let at_centre = values.text("drive")? == CENTRE;
    let bound = u32::try_from(size)
        .map_err(|_| Error::Range(format!("sandpile.size: {size} is too large")))?;
    let ring_side = js::usize_to_cell(size + 2)?;
    let space = Arc::new(CubicLattice::new(
        &[Axis::bounded(ring_side), Axis::bounded(ring_side)],
        Neighbourhood::VonNeumann,
    )?);
    let cell_count = ring_side * ring_side;
    let middle = pile_cell(size, size / 2, size / 2);
    let drive = SystemSpec::synchronous("drive", CELL, move |mote| {
        if mote.slot() != RESERVOIR_CELL {
            return Ok(());
        }
        for cell in 0..cell_count {
            if is_pile_cell(cell, size) && mote.read(CELL, cell, GRAINS)? >= TOPPLING_THRESHOLD {
                return Ok(());
            }
        }
        let target = if at_centre {
            middle
        } else {
            let x = mote.rng().next_int(bound)?;
            let y = mote.rng().next_int(bound)?;
            let column =
                usize::try_from(x).map_err(|_| Error::Range(format!("{x} is not a cell")))?;
            let row = usize::try_from(y).map_err(|_| Error::Range(format!("{y} is not a cell")))?;
            pile_cell(size, column, row)
        };
        mote.transfer(GRAINS, RESERVOIR_CELL, target, GRAIN)
    });
    let topple = SystemSpec::synchronous("topple", CELL, move |mote| {
        let slot = mote.slot();
        let unstable = is_pile_cell(slot, size) && mote.get(GRAINS)? >= TOPPLING_THRESHOLD;
        mote.set(TOPPLED, if unstable { 1.0 } else { 0.0 })?;
        if !unstable {
            return Ok(());
        }
        let toppled = mote.get(TOPPLINGS)?;
        mote.set(TOPPLINGS, toppled + 1.0)?;
        for neighbour in mote.space().neighbours(slot)? {
            mote.transfer(GRAINS, slot, neighbour, GRAIN)?;
        }
        Ok(())
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL)
                .field(GRAINS, FieldSpec::f64(0.0).conserved(GRAIN))
                .field(TOPPLED, FieldSpec::u8(0.0))
                .field(TOPPLINGS, FieldSpec::i32(0.0)),
        ],
        systems: vec![drive, topple],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = sandpile_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let size = size_of(values)?;
    world.write(CELL, RESERVOIR_CELL, GRAINS, reservoir_grains())?;
    let layers = vec![LayerSpec {
        kind: CELL.to_owned(),
        field: GRAINS.to_owned(),
        label: "Grains".to_owned(),
        palette: PaletteName::Sequential,
        range: LayerRange::Fixed([0.0, TOPPLING_THRESHOLD]),
    }];
    let cell_count = space.cell_count();
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| {
        let mut pile = 0.0;
        let mut sunk = 0.0;
        for cell in 0..cell_count {
            let grains = world.read(CELL, cell, GRAINS)?;
            if is_pile_cell(cell, size) {
                pile += grains;
            } else if cell != RESERVOIR_CELL {
                sunk += grains;
            }
        }
        Ok(Metrics::from([
            ("avalanche".to_owned(), world.total(CELL, TOPPLED)?),
            ("grains".to_owned(), pile),
            ("lost".to_owned(), sunk),
            ("topplings".to_owned(), world.total(CELL, TOPPLINGS)?),
        ]))
    }))
}

/// The sandpile model.
///
/// Parameters: `drive` (`"random"` adds each grain to a random pile cell, `"centre"` to the middle one) and `size` (cells a side of the pile). Metrics: `avalanche` (cells that toppled on the last tick), `grains` (in the pile), `lost` (to the sink) and `topplings` (so far).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn sandpile() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "sandpile".to_owned(),
        title: "Sandpile".to_owned(),
        summary: "The Bak-Tang-Wiesenfeld sandpile: grains are added one at a time and a cell with four or more grains topples one to each neighbour, producing avalanches of every size.".to_owned(),
        category: ModelCategory::Lattice,
        parameters: ParameterSpace::new()
            .with("drive", ParameterSpec::choice([RANDOM, CENTRE]))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new().with("drive", RANDOM).with("size", SIZE_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};
    use crate::rng::Rng;

    const SEEDS: u32 = 5;
    const SIDE: usize = 7;
    const SMALL_SIDE: usize = 5;
    const MIDDLE: usize = 2;
    const RUN_TICKS: u64 = 300;
    const PAUSE: u64 = 120;
    const CRITICAL_SIDE: usize = 6;
    const CRITICAL_TICKS: u64 = 1000;
    const MAX_STABLE_HEIGHT: f64 = TOPPLING_THRESHOLD - 1.0;
    /// The most grains the abelian check places on one cell, and the cap on the steps of a relaxation.
    const MAX_PLACED: u32 = 7;
    const RELAX_CAP: usize = 100_000;
    const MIRROR_TICKS: u64 = 200;

    fn build_pile(size: usize, seed: u32, drive: &str) -> Result<ModelInstance> {
        let values = Values::new().with("drive", drive).with("size", js::usize_to_f64(size));
        instantiate(&sandpile()?, &values, seed)
    }

    fn height(instance: &ModelInstance, size: usize, x: usize, y: usize) -> Result<f64> {
        instance.world()?.read(CELL, pile_cell(size, x, y), GRAINS)
    }

    fn heights(instance: &ModelInstance, size: usize) -> Result<Vec<f64>> {
        (0..size * size).map(|index| height(instance, size, index % size, index / size)).collect()
    }

    /// Relaxes a pile one randomly chosen unstable cell at a time, the grains passing the edge being lost.
    fn relax_sequentially(start: &[f64], size: usize, seed: u32) -> Result<(Vec<f64>, Vec<f64>)> {
        let mut rng = Rng::new(seed);
        let mut grains = start.to_vec();
        let mut topplings = vec![0.0; start.len()];
        for _ in 0..RELAX_CAP {
            let unstable: Vec<usize> = grains
                .iter()
                .enumerate()
                .filter(|&(_, &count)| count >= TOPPLING_THRESHOLD)
                .map(|(index, _)| index)
                .collect();
            if unstable.is_empty() {
                break;
            }
            let pick = rng.next_int(
                u32::try_from(unstable.len())
                    .map_err(|_| Error::Range("too many unstable cells".to_owned()))?,
            )?;
            let chosen = unstable
                .get(usize::try_from(pick).map_err(|_| Error::Range("pick".to_owned()))?)
                .copied()
                .ok_or_else(|| Error::Range("no unstable cell".to_owned()))?;
            let (x, y) = (chosen % size, chosen / size);
            let mut lose = |index: usize, delta: f64| {
                if let Some(count) = grains.get_mut(index) {
                    *count += delta;
                }
            };
            lose(chosen, -TOPPLING_THRESHOLD);
            if x + 1 < size {
                lose(chosen + 1, 1.0);
            }
            if x > 0 {
                lose(chosen - 1, 1.0);
            }
            if y + 1 < size {
                lose(chosen + size, 1.0);
            }
            if y > 0 {
                lose(chosen - size, 1.0);
            }
            if let Some(count) = topplings.get_mut(chosen) {
                *count += 1.0;
            }
        }
        Ok((grains, topplings))
    }

    /// Places an unstable start on the model and ticks it until the pile is stable.
    fn relax_in_model(start: &[f64], size: usize, seed: u32) -> Result<(Vec<f64>, Vec<f64>)> {
        let mut instance = build_pile(size, seed, RANDOM)?;
        for (index, &count) in start.iter().enumerate() {
            instance.world_mut()?.write(
                CELL,
                pile_cell(size, index % size, index / size),
                GRAINS,
                count,
            )?;
        }
        for _ in 0..RELAX_CAP {
            if heights(&instance, size)?.iter().all(|&grains| grains < TOPPLING_THRESHOLD) {
                break;
            }
            instance.step()?;
        }
        let settled = heights(&instance, size)?;
        let mut topplings = Vec::new();
        for index in 0..size * size {
            let cell = pile_cell(size, index % size, index / size);
            topplings.push(instance.world()?.read(CELL, cell, TOPPLINGS)?);
        }
        Ok((settled, topplings))
    }

    #[test]
    fn gives_one_grain_to_each_neighbour_when_a_cell_holds_four() -> TestResult {
        let mut instance = build_pile(SMALL_SIDE, 1, RANDOM)?;
        instance.world_mut()?.write(CELL, pile_cell(SMALL_SIDE, MIDDLE, MIDDLE), GRAINS, 4.0)?;
        instance.step()?;
        assert!(js::equal(height(&instance, SMALL_SIDE, MIDDLE, MIDDLE)?, 0.0));
        let around = [
            height(&instance, SMALL_SIDE, MIDDLE + 1, MIDDLE)?,
            height(&instance, SMALL_SIDE, MIDDLE - 1, MIDDLE)?,
            height(&instance, SMALL_SIDE, MIDDLE, MIDDLE + 1)?,
            height(&instance, SMALL_SIDE, MIDDLE, MIDDLE - 1)?,
        ];
        assert_eq!(around, [1.0; 4]);
        let metrics = instance.metrics()?;
        assert!(js::equal(metric(&metrics, "avalanche")?, 1.0));
        assert!(js::equal(metric(&metrics, "lost")?, 0.0));
        assert!(js::equal(metric(&metrics, "topplings")?, 1.0));
        Ok(())
    }

    #[test]
    fn loses_the_grains_that_cross_the_edge_to_the_sink() -> TestResult {
        let mut instance = build_pile(SMALL_SIDE, 1, RANDOM)?;
        instance.world_mut()?.write(CELL, pile_cell(SMALL_SIDE, 0, 0), GRAINS, 4.0)?;
        instance.step()?;
        let metrics = instance.metrics()?;
        assert!(js::equal(metric(&metrics, "avalanche")?, 1.0));
        assert!(js::equal(metric(&metrics, "grains")?, 2.0));
        assert!(js::equal(metric(&metrics, "lost")?, 2.0));
        // The sink cells beside the corner hold the two lost grains.
        let corner = pile_cell(SMALL_SIDE, 0, 0);
        let offset = js::usize_to_cell(SMALL_SIDE + 2)?;
        let beside = instance.world()?.read(CELL, corner - 1, GRAINS)?
            + instance.world()?.read(CELL, corner - offset, GRAINS)?;
        assert!(js::equal(beside, 2.0));
        Ok(())
    }

    #[test]
    fn accounts_for_every_grain_exactly() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_pile(CRITICAL_SIDE, seed, RANDOM)?;
            instance.run(CRITICAL_TICKS)?;
            let metrics = instance.metrics()?;
            let added =
                reservoir_grains() - instance.world()?.read(CELL, RESERVOIR_CELL, GRAINS)?;
            assert!(
                js::equal(instance.world()?.total(CELL, GRAINS)?, reservoir_grains()),
                "seed {seed}"
            );
            assert!(
                js::equal(metric(&metrics, "grains")? + metric(&metrics, "lost")?, added),
                "seed {seed}"
            );
            assert!(added >= 1.0, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn adds_a_grain_per_tick_to_a_stable_pile_only() -> TestResult {
        let mut instance = build_pile(SMALL_SIDE, 1, CENTRE)?;
        instance.step()?;
        assert!(js::equal(height(&instance, SMALL_SIDE, MIDDLE, MIDDLE)?, 1.0));
        instance.world_mut()?.write(CELL, pile_cell(SMALL_SIDE, 0, 0), GRAINS, 4.0)?;
        let before = reservoir_grains() - instance.world()?.read(CELL, RESERVOIR_CELL, GRAINS)?;
        instance.step()?;
        let after = reservoir_grains() - instance.world()?.read(CELL, RESERVOIR_CELL, GRAINS)?;
        assert!(js::equal(before, after));
        Ok(())
    }

    #[test]
    fn settles_into_the_same_pile_and_topplings_whatever_the_order_of_toppling() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut placing = Rng::new(seed);
            let mut start = Vec::new();
            for _ in 0..SIDE * SIDE {
                start.push(f64::from(placing.next_int(MAX_PLACED + 1)?));
            }
            let model = relax_in_model(&start, SIDE, seed)?;
            for order in [seed, seed + SEEDS] {
                assert_eq!(relax_sequentially(&start, SIDE, order)?, model, "seed {seed}");
            }
            assert!(model.0.iter().all(|&count| count <= MAX_STABLE_HEIGHT), "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn builds_a_self_organised_pile_with_avalanches_of_many_sizes() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_pile(CRITICAL_SIDE, seed, RANDOM)?;
            let mut largest = 0.0_f64;
            let mut sizes = std::collections::BTreeSet::new();
            for _ in 0..CRITICAL_TICKS {
                instance.step()?;
                let avalanche = metric(&instance.metrics()?, "avalanche")?;
                largest = js::max(largest, avalanche);
                sizes.insert(js::to_int32(avalanche));
            }
            let mean = metric(&instance.metrics()?, "grains")?
                / js::usize_to_f64(CRITICAL_SIDE * CRITICAL_SIDE);
            assert!(largest > 1.0, "seed {seed}: largest avalanche {largest}");
            assert!(sizes.len() > 3, "seed {seed}: {} avalanche sizes", sizes.len());
            assert!(mean >= 1.5, "seed {seed}: mean height {mean}");
        }
        Ok(())
    }

    #[test]
    fn keeps_a_pile_fed_at_the_centre_symmetric_under_every_reflection() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_pile(SIDE, seed, CENTRE)?;
            instance.run(MIRROR_TICKS)?;
            let last = SIDE - 1;
            for index in 0..SIDE * SIDE {
                let (x, y) = (index % SIDE, index / SIDE);
                let grains = height(&instance, SIDE, x, y)?;
                assert!(js::equal(grains, height(&instance, SIDE, last - x, y)?), "seed {seed}");
                assert!(js::equal(grains, height(&instance, SIDE, x, last - y)?), "seed {seed}");
                assert!(js::equal(grains, height(&instance, SIDE, y, x)?), "seed {seed}");
            }
        }
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = sandpile()?;
        let first = evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, RUN_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = sandpile()?;
        let chosen = Values::new().with("size", js::usize_to_f64(CRITICAL_SIDE));
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, sandpile_spec, &chosen, seed, RUN_TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }
}
