//! Site percolation on a square lattice with open edges: each cell is occupied independently with a probability, and neighbouring occupied cells (sharing an edge) form clusters. Above a critical probability a cluster spans the lattice from top to bottom.

use crate::cubic::{Axis, CubicLattice, Neighbourhood};
use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{at, count, count_u64, plane};
use crate::model::{
    LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::{CellId, Space};
use crate::world::{World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 256.0;
const SIZE_DEFAULT: f64 = 48.0;
const OCCUPATION_DEFAULT: f64 = 0.68;
const BASELINE_TICKS: u64 = 0;
/// Separates the stream that occupies the cells from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x5c5c;

/// The kind every cell of the lattice belongs to.
pub const CELL: &str = "cell";
/// The cell's state: 1 occupied, 0 empty.
pub const OCCUPIED: &str = "occupied";

/// The statistics of the clusters of occupied cells of a lattice.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClusterStatistics {
    /// The number of clusters: maximal sets of occupied cells joined by neighbour links.
    pub clusters: usize,
    /// The size of the largest cluster as a share of all cells.
    pub largest_fraction: f64,
    /// Whether one cluster touches both the first and the last row.
    pub spans: bool,
}

/// Labels the clusters of occupied cells by breadth-first search over the neighbour relation and measures them.
///
/// `space` is a two-dimensional space whose second coordinate is the row, `is_occupied` says whether a cell is occupied and `rows` is the number of rows. A cluster spans when it has a cell in row 0 and one in the last row.
///
/// # Errors
///
/// [`crate::Error::OutOfRange`] when a cell reached is not in the space, which a consistent space never gives.
pub fn cluster_statistics(
    space: &dyn Space,
    is_occupied: &mut dyn FnMut(CellId) -> Result<bool>,
    rows: usize,
) -> Result<ClusterStatistics> {
    let cell_count = space.cell_count();
    let mut seen = vec![false; js::cell_to_usize(cell_count)?];
    let last_row = js::usize_to_f64(rows) - 1.0;
    let mut clusters = 0_usize;
    let mut largest = 0_usize;
    let mut spans = false;
    for start in 0..cell_count {
        let start_idx = js::cell_to_usize(start)?;
        if at(&seen, start_idx, "visited")? || !is_occupied(start)? {
            continue;
        }
        clusters += 1;
        if let Some(flag) = seen.get_mut(start_idx) {
            *flag = true;
        }
        let mut queue = vec![start];
        let mut touches_top = false;
        let mut touches_bottom = false;
        let mut next = 0;
        while let Some(&cell) = queue.get(next) {
            next += 1;
            let row = plane(&space.centre_of(cell)?)?.1;
            touches_top = touches_top || js::equal(row, 0.0);
            touches_bottom = touches_bottom || js::equal(row, last_row);
            for neighbour in space.neighbours(cell)? {
                let neighbour_idx = js::cell_to_usize(neighbour)?;
                if !at(&seen, neighbour_idx, "visited")? && is_occupied(neighbour)? {
                    if let Some(flag) = seen.get_mut(neighbour_idx) {
                        *flag = true;
                    }
                    queue.push(neighbour);
                }
            }
        }
        largest = largest.max(queue.len());
        spans = spans || (touches_top && touches_bottom);
    }
    Ok(ClusterStatistics {
        clusters,
        largest_fraction: js::usize_to_f64(largest) / js::u64_to_f64(cell_count),
        spans,
    })
}

/// The world of a percolation of `values["size"]` cells a side on a lattice with open edges: one kind of cell and no systems, since the state never changes after it is built.
///
/// It is what [`World::restore`] rebuilds a saved run from. The cells are occupied by the model's build, after the world exists.
///
/// # Errors
///
/// [`crate::Error::Range`] when `size` is missing or not a whole number of cells; [`crate::Error::InvalidSpec`] when it is zero.
pub fn percolation_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count_u64(values, "percolation", "size")?;
    let space = Arc::new(CubicLattice::new(
        &[Axis::bounded(size), Axis::bounded(size)],
        Neighbourhood::VonNeumann,
    )?);
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![KindSpec::anchored(CELL).field(OCCUPIED, FieldSpec::u8(0.0))],
        systems: vec![],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = percolation_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let occupation = values.number("occupation")?;
    let size = count(values, "percolation", "size")?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for cell in 0..space.cell_count() {
        let occupied = if scatter.next_float() < occupation { 1.0 } else { 0.0 };
        world.write(CELL, cell, OCCUPIED, occupied)?;
    }
    let cell_count = js::u64_to_f64(space.cell_count());
    let layers = vec![LayerSpec {
        kind: CELL.to_owned(),
        field: OCCUPIED.to_owned(),
        label: "Occupied".to_owned(),
        palette: PaletteName::Binary,
        range: LayerRange::Fixed([0.0, 1.0]),
    }];
    let measured = Arc::clone(&space);
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| {
        let statistics = cluster_statistics(
            measured.as_ref(),
            &mut |cell| Ok(js::equal(world.read(CELL, cell, OCCUPIED)?, 1.0)),
            size,
        )?;
        Ok(Metrics::from([
            ("clusters".to_owned(), js::usize_to_f64(statistics.clusters)),
            ("largestFraction".to_owned(), statistics.largest_fraction),
            ("occupiedFraction".to_owned(), world.total(CELL, OCCUPIED)? / cell_count),
            ("spans".to_owned(), if statistics.spans { 1.0 } else { 0.0 }),
        ]))
    }))
}

