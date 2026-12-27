//! The life-like automaton of [`crate::model::life_3d`] on a four-dimensional torus, where each cell has 80 neighbours. It is the same engine, [`bays_spec`], with a fourth axis.
//!
//! A four-dimensional lattice has no flat picture. The model is meant to be viewed through the slice of [`VIEW_AXES`] (the first two axes) with the third and fourth coordinates held at [`centre_cut`] (the middle of the torus): a window onto one plane of the hypercube, in which structures appear, move through and vanish as they cross the held axes.

use crate::error::Result;
use crate::model::life_3d::{BaysRule, bays_parameters, bays_spec, build_bays};
use crate::model::shared::count;
use crate::model::{ModelCategory, ModelDefinition, ModelInstance, define_model};
use crate::search::parameter::Values;
use crate::world::WorldSpec;
use std::sync::Arc;

pub use crate::model::life_3d::{ALIVE, CELL, VIEW_AXES, centre_cut};

const SIZE_MIN: f64 = 4.0;
const SIZE_MAX: f64 = 14.0;
const SIZE_DEFAULT: f64 = 7.0;
const DENSITY_DEFAULT: f64 = 0.1;
const SURVIVE_MIN_DEFAULT: f64 = 14.0;
const SURVIVE_MAX_DEFAULT: f64 = 24.0;
const BIRTH_MIN_DEFAULT: f64 = 7.0;
const BIRTH_MAX_DEFAULT: f64 = 8.0;
/// The largest count of living neighbours a cell of a four-dimensional torus can have: 3^4 - 1.
const MAX_NEIGHBOURS: f64 = 80.0;
const BASELINE_TICKS: u64 = 40;

/// The world of the four-dimensional life of `values["size"]` cells a side with the rule of `values`, every cell dead.
///
/// # Errors
///
/// [`crate::Error::Range`] when a parameter is missing or not a whole count; [`crate::Error::InvalidSpec`] when the side is zero.
pub fn life_4d_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    bays_spec(
        4,
        count(values, "life-hypercubic", "size")?,
        BaysRule::from_values(values, "life-hypercubic")?,
        seed,
    )
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    build_bays(4, "life-hypercubic", values, seed)
}

