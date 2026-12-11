//! CMA-ES: the stated results on the benchmark problems, the strategy parameters, boundary repair, determinism and resumption.
//!
//! How the budgets and thresholds were chosen: each configuration was run on search seeds 1 to 10 with one replicate in batches of 8, and the worst best objective of the ten was doubled and rounded up to one significant figure to give the threshold; the tests run seeds 1 to 5. The ellipsoid has weights from 1 to 1e6 and its optimum off the centre of `[-5, 5]^5`, so it is where the rank-one update shows. Measured worst of ten seeds (threshold): the 2-d sphere in 300 evaluations 5.5e-9 (2e-8); the 5-d sphere in 600 evaluations 7.0e-6 (2e-5); the ellipsoid in 2500 evaluations 7.9e-12 (2e-11); 2-d Rosenbrock in 1500 evaluations 1.8e-25 (4e-25); 2-d Rastrigin with a population of 100 in 3000 evaluations 5.4e-7 (2e-6), where the default population of 6 stalls in a local minimum.

use motes::search::run::{SearchOptions, SearchResult, resume_from, run_search};
use motes::search::searcher::{Evaluation, Searcher, SearcherContext};
use motes::search::searchers::cmaes::{
    CmaesOptions, CmaesSearcher, cmaes_parameters, reflect_unit,
};
use motes::{js, math};
use motes_fixtures::benchmarks::{Benchmark, ellipsoid, rastrigin, rosenbrock, sphere};
use std::sync::Arc;

type TestResult = Result<(), Box<dyn std::error::Error>>;

const SEEDS: [u32; 5] = [1, 2, 3, 4, 5];
const MODEL_BATCH: usize = 8;
const RASTRIGIN_POPULATION: usize = 100;

struct Case {
    name: &'static str,
    problem: Benchmark,
    population_size: Option<usize>,
    budget: usize,
    threshold: f64,
}

fn cases() -> Vec<Case> {
    vec![
        Case {
            name: "the 2-d sphere",
            problem: sphere(2),
            population_size: None,
            budget: 300,
            threshold: 2e-8,
        },
        Case {
            name: "the 5-d sphere",
            problem: sphere(5),
            population_size: None,
            budget: 600,
            threshold: 2e-5,
        },
        Case {
            name: "2-d Rosenbrock",
            problem: rosenbrock(2),
            population_size: None,
            budget: 1500,
            threshold: 4e-25,
        },
        Case {
            name: "the ill-conditioned 5-d ellipsoid",
            problem: ellipsoid(5),
            population_size: None,
            budget: 2500,
            threshold: 2e-11,
        },
        Case {
            name: "2-d Rastrigin with a large population",
            problem: rastrigin(2),
            population_size: Some(RASTRIGIN_POPULATION),
            budget: 3000,
            threshold: 2e-6,
        },
    ]
}

fn cmaes_options(context: &SearcherContext, population_size: Option<usize>) -> CmaesOptions {
    let options = CmaesOptions::new(context.clone());
    if let Some(size) = population_size { options.with_population_size(size) } else { options }
}

fn search_options(
    problem: &Benchmark,
    population_size: Option<usize>,
    budget: usize,
    seed: u32,
) -> SearchOptions {
    let mut options = SearchOptions::new(
        problem.space.clone(),
        problem.objectives.clone(),
        Arc::new(move |context| {
            Ok(Box::new(CmaesSearcher::new(cmaes_options(context, population_size))?))
        }),
        Arc::clone(&problem.evaluate),
        budget,
        1,
        seed,
    );
    options.batch_size = MODEL_BATCH;
    options
}

fn best_objective(result: &SearchResult) -> f64 {
    result
        .evaluations
        .iter()
        .filter_map(|e| e.objectives.first().copied())
        .fold(f64::INFINITY, js::min)
}

#[test]
fn reaches_its_stated_result_on_every_problem() -> TestResult {
    for case in cases() {
        let mut worst = 0.0_f64;
        for seed in SEEDS {
            let result = run_search(&search_options(
                &case.problem,
                case.population_size,
                case.budget,
                seed,
            ))?;
            worst = js::max(worst, best_objective(&result));
        }
        assert!(
            worst < case.threshold,
            "{}: worst best objective {worst:e} against {:e}",
            case.name,
            case.threshold
        );
    }
    Ok(())
}

#[test]
fn uses_the_log_rank_weights_of_hansen_for_a_population_of_six() -> TestResult {
    let parameters = cmaes_parameters(2, 6)?;
    let raw = [
        math::log(3.5) - math::log(1.0),
        math::log(3.5) - math::log(2.0),
        math::log(3.5) - math::log(3.0),
    ];
    let total: f64 = raw.iter().sum();
    assert_eq!(parameters.parents, 3);
    for (weight, value) in parameters.weights.iter().zip(raw) {
        assert!((weight - value / total).abs() < 1e-12);
    }
    assert!((parameters.weights.iter().sum::<f64>() - 1.0).abs() < 1e-12);
    let squares: f64 = parameters.weights.iter().map(|weight| weight * weight).sum();
    assert!((parameters.effective_mass - 1.0 / squares).abs() < 1e-12);
    assert!(parameters.rank_one_rate + parameters.rank_mu_rate <= 1.0);
    let expected_norm = core::f64::consts::SQRT_2 * (1.0 - 1.0 / 8.0 + 1.0 / 84.0);
    assert!((parameters.expected_norm - expected_norm).abs() < 1e-12);
    Ok(())
}

#[test]
fn rejects_a_population_below_two_and_a_dimension_below_one() {
    assert!(cmaes_parameters(2, 1).is_err());
    assert!(cmaes_parameters(0, 6).is_err());
}

