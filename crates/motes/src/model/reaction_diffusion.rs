//! The Gray-Scott reaction-diffusion system.
//!
//! A substance u is fed in and diffuses, and reacts with a second substance v (one u and two v become three v) that diffuses more slowly and is removed. A small square of v in a field of u grows into spots, stripes or other patterns depending on the feed and kill rates.

use crate::cubic::Neighbourhood;
use crate::error::{Error, Result};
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

const SIZE_MIN: f64 = 16.0;
const SIZE_MAX: f64 = 256.0;
const SIZE_DEFAULT: f64 = 48.0;
const RATE_MAX: f64 = 0.1;
/// The default rates lie in the middle of the region where a pattern spreads over the field and lasts, inside both of its edges: with a little more kill the substance fades out, and with a little less it fills the field evenly.
const FEED_DEFAULT: f64 = 0.042;
const KILL_DEFAULT: f64 = 0.061_5;
/// Diffusion of u per tick, in units of the lattice spacing squared; u diffuses twice as fast as v. Four neighbours times the larger must stay below 1 for the explicit step to be stable.
const U_DIFFUSION: f64 = 0.2;
/// Diffusion of v per tick, in units of the lattice spacing squared.
const V_DIFFUSION: f64 = 0.1;
/// The concentration of u inside the seeded square; the rest of the field is u = 1.
const SEED_U: f64 = 0.5;
/// The concentration of v inside the seeded square before its perturbation; the rest of the field is v = 0.
const SEED_V: f64 = 0.25;
/// The seeded square's side is the lattice side divided by this, rounded.
const SEED_SIDE_DIVISOR: f64 = 8.0;
/// The smallest side of the seeded square.
const SEED_SIDE_MIN: f64 = 4.0;
/// The amplitude of the random perturbation of the seeded square, which breaks its symmetry.
const SEED_NOISE: f64 = 0.02;
const BASELINE_TICKS: u64 = 300;
/// Separates the stream that perturbs the seeded square from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x6b6b;

/// The feed rate of the spot-forming regime of the Gray-Scott system, where v stays in a few compact spots covering a small share of the field.
pub const SPOTS_FEED: f64 = 0.035;
/// The kill rate of the spot-forming regime of the Gray-Scott system.
pub const SPOTS_KILL: f64 = 0.065;
/// The feed rate of the stripe-forming regime, where v spreads into connected bands covering about half of the field, of the Gray-Scott system.
pub const STRIPES_FEED: f64 = 0.04;
/// The kill rate of the stripe-forming regime of the Gray-Scott system.
pub const STRIPES_KILL: f64 = 0.06;
/// The kind every cell of the lattice belongs to.
pub const CELL: &str = "cell";
/// The concentration of the fed substance.
pub const U: &str = "u";
/// The concentration of the reacting substance.
pub const V: &str = "v";

