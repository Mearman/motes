//! The search strategies: grid, random, Latin hypercube, Sobol, annealing, the genetic algorithm and NSGA-II, checked for what each promises (coverage, stratification, the published Sobol points, convergence on benchmark functions) and, for every one, for determinism, resumption and independence of completion order.

use motes::js;
use motes::math;
use motes::search::objective::{Direction, ObjectiveSpec};
use motes::search::parameter::{Candidate, ParameterSpace, ParameterSpec, Values};
use motes::search::pareto::{hypervolume_2d, pareto_front};
use motes::search::run::{
    EvaluationRecord, Executor, Job, Metrics, Model, SearchOptions, SearcherFactory, Work,
    best_evaluation, resume_from, run_search,
};
use motes::search::searcher::{Evaluation, Searcher, SearcherContext};
use motes::search::searchers::annealing::{AnnealingOptions, AnnealingSearcher};
use motes::search::searchers::genetic::{GeneticOptions, GeneticSearcher};
use motes::search::searchers::grid::{GridLevels, GridOptions, GridSearcher};
use motes::search::searchers::latin_hypercube::{LatinHypercubeOptions, LatinHypercubeSearcher};
use motes::search::searchers::nsga2::{Nsga2Options, Nsga2Searcher};
use motes::search::searchers::random::RandomSearcher;
use motes::search::searchers::sobol::{
    SOBOL_MAX_DIMENSIONS, SobolOptions, SobolSearcher, SobolSequence,
};
use motes::{Error, Result as MotesResult};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::{Arc, Mutex};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn fixture(name: &str) -> Result<Value, Box<dyn std::error::Error>> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join(name);
    Ok(serde_json::from_str(&std::fs::read_to_string(path)?)?)
}

fn member<'a>(value: &'a Value, key: &str) -> Result<&'a Value, Box<dyn std::error::Error>> {
    value.get(key).ok_or_else(|| format!("no {key} in the fixture").into())
}

/// A space of unit reals named p0, p1 and so on.
fn unit_space(dimensions: usize) -> ParameterSpace {
    (0..dimensions).fold(ParameterSpace::new(), |space, index| {
        space.with(format!("p{index}"), ParameterSpec::real(0.0, 1.0))
    })
}

const fn context(space: ParameterSpace, seed: u32) -> SearcherContext {
    SearcherContext { space, objective_count: 1, seed }
}

fn column(candidates: &[Candidate], name: &str) -> MotesResult<Vec<f64>> {
    candidates.iter().map(|candidate| candidate.values.number(name)).collect()
}

fn numbers(candidates: &[Candidate]) -> Vec<Vec<f64>> {
    candidates
        .iter()
        .map(|candidate| {
            candidate.values.iter().filter_map(|(_, value)| value.as_number()).collect()
        })
        .collect()
}

fn index_of(value: f64) -> Result<usize, Box<dyn std::error::Error>> {
    js::exact_usize(value.floor()).ok_or_else(|| "a coordinate outside the unit interval".into())
}

// Latin hypercube.

const SEED: u32 = 11;
const SAMPLES: usize = 64;
const DIMENSIONS: usize = 5;

fn design(seed: u32) -> MotesResult<Vec<Candidate>> {
    let options =
        LatinHypercubeOptions { context: context(unit_space(DIMENSIONS), seed), samples: SAMPLES };
    LatinHypercubeSearcher::new(options)?.ask(SAMPLES)
}

#[test]
fn a_latin_hypercube_puts_exactly_one_point_in_each_stratum_of_every_parameter() -> TestResult {
    let points = design(SEED)?;
    assert_eq!(points.len(), SAMPLES);
    for dimension in 0..DIMENSIONS {
        let mut strata = BTreeSet::new();
        for coordinate in column(&points, &format!("p{dimension}"))? {
            strata.insert(index_of(coordinate * js::usize_to_f64(SAMPLES))?);
        }
        assert_eq!(strata.len(), SAMPLES, "parameter p{dimension}");
    }
    Ok(())
}

#[test]
fn a_latin_hypercube_pairs_strata_by_seed_and_finishes_after_the_design() -> TestResult {
    assert_eq!(design(SEED)?, design(SEED)?);
    assert_ne!(design(SEED)?, design(SEED + 1)?);
    let options = LatinHypercubeOptions { context: context(unit_space(2), SEED), samples: 3 };
    let mut searcher = LatinHypercubeSearcher::new(options)?;
    assert_eq!(searcher.ask(2)?.len(), 2);
    let last = searcher.ask(5)?;
    assert_eq!(last.iter().map(|candidate| candidate.id).collect::<Vec<_>>(), [2]);
    assert_eq!(searcher.ask(5)?, Vec::new());
    Ok(())
}

#[test]
fn a_latin_hypercube_rejects_a_design_with_no_samples_and_a_position_beyond_the_design()
-> TestResult {
    let options = LatinHypercubeOptions { context: context(unit_space(2), SEED), samples: 0 };
    assert!(matches!(LatinHypercubeSearcher::new(options), Err(Error::Range(_))));
    let options = LatinHypercubeOptions { context: context(unit_space(2), SEED), samples: 4 };
    let beyond = serde_json::json!({ "next": 5 });
    assert!(LatinHypercubeSearcher::from_state(options.clone(), &beyond).is_err());
    let mut searcher =
        LatinHypercubeSearcher::from_state(options, &serde_json::json!({ "next": 3 }))?;
    assert_eq!(searcher.ask(4)?.len(), 1);
    Ok(())
}

// Grid.

const GRID_LEVELS: usize = 3;
const DRAIN: usize = 100;

fn grid_space() -> ParameterSpace {
    ParameterSpace::new()
        .with("a", ParameterSpec::real(0.0, 1.0))
        .with("b", ParameterSpec::choice(["x", "y"]))
        .with("c", ParameterSpec::integer(1.0, 2.0))
}

