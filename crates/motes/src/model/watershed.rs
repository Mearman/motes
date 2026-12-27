//! The drainage divides of a terrain: every land cell is labelled by the basin it drains to.
//!
//! A cell drains to its lowest neighbour when that is lower than itself, so following the drainage from any cell reaches either a cell with no lower neighbour, a pit that holds a basin of its own, or the ring around the land, the sea. Ties go to the lowest-numbered neighbour, so the drainage never loops. Each tick a cell takes the label of the cell it drains to, so labels spread up the drainage from the pits and the sea and are settled once every cell agrees with the one below it. The same terrain carries rain and the flow of [`rain_flow`](super::rain_flow), but labels follow the terrain alone: rain fills the basins without moving a divide.

use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::count;
use crate::model::terrain::{
    CELL, DEPTH, HEIGHT, depth_field, flow_system, height_field, is_land, ledger, rain_system,
    reservoir_water, ring_space, water_depth_range,
};
use crate::model::{
    LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::world::{SystemSpec, World, WorldSpec};
use std::collections::BTreeMap;
use std::sync::Arc;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 64.0;
const SIZE_DEFAULT: f64 = 24.0;
const RAIN_MAX: f64 = 0.125;
const RAIN_DEFAULT: f64 = 0.002;
const RELIEF_MAX: f64 = 32.0;
const RELIEF_DEFAULT: f64 = 6.0;
const SPREAD: f64 = 0.25;
const BASELINE_TICKS: u64 = 300;

/// The neighbour a cell drains to, or the cell itself when it has none.
pub const DOWN: &str = "down";
/// The basin a cell drains to: the cell number of its pit, or [`SEA`].
pub const OUTLET: &str = "outlet";
/// The label of the sea: every cell of the ring, and every land cell that drains off the land.
pub const SEA: CellId = 0;

/// The world of a watershed of `values["size"]` land cells a side with the terrain of `seed`.
///
/// It is what [`World::restore`] rebuilds a saved run from. The reservoir is filled by the model's build, after the world exists.
///
/// # Errors
///
/// [`crate::Error::Range`] when `size`, `rain` or `relief` is missing or malformed; [`crate::Error::InvalidSpec`] when the size is zero.
pub fn watershed_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "watershed", "size")?;
    let rain = values.number("rain")?;
    let relief = values.number("relief")?;
    let route = SystemSpec::synchronous("route", CELL, move |mote| {
        let slot = mote.slot();
        if !is_land(slot, size) {
            mote.set(DOWN, js::u64_to_f64(slot))?;
            return mote.set(OUTLET, js::u64_to_f64(SEA));
        }
        let mut lowest = mote.get(HEIGHT)?;
        let mut target = slot;
        for neighbour in mote.space().neighbours(slot)? {
            if !is_land(neighbour, size) {
                target = neighbour;
                break;
            }
            let height = mote.read(CELL, neighbour, HEIGHT)?;
            if height < lowest {
                lowest = height;
                target = neighbour;
            }
        }
        mote.set(DOWN, js::u64_to_f64(target))?;
        let outlet = if target == slot {
            slot
        } else if is_land(target, size) {
            label_of(mote.read(CELL, target, OUTLET)?)?
        } else {
            SEA
        };
        mote.set(OUTLET, js::u64_to_f64(outlet))
    });
    Ok(WorldSpec {
        space: ring_space(size)?,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL)
                .field(HEIGHT, height_field(size, relief, seed))
                .field(DEPTH, depth_field())
                .field(DOWN, FieldSpec::i32(0.0))
                .field(OUTLET, FieldSpec::i32(0.0)),
        ],
        systems: vec![rain_system(size, rain), flow_system(size, SPREAD), route],
    })
}

/// The cell number a stored label or drainage target holds.
fn label_of(value: f64) -> Result<CellId> {
    js::exact_u64(value).ok_or_else(|| Error::OutOfRange(format!("{value} is not a cell number")))
}