/// The world of a Gray-Scott system of `values["size"]` cells a side.
///
/// Two concentrations on a torus are updated synchronously from the Laplacian over the four neighbours and the reaction of one u and two v into three v, with u fed in and v removed. It is what [`World::restore`] rebuilds a saved run from; the seeded square is written by the model's build.
///
/// # Errors
///
/// [`crate::Error::Range`] when `size`, `feed` or `kill` is missing or malformed; [`crate::Error::InvalidSpec`] when the size is zero.
pub fn reaction_diffusion_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "reaction-diffusion", "size")?;
    let feed = values.number("feed")?;
    let kill = values.number("kill")?;
    let space = Arc::new(square_torus(size, Neighbourhood::VonNeumann)?);
    let rule = SystemSpec::synchronous("gray-scott", CELL, move |mote| {
        let u = mote.get(U)?;
        let v = mote.get(V)?;
        let slot = mote.slot();
        let neighbours = mote.space().neighbours(slot)?;
        let degree = js::usize_to_f64(neighbours.len());
        let mut laplacian_u = -u * degree;
        let mut laplacian_v = -v * degree;
        for neighbour in neighbours {
            laplacian_u += mote.read(CELL, neighbour, U)?;
            laplacian_v += mote.read(CELL, neighbour, V)?;
        }
        let reaction = u * v * v;
        // Each product is rounded on its own, as a fused multiply-add would not.
        let spreading_u = U_DIFFUSION * laplacian_u;
        let feeding = feed * (1.0 - u);
        let spreading_v = V_DIFFUSION * laplacian_v;
        let removal = (feed + kill) * v;
        mote.set(U, u + spreading_u - reaction + feeding)?;
        mote.set(V, v + spreading_v + reaction - removal)
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL).field(U, FieldSpec::f64(1.0)).field(V, FieldSpec::f64(0.0)),
        ],
        systems: vec![rule],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = reaction_diffusion_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let size = count(values, "reaction-diffusion", "size")?;
    let side_float = js::max(SEED_SIDE_MIN, js::round(js::usize_to_f64(size) / SEED_SIDE_DIVISOR));
    let seeded = js::exact_usize(side_float).ok_or_else(|| {
        Error::Range(format!("reaction-diffusion.size: {size} gives no seed side"))
    })?;
    let start = (size - seeded) / 2;
    let mut noise = Rng::new(seed ^ INITIAL_STATE_SALT);
    for y in start..start + seeded {
        for x in start..start + seeded {
            let cell = js::usize_to_cell(x + y * size)?;
            world.write(CELL, cell, U, SEED_U)?;
            let jitter = SEED_NOISE * noise.next_float();
            world.write(CELL, cell, V, SEED_V + jitter)?;
        }
    }
    let cell_count = space.cell_count();
    let cells = js::u64_to_f64(cell_count);
    let layers = vec![
        LayerSpec {
            kind: CELL.to_owned(),
            field: V.to_owned(),
            label: "Substance v".to_owned(),
            palette: PaletteName::Sequential,
            range: LayerRange::Auto,
        },
        LayerSpec {
            kind: CELL.to_owned(),
            field: U.to_owned(),
            label: "Substance u".to_owned(),
            palette: PaletteName::Sequential,
            range: LayerRange::Fixed([0.0, 1.0]),
        },
    ];
    Ok(ModelInstance::new(world, space, layers, Vec::new(), move |world| {
        let mean_v = world.total(CELL, V)? / cells;
        let mut squares = 0.0;
        for cell in 0..cell_count {
            let deviation = world.read(CELL, cell, V)? - mean_v;
            let square = deviation * deviation;
            squares += square;
        }
        Ok(Metrics::from([
            ("meanU".to_owned(), world.total(CELL, U)? / cells),
            ("meanV".to_owned(), mean_v),
            ("varianceV".to_owned(), squares / cells),
        ]))
    }))
}