#[test]
fn a_grid_visits_every_point_once_the_last_parameter_varying_fastest() -> TestResult {
    let mut grid = GridSearcher::new(GridOptions::new(context(grid_space(), SEED), GRID_LEVELS))?;
    let points = grid.ask(DRAIN)?;
    assert_eq!(points.len(), GRID_LEVELS * 2 * 2);
    let prefix: Vec<(f64, String, f64)> = points
        .iter()
        .take(5)
        .map(|candidate| {
            let values = &candidate.values;
            Ok((values.number("a")?, values.text("b")?.to_owned(), values.number("c")?))
        })
        .collect::<MotesResult<_>>()?;
    let expected: Vec<(f64, String, f64)> = member(&fixture("grid-cases.json")?, "gridPrefix")?
        .as_array()
        .ok_or("the prefix is not a list")?
        .iter()
        .map(|point| match point.as_array().map(Vec::as_slice) {
            Some([a, b, c]) => Ok((
                a.as_f64().ok_or("a number")?,
                b.as_str().ok_or("a string")?.to_owned(),
                c.as_f64().ok_or("a number")?,
            )),
            _ => Err("a point has three coordinates"),
        })
        .collect::<Result<_, _>>()?;
    assert_eq!(prefix, expected);
    let distinct: BTreeSet<String> = points
        .iter()
        .map(|candidate| serde_json::to_string(&candidate.values))
        .collect::<Result<_, _>>()?;
    assert_eq!(distinct.len(), points.len());
    assert_eq!(
        points.iter().map(|candidate| candidate.id).collect::<Vec<_>>(),
        (0..12).collect::<Vec<u64>>()
    );
    assert_eq!(grid.ask(1)?, Vec::new());
    Ok(())
}

#[test]
fn a_grid_caps_integer_levels_at_the_integers_available_and_takes_levels_by_name() -> TestResult {
    let named = BTreeMap::from([("a".to_owned(), 2), ("c".to_owned(), 9)]);
    let options =
        GridOptions { context: context(grid_space(), SEED), levels: GridLevels::ByName(named) };
    assert_eq!(GridSearcher::new(options)?.ask(DRAIN)?.len(), 2 * 2 * 2);
    Ok(())
}

#[test]
fn a_grid_places_a_single_level_in_the_middle_and_spans_the_ends_otherwise() -> TestResult {
    let one = GridSearcher::new(GridOptions::new(context(unit_space(1), SEED), 1))?.ask(DRAIN)?;
    assert_eq!(column(&one, "p0")?, [0.5]);
    let five = GridSearcher::new(GridOptions::new(context(unit_space(1), SEED), 5))?.ask(DRAIN)?;
    let expected: Vec<f64> =
        serde_json::from_value(member(&fixture("grid-cases.json")?, "fiveLevels")?.clone())?;
    assert_eq!(column(&five, "p0")?, expected);
    Ok(())
}

#[test]
fn a_grid_rejects_bad_levels_and_a_position_beyond_the_grid() -> TestResult {
    let space = grid_space();
    assert!(GridSearcher::new(GridOptions::new(context(space.clone(), SEED), 0)).is_err());
    let unknown = BTreeMap::from([("a".to_owned(), 2), ("z".to_owned(), 2)]);
    let unknown =
        GridOptions { context: context(space.clone(), SEED), levels: GridLevels::ByName(unknown) };
    assert!(GridSearcher::new(unknown).is_err());
    let missing = BTreeMap::from([("a".to_owned(), 2)]);
    let missing =
        GridOptions { context: context(space.clone(), SEED), levels: GridLevels::ByName(missing) };
    assert!(GridSearcher::new(missing).is_err());
    let options = GridOptions::new(context(space, SEED), 2);
    assert!(GridSearcher::from_state(options.clone(), &serde_json::json!({ "next": 9 })).is_err());
    let mut resumed = GridSearcher::from_state(options, &serde_json::json!({ "next": 7 }))?;
    assert_eq!(resumed.ask(DRAIN)?.iter().map(|candidate| candidate.id).collect::<Vec<_>>(), [7]);
    Ok(())
}

// Random.

const RANDOM_DRAWS: usize = 4000;
/// Over six standard errors of the mean of `RANDOM_DRAWS` uniform draws.
const MEAN_TOLERANCE: f64 = 0.03;

#[test]
fn a_random_searcher_fills_the_cube_evenly_enough_and_differs_between_seeds() -> TestResult {
    let mut searcher = RandomSearcher::new(context(unit_space(2), SEED))?;
    let first = column(&searcher.ask(RANDOM_DRAWS)?, "p0")?;
    assert!(first.iter().all(|u| (0.0..1.0).contains(u)));
    let mean = first.iter().sum::<f64>() / js::usize_to_f64(first.len());
    assert!((mean - 0.5).abs() < MEAN_TOLERANCE);
    let mut a = RandomSearcher::new(context(unit_space(2), 1))?;
    let mut b = RandomSearcher::new(context(unit_space(2), 2))?;
    assert_ne!(a.ask(3)?, b.ask(3)?);
    assert_eq!(a.ask(2)?.iter().map(|candidate| candidate.id).collect::<Vec<_>>(), [3, 4]);
    Ok(())
}

// Sobol.

const SOBOL_DIMENSIONS: usize = 10;
const NET_BITS: u32 = 10;

fn take(dimensions: usize, count: usize, shifts: Option<Vec<u32>>) -> MotesResult<Vec<Vec<f64>>> {
    let mut sequence = SobolSequence::new(dimensions, shifts)?;
    (0..count).map(|_| sequence.next_point()).collect()
}

fn reference_points() -> Result<Vec<Vec<f64>>, Box<dyn std::error::Error>> {
    Ok(serde_json::from_value(member(&fixture("sobol-reference.json")?, "points")?.clone())?)
}