#[test]
fn folds_values_back_into_the_unit_interval() {
    for (value, folded) in
        [(0.4, 0.4), (1.25, 0.75), (-0.25, 0.25), (2.5, 0.5), (-1.5, 0.5), (1.0, 1.0), (0.0, 0.0)]
    {
        assert!((reflect_unit(value) - folded).abs() < f64::EPSILON, "{value}");
    }
}

#[test]
fn keeps_every_proposed_point_inside_the_search_box_even_with_a_huge_step() -> TestResult {
    let problem = sphere(3);
    let mut options = search_options(&problem, None, 200, 1);
    options.searcher = Arc::new(|context| {
        Ok(Box::new(CmaesSearcher::new(
            CmaesOptions::new(context.clone()).with_initial_sigma(50.0),
        )?))
    });
    let result = run_search(&options)?;
    for record in &result.log {
        for (_, value) in record.candidate.values.iter() {
            let number = value.as_number().ok_or("a numeric parameter")?;
            assert!(number.abs() <= 5.0, "{number} is outside the box");
        }
    }
    Ok(())
}

fn small_options(seed: u32) -> SearchOptions {
    let case = cases().swap_remove(2);
    search_options(&case.problem, case.population_size, 160, seed)
}

#[test]
fn gives_the_same_log_for_the_same_seed_and_a_different_one_for_another_seed() -> TestResult {
    let a = run_search(&small_options(7))?;
    let b = run_search(&small_options(7))?;
    let c = run_search(&small_options(8))?;
    assert_eq!(a.log, b.log);
    assert_ne!(a.log, c.log);
    Ok(())
}

#[test]
fn resumes_from_a_prefix_of_its_log_mid_generation_to_the_uninterrupted_result() -> TestResult {
    let full = run_search(&small_options(3))?;
    for cut in [1, 5, 8, 13, 47, full.log.len() - 1] {
        let prefix = full.log.get(..cut).ok_or("a prefix")?;
        let resumed = resume_from(&small_options(3), prefix)?;
        assert_eq!(resumed.log, full.log, "resumed from {cut} records");
    }
    Ok(())
}

fn step(
    searcher: &mut CmaesSearcher,
    problem: &Benchmark,
    count: usize,
) -> Result<(), motes::Error> {
    let candidates = searcher.ask(count)?;
    let mut results = Vec::new();
    for candidate in candidates {
        let metrics = (problem.evaluate)(&candidate.values, 0)?;
        let value = metrics
            .get("value")
            .copied()
            .ok_or_else(|| motes::Error::Range("no value".to_owned()))?;
        results.push(Evaluation { candidate, objectives: vec![value] });
    }
    searcher.tell(&results)
}

#[test]
fn restores_from_state_through_json_to_the_same_continuation_mid_generation() -> TestResult {
    let problem = rosenbrock(2);
    let context = SearcherContext { space: problem.space.clone(), objective_count: 1, seed: 11 };
    let mut live = CmaesSearcher::new(CmaesOptions::new(context.clone()))?;
    for count in [3, 3, 5, 4, 8, 2] {
        step(&mut live, &problem, count)?;
    }
    let saved: serde_json::Value = serde_json::from_str(&serde_json::to_string(&live.state())?)?;
    let mut restored = CmaesSearcher::from_state(CmaesOptions::new(context), &saved)?;
    for count in [6, 8, 8, 8, 1] {
        step(&mut live, &problem, count)?;
        step(&mut restored, &problem, count)?;
    }
    assert_eq!(restored.state(), live.state());
    assert_eq!(restored.ask(MODEL_BATCH)?, live.ask(MODEL_BATCH)?);
    Ok(())
}

#[test]
fn rejects_bad_options_several_objectives_unknown_results_and_a_state_that_does_not_fit()
-> TestResult {
    let context = SearcherContext { space: sphere(2).space, objective_count: 1, seed: 1 };
    let with = |options: CmaesOptions| CmaesSearcher::new(options);
    assert!(
        with(CmaesOptions::new(SearcherContext { objective_count: 2, ..context.clone() })).is_err()
    );
    assert!(with(CmaesOptions::new(context.clone()).with_initial_sigma(0.0)).is_err());
    assert!(with(CmaesOptions::new(context.clone()).with_initial_mean(vec![0.5])).is_err());
    assert!(with(CmaesOptions::new(context.clone()).with_initial_mean(vec![0.5, 1.5])).is_err());
    assert!(with(CmaesOptions::new(context.clone()).with_population_size(1)).is_err());
    let mut searcher = CmaesSearcher::new(CmaesOptions::new(context.clone()))?;
    let candidate = searcher.ask(1)?.into_iter().next().ok_or("no candidate")?;
    let mut unknown = candidate.clone();
    unknown.id = 99;
    assert!(searcher.tell(&[Evaluation { candidate: unknown, objectives: vec![0.0] }]).is_err());
    searcher.tell(&[Evaluation { candidate: candidate.clone(), objectives: vec![0.0] }])?;
    assert!(searcher.tell(&[Evaluation { candidate, objectives: vec![0.0] }]).is_err());
    let mut broken = searcher.state();
    broken
        .as_object_mut()
        .ok_or("a state object")?
        .insert("mean".to_owned(), serde_json::json!([0.1]));
    assert!(CmaesSearcher::from_state(CmaesOptions::new(context.clone()), &broken).is_err());
    let other_population = CmaesOptions::new(context).with_population_size(4);
    assert!(CmaesSearcher::from_state(other_population, &searcher.state()).is_err());
    Ok(())
}
