//! Bugs that want to be warm climb the temperature gradient toward a heat source.
//!
//! A random wiggle and a tolerance below which a rise is not worth a step shape the climb. Without a drive they wander at random and only chance brings them near the source.

use crate::cubic::Neighbourhood;
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{at, count, plane, square_torus};
use crate::model::torus::{Point, torus_distance};
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::world::{SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 16.0;
const SIZE_MAX: f64 = 128.0;
const SIZE_DEFAULT: f64 = 32.0;
const BUGS_MAX: f64 = 500.0;
const BUGS_DEFAULT: f64 = 40.0;
const DRIVE_DEFAULT: f64 = 0.9;
const WIGGLE_DEFAULT: f64 = 0.1;
const TOLERANCE_MAX: f64 = 10.0;
const TOLERANCE_DEFAULT: f64 = 0.01;
const DIFFUSION_DEFAULT: f64 = 0.5;
const COOLING_MAX: f64 = 0.5;
const COOLING_DEFAULT: f64 = 0.02;
const RADIUS_DEFAULT: f64 = 4.0;
const BASELINE_TICKS: u64 = 100;
/// Separates the stream that scatters the initial bugs from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x4ea7;

/// The temperature the source cell is held at.
pub const SOURCE_HEAT: f64 = 100.0;
/// The kind of every cell of the heat field.
pub const PATCH: &str = "patch";
/// The kind of every bug.
pub const BUG: &str = "bug";
/// The temperature of a cell.
pub const HEAT: &str = "heat";
/// Whether a cell is the source: 1 or 0.
pub const SOURCE: &str = "source";

/// The values of the parameters of the heat-seekers model.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HeatSeekersParameters {
    /// The side of the torus, in cells.
    pub size: usize,
    /// The number of bugs.
    pub bugs: usize,
    /// The probability that a bug climbs the temperature gradient rather than stepping at random.
    pub drive: f64,
    /// The probability that a bug steps at random whatever the gradient.
    pub wiggle: f64,
    /// The smallest rise in temperature a bug thinks worth a step.
    pub tolerance: f64,
    /// The share of a cell's heat exchanged with its neighbours each tick.
    pub diffusion: f64,
    /// The share of heat each cell loses to the surroundings each tick.
    pub cooling: f64,
    /// How close to the source, in cells, a bug counts as having arrived.
    pub radius: f64,
}

/// Reads the heat-seekers parameters out of the values a model is built with.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or a count is not whole.
pub fn heat_seekers_parameters(values: &Values) -> Result<HeatSeekersParameters> {
    Ok(HeatSeekersParameters {
        bugs: count(values, "heat-seekers", "bugs")?,
        cooling: values.number("cooling")?,
        diffusion: values.number("diffusion")?,
        drive: values.number("drive")?,
        radius: values.number("radius")?,
        size: count(values, "heat-seekers", "size")?,
        tolerance: values.number("tolerance")?,
        wiggle: values.number("wiggle")?,
    })
}

fn pick(rng: &mut Rng, length: usize) -> Result<usize> {
    let bound = u32::try_from(length)
        .map_err(|_| Error::Range(format!("{length} choices are too many")))?;
    usize::try_from(rng.next_int(bound)?)
        .map_err(|_| Error::Range("a pick is not an index".to_owned()))
}