/// The failures of the net property on the first `2^k` points of two dimensions: every dyadic box of `2^a` by `2^b` cells, `a + b = k`, holds exactly one point.
fn net_failures(points: &[Vec<f64>], k: u32) -> Result<Vec<String>, Box<dyn std::error::Error>> {
    let mut failures = Vec::new();
    for a in 0..=k {
        let b = k - a;
        let cells_a = f64::from(1_u32 << a);
        let cells_b = f64::from(1_u32 << b);
        let mut counts: BTreeMap<(usize, usize), usize> = BTreeMap::new();
        for point in points {
            let [x, y] = point.as_slice() else { return Err("two coordinates".into()) };
            *counts.entry((index_of(x * cells_a)?, index_of(y * cells_b)?)).or_default() += 1;
        }
        if counts.len() != 1_usize << k || counts.values().any(|count| *count != 1) {
            failures.push(format!("k={k} a={a}"));
        }
    }
    Ok(failures)
}

#[test]
fn the_sobol_sequence_matches_the_published_unscrambled_points_in_ten_dimensions() -> TestResult {
    let fixture = fixture("sobol-reference.json")?;
    let dimensions = member(&fixture, "dimensions")?.as_u64().ok_or("dimensions")?;
    assert_eq!(dimensions, 10);
    let points = reference_points()?;
    assert_eq!(take(SOBOL_DIMENSIONS, points.len(), None)?, points);
    Ok(())
}

#[test]
fn the_sobol_sequence_is_a_net_on_every_power_of_two_prefix_with_and_without_a_shift() -> TestResult
{
    let shifts: Vec<u32> =
        serde_json::from_value(member(&fixture("sobol-shifts.json")?, "shifts")?.clone())?;
    let mut failures = Vec::new();
    for shift in [None, Some(shifts)] {
        let points = take(2, 1_usize << NET_BITS, shift)?;
        for k in 0..=NET_BITS {
            failures.extend(net_failures(points.get(..1_usize << k).ok_or("prefix")?, k)?);
        }
    }
    assert_eq!(failures, Vec::<String>::new());
    Ok(())
}

#[test]
fn the_sobol_sequence_stratifies_every_coordinate_of_every_dimension_on_power_of_two_prefixes()
-> TestResult {
    let points = take(SOBOL_MAX_DIMENSIONS, 1_usize << NET_BITS, None)?;
    let mut failures = Vec::new();
    for k in 1..=NET_BITS {
        for dimension in 0..SOBOL_MAX_DIMENSIONS {
            let cells = f64::from(1_u32 << k);
            let mut seen = BTreeSet::new();
            for point in points.iter().take(1_usize << k) {
                seen.insert(index_of(point.get(dimension).ok_or("dimension")? * cells)?);
            }
            if seen.len() != 1_usize << k {
                failures.push(format!("k={k} d={dimension}"));
            }
        }
    }
    assert_eq!(failures, Vec::<String>::new());
    Ok(())
}

#[test]
fn the_sobol_sequence_resumes_from_its_state_and_refuses_unsupported_dimensions() -> TestResult {
    let mut sequence = SobolSequence::new(SOBOL_DIMENSIONS, None)?;
    for _ in 0..37 {
        sequence.next_point()?;
    }
    let saved = serde_json::from_str(&serde_json::to_string(&sequence.state())?)?;
    let mut resumed = SobolSequence::from_state(SOBOL_DIMENSIONS, None, saved)?;
    assert_eq!(
        [resumed.next_point()?, resumed.next_point()?],
        [sequence.next_point()?, sequence.next_point()?]
    );
    assert!(SobolSequence::new(0, None).is_err());
    assert!(SobolSequence::new(SOBOL_MAX_DIMENSIONS + 1, None).is_err());
    assert!(SobolSequence::new(2, Some(vec![1])).is_err());
    let wrong = SobolSequence::new(3, None)?.state();
    assert!(SobolSequence::from_state(2, None, wrong).is_err());
    Ok(())
}

#[test]
fn the_sobol_searcher_proposes_the_unscrambled_points_with_consecutive_ids() -> TestResult {
    let reference = reference_points()?;
    let options = SobolOptions {
        scramble: false,
        ..SobolOptions::new(context(unit_space(SOBOL_DIMENSIONS), 1))
    };
    let candidates = SobolSearcher::new(options)?.ask(reference.len())?;
    assert_eq!(numbers(&candidates), reference);
    assert_eq!(
        candidates.iter().map(|candidate| candidate.id).collect::<Vec<_>>(),
        (0..64).collect::<Vec<u64>>()
    );
    Ok(())
}

#[test]
fn the_sobol_searcher_scrambles_with_the_seed() -> TestResult {
    let first =
        |seed: u32| SobolSearcher::new(SobolOptions::new(context(unit_space(2), seed)))?.ask(4);
    assert_eq!(first(1)?, first(1)?);
    assert_ne!(first(1)?, first(2)?);
    let net = take(2, 64, Some(vec![0x1234_5678, 0x9abc_def0]))?;
    assert_eq!(net_failures(&net, 6)?, Vec::<String>::new());
    Ok(())
}

// Annealing.

fn annealing_options(seed: u32, initial: f64, finalised: f64, moves: u32) -> AnnealingOptions {
    AnnealingOptions {
        context: context(unit_space(2), seed),
        initial_temperature: initial,
        final_temperature: finalised,
        cooling_moves: moves,
        step_size: 0.1,
    }
}

fn told(
    searcher: &mut AnnealingSearcher,
    candidates: Vec<Candidate>,
    objectives: &[f64],
) -> MotesResult<()> {
    let results: Vec<Evaluation> = candidates
        .into_iter()
        .zip(objectives)
        .map(|(candidate, objective)| Evaluation { candidate, objectives: vec![*objective] })
        .collect();
    searcher.tell(&results)
}

