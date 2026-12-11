use super::*;
use crate::model::instantiate;
use crate::model::testing::{
    TestResult, deterministic_and_seed_sensitive, mean, measure, resumes_identically,
};

const SEEDS: [u32; 6] = [1, 2, 3, 4, 5, 6];
const RUN: u64 = 200;

/// The mean trait after `ticks`, for each seed.
fn final_means(values: &Values, ticks: u64) -> Result<Vec<f64>> {
    let model = evolution()?;
    let mut means = Vec::new();
    for seed in SEEDS {
        let mut instance = instantiate(&model, values, seed)?;
        instance.world.run(ticks)?;
        means.push(measure(&mut instance, "mean_trait")?);
    }
    Ok(means)
}

#[test]
fn the_mean_trait_climbs_to_the_optimum_from_below() -> TestResult {
    // Measured: from a mean of 0.2 the mean after 200 ticks is 0.474 to 0.492 on these seeds.
    let means = final_means(&Values::new().with("initial_trait", 0.2), RUN)?;
    assert!(means.iter().all(|&found| (0.4..=0.6).contains(&found)), "{means:?}");
    Ok(())
}

#[test]
fn the_mean_trait_falls_to_the_optimum_from_above() -> TestResult {
    // Measured on seeds 1 and 2: from a mean of 0.8 the mean after 300 ticks is 0.50 to 0.51; the bounds are wide enough for 200.
    let means = final_means(&Values::new().with("initial_trait", 0.8), RUN)?;
    assert!(means.iter().all(|&found| (0.4..=0.6).contains(&found)), "{means:?}");
    Ok(())
}

#[test]
fn the_population_persists_while_it_adapts() -> TestResult {
    // Measured: from 300 founders the population dips to between 74 and 101 on these seeds before recovering.
    let model = evolution()?;
    for seed in SEEDS {
        let mut instance = instantiate(&model, &Values::new(), seed)?;
        for _ in 0..RUN {
            instance.world.step()?;
            assert!(measure(&mut instance, "population")? > 40.0, "seed {seed}");
        }
    }
    Ok(())
}

/// The traits of every organism, read from a world.
fn all_traits(instance: &mut ModelInstance) -> Result<Vec<f64>> {
    let cells = instance.space.cell_count();
    traits(&mut instance.world, cells)
}

#[test]
fn without_mutation_no_new_trait_appears_and_the_variance_collapses() -> TestResult {
    // With no mutation every organism's trait is a founder's, so the range of traits can only narrow; selection then removes the founders far from the optimum. The variance does not fall at every tick (it rises at 3 to 13 of 200 ticks, as removing a central organism can widen the spread), but over these seeds it never exceeds 1.07 times its start (the bound is 1.15) and ends below 0.0003, from about 0.01.
    let model = evolution()?;
    let values = Values::new().with("mutation", 0.0);
    for seed in SEEDS {
        let mut instance = instantiate(&model, &values, seed)?;
        let founders = all_traits(&mut instance)?;
        let (low, high) = (
            founders.iter().copied().fold(f64::INFINITY, js::min),
            founders.iter().copied().fold(f64::NEG_INFINITY, js::max),
        );
        let start = measure(&mut instance, "variance")?;
        for _ in 0..RUN {
            instance.world.step()?;
            let now = all_traits(&mut instance)?;
            assert!(now.iter().all(|&found| found >= low && found <= high), "seed {seed}");
            assert!(measure(&mut instance, "variance")? < start * 1.15, "seed {seed}");
        }
        assert!(measure(&mut instance, "variance")? < start / 10.0, "seed {seed}");
    }
    Ok(())
}