/// The world of the heat seekers, with no bugs yet.
///
/// A heat field is held at a fixed temperature in the middle cell, spreads to the neighbours and cools. Bugs step to the warmest neighbouring cell when it is warmer than their own by more than their tolerance, or at random. Heat is not conserved: the source supplies it and cooling removes it, so the field settles to a profile that falls away from the source.
///
/// # Errors
///
/// As [`heat_seekers_parameters`], and [`Error::InvalidSpec`] when the size is zero.
pub fn heat_seekers_world_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let HeatSeekersParameters { cooling, diffusion, drive, size, tolerance, wiggle, .. } =
        heat_seekers_parameters(values)?;
    let space = Arc::new(square_torus(size, Neighbourhood::Moore)?);
    let climb = SystemSpec::sequential("seek", BUG, move |mote| {
        let cell =
            mote.cell()?.ok_or_else(|| Error::OutOfRange("a bug has left the torus".to_owned()))?;
        let around = mote.space().neighbours(cell)?;
        let step = pick(mote.rng(), around.len())?;
        let random_target = at(&around, step, "neighbours")?;
        let target = if mote.rng().next_float() >= wiggle && mote.rng().next_float() < drive {
            let here = mote.read(PATCH, cell, HEAT)?;
            let mut warmest = here + tolerance;
            let mut best: Vec<CellId> = Vec::new();
            for &neighbour in &around {
                let heat = mote.read(PATCH, neighbour, HEAT)?;
                if heat > warmest {
                    warmest = heat;
                    best = vec![neighbour];
                } else if js::equal(heat, warmest) && !best.is_empty() {
                    best.push(neighbour);
                }
            }
            if best.is_empty() {
                cell
            } else {
                let chosen = pick(mote.rng(), best.len())?;
                at(&best, chosen, "warmest neighbours")?
            }
        } else {
            random_target
        };
        let centre = mote.space().centre_of(target)?;
        mote.move_to(&centre)
    });
    let spread = SystemSpec::synchronous("spread", PATCH, move |mote| {
        if js::equal(mote.get(SOURCE)?, 1.0) {
            return mote.set(HEAT, SOURCE_HEAT);
        }
        let around = mote.space().neighbours(mote.slot())?;
        let mut neighbours = 0.0;
        for &neighbour in &around {
            neighbours += mote.read(PATCH, neighbour, HEAT)?;
        }
        let kept = mote.get(HEAT)? * (1.0 - diffusion);
        let shared = (diffusion * neighbours) / js::usize_to_f64(around.len());
        let mixed = kept + shared;
        mote.set(HEAT, mixed * (1.0 - cooling))
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(PATCH)
                .field(HEAT, FieldSpec::f64(0.0))
                .field(SOURCE, FieldSpec::u8(0.0)),
            KindSpec::free(BUG),
        ],
        systems: vec![climb, spread],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let HeatSeekersParameters { bugs, radius, size, .. } = heat_seekers_parameters(values)?;
    let spec = heat_seekers_world_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let centre = size / 2;
    let middle = js::usize_to_f64(centre);
    let source_cell = space
        .cell_containing(&[middle, middle])?
        .ok_or_else(|| Error::OutOfRange("the source lies outside the torus".to_owned()))?;
    world.write(PATCH, source_cell, SOURCE, 1.0)?;
    world.write(PATCH, source_cell, HEAT, SOURCE_HEAT)?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for _ in 0..bugs {
        let x = js::usize_to_f64(pick(&mut scatter, size)?);
        let y = js::usize_to_f64(pick(&mut scatter, size)?);
        world.spawn(BUG, &SpawnInit::at(vec![x, y]))?;
    }
    let layers = vec![LayerSpec {
        kind: PATCH.to_owned(),
        field: HEAT.to_owned(),
        label: "Temperature".to_owned(),
        palette: PaletteName::Sequential,
        range: LayerRange::Fixed([0.0, SOURCE_HEAT]),
    }];
    let side = js::usize_to_f64(size);
    let measured = Arc::clone(&space);
    let agents = vec![AgentLayerSpec::class(BUG, "Bugs", 0)];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| {
        let mut near = 0.0;
        let mut temperature = 0.0;
        let living = world.count(BUG)?;
        for slot in 0..living {
            let position = world.position_of(BUG, slot)?;
            let (x, y) = plane(&position)?;
            let here = Point { x, y };
            if torus_distance(here, Point { x: middle, y: middle }, side) <= radius {
                near += 1.0;
            }
            let cell = measured
                .cell_containing(&[x, y])?
                .ok_or_else(|| Error::OutOfRange("a bug has left the torus".to_owned()))?;
            temperature += world.read(PATCH, cell, HEAT)?;
        }
        let bugs = js::max(js::u64_to_f64(living), 1.0);
        Ok(Metrics::from([
            ("meanTemperature".to_owned(), temperature / bugs),
            ("nearSource".to_owned(), near / bugs),
        ]))
    }))
}