fn objective_held(searcher: &AnnealingSearcher) -> Option<f64> {
    searcher.state().pointer("/current/objective").and_then(Value::as_f64)
}

#[test]
fn annealing_starts_from_the_best_of_the_first_candidates() -> TestResult {
    let mut searcher = AnnealingSearcher::new(annealing_options(1, 1.0, 0.01, 50))?;
    assert_eq!(objective_held(&searcher), None);
    let first = searcher.ask(3)?;
    told(&mut searcher, first, &[3.0, 1.0, 2.0])?;
    assert_eq!(objective_held(&searcher), Some(1.0));
    // Starting points are all judged against each other, never by the walk's acceptance rule or cooling.
    assert_eq!(searcher.state().pointer("/temperature").and_then(Value::as_f64), Some(1.0));
    Ok(())
}

#[test]
fn annealing_accepts_an_improvement_and_refuses_a_worsening_at_a_frozen_temperature() -> TestResult
{
    let mut searcher = AnnealingSearcher::new(annealing_options(1, 1e-3, 1e-3, 1))?;
    let start = searcher.ask(1)?;
    told(&mut searcher, start, &[5.0])?;
    let better = searcher.ask(1)?;
    told(&mut searcher, better, &[4.0])?;
    assert_eq!(objective_held(&searcher), Some(4.0));
    for _ in 0..20 {
        let worse = searcher.ask(1)?;
        told(&mut searcher, worse, &[104.0])?;
    }
    assert_eq!(objective_held(&searcher), Some(4.0));
    let equal = searcher.ask(1)?;
    told(&mut searcher, equal, &[4.0])?;
    assert_eq!(objective_held(&searcher), Some(4.0));
    Ok(())
}

#[test]
fn annealing_accepts_a_worsening_at_a_hot_temperature_and_cools_geometrically_to_its_floor()
-> TestResult {
    let mut searcher = AnnealingSearcher::new(annealing_options(2, 1e9, 1.0, 4))?;
    let start = searcher.ask(1)?;
    told(&mut searcher, start, &[0.0])?;
    let mut moved = Vec::new();
    let mut temperatures = Vec::new();
    for round in 1..=8 {
        let candidate = searcher.ask(1)?;
        told(&mut searcher, candidate, &[f64::from(round)])?;
        moved.push(objective_held(&searcher) == Some(f64::from(round)));
        temperatures.push(
            searcher
                .state()
                .pointer("/temperature")
                .and_then(Value::as_f64)
                .ok_or("temperature")?,
        );
    }
    // While the temperature dwarfs the change the walk accepts every worsening; it cools within a few moves.
    assert_eq!(moved.get(..4), Some(&[true; 4][..]), "{moved:?}");
    // Four moves cool by the ratio 1e-9 geometrically, then the floor holds.
    let ratio = math::pow(1e-9, 0.25);
    assert!((temperatures.first().copied().ok_or("first")? / 1e9 - ratio).abs() < 1e-9);
    assert_eq!(temperatures.last().copied(), Some(1.0));
    assert!(temperatures.is_sorted_by(|earlier, later| earlier >= later));
    Ok(())
}

#[test]
fn annealing_rejects_more_objectives_a_bad_schedule_and_a_state_that_does_not_fit() -> TestResult {
    let two = AnnealingOptions {
        context: SearcherContext { objective_count: 2, ..context(unit_space(2), 1) },
        ..annealing_options(1, 1.0, 0.1, 5)
    };
    assert!(AnnealingSearcher::new(two).is_err());
    assert!(AnnealingSearcher::new(annealing_options(1, 0.1, 1.0, 5)).is_err());
    assert!(AnnealingSearcher::new(annealing_options(1, 1.0, 0.0, 5)).is_err());
    assert!(AnnealingSearcher::new(annealing_options(1, 1.0, 0.1, 0)).is_err());
    assert!(
        AnnealingSearcher::new(AnnealingOptions {
            step_size: 0.0,
            ..annealing_options(1, 1.0, 0.1, 5)
        })
        .is_err()
    );
    let mut live = AnnealingSearcher::new(annealing_options(1, 1.0, 0.1, 5))?;
    let start = live.ask(1)?;
    told(&mut live, start, &[1.0])?;
    let mut state = live.state();
    if let Some(point) = state.pointer_mut("/current/point") {
        *point = serde_json::json!([0.5]);
    }
    assert!(AnnealingSearcher::from_state(annealing_options(1, 1.0, 0.1, 5), &state).is_err());
    let wrong = vec![Evaluation { candidate: live.ask(1)?.remove(0), objectives: vec![1.0, 2.0] }];
    assert!(live.tell(&wrong).is_err());
    Ok(())
}

// Benchmarks.

/// A search problem: where to look, what to minimise and the model that scores a point.
struct Benchmark {
    space: ParameterSpace,
    objectives: Vec<ObjectiveSpec>,
    evaluate: Arc<Model>,
}

fn box_space(dimensions: usize, min: f64, max: f64) -> ParameterSpace {
    (0..dimensions).fold(ParameterSpace::new(), |space, index| {
        space.with(format!("x{index}"), ParameterSpec::real(min, max))
    })
}

fn coordinates(values: &Values) -> Vec<f64> {
    values.iter().filter_map(|(_, value)| value.as_number()).collect()
}

fn square(x: f64) -> f64 {
    x * x
}

fn single(value: f64) -> Metrics {
    Metrics::from([("value".to_owned(), value)])
}

fn single_objective() -> Vec<ObjectiveSpec> {
    vec![ObjectiveSpec::new("value", Direction::Minimise)]
}

/// The sum of squares on [-5, 5]^d; minimum 0 at the origin.
fn sphere(dimensions: usize) -> Benchmark {
    Benchmark {
        space: box_space(dimensions, -5.0, 5.0),
        objectives: single_objective(),
        evaluate: Arc::new(|values, _| Ok(single(coordinates(values).iter().map(|x| x * x).sum()))),
    }
}

