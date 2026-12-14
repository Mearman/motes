//! Slime-mould cells deposit a chemical that diffuses and evaporates, and crawl toward higher concentrations with noise.
//!
//! Above a critical sensitivity the cells aggregate into a few clumps; at zero they wander without ever gathering.

use crate::cubic::Neighbourhood;
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::math::exp;
use crate::model::shared::{count, plane, square_torus};
use crate::model::torus::{Point, group_sizes, mean_nearest_neighbour};
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::world::{SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 16.0;
const SIZE_MAX: f64 = 128.0;
const SIZE_DEFAULT: f64 = 32.0;
const CELLS_MAX: f64 = 500.0;
const CELLS_DEFAULT: f64 = 80.0;
const SENSITIVITY_MAX: f64 = 20.0;
const SENSITIVITY_DEFAULT: f64 = 0.4;
const DEPOSIT_MAX: f64 = 10.0;
const DEPOSIT_DEFAULT: f64 = 1.0;
const DIFFUSION_DEFAULT: f64 = 0.5;
const EVAPORATION_MAX: f64 = 0.5;
const EVAPORATION_DEFAULT: f64 = 0.05;
const BASELINE_TICKS: u64 = 100;
/// Cells in neighbouring or the same grid cells, at most this far apart in cell units, belong to one aggregate.
const AGGREGATE_LINK: f64 = 1.5;
/// Separates the stream that scatters the initial cells from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x51a1;

/// The kind of every patch of the chemical field.
pub const PATCH: &str = "patch";
/// The kind of every slime-mould cell.
pub const SLIME: &str = "slime";
/// The concentration of the chemical on a patch.
pub const CHEMICAL: &str = "chemical";

/// The values of the parameters of the slime-mould model.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SlimeMouldParameters {
    /// The side of the torus, in cells.
    pub size: usize,
    /// The number of slime-mould cells.
    pub cells: usize,
    /// How strongly a cell prefers the more concentrated of the places it can step to. Zero is a random walk.
    pub sensitivity: f64,
    /// The chemical each cell deposits where it stands every tick.
    pub deposit: f64,
    /// The share of a patch's chemical exchanged with its neighbours each tick.
    pub diffusion: f64,
    /// The share of the chemical that evaporates from each patch each tick.
    pub evaporation: f64,
}

/// Reads the slime-mould parameters out of the values a model is built with.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or a count is not whole.
pub fn slime_mould_parameters(values: &Values) -> Result<SlimeMouldParameters> {
    Ok(SlimeMouldParameters {
        cells: count(values, "slime-mould", "cells")?,
        deposit: values.number("deposit")?,
        diffusion: values.number("diffusion")?,
        evaporation: values.number("evaporation")?,
        sensitivity: values.number("sensitivity")?,
        size: count(values, "slime-mould", "size")?,
    })
}

