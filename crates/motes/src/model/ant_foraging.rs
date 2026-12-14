//! Ants forage from a nest for food piles.
//!
//! A laden ant lays pheromone on its way home, strongest near the food, so the ants that follow it find the food faster than those that search alone. The food is conserved: what is in the nest, in the mandibles of ants and on the ground always adds up to what there was at the start.

use crate::cubic::Neighbourhood;
use crate::error::{Error, Result};
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{at, count, plane, square_torus};
use crate::model::torus::{Point, torus_distance, wrap_delta};
use crate::model::{
    AgentLayerSpec, LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance,
    PaletteName, define_model,
};
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::topology::CellId;
use crate::world::{Pass, SpawnInit, SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 16.0;
const SIZE_MAX: f64 = 96.0;
const SIZE_DEFAULT: f64 = 32.0;
const ANTS_MAX: f64 = 300.0;
const ANTS_DEFAULT: f64 = 30.0;
const DEPOSIT_MAX: f64 = 100.0;
const DEPOSIT_DEFAULT: f64 = 10.0;
const TRAIL_DECAY_DEFAULT: f64 = 0.6;
const DIFFUSION_DEFAULT: f64 = 0.3;
const EVAPORATION_MAX: f64 = 0.5;
const EVAPORATION_DEFAULT: f64 = 0.05;
const WIGGLE_DEFAULT: f64 = 0.2;
const FOOD_MAX: f64 = 20.0;
const FOOD_DEFAULT: f64 = 5.0;
const BASELINE_TICKS: u64 = 300;
/// Where the nest is, as a fraction of the side of the torus along both axes.
const MIDDLE: f64 = 0.5;
const EAST: f64 = 0.85;
const WEST: f64 = 0.2;
const NORTH: f64 = 0.2;
const SOUTH: f64 = 0.85;
const WEST_OF_MIDDLE: f64 = 0.3;
/// Where the food piles are, as fractions of the side of the torus.
const PILE_CENTRES: [(f64, f64); 3] = [(EAST, MIDDLE), (WEST, NORTH), (WEST_OF_MIDDLE, SOUTH)];
/// The Chebyshev radius, in cells, of the nest and of each food pile.
const NEST_RADIUS: f64 = 1.0;
const PILE_RADIUS: f64 = 1.0;
/// An ant ignores a trail weaker than this, which is only the diffusing tail of one.
const SNIFF_MIN: f64 = 0.05;
/// The tick no ant has picked food up at.
const NEVER: f64 = -1.0;

/// The kind of every cell of the torus.
pub const PATCH: &str = "patch";
/// The kind of every ant.
pub const ANT: &str = "ant";
/// The pheromone on a patch.
pub const CHEMICAL: &str = "chemical";
/// The food on a patch, in units.
pub const FOOD: &str = "food";
const NEST: &str = "nest";
const SCENT: &str = "scent";
/// Whether an ant carries a unit of food: 1 or 0.
pub const CARRYING: &str = "carrying";
/// How many units an ant has delivered to the nest.
pub const DELIVERED: &str = "delivered";
const PICKED_AT: &str = "pickedAt";
const STRENGTH: &str = "strength";

/// The values of the parameters of the ant-foraging model.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AntForagingParameters {
    /// The side of the torus, in cells.
    pub size: usize,
    /// The number of ants.
    pub ants: usize,
    /// The strength of the trail an ant lays where it picks food up. Zero disables the pheromone.
    pub deposit: f64,
    /// The share of its strength a laden ant's trail keeps each step, so trails are strongest near the food.
    pub trail_decay: f64,
    /// The share of a patch's pheromone exchanged with its neighbours each tick.
    pub diffusion: f64,
    /// The share of the pheromone that evaporates from each patch each tick.
    pub evaporation: f64,
    /// The probability that an ant searching for food steps at random rather than up the pheromone gradient.
    pub wiggle: f64,
    /// The food in each cell of a pile at the start.
    pub food: f64,
}

/// Reads the ant-foraging parameters out of the values a model is built with.
///
/// # Errors
///
/// [`Error::Range`] when a parameter is missing or a count is not whole.
pub fn ant_foraging_parameters(values: &Values) -> Result<AntForagingParameters> {
    Ok(AntForagingParameters {
        ants: count(values, "ant-foraging", "ants")?,
        deposit: values.number("deposit")?,
        diffusion: values.number("diffusion")?,
        evaporation: values.number("evaporation")?,
        food: values.number("food")?,
        size: count(values, "ant-foraging", "size")?,
        trail_decay: values.number("trailDecay")?,
        wiggle: values.number("wiggle")?,
    })
}

