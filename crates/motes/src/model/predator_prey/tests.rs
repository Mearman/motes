use super::*;
use crate::model::testing::{
    TestResult, after, deterministic_and_seed_sensitive, mean, measure, metric, never_rises,
    resumes_identically, series,
};
use crate::model::{ModelDefinition, instantiate};

const SEEDS: [u32; 6] = [1, 2, 3, 4, 5, 6];
/// Long enough for several cycles of the default parameters.
const LONG_RUN: u64 = 1200;
const MIN_BALANCE: f64 = 1000.0;
const MAX_SHEEP: f64 = 330.0;
const MAX_WOLVES: f64 = 240.0;

#[test]
fn both_populations_persist_over_several_seeds() -> TestResult {
    // Measured over 1500 ticks and 8 seeds: sheep between 13 and 108 and wolves between 2 and 80, so neither dies out and neither runs away; the upper bounds here are about three times those maxima.
    let model = predator_prey()?;
    for seed in SEEDS {
        let sheep = series(&model, &Values::new(), seed, LONG_RUN, "sheep")?;
        let wolves = series(&model, &Values::new(), seed, LONG_RUN, "wolves")?;
        assert!(sheep.iter().all(|&count| count > 0.0), "seed {seed}: sheep went extinct");
        assert!(wolves.iter().all(|&count| count > 0.0), "seed {seed}: wolves went extinct");
        assert!(sheep.iter().all(|&count| count < MAX_SHEEP), "seed {seed}: the sheep ran away");
        assert!(wolves.iter().all(|&count| count < MAX_WOLVES), "seed {seed}: the wolves ran away");
    }
    Ok(())
}

/// The first tick at which a series is zero.
fn extinction(counts: &[f64]) -> Option<usize> {
    counts.iter().position(|&count| count == 0.0)
}

/// A world in which no eaten patch ever regrows: every patch that starts bare waits out a timer longer than any run here.
fn without_regrowth(model: &ModelDefinition, seed: u32) -> Result<ModelInstance> {
    let mut instance =
        instantiate(model, &Values::new().with("regrowth_time", REGROWTH_MAX), seed)?;
    for cell in 0..instance.space.cell_count() {
        instance.world_mut()?.write(PATCH, cell, TIMER, 1e9)?;
    }
    Ok(instance)
}

#[test]
fn without_regrowth_the_sheep_go_extinct_and_then_the_wolves() -> TestResult {
    let model = predator_prey()?;
    for seed in SEEDS {
        let mut instance = without_regrowth(&model, seed)?;
        let (mut sheep, mut wolves, mut grass) = (Vec::new(), Vec::new(), Vec::new());
        for _ in 0..400 {
            instance.step()?;
            let found = instance.metrics()?;
            sheep.push(metric(&found, "sheep")?);
            wolves.push(metric(&found, "wolves")?);
            grass.push(metric(&found, "grass")?);
        }
        assert!(never_rises(&grass), "seed {seed}: grass grew back");
        let (Some(sheep), Some(wolves)) = (extinction(&sheep), extinction(&wolves)) else {
            return Err(format!("seed {seed}: a population survived 400 ticks").into());
        };
        assert!(sheep < wolves, "seed {seed}: sheep gone at {sheep}, wolves at {wolves}");
    }
    Ok(())
}

/// How much more `follower` resembles `leader` some ticks later than `leader` resembles `follower` some ticks later, summed over lags of 1 to `span` ticks, for series centred on their means: positive when `follower` trails `leader`.
fn lead_balance(leader: &[f64], follower: &[f64], span: usize) -> f64 {
    let centred = |counts: &[f64]| {
        let average = mean(counts);
        counts.iter().map(|count| count - average).collect::<Vec<f64>>()
    };
    let (leader, follower) = (centred(leader), centred(follower));
    let covariance = |first: &[f64], second: &[f64], lag: usize| -> f64 {
        first.iter().zip(second.iter().skip(lag)).map(|(a, b)| a * b).sum()
    };
    (1..=span)
        .map(|lag| covariance(&leader, &follower, lag) - covariance(&follower, &leader, lag))
        .sum()
}

