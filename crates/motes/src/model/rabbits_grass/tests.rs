use super::*;
use crate::model::instantiate;
use crate::model::testing::{
    TestResult, after, deterministic_and_seed_sensitive, last, mean, never_rises,
    resumes_identically, same, series,
};

const SEEDS: [u32; 6] = [1, 2, 3, 4, 5, 6];
/// Ticks after which the population has settled round its carrying capacity.
const SETTLED: usize = 150;
const RUN: u64 = 400;

#[test]
fn the_population_settles_in_a_range_over_several_seeds() -> TestResult {
    // Measured over these 6 seeds, every tick from 150 to 400: the mean population is 119 to 122 and single counts lie between 95 and 144. The bounds are set about 20 outside the extremes.
    let model = rabbits_grass()?;
    for seed in SEEDS {
        let rabbits = series(&model, &Values::new(), seed, RUN, "rabbits")?;
        let settled = after(&rabbits, SETTLED)?;
        let average = mean(settled);
        assert!((100.0..=135.0).contains(&average), "seed {seed}: mean {average}");
        assert!(settled.iter().all(|&count| (80.0..=165.0).contains(&count)), "seed {seed}");
    }
    Ok(())
}

#[test]
fn without_grass_the_rabbits_die_out() -> TestResult {
    // A founder holds at most birth_threshold - 1 energy and pays one a tick, so none outlives that many ticks.
    let model = rabbits_grass()?;
    let values = Values::new().with("initial_grass", 0.0).with("grass_growth", 0.0);
    for seed in SEEDS {
        let rabbits = series(&model, &values, seed, 16, "rabbits")?;
        assert!(never_rises(&rabbits), "seed {seed}: the population grew");
        assert_eq!(rabbits.last().copied(), Some(0.0), "seed {seed}");
    }
    Ok(())
}

#[test]
fn grass_that_gives_no_energy_cannot_make_the_population_grow() -> TestResult {
    let model = rabbits_grass()?;
    let values = Values::new().with("grass_energy", 0.0);
    for seed in SEEDS {
        let rabbits = series(&model, &values, seed, 40, "rabbits")?;
        assert!(never_rises(&rabbits), "seed {seed}");
        assert_eq!(rabbits.last().copied(), Some(0.0), "seed {seed}");
    }
    Ok(())
}

#[test]
fn a_birth_costs_energy_and_leaves_half_the_cost_to_the_offspring() -> TestResult {
    let values = Values::new()
        .with("initial_rabbits", 0.0)
        .with("initial_grass", 0.0)
        .with("grass_growth", 0.0);
    let mut instance = instantiate(&rabbits_grass()?, &values, 1)?;
    let position = instance.space.centre_of(0)?;
    instance.world_mut()?.spawn(RABBIT, &SpawnInit::at(position).with(ENERGY, 20.0))?;
    instance.step()?;
    assert_eq!(instance.world()?.count(RABBIT)?, 2);
    // 20 less the upkeep of 1 is 19, which reaches the threshold of 12: the parent pays 6 and the offspring starts with 3.
    assert!(same(instance.world()?.total(RABBIT, ENERGY)?, 19.0 - COST_DEFAULT / 2.0));
    Ok(())
}

#[test]
fn a_rabbit_that_eats_regains_the_grass_energy_and_leaves_a_bare_patch() -> TestResult {
    let values = Values::new()
        .with("size", 8.0)
        .with("initial_rabbits", 0.0)
        .with("initial_grass", 1.0)
        .with("grass_growth", 0.0);
    let mut instance = instantiate(&rabbits_grass()?, &values, 1)?;
    let position = instance.space.centre_of(0)?;
    instance.world_mut()?.spawn(RABBIT, &SpawnInit::at(position).with(ENERGY, 5.0))?;
    instance.step()?;
    assert_eq!(instance.world()?.total(PATCH, GRASS)?, 63.0);
    assert!(same(instance.world()?.total(RABBIT, ENERGY)?, 5.0 - UPKEEP + GRASS_ENERGY_DEFAULT));
    Ok(())
}

#[test]
fn bare_patches_regrow_at_the_stated_rate() -> TestResult {
    // With no rabbits and every patch bare, each of the 1024 patches regrows with probability grass_growth in the first tick: the count lies within 5 standard deviations of the expectation.
    let values =
        Values::new().with("size", 32.0).with("initial_rabbits", 0.0).with("initial_grass", 0.0);
    let grass = series(&rabbits_grass()?, &values, 1, 1, "grass")?;
    let patches = 1024.0;
    let expected = patches * GROWTH_DEFAULT;
    let deviation = (patches * GROWTH_DEFAULT * (1.0 - GROWTH_DEFAULT)).sqrt();
    let grown = last(&grass, "the grass")?;
    assert!((grown - expected).abs() < 5.0 * deviation, "{grown} against {expected}");
    Ok(())
}

#[test]
fn it_is_deterministic_for_a_seed_and_varies_across_seeds() -> TestResult {
    assert_eq!(
        deterministic_and_seed_sensitive(&rabbits_grass()?, &Values::new(), 60)?,
        (true, true)
    );
    Ok(())
}

#[test]
fn it_resumes_from_a_snapshot_to_the_uninterrupted_run() -> TestResult {
    let values = Values::new().with("size", 16.0).with("initial_rabbits", 40.0);
    assert!(resumes_identically(&rabbits_grass()?, rabbits_grass_spec, &values, 4, 80, 30)?);
    Ok(())
}
