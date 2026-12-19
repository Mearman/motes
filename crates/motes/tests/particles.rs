//! The particles model: wrapped soft spheres in one to four dimensions that push apart where they overlap and share a conserved energy with the spheres within their radius.

use motes::model::{instantiate, model_by_id, resolve_values};
use motes::search::parameter::Values;

type TestResult = Result<(), Box<dyn std::error::Error>>;

const KIND: &str = "particle";
const ENERGY: &str = "energy";
const DIMENSIONS: [f64; 4] = [1.0, 2.0, 3.0, 4.0];
const SEEDS: [u32; 3] = [1, 2, 3];
const TICKS: u64 = 40;
const PAUSE: u64 = 17;
/// A crowd dense enough that spheres touch in four dimensions too: 120 spheres of radius 1.5 on axes 8 long.
const CROWD: f64 = 120.0;
const SIDE: f64 = 8.0;

fn chosen(dimensions: f64) -> Values {
    Values::new().with("dimensions", dimensions).with("count", CROWD).with("size", SIDE)
}

#[test]
fn is_registered_with_a_parameter_for_its_dimensions_from_one_to_four() -> TestResult {
    let model = model_by_id("particles")?;
    let values = resolve_values(&model, &Values::new())?;
    assert!(model.parameters.names().any(|name| name == "dimensions"));
    for dimensions in DIMENSIONS {
        resolve_values(&model, &chosen(dimensions))?;
    }
    assert!(resolve_values(&model, &chosen(0.0)).is_err());
    assert!(resolve_values(&model, &chosen(5.0)).is_err());
    assert!(values.number("dimensions").is_ok());
    Ok(())
}

#[test]
fn keeps_the_total_energy_to_the_bit_in_every_dimension() -> TestResult {
    let model = model_by_id("particles")?;
    for dimensions in DIMENSIONS {
        for seed in SEEDS {
            let mut instance = instantiate(&model, &chosen(dimensions), seed)?;
            let before = instance.world()?.total(KIND, ENERGY)?;
            let first = instance.metrics()?;
            instance.run(TICKS)?;
            let after = instance.world()?.total(KIND, ENERGY)?;
            assert_eq!(before.to_bits(), after.to_bits(), "{dimensions} dimensions, seed {seed}");
            assert_eq!(first.get("energy"), instance.metrics()?.get("energy"));
            assert!(before > 0.0);
        }
    }
    Ok(())
}

#[test]
fn moves_energy_between_spheres_in_contact() -> TestResult {
    let model = model_by_id("particles")?;
    for dimensions in DIMENSIONS {
        let mut instance = instantiate(&model, &chosen(dimensions), 1)?;
        let spread = |metrics: &motes::search::run::Metrics| metrics.get("spread").copied();
        let before = spread(&instance.metrics()?).ok_or("no spread")?;
        instance.run(TICKS)?;
        let after = spread(&instance.metrics()?).ok_or("no spread")?;
        assert!(
            after < before,
            "{dimensions} dimensions: the spread went from {before} to {after}"
        );
    }
    Ok(())
}

#[test]
fn counts_the_contacts_a_brute_force_search_over_every_pair_finds() -> TestResult {
    let model = model_by_id("particles")?;
    for dimensions in DIMENSIONS {
        let mut instance = instantiate(&model, &chosen(dimensions), 2)?;
        instance.run(TICKS)?;
        let values = resolve_values(&model, &chosen(dimensions))?;
        let radius = values.number("radius")?;
        let extent = values.number("size")?;
        let contacts = instance.metrics()?.get("contacts").copied().ok_or("no contacts")?;
        let world = instance.world()?;
        assert_eq!(f64::from(u32::try_from(world.space().dimensions())?), dimensions);
        let slots = world.living_slots(KIND)?;
        let mut pairs = 0.0;
        for &a in &slots {
            let here = world.position_of(KIND, a)?;
            for &b in &slots {
                let there = world.position_of(KIND, b)?;
                // Every axis wraps, so each difference is taken the shorter way round.
                let squared: f64 = here
                    .iter()
                    .zip(&there)
                    .map(|(x, y)| {
                        let direct = (x - y).abs();
                        let delta = motes::js::min(direct, extent - direct);
                        delta * delta
                    })
                    .sum();
                if a != b && squared <= radius * radius {
                    pairs += 1.0;
                }
            }
        }
        assert!(pairs > 0.0, "{dimensions} dimensions: no sphere touches another");
        assert_eq!(contacts, pairs, "{dimensions} dimensions");
    }
    Ok(())
}

#[test]
fn resumes_from_a_snapshot_to_the_same_bytes() -> TestResult {
    let model = model_by_id("particles")?;
    for dimensions in DIMENSIONS {
        let mut straight = instantiate(&model, &chosen(dimensions), 3)?;
        straight.run(TICKS)?;
        let mut paused = instantiate(&model, &chosen(dimensions), 3)?;
        paused.run(PAUSE)?;
        let bytes = paused.serialise()?;
        let mut resumed = instantiate(&model, &chosen(dimensions), 3)?;
        resumed.load(&bytes)?;
        resumed.run(TICKS - PAUSE)?;
        assert_eq!(resumed.serialise()?, straight.serialise()?, "{dimensions} dimensions");
    }
    Ok(())
}
