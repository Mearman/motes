//! A life-like cellular automaton on a three-dimensional torus with a Bays-style rule.
//!
//! A living cell survives when its count of living neighbours (the 26 cells sharing a face, edge or corner) lies in a survival range, and a dead cell is born when the count lies in a birth range. Every cell reads the state from the start of the tick.
//!
//! The engine, [`bays_spec`], is written once for any number of dimensions: [`crate::model::life_4d`] runs the same code on a four-dimensional torus, and the tests run it on a plane against Conway's rule. A lattice of three or more dimensions is shown through a slice: [`VIEW_AXES`] and [`centre_cut`] state the one the model is meant to be viewed through.

use crate::cubic::{Axis, CubicLattice, Neighbourhood};
use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::count;
use crate::model::{
    LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::world::{SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 6.0;
const SIZE_MAX: f64 = 40.0;
const SIZE_DEFAULT: f64 = 16.0;
const DENSITY_DEFAULT: f64 = 0.1;
const SURVIVE_MIN_DEFAULT: f64 = 4.0;
const SURVIVE_MAX_DEFAULT: f64 = 7.0;
const BIRTH_MIN_DEFAULT: f64 = 5.0;
const BIRTH_MAX_DEFAULT: f64 = 7.0;
/// The largest count of living neighbours a cell of a three-dimensional torus can have: 3^3 - 1.
const MAX_NEIGHBOURS: f64 = 26.0;
const BASELINE_TICKS: u64 = 40;
/// Separates the stream that scatters the initial cells from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x3d3d;

/// The kind every cell of the lattice belongs to.
pub const CELL: &str = "cell";
/// The cell's state: 1 alive, 0 dead.
pub const ALIVE: &str = "alive";
/// The two lattice axes a slice of the model is drawn along: the first two, with every other coordinate held fixed at [`centre_cut`].
pub const VIEW_AXES: [usize; 2] = [0, 1];

/// A Bays-style rule: the counts of living neighbours at which a living cell survives and a dead cell is born. A range whose minimum exceeds its maximum admits no count.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BaysRule {
    /// The fewest living neighbours with which a living cell survives.
    pub survive_min: usize,
    /// The most living neighbours with which a living cell survives.
    pub survive_max: usize,
    /// The fewest living neighbours with which a dead cell is born.
    pub birth_min: usize,
    /// The most living neighbours with which a dead cell is born.
    pub birth_max: usize,
}

impl BaysRule {
    /// The rule a model's four rule parameters (`survive_min`, `survive_max`, `birth_min`, `birth_max`) choose.
    ///
    /// # Errors
    ///
    /// [`crate::Error::Range`] when a parameter is missing, not a number or not a whole count.
    pub fn from_values(values: &Values, model: &str) -> Result<Self> {
        Ok(Self {
            survive_min: count(values, model, "survive_min")?,
            survive_max: count(values, model, "survive_max")?,
            birth_min: count(values, model, "birth_min")?,
            birth_max: count(values, model, "birth_max")?,
        })
    }
}

/// The coordinate along every axis that a slice of an `dimensions`-dimensional torus `size` cells a side holds fixed: the middle one.
#[must_use]
pub fn centre_cut(dimensions: usize, size: usize) -> Vec<usize> {
    vec![size / 2; dimensions]
}

/// The world of a life-like automaton on a torus of `dimensions` dimensions and `size` cells a side, every cell dead.
///
/// It is what [`World::restore`] rebuilds a saved run from, and the one engine behind every dimension. Each side should be at least 3 cells so that the neighbours of a cell are distinct.
///
/// # Errors
///
/// [`crate::Error::InvalidSpec`] when there are no dimensions, the side is zero or the cell count overflows.
pub fn bays_spec(dimensions: usize, size: usize, rule: BaysRule, seed: u32) -> Result<WorldSpec> {
    let length = js::usize_to_cell(size)?;
    let space = Arc::new(CubicLattice::new(
        &vec![Axis::wrapped(length); dimensions],
        Neighbourhood::Moore,
    )?);
    let survive = (js::usize_to_f64(rule.survive_min), js::usize_to_f64(rule.survive_max));
    let birth = (js::usize_to_f64(rule.birth_min), js::usize_to_f64(rule.birth_max));
    let mut scratch = Vec::new();
    let system = SystemSpec::synchronous("bays", CELL, move |mote| {
        let slot = mote.slot();
        scratch.clear();
        mote.space().neighbours_into(slot, &mut scratch)?;
        let mut neighbours = 0.0;
        for &cell in &scratch {
            neighbours += mote.read(CELL, cell, ALIVE)?;
        }
        let range = if js::equal(mote.get(ALIVE)?, 1.0) { survive } else { birth };
        let next = (range.0..=range.1).contains(&neighbours);
        mote.set(ALIVE, if next { 1.0 } else { 0.0 })
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![KindSpec::anchored(CELL).field(ALIVE, FieldSpec::u8(0.0))],
        systems: vec![system],
    })
}

/// Scatters living cells over a freshly built world: each cell lives with probability `density`, from a stream that is not the world's own.
///
/// # Errors
///
/// [`crate::Error::UnknownKind`] or [`crate::Error::UnknownField`] when the world is not one of [`bays_spec`].
pub fn scatter(world: &mut World, density: f64, seed: u32) -> Result<()> {
    let mut stream = Rng::new(seed ^ INITIAL_STATE_SALT);
    for cell in 0..world.space().cell_count() {
        world.write(CELL, cell, ALIVE, if stream.next_float() < density { 1.0 } else { 0.0 })?;
    }
    Ok(())
}

/// Builds the instance of a life-like model on a torus of `dimensions` dimensions from its values.
pub(crate) fn build_bays(
    dimensions: usize,
    model: &str,
    values: &Values,
    seed: u32,
) -> Result<ModelInstance> {
    let size = count(values, model, "size")?;
    let rule = BaysRule::from_values(values, model)?;
    let spec = bays_spec(dimensions, size, rule, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    scatter(&mut world, values.number("density")?, seed)?;
    let cell_count = js::u64_to_f64(space.cell_count());
    let layers = vec![LayerSpec {
        kind: CELL.to_owned(),
        field: ALIVE.to_owned(),
        label: "Alive".to_owned(),
        palette: PaletteName::Binary,
        range: LayerRange::Fixed([0.0, 1.0]),
    }];
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| {
        let living = world.total(CELL, ALIVE)?;
        Ok(Metrics::from([
            ("alive".to_owned(), living),
            ("density".to_owned(), living / cell_count),
        ]))
    }))
}