/// One of `options`, chosen uniformly from the pass's generator.
fn pick(pass: &mut Pass<'_>, options: &[CellId]) -> Result<CellId> {
    let bound = u32::try_from(options.len())
        .map_err(|_| Error::Range(format!("{} options are too many", options.len())))?;
    let index = usize::try_from(pass.rng().next_int(bound)?)
        .map_err(|_| Error::Range("a pick is not an index".to_owned()))?;
    at(options, index, "a pick")
}

/// The neighbours that score highest on a patch field, ties kept so the choice among them is random.
fn best(pass: &Pass<'_>, around: &[CellId], field: &str) -> Result<Vec<CellId>> {
    let mut top = f64::NEG_INFINITY;
    let mut chosen = Vec::new();
    for &neighbour in around {
        let value = pass.read(PATCH, neighbour, field)?;
        if value > top {
            top = value;
            chosen = vec![neighbour];
        } else if js::equal(value, top) {
            chosen.push(neighbour);
        }
    }
    Ok(chosen)
}

/// The number of ants in a cell that picked food up on this tick.
fn pickups_in(pass: &Pass<'_>, cell: CellId) -> Result<f64> {
    let tick = js::u64_to_f64(pass.tick());
    let mut claimed = 0.0;
    for other in pass.occupants(ANT, cell)? {
        if js::equal(pass.read(ANT, other, PICKED_AT)?, tick) {
            claimed += 1.0;
        }
    }
    Ok(claimed)
}

/// The world of the ant foraging, with no ants yet and no food laid out.
///
/// Ants leave the nest, wander until they stand on food, take one unit and carry it home by climbing the nest's scent, laying a trail of pheromone whose strength fades with each step. The pheromone diffuses and evaporates on the patches, and ants that are not carrying climb it. An ant only writes itself, so it stamps the tick of a pickup and the patches settle the food in a second pass; an ant counts the pickups already stamped on its cell this tick, so no unit is taken twice.
///
/// # Errors
///
/// As [`ant_foraging_parameters`], and [`Error::InvalidSpec`] when the size is zero.
pub fn ant_foraging_world_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let AntForagingParameters {
        deposit, diffusion, evaporation, size, trail_decay, wiggle, ..
    } = ant_foraging_parameters(values)?;
    let space = Arc::new(square_torus(size, Neighbourhood::Moore)?);
    let forage = SystemSpec::sequential("forage", ANT, move |mote| {
        let cell = mote
            .cell()?
            .ok_or_else(|| Error::OutOfRange("an ant has left the torus".to_owned()))?;
        let around = mote.space().neighbours(cell)?;
        if js::equal(mote.get(CARRYING)?, 1.0) {
            if js::equal(mote.read(PATCH, cell, NEST)?, 1.0) {
                mote.set(CARRYING, 0.0)?;
                let delivered = mote.get(DELIVERED)?;
                mote.set(DELIVERED, delivered + 1.0)?;
                return mote.set(STRENGTH, 0.0);
            }
            let faded = mote.get(STRENGTH)? * trail_decay;
            mote.set(STRENGTH, faded)?;
            let homeward = best(mote, &around, SCENT)?;
            let home = pick(mote, &homeward)?;
            let centre = mote.space().centre_of(home)?;
            return mote.move_to(&centre);
        }
        let claimed = pickups_in(mote, cell)?;
        if mote.read(PATCH, cell, FOOD)? - claimed > 0.0 {
            let tick = js::u64_to_f64(mote.tick());
            mote.set(CARRYING, 1.0)?;
            mote.set(PICKED_AT, tick)?;
            return mote.set(STRENGTH, deposit);
        }
        let uphill = best(mote, &around, CHEMICAL)?;
        let wander = mote.rng().next_float() < wiggle || {
            let candidate = pick(mote, &uphill)?;
            mote.read(PATCH, candidate, CHEMICAL)?
                < js::max(SNIFF_MIN, mote.read(PATCH, cell, CHEMICAL)?)
        };
        let target = if wander { pick(mote, &around)? } else { pick(mote, &uphill)? };
        let centre = mote.space().centre_of(target)?;
        mote.move_to(&centre)
    });
    let ground = SystemSpec::synchronous("ground", PATCH, move |mote| {
        let slot = mote.slot();
        let tick = js::u64_to_f64(mote.tick());
        let mut taken = 0.0;
        let mut laid = 0.0;
        for other in mote.occupants(ANT, slot)? {
            if js::equal(mote.read(ANT, other, PICKED_AT)?, tick) {
                taken += 1.0;
            }
            if js::equal(mote.read(ANT, other, CARRYING)?, 1.0) {
                laid += mote.read(ANT, other, STRENGTH)?;
            }
        }
        let around = mote.space().neighbours(slot)?;
        let mut neighbours = 0.0;
        for &neighbour in &around {
            neighbours += mote.read(PATCH, neighbour, CHEMICAL)?;
        }
        let kept = mote.get(CHEMICAL)? * (1.0 - diffusion);
        let shared = (diffusion * neighbours) / js::usize_to_f64(around.len());
        let mixed = kept + shared;
        let remaining = mixed * (1.0 - evaporation);
        mote.set(CHEMICAL, remaining + laid)?;
        let food = mote.get(FOOD)?;
        mote.set(FOOD, food - taken)
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(PATCH)
                .field(CHEMICAL, FieldSpec::f64(0.0))
                .field(FOOD, FieldSpec::i32(0.0))
                .field(NEST, FieldSpec::u8(0.0))
                .field(SCENT, FieldSpec::f64(0.0)),
            KindSpec::free(ANT)
                .field(CARRYING, FieldSpec::u8(0.0))
                .field(DELIVERED, FieldSpec::i32(0.0))
                .field(PICKED_AT, FieldSpec::i32(NEVER))
                .field(STRENGTH, FieldSpec::f64(0.0)),
        ],
        systems: vec![forage, ground],
    })
}