#[test]
fn wolf_cycles_lag_the_sheep_cycles() -> TestResult {
    // Over lags of up to 40 ticks, the wolves' count resembles the sheep's count some ticks earlier more than the reverse. Measured per tick of run over these seeds: 2363 to 4398, so the floor is set at about half the smallest.
    let model = predator_prey()?;
    let mut balances = Vec::new();
    for seed in SEEDS {
        let sheep = series(&model, &Values::new(), seed, LONG_RUN, "sheep")?;
        let wolves = series(&model, &Values::new(), seed, LONG_RUN, "wolves")?;
        let balance = lead_balance(after(&sheep, 50)?, after(&wolves, 50)?, 40);
        balances.push(balance / js::usize_to_f64(sheep.len()));
    }
    assert!(balances.iter().all(|&balance| balance > MIN_BALANCE), "balances {balances:?}");
    Ok(())
}

#[test]
fn eaten_grass_regrows_after_exactly_the_regrowth_time() -> TestResult {
    let model = predator_prey()?;
    let values = Values::new().with("initial_sheep", 0.0).with("initial_wolves", 0.0);
    let mut instance = instantiate(&model, &values, 1)?;
    // The world starts with half its patches eaten: eat one more by hand and time it.
    instance.world_mut()?.write(PATCH, 0, GRASS, 0.0)?;
    instance.world_mut()?.write(PATCH, 0, TIMER, 5.0)?;
    for tick in 1..=4 {
        instance.step()?;
        assert_eq!(instance.world()?.read(PATCH, 0, GRASS)?, 0.0, "tick {tick}");
    }
    instance.step()?;
    assert_eq!(instance.world()?.read(PATCH, 0, GRASS)?, 1.0);
    Ok(())
}

#[test]
fn a_wolf_eats_a_sheep_it_meets_and_gains_its_energy() -> TestResult {
    // A lattice of eight cells a side with a sheep on every cell and no grass, so the sheep cannot eat and one wolf hunts them.
    let model = predator_prey()?;
    let values = Values::new()
        .with("size", 8.0)
        .with("initial_sheep", 0.0)
        .with("initial_wolves", 0.0)
        .with("wolf_reproduction", 0.0)
        .with("sheep_reproduction", 0.0);
    let mut meals = 0;
    for seed in 1..=8 {
        let mut instance = instantiate(&model, &values, seed)?;
        for cell in 0..64 {
            instance.world_mut()?.write(PATCH, cell, GRASS, 0.0)?;
            instance.world_mut()?.write(PATCH, cell, TIMER, REGROWTH_MAX)?;
            let position = instance.space.centre_of(cell)?;
            instance.world_mut()?.spawn(SHEEP, &SpawnInit::at(position).with(ENERGY, 1000.0))?;
        }
        let position = instance.space.centre_of(0)?;
        instance.world_mut()?.spawn(WOLF, &SpawnInit::at(position).with(ENERGY, 10.0))?;
        instance.step()?;
        let ate = instance.world()?.count(SHEEP)? == 63;
        assert!(ate || instance.world()?.count(SHEEP)? == 64, "seed {seed}");
        let meal = if ate { WOLF_GAIN_DEFAULT } else { 0.0 };
        assert_eq!(instance.world()?.total(WOLF, ENERGY)?, 10.0 - UPKEEP + meal, "seed {seed}");
        meals += i32::from(ate);
    }
    assert!(meals > 0, "no wolf ever met a sheep");
    Ok(())
}

#[test]
fn it_is_deterministic_for_a_seed_and_varies_across_seeds() -> TestResult {
    assert_eq!(
        deterministic_and_seed_sensitive(&predator_prey()?, &Values::new(), 60)?,
        (true, true)
    );
    Ok(())
}

#[test]
fn it_resumes_from_a_snapshot_to_the_uninterrupted_run() -> TestResult {
    let values = Values::new().with("size", 16.0).with("initial_sheep", 50.0);
    assert!(resumes_identically(&predator_prey()?, predator_prey_spec, &values, 3, 60, 25)?);
    Ok(())
}

#[test]
fn metrics_count_the_animals_and_the_grown_patches() -> TestResult {
    let mut instance = instantiate(&predator_prey()?, &Values::new(), 1)?;
    assert_eq!(measure(&mut instance, "sheep")?, 100.0);
    assert_eq!(measure(&mut instance, "wolves")?, 30.0);
    let grass = measure(&mut instance, "grass")?;
    assert!(grass > 0.0 && grass < 1024.0);
    Ok(())
}
