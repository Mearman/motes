//! Heat conduction on a square lattice.
//!
//! Each tick every cell passes a share, the conductivity, of its excess temperature over each cooler neighbour to that neighbour, all cells acting on the temperatures at the start of the tick. Heat is only moved, in multiples of a power of two, so the total is exactly conserved; with a periodic boundary nothing leaves, and with an insulating one the edge cells simply have fewer neighbours.

use crate::cubic::{Axis, CubicLattice, Neighbourhood};
use crate::error::Result;
use crate::js;
use crate::kind::{FieldSpec, KindSpec};
use crate::math::exact_power_of_two;
use crate::model::shared::count;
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
const SIZE_DEFAULT: f64 = 32.0;
/// The most conductivity a von Neumann cell can have per neighbour while the hottest cell still never rises: its four neighbours together take at most the whole difference.
const CONDUCTIVITY_MAX: f64 = 0.25;
const CONDUCTIVITY_DEFAULT: f64 = 0.2;
const HEAT_MAX: f64 = 1_000_000.0;
const HEAT_DEFAULT: f64 = 1000.0;
const HOT_FRACTION_DEFAULT: f64 = 0.05;
const BASELINE_TICKS: u64 = 200;
const QUANTUM_EXPONENT: i32 = -10;
const PERIODIC: &str = "periodic";
const INSULATING: &str = "insulating";
const SPOT: &str = "spot";
const RANDOM: &str = "random";
/// Separates the stream that scatters the initial hot cells from the world's own stream, which no initial state may consume.
const INITIAL_STATE_SALT: u32 = 0x7a7a;

/// The kind every cell of the lattice belongs to.
pub const CELL: &str = "cell";
/// The cell's temperature, a conserved quantity.
pub const TEMPERATURE: &str = "temperature";

/// The smallest amount of heat a transfer moves: a power of two, so that every temperature stays a multiple of it and sums are exact.
#[must_use]
pub fn heat_quantum() -> f64 {
    exact_power_of_two(QUANTUM_EXPONENT)
}

/// The world of a heat diffusion of `values["size"]` cells a side: a conserved temperature on a lattice that either wraps or has insulated edges.
///
/// A synchronous system has each cell offer a share of its excess over every cooler neighbour. It is what [`World::restore`] rebuilds a saved run from; the initial heat is written by the model's build.
///
/// # Errors
///
/// [`crate::Error::Range`] when `size`, `conductivity` or `boundary` is missing or malformed; [`crate::Error::InvalidSpec`] when the size is zero.
pub fn heat_diffusion_spec(values: &Values, seed: u32) -> Result<WorldSpec> {
    let size = count(values, "heat-diffusion", "size")?;
    let conductivity = values.number("conductivity")?;
    let axis = if values.text("boundary")? == PERIODIC {
        Axis::wrapped(size)
    } else {
        Axis::bounded(size)
    };
    let space = Arc::new(CubicLattice::new(&[axis, axis], Neighbourhood::VonNeumann)?);
    let conduction = SystemSpec::synchronous("conduction", CELL, move |mote| {
        let own = mote.get(TEMPERATURE)?;
        let slot = mote.slot();
        for neighbour in mote.space().neighbours(slot).to_vec() {
            let excess = own - mote.read(CELL, neighbour, TEMPERATURE)?;
            if excess > 0.0 {
                mote.transfer(TEMPERATURE, slot, neighbour, conductivity * excess)?;
            }
        }
        Ok(())
    });
    Ok(WorldSpec {
        space,
        seed,
        kinds: vec![
            KindSpec::anchored(CELL)
                .field(TEMPERATURE, FieldSpec::f64(0.0).conserved(heat_quantum())),
        ],
        systems: vec![conduction],
    })
}

fn build(values: &Values, seed: u32) -> Result<ModelInstance> {
    let spec = heat_diffusion_spec(values, seed)?;
    let space = Arc::clone(&spec.space);
    let mut world = World::new(spec)?;
    let size = count(values, "heat-diffusion", "size")?;
    let heat = values.number("heat")?;
    if values.text("start")? == RANDOM {
        let hot_fraction = values.number("hotFraction")?;
        let mut scatter = Rng::new(seed ^ INITIAL_STATE_SALT);
        for cell in 0..space.cell_count() {
            if scatter.next_float() < hot_fraction {
                world.write(CELL, cell, TEMPERATURE, heat)?;
            }
        }
    } else {
        let middle = size / 2;
        world.write(CELL, middle + middle * size, TEMPERATURE, heat)?;
    }
    let layers = vec![LayerSpec {
        kind: CELL.to_owned(),
        field: TEMPERATURE.to_owned(),
        label: "Temperature".to_owned(),
        palette: PaletteName::Sequential,
        range: LayerRange::Auto,
    }];
    let cell_count = space.cell_count();
    Ok(ModelInstance::new(world, space, layers, move |world| {
        let mut hottest = f64::NEG_INFINITY;
        let mut coolest = f64::INFINITY;
        for cell in 0..cell_count {
            let temperature = world.read(CELL, cell, TEMPERATURE)?;
            hottest = js::max(hottest, temperature);
            coolest = js::min(coolest, temperature);
        }
        Ok(Metrics::from([
            ("coolest".to_owned(), coolest),
            ("hottest".to_owned(), hottest),
            ("spread".to_owned(), hottest - coolest),
            ("total".to_owned(), world.total(CELL, TEMPERATURE)?),
        ]))
    }))
}