/// The Rosenbrock valley on [-2.048, 2.048]^d; minimum 0 at (1, ..., 1).
fn rosenbrock(dimensions: usize) -> Benchmark {
    Benchmark {
        space: box_space(dimensions, -2.048, 2.048),
        objectives: single_objective(),
        evaluate: Arc::new(|values, _| {
            let x = coordinates(values);
            let sum = x
                .iter()
                .zip(x.iter().skip(1))
                .map(|(&a, &b)| {
                    let steep = 100.0 * square(b - square(a));
                    steep + square(1.0 - a)
                })
                .sum();
            Ok(single(sum))
        }),
    }
}

/// A sphere with a lattice of local minima on [-5.12, 5.12]^d; minimum 0 at the origin.
fn rastrigin(dimensions: usize) -> Benchmark {
    Benchmark {
        space: box_space(dimensions, -5.12, 5.12),
        objectives: single_objective(),
        evaluate: Arc::new(move |values, _| {
            let mut sum = 10.0 * js::usize_to_f64(dimensions);
            for x in coordinates(values) {
                let ripple = 10.0 * math::cos(2.0 * core::f64::consts::PI * x)?;
                sum += square(x) - ripple;
            }
            Ok(single(sum))
        }),
    }
}

/// ZDT1 on [0, 1]^d: two objectives with the convex front f2 = 1 - sqrt(f1), reached when every parameter after the first is zero.
fn zdt1(dimensions: usize) -> Benchmark {
    Benchmark {
        space: box_space(dimensions, 0.0, 1.0),
        objectives: vec![
            ObjectiveSpec::new("f1", Direction::Minimise),
            ObjectiveSpec::new("f2", Direction::Minimise),
        ],
        evaluate: Arc::new(move |values, _| {
            let x = coordinates(values);
            let first = x
                .first()
                .copied()
                .ok_or_else(|| Error::OutOfRange("a point has no coordinate".to_owned()))?;
            let tail: f64 = x.iter().skip(1).sum();
            let g = 1.0 + 9.0 * tail / js::usize_to_f64(dimensions - 1);
            Ok(Metrics::from([
                ("f1".to_owned(), first),
                ("f2".to_owned(), g * (1.0 - (first / g).sqrt())),
            ]))
        }),
    }
}

/// A search of `problem` with `make` for `budget` evaluations, one replicate.
fn search(
    problem: &Benchmark,
    make: &Arc<SearcherFactory>,
    budget: usize,
    batch: usize,
    seed: u32,
) -> SearchOptions {
    SearchOptions::new(
        problem.space.clone(),
        problem.objectives.clone(),
        Arc::clone(make),
        Arc::clone(&problem.evaluate),
        budget,
        1,
        seed,
    )
    .with_batch_size(batch)
}

struct Convergence {
    name: &'static str,
    problem: Benchmark,
    make: Arc<SearcherFactory>,
    budget: usize,
    batch: usize,
    threshold: f64,
}

fn annealing_factory(budget: u32) -> Arc<SearcherFactory> {
    Arc::new(move |context| {
        Ok(Box::new(AnnealingSearcher::new(AnnealingOptions {
            context: context.clone(),
            initial_temperature: 5.0,
            final_temperature: 0.005,
            cooling_moves: budget,
            step_size: 0.1,
        })?))
    })
}

fn genetic_factory(population_size: usize) -> Arc<SearcherFactory> {
    Arc::new(move |context| {
        Ok(Box::new(GeneticSearcher::new(GeneticOptions {
            population_size,
            ..GeneticOptions::new(context.clone())
        })?))
    })
}

const MODEL_BATCH: usize = 8;

fn convergence_cases() -> Vec<Convergence> {
    vec![
        Convergence {
            name: "random on the 2-d sphere",
            problem: sphere(2),
            make: Arc::new(|c| Ok(Box::new(RandomSearcher::new(c.clone())?))),
            budget: 200,
            batch: MODEL_BATCH,
            threshold: 0.80,
        },
        Convergence {
            name: "latin hypercube on the 2-d sphere",
            problem: sphere(2),
            make: Arc::new(|c| {
                Ok(Box::new(LatinHypercubeSearcher::new(LatinHypercubeOptions {
                    context: c.clone(),
                    samples: 200,
                })?))
            }),
            budget: 200,
            batch: MODEL_BATCH,
            threshold: 1.5,
        },
        Convergence {
            name: "sobol on the 2-d sphere",
            problem: sphere(2),
            make: Arc::new(|c| Ok(Box::new(SobolSearcher::new(SobolOptions::new(c.clone()))?))),
            budget: 200,
            batch: MODEL_BATCH,
            threshold: 0.61,
        },
        Convergence {
            name: "annealing on the 3-d sphere",
            problem: sphere(3),
            make: annealing_factory(1000),
            budget: 1000,
            batch: 1,
            threshold: 0.15,
        },
        Convergence {
            name: "annealing on 2-d Rosenbrock",
            problem: rosenbrock(2),
            make: annealing_factory(1000),
            budget: 1000,
            batch: 1,
            threshold: 0.052,
        },
        Convergence {
            name: "genetic on the 5-d sphere",
            problem: sphere(5),
            make: genetic_factory(30),
            budget: 1000,
            batch: MODEL_BATCH,
            threshold: 0.17,
        },
        Convergence {
            name: "genetic on 2-d Rastrigin",
            problem: rastrigin(2),
            make: genetic_factory(30),
            budget: 1000,
            batch: MODEL_BATCH,
            threshold: 2.1,
        },
        Convergence {
            name: "genetic on 2-d Rosenbrock",
            problem: rosenbrock(2),
            make: genetic_factory(30),
            budget: 1000,
            batch: MODEL_BATCH,
            threshold: 0.38,
        },
    ]
}

