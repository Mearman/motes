//! Fire and succession on a torus: grass gives way to shrub and shrub to forest as stands age, and fire sets them back to grass.
//!
//! It is the [`forest_fire`](super::forest_fire) model with the trees given an age. A burnt cell regrows as grass at age 0, becomes shrub a third of the way to maturity and forest at maturity. A burning cell passes fire to each of its four neighbours at the spread rate, and to each of eight at half of it, so that it sets as many alight either way. Older stands are drier, so they ignite more readily, from lightning and from burning neighbours alike: grass burns at 0.3 of the forest's rate and shrub at 0.6. Left alone the landscape turns to forest, and the fires that follow burn forest, so large burns are followed by a wave of regrowth that ages together.
//!
//! Every cell reads the state from the start of the tick, so fire advances one cell per tick, as in the forest fire.

use crate::cubic::Neighbourhood;
use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::model::shared::{count, square_torus};
use crate::model::{
    LayerRange, LayerSpec, ModelCategory, ModelDefinition, ModelInstance, PaletteName, define_model,
};
use crate::rng::Rng;
use crate::search::parameter::{ParameterSpace, ParameterSpec, Values};
use crate::search::run::Metrics;
use crate::world::{SystemSpec, World, WorldSpec};
use std::sync::Arc;

const SIZE_MIN: f64 = 8.0;
const SIZE_MAX: f64 = 256.0;
const SIZE_DEFAULT: f64 = 48.0;
const MATURITY_MIN: f64 = 6.0;
const MATURITY_MAX: f64 = 300.0;
const MATURITY_DEFAULT: f64 = 60.0;
const LIGHTNING_MAX: f64 = 0.01;
const LIGHTNING_DEFAULT: f64 = 0.000_01;
const SPREAD_DEFAULT: f64 = 0.54;
const BASELINE_TICKS: u64 = 300;
const VON_NEUMANN: &str = "von-neumann";
const MOORE: &str = "moore";
/// Shrub appears at this fraction of the age of maturity.
const SHRUB_FRACTION: f64 = 1.0 / 3.0;
/// How many times as many neighbours a Moore cell has as a von Neumann one, by which the chance fire passes to each is divided.
const MOORE_REACH: f64 = 2.0;
/// How readily each stage ignites, as a fraction of the forest's rate.
const GRASS_FLAMMABILITY: f64 = 0.3;
const SHRUB_FLAMMABILITY: f64 = 0.6;
const FOREST_FLAMMABILITY: f64 = 1.0;
/// Separates the stream that gives the initial ages from the world's own stream.
const INITIAL_STATE_SALT: u32 = 0x5ece;

/// The kind every cell of the lattice belongs to.
pub const CELL: &str = "cell";
/// The cell's stage: [`GRASS`], [`SHRUB`], [`FOREST`] or [`BURNING`].
pub const STATE: &str = "state";
/// Ticks since the cell last burnt, or since the start.
pub const AGE: &str = "age";
/// How many times the cell has burnt.
pub const BURNT: &str = "burnt";
/// The stage of a cell: young growth, which burns least.
pub const GRASS: f64 = 0.0;
/// The stage of a cell: a shrub.
pub const SHRUB: f64 = 1.0;
/// The stage of a cell: mature forest, which burns most readily.
pub const FOREST: f64 = 2.0;
/// The stage of a cell: on fire, grass on the next tick.
pub const BURNING: f64 = 3.0;

/// The stage a stand of an age has reached when it is not burning.
fn stage_of(age: f64, maturity: f64) -> f64 {
    if age >= maturity {
        FOREST
    } else if age >= maturity * SHRUB_FRACTION {
        SHRUB
    } else {
        GRASS
    }
}

/// How readily a stage ignites, as a fraction of the forest's rate.
fn flammability_of(stage: f64) -> f64 {
    if js::equal(stage, FOREST) {
        FOREST_FLAMMABILITY
    } else if js::equal(stage, SHRUB) {
        SHRUB_FLAMMABILITY
    } else {
        GRASS_FLAMMABILITY
    }
}

