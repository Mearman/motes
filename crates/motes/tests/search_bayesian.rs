//! Bayesian optimisation: the stated results against random search, determinism, resumption and the shape of its proposals.
//!
//! How the budgets and thresholds were chosen: each problem was run on search seeds 1 to 10 with one replicate and one candidate per batch. The threshold is the known minimum plus twice the worst gap of the ten runs, rounded up. The tests run seeds 1 to 5 and also require the Bayesian result to be strictly better than random search at the same budget on every one of them. Branin (minimum 0.397887) in 30 evaluations: Bayesian worst 0.422, so threshold 0.45; random search over the same seeds 0.43 at best and 10.8 at worst. The one-dimensional function `-(1.4 - 3x) sin(18x)` on `[0, 1.2]` (minimum -1.48907, with about six local minima) in 15 evaluations: Bayesian worst -1.471, so threshold -1.45; random search -0.89 at worst.

use motes::search::linear_algebra::times;
use motes::search::run::{SearchOptions, SearchResult, resume_from, run_search};
use motes::search::searcher::{Evaluation, Searcher, SearcherContext};
use motes::search::searchers::bayesian::{BayesianOptions, BayesianSearcher};
use motes::search::searchers::random::RandomSearcher;
use motes_fixtures::benchmarks::{Benchmark, MULTIMODAL_1D_MINIMUM, branin, multimodal_1d};
use std::sync::Arc;

type TestResult = Result<(), Box<dyn std::error::Error>>;

const SEEDS: [u32; 5] = [1, 2, 3, 4, 5];

struct Problem {
    name: &'static str,
    benchmark: Benchmark,
    budget: usize,
    threshold: f64,
}

fn problems() -> Vec<Problem> {
    vec![
        Problem { name: "Branin", benchmark: branin(), budget: 30, threshold: 0.45 },
        Problem {
            name: "a one-dimensional multimodal function",
            benchmark: multimodal_1d(),
            budget: 15,
            threshold: -1.45,
        },
    ]
}

fn search_options(problem: &Benchmark, budget: usize, seed: u32, bayesian: bool) -> SearchOptions {
    let mut options = SearchOptions::new(
        problem.space.clone(),
        problem.objectives.clone(),
        Arc::new(move |context| {
            if bayesian {
                Ok(Box::new(BayesianSearcher::new(BayesianOptions::new(context.clone()))?))
            } else {
                Ok(Box::new(RandomSearcher::new(context.clone())?))
            }
        }),
        Arc::clone(&problem.evaluate),
        budget,
        1,
        seed,
    );
    options.batch_size = 1;
    options
}

fn best(result: &SearchResult) -> f64 {
    result
        .evaluations
        .iter()
        .filter_map(|e| e.objectives.first().copied())
        .fold(f64::INFINITY, motes::js::min)
}

#[test]
fn reaches_its_stated_result_and_beats_random_search_on_every_seed() -> TestResult {
    for problem in problems() {
        let mut failures = Vec::new();
        for seed in SEEDS {
            let bayesian =
                best(&run_search(&search_options(&problem.benchmark, problem.budget, seed, true))?);
            let random = best(&run_search(&search_options(
                &problem.benchmark,
                problem.budget,
                seed,
                false,
            ))?);
            if bayesian.is_nan() || bayesian >= problem.threshold || bayesian >= random {
                failures.push(format!("seed {seed}: bayesian {bayesian} random {random}"));
            }
        }
        assert!(failures.is_empty(), "{}: {failures:?}", problem.name);
    }
    Ok(())
}

#[test]
fn finds_the_one_dimensional_minimum_to_the_known_value() -> TestResult {
    let problem = multimodal_1d();
    let found = best(&run_search(&search_options(&problem, 15, 1, true))?);
    assert!((found - MULTIMODAL_1D_MINIMUM).abs() < 0.005, "{found}");
    Ok(())
}

fn short(seed: u32) -> SearchOptions {
    search_options(&multimodal_1d(), 12, seed, true)
}

#[test]
fn gives_the_same_log_for_the_same_seed_and_a_different_one_for_another() -> TestResult {
    let a = run_search(&short(4))?;
    let b = run_search(&short(4))?;
    let c = run_search(&short(5))?;
    assert_eq!(a.log, b.log);
    assert_ne!(a.log, c.log);
    Ok(())
}

#[test]
fn resumes_from_prefixes_of_its_log_inside_the_design_and_after_it() -> TestResult {
    let full = run_search(&short(2))?;
    for cut in [1, 3, 4, 7, full.log.len() - 1] {
        let prefix = full.log.get(..cut).ok_or("a prefix")?;
        assert_eq!(resume_from(&short(2), prefix)?.log, full.log, "resumed from {cut} records");
    }
    Ok(())
}

fn value_of(
    benchmark: &Benchmark,
    candidate: &motes::search::parameter::Candidate,
) -> Result<f64, motes::Error> {
    (benchmark.evaluate)(&candidate.values, 0)?
        .get("value")
        .copied()
        .ok_or_else(|| motes::Error::Range("no value".to_owned()))
}

fn step(
    searcher: &mut BayesianSearcher,
    benchmark: &Benchmark,
    count: usize,
) -> Result<(), motes::Error> {
    let mut results = Vec::new();
    for candidate in searcher.ask(count)? {
        let value = value_of(benchmark, &candidate)?;
        results.push(Evaluation { candidate, objectives: vec![value] });
    }
    searcher.tell(&results)
}