/// How the budgets and thresholds were chosen. Each configuration was run in Rust on search seeds 1 to 10 with one replicate, and the worst best-objective of the ten was doubled and rounded up to two significant figures to give the threshold; the tests then run seeds 1 to 5, so a pass shows the searcher reaches the stated objective within the stated number of model evaluations with a margin of two on the worst seed measured. Measured worst of ten seeds (threshold): random on the 2-d sphere in 200 evaluations 0.398 (0.80); Latin hypercube 0.731 (1.5); Sobol 0.304 (0.61); annealing on the 3-d sphere in 1000 evaluations 0.0729 (0.15) and on 2-d Rosenbrock 0.0260 (0.052); the genetic algorithm on the 5-d sphere in 1000 evaluations 0.0829 (0.17), on 2-d Rastrigin 1.03 (2.1) and on 2-d Rosenbrock 0.186 (0.38).
const SEED_COUNT: u32 = 5;

fn best_value(case: &Convergence, seed: u32) -> MotesResult<f64> {
    let result = run_search(&search(&case.problem, &case.make, case.budget, case.batch, seed))?;
    best_evaluation(&result.evaluations)?
        .objectives
        .first()
        .copied()
        .ok_or_else(|| Error::OutOfRange("an evaluation has no objective".to_owned()))
}

#[test]
fn single_objective_searchers_reach_their_stated_results() -> TestResult {
    for case in convergence_cases() {
        let mut worst = 0.0_f64;
        for seed in 1..=SEED_COUNT {
            worst = js::max(worst, best_value(&case, seed)?);
        }
        assert!(
            worst < case.threshold,
            "{}: worst best {worst} against {}",
            case.name,
            case.threshold
        );
    }
    Ok(())
}

#[test]
fn the_grid_finds_the_best_of_its_levels_which_for_ten_levels_on_the_2d_sphere_is_exact()
-> TestResult {
    let problem = sphere(2);
    let make: Arc<SearcherFactory> =
        Arc::new(|c| Ok(Box::new(GridSearcher::new(GridOptions::new(c.clone(), 10))?)));
    let result = run_search(&search(&problem, &make, 1000, 8, 1))?;
    assert_eq!(result.evaluations.len(), 100);
    // Ten levels span [-5, 5] in steps of 10/9, so the nearest points to the origin are 5/9 off in each coordinate.
    let coordinate = 5.0 / 9.0;
    let best =
        best_evaluation(&result.evaluations)?.objectives.first().copied().ok_or("objective")?;
    let nearest = 2.0 * square(coordinate);
    assert!((best - nearest).abs() < 1e-12);
    Ok(())
}

// The genetic algorithm.

/// A searcher that records, whenever a generation completes, the best objective of its population and the population's size.
struct Observed<S> {
    inner: S,
    generation: u64,
    log: Arc<Mutex<Vec<(f64, usize)>>>,
    observe: fn(&S) -> (u64, Vec<f64>),
}

impl<S: Searcher> Searcher for Observed<S> {
    fn name(&self) -> &str {
        self.inner.name()
    }

    fn ask(&mut self, count: usize) -> MotesResult<Vec<Candidate>> {
        self.inner.ask(count)
    }

    fn tell(&mut self, results: &[Evaluation]) -> MotesResult<()> {
        self.inner.tell(results)?;
        let (generation, objectives) = (self.observe)(&self.inner);
        if generation > self.generation {
            self.generation = generation;
            let best = objectives.iter().copied().fold(f64::INFINITY, js::min);
            if let Ok(mut log) = self.log.lock() {
                log.push((best, objectives.len()));
            }
        }
        Ok(())
    }

    fn state(&self) -> Value {
        self.inner.state()
    }
}

fn first_objectives(population: &[motes::search::generation::Individual]) -> Vec<f64> {
    population.iter().filter_map(|member| member.objectives.first().copied()).collect()
}

#[test]
fn the_genetic_algorithm_never_loses_the_best_of_its_population_from_one_generation_to_the_next()
-> TestResult {
    let problem = rastrigin(3);
    let log = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&log);
    let make: Arc<SearcherFactory> = Arc::new(move |c| {
        let options = GeneticOptions {
            population_size: 10,
            elite_count: 1,
            ..GeneticOptions::new(c.clone())
        };
        Ok(Box::new(Observed {
            inner: GeneticSearcher::new(options)?,
            generation: 0,
            log: Arc::clone(&sink),
            observe: |searcher| (searcher.generation(), first_objectives(searcher.population())),
        }))
    });
    run_search(&search(&problem, &make, 400, 10, 3))?;
    let bests: Vec<f64> =
        log.lock().map_err(|_| "poisoned")?.iter().map(|(best, _)| *best).collect();
    let sizes: BTreeSet<usize> =
        log.lock().map_err(|_| "poisoned")?.iter().map(|(_, size)| *size).collect();
    assert_eq!(sizes, BTreeSet::from([10]), "every generation holds the whole population");
    assert!(bests.len() > 40);
    let worsened: Vec<&[f64]> =
        bests.windows(2).filter(|pair| pair.get(1) > pair.first()).collect();
    assert!(worsened.is_empty(), "{worsened:?}");
    Ok(())
}

#[test]
fn the_genetic_algorithm_rejects_several_objectives_and_an_elite_count_that_fills_the_population() {
    let two = SearcherContext { objective_count: 2, ..context(sphere(2).space, 1) };
    assert!(GeneticSearcher::new(GeneticOptions::new(two)).is_err());
    let full = GeneticOptions {
        population_size: 4,
        elite_count: 4,
        ..GeneticOptions::new(context(sphere(2).space, 1))
    };
    assert!(GeneticSearcher::new(full).is_err());
    let tournament =
        GeneticOptions { tournament_size: 0, ..GeneticOptions::new(context(sphere(2).space, 1)) };
    assert!(GeneticSearcher::new(tournament).is_err());
    let small = GeneticOptions {
        population_size: 1,
        elite_count: 0,
        ..GeneticOptions::new(context(sphere(2).space, 1))
    };
    assert!(GeneticSearcher::new(small).is_err());
}