/// The world of a fire-succession landscape of `values["size"]` cells a side, every cell grass of age 0.
///
/// It is what [`World::restore`] rebuilds a saved run from. The initial ages are written by the model's build, after the world exists.
///
/// # Errors
///
/// [`crate::Error::Range`] when `size`, `maturity`, `lightning`, `spread` or `neighbourhood` is missing or malformed; [`crate::Error::InvalidSpec`] when the size is zero.
pub fn fire_succession_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "fire-succession", "size")?;
    let maturity = values.number("maturity")?;
    let lightning = values.number("lightning")?;
    let spread = values.number("spread")?;
    let (neighbourhood, reach) = if values.text("neighbourhood")? == MOORE {
        (Neighbourhood::Moore, spread / MOORE_REACH)
    } else {
        (Neighbourhood::VonNeumann, spread)
    };
    let space = Arc::new(square_torus(size, neighbourhood)?);
    let rule = SystemSpec::synchronous("succession", CELL, move |mote| {
        if js::equal(mote.get(STATE)?, BURNING) {
            mote.set(STATE, GRASS)?;
            return mote.set(AGE, 0.0);
        }
        let age = mote.get(AGE)? + 1.0;
        mote.set(AGE, age)?;
        let stage = stage_of(age, maturity);
        mote.set(STATE, stage)?;
        let flammability = flammability_of(stage);
        let mut ignited = mote.rng().next_float() < lightning * flammability;
        if !ignited {
            for neighbour in mote.space().neighbours(mote.slot())? {
                if js::equal(mote.read(CELL, neighbour, STATE)?, BURNING)
                    && mote.rng().next_float() < reach * flammability
                {
                    ignited = true;
                    break;
                }
            }
        }
        if ignited {
            mote.set(STATE, BURNING)?;
            let burnt = mote.get(BURNT)?;
            mote.set(BURNT, burnt + 1.0)?;
        }
        Ok(())
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL)
                .field(AGE, FieldSpec::i32(0.0))
                .field(BURNT, FieldSpec::i32(0.0))
                .field(STATE, FieldSpec::u8(GRASS)),
        ],
        systems: vec![rule],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = fire_succession_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let maturity = values.number("maturity")?;
    let span = u32::try_from(js::to_int32(maturity * 2.0))
        .map_err(|_| crate::error::Error::Range("maturity is not a positive age".to_owned()))?;
    let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
    for cell in 0..space.cell_count() {
        let age = f64::from(scatter.next_int(span)?);
        world.write(CELL, cell, AGE, age)?;
        world.write(CELL, cell, STATE, stage_of(age, maturity))?;
    }
    let layers = vec![LayerSpec {
        kind: CELL.to_owned(),
        field: STATE.to_owned(),
        label: "Stage".to_owned(),
        palette: PaletteName::Categorical,
        range: LayerRange::Fixed([GRASS, BURNING]),
    }];
    let cell_count = js::u64_to_f64(space.cell_count());
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| {
        let (mut grass, mut shrub, mut forest, mut burning) = (0.0, 0.0, 0.0, 0.0);
        for cell in 0..world.count(CELL)? {
            let state = world.read(CELL, cell, STATE)?;
            if js::equal(state, FOREST) {
                forest += 1.0;
            } else if js::equal(state, SHRUB) {
                shrub += 1.0;
            } else if js::equal(state, BURNING) {
                burning += 1.0;
            } else {
                grass += 1.0;
            }
        }
        Ok(Metrics::from([
            ("burning".to_owned(), burning / cell_count),
            ("burnt".to_owned(), world.total(CELL, BURNT)?),
            ("forest".to_owned(), forest / cell_count),
            ("grass".to_owned(), grass / cell_count),
            ("meanAge".to_owned(), world.total(CELL, AGE)? / cell_count),
            ("shrub".to_owned(), shrub / cell_count),
        ]))
    }))
}

