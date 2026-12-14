//! Procedural terrain that diggers lower: a height field generated from fractal noise, chunk by chunk, only where something writes, with every dug cell kept as an edit of the generated value.
//!
//! The height of a cell is a pure function of the cell and the seed ([`terrain_height`]), so the engine never stores it: a snapshot holds the seed and the cells whose height a digger changed. The size of a snapshot therefore grows with the number of edits and not with the size of the terrain.

use crate::cubic::{Axis, CubicLattice, Neighbourhood};
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, GeneratorSpec, KindSpec};
use crate::model::shared::count;
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::noise::{FractalOptions, fractal_noise};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::{CellId, Space};
use crate::world::{SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 16.0;
const SIZE_MAX: f64 = 128.0;
const SIZE_DEFAULT: f64 = 48.0;
const DIGGERS_MIN: f64 = 1.0;
const DIGGERS_MAX: f64 = 64.0;
const DIGGERS_DEFAULT: f64 = 8.0;
const DEPTH_MIN: f64 = 1.0;
const DEPTH_MAX: f64 = 16.0;
const DEPTH_DEFAULT: f64 = 2.0;
const RIDGE_DEFAULT: f64 = 0.5;
const SCALE_MIN: f64 = 2.0;
const SCALE_MAX: f64 = 32.0;
const SCALE_DEFAULT: f64 = 12.0;
const OCTAVES_MIN: f64 = 1.0;
const OCTAVES_MAX: f64 = 6.0;
const OCTAVES_DEFAULT: f64 = 4.0;
const BASELINE_TICKS: u64 = 120;
/// The height of the highest possible cell: noise lies in [0, 1) and is multiplied by this.
pub const AMPLITUDE: f64 = 24.0;
/// Heights are rounded to a multiple of 1/`HEIGHT_STEPS`, and a dig lowers by a multiple of 1/`DEPTH_STEPS`, both exact binary fractions, so heights and volumes add up without rounding.
const HEIGHT_STEPS: f64 = 64.0;
/// How many digs of the smallest depth make one unit of height.
const DEPTH_STEPS: f64 = 8.0;
/// The number of consecutive cells per sparse chunk page.
pub const CHUNK_SIZE: u64 = 64;
/// Separates the stream that places the diggers from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x7e44;

/// The kind every cell of the terrain belongs to.
pub const CELL: &str = "cell";
/// The kind of the diggers.
pub const DIGGER: &str = "digger";
/// The height of a cell, generated from noise and lowered by diggers.
pub const HEIGHT: &str = "height";
/// The volume a digger has dug so far.
pub const DUG: &str = "dug";

/// The height of a cell before any digger has touched it: fractal noise at the cell's centre scaled by `scale`, taking `octaves` layers, multiplied by [`AMPLITUDE`] and rounded to a multiple of 1/64.
///
/// It is pure: the same cell, space, seed and shape always give the same height, in any order of evaluation, which is what lets the engine evaluate untouched terrain purely on read and drop it from a snapshot.
///
/// # Errors
///
/// [`Error::InvalidArgument`] when `octaves` is zero; as [`Space::centre_of`] when the cell does not exist.
pub fn terrain_height(
    cell: CellId,
    space: &dyn Space,
    seed: u32,
    scale: f64,
    octaves: u32,
) -> Result<f64> {
    let point: Vec<f64> = space.centre_of(cell)?.into_iter().map(|axis| axis / scale).collect();
    let noise = fractal_noise(seed, &point, FractalOptions::new(octaves))?;
    let height = noise * AMPLITUDE;
    Ok(js::round(height * HEIGHT_STEPS) / HEIGHT_STEPS)
}

/// The terrain's shape, read from a model's values.
#[derive(Debug, Clone, Copy)]
struct Shape {
    size: usize,
    scale: f64,
    octaves: u32,
    depth: f64,
    ridge: f64,
}

impl Shape {
    fn from_values(values: &Values) -> Result<Self> {
        let octaves = count(values, "terrain-dig", "octaves")?;
        Ok(Self {
            size: count(values, "terrain-dig", "size")?,
            scale: values.number("scale")?,
            octaves: u32::try_from(octaves)
                .map_err(|_| Error::Range(format!("terrain-dig.octaves: {octaves} is too many")))?,
            depth: values.number("depth")? / DEPTH_STEPS,
            ridge: values.number("ridge")?,
        })
    }
}

fn world_spec(shape: Shape, seed: u32) -> Result<WorldSpec> {
    let side = js::usize_to_cell(shape.size)?;
    let space = Arc::new(CubicLattice::new(
        &[Axis::bounded(side), Axis::bounded(side)],
        Neighbourhood::Moore,
    )?);
    let Shape { scale, octaves, depth, ridge, .. } = shape;
    let height = FieldSpec::f64(0.0).generated(GeneratorSpec::new(
        seed,
        CHUNK_SIZE,
        move |cell, space, seed| terrain_height(cell, space, seed, scale, octaves),
    ));
    let dig = SystemSpec::sequential("dig", DIGGER, move |mote| {
        let cell = mote
            .cell()?
            .ok_or_else(|| Error::OutOfRange("a digger has left the terrain".to_owned()))?;
        let before = mote.read(CELL, cell, HEIGHT)?;
        let after = js::max(before - depth, 0.0);
        mote.write(CELL, cell, HEIGHT, after)?;
        let dug = mote.get(DUG)? + (before - after);
        mote.set(DUG, dug)?;
        let neighbours = mote.space().neighbours(cell)?;
        let mut target =
            neighbour_at(&neighbours, mote.rng().next_int(neighbour_count(&neighbours)?)?)?;
        if mote.rng().next_float() < ridge {
            let mut highest = f64::NEG_INFINITY;
            for &neighbour in &neighbours {
                let level = mote.read(CELL, neighbour, HEIGHT)?;
                if level > highest {
                    highest = level;
                    target = neighbour;
                }
            }
        }
        let centre = mote.space().centre_of(target)?;
        mote.move_to(&centre)
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored_sparse(CELL, CHUNK_SIZE).field(HEIGHT, height),
            KindSpec::free(DIGGER).field(DUG, FieldSpec::f64(0.0)),
        ],
        systems: vec![dig],
    })
}