// NSGA-II.

const ZDT1_DIMENSIONS: usize = 5;
const HYPERVOLUME_REFERENCE: f64 = 1.1;
const NSGA2_BUDGET: usize = 2000;
const NSGA2_POPULATION: usize = 40;
const NSGA2_SEED_COUNT: u32 = 3;
/// The threshold on the hypervolume against the reference point (1.1, 1.1). The whole ZDT1 front dominates 1.1 * 1.1 minus the area under 1 - sqrt(x) from 0 to 1, which is 1.21 - 1/3 = 0.8767. On search seeds 1 to 10 at this budget NSGA-II's worst hypervolume was 0.848 and random search's best 0.271, so the worst shortfall from the optimum is 0.029; the threshold is the optimum less twice that shortfall, rounded down to two decimals.
const NSGA2_THRESHOLD: f64 = 0.81;

fn volume(make: &Arc<SearcherFactory>, seed: u32) -> MotesResult<f64> {
    let problem = zdt1(ZDT1_DIMENSIONS);
    let result = run_search(&search(&problem, make, NSGA2_BUDGET, NSGA2_POPULATION, seed))?;
    let points: Vec<[f64; 2]> = pareto_front(&result.evaluations)?
        .iter()
        .filter_map(|evaluation| match evaluation.objectives.as_slice() {
            [a, b] => Some([*a, *b]),
            _ => None,
        })
        .collect();
    Ok(hypervolume_2d(&points, [HYPERVOLUME_REFERENCE; 2]))
}

fn nsga2_factory(population_size: usize) -> Arc<SearcherFactory> {
    Arc::new(move |c| {
        let context = SearcherContext { objective_count: 2, ..c.clone() };
        Ok(Box::new(Nsga2Searcher::new(Nsga2Options {
            population_size,
            ..Nsga2Options::new(context)
        })?))
    })
}

fn random_factory() -> Arc<SearcherFactory> {
    Arc::new(|c| Ok(Box::new(RandomSearcher::new(c.clone())?)))
}

#[test]
fn nsga2_covers_more_of_the_objective_space_than_random_search_at_the_same_budget_on_every_seed()
-> TestResult {
    let mut failures = Vec::new();
    for seed in 1..=NSGA2_SEED_COUNT {
        let evolved = volume(&nsga2_factory(NSGA2_POPULATION), seed)?;
        let random = volume(&random_factory(), seed)?;
        if evolved <= random || evolved < NSGA2_THRESHOLD {
            failures.push(format!("seed {seed}: nsga2 {evolved:.3} random {random:.3}"));
        }
    }
    assert_eq!(failures, Vec::<String>::new());
    Ok(())
}

#[test]
fn nsga2_keeps_a_population_of_constant_size() -> TestResult {
    let problem = zdt1(ZDT1_DIMENSIONS);
    let log = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&log);
    let make: Arc<SearcherFactory> = Arc::new(move |c| {
        let context = SearcherContext { objective_count: 2, ..c.clone() };
        Ok(Box::new(Observed {
            inner: Nsga2Searcher::new(Nsga2Options {
                population_size: 12,
                ..Nsga2Options::new(context)
            })?,
            generation: 0,
            log: Arc::clone(&sink),
            observe: |searcher| (searcher.generation(), first_objectives(searcher.population())),
        }))
    });
    run_search(&search(&problem, &make, 120, 12, 2))?;
    let sizes: BTreeSet<usize> =
        log.lock().map_err(|_| "poisoned")?.iter().map(|(_, size)| *size).collect();
    assert_eq!(sizes, BTreeSet::from([12]));
    Ok(())
}

#[test]
fn nsga2_refuses_a_population_of_one() {
    let options = Nsga2Options {
        population_size: 1,
        ..Nsga2Options::new(SearcherContext { objective_count: 2, ..context(zdt1(3).space, 1) })
    };
    assert!(Nsga2Searcher::new(options).is_err());
}

// Every searcher: determinism, resumption and independence of completion order.

const SEARCH_SEED: u32 = 20260;
const BUDGET: usize = 150;
const REPLICATES: u32 = 3;
const BATCH: usize = 5;

struct Case {
    name: &'static str,
    create: Arc<SearcherFactory>,
    restore: fn(&SearcherContext, &Value) -> MotesResult<Box<dyn Searcher>>,
}

macro_rules! case {
    ($name:literal, $searcher:ty, $options:expr) => {
        Case {
            name: $name,
            create: Arc::new(|context| Ok(Box::new(<$searcher>::new(($options)(context))?))),
            restore: |context, state| {
                Ok(Box::new(<$searcher>::from_state(($options)(context), state)?))
            },
        }
    };
}

fn cases() -> Vec<Case> {
    vec![
        case!("grid", GridSearcher, |c: &SearcherContext| GridOptions::new(c.clone(), 4)),
        case!("random", RandomSearcher, Clone::clone),
        case!("latin-hypercube", LatinHypercubeSearcher, |c: &SearcherContext| {
            LatinHypercubeOptions { context: c.clone(), samples: 200 }
        }),
        case!("sobol", SobolSearcher, |c: &SearcherContext| SobolOptions::new(c.clone())),
        case!("annealing", AnnealingSearcher, |c: &SearcherContext| AnnealingOptions {
            context: c.clone(),
            initial_temperature: 5.0,
            final_temperature: 0.05,
            cooling_moves: 60,
            step_size: 0.15,
        }),
        case!("genetic", GeneticSearcher, |c: &SearcherContext| GeneticOptions {
            population_size: 8,
            ..GeneticOptions::new(c.clone())
        }),
        case!("nsga2", Nsga2Searcher, |c: &SearcherContext| Nsga2Options {
            population_size: 8,
            ..Nsga2Options::new(c.clone())
        }),
    ]
}