/// The world of the slime mould, with no cells yet.
///
/// Each cell steps to the place among its own and its neighbours' with probability rising exponentially with its chemical concentration; every cell deposits the chemical where it stands, which diffuses to the neighbouring patches and evaporates.
///
/// # Errors
///
/// As [`slime_mould_parameters`], and [`Error::InvalidSpec`] when the size is zero.
pub fn slime_mould_world_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let SlimeMouldParameters { deposit, diffusion, evaporation, sensitivity, size, .. } =
        slime_mould_parameters(values)?;
    let space = Arc::new(square_torus(size, Neighbourhood::Moore)?);
    let crawl = SystemSpec::sequential("crawl", SLIME, move |mote| {
        let cell = mote
            .cell()?
            .ok_or_else(|| Error::OutOfRange("a slime-mould cell has left the torus".to_owned()))?;
        let mut options = vec![cell];
        options.extend(mote.space().neighbours(cell)?);
        let mut levels = Vec::with_capacity(options.len());
        for &option in &options {
            levels.push(mote.read(PATCH, option, CHEMICAL)?);
        }
        let strongest = levels.iter().fold(f64::NEG_INFINITY, |best, &level| js::max(best, level));
        let weights: Vec<f64> =
            levels.iter().map(|&level| exp(sensitivity * (level - strongest))).collect();
        let total = weights.iter().fold(0.0, |sum, &weight| sum + weight);
        let mut remaining = mote.rng().next_float() * total;
        let mut chosen = cell;
        for (&option, &weight) in options.iter().zip(&weights) {
            chosen = option;
            remaining -= weight;
            if remaining < 0.0 {
                break;
            }
        }
        let centre = mote.space().centre_of(chosen)?;
        mote.move_to(&centre)
    });
    let diffuse = SystemSpec::synchronous("diffuse", PATCH, move |mote| {
        let around = mote.space().neighbours(mote.slot())?;
        let mut neighbours = 0.0;
        for &neighbour in &around {
            neighbours += mote.read(PATCH, neighbour, CHEMICAL)?;
        }
        let kept = mote.get(CHEMICAL)? * (1.0 - diffusion);
        let shared = (diffusion * neighbours) / js::usize_to_f64(around.len());
        let mixed = kept + shared;
        let slot = mote.slot();
        let deposited = deposit * js::usize_to_f64(mote.occupants(SLIME, slot)?.len());
        let remaining = mixed * (1.0 - evaporation);
        mote.set(CHEMICAL, remaining + deposited)
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(PATCH).field(CHEMICAL, FieldSpec::f64(0.0)),
            KindSpec::free(SLIME),
        ],
        systems: vec![crawl, diffuse],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let SlimeMouldParameters { cells, size, .. } = slime_mould_parameters(values)?;
    let spec = slime_mould_world_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    let bound = u32::try_from(size)
        .map_err(|_| Error::Range(format!("slime-mould.size: {size} is too large")))?;
    for _ in 0..cells {
        let x = f64::from(scatter.next_int(bound)?);
        let y = f64::from(scatter.next_int(bound)?);
        world.spawn(SLIME, &SpawnInit::at(vec![x, y]))?;
    }
    let layers = vec![LayerSpec {
        kind: PATCH.to_owned(),
        field: CHEMICAL.to_owned(),
        label: "Chemical".to_owned(),
        palette: PaletteName::Sequential,
        range: LayerRange::Auto,
    }];
    let side = js::usize_to_f64(size);
    let agents = vec![AgentLayerSpec::class(SLIME, "Slime", 0)];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| {
        let mut points = Vec::new();
        for slot in 0..world.count(SLIME)? {
            let position = world.position_of(SLIME, slot)?;
            let (x, y) = plane(&position)?;
            points.push(Point { x, y });
        }
        // The sizes are sorted largest first, so taking one gives the largest group, and none when nobody lives.
        let largest: usize = group_sizes(&points, side, AGGREGATE_LINK).into_iter().take(1).sum();
        let living = js::max(js::usize_to_f64(points.len()), 1.0);
        Ok(Metrics::from([
            ("largestAggregate".to_owned(), js::usize_to_f64(largest) / living),
            ("meanNearestNeighbour".to_owned(), mean_nearest_neighbour(&points, side)),
        ]))
    }))
}

