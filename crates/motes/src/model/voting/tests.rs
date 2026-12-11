use super::*;
use crate::model::instantiate;
use crate::model::testing::{
    TestResult, deterministic_and_seed_sensitive, mean, measure, metric, resumes_identically, same,
    series,
};

const SEEDS: [u32; 8] = [1, 2, 3, 4, 5, 6, 7, 8];

/// The mean of a metric over seeds at a tick, for a model with chosen values.
fn mean_at(values: &Values, ticks: u64, name: &str) -> Result<f64> {
    let model = voting()?;
    let mut found = Vec::new();
    for seed in SEEDS {
        let mut instance = instantiate(&model, values, seed)?;
        instance.world.run(ticks)?;
        found.push(measure(&mut instance, name)?);
    }
    Ok(mean(&found))
}

#[test]
fn consensus_is_absorbing_under_both_rules() -> TestResult {
    for rule in [VOTER, MAJORITY] {
        for share in [0.0, 1.0] {
            let values = Values::new().with("rule", rule).with("initial_share", share);
            for seed in SEEDS {
                let mut instance = instantiate(&voting()?, &values, seed)?;
                instance.world.run(30)?;
                let metrics = instance.metrics()?;
                assert!(same(metric(&metrics, "consensus")?, 1.0), "{rule} {share} seed {seed}");
                assert!(same(metric(&metrics, "share")?, share), "{rule} {share} seed {seed}");
                assert!(same(metric(&metrics, "interface")?, 0.0));
            }
        }
    }
    Ok(())
}

#[test]
fn domain_boundaries_fall_over_time_under_the_voter_rule() -> TestResult {
    // Measured means over these 8 seeds: the share of disagreeing neighbour pairs is 0.50 at the start, 0.22 at tick 100 and 0.12 at tick 250 (several runs have reached consensus by then).
    let values = Values::new();
    let start = mean_at(&values, 0, "interface")?;
    let early = mean_at(&values, 100, "interface")?;
    let late = mean_at(&values, 250, "interface")?;
    assert!(start > 0.45, "{start}");
    assert!(early < start * 0.6, "{start} then {early}");
    assert!(late < early * 0.9, "{early} then {late}");
    Ok(())
}

#[test]
fn a_small_world_reaches_consensus_under_the_voter_rule() -> TestResult {
    // Measured: on a lattice 8 cells a side every seed here reaches consensus between tick 6 and tick 45, so 600 ticks is a wide margin.
    let values = Values::new().with("size", 8.0);
    let reached = mean_at(&values, 600, "consensus")?;
    assert_eq!(reached, 1.0);
    Ok(())
}

#[test]
fn under_majority_rule_a_majority_start_grows() -> TestResult {
    // Measured over these seeds: from starting shares of 0.57 to 0.62 the share is 0.81 to 0.98 after 30 ticks, 0.88 on average.
    let model = voting()?;
    let values = Values::new().with("rule", MAJORITY).with("initial_share", 0.6);
    for seed in SEEDS {
        let shares = series(&model, &values, seed, 30, "share")?;
        let (start, end) = (
            shares.first().copied().unwrap_or(f64::NAN),
            shares.last().copied().unwrap_or(f64::NAN),
        );
        assert!(end > start, "seed {seed}: {start} to {end}");
    }
    assert!(mean_at(&values, 30, "share")? > 0.8);
    Ok(())
}

#[test]
fn under_majority_rule_the_minority_shrinks_the_same_way() -> TestResult {
    // Measured over these seeds: from a share near 0.4 the minority's share is 0.02 to 0.22 after 30 ticks, 0.12 on average.
    let values = Values::new().with("rule", MAJORITY).with("initial_share", 0.4);
    assert!(mean_at(&values, 30, "share")? < 0.2);
    Ok(())
}

#[test]
fn the_voter_rule_does_not_favour_a_majority() -> TestResult {
    // The voter model's share is a martingale, so on average a 0.6 start stays at 0.6 where the majority rule drives it up. Measured over 40 seeds on a lattice 16 cells a side after 20 ticks: 0.62 on average under the voter rule, 0.91 under the majority rule; single runs range from 0.20 to 0.98, so the test averages many seeds.
    let model = voting()?;
    let mean_over_seeds = |rule: &str| -> Result<f64> {
        let values = Values::new().with("size", 16.0).with("initial_share", 0.6).with("rule", rule);
        let mut found = Vec::new();
        for seed in 1..=40 {
            let mut instance = instantiate(&model, &values, seed)?;
            instance.world.run(20)?;
            found.push(measure(&mut instance, "share")?);
        }
        Ok(mean(&found))
    };
    assert!((mean_over_seeds(VOTER)? - 0.6).abs() < 0.1);
    assert!(mean_over_seeds(MAJORITY)? > 0.85);
    Ok(())
}

#[test]
fn an_unknown_rule_is_refused() {
    assert!(voting_spec(&Values::new().with("size", 8.0).with("rule", "anarchy"), 1).is_err());
}

#[test]
fn it_is_deterministic_for_a_seed_and_varies_across_seeds() -> TestResult {
    for rule in [VOTER, MAJORITY] {
        assert_eq!(
            deterministic_and_seed_sensitive(&voting()?, &Values::new().with("rule", rule), 30)?,
            (true, true),
            "{rule}"
        );
    }
    Ok(())
}

#[test]
fn it_resumes_from_a_snapshot_to_the_uninterrupted_run() -> TestResult {
    for rule in [VOTER, MAJORITY] {
        let values = Values::new().with("size", 16.0).with("rule", rule);
        assert!(resumes_identically(&voting()?, voting_spec, &values, 5, 60, 20)?, "{rule}");
    }
    Ok(())
}