/// The sphere plus a bias that depends only on the seed, so replicates differ and the same replicate agrees across candidates.
fn noisy_options(create: &Arc<SearcherFactory>) -> SearchOptions {
    let problem = sphere(3);
    let model: Arc<Model> = Arc::new(move |values, seed| {
        let base: f64 = coordinates(values).iter().map(|x| x * x).sum();
        Ok(single(base + f64::from(seed % 1000) / 1000.0))
    });
    SearchOptions::new(
        problem.space,
        problem.objectives,
        Arc::clone(create),
        model,
        BUDGET,
        REPLICATES,
        SEARCH_SEED,
    )
    .with_batch_size(BATCH)
}

/// Runs the jobs last first, so completion order is the reverse of the input order; the results stay aligned with the jobs.
struct ReverseExecutor;

impl Executor for ReverseExecutor {
    fn map(&self, jobs: &[Job], work: &Work<'_>) -> MotesResult<Vec<EvaluationRecord>> {
        let mut results: Vec<EvaluationRecord> =
            jobs.iter().rev().map(work).collect::<MotesResult<_>>()?;
        results.reverse();
        Ok(results)
    }
}

#[test]
fn every_searcher_gives_an_identical_log_for_a_seed_and_another_for_another_seed() -> TestResult {
    for case in cases() {
        let first = serde_json::to_string(&run_search(&noisy_options(&case.create))?.log)?;
        let second = serde_json::to_string(&run_search(&noisy_options(&case.create))?.log)?;
        let mut other = noisy_options(&case.create);
        other.search_seed = SEARCH_SEED + 1;
        let other = serde_json::to_string(&run_search(&other)?.log)?;
        assert_eq!(second, first, "{}", case.name);
        // A grid ignores the seed, and its candidates are the same; the replicate seeds still differ.
        assert_ne!(other, first, "{}", case.name);
    }
    Ok(())
}

#[test]
fn every_searcher_resumes_from_any_prefix_of_its_log_to_the_uninterrupted_result() -> TestResult {
    let cuts: Vec<usize> =
        serde_json::from_value(member(&fixture("run-cuts.json")?, "cuts")?.clone())?;
    for case in cases() {
        let full = run_search(&noisy_options(&case.create))?;
        let expected = serde_json::to_string(&full)?;
        for cut in &cuts {
            // The prefix passes through JSON text, as a stored log would.
            let prefix: Vec<EvaluationRecord> = serde_json::from_str(&serde_json::to_string(
                full.log.get(..*cut).ok_or("cut beyond the log")?,
            )?)?;
            let resumed = resume_from(&noisy_options(&case.create), &prefix)?;
            assert_eq!(serde_json::to_string(&resumed)?, expected, "{} cut {cut}", case.name);
        }
    }
    Ok(())
}

#[test]
fn every_searcher_is_unchanged_by_the_order_the_executor_completes_the_work() -> TestResult {
    for case in cases() {
        let sequential = run_search(&noisy_options(&case.create))?;
        let reversed =
            run_search(&noisy_options(&case.create).with_executor(Arc::new(ReverseExecutor)))?;
        assert_eq!(
            serde_json::to_string(&reversed)?,
            serde_json::to_string(&sequential)?,
            "{}",
            case.name
        );
    }
    Ok(())
}

#[test]
fn every_searcher_restores_from_its_state_through_json_text_to_the_same_continuation() -> TestResult
{
    let problem = sphere(3);
    let context = context(problem.space, SEARCH_SEED);
    let round = |searcher: &mut dyn Searcher| -> MotesResult<()> {
        let results: Vec<Evaluation> = searcher
            .ask(BATCH)?
            .into_iter()
            .map(|candidate| {
                let objectives = vec![coordinates(&candidate.values).iter().map(|x| x * x).sum()];
                Evaluation { candidate, objectives }
            })
            .collect();
        searcher.tell(&results)
    };
    for case in cases() {
        let mut live = (case.create)(&context)?;
        for _ in 0..3 {
            round(live.as_mut())?;
        }
        let saved: Value = serde_json::from_str(&serde_json::to_string(&live.state())?)?;
        let mut restored = (case.restore)(&context, &saved)?;
        for _ in 0..4 {
            round(live.as_mut())?;
            round(restored.as_mut())?;
        }
        assert_eq!(restored.ask(BATCH)?, live.ask(BATCH)?, "{}", case.name);
        assert_eq!(restored.state(), live.state(), "{}", case.name);
        assert_eq!(restored.name(), live.name());
    }
    Ok(())
}

#[test]
fn every_searcher_refuses_a_state_that_is_not_its_own() {
    let context = context(sphere(3).space, SEARCH_SEED);
    for case in cases() {
        for state in [Value::Null, serde_json::json!({ "unknown": 1 }), serde_json::json!([1, 2])] {
            assert!((case.restore)(&context, &state).is_err(), "{} accepted {state}", case.name);
        }
    }
}

#[test]
fn the_searchers_report_their_stable_names() -> TestResult {
    let context = context(sphere(3).space, 1);
    let names: Vec<String> = cases()
        .iter()
        .map(|case| (case.create)(&context).map(|searcher| searcher.name().to_owned()))
        .collect::<MotesResult<_>>()?;
    assert_eq!(
        names,
        ["grid", "random", "latin-hypercube", "sobol", "annealing", "genetic", "nsga2"]
    );
    Ok(())
}

#[test]
fn a_search_stops_when_the_grid_has_no_more_candidates() -> TestResult {
    let cases = cases();
    let grid = cases.first().ok_or("no cases")?;
    let mut options = noisy_options(&grid.create);
    options.budget = 100_000;
    options.replicates = 1;
    assert_eq!(run_search(&options)?.evaluations.len(), 4_usize.pow(3));
    Ok(())
}