#[test]
fn selection_holds_the_variance_below_what_flat_fitness_allows() -> TestResult {
    // Measured after 200 ticks over these seeds: 0.0008 to 0.0012 under selection and 0.008 to 0.013 with flat fitness.
    let model = evolution()?;
    let mut selected = Vec::new();
    let mut flat = Vec::new();
    for seed in SEEDS {
        for (values, into) in
            [(Values::new(), &mut selected), (Values::new().with("selection", 0.0), &mut flat)]
        {
            let mut instance = instantiate(&model, &values, seed)?;
            instance.world.run(RUN)?;
            into.push(measure(&mut instance, "variance")?);
        }
    }
    assert!(mean(&selected) * 4.0 < mean(&flat), "{selected:?} against {flat:?}");
    Ok(())
}

#[test]
fn flat_fitness_gives_drift_without_a_direction() -> TestResult {
    // Measured over these seeds: with selection 0 the mean after 200 ticks is 0.195 to 0.219 against founders at 0.19 to 0.21, a drift of up to 0.03 in either direction, where selection moves it by about 0.28.
    let values = Values::new().with("selection", 0.0);
    let means = final_means(&values, RUN)?;
    assert!(means.iter().all(|&found| (found - 0.2).abs() < 0.08), "{means:?}");
    let moved = final_means(&Values::new(), RUN)?;
    assert!(mean(&moved) - mean(&means) > 0.2, "{moved:?} against {means:?}");
    Ok(())
}

#[test]
fn an_offspring_inherits_its_parents_trait_exactly_without_mutation() -> TestResult {
    let values = Values::new().with("initial_population", 0.0).with("mutation", 0.0);
    let mut instance = instantiate(&evolution()?, &values, 1)?;
    let position = instance.space.centre_of(0)?;
    instance
        .world
        .spawn(ORGANISM, &SpawnInit::at(position).with(TRAIT, 0.37).with(ENERGY, 50.0))?;
    instance.world.step()?;
    assert_eq!(instance.world.count(ORGANISM)?, 2);
    assert!(all_traits(&mut instance)?.iter().all(|&found| js::equal(found, 0.37)));
    Ok(())
}

#[test]
fn an_offspring_inherits_its_parents_trait_plus_a_mutation_of_the_stated_size() -> TestResult {
    // Mutation is a sum of twelve uniform draws less six, scaled, so it has standard deviation `mutation` and stays within 6 times it. With 40 parents the offspring's traits differ from the parent's, average out near it and spread by about the mutation.
    let values = Values::new().with("initial_population", 0.0).with("mutation", MUTATION_MAX);
    let mut instance = instantiate(&evolution()?, &values, 1)?;
    for cell in 0..40 {
        let position = instance.space.centre_of(cell)?;
        instance
            .world
            .spawn(ORGANISM, &SpawnInit::at(position).with(TRAIT, 0.5).with(ENERGY, 50.0))?;
    }
    instance.world.step()?;
    let found = all_traits(&mut instance)?;
    assert_eq!(found.len(), 80);
    let children: Vec<f64> =
        found.iter().copied().filter(|&value| !js::equal(value, 0.5)).collect();
    assert_eq!(children.len(), 40, "every offspring differs from its parent");
    let (average, variance) = mean_and_variance(&children);
    assert!((average - 0.5).abs() < 0.05, "mean {average}");
    let expected = MUTATION_MAX * MUTATION_MAX;
    assert!((variance - expected).abs() < expected * 0.5, "variance {variance}");
    assert!(children.iter().all(|&value| (value - 0.5).abs() < 6.0 * MUTATION_MAX));
    Ok(())
}

#[test]
fn it_is_deterministic_for_a_seed_and_varies_across_seeds() -> TestResult {
    assert_eq!(deterministic_and_seed_sensitive(&evolution()?, &Values::new(), 60)?, (true, true));
    Ok(())
}

#[test]
fn it_resumes_from_a_snapshot_to_the_uninterrupted_run() -> TestResult {
    let values = Values::new().with("size", 16.0).with("initial_population", 100.0);
    assert!(resumes_identically(&evolution()?, evolution_spec, &values, 2, 80, 30)?);
    Ok(())
}