/// The reaction-diffusion model.
///
/// Parameters: `feed` and `kill` (the Gray-Scott rates) and `size` (cells a side). Metrics: `meanU`, `meanV` and `varianceV` (the variance of v over the field, which grows as a pattern forms).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn reaction_diffusion() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "reaction-diffusion".to_owned(),
        title: "Reaction-diffusion".to_owned(),
        summary: "The Gray-Scott reaction-diffusion system: a seeded square of one substance spreads through a field of another, forming spots or stripes according to the feed and kill rates.".to_owned(),
        category: ModelCategory::Lattice,
        parameters: ParameterSpace::new()
            .with("feed", ParameterSpec::real(0.0, RATE_MAX))
            .with("kill", ParameterSpec::real(0.0, RATE_MAX))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX)),
        defaults: Values::new()
            .with("feed", FEED_DEFAULT)
            .with("kill", KILL_DEFAULT)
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

    const SIDE: usize = 32;
    const CELLS: usize = SIDE * SIDE;
    const SEEDS: u32 = 2;
    const FIXED_POINT_TICKS: u64 = 40;
    const PATTERN_TICKS: u64 = 500;
    const RUN_TICKS: u64 = 100;
    const PAUSE: u64 = 40;
    /// Over seeds 1 to 10 the variance of v grew by a factor of at least 4.8 at the spot-forming rates and 13.2 at the stripe-forming rates.
    const VARIANCE_GAIN: f64 = 2.0;
    /// The share of cells above half the largest v that separates a few compact spots from bands covering much of the field: measured over seeds 1 to 10 at 0.059 for spots and 0.486 to 0.508 for stripes.
    const SPOTS_SHARE_CEILING: f64 = 0.2;
    const STRIPES_SHARE_FLOOR: f64 = 0.35;
    const REGIMES: [(f64, f64); 2] = [(SPOTS_FEED, SPOTS_KILL), (STRIPES_FEED, STRIPES_KILL)];

    fn build_with(feed: f64, kill: f64, seed: u32) -> Result<ModelInstance> {
        let values = Values::new()
            .with("feed", feed)
            .with("kill", kill)
            .with("size", js::usize_to_f64(SIDE));
        instantiate(&reaction_diffusion()?, &values, seed)
    }

    fn column(instance: &ModelInstance, field: &str) -> Result<Vec<f64>> {
        let count = js::usize_to_cell(CELLS)?;
        (0..count).map(|cell| instance.world()?.read(CELL, cell, field)).collect()
    }

    fn high_share(instance: &ModelInstance) -> Result<f64> {
        let v = column(instance, V)?;
        let half =
            v.iter().fold(f64::NEG_INFINITY, |largest, &value| js::max(largest, value)) / 2.0;
        Ok(js::usize_to_f64(v.iter().filter(|&&value| value > half).count())
            / js::usize_to_f64(CELLS))
    }

    #[test]
    fn leaves_the_trivial_state_exactly_where_it_is() -> TestResult {
        for (feed, kill) in REGIMES {
            for seed in seeds(SEEDS) {
                let mut instance = build_with(feed, kill, seed)?;
                for cell in 0..js::usize_to_cell(CELLS)? {
                    instance.world_mut()?.write(CELL, cell, U, 1.0)?;
                    instance.world_mut()?.write(CELL, cell, V, 0.0)?;
                }
                instance.run(FIXED_POINT_TICKS)?;
                assert!(column(&instance, U)?.iter().all(|&u| js::equal(u, 1.0)), "{feed} {seed}");
                assert!(column(&instance, V)?.iter().all(|&v| js::equal(v, 0.0)), "{feed} {seed}");
            }
        }
        Ok(())
    }

    #[test]
    fn grows_a_pattern_from_the_seeded_square_at_the_spot_forming_rates() -> TestResult {
        for seed in seeds(SEEDS) {
            let mut instance = build_with(SPOTS_FEED, SPOTS_KILL, seed)?;
            let before = metric(&instance.metrics()?, "varianceV")?;
            instance.run(PATTERN_TICKS)?;
            let after = metric(&instance.metrics()?, "varianceV")?;
            assert!(after >= before * VARIANCE_GAIN, "seed {seed}: {before} to {after}");
        }
        Ok(())
    }

    #[test]
    fn keeps_a_few_compact_spots_at_the_spot_rates_and_bands_over_much_of_the_field_at_the_stripe_rates()
    -> TestResult {
        for (feed, kill) in REGIMES {
            for seed in seeds(SEEDS) {
                let mut instance = build_with(feed, kill, seed)?;
                instance.run(PATTERN_TICKS)?;
                let share = high_share(&instance)?;
                if js::equal(feed, SPOTS_FEED) {
                    assert!(share <= SPOTS_SHARE_CEILING, "spots seed {seed}: {share}");
                } else {
                    assert!(share >= STRIPES_SHARE_FLOOR, "stripes seed {seed}: {share}");
                }
            }
        }
        Ok(())
    }

    #[test]
    fn keeps_both_substances_within_their_physical_range() -> TestResult {
        for (feed, kill) in REGIMES {
            for seed in seeds(SEEDS) {
                let mut instance = build_with(feed, kill, seed)?;
                instance.run(PATTERN_TICKS)?;
                for field in [U, V] {
                    let outside = column(&instance, field)?
                        .into_iter()
                        .filter(|&value| !(0.0..=1.0).contains(&value))
                        .count();
                    assert_eq!(outside, 0, "{field} {feed} {seed}");
                }
            }
        }
        Ok(())
    }

    #[test]
    fn starts_with_the_seeded_square_of_v_inside_a_field_of_u_only() -> TestResult {
        let mut instance = build_with(SPOTS_FEED, SPOTS_KILL, 1)?;
        let v = column(&instance, V)?;
        let seeded = v.iter().filter(|&&value| value > 0.0).count();
        assert!(seeded > 0);
        assert!(seeded < CELLS / 2);
        let untouched =
            column(&instance, U)?.iter().filter(|&&value| js::equal(value, 1.0)).count();
        assert_eq!(untouched, CELLS - seeded);
        assert!(metric(&instance.metrics()?, "meanV")? > 0.0);
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = reaction_diffusion()?;
        let first = evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?;
        assert_eq!(evaluate_model(&model, &Values::new(), 1, RUN_TICKS)?, first);
        assert_ne!(evaluate_model(&model, &Values::new(), 2, RUN_TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = reaction_diffusion()?;
        let chosen = Values::new().with("size", js::usize_to_f64(SIDE));
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(
                    &model,
                    reaction_diffusion_spec,
                    &chosen,
                    seed,
                    RUN_TICKS,
                    PAUSE
                )?,
                "seed {seed}"
            );
        }
        Ok(())
    }
}