/// The four-dimensional life model.
///
/// Parameters: `size` (cells a side of the four-dimensional torus, kept small because the cell count is its fourth power), `density` (the share of cells alive at the start) and the Bays rule as `survive_min`, `survive_max`, `birth_min` and `birth_max` (the neighbour counts out of 80 at which a living cell survives and a dead cell is born). Under the default rule births and deaths go on for good, and they do so under every rule a count away from it. Metrics: `alive` (living cells) and `density` (their share).
///
/// A viewer draws it through the slice of [`VIEW_AXES`] at [`centre_cut`].
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn life_4d() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "life-hypercubic".to_owned(),
        title: "Life in four dimensions".to_owned(),
        summary: "The life-like automaton on a four-dimensional torus, each cell with 80 neighbours, seen through a slice that structures cross as they move along the hidden axes.".to_owned(),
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::js;
    use crate::model::life_3d::support::{index, living, tiny};
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};
    use crate::rng::Rng;
    use std::collections::BTreeSet;

    const SEEDS: u32 = 6;
    const RUN_TICKS: u64 = 40;
    const PAUSE: u64 = 17;
    const SLAB_SIZE: usize = 6;
    const SLAB_LAYER: usize = 2;
    const SLAB_TICKS: u64 = 5;
    const SLAB_DENSITY: f64 = 0.35;
    /// More than the 27 neighbours a cell beside a three-dimensional slab can have.
    const UNREACHABLE_BIRTH: usize = 28;
    const SETTLED_WINDOW: u64 = 6;
    /// Ticks after which every seed of the sparse start under the settling rule has stopped changing, measured over seeds 1 to 6 (the slowest settled by tick 50).
    const SETTLE_TICKS: u64 = 80;

    /// A random pattern of the three-dimensional slab at `SLAB_LAYER` of the fourth axis, as coordinates in four dimensions and in three.
    fn slab(seed: u32) -> (Vec<Vec<usize>>, Vec<Vec<usize>>) {
        let mut stream = Rng::new(seed);
        let mut four = Vec::new();
        let mut three = Vec::new();
        for z in 0..SLAB_SIZE {
            for y in 0..SLAB_SIZE {
                for x in 0..SLAB_SIZE {
                    if stream.next_float() < SLAB_DENSITY {
                        four.push(vec![x, y, z, SLAB_LAYER]);
                        three.push(vec![x, y, z]);
                    }
                }
            }
        }
        (four, three)
    }

    /// The next generation of a set of living cells on a torus, from the rule alone: every living cell and every neighbour of one is judged by counting the living cells among its 3^n - 1 neighbours.
    fn reference_step(
        living: &BTreeSet<Vec<usize>>,
        dimensions: usize,
        size: usize,
        rule: BaysRule,
    ) -> BTreeSet<Vec<usize>> {
        let offsets: usize = (0..dimensions).fold(1, |total, _| total * 3);
        let mut candidates = BTreeSet::new();
        for cell in living {
            for offset in 0..offsets {
                let mut shifted = Vec::new();
                let mut rest = offset;
                for coordinate in cell {
                    shifted.push((coordinate + size + rest % 3 - 1) % size);
                    rest /= 3;
                }
                candidates.insert(shifted);
            }
        }
        let mut next = BTreeSet::new();
        for cell in candidates {
            let mut neighbours = 0;
            for offset in 0..offsets {
                let mut shifted = Vec::new();
                let mut rest = offset;
                let mut origin = true;
                for coordinate in &cell {
                    let step = rest % 3;
                    origin &= step == 1;
                    shifted.push((coordinate + size + step - 1) % size);
                    rest /= 3;
                }
                if !origin && living.contains(&shifted) {
                    neighbours += 1;
                }
            }
            let range = if living.contains(&cell) {
                rule.survive_min..=rule.survive_max
            } else {
                rule.birth_min..=rule.birth_max
            };
            if range.contains(&neighbours) {
                next.insert(cell);
            }
        }
        next
    }

    /// A rule under which a sparse random start settles into still structures.
    fn settling_rule() -> BaysRule {
        BaysRule { survive_min: 6, survive_max: 12, birth_min: 7, birth_max: 7 }
    }

    #[test]
    fn follows_the_rule_exactly_from_a_pattern_confined_to_a_slab() -> TestResult {
        let rule = settling_rule();
        for seed in seeds(SEEDS) {
            let (four, _) = slab(seed);
            let mut world = tiny(4, SLAB_SIZE, rule, &four)?;
            let mut expected: BTreeSet<Vec<usize>> = four.into_iter().collect();
            for tick in 0..SLAB_TICKS {
                world.step()?;
                expected = reference_step(&expected, 4, SLAB_SIZE, rule);
                assert_eq!(living(&world, 4, SLAB_SIZE)?, expected, "seed {seed}, tick {tick}");
            }
        }
        Ok(())
    }

    #[test]
    fn keeps_a_slab_in_its_slab_and_lets_it_evolve_as_in_three_dimensions() -> TestResult {
        // With a birth count no slab cell can reach, only survival acts: the pattern cannot leave its slab, and inside it each cell has exactly the neighbours it would have in a three-dimensional torus.
        let rule = BaysRule {
            survive_min: 4,
            survive_max: 9,
            birth_min: UNREACHABLE_BIRTH,
            birth_max: UNREACHABLE_BIRTH,
        };
        let flat = BaysRule { birth_min: 27, birth_max: 27, ..rule };
        for seed in seeds(SEEDS) {
            let (four, three) = slab(seed);
            let mut world = tiny(4, SLAB_SIZE, rule, &four)?;
            let mut flat_world = tiny(3, SLAB_SIZE, flat, &three)?;
            for tick in 0..SLAB_TICKS {
                world.step()?;
                flat_world.step()?;
                let found = living(&world, 4, SLAB_SIZE)?;
                assert!(found.iter().all(|cell| cell.get(3) == Some(&SLAB_LAYER)), "seed {seed}");
                let projected: BTreeSet<Vec<usize>> =
                    found.iter().map(|cell| cell.iter().take(3).copied().collect()).collect();
                assert_eq!(
                    projected,
                    living(&flat_world, 3, SLAB_SIZE)?,
                    "seed {seed}, tick {tick}"
                );
            }
        }
        Ok(())
    }

    #[test]
    fn spreads_a_dense_slab_into_the_layers_beside_it_under_the_settling_rule() -> TestResult {
        // The birth range is reachable from a slab, so the pattern must leave it, as the rule says.
        let rule = settling_rule();
        let mut left = 0;
        for seed in seeds(SEEDS) {
            let (four, _) = slab(seed);
            let mut world = tiny(4, SLAB_SIZE, rule, &four)?;
            world.step()?;
            let found = living(&world, 4, SLAB_SIZE)?;
            left += found.iter().filter(|cell| cell.get(3) != Some(&SLAB_LAYER)).count();
        }
        assert!(left > 0);
        Ok(())
    }

    #[test]
    fn settles_a_sparse_random_start_into_still_structures_over_seeds() -> TestResult {
        let model = life_4d()?;
        let rule = settling_rule();
        let settling = Values::new()
            .with("birth_max", js::usize_to_f64(rule.birth_max))
            .with("birth_min", js::usize_to_f64(rule.birth_min))
            .with("survive_max", js::usize_to_f64(rule.survive_max))
            .with("survive_min", js::usize_to_f64(rule.survive_min));
        for seed in seeds(SEEDS) {
            let mut instance = instantiate(&model, &settling, seed)?;
            instance.run(SETTLE_TICKS)?;
            let mut previous = metric(&instance.metrics()?, "alive")?;
            let mut changed = false;
            for _ in 0..SETTLED_WINDOW {
                instance.step()?;
                let now = metric(&instance.metrics()?, "alive")?;
                changed |= !js::equal(now, previous);
                previous = now;
            }
            assert!(!changed, "seed {seed}: population still changing");
            assert!(previous > 0.0, "seed {seed}: the population died out");
        }
        Ok(())
    }

    #[test]
    fn reports_the_number_and_share_of_living_cells() -> TestResult {
        let values = Values::new().with("size", 5.0).with("density", 0.0);
        let mut instance = instantiate(&life_4d()?, &values, 1)?;
        instance.world_mut()?.write(CELL, index(5, &[1, 2, 3, 4])?, ALIVE, 1.0)?;
        instance.world_mut()?.write(CELL, index(5, &[0, 0, 0, 0])?, ALIVE, 1.0)?;
        let metrics = instance.metrics()?;
        assert!(js::equal(metric(&metrics, "alive")?, 2.0));
        assert!(js::equal(metric(&metrics, "density")?, 2.0 / 625.0));
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = life_4d()?;
        let first = evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, RUN_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = life_4d()?;
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, life_4d_spec, &Values::new(), seed, RUN_TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }

    #[test]
    fn names_a_slice_that_lies_inside_the_lattice() {
        let cut = centre_cut(4, 7);
        assert_eq!(cut, vec![3, 3, 3, 3]);
        assert!(VIEW_AXES.iter().all(|axis| *axis < cut.len()));
    }
}