/// Every cell's drainage target and label, in cell order.
fn drainage(world: &World, cells: CellId) -> Result<Vec<(CellId, CellId)>> {
    let cap = js::cell_to_usize(cells)?;
    let mut found = Vec::with_capacity(cap);
    for cell in 0..cells {
        found.push((
            label_of(world.read(CELL, cell, DOWN)?)?,
            label_of(world.read(CELL, cell, OUTLET)?)?,
        ));
    }
    Ok(found)
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = watershed_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let size = count(values, "watershed", "size")?;
    let relief = values.number("relief")?;
    let mut world = World::new(spec)?;
    world.write(CELL, 0, DEPTH, reservoir_water())?;
    let layers = vec![
        LayerSpec {
            kind: CELL.to_owned(),
            field: OUTLET.to_owned(),
            label: "Basin".to_owned(),
            palette: PaletteName::Categorical,
            range: LayerRange::Auto,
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
            field: DEPTH.to_owned(),
            label: "Water depth".to_owned(),
            palette: PaletteName::Water,
            range: water_depth_range(relief),
        },
    ];
    let cells = space.cell_count();
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| {
        measure(world, size, cells)
    }))
}

/// The basins found so far, how big the largest is, how many cells lie on a divide and how many labels are still unsettled.
fn measure(world: &World, size: usize, cells: CellId) -> Result<Metrics> {
    let found = drainage(world, cells)?;
    let width = size + 2;
    let mut sizes: BTreeMap<CellId, usize> = BTreeMap::new();
    let mut unsettled = 0.0;
    let mut divide = 0.0;
    for (cell_idx, &(down, label)) in found.iter().enumerate() {
        let cell = js::usize_to_cell(cell_idx)?;
        if !is_land(cell, size) {
            continue;
        }
        *sizes.entry(label).or_insert(0) += 1;
        let below = if down == cell {
            cell
        } else if is_land(down, size) {
            let down_idx = js::cell_to_usize(down)?;
            found.get(down_idx).map_or(SEA, |&(_, label)| label)
        } else {
            SEA
        };
        if below != label {
            unsettled += 1.0;
        }
        let across =
            [cell_idx - 1, cell_idx + 1, cell_idx - width, cell_idx + width].iter().any(|&other| {
                let Ok(other_cell) = js::usize_to_cell(other) else {
                    return false;
                };
                is_land(other_cell, size)
                    && found.get(other).is_some_and(|&(_, other)| other != label)
            });
        if across {
            divide += 1.0;
        }
    }
    let land = js::usize_to_f64(size * size);
    let largest = sizes.values().copied().max().map_or(0.0, js::usize_to_f64);
    let sea = sizes.get(&SEA).copied().map_or(0.0, js::usize_to_f64);
    let water = ledger(world, size)?;
    Ok(Metrics::from([
        ("basins".to_owned(), js::usize_to_f64(sizes.len())),
        ("divideShare".to_owned(), divide / land),
        ("drained".to_owned(), water.drained),
        ("largestShare".to_owned(), largest / land),
        ("seaShare".to_owned(), sea / land),
        ("stored".to_owned(), water.stored),
        ("unsettled".to_owned(), unsettled),
    ]))
}