fn neighbour_count(neighbours: &[CellId]) -> Result<u32> {
    u32::try_from(neighbours.len())
        .map_err(|_| Error::Range("a cell has too many neighbours".to_owned()))
}

fn neighbour_at(neighbours: &[CellId], pick: u32) -> Result<CellId> {
    usize::try_from(pick)
        .ok()
        .and_then(|index| neighbours.get(index))
        .copied()
        .ok_or_else(|| Error::OutOfRange("a neighbour pick is out of range".to_owned()))
}

/// The world of the terrain-digging model for `values` (`size`, `scale`, `octaves`, `depth`, `ridge`), with no diggers yet.
///
/// It is what [`World::restore`] rebuilds a saved run from; the diggers are placed by the model's build.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or not a whole count where one is required; [`Error::InvalidSpec`] when the size is zero.
pub fn terrain_dig_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    world_spec(Shape::from_values(values)?, seed)
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let shape = Shape::from_values(values)?;
    let spec = world_spec(shape, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    let cells = u32::try_from(space.cell_count())
        .map_err(|_| Error::Range("the terrain has too many cells".to_owned()))?;
    for _ in 0..count(values, "terrain-dig", "diggers")? {
        let cell = u64::from(scatter.next_int(cells)?);
        world.spawn(DIGGER, &SpawnInit::at(space.centre_of(cell)?))?;
    }
    let layers = vec![LayerSpec {
        kind: CELL.to_owned(),
        field: HEIGHT.to_owned(),
        label: "Height".to_owned(),
        palette: PaletteName::Terrain,
        range: LayerRange::Fixed([0.0, AMPLITUDE]),
    }];
    let measure_space = Arc::clone(&space);
    let agents = vec![AgentLayerSpec::field(
        DIGGER,
        "Diggers",
        DUG,
        PaletteName::Sequential,
        LayerRange::Auto,
    )];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| {
        let (mut volume, mut deepest, mut edits) = (0.0, 0.0, 0.0);
        for cell in 0..measure_space.cell_count() {
            let base =
                terrain_height(cell, measure_space.as_ref(), seed, shape.scale, shape.octaves)?;
            let lowered = base - world.read(CELL, cell, HEIGHT)?;
            volume += lowered;
            deepest = js::max(deepest, lowered);
            if lowered > 0.0 {
                edits += 1.0;
            }
        }
        Ok(Metrics::from([
            ("deepest".to_owned(), deepest),
            ("dug_volume".to_owned(), volume),
            ("edits".to_owned(), edits),
        ]))
    }))
}