#[test]
fn restores_from_state_through_json_to_the_same_continuation() -> TestResult {
    let problem = multimodal_1d();
    let context = SearcherContext { space: problem.space.clone(), objective_count: 1, seed: 9 };
    let mut live = BayesianSearcher::new(BayesianOptions::new(context.clone()))?;
    for count in [2, 2, 2, 1, 1] {
        step(&mut live, &problem, count)?;
    }
    let saved: serde_json::Value = serde_json::from_str(&serde_json::to_string(&live.state())?)?;
    let mut restored = BayesianSearcher::from_state(BayesianOptions::new(context), &saved)?;
    for count in [1, 3, 1] {
        step(&mut live, &problem, count)?;
        step(&mut restored, &problem, count)?;
    }
    assert_eq!(restored.state(), live.state());
    assert_eq!(restored.ask(2)?, live.ask(2)?);
    Ok(())
}

#[test]
fn restores_a_design_in_progress_with_candidates_still_awaiting_results() -> TestResult {
    let problem = multimodal_1d();
    let context = SearcherContext { space: problem.space, objective_count: 1, seed: 3 };
    let mut live = BayesianSearcher::new(BayesianOptions::new(context.clone()))?;
    let asked = live.ask(2)?;
    let mut restored = BayesianSearcher::from_state(BayesianOptions::new(context), &live.state())?;
    assert_eq!(restored.ask(1)?, live.ask(1)?);
    let first = asked.into_iter().next().ok_or("no candidate")?;
    restored.tell(&[Evaluation { candidate: first, objectives: vec![0.0] }])?;
    let observations =
        restored.state().get("observations").and_then(serde_json::Value::as_array).map(Vec::len);
    assert_eq!(observations, Some(1));
    Ok(())
}

/// A searcher past its design, holding the observations of a smooth bowl on the Branin space.
fn trained(
    options: impl FnOnce(BayesianOptions) -> BayesianOptions,
) -> Result<BayesianSearcher, motes::Error> {
    let space = branin().space;
    let context = SearcherContext { space, objective_count: 1, seed: 6 };
    let mut searcher = BayesianSearcher::new(options(BayesianOptions::new(context)))?;
    for _ in 0..3 {
        let mut results = Vec::new();
        for candidate in searcher.ask(3)? {
            let x = candidate.values.number("x1")?;
            let y = candidate.values.number("x2")?;
            let value = times(x - 2.0, x - 2.0) + times(y - 8.0, y - 8.0);
            results.push(Evaluation { candidate, objectives: vec![value] });
        }
        searcher.tell(&results)?;
    }
    Ok(searcher)
}

#[test]
fn builds_a_batch_of_distinct_points_each_assuming_the_earlier_ones_are_evaluated() -> TestResult {
    let batch = trained(|options| options)?.ask(4)?;
    assert_eq!(batch.len(), 4);
    let distinct: std::collections::BTreeSet<String> = batch
        .iter()
        .map(|candidate| serde_json::to_string(&candidate.values))
        .collect::<Result<_, _>>()?;
    assert_eq!(distinct.len(), 4);
    Ok(())
}

#[test]
fn proposes_nothing_while_earlier_candidates_still_await_results() -> TestResult {
    let mut searcher = trained(|options| options)?;
    assert_eq!(searcher.ask(2)?.len(), 2);
    assert_eq!(searcher.ask(2)?.len(), 0);
    Ok(())
}

#[test]
fn issues_consecutive_ids_across_the_design_and_the_proposals() -> TestResult {
    let ids: Vec<u64> =
        trained(|options| options)?.ask(3)?.iter().map(|candidate| candidate.id).collect();
    assert_eq!(ids, [9, 10, 11]);
    Ok(())
}

#[test]
fn rejects_bad_options_several_objectives_unknown_or_repeated_results_and_a_state_that_does_not_fit()
-> TestResult {
    let context = SearcherContext { space: branin().space, objective_count: 1, seed: 1 };
    let two_objectives = SearcherContext { objective_count: 2, ..context.clone() };
    assert!(BayesianSearcher::new(BayesianOptions::new(two_objectives)).is_err());
    assert!(
        BayesianSearcher::new(BayesianOptions::new(context.clone()).with_initial_samples(1))
            .is_err()
    );
    assert!(
        BayesianSearcher::new(BayesianOptions::new(context.clone()).with_candidate_count(0))
            .is_err()
    );
    let mut searcher = BayesianSearcher::new(BayesianOptions::new(context.clone()))?;
    let candidate = searcher.ask(1)?.into_iter().next().ok_or("no candidate")?;
    let mut unknown = candidate.clone();
    unknown.id = 99;
    assert!(searcher.tell(&[Evaluation { candidate: unknown, objectives: vec![0.0] }]).is_err());
    assert!(
        searcher
            .tell(&[Evaluation { candidate: candidate.clone(), objectives: vec![0.0, 1.0] }])
            .is_err()
    );
    searcher.tell(&[Evaluation { candidate: candidate.clone(), objectives: vec![0.0] }])?;
    assert!(searcher.tell(&[Evaluation { candidate, objectives: vec![0.0] }]).is_err());
    let mut broken = searcher.state();
    broken.as_object_mut().ok_or("a state object")?.insert(
        "observations".to_owned(),
        serde_json::json!([{ "point": [0.1], "objective": 0.0 }]),
    );
    assert!(BayesianSearcher::from_state(BayesianOptions::new(context), &broken).is_err());
    Ok(())
}