/// The heat seekers model.
///
/// Parameters: `bugs`, `cooling`, `diffusion`, `drive`, `radius` (how close to the source counts as arrived), `size` (cells a side), `tolerance` and `wiggle`. Metrics: `meanTemperature` (what the bugs stand on) and `nearSource` (the share of bugs within `radius` of the source).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn heat_seekers() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "heat-seekers".to_owned(),
        title: "Heat seekers".to_owned(),
        summary: "Bugs climb the temperature gradient of a diffusing, cooling heat field to its source, with a tolerance and a random wiggle.".to_owned(),
        category: ModelCategory::Collective,
        parameters: ParameterSpace::new()
            .with("bugs", ParameterSpec::integer(1.0, BUGS_MAX))
            .with("cooling", ParameterSpec::real(0.0, COOLING_MAX))
            .with("diffusion", ParameterSpec::real(0.0, 1.0))
            .with("drive", ParameterSpec::real(0.0, 1.0))
            .with("radius", ParameterSpec::real(1.0, SIZE_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("tolerance", ParameterSpec::real(0.0, TOLERANCE_MAX))
            .with("wiggle", ParameterSpec::real(0.0, 1.0)),
        defaults: Values::new()
            .with("bugs", BUGS_DEFAULT)
            .with("cooling", COOLING_DEFAULT)
            .with("diffusion", DIFFUSION_DEFAULT)
            .with("drive", DRIVE_DEFAULT)
            .with("radius", RADIUS_DEFAULT)
            .with("size", SIZE_DEFAULT)
            .with("tolerance", TOLERANCE_DEFAULT)
            .with("wiggle", WIGGLE_DEFAULT),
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
    const TICKS: u64 = 150;
    const SIZE: u64 = 32;
    const CENTRE: u64 = SIZE / 2;
    const SEEKERS: f64 = 0.9;
    /// Over seeds 1 to 40 seekers had at least 0.875 of the bugs near the source, wanderers at most 0.15, and seekers stood on ground at least 71 hotter.
    const ARRIVED: f64 = 0.8;
    const WANDERERS_AT_MOST: f64 = 0.3;
    const WARM_GAP: f64 = 30.0;

    fn run(drive: f64, seed: u32) -> Result<Metrics> {
        evaluate_model(&heat_seekers()?, &Values::new().with("drive", drive), seed, TICKS)
    }

    #[test]
    fn gathers_seekers_at_the_source_and_leaves_wanderers_scattered_on_every_seed() -> TestResult {
        for seed in seeds(SEEDS) {
            let seeker = run(SEEKERS, seed)?;
            let wanderer = run(0.0, seed)?;
            assert!(metric(&seeker, "nearSource")? >= ARRIVED, "seed {seed}: seekers");
            assert!(
                metric(&wanderer, "nearSource")? <= WANDERERS_AT_MOST,
                "seed {seed}: wanderers"
            );
            let gap = metric(&seeker, "meanTemperature")? - metric(&wanderer, "meanTemperature")?;
            assert!(gap >= WARM_GAP, "seed {seed}: gap {gap}");
        }
        Ok(())
    }

    #[test]
    fn holds_the_source_at_its_temperature_and_cools_away_from_it() -> TestResult {
        let mut instance = instantiate(&heat_seekers()?, &Values::new().with("bugs", 1.0), 1)?;
        instance.run(TICKS)?;
        let mut profile = Vec::new();
        for offset in 0..CENTRE {
            profile.push(instance.world()?.read(PATCH, (CENTRE + offset) * SIZE + CENTRE, HEAT)?);
        }
        assert!(profile.first().is_some_and(|&heat| js::equal(heat, SOURCE_HEAT)));
        assert!(profile.windows(2).all(|pair| pair.get(1) < pair.first()));
        assert!(profile.iter().all(|&heat| (0.0..=SOURCE_HEAT).contains(&heat)));
        Ok(())
    }

    #[test]
    fn moves_each_bug_by_at_most_one_cell_a_tick() -> TestResult {
        let mut instance = instantiate(&heat_seekers()?, &Values::new(), 1)?;
        let bugs = instance.world()?.count(BUG)?;
        let positions = |instance: &ModelInstance| -> Result<Vec<Vec<f64>>> {
            (0..bugs).map(|slot| instance.world()?.position_of(BUG, slot)).collect()
        };
        let side = js::u64_to_f64(SIZE);
        let mut previous = positions(&instance)?;
        for tick in 0..TICKS {
            instance.step()?;
            let current = positions(&instance)?;
            for (now, before) in current.iter().zip(&previous) {
                for (a, b) in now.iter().zip(before) {
                    let gap = (a - b).abs();
                    assert!(js::min(gap, side - gap) <= 1.0, "tick {tick}");
                }
            }
            previous = current;
        }
        Ok(())
    }

    #[test]
    fn is_deterministic_and_resumes_from_a_snapshot_to_the_same_bytes() -> TestResult {
        let model = heat_seekers()?;
        let first = evaluate_model(&model, &Values::new(), 7, TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 7, TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 8, TICKS)?, first);
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(
                    &model,
                    heat_seekers_world_spec,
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