/// The distance in whole cells, counting a diagonal step as one, between two points of a torus.
fn chebyshev(a: Point, b: Point, size: f64) -> f64 {
    js::max(wrap_delta(b.x - a.x, size).abs(), wrap_delta(b.y - a.y, size).abs())
}

/// The food that is not yet in the nest: on the ground and in the mandibles of ants.
fn outside_nest(world: &World) -> Result<f64> {
    Ok(world.total(PATCH, FOOD)? + world.total(ANT, CARRYING)?)
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let AntForagingParameters { ants, food, size, .. } = ant_foraging_parameters(values)?;
    let spec = ant_foraging_world_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let side = js::usize_to_f64(size);
    let nest_centre = Point { x: side * MIDDLE, y: side * MIDDLE };
    let nest_cell = space
        .cell_containing(&[nest_centre.x, nest_centre.y])?
        .ok_or_else(|| Error::OutOfRange("the nest lies outside the torus".to_owned()))?;
    let piles: Vec<Point> = PILE_CENTRES
        .iter()
        .map(|&(x, y)| Point { x: js::round(x * side), y: js::round(y * side) })
        .collect();
    for cell in 0..space.cell_count() {
        let centre = space.centre_of(cell)?;
        let (x, y) = plane(&centre)?;
        let here = Point { x, y };
        world.write(PATCH, cell, SCENT, -torus_distance(here, nest_centre, side))?;
        let in_nest = chebyshev(here, nest_centre, side) <= NEST_RADIUS;
        world.write(PATCH, cell, NEST, if in_nest { 1.0 } else { 0.0 })?;
        if piles.iter().any(|&pile| chebyshev(here, pile, side) <= PILE_RADIUS) {
            world.write(PATCH, cell, FOOD, food)?;
        }
    }
    for _ in 0..ants {
        world.spawn(ANT, &SpawnInit::at(space.centre_of(nest_cell)?))?;
    }
    let layers = vec![
        LayerSpec {
            kind: PATCH.to_owned(),
            field: CHEMICAL.to_owned(),
            label: "Pheromone".to_owned(),
            palette: PaletteName::Sequential,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: PATCH.to_owned(),
            field: FOOD.to_owned(),
            label: "Food".to_owned(),
            palette: PaletteName::Sequential,
            range: LayerRange::Fixed([0.0, food]),
        },
    ];
    let agents = vec![AgentLayerSpec::field(
        ANT,
        "Ants",
        CARRYING,
        PaletteName::Categorical,
        LayerRange::Fixed([0.0, 1.0]),
    )];
    Ok(ModelInstance::new(world, space, layers, agents, move |world| {
        Ok(Metrics::from([
            ("foodCarried".to_owned(), world.total(ANT, CARRYING)?),
            ("foodInNest".to_owned(), world.total(ANT, DELIVERED)?),
            ("foodRemaining".to_owned(), outside_nest(world)?),
        ]))
    }))
}