/// The parameters every life-like model shares, with the survival and birth ranges bounded by `max_neighbours`.
pub(crate) fn bays_parameters(size_min: f64, size_max: f64, max_neighbours: f64) -> ParameterSpace {
    ParameterSpace::new()
        .with("birth_max", ParameterSpec::integer(0.0, max_neighbours))
        .with("birth_min", ParameterSpec::integer(0.0, max_neighbours))
        .with("density", ParameterSpec::real(0.0, 1.0))
        .with("size", ParameterSpec::integer(size_min, size_max))
        .with("survive_max", ParameterSpec::integer(0.0, max_neighbours))
        .with("survive_min", ParameterSpec::integer(0.0, max_neighbours))
}

/// The world of the three-dimensional life of `values["size"]` cells a side with the rule of `values`, every cell dead.
///
/// # Errors
///
/// [`crate::Error::Range`] when a parameter is missing or not a whole count; [`crate::Error::InvalidSpec`] when the side is zero.
pub fn life_3d_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    bays_spec(
        3,
        count(values, "life-cubic", "size")?,
        BaysRule::from_values(values, "life-cubic")?,
        seed,
    )
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    build_bays(3, "life-cubic", values, seed)
}

/// The three-dimensional life model.
///
/// Parameters: `size` (cells a side of the cubic torus), `density` (the share of cells alive at the start) and the Bays rule as `survive_min`, `survive_max`, `birth_min` and `birth_max` (the neighbour counts out of 26 at which a living cell survives and a dead cell is born). Under the default rule, survival with four to seven neighbours and birth with five to seven, births and deaths go on through the cube for good, and they do so under every rule a count away from it. With birth at exactly seven instead, small clusters settle into still structures from a sparse random start. Metrics: `alive` (living cells) and `density` (their share).
///
/// A viewer draws it through the slice of [`VIEW_AXES`] at [`centre_cut`]; the lattice has no cell a flat picture could show in full.
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn life_3d() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "life-cubic".to_owned(),
        title: "Life in three dimensions".to_owned(),
        summary: "A life-like automaton on a three-dimensional torus with a Bays rule: counts of the 26 neighbours decide survival and birth, and a slice through the cube shows what a flat grid cannot.".to_owned(),
        category: ModelCategory::Showcase,
        parameters: bays_parameters(SIZE_MIN, SIZE_MAX, MAX_NEIGHBOURS),
        defaults: Values::new()
            .with("birth_max", BIRTH_MAX_DEFAULT)
            .with("birth_min", BIRTH_MIN_DEFAULT)
            .with("density", DENSITY_DEFAULT)
            .with("size", SIZE_DEFAULT)
            .with("survive_max", SURVIVE_MAX_DEFAULT)
            .with("survive_min", SURVIVE_MIN_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

/// Helpers for the tests of every life-like model: tiny tori built from coordinates and read back as coordinate sets.
#[cfg(test)]
pub(crate) mod support {
    use super::*;
    use crate::topology::CellId;
    use std::collections::BTreeSet;

    /// A tiny torus of `dimensions` dimensions and `size` cells a side with the given cells alive.
    pub fn tiny(
        dimensions: usize,
        size: usize,
        rule: BaysRule,
        alive: &[Vec<usize>],
    ) -> Result<World> {
        let mut world = World::new(bays_spec(dimensions, size, rule, 1)?)?;
        for coordinates in alive {
            world.write(CELL, index(size, coordinates)?, ALIVE, 1.0)?;
        }
        Ok(world)
    }

    /// The cell at coordinates, the first axis varying fastest.
    pub fn index(size: usize, coordinates: &[usize]) -> Result<CellId> {
        let cell = coordinates.iter().rev().fold(0, |cell, coordinate| cell * size + coordinate);
        js::usize_to_cell(cell)
    }

    /// The coordinates of every living cell.
    pub fn living(world: &World, dimensions: usize, size: usize) -> Result<BTreeSet<Vec<usize>>> {
        let size_u64 = js::usize_to_cell(size)?;
        let mut found = BTreeSet::new();
        for cell in 0..world.space().cell_count() {
            if js::equal(world.read(CELL, cell, ALIVE)?, 1.0) {
                let mut rest = cell;
                let mut coordinates = Vec::new();
                for _ in 0..dimensions {
                    coordinates.push(js::cell_to_usize(rest % size_u64)?);
                    rest /= size_u64;
                }
                found.insert(coordinates);
            }
        }
        Ok(found)
    }

    pub fn set(cells: &[Vec<usize>]) -> BTreeSet<Vec<usize>> {
        cells.iter().cloned().collect()
    }

    /// The cells of an `n`-dimensional cube of side 2 whose lowest corner is at `origin`.
    pub fn cube(dimensions: usize, origin: usize) -> Vec<Vec<usize>> {
        (0..1_usize << dimensions)
            .map(|bits| (0..dimensions).map(|axis| origin + ((bits >> axis) & 1)).collect())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::support::{cube, index, living, set, tiny};
    use super::*;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};
    const SEEDS: u32 = 6;
    const CONWAY: BaysRule =
        BaysRule { survive_min: 2, survive_max: 3, birth_min: 3, birth_max: 3 };
    /// A rule under which the clusters of a sparse random start settle into still structures and small oscillators.
    const SETTLING_RULE: BaysRule =
        BaysRule { survive_min: 4, survive_max: 7, birth_min: 7, birth_max: 7 };
    const RUN_TICKS: u64 = 40;
    const PAUSE: u64 = 17;

    #[test]
    fn runs_conways_rule_on_a_plane_with_the_same_engine() -> TestResult {
        let block = [vec![1, 1], vec![2, 1], vec![1, 2], vec![2, 2]];
        let mut world = tiny(2, 7, CONWAY, &block)?;
        world.run(5)?;
        assert_eq!(living(&world, 2, 7)?, set(&block));
        let row = [vec![2, 3], vec![3, 3], vec![4, 3]];
        let column = [vec![3, 2], vec![3, 3], vec![3, 4]];
        let mut blinker = tiny(2, 7, CONWAY, &row)?;
        blinker.step()?;
        assert_eq!(living(&blinker, 2, 7)?, set(&column));
        blinker.step()?;
        assert_eq!(living(&blinker, 2, 7)?, set(&row));
        let glider = [vec![2, 1], vec![3, 2], vec![1, 3], vec![2, 3], vec![3, 3]];
        let mut moving = tiny(2, 9, CONWAY, &glider)?;
        moving.run(4)?;
        let shifted: Vec<Vec<usize>> = glider
            .iter()
            .map(|cell| cell.iter().map(|coordinate| coordinate + 1).collect())
            .collect();
        assert_eq!(living(&moving, 2, 9)?, set(&shifted));
        Ok(())
    }

    #[test]
    fn keeps_a_two_cell_cube_still_under_the_settling_rule() -> TestResult {
        let block = cube(3, 2);
        let mut world = tiny(3, 7, SETTLING_RULE, &block)?;
        world.run(6)?;
        assert_eq!(living(&world, 3, 7)?, set(&block));
        Ok(())
    }

    #[test]
    fn flips_a_found_oscillator_between_two_states_under_the_settling_rule() -> TestResult {
        // A pattern whose evolution settles into a period-two oscillator on a torus 8 cells a side, found by searching small random patterns.
        let start: Vec<Vec<usize>> = [
            [0, 1, 1],
            [0, 2, 0],
            [0, 2, 1],
            [0, 2, 3],
            [0, 3, 2],
            [0, 3, 3],
            [1, 0, 1],
            [1, 1, 1],
            [1, 1, 2],
            [1, 2, 1],
            [2, 0, 1],
            [2, 1, 0],
            [2, 3, 0],
            [3, 2, 1],
        ]
        .iter()
        .map(|cell| cell.to_vec())
        .collect();
        let mut world = tiny(3, 8, SETTLING_RULE, &start)?;
        world.run(SETTLE_TICKS)?;
        let state = living(&world, 3, 8)?;
        world.step()?;
        let flipped = living(&world, 3, 8)?;
        world.step()?;
        assert_ne!(flipped, state);
        assert_eq!(living(&world, 3, 8)?, state);
        assert!(!state.is_empty());
        Ok(())
    }

    const SETTLE_TICKS: u64 = 12;

    #[test]
    fn applies_the_birth_and_survival_ranges_at_and_beside_their_ends() -> TestResult {
        let rule = SETTLING_RULE;
        // The 26 neighbours of the middle cell of a 5-cube, in a fixed order; the first `count` are alive.
        let ring: Vec<Vec<usize>> = (0..27_usize)
            .filter(|&n| n != 13)
            .map(|n| vec![1 + n % 3, 1 + n / 3 % 3, 1 + n / 9])
            .collect();
        for neighbours in 0..=ring.len() {
            let around: Vec<Vec<usize>> = ring.iter().take(neighbours).cloned().collect();
            let mut dead = tiny(3, 7, rule, &around)?;
            let mut alive_centre = around.clone();
            alive_centre.push(vec![2, 2, 2]);
            let mut alive = tiny(3, 7, rule, &alive_centre)?;
            dead.step()?;
            alive.step()?;
            let born = js::equal(dead.read(CELL, index(7, &[2, 2, 2])?, ALIVE)?, 1.0);
            let survived = js::equal(alive.read(CELL, index(7, &[2, 2, 2])?, ALIVE)?, 1.0);
            assert_eq!(
                born,
                (rule.birth_min..=rule.birth_max).contains(&neighbours),
                "{neighbours} neighbours"
            );
            assert_eq!(
                survived,
                (rule.survive_min..=rule.survive_max).contains(&neighbours),
                "{neighbours} neighbours"
            );
        }
        Ok(())
    }

    #[test]
    fn finds_every_neighbour_of_a_cell_in_two_three_and_four_dimensions() -> TestResult {
        // With no survival and birth from exactly one neighbour, a lone cell leaves its 3^n - 1 neighbours.
        let rule = BaysRule { survive_min: 1, survive_max: 0, birth_min: 1, birth_max: 1 };
        for (dimensions, expected) in [(2, 8), (3, 26), (4, 80)] {
            let mut world = tiny(dimensions, 5, rule, &[vec![2; dimensions]])?;
            world.step()?;
            let found = living(&world, dimensions, 5)?;
            assert_eq!(found.len(), expected, "{dimensions} dimensions");
            assert!(!found.contains(&vec![2; dimensions]), "{dimensions} dimensions");
        }
        Ok(())
    }

    #[test]
    fn keeps_a_hypercube_still_in_every_dimension() -> TestResult {
        // A cube of side 2 gives each of its cells 2^n - 1 living neighbours, and no dead cell enough to be born.
        for dimensions in 2..=4_usize {
            let neighbours = (1_usize << dimensions) - 1;
            let rule = BaysRule {
                survive_min: neighbours,
                survive_max: neighbours,
                birth_min: neighbours + 1,
                birth_max: neighbours + 1,
            };
            let block = cube(dimensions, 1);
            let mut world = tiny(dimensions, 5, rule, &block)?;
            world.run(4)?;
            assert_eq!(living(&world, dimensions, 5)?, set(&block), "{dimensions} dimensions");
        }
        Ok(())
    }

    #[test]
    fn settles_a_sparse_random_start_into_still_structures_over_seeds() -> TestResult {
        let model = life_3d()?;
        let settling = Values::new()
            .with("birth_max", js::usize_to_f64(SETTLING_RULE.birth_max))
            .with("birth_min", js::usize_to_f64(SETTLING_RULE.birth_min))
            .with("survive_max", js::usize_to_f64(SETTLING_RULE.survive_max))
            .with("survive_min", js::usize_to_f64(SETTLING_RULE.survive_min));
        for seed in seeds(SEEDS) {
            let mut instance = instantiate(&model, &settling, seed)?;
            instance.run(RUN_TICKS)?;
            let mut previous = metric(&instance.metrics()?, "alive")?;
            let mut changed = false;
            for _ in 0..SETTLED_WINDOW {
                instance.step()?;
                let now = metric(&instance.metrics()?, "alive")?;
                changed |= !js::equal(now, previous);
                previous = now;
            }
            assert!(!changed, "seed {seed}: population still changing");
        }
        Ok(())
    }

    const SETTLED_WINDOW: u64 = 6;

    #[test]
    fn reports_the_number_and_share_of_living_cells() -> TestResult {
        let values = Values::new().with("size", 6.0).with("density", 0.0);
        let mut instance = instantiate(&life_3d()?, &values, 1)?;
        for coordinates in cube(3, 2) {
            instance.world_mut()?.write(CELL, index(6, &coordinates)?, ALIVE, 1.0)?;
        }
        let metrics = instance.metrics()?;
        assert!(js::equal(metric(&metrics, "alive")?, 8.0));
        assert!(js::equal(metric(&metrics, "density")?, 8.0 / 216.0));
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = life_3d()?;
        let first = evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, RUN_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = life_3d()?;
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, life_3d_spec, &Values::new(), seed, RUN_TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }

    #[test]
    fn names_a_slice_that_lies_inside_the_lattice() {
        let cut = centre_cut(3, 16);
        assert_eq!(cut, vec![8, 8, 8]);
        assert!(VIEW_AXES.iter().all(|axis| *axis < cut.len()));
    }
}