/// The terrain-digging model.
///
/// Parameters: `size` (cells a side of the bounded terrain), `diggers`, `depth` (what one dig lowers a cell by, in eighths of a unit of height), `ridge` (the chance a digger moves to its highest neighbour rather than a random one), `scale` (cells per noise feature) and `octaves` (layers of noise). Metrics: `dug_volume` (height removed in all), `deepest` (the most removed from one cell) and `edits` (cells that differ from the generated terrain).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn terrain_dig() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "terrain-dig".to_owned(),
        title: "Terrain digging".to_owned(),
        summary: "Diggers lower procedurally generated terrain; the land is never stored, only the cells they dug, so the saved world stays as small as the digging.".to_owned(),
        category: ModelCategory::Showcase,
        parameters: ParameterSpace::new()
            .with("depth", ParameterSpec::integer(DEPTH_MIN, DEPTH_MAX).with_unit("eighths"))
            .with("diggers", ParameterSpec::integer(DIGGERS_MIN, DIGGERS_MAX))
            .with("octaves", ParameterSpec::integer(OCTAVES_MIN, OCTAVES_MAX))
            .with("ridge", ParameterSpec::real(0.0, 1.0))
            .with("scale", ParameterSpec::real(SCALE_MIN, SCALE_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new()
            .with("depth", DEPTH_DEFAULT)
            .with("diggers", DIGGERS_DEFAULT)
            .with("octaves", OCTAVES_DEFAULT)
            .with("ridge", RIDGE_DEFAULT)
            .with("scale", SCALE_DEFAULT)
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

    const SEEDS: u32 = 5;
    const SIZE: usize = 24;
    const TICKS: u64 = 60;
    const PAUSE: u64 = 25;
    /// Bytes a v3 snapshot spends on one edited cell: a 64-bit cell identifier and a double.
    const EDIT_BYTES: usize = 16;

    fn small(seed: u32) -> Result<ModelInstance> {
        let values = Values::new().with("size", 24.0).with("diggers", 6.0);
        instantiate(&terrain_dig()?, &values, seed)
    }

    fn base(instance: &ModelInstance, cell: CellId, seed: u32, shape: Shape) -> Result<f64> {
        terrain_height(cell, instance.space.as_ref(), seed, shape.scale, shape.octaves)
    }

    fn default_shape() -> Result<Shape> {
        Shape::from_values(&crate::model::resolve_values(
            &terrain_dig()?,
            &Values::new().with("size", 24.0),
        )?)
    }

    /// The cells every digger stood on at the start of a tick, which are the cells it dug that tick.
    fn digger_cells(instance: &ModelInstance) -> Result<Vec<CellId>> {
        let world = instance.world()?;
        let mut cells = Vec::new();
        for slot in 0..world.count(DIGGER)? {
            let position = world.position_of(DIGGER, slot)?;
            cells.extend(instance.space.cell_containing(&position)?);
        }
        Ok(cells)
    }

    #[test]
    fn realises_the_pure_generator_plus_exactly_the_dug_edits() -> TestResult {
        let shape = default_shape()?;
        let depth = shape.depth;
        for seed in seeds(SEEDS) {
            let mut instance = small(seed)?;
            let mut digs = vec![0.0; SIZE * SIZE];
            for _ in 0..TICKS {
                for cell in digger_cells(&instance)? {
                    let index = js::cell_to_usize(cell)?;
                    if let Some(total) = digs.get_mut(index) {
                        *total += 1.0;
                    }
                }
                instance.step()?;
            }
            let mut edited = 0;
            for (index, dug) in digs.iter().enumerate() {
                let cell = js::usize_to_cell(index)?;
                let generated = base(&instance, cell, seed, shape)?;
                let expected = js::max(generated - dug * depth, 0.0);
                assert!(
                    js::equal(instance.world()?.read(CELL, cell, HEIGHT)?, expected),
                    "seed {seed}, cell {cell}"
                );
                if *dug > 0.0 {
                    edited += 1;
                }
            }
            assert!(edited > 0, "seed {seed}: nothing was dug");
            assert!(edited < SIZE * SIZE, "seed {seed}: every cell was dug");
        }
        Ok(())
    }

    #[test]
    fn keeps_an_edit_across_a_snapshot_restore_and_the_untouched_land_generated() -> TestResult {
        let shape = default_shape()?;
        for seed in seeds(SEEDS) {
            let mut instance = small(seed)?;
            instance.run(TICKS)?;
            let bytes = instance.serialise()?;
            let values = crate::model::resolve_values(
                &terrain_dig()?,
                &Values::new().with("size", 24.0).with("diggers", 6.0),
            )?;
            let restored = World::restore(terrain_dig_spec(&values, seed)?, &bytes)?;
            let cells = instance.space.cell_count();
            for cell in 0..cells {
                assert!(
                    js::equal(
                        restored.read(CELL, cell, HEIGHT)?,
                        instance.world()?.read(CELL, cell, HEIGHT)?
                    ),
                    "seed {seed}, cell {cell}"
                );
            }
            let mut lowered = 0;
            for cell in 0..cells {
                if restored.read(CELL, cell, HEIGHT)? < base(&instance, cell, seed, shape)? {
                    lowered += 1;
                }
            }
            assert!(lowered > 0, "seed {seed}: no edit survived");
        }
        Ok(())
    }

    #[test]
    fn keeps_an_edit_when_other_chunks_are_realised_around_it() -> TestResult {
        let seed = 3;
        let shape = default_shape()?;
        let mut instance = small(seed)?;
        let target: CellId = 10;
        let generated = base(&instance, target, seed, shape)?;
        instance.world_mut()?.write(CELL, target, HEIGHT, generated - 1.0)?;
        assert_eq!(instance.world()?.materialised_chunk_count(CELL)?, 1);
        let bytes = instance.serialise()?;
        // Reading untouched cells evaluates purely without materialising chunks or altering snapshot bytes.
        for cell in (0..instance.space.cell_count()).rev() {
            let expected =
                if cell == target { generated - 1.0 } else { base(&instance, cell, seed, shape)? };
            assert!(
                js::equal(instance.world()?.read(CELL, cell, HEIGHT)?, expected),
                "cell {cell}"
            );
        }
        assert_eq!(instance.world()?.materialised_chunk_count(CELL)?, 1);
        assert_eq!(instance.serialise()?, bytes);
        let mut fresh = small(seed)?;
        fresh.load(&bytes)?;
        assert_eq!(fresh.world()?.materialised_chunk_count(CELL)?, 1);
        assert!(js::equal(fresh.world()?.read(CELL, target, HEIGHT)?, generated - 1.0));
        assert!(js::equal(
            fresh.world()?.read(CELL, target + 1, HEIGHT)?,
            base(&fresh, target + 1, seed, shape)?
        ));
        assert_eq!(fresh.world()?.materialised_chunk_count(CELL)?, 1);
        assert_eq!(fresh.serialise()?, bytes);
        Ok(())
    }

    /// The size of a snapshot of a world of the given side after reading every cell and writing `edits` cells by hand.
    fn snapshot_size(size: usize, edits: usize) -> Result<usize> {
        let values = Values::new().with("size", js::usize_to_f64(size)).with("diggers", 1.0);
        let mut instance = instantiate(&terrain_dig()?, &values, 1)?;
        let before_reads = instance.serialise()?;
        assert_eq!(instance.world()?.materialised_chunk_count(CELL)?, 0);
        for cell in 0..instance.space.cell_count() {
            instance.world()?.read(CELL, cell, HEIGHT)?;
        }
        assert_eq!(instance.world()?.materialised_chunk_count(CELL)?, 0);
        assert_eq!(instance.serialise()?, before_reads);
        for edit in 0..edits {
            let cell = js::usize_to_cell(edit * 3)?;
            let generated = instance.world()?.read(CELL, cell, HEIGHT)?;
            instance.world_mut()?.write(CELL, cell, HEIGHT, generated + 1.0)?;
        }
        Ok(instance.serialise()?.len())
    }

    #[test]
    fn stores_in_a_snapshot_the_edits_and_not_the_generated_terrain() -> TestResult {
        for size in [16, 40] {
            let untouched = snapshot_size(size, 0)?;
            for edits in [1, 7, 30] {
                assert_eq!(
                    snapshot_size(size, edits)? - untouched,
                    EDIT_BYTES * edits,
                    "size {size}"
                );
            }
        }
        // v3 snapshots store zero chunk realised bitmaps, so reading untouched cells across any world size adds zero bytes.
        assert_eq!(snapshot_size(40, 0)?, snapshot_size(16, 0)?);
        Ok(())
    }

    #[test]
    fn grows_a_snapshot_by_exactly_the_edited_cells_of_a_real_run() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = small(seed)?;
            let before = instance.serialise()?;
            assert_eq!(instance.world()?.materialised_chunk_count(CELL)?, 0);
            let _ = instance.metrics()?;
            assert_eq!(instance.world()?.materialised_chunk_count(CELL)?, 0);
            assert_eq!(instance.serialise()?, before);
            instance.run(TICKS)?;
            let after = instance.serialise()?;
            let chunks = instance.world()?.materialised_chunk_count(CELL)?;
            let edits = metric(&instance.metrics()?, "edits")?;
            assert_eq!(instance.world()?.materialised_chunk_count(CELL)?, chunks, "seed {seed}");
            assert_eq!(instance.serialise()?, after, "seed {seed}");
            assert!(edits > 0.0, "seed {seed}");
            assert!(
                js::equal(
                    js::usize_to_f64(after.len() - before.len()),
                    edits * js::usize_to_f64(EDIT_BYTES)
                ),
                "seed {seed}"
            );
        }
        Ok(())
    }

    #[test]
    fn totals_the_dug_volume_as_the_diggers_report_it() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = small(seed)?;
            assert!(js::equal(metric(&instance.metrics()?, "dug_volume")?, 0.0));
            assert!(js::equal(metric(&instance.metrics()?, "edits")?, 0.0));
            instance.run(TICKS)?;
            let metrics = instance.metrics()?;
            let carried = instance.world()?.total(DIGGER, DUG)?;
            assert!(js::equal(metric(&metrics, "dug_volume")?, carried), "seed {seed}");
            assert!(metric(&metrics, "deepest")? >= 0.25, "seed {seed}");
            assert!(metric(&metrics, "deepest")? <= carried, "seed {seed}");
            for cell in 0..instance.space.cell_count() {
                assert!(instance.world()?.read(CELL, cell, HEIGHT)? >= 0.0, "seed {seed}");
            }
        }
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = terrain_dig()?;
        let first = evaluate_model(&model, &Values::new(), 1, TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = terrain_dig()?;
        let chosen = Values::new().with("size", 24.0);
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, terrain_dig_spec, &chosen, seed, TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }
}