/// The ant foraging model.
///
/// Parameters: `ants`, `deposit` (the trail strength an ant lays at the food; zero disables the pheromone), `diffusion`, `evaporation`, `food` (units in each cell of a pile), `size` (cells a side), `trailDecay` and `wiggle`. Metrics: `foodCarried` (in the mandibles of ants), `foodInNest` (delivered so far) and `foodRemaining` (on the ground or carried).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn ant_foraging() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "ant-foraging".to_owned(),
        title: "Ant foraging".to_owned(),
        summary: "Ants search for food piles and carry it to the nest, laying a pheromone trail that diffuses and evaporates and that other ants climb.".to_owned(),
        category: ModelCategory::Collective,
        parameters: ParameterSpace::new()
            .with("ants", ParameterSpec::integer(1.0, ANTS_MAX))
            .with("deposit", ParameterSpec::real(0.0, DEPOSIT_MAX))
            .with("diffusion", ParameterSpec::real(0.0, 1.0))
            .with("evaporation", ParameterSpec::real(0.0, EVAPORATION_MAX))
            .with("food", ParameterSpec::integer(1.0, FOOD_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("trailDecay", ParameterSpec::real(0.0, 1.0))
            .with("wiggle", ParameterSpec::real(0.0, 1.0)),
        defaults: Values::new()
            .with("ants", ANTS_DEFAULT)
            .with("deposit", DEPOSIT_DEFAULT)
            .with("diffusion", DIFFUSION_DEFAULT)
            .with("evaporation", EVAPORATION_DEFAULT)
            .with("food", FOOD_DEFAULT)
            .with("size", SIZE_DEFAULT)
            .with("trailDecay", TRAIL_DECAY_DEFAULT)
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
    const TICKS: u64 = 300;
    const CELLS: u64 = 32 * 32;
    const PILES: f64 = 3.0;
    const PILE_CELLS: f64 = 9.0;
    const FOOD_PER_CELL: f64 = 5.0;
    const CROWD: f64 = 60.0;
    const CROWDED_TICKS: u64 = 150;
    const DEPOSIT: f64 = 10.0;
    /// The pheromone must at least double what unaided search brings home.
    const ADVANTAGE: f64 = 2.0;

    fn collected(deposit: f64, seed: u32) -> Result<f64> {
        let metrics =
            evaluate_model(&ant_foraging()?, &Values::new().with("deposit", deposit), seed, TICKS)?;
        metric(&metrics, "foodInNest")
    }

    #[test]
    fn brings_home_more_food_with_the_pheromone_than_without_it_on_every_seed() -> TestResult {
        let mut with_trail = 0.0;
        let mut without = 0.0;
        for seed in seeds(SEEDS) {
            let guided = collected(DEPOSIT, seed)?;
            let alone = collected(0.0, seed)?;
            assert!(guided > alone, "seed {seed}: {guided} against {alone}");
            with_trail += guided;
            without += alone;
        }
        assert!(with_trail > ADVANTAGE * without, "{with_trail} against {without}");
        Ok(())
    }

    #[test]
    fn lays_no_pheromone_when_the_deposit_is_zero() -> TestResult {
        let mut instance = instantiate(&ant_foraging()?, &Values::new().with("deposit", 0.0), 1)?;
        instance.run(TICKS)?;
        assert!(js::equal(instance.world()?.total(PATCH, CHEMICAL)?, 0.0));
        Ok(())
    }

    #[test]
    fn conserves_food_exactly_in_the_nest_carried_and_on_the_ground() -> TestResult {
        let model = ant_foraging()?;
        for seed in seeds(SEEDS) {
            // One unit a cell and many ants make several ants reach the same unit in a tick.
            let values = Values::new().with("ants", CROWD).with("food", 1.0);
            let mut instance = instantiate(&model, &values, seed)?;
            let piles = instance.world()?.total(PATCH, FOOD)?;
            for tick in 0..CROWDED_TICKS {
                instance.step()?;
                let metrics = instance.metrics()?;
                let carried = metric(&metrics, "foodCarried")?;
                let in_nest = metric(&metrics, "foodInNest")?;
                let remaining = metric(&metrics, "foodRemaining")?;
                let mut ground = 0.0;
                for cell in 0..CELLS {
                    let food = instance.world()?.read(PATCH, cell, FOOD)?;
                    assert!(food >= 0.0, "seed {seed} tick {tick}: negative food");
                    ground += food;
                }
                assert!(js::equal(in_nest + remaining, piles), "seed {seed} tick {tick}");
                assert!(js::equal(ground + carried, remaining), "seed {seed} tick {tick}");
            }
        }
        Ok(())
    }

    #[test]
    fn starts_with_every_unit_of_food_on_the_ground() -> TestResult {
        let metrics = instantiate(&ant_foraging()?, &Values::new(), 1)?.metrics()?;
        assert!(js::equal(metric(&metrics, "foodCarried")?, 0.0));
        assert!(js::equal(metric(&metrics, "foodInNest")?, 0.0));
        assert!(js::equal(metric(&metrics, "foodRemaining")?, PILES * PILE_CELLS * FOOD_PER_CELL));
        Ok(())
    }

    #[test]
    fn is_deterministic_and_resumes_from_a_snapshot_to_the_same_bytes() -> TestResult {
        let model = ant_foraging()?;
        let first = evaluate_model(&model, &Values::new(), 7, TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 7, TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 8, TICKS)?, first);
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(
                    &model,
                    ant_foraging_world_spec,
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