/// The watershed model.
///
/// Parameters: `rain` (depth of rain on every land cell each tick), `relief` (the height of the terrain; 0 is a flat plane) and `size` (land cells a side). Metrics: `basins` (distinct drainage basins of the land, the sea counted as one), `divideShare` (the share of land cells with a neighbour in another basin), `drained` (rain that has left over the edge), `largestShare` (the share of the land in the biggest basin), `seaShare` (the share of the land draining off its edge), `stored` (water on the land) and `unsettled` (land cells whose label does not yet match the cell they drain to).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn watershed() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "watershed".to_owned(),
        title: "Watershed".to_owned(),
        summary: "Every cell of a generated terrain is labelled by the basin it drains to, showing the drainage divides, while rain pools in the basins without moving them.".to_owned(),
        category: ModelCategory::Fluids,
        parameters: ParameterSpace::new()
            .with("rain", ParameterSpec::real(0.0, RAIN_MAX))
            .with("relief", ParameterSpec::real(0.0, RELIEF_MAX))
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
    use crate::model::terrain::{land_cell, land_values};
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};

    const SEEDS: u32 = 5;
    const SIDE: usize = 12;
    /// Over seeds 1 to 40 on the 12-cell land every label had settled within this many ticks, the longest drainage path being far shorter than the land has cells.
    const SETTLE_TICKS: u64 = 100;
    const PAUSE: u64 = 40;
    const WET: f64 = 0.05;

    fn build_with(rain: f64, relief: f64, seed: u32) -> Result<ModelInstance> {
        let values = Values::new()
            .with("rain", rain)
            .with("relief", relief)
            .with("size", js::usize_to_f64(SIDE));
        instantiate(&watershed()?, &values, seed)
    }

    fn labels(instance: &ModelInstance) -> Result<Vec<f64>> {
        land_values(instance.world()?, SIDE, OUTLET)
    }

    /// The basin of every land cell found from the terrain alone, by following the lowest lower neighbour (a ring neighbour counts as lowest) down to a pit or the sea.
    fn reference_labels(instance: &ModelInstance) -> Result<Vec<CellId>> {
        let world = instance.world()?;
        let mut heights = Vec::new();
        for cell in 0..instance.space.cell_count() {
            heights.push(world.read(CELL, cell, HEIGHT)?);
        }
        let descend = |cell: CellId| -> Result<CellId> {
            let cell_idx = js::cell_to_usize(cell)?;
            let mut lowest =
                *heights.get(cell_idx).ok_or_else(|| Error::OutOfRange("cell".to_owned()))?;
            let mut target = cell;
            for neighbour in instance.space.neighbours(cell)? {
                if !is_land(neighbour, SIDE) {
                    return Ok(neighbour);
                }
                let neighbour_idx = js::cell_to_usize(neighbour)?;
                let height = *heights
                    .get(neighbour_idx)
                    .ok_or_else(|| Error::OutOfRange("neighbour".to_owned()))?;
                if height < lowest {
                    lowest = height;
                    target = neighbour;
                }
            }
            Ok(target)
        };
        let mut found = Vec::new();
        for y in 0..SIDE {
            for x in 0..SIDE {
                let mut cell = land_cell(SIDE, x, y);
                loop {
                    let next = descend(cell)?;
                    if next == cell {
                        found.push(cell);
                        break;
                    }
                    if !is_land(next, SIDE) {
                        found.push(SEA);
                        break;
                    }
                    cell = next;
                }
            }
        }
        Ok(found)
    }

    #[test]
    fn labels_every_cell_by_the_pit_or_the_sea_it_drains_to() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(0.0, RELIEF_DEFAULT, seed)?;
            instance.run(SETTLE_TICKS)?;
            assert!(js::equal(metric(&instance.metrics()?, "unsettled")?, 0.0), "seed {seed}");
            let found: Vec<CellId> =
                labels(&instance)?.into_iter().map(label_of).collect::<Result<_>>()?;
            assert_eq!(found, reference_labels(&instance)?, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn keeps_the_basins_when_rain_is_added() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut dry = build_with(0.0, RELIEF_DEFAULT, seed)?;
            let mut wet = build_with(0.05, RELIEF_DEFAULT, seed)?;
            dry.run(SETTLE_TICKS)?;
            wet.run(SETTLE_TICKS)?;
            assert!(metric(&wet.metrics()?, "stored")? > WET, "seed {seed}");
            assert_eq!(labels(&dry)?, labels(&wet)?, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn finds_several_basins_and_a_divide_between_them() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(0.0, RELIEF_DEFAULT, seed)?;
            instance.run(SETTLE_TICKS)?;
            let metrics = instance.metrics()?;
            assert!(metric(&metrics, "basins")? >= BASINS_FLOOR, "seed {seed}");
            let largest = metric(&metrics, "largestShare")?;
            assert!(largest > 0.0 && largest < 1.0, "seed {seed}");
            let divide = metric(&metrics, "divideShare")?;
            assert!(divide > 0.0 && divide < 1.0, "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn makes_a_pit_of_every_cell_of_a_flat_plane_that_does_not_touch_the_edge() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(0.0, 0.0, seed)?;
            instance.run(SETTLE_TICKS)?;
            let metrics = instance.metrics()?;
            // The inner cells are pits of their own and the cells beside the ring drain to the sea.
            let inner = (SIDE - 2) * (SIDE - 2);
            assert!(
                js::equal(metric(&metrics, "basins")?, js::usize_to_f64(inner + 1)),
                "seed {seed}"
            );
            let sea = js::usize_to_f64(SIDE * SIDE - inner) / js::usize_to_f64(SIDE * SIDE);
            assert!(js::equal(metric(&metrics, "seaShare")?, sea), "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = watershed()?;
        let first = evaluate_model(&model, &Values::new(), 1, SETTLE_TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, SETTLE_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, SETTLE_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = watershed()?;
        let chosen = Values::new().with("size", js::usize_to_f64(SIDE));
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, watershed_spec, &chosen, seed, SETTLE_TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }

    /// Over seeds 1 to 40 on the 12-cell land there were at least six basins, the sea counted; the floor is lower so a smaller number still shows the terrain has several.
    const BASINS_FLOOR: f64 = 4.0;
}