/// The fire succession model.
///
/// Parameters: `lightning` (the chance a forest cell is struck each tick; grass and shrub are struck less), `maturity` (ticks for a burnt cell to regrow as forest), `neighbourhood` (`"von-neumann"` or `"moore"`), `size` (cells a side) and `spread` (the chance fire passes from a burning cell to each of four forest neighbours, and twice the chance it passes to each of eight; grass and shrub catch less). Metrics: `burning`, `forest`, `grass` and `shrub` (the shares of cells at each stage), `burnt` (burns so far, summed over cells) and `meanAge` (ticks since the cells last burnt).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn fire_succession() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "fire-succession".to_owned(),
        title: "Fire succession".to_owned(),
        summary: "Grass, shrub and forest on a torus: stands age from grass to forest and burn more readily as they do, and fire sets them back to grass, so large burns are followed by waves of regrowth.".to_owned(),
        category: ModelCategory::Plants,
        parameters: ParameterSpace::new()
            .with("lightning", ParameterSpec::real(0.0, LIGHTNING_MAX))
            .with("maturity", ParameterSpec::integer(MATURITY_MIN, MATURITY_MAX))
            .with("neighbourhood", ParameterSpec::choice([VON_NEUMANN, MOORE]))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("spread", ParameterSpec::real(0.0, 1.0)),
        defaults: Values::new()
            .with("lightning", LIGHTNING_DEFAULT)
            .with("maturity", MATURITY_DEFAULT)
            .with("neighbourhood", VON_NEUMANN)
            .with("size", SIZE_DEFAULT)
            .with("spread", SPREAD_DEFAULT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};

    const SIDE: usize = 14;
    const SEEDS: u32 = 5;
    /// Long enough for several rounds of fire and regrowth at the default lightning.
    const RETURN_TICKS: u64 = 2000;
    const CLEARED: f64 = 0.4;
    const REGROWN: f64 = 0.7;
    const MATURITY: f64 = 30.0;
    const RUN_TICKS: u64 = 120;
    const PAUSE: u64 = 45;

    fn base(maturity: f64) -> Values {
        Values::new()
            .with("lightning", 0.0)
            .with("maturity", maturity)
            .with("neighbourhood", VON_NEUMANN)
            .with("size", js::usize_to_f64(SIDE))
            .with("spread", SPREAD_DEFAULT)
    }

    /// A landscape that is all one stage of age 0 or the given age, with no lightning.
    fn uniform(values: &Values, stage: f64, age: f64, seed: u32) -> Result<ModelInstance> {
        let mut instance = instantiate(&fire_succession()?, values, seed)?;
        for cell in 0..instance.space.cell_count() {
            instance.world_mut()?.write(CELL, cell, STATE, stage)?;
            instance.world_mut()?.write(CELL, cell, AGE, age)?;
        }
        Ok(instance)
    }

    #[test]
    fn grows_grass_into_shrub_and_forest_without_fire() -> TestResult {
        let maturity_ticks = js::exact_u64(MATURITY)
            .ok_or_else(|| crate::error::Error::Range("maturity".to_owned()))?;
        for seed in seeds(SEEDS) {
            let mut instance = uniform(&base(MATURITY), GRASS, 0.0, seed)?;
            let shrub_age = js::exact_u64((MATURITY * SHRUB_FRACTION).floor())
                .ok_or_else(|| crate::error::Error::Range("shrub age".to_owned()))?;
            instance.run(shrub_age - 1)?;
            assert!(js::equal(metric(&instance.metrics()?, "grass")?, 1.0), "seed {seed}");
            instance.step()?;
            assert!(js::equal(metric(&instance.metrics()?, "shrub")?, 1.0), "seed {seed}");
            instance.run(maturity_ticks - shrub_age)?;
            let metrics = instance.metrics()?;
            assert!(js::equal(metric(&metrics, "forest")?, 1.0), "seed {seed}");
            assert!(js::equal(metric(&metrics, "burnt")?, 0.0), "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn resets_a_burnt_cell_to_grass_of_age_zero() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut values = base(MATURITY);
            values.insert("spread", 1.0);
            let mut instance = uniform(&values, FOREST, 2.0 * MATURITY, seed)?;
            instance.world_mut()?.write(CELL, 0, STATE, BURNING)?;
            instance.step()?;
            assert!(js::equal(instance.world()?.read(CELL, 0, STATE)?, GRASS), "seed {seed}");
            assert!(js::equal(instance.world()?.read(CELL, 0, AGE)?, 0.0), "seed {seed}");
            // Its four neighbours are forest and caught fire, with certainty at this spread.
            assert!(
                js::equal(
                    metric(&instance.metrics()?, "burning")?,
                    4.0 / js::usize_to_f64(SIDE * SIDE)
                ),
                "seed {seed}"
            );
            instance.step()?;
            assert!(js::equal(instance.world()?.read(CELL, 0, AGE)?, 1.0), "seed {seed}");
        }
        Ok(())
    }

    #[test]
    fn burns_older_stands_further_than_young_ones() -> TestResult {
        let mut burnt = [0.0, 0.0, 0.0];
        for seed in seeds(SEEDS) {
            for (total, (stage, age)) in burnt.iter_mut().zip([
                (GRASS, 0.0),
                (SHRUB, MATURITY * SHRUB_FRACTION),
                (FOREST, MATURITY),
            ]) {
                let mut instance = uniform(&base(MATURITY), stage, age, seed)?;
                instance.world_mut()?.write(CELL, 0, STATE, BURNING)?;
                instance.run(SPARK_TICKS)?;
                *total += metric(&instance.metrics()?, "burnt")?;
            }
        }
        // Over seeds 1 to 6 on the 14-cell torus one spark burnt 0 to 8 grass cells, 10 to 601 shrub and 325 to 752 forest cells in 60 ticks, counting re-burns.
        let [grass, shrub, forest] = burnt;
        assert!(
            grass * 2.0 < shrub && shrub < forest,
            "grass {grass}, shrub {shrub}, forest {forest}"
        );
        Ok(())
    }

    #[test]
    fn stays_mostly_forest_when_fire_is_rare() -> TestResult {
        let mut shares = Vec::new();
        for seed in seeds(SEEDS) {
            let mut values = base(MATURITY);
            values.insert("lightning", RARE_LIGHTNING);
            values.insert("size", js::usize_to_f64(RARE_SIDE));
            let mut instance = instantiate(&fire_succession()?, &values, seed)?;
            instance.run(WARM_UP)?;
            let mut forest = 0.0;
            for _ in 0..RARE_TICKS {
                instance.step()?;
                forest += metric(&instance.metrics()?, "forest")?;
            }
            shares.push(forest / js::u64_to_f64(RARE_TICKS));
        }
        // A fire on the small torus takes most of the forest at once, so single seeds swing; the forest dominates on the whole.
        let mean = shares.iter().sum::<f64>() / js::usize_to_f64(shares.len());
        let dominant = shares.iter().filter(|&&share| share > FOREST_FLOOR).count();
        let majority = shares.len() - 1;
        assert!(mean > MEAN_FLOOR, "mean forest share {mean}");
        assert!(dominant >= majority, "forest dominated in {dominant} of {SEEDS} seeds");
        Ok(())
    }

    #[test]
    fn forests_come_back_between_fires_that_spread_to_eight_neighbours() -> TestResult {
        // The default lightning and spread, whichever neighbours fire reaches: were each of eight as likely to catch it as each of four, the young grass would burn again before it could grow, and no forest would ever stand.
        for seed in seeds(SEEDS) {
            let values = Values::new().with("neighbourhood", MOORE);
            let mut instance = instantiate(&fire_succession()?, &values, seed)?;
            let (mut fewest, mut most) = (1.0, 0.0);
            for tick in 0..RETURN_TICKS {
                instance.step()?;
                if tick >= WARM_UP {
                    let forest = metric(&instance.metrics()?, "forest")?;
                    fewest = js::min(fewest, forest);
                    most = js::max(most, forest);
                }
            }
            assert!(fewest < CLEARED, "seed {seed}: the forest never fell below {fewest}");
            assert!(most > REGROWN, "seed {seed}: the forest never rose above {most}");
        }
        Ok(())
    }

    #[test]
    fn regrows_a_forest_after_a_large_burn() -> TestResult {
        let maturity_ticks = js::exact_u64(MATURITY)
            .ok_or_else(|| crate::error::Error::Range("maturity".to_owned()))?;
        let mut regrown = 0;
        for seed in seeds(SEEDS) {
            let mut instance = uniform(&base(MATURITY), FOREST, 2.0 * MATURITY, seed)?;
            instance.world_mut()?.write(CELL, 0, STATE, BURNING)?;
            let mut out = false;
            for _ in 0..BURN_BOUND {
                instance.step()?;
                if js::equal(metric(&instance.metrics()?, "burning")?, 0.0) {
                    out = true;
                    break;
                }
            }
            if !out {
                // The grass a fire leaves can catch the fire back, and then it never dies out.
                continue;
            }
            regrown += 1;
            let burnt = instance.metrics()?;
            // A fire that has died out has left young growth, and the forest that remains is what it missed.
            assert!(
                metric(&burnt, "burnt")? > LARGE_BURN * js::usize_to_f64(SIDE * SIDE),
                "seed {seed}"
            );
            assert!(
                metric(&burnt, "grass")? + metric(&burnt, "shrub")? > metric(&burnt, "forest")?,
                "seed {seed}"
            );
            instance.run(maturity_ticks)?;
            assert!(js::equal(metric(&instance.metrics()?, "forest")?, 1.0), "seed {seed}");
        }
        // The fire died out in 10 of seeds 1 to 12, so most seeds show a regrowth.
        assert!(regrown >= MIN_REGROWN, "only {regrown} fires died out");
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = fire_succession()?;
        let chosen = Values::new().with("lightning", 0.001).with("size", js::usize_to_f64(SIDE));
        let first = evaluate_model(&model, &chosen, 1, RUN_TICKS)?;
        assert_eq!(evaluate_model(&model, &chosen, 1, RUN_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &chosen, 2, RUN_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = fire_succession()?;
        let chosen = Values::new().with("lightning", 0.002).with("size", js::usize_to_f64(SIDE));
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, fire_succession_spec, &chosen, seed, RUN_TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }

    const SPARK_TICKS: u64 = 25;
    const RARE_LIGHTNING: f64 = 0.000_002;
    const RARE_SIDE: usize = 24;
    const WARM_UP: u64 = 100;
    const RARE_TICKS: u64 = 300;
    /// Over seeds 1 to 12 on the 24-cell torus with this lightning the forest share averaged over 300 ticks after a warm-up was 0.91 (0.30 at the least, 1.0 for seven seeds); the floors demand a majority of forest in all but one seed and a mean well above half.
    const FOREST_FLOOR: f64 = 0.5;
    const MEAN_FLOOR: f64 = 0.7;
    /// Longer than the fire needed to die out in any of seeds 1 to 12 on the 14-cell torus (70 ticks at the most).
    const MIN_REGROWN: usize = 3;
    const BURN_BOUND: u64 = 120;
    /// A large burn counts at least this many burns per cell, re-burns included. Over seeds 1 to 12 the spark burnt between 1.7 and 7 per cell on the 14-cell torus before the fire died out.
    const LARGE_BURN: f64 = 1.0;
}