/// The heat diffusion model.
///
/// Parameters: `boundary` (`"periodic"` or `"insulating"`), `conductivity` (the share of a temperature difference passed on per neighbour per tick), `heat` (the temperature of a hot cell), `hotFraction` (the share of cells that start hot when `start` is `"random"`), `size` (cells a side) and `start` (`"spot"` heats the middle cell, `"random"` heats cells at random). Metrics: `coolest`, `hottest`, `spread` (their difference) and `total` (the conserved heat).
///
/// # Errors
///
/// Never for the shipped declaration; [`define_model`] checks it.
pub fn heat_diffusion() -> Result<ModelDefinition> {
    define_model(ModelDefinition {
        id: "heat-diffusion".to_owned(),
        title: "Heat diffusion".to_owned(),
        summary: "Heat conducting between neighbouring cells of a lattice from a hot spot or random hot cells, with the total heat exactly conserved and the temperature evening out.".to_owned(),
        category: ModelCategory::Lattice,
        parameters: ParameterSpace::new()
            .with("boundary", ParameterSpec::choice([PERIODIC, INSULATING]))
            .with("conductivity", ParameterSpec::real(0.0, CONDUCTIVITY_MAX))
            .with("heat", ParameterSpec::integer(1.0, HEAT_MAX))
            .with("hotFraction", ParameterSpec::real(0.0, 1.0))
            .with("size", ParameterSpec::integer(SIZE_MIN, SIZE_MAX))
            .with("start", ParameterSpec::choice([SPOT, RANDOM])),
        defaults: Values::new()
            .with("boundary", PERIODIC)
            .with("conductivity", CONDUCTIVITY_DEFAULT)
            .with("heat", HEAT_DEFAULT)
            .with("hotFraction", HOT_FRACTION_DEFAULT)
            .with("size", SIZE_DEFAULT)
            .with("start", SPOT),
        baseline_ticks: BASELINE_TICKS,
        build: Arc::new(build),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::testing::{TestResult, metric, resumes_identically, seeds};
    use crate::model::{evaluate_model, instantiate};

    const SEEDS: u32 = 3;
    const SIDE: usize = 10;
    const ODD_SIDE: usize = 15;
    const EDGE_SIDE: usize = 8;
    const TICKS: u64 = 80;
    /// Measured over seeds 1 to 30 on the 10-cell lattice the spread after these ticks is far below a hundredth of the initial spread for both boundaries and starts; the bound is the TypeScript model's.
    const SETTLING_TICKS: u64 = 200;
    const PAUSE: u64 = 30;
    const HEAT: f64 = 1000.0;
    const SPREAD_FRACTION: f64 = 0.01;
    const MIRROR_TICKS: u64 = 40;
    const BOUNDARIES: [&str; 2] = [PERIODIC, INSULATING];
    const STARTS: [&str; 2] = [SPOT, RANDOM];

    fn build_with(boundary: &str, start: &str, size: usize, seed: u32) -> Result<ModelInstance> {
        let values = Values::new()
            .with("boundary", boundary)
            .with("heat", HEAT)
            .with("size", js::usize_to_f64(size))
            .with("start", start);
        instantiate(&heat_diffusion()?, &values, seed)
    }

    fn temperature(instance: &mut ModelInstance, size: usize, x: usize, y: usize) -> Result<f64> {
        instance.world.read(CELL, x + y * size, TEMPERATURE)
    }

    #[test]
    fn conserves_the_total_heat_exactly_whatever_the_start_and_the_boundary() -> TestResult {
        for boundary in BOUNDARIES {
            for start in STARTS {
                for seed in seeds(SEEDS) {
                    let mut instance = build_with(boundary, start, SIDE, seed)?;
                    let before = metric(&instance.metrics()?, "total")?;
                    instance.world.run(TICKS)?;
                    let after = metric(&instance.metrics()?, "total")?;
                    assert!(js::equal(before, after), "{boundary} {start} {seed}");
                }
            }
        }
        Ok(())
    }

    #[test]
    fn never_raises_the_maximum_nor_lowers_the_minimum() -> TestResult {
        for boundary in BOUNDARIES {
            for seed in seeds(SEEDS) {
                let mut instance = build_with(boundary, RANDOM, SIDE, seed)?;
                let mut hottest = metric(&instance.metrics()?, "hottest")?;
                let mut coolest = metric(&instance.metrics()?, "coolest")?;
                for tick in 0..TICKS {
                    instance.world.step()?;
                    let next_hottest = metric(&instance.metrics()?, "hottest")?;
                    let next_coolest = metric(&instance.metrics()?, "coolest")?;
                    assert!(
                        next_hottest <= hottest && next_coolest >= coolest,
                        "{boundary} {seed} tick {tick}"
                    );
                    hottest = next_hottest;
                    coolest = next_coolest;
                }
            }
        }
        Ok(())
    }

    #[test]
    fn tends_to_a_uniform_state() -> TestResult {
        for boundary in BOUNDARIES {
            for start in STARTS {
                for seed in seeds(SEEDS) {
                    let mut instance = build_with(boundary, start, SIDE, seed)?;
                    let initial = instance.metrics()?;
                    instance.world.run(SETTLING_TICKS)?;
                    let settled = instance.metrics()?;
                    assert!(
                        metric(&settled, "spread")?
                            <= metric(&initial, "spread")? * SPREAD_FRACTION,
                        "{boundary} {start} {seed}: spread"
                    );
                    assert!(
                        metric(&settled, "hottest")? < metric(&initial, "hottest")?,
                        "{boundary} {start} {seed}: hottest"
                    );
                    assert!(
                        metric(&settled, "coolest")? > metric(&initial, "coolest")?,
                        "{boundary} {start} {seed}: coolest"
                    );
                }
            }
        }
        Ok(())
    }

    #[test]
    fn keeps_a_centred_hot_spot_symmetric_under_every_reflection() -> TestResult {
        for boundary in BOUNDARIES {
            let mut instance = build_with(boundary, SPOT, ODD_SIDE, 1)?;
            instance.world.run(MIRROR_TICKS)?;
            let last = ODD_SIDE - 1;
            for y in 0..ODD_SIDE {
                for x in 0..ODD_SIDE {
                    let here = temperature(&mut instance, ODD_SIDE, x, y)?;
                    assert!(
                        js::equal(here, temperature(&mut instance, ODD_SIDE, last - x, y)?),
                        "{boundary} {x},{y}"
                    );
                    assert!(
                        js::equal(here, temperature(&mut instance, ODD_SIDE, x, last - y)?),
                        "{boundary} {x},{y}"
                    );
                    assert!(
                        js::equal(here, temperature(&mut instance, ODD_SIDE, y, x)?),
                        "{boundary} {x},{y}"
                    );
                }
            }
        }
        Ok(())
    }

    #[test]
    fn moves_no_heat_when_the_conductivity_is_zero() -> TestResult {
        let values = Values::new().with("conductivity", 0.0).with("size", js::usize_to_f64(SIDE));
        let mut instance = instantiate(&heat_diffusion()?, &values, 1)?;
        let before = instance.metrics()?;
        instance.world.run(TICKS)?;
        assert_eq!(instance.metrics()?, before);
        Ok(())
    }

    #[test]
    fn wraps_heat_across_the_edge_only_with_a_periodic_boundary() -> TestResult {
        let mut reached = Vec::new();
        for boundary in BOUNDARIES {
            let mut instance = build_with(boundary, SPOT, EDGE_SIDE, 1)?;
            instance.world.write(CELL, 0, TEMPERATURE, HEAT)?;
            instance.world.write(CELL, (EDGE_SIDE / 2) * (EDGE_SIDE + 1), TEMPERATURE, 0.0)?;
            instance.world.step()?;
            reached.push(temperature(&mut instance, EDGE_SIDE, EDGE_SIDE - 1, 0)?);
        }
        assert_eq!(reached.len(), 2);
        assert!(reached.first().is_some_and(|&heat| heat > 0.0));
        assert!(reached.get(1).is_some_and(|&heat| js::equal(heat, 0.0)));
        Ok(())
    }

    #[test]
    fn repeats_a_run_exactly_from_the_same_seed_and_differs_between_seeds() -> TestResult {
        let model = heat_diffusion()?;
        let values = Values::new().with("start", RANDOM);
        let first = evaluate_model(&model, &values, 1, TICKS)?;
        assert_eq!(evaluate_model(&model, &values, 1, TICKS)?, first);
        assert_ne!(evaluate_model(&model, &values, 2, TICKS)?, first);
        Ok(())
    }

    #[test]
    fn resumes_from_a_snapshot_to_exactly_the_bytes_of_an_uninterrupted_run() -> TestResult {
        let model = heat_diffusion()?;
        let chosen = Values::new().with("start", RANDOM);
        for seed in seeds(SEEDS) {
            assert!(
                resumes_identically(&model, heat_diffusion_spec, &chosen, seed, TICKS, PAUSE)?,
                "seed {seed}"
            );
        }
        Ok(())
    }
}