/// The slime mould model.
///
/// Parameters: `cells`, `deposit`, `diffusion`, `evaporation`, `sensitivity` (zero is a random walk) and `size` (cells a side). Metrics: `largestAggregate` (the share of cells in the largest clump) and `meanNearestNeighbour`.
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn slime_mould() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "slime-mould".to_owned(),
        title: "Slime mould".to_owned(),
        summary: "Slime-mould cells deposit a diffusing, evaporating chemical and crawl toward higher concentrations, aggregating above a critical sensitivity.".to_owned(),
        category: ModelCategory::Collective,
        parameters: ParameterSpace::new()
            .with("cells", ParameterSpec::integer(2.0, CELLS_MAX))
            .with("deposit", ParameterSpec::real(0.0, DEPOSIT_MAX))
            .with("diffusion", ParameterSpec::real(0.0, 1.0))
            .with("evaporation", ParameterSpec::real(0.0, EVAPORATION_MAX))
            .with("sensitivity", ParameterSpec::real(0.0, SENSITIVITY_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new()
            .with("cells", CELLS_DEFAULT)
            .with("deposit", DEPOSIT_DEFAULT)
            .with("diffusion", DIFFUSION_DEFAULT)
            .with("evaporation", EVAPORATION_DEFAULT)
            .with("sensitivity", SENSITIVITY_DEFAULT)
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
    const TICKS: u64 = 200;
    const SIZE: f64 = 32.0;
    const CELLS: f64 = 80.0;
    const SENSITIVE: f64 = 0.5;
    /// Over seeds 1 to 40 at sensitivity 0.5 the largest aggregate grew by 0.0875 to 0.3125 and the nearest-neighbour distance shrank to at most 0.424 of its start; at zero sensitivity the aggregate changed by -0.0625 to 0.075 and the distance ratio stayed within 0.829 to 1.16.
    const GATHERED: f64 = 0.05;
    const SCATTERED_AT_MOST: f64 = 0.1;
    const CLOSE_BY: f64 = 0.6;
    const STILL_SPREAD: f64 = 0.75;
    const EVAPORATING: f64 = 0.05;
    const DEPOSITED_TICKS: u64 = 50;

    /// How much the largest aggregate grows and how the mean nearest-neighbour distance changes over a run.
    fn change(sensitivity: f64, seed: u32) -> Result<(f64, f64)> {
        let mut instance =
            instantiate(&slime_mould()?, &Values::new().with("sensitivity", sensitivity), seed)?;
        let before = instance.metrics()?;
        instance.run(TICKS)?;
        let after = instance.metrics()?;
        Ok((
            metric(&after, "largestAggregate")? - metric(&before, "largestAggregate")?,
            metric(&after, "meanNearestNeighbour")? / metric(&before, "meanNearestNeighbour")?,
        ))
    }

    fn chemical_total(deposit: f64, evaporation: f64) -> Result<f64> {
        let values = Values::new().with("deposit", deposit).with("evaporation", evaporation);
        let mut instance = instantiate(&slime_mould()?, &values, 1)?;
        instance.run(DEPOSITED_TICKS)?;
        instance.world()?.total(PATCH, CHEMICAL)
    }

    #[test]
    fn aggregates_above_the_critical_sensitivity_on_every_seed() -> TestResult {
        for seed in seeds(SEEDS) {
            let (aggregate, closeness) = change(SENSITIVE, seed)?;
            assert!(
                aggregate >= GATHERED && closeness <= CLOSE_BY,
                "seed {seed}: {aggregate}, {closeness}"
            );
        }
        Ok(())
    }

    #[test]
    fn does_not_aggregate_at_zero_sensitivity_on_any_seed() -> TestResult {
        for seed in seeds(SEEDS) {
            let (aggregate, closeness) = change(0.0, seed)?;
            assert!(
                aggregate <= SCATTERED_AT_MOST && closeness >= STILL_SPREAD,
                "seed {seed}: {aggregate}, {closeness}"
            );
        }
        Ok(())
    }

    #[test]
    fn deposits_exactly_the_chosen_amount_for_each_cell_every_tick_when_nothing_evaporates()
    -> TestResult {
        let deposit = 0.5;
        let total = chemical_total(deposit, 0.0)?;
        let expected = deposit * CELLS * js::u64_to_f64(DEPOSITED_TICKS);
        assert!((total - expected).abs() < 1e-6, "{total} against {expected}");
        Ok(())
    }

    #[test]
    fn loses_chemical_to_evaporation() -> TestResult {
        assert!(
            chemical_total(DEPOSIT_DEFAULT, EVAPORATING)?
                < chemical_total(DEPOSIT_DEFAULT, 0.0)? / 2.0
        );
        Ok(())
    }

    #[test]
    fn keeps_every_cell_on_the_torus_moving_at_most_one_patch_a_tick() -> TestResult {
        let mut instance = instantiate(&slime_mould()?, &Values::new(), 1)?;
        let cells = instance.world()?.count(SLIME)?;
        let positions = |instance: &ModelInstance| -> Result<Vec<Vec<f64>>> {
            let world = instance.world()?;
            (0..cells).map(|slot| world.position_of(SLIME, slot)).collect()
        };
        let mut previous = positions(&instance)?;
        for tick in 0..DEPOSITED_TICKS {
            instance.step()?;
            let current = positions(&instance)?;
            for (now, before) in current.iter().zip(&previous) {
                for (a, b) in now.iter().zip(before) {
                    let gap = (a - b).abs();
                    assert!(js::min(gap, SIZE - gap) <= 1.0, "tick {tick}");
                    assert!((0.0..SIZE).contains(a), "tick {tick}");
                }
            }
            previous = current;
        }
        Ok(())
    }

    #[test]
    fn is_deterministic_and_resumes_from_a_snapshot_to_the_same_bytes() -> TestResult {
        let model = slime_mould()?;
        let first = evaluate_model(&model, &Values::new(), 7, TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 7, TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 8, TICKS)?, first);
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(
                    &model,
                    slime_mould_world_spec,
                    &Values::new(),
                    seed,
                    TICKS,
                    TICKS / 2
                )?,
                "seed {seed}"
            );
        }
        Ok(())
    }
}
