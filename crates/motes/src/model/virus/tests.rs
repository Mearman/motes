use super::*;
use crate::model::instantiate;
use crate::model::testing::{
    TestResult, deterministic_and_seed_sensitive, mean, measure, never_rises, resumes_identically,
    same, series,
};
use crate::topology::Space;

const SEEDS: [u32; 8] = [1, 2, 3, 4, 5, 6, 7, 8];
const RUN: u64 = 200;

/// The attack rate at the end of a run.
fn attack(values: &Values, seed: u32) -> Result<f64> {
    let model = virus()?;
    let mut instance = instantiate(&model, values, seed)?;
    instance.run(RUN)?;
    measure(&mut instance, "attack_rate")
}

#[test]
fn there_is_no_outbreak_below_the_transmission_threshold() -> TestResult {
    // Measured over these seeds from the default four infections: a transmission of 0.02 ends with 1% to 4.8% of the nodes ever infected, against 93% to 100% at the default 0.25.
    for seed in SEEDS {
        let found = attack(&Values::new().with("transmission", 0.02), seed)?;
        assert!(found < 0.1, "seed {seed}: {found}");
    }
    Ok(())
}

#[test]
fn there_is_an_outbreak_above_it() -> TestResult {
    for seed in SEEDS {
        let found = attack(&Values::new(), seed)?;
        assert!(found > 0.6, "seed {seed}: {found}");
    }
    Ok(())
}

#[test]
fn the_population_is_conserved_and_each_state_only_flows_forward() -> TestResult {
    let model = virus()?;
    for seed in SEEDS {
        let susceptible = series(&model, &Values::new(), seed, 80, "susceptible")?;
        let recovered = series(&model, &Values::new(), seed, 80, "recovered")?;
        let population = series(&model, &Values::new(), seed, 80, "population")?;
        assert!(population.iter().all(|&found| same(found, NODES_DEFAULT)), "seed {seed}");
        assert!(never_rises(&susceptible), "seed {seed}");
        assert!(
            never_rises(&recovered.iter().map(|found| -found).collect::<Vec<f64>>()),
            "seed {seed}"
        );
    }
    Ok(())
}

/// The tick at which the infected count peaks.
fn peak_tick(values: &Values, seed: u32) -> Result<Option<usize>> {
    let infected = series(&virus()?, values, seed, 150, "infected")?;
    let peak = infected.iter().copied().fold(0.0, js::max);
    Ok(infected.iter().position(|&found| same(found, peak)))
}

#[test]
fn more_rewiring_brings_the_peak_sooner() -> TestResult {
    // Measured over these seeds: the infection peaks between tick 19 and tick 38 (28 on average) with a rewiring of 0.05 and between tick 12 and tick 14 (13.5) with 0.5, every run an outbreak; the bound asks for a drop of a third.
    let mut peaks = Vec::new();
    for rewiring in [0.05, 0.5] {
        let mut found = Vec::new();
        for seed in SEEDS {
            let values = Values::new().with("rewiring", rewiring);
            if attack(&values, seed)? > 0.5 {
                found.push(js::usize_to_f64(
                    peak_tick(&values, seed)?.ok_or("the infection never peaked")?,
                ));
            }
        }
        assert!(found.len() >= SEEDS.len() - 1, "rewiring {rewiring}: outbreaks {found:?}");
        peaks.push(mean(&found));
    }
    let [few, many] = peaks.as_slice() else {
        return Err("two rewirings were measured".into());
    };
    assert!(*many < few * 0.67, "{peaks:?}");
    Ok(())
}

#[test]
fn without_transmission_nobody_new_is_infected() -> TestResult {
    let model = virus()?;
    let values = Values::new().with("transmission", 0.0);
    for seed in SEEDS {
        let found = series(&model, &values, seed, 100, "attack_rate")?;
        assert!(found.iter().all(|&rate| same(rate, SEEDS_DEFAULT / NODES_DEFAULT)), "seed {seed}");
    }
    Ok(())
}

#[test]
fn the_network_keeps_its_links_under_any_rewiring() -> TestResult {
    // A ring where each node links to 2 on either side has 4 links a node, 2 directed edges each; rewiring swaps a link for another, so the count never changes.
    for rewiring in [0.0, 0.3, 1.0] {
        for seed in SEEDS {
            let mut rng = Rng::new(seed);
            let network = NetworkSpace::small_world(100, 2, rewiring, &mut rng)?;
            assert_eq!(
                network.topology().targets().len(),
                100 * 4,
                "rewiring {rewiring} seed {seed}"
            );
        }
    }
    Ok(())
}

#[test]
fn an_unrewired_ring_gives_every_node_the_nodes_either_side() -> TestResult {
    let mut rng = Rng::new(1);
    let network = NetworkSpace::small_world(20, 2, 0.0, &mut rng)?;
    assert_eq!(network.neighbours(0)?, vec![1, 2, 18, 19]);
    assert_eq!(network.neighbours(10)?, vec![8, 9, 11, 12]);
    Ok(())
}

#[test]
fn rewiring_changes_the_network_and_a_ring_too_small_is_refused() -> TestResult {
    let mut first = Rng::new(1);
    let mut second = Rng::new(1);
    let ring = NetworkSpace::small_world(40, 2, 0.0, &mut first)?;
    let rewired = NetworkSpace::small_world(40, 2, 0.5, &mut second)?;
    assert_ne!(ring.topology(), rewired.topology());
    assert!(NetworkSpace::small_world(5, 2, 0.0, &mut first).is_err());
    Ok(())
}

#[test]
fn it_is_deterministic_for_a_seed_and_varies_across_seeds() -> TestResult {
    assert_eq!(deterministic_and_seed_sensitive(&virus()?, &Values::new(), 30)?, (true, true));
    Ok(())
}

#[test]
fn it_resumes_from_a_snapshot_to_the_uninterrupted_run() -> TestResult {
    let values = Values::new().with("nodes", 100.0).with("rewiring", 0.2);
    assert!(resumes_identically(&virus()?, virus_spec, &values, 6, 50, 15)?);
    Ok(())
}