/// The percolation model.
///
/// Parameters: `occupation` (the chance each cell is occupied) and `size` (cells a side). Metrics: `clusters` (the number of clusters of occupied cells), `largestFraction` (the largest cluster's share of all cells), `occupiedFraction` and `spans` (1 when one cluster reaches from the first row to the last, else 0).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn percolation() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "percolation".to_owned(),
        title: "Percolation".to_owned(),
        summary: "Site percolation: cells are occupied at random and neighbouring occupied cells form clusters, which span the lattice from top to bottom above a critical occupation probability.".to_owned(),
        category: ModelCategory::Lattice,
        parameters: ParameterSpace::new()
            .with("occupation", ParameterSpec::real(0.0, 1.0))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new().with("occupation", OCCUPATION_DEFAULT).with("size", SIZE_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};

    const SIDE: usize = 8;
    const COLUMN: usize = 3;
    const BROKEN_ROW: usize = 4;
    const SEED: u32 = 1;
    const SEEDS: u32 = 20;
    const LARGE_SIDE: f64 = 40.0;
    /// Well below and well above the site threshold of the square lattice, about 0.5927.
    const SPARSE: f64 = 0.45;
    const DENSE: f64 = 0.75;
    const SPAN_LOW_BOUND: f64 = 0.1;
    const SPAN_HIGH_BOUND: f64 = 0.9;
    const FRACTION_TOLERANCE: f64 = 0.05;

    fn empty() -> Result<ModelInstance> {
        let values = Values::new().with("occupation", 0.0).with("size", js::usize_to_f64(SIDE));
        instantiate(&percolation()?, &values, SEED)
    }

    fn occupy(instance: &mut ModelInstance, cells: &[(usize, usize)]) -> Result<()> {
        for &(x, y) in cells {
            let cell = js::usize_to_cell(x + y * SIDE)?;
            instance.world_mut()?.write(CELL, cell, OCCUPIED, 1.0)?;
        }
        Ok(())
    }

    fn column() -> Vec<(usize, usize)> {
        (0..SIDE).map(|row| (COLUMN, row)).collect()
    }

    fn spanning_share(occupation: f64) -> Result<f64> {
        let model = percolation()?;
        let values = Values::new().with("occupation", occupation).with("size", LARGE_SIDE);
        let mut spanning = 0.0;
        for seed in seeds(SEEDS) {
            spanning += metric(&evaluate_model(&model, &values, seed, 0)?, "spans")?;
        }
        Ok(spanning / f64::from(SEEDS))
    }

    #[test]
    fn reports_a_full_column_as_one_spanning_cluster() -> TestResult {
        let mut instance = empty()?;
        occupy(&mut instance, &column())?;
        let metrics = instance.metrics()?;
        assert!(js::equal(metric(&metrics, "clusters")?, 1.0));
        assert!(js::equal(metric(&metrics, "spans")?, 1.0));
        assert!(js::equal(
            metric(&metrics, "largestFraction")?,
            js::usize_to_f64(SIDE) / js::usize_to_f64(SIDE * SIDE)
        ));
        Ok(())
    }

    #[test]
    fn splits_a_column_with_a_gap_into_two_clusters_that_no_longer_span() -> TestResult {
        let mut instance = empty()?;
        let broken: Vec<(usize, usize)> =
            column().into_iter().filter(|&(_, row)| row != BROKEN_ROW).collect();
        occupy(&mut instance, &broken)?;
        let metrics = instance.metrics()?;
        assert!(js::equal(metric(&metrics, "clusters")?, 2.0));
        assert!(js::equal(metric(&metrics, "spans")?, 0.0));
        Ok(())
    }

    #[test]
    fn joins_cells_only_across_an_edge_never_across_a_corner() -> TestResult {
        let mut instance = empty()?;
        occupy(&mut instance, &[(0, 0), (1, 1)])?;
        assert!(js::equal(metric(&instance.metrics()?, "clusters")?, 2.0));
        Ok(())
    }

    #[test]
    fn does_not_span_from_one_edge_alone() -> TestResult {
        let mut instance = empty()?;
        occupy(&mut instance, &[(0, 0), (1, 0), (2, 0)])?;
        let metrics = instance.metrics()?;
        assert!(js::equal(metric(&metrics, "clusters")?, 1.0));
        assert!(js::equal(metric(&metrics, "spans")?, 0.0));
        Ok(())
    }

    #[test]
    fn does_not_join_the_first_and_last_columns_across_the_open_edge() -> TestResult {
        let mut instance = empty()?;
        occupy(&mut instance, &[(0, 0), (SIDE - 1, 0)])?;
        assert!(js::equal(metric(&instance.metrics()?, "clusters")?, 2.0));
        Ok(())
    }

    #[test]
    fn spans_almost_never_well_below_the_threshold_and_almost_always_well_above_it() -> TestResult {
        assert!(spanning_share(SPARSE)? <= SPAN_LOW_BOUND);
        assert!(spanning_share(DENSE)? >= SPAN_HIGH_BOUND);
        Ok(())
    }

    #[test]
    fn occupies_about_the_chosen_share_of_cells_across_seeds() -> TestResult {
        let model = percolation()?;
        let values = Values::new().with("occupation", DENSE).with("size", LARGE_SIDE);
        let mut total = 0.0;
        for seed in seeds(SEEDS) {
            total += metric(&evaluate_model(&model, &values, seed, 0)?, "occupiedFraction")?;
        }
        let mean = total / f64::from(SEEDS);
        assert!((mean - DENSE).abs() < FRACTION_TOLERANCE, "mean {mean}");
        Ok(())
    }

    #[test]
    fn repeats_a_build_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = percolation()?;
        let first = evaluate_model(&model, &Values::new(), 1, 0)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, 0)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, 0)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = percolation()?;
        let chosen = Values::new().with("size", js::usize_to_f64(SIDE));
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, percolation_spec, &chosen, seed, 8, 1)?,
                "seed {seed}"
            );
        }
        Ok(())
    }
}
