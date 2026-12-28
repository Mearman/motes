//! The search library: parameter spaces, objectives, replicates, Pareto ranking, the generational machinery and the search driver, checked against the cases of the reference's tests and against values the reference computed (`tests/fixtures/search-reference.json`, doubles as bit patterns).

use motes::Rng;
use motes::search::generation::{
    GenerationRules, GenerationSettings, GenerationalSearcher, Individual,
};
use motes::search::objective::{
    Direction, ObjectiveSpec, PENALTY_OFFSET, objective_values, orient, validate_objectives,
    violation,
};
use motes::search::parameter::{
    Candidate, ParameterSpace, ParameterSpec, ParameterValue, Values, decode_unit, encode_unit,
    validate_space,
};
use motes::search::pareto::{
    crowding_distance, dominates, hypervolume_2d, non_dominated_sort, pareto_front,
};
use motes::search::replicates::{mean, replicate_seed, summarise};
use motes::search::run::{
    EvaluationRecord, Executor, Job, Metrics, SearchOptions, SearcherFactory, Work,
    best_evaluation, resume_from, run_search,
};
use motes::search::searcher::{Evaluation, Searcher, SearcherContext};
use motes::search::searchers::random::RandomSearcher;
use motes::search::seeds::{mix_seed, mix32};
use motes::search::variation::{
    CrossoverShape, clamp_unit, gaussian, polynomial_mutation, simulated_binary_crossover,
};
use motes::{Error, Result as MotesResult};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

type TestResult = Result<(), Box<dyn std::error::Error>>;

/// The member of a JSON value at a JSON pointer, or an error naming the pointer.
fn at<'a>(value: &'a Value, pointer: &str) -> Result<&'a Value, Box<dyn std::error::Error>> {
    value.pointer(pointer).ok_or_else(|| format!("no {pointer} in the fixture").into())
}

fn fixture(name: &str) -> Result<Value, Box<dyn std::error::Error>> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join(name);
    Ok(serde_json::from_str(&std::fs::read_to_string(path)?)?)
}

fn hex(value: f64) -> String {
    format!("{:016x}", value.to_bits())
}

/// The reference's mixed space: a linear real, a logarithmic real, an integer and a choice with a numeric member.
fn mixed_space() -> ParameterSpace {
    ParameterSpace::new()
        .with("rate", ParameterSpec::real(2.0, 6.0))
        .with("scale", ParameterSpec::log(1.0, 100.0))
        .with("count", ParameterSpec::integer(3.0, 7.0))
        .with(
            "mode",
            ParameterSpec::Choice {
                choices: vec!["a".into(), "b".into(), ParameterValue::Number(3.0), "d".into()],
            },
        )
}

fn values(rate: f64, scale: f64, count: f64, mode: impl Into<ParameterValue>) -> Values {
    Values::new().with("rate", rate).with("scale", scale).with("count", count).with("mode", mode)
}

// Parameters.

#[test]
fn decode_unit_maps_the_corners_and_the_middle_of_the_cube() -> TestResult {
    let space = mixed_space();
    assert_eq!(decode_unit(&space, &[0.0; 4])?, values(2.0, 1.0, 3.0, "a"));
    assert_eq!(decode_unit(&space, &[1.0; 4])?, values(6.0, 100.0, 7.0, "d"));
    let middle = decode_unit(&space, &[0.5; 4])?;
    assert_eq!(middle.number("rate")?, 4.0);
    assert_eq!(middle.number("count")?, 5.0);
    assert_eq!(middle.get("mode"), Some(&ParameterValue::Number(3.0)));
    assert!((middle.number("scale")? - 10.0).abs() < 1e-12);
    Ok(())
}

#[test]
fn decode_unit_gives_each_choice_an_equal_slice() -> TestResult {
    let slices = fixture("choice-slices.json")?;
    let probes: Vec<f64> = serde_json::from_value(at(&slices, "/probes")?.clone())?;
    let picks: Vec<ParameterValue> = serde_json::from_value(at(&slices, "/picks")?.clone())?;
    let space = mixed_space();
    let decoded = probes
        .iter()
        .map(|u| Ok(decode_unit(&space, &[0.0, 0.0, 0.0, *u])?.get("mode").cloned()))
        .collect::<MotesResult<Vec<_>>>()?;
    assert_eq!(decoded, picks.into_iter().map(Some).collect::<Vec<_>>());
    Ok(())
}

#[test]
fn decode_and_encode_reproduce_the_reference_bit_for_bit() -> TestResult {
    let reference = fixture("search-reference.json")?;
    let space = mixed_space();
    let mut differences = Vec::new();
    for case in at(&reference, "/decoded")?.as_array().into_iter().flatten() {
        let unit: Vec<f64> = serde_json::from_value(at(case, "/unit")?.clone())?;
        let decoded = decode_unit(&space, &unit)?;
        for (name, value) in decoded.iter() {
            let actual = match value {
                ParameterValue::Number(number) => hex(*number),
                ParameterValue::Text(text) => text.clone(),
            };
            if at(case, &format!("/values/{name}"))?.as_str() != Some(actual.as_str()) {
                differences.push(format!("decode {unit:?} {name}: {actual}"));
            }
        }
    }
    for case in at(&reference, "/encoded")?.as_array().into_iter().flatten() {
        let chosen: Values = serde_json::from_str(&at(case, "/values")?.to_string())?;
        let unit: Vec<String> = encode_unit(&space, &chosen)?.into_iter().map(hex).collect();
        let expected: Vec<String> = serde_json::from_value(at(case, "/unit")?.clone())?;
        if unit != expected {
            differences.push(format!("encode {chosen:?}: {unit:?}"));
        }
    }
    assert!(differences.is_empty(), "{differences:#?}");
    Ok(())
}

#[test]
fn a_space_keeps_its_declaration_order_through_json_text() -> TestResult {
    let space = mixed_space();
    assert_eq!(space.names().collect::<Vec<_>>(), ["rate", "scale", "count", "mode"]);
    let decoded = decode_unit(&space, &[0.0; 4])?;
    assert_eq!(decoded.names().collect::<Vec<_>>(), ["rate", "scale", "count", "mode"]);
    let text =
        r#"{"zeta":{"kind":"real","min":0,"max":1},"alpha":{"kind":"integer","min":0,"max":3}}"#;
    let parsed: ParameterSpace = serde_json::from_str(text)?;
    assert_eq!(parsed.names().collect::<Vec<_>>(), ["zeta", "alpha"]);
    let round_trip: ParameterSpace = serde_json::from_str(&serde_json::to_string(&space)?)?;
    assert_eq!(round_trip, space);
    Ok(())
}

#[test]
fn decode_unit_rejects_a_point_of_the_wrong_length_or_outside_the_cube() {
    let space = mixed_space();
    for point in [
        vec![0.0; 3],
        vec![0.0, 0.0, 0.0, 1.0001],
        vec![-0.1, 0.0, 0.0, 0.0],
        vec![f64::NAN, 0.0, 0.0, 0.0],
    ] {
        assert!(matches!(decode_unit(&space, &point), Err(Error::Range(_))), "accepted {point:?}");
    }
}

#[test]
fn encode_unit_inverts_decode_unit_on_every_parameter_kind() -> TestResult {
    let space = mixed_space();
    let back = decode_unit(&space, &encode_unit(&space, &values(3.5, 31.6, 6.0, "b"))?)?;
    assert!((back.number("rate")? - 3.5).abs() < 1e-12);
    assert!((back.number("scale")? - 31.6).abs() < 1e-10);
    assert_eq!(back.number("count")?, 6.0);
    assert_eq!(back.text("mode")?, "b");
    Ok(())
}

#[test]
fn every_integer_and_choice_round_trips_exactly() -> TestResult {
    let space = mixed_space();
    let mut failures = Vec::new();
    for count in [3.0, 4.0, 5.0, 6.0, 7.0] {
        let decoded = decode_unit(&space, &encode_unit(&space, &values(2.0, 1.0, count, "a"))?)?;
        if decoded.number("count")?.to_bits() != count.to_bits() {
            failures.push(format!("count {count}"));
        }
    }
    let modes: [ParameterValue; 4] =
        ["a".into(), "b".into(), ParameterValue::Number(3.0), "d".into()];
    for mode in modes {
        let decoded =
            decode_unit(&space, &encode_unit(&space, &values(2.0, 1.0, 3.0, mode.clone()))?)?;
        if decoded.get("mode") != Some(&mode) {
            failures.push(format!("mode {mode}"));
        }
    }
    assert!(failures.is_empty(), "{failures:?}");
    Ok(())
}

#[test]
fn encode_unit_rejects_missing_out_of_range_fractional_and_unknown_values() {
    let space = mixed_space();
    let bad = [
        Values::new().with("rate", 3.0).with("scale", 2.0).with("count", 4.0),
        values(7.0, 2.0, 4.0, "a"),
        values(3.0, 2.0, 4.5, "a"),
        values(3.0, 2.0, 4.0, "z"),
    ];
    for chosen in bad {
        assert!(
            matches!(encode_unit(&space, &chosen), Err(Error::Range(_))),
            "accepted {chosen:?}"
        );
    }
}

#[test]
fn validate_space_accepts_a_well_formed_space_and_rejects_each_malformation() {
    assert!(validate_space(&mixed_space()).is_ok());
    let x = |spec: ParameterSpec| ParameterSpace::new().with("x", spec);
    let cases = [
        ("an empty space", ParameterSpace::new()),
        ("inverted bounds", x(ParameterSpec::real(2.0, 1.0))),
        ("a log scale reaching zero", x(ParameterSpec::log(0.0, 1.0))),
        ("a fractional integer bound", x(ParameterSpec::integer(0.5, 3.0))),
        ("no choices", x(ParameterSpec::Choice { choices: Vec::new() })),
        ("repeated choices", x(ParameterSpec::choice(["a", "a"]))),
        ("a repeated NaN choice", x(ParameterSpec::choice([f64::NAN, f64::NAN]))),
        (
            "a name that looks like an array index",
            ParameterSpace::new().with("12", ParameterSpec::real(0.0, 1.0)),
        ),
        ("a non-finite bound", x(ParameterSpec::real(0.0, f64::INFINITY))),
    ];
    let accepted: Vec<&str> = cases
        .iter()
        .filter(|(_, space)| validate_space(space).is_ok())
        .map(|(name, _)| *name)
        .collect();
    assert!(accepted.is_empty(), "accepted {accepted:?}");
    for index_like in ["0", "7", "4294967295"] {
        let space = ParameterSpace::new().with(index_like, ParameterSpec::real(0.0, 1.0));
        assert!(matches!(validate_space(&space), Err(Error::Range(_))), "accepted {index_like}");
    }
    for name in ["012", "1a", "x1"] {
        assert!(
            validate_space(&ParameterSpace::new().with(name, ParameterSpec::real(0.0, 1.0)))
                .is_ok(),
            "{name}"
        );
    }
}

// Objectives.

fn bounded_specs() -> Vec<ObjectiveSpec> {
    vec![
        ObjectiveSpec::new("cost", Direction::Minimise).bounded(10.0),
        ObjectiveSpec::new("yield", Direction::Maximise).bounded(2.0),
    ]
}

fn metrics(entries: &[(&str, f64)]) -> Metrics {
    entries.iter().map(|(name, value)| ((*name).to_owned(), *value)).collect()
}

#[test]
fn orient_negates_a_maximised_metric_only() {
    assert_eq!(orient(Direction::Minimise, 3.0), 3.0);
    assert_eq!(orient(Direction::Maximise, 3.0), -3.0);
}

#[test]
fn violation_is_the_distance_past_the_bound_on_the_wrong_side_only() {
    let cost = ObjectiveSpec::new("c", Direction::Minimise).bounded(10.0);
    let gain = ObjectiveSpec::new("y", Direction::Maximise).bounded(2.0);
    assert_eq!(violation(&cost, 12.0), 2.0);
    assert_eq!(violation(&cost, 9.0), 0.0);
    assert_eq!(violation(&gain, 0.5), 1.5);
    assert_eq!(violation(&gain, 3.0), 0.0);
    assert_eq!(violation(&ObjectiveSpec::new("y", Direction::Maximise), -100.0), 0.0);
}

#[test]
fn objective_values_orients_and_penalises_infeasible_candidates_by_violation() -> TestResult {
    let specs = bounded_specs();
    assert_eq!(objective_values(&specs, &metrics(&[("cost", 4.0), ("yield", 5.0)]))?, [4.0, -5.0]);
    let small = objective_values(&specs, &metrics(&[("cost", 11.0), ("yield", 5.0)]))?;
    let large = objective_values(&specs, &metrics(&[("cost", 15.0), ("yield", 5.0)]))?;
    let feasible = objective_values(&specs, &metrics(&[("cost", 10.0), ("yield", 2.0)]))?;
    assert_eq!(small, [PENALTY_OFFSET * 2.0, PENALTY_OFFSET * 2.0]);
    assert!(large.first() > small.first());
    assert!(feasible.first() < small.first());
    for bad in [
        metrics(&[("cost", 1.0)]),
        metrics(&[("cost", f64::NAN), ("yield", 1.0)]),
        metrics(&[("cost", 1.0), ("yield", f64::INFINITY)]),
    ] {
        assert!(matches!(objective_values(&specs, &bad), Err(Error::Range(_))), "accepted {bad:?}");
    }
    Ok(())
}

#[test]
fn validate_objectives_rejects_none_repeated_names_and_non_finite_bounds() {
    assert!(validate_objectives(&bounded_specs()).is_ok());
    assert!(validate_objectives(&[]).is_err());
    assert!(
        validate_objectives(&[
            ObjectiveSpec::new("cost", Direction::Minimise),
            ObjectiveSpec::new("cost", Direction::Maximise)
        ])
        .is_err()
    );
    assert!(
        validate_objectives(&[ObjectiveSpec::new("a", Direction::Minimise).bounded(f64::NAN)])
            .is_err()
    );
}

// Replicates.

#[test]
fn replicate_seeds_and_mixing_reproduce_the_reference() -> TestResult {
    let reference = fixture("search-reference.json")?;
    let seeds: Vec<[u32; 3]> = serde_json::from_value(at(&reference, "/replicateSeeds")?.clone())?;
    let wrong: Vec<&[u32; 3]> = seeds
        .iter()
        .filter(|[seed, index, expected]| replicate_seed(*seed, *index) != *expected)
        .collect();
    assert!(wrong.is_empty(), "{wrong:?}");
    let mixes: Vec<[u32; 4]> = serde_json::from_value(at(&reference, "/mixSeeds")?.clone())?;
    let wrong: Vec<&[u32; 4]> = mixes
        .iter()
        .filter(|[a, b, mixed, single]| mix_seed(*a, *b) != *mixed || mix32(*a) != *single)
        .collect();
    assert!(wrong.is_empty(), "{wrong:?}");
    Ok(())
}

#[test]
fn replicate_seeds_depend_on_the_search_seed_and_index_and_do_not_collide() {
    assert_eq!(replicate_seed(5, 0), replicate_seed(5, 0));
    assert_ne!(replicate_seed(5, 0), replicate_seed(5, 1));
    assert_ne!(replicate_seed(5, 0), replicate_seed(6, 0));
    let seen: BTreeSet<u32> =
        (0..100).flat_map(|seed| (0..50).map(move |index| replicate_seed(seed, index))).collect();
    assert_eq!(seen.len(), 100 * 50);
}

#[test]
fn summarise_computes_the_sample_statistics_and_a_t_interval() -> TestResult {
    let cases = fixture("replicates-cases.json")?;
    let sample: Vec<f64> = serde_json::from_value(at(&cases, "/sample")?.clone())?;
    let summary = summarise(&sample)?;
    assert_eq!(summary.count, 5);
    assert!((summary.mean - 3.8).abs() < 1e-12);
    assert!((summary.variance - 1.2).abs() < 1e-12);
    let standard_error = (1.2_f64 / 5.0).sqrt();
    assert!((summary.standard_error - standard_error).abs() < 1e-12);
    let half = 2.776_445_105_197_793_4 * standard_error;
    assert!((summary.interval[0] - (3.8 - half)).abs() < 1e-10);
    assert!((summary.interval[1] - (3.8 + half)).abs() < 1e-10);
    let reference = fixture("search-reference.json")?;
    let expected = at(&reference, "/summary")?;
    assert_eq!(Some(hex(summary.mean).as_str()), at(expected, "/mean")?.as_str());
    assert_eq!(Some(hex(summary.variance).as_str()), at(expected, "/variance")?.as_str());
    assert_eq!(
        Some(hex(summary.standard_error).as_str()),
        at(expected, "/standardError")?.as_str()
    );
    let interval: Vec<String> = summary.interval.iter().copied().map(hex).collect();
    assert_eq!(&serde_json::to_value(interval)?, at(expected, "/interval")?);
    Ok(())
}

#[test]
fn summarise_uses_the_table_up_to_thirty_degrees_and_the_normal_quantile_beyond() -> TestResult {
    let two = summarise(&[1.0, 3.0])?;
    assert!((two.interval[1] - two.mean - 12.706_204_736_174_694).abs() < 1e-10);
    let beyond = summarise(&(0..32).map(|i| f64::from(i % 2)).collect::<Vec<_>>())?;
    assert!(((beyond.interval[1] - beyond.mean) / beyond.standard_error - 1.96).abs() < 1e-12);
    let last = summarise(&(0..31).map(f64::from).collect::<Vec<_>>())?;
    assert!(
        ((last.interval[1] - last.mean) / last.standard_error - 2.042_272_456_301_237_8).abs()
            < 1e-10
    );
    Ok(())
}

#[test]
fn summarise_and_mean_reject_too_few_or_non_finite_samples() -> TestResult {
    assert!(summarise(&[1.0]).is_err());
    assert!(summarise(&[1.0, f64::NAN]).is_err());
    assert_eq!(mean(&[1.0, 2.0, 6.0])?, 3.0);
    assert!(mean(&[]).is_err());
    Ok(())
}

// Pareto ranking.

fn vectors(value: &Value) -> Result<Vec<Vec<f64>>, Box<dyn std::error::Error>> {
    Ok(serde_json::from_value(value.clone())?)
}

/// The fixture writes an infinite crowding distance as null.
fn distances(value: &Value) -> Result<Vec<f64>, Box<dyn std::error::Error>> {
    let entries: Vec<Option<f64>> = serde_json::from_value(value.clone())?;
    let mut distances = Vec::new();
    for entry in entries {
        let distance = entry.unwrap_or(f64::INFINITY);
        distances.push(distance);
    }
    Ok(distances)
}

#[test]
fn dominates_needs_no_worse_everywhere_and_better_somewhere() -> TestResult {
    let cases = fixture("pareto-cases.json")?;
    for case in at(&cases, "/dominates")?.as_array().into_iter().flatten() {
        let a: Vec<f64> = serde_json::from_value(at(case, "/a")?.clone())?;
        let b: Vec<f64> = serde_json::from_value(at(case, "/b")?.clone())?;
        assert_eq!(Some(dominates(&a, &b)?), at(case, "/expected")?.as_bool(), "{case}");
    }
    Ok(())
}

#[test]
fn non_dominated_sort_ranks_hand_built_equal_and_single_objective_sets() -> TestResult {
    let cases = fixture("pareto-cases.json")?;
    let fronts = |value: &Value| -> Result<Vec<Vec<usize>>, Box<dyn std::error::Error>> {
        Ok(serde_json::from_value(value.clone())?)
    };
    assert_eq!(
        non_dominated_sort(&vectors(at(&cases, "/points")?)?)?,
        fronts(at(&cases, "/sorts/hand-built/fronts")?)?
    );
    for name in ["equal", "oneObjective"] {
        let case = at(&cases, &format!("/sorts/{name}"))?;
        assert_eq!(
            non_dominated_sort(&vectors(at(case, "/points")?)?)?,
            fronts(at(case, "/fronts")?)?,
            "{name}"
        );
    }
    assert_eq!(non_dominated_sort(&[])?, Vec::<Vec<usize>>::new());
    Ok(())
}

#[test]
fn crowding_distance_matches_every_fixture_case() -> TestResult {
    let cases = fixture("pareto-cases.json")?;
    let points = vectors(at(&cases, "/points")?)?;
    let front = vectors(at(&cases, "/crowding/front")?)?;
    for (name, set) in
        [("ofPoints", &points), ("ofFront", &front), ("reordered", &front), ("single", &points)]
    {
        let case = at(&cases, &format!("/crowding/{name}"))?;
        let members: Vec<usize> = serde_json::from_value(at(case, "/members")?.clone())?;
        assert_eq!(
            crowding_distance(set, &members)?,
            distances(at(case, "/distances")?)?,
            "{name}"
        );
    }
    assert!(crowding_distance(&points, &[]).is_err());
    Ok(())
}

#[test]
fn pareto_front_returns_the_first_front_in_input_order() -> TestResult {
    let cases = fixture("pareto-cases.json")?;
    let evaluations: Vec<Evaluation> = vectors(at(&cases, "/points")?)?
        .into_iter()
        .zip(0..)
        .map(|(objectives, id)| Evaluation {
            candidate: Candidate { id, values: Values::new() },
            objectives,
        })
        .collect();
    let ids: Vec<u64> =
        pareto_front(&evaluations)?.iter().map(|evaluation| evaluation.candidate.id).collect();
    let expected: Vec<u64> =
        serde_json::from_value(at(&cases, "/sorts/hand-built/fronts/0")?.clone())?;
    assert_eq!(ids, expected);
    Ok(())
}

#[test]
fn hypervolume_2d_measures_the_dominated_area_below_the_reference() -> TestResult {
    let cases = fixture("pareto-cases.json")?;
    for case in at(&cases, "/hypervolume")?.as_array().into_iter().flatten() {
        let points: Vec<[f64; 2]> = serde_json::from_value(at(case, "/points")?.clone())?;
        let reference = [
            at(case, "/reference/first")?.as_f64().ok_or("the first reference is not a number")?,
            at(case, "/reference/second")?
                .as_f64()
                .ok_or("the second reference is not a number")?,
        ];
        assert_eq!(Some(hypervolume_2d(&points, reference)), at(case, "/area")?.as_f64(), "{case}");
    }
    Ok(())
}

// Variation.

#[test]
fn variation_operators_stay_in_the_unit_cube() -> TestResult {
    let mut rng = Rng::new(9);
    assert_eq!(clamp_unit(1.5), 1.0);
    assert_eq!(clamp_unit(-0.5), 0.0);
    assert!(clamp_unit(f64::NAN).is_nan());
    let shape = CrossoverShape { index: 15.0, probability: 1.0 };
    for _ in 0..200 {
        let a = [rng.next_float(), rng.next_float(), rng.next_float()];
        let b = [rng.next_float(), rng.next_float(), rng.next_float()];
        let (first, second) = simulated_binary_crossover(&mut rng, &a, &b, shape)?;
        let mutated = polynomial_mutation(&mut rng, &first, 20.0, 1.0);
        let genes = first.iter().chain(&second).chain(&mutated);
        assert!(genes.copied().all(|gene| (0.0..=1.0).contains(&gene)));
        assert!(gaussian(&mut rng)?.is_finite());
    }
    assert!(simulated_binary_crossover(&mut rng, &[0.1], &[0.2, 0.3], shape).is_err());
    Ok(())
}

// Searchers and the generational machinery.

/// A minimal generational algorithm: each offspring is a mutated member of the population, and the best of the old population and the offspring survive.
#[derive(Debug, Clone)]
struct Mutating {
    size: usize,
}

impl GenerationRules for Mutating {
    fn breed(&mut self, population: &[Individual], rng: &mut Rng) -> MotesResult<Vec<Vec<f64>>> {
        let bound =
            u32::try_from(population.len()).map_err(|_| Error::Range("too large".to_owned()))?;
        (0..self.size)
            .map(|_| {
                let index = usize::try_from(rng.next_int(bound)?)
                    .map_err(|_| Error::Range("index".to_owned()))?;
                let parent =
                    population.get(index).ok_or_else(|| Error::Range("parent".to_owned()))?;
                Ok(polynomial_mutation(rng, &parent.point, 20.0, 0.5))
            })
            .collect()
    }

    fn survive(
        &mut self,
        population: &[Individual],
        offspring: &[Individual],
    ) -> MotesResult<Vec<Individual>> {
        let mut all: Vec<Individual> = population.iter().chain(offspring).cloned().collect();
        all.sort_by(|a, b| {
            // Unordered objectives keep their order.
            let order_found = a.objectives.first().partial_cmp(&b.objectives.first());
            order_found.unwrap_or(core::cmp::Ordering::Equal)
        });
        all.truncate(self.size);
        Ok(all)
    }
}

fn settings(context: &SearcherContext) -> GenerationSettings {
    GenerationSettings {
        name: "mutating".to_owned(),
        space: context.space.clone(),
        seed: context.seed,
        objective_count: context.objective_count,
        population_size: 8,
    }
}

struct Case {
    name: &'static str,
    create: Arc<SearcherFactory>,
    restore: fn(&SearcherContext, &Value) -> MotesResult<Box<dyn Searcher>>,
}

fn cases() -> Vec<Case> {
    vec![
        Case {
            name: "random",
            create: Arc::new(|context| Ok(Box::new(RandomSearcher::new(context.clone())?))),
            restore: |context, state| {
                Ok(Box::new(RandomSearcher::from_state(context.clone(), state)?))
            },
        },
        Case {
            name: "generational",
            create: Arc::new(|context| {
                Ok(Box::new(GenerationalSearcher::new(settings(context), Mutating { size: 8 })?))
            }),
            restore: |context, state| {
                Ok(Box::new(GenerationalSearcher::from_state(
                    settings(context),
                    Mutating { size: 8 },
                    state,
                )?))
            },
        },
    ]
}

const SEED: u32 = 20260;
const BUDGET: usize = 150;
const REPLICATES: u32 = 3;
const BATCH: usize = 5;
const SPHERE_BOUND: f64 = 5.0;

fn sphere_space(dimensions: usize) -> ParameterSpace {
    (0..dimensions).fold(ParameterSpace::new(), |space, index| {
        space.with(format!("x{index}"), ParameterSpec::real(-SPHERE_BOUND, SPHERE_BOUND))
    })
}

fn sphere(values: &Values) -> f64 {
    values.iter().filter_map(|(_, value)| value.as_number()).fold(0.0, |sum, x| {
        let square = x * x;
        sum + square
    })
}

/// The sphere plus a bias that depends only on the seed, so replicates differ and the same replicate agrees across candidates.
fn noisy(values: &Values, seed: u32) -> Metrics {
    let bias = f64::from(seed % 1000) / 1000.0;
    metrics(&[("value", sphere(values) + bias)])
}

fn options(create: &Arc<SearcherFactory>) -> SearchOptions {
    SearchOptions::new(
        sphere_space(3),
        vec![ObjectiveSpec::new("value", Direction::Minimise)],
        Arc::clone(create),
        Arc::new(|values: &Values, seed: u32| Ok(noisy(values, seed))),
        BUDGET,
        REPLICATES,
        SEED,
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
fn the_random_searcher_reproduces_the_reference_search_bit_for_bit() -> TestResult {
    let reference = fixture("search-reference.json")?;
    let random = cases().into_iter().find(|case| case.name == "random").ok_or("no random case")?;
    let options = SearchOptions::new(
        sphere_space(3),
        vec![ObjectiveSpec::new("value", Direction::Minimise)],
        random.create,
        Arc::new(|values: &Values, seed: u32| Ok(noisy(values, seed))),
        30,
        3,
        SEED,
    )
    .with_batch_size(4);
    let result = run_search(&options)?;
    let log: Vec<Value> = result
        .log
        .iter()
        .map(|record| -> Result<Value, Box<dyn std::error::Error>> {
            let values: Vec<String> = record
                .candidate
                .values
                .iter()
                .filter_map(|(_, v)| v.as_number())
                .map(hex)
                .collect();
            let value = record.metrics.get("value").copied().ok_or("a record has no value")?;
            Ok(serde_json::json!({
                "id": record.candidate.id,
                "replicate": record.replicate,
                "seed": record.seed,
                "values": values,
                "value": hex(value),
            }))
        })
        .collect::<Result<_, _>>()?;
    assert_eq!(&Value::Array(log), at(&reference, "/randomRun/log")?);
    let evaluations: Vec<Value> = result
        .evaluations
        .iter()
        .map(|evaluation| {
            let objectives: Vec<String> = evaluation.objectives.iter().copied().map(hex).collect();
            serde_json::json!({ "id": evaluation.candidate.id, "objectives": objectives })
        })
        .collect();
    assert_eq!(&Value::Array(evaluations), at(&reference, "/randomRun/evaluations")?);
    Ok(())
}

#[test]
fn a_search_gives_an_identical_log_for_a_seed_and_another_for_another_seed() -> TestResult {
    for case in cases() {
        let first = serde_json::to_string(&run_search(&options(&case.create))?.log)?;
        let second = serde_json::to_string(&run_search(&options(&case.create))?.log)?;
        let mut other_options = options(&case.create);
        other_options.search_seed = SEED + 1;
        let other = serde_json::to_string(&run_search(&other_options)?.log)?;
        assert_eq!(second, first, "{}", case.name);
        assert_ne!(other, first, "{}", case.name);
    }
    Ok(())
}

#[test]
fn a_search_resumes_from_any_prefix_of_its_log_to_the_uninterrupted_result() -> TestResult {
    let cuts: Vec<usize> =
        serde_json::from_value(at(&fixture("run-cuts.json")?, "/cuts")?.clone())?;
    for case in cases() {
        let full = run_search(&options(&case.create))?;
        let expected = serde_json::to_string(&full)?;
        for cut in &cuts {
            let calls = Arc::new(AtomicUsize::new(0));
            let tally = Arc::clone(&calls);
            let mut counted = options(&case.create);
            counted.evaluate = Arc::new(move |values: &Values, seed: u32| {
                tally.fetch_add(1, Ordering::SeqCst);
                Ok(noisy(values, seed))
            });
            // The prefix passes through JSON text, as a stored log would.
            let prefix: Vec<EvaluationRecord> = serde_json::from_str(&serde_json::to_string(
                &full.log.get(..*cut).ok_or("cut beyond the log")?,
            )?)?;
            let resumed = resume_from(&counted, &prefix)?;
            assert_eq!(serde_json::to_string(&resumed)?, expected, "{} cut {cut}", case.name);
            assert_eq!(
                calls.load(Ordering::SeqCst),
                full.log.len() - cut,
                "{} cut {cut}",
                case.name
            );
        }
    }
    Ok(())
}

#[test]
fn a_search_is_unchanged_by_the_order_the_executor_completes_the_work() -> TestResult {
    for case in cases() {
        let sequential = run_search(&options(&case.create))?;
        let reversed = run_search(&options(&case.create).with_executor(Arc::new(ReverseExecutor)))?;
        assert_eq!(
            serde_json::to_string(&reversed)?,
            serde_json::to_string(&sequential)?,
            "{}",
            case.name
        );
    }
    Ok(())
}

/// Wraps a searcher and records the candidate ids of every `tell`.
struct Recording {
    inner: Box<dyn Searcher>,
    told: Arc<Mutex<Vec<Vec<u64>>>>,
}

impl Searcher for Recording {
    fn name(&self) -> &str {
        self.inner.name()
    }

    fn ask(&mut self, count: usize) -> MotesResult<Vec<Candidate>> {
        self.inner.ask(count)
    }

    fn tell(&mut self, results: &[Evaluation]) -> MotesResult<()> {
        if let Ok(mut told) = self.told.lock() {
            told.push(results.iter().map(|result| result.candidate.id).collect());
        }
        self.inner.tell(results)
    }

    fn state(&self) -> Value {
        self.inner.state()
    }
}

#[test]
fn a_search_tells_the_searcher_in_candidate_id_order_whatever_the_completion_order() -> TestResult {
    for case in cases() {
        let told = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&told);
        let inner = Arc::clone(&case.create);
        let mut recorded = options(&case.create).with_executor(Arc::new(ReverseExecutor));
        recorded.searcher = Arc::new(move |context| {
            Ok(Box::new(Recording { inner: inner(context)?, told: Arc::clone(&sink) }))
        });
        run_search(&recorded)?;
        let orders = told.lock().map_err(|_| "poisoned")?.clone();
        assert!(!orders.is_empty(), "{}", case.name);
        assert!(orders.iter().all(|ids| ids.is_sorted()), "{}: {orders:?}", case.name);
    }
    Ok(())
}

#[test]
fn a_search_shares_replicate_seeds_between_candidates_and_spends_only_the_budget() -> TestResult {
    for case in cases() {
        let result = run_search(&options(&case.create))?;
        let mut seeds: BTreeMap<u32, BTreeSet<u32>> = BTreeMap::new();
        for record in &result.log {
            seeds.entry(record.replicate).or_default().insert(record.seed);
        }
        assert_eq!(
            seeds.values().map(BTreeSet::len).collect::<Vec<_>>(),
            [1, 1, 1],
            "{}",
            case.name
        );
        let distinct: BTreeSet<&u32> = seeds.values().flatten().collect();
        assert_eq!(distinct.len(), 3, "{}", case.name);
        assert!(result.log.len() <= BUDGET, "{}", case.name);
    }
    Ok(())
}

#[test]
fn a_searcher_restores_from_its_state_through_json_text_to_the_same_continuation() -> TestResult {
    let context = SearcherContext { space: sphere_space(3), objective_count: 1, seed: SEED };
    let told = |searcher: &mut dyn Searcher| -> MotesResult<()> {
        let candidates = searcher.ask(BATCH)?;
        let results: Vec<Evaluation> = candidates
            .into_iter()
            .map(|candidate| {
                let objectives = vec![sphere(&candidate.values)];
                Evaluation { candidate, objectives }
            })
            .collect();
        searcher.tell(&results)
    };
    for case in cases() {
        let mut live = (case.create)(&context)?;
        for _ in 0..3 {
            told(live.as_mut())?;
        }
        let saved: Value = serde_json::from_str(&serde_json::to_string(&live.state())?)?;
        let mut restored = (case.restore)(&context, &saved)?;
        for _ in 0..4 {
            told(live.as_mut())?;
            told(restored.as_mut())?;
        }
        assert_eq!(restored.ask(BATCH)?, live.ask(BATCH)?, "{}", case.name);
        assert_eq!(restored.state(), live.state(), "{}", case.name);
        assert_eq!(restored.name(), live.name());
    }
    Ok(())
}

#[test]
fn a_generational_searcher_refuses_results_it_is_not_awaiting_and_states_that_do_not_fit()
-> TestResult {
    let context = SearcherContext { space: sphere_space(2), objective_count: 1, seed: 1 };
    let mut searcher = GenerationalSearcher::new(settings(&context), Mutating { size: 8 })?;
    let candidates = searcher.ask(2)?;
    let first = candidates.first().ok_or("no candidate")?.clone();
    let stranger = Candidate { id: 7, values: first.values.clone() };
    assert!(searcher.tell(&[Evaluation { candidate: stranger, objectives: vec![1.0] }]).is_err());
    assert!(
        searcher
            .tell(&[Evaluation { candidate: first.clone(), objectives: vec![1.0, 2.0] }])
            .is_err()
    );
    searcher.tell(&[Evaluation { candidate: first.clone(), objectives: vec![1.0] }])?;
    assert!(searcher.tell(&[Evaluation { candidate: first, objectives: vec![1.0] }]).is_err());
    let mut state = searcher.state();
    if let Some(issued) = state.get_mut("issued") {
        *issued = Value::from(99);
    }
    assert!(
        GenerationalSearcher::from_state(settings(&context), Mutating { size: 8 }, &state).is_err()
    );
    let mut small = settings(&context);
    small.population_size = 1;
    assert!(GenerationalSearcher::new(small, Mutating { size: 8 }).is_err());
    assert!(
        RandomSearcher::from_state(
            context.clone(),
            &serde_json::json!({ "rng": [0, 0, 0, 0], "nextId": 0 })
        )
        .is_err()
    );
    assert!(
        RandomSearcher::from_state(
            context,
            &serde_json::json!({ "rng": [1, 2, 3, 4], "nextId": -1 })
        )
        .is_err()
    );
    Ok(())
}

#[test]
fn a_search_averages_replicates_into_the_objective_and_logs_plain_json() -> TestResult {
    let random = cases().into_iter().find(|case| case.name == "random").ok_or("no random case")?;
    let mut small = options(&random.create);
    small.budget = 12;
    let result = run_search(&small)?;
    assert_eq!(result.evaluations.len(), 4);
    for evaluation in &result.evaluations {
        let own: Vec<f64> = result
            .log
            .iter()
            .filter(|record| record.candidate.id == evaluation.candidate.id)
            .filter_map(|record| record.metrics.get("value").copied())
            .collect();
        assert_eq!(own.len(), 3);
        let average = own.iter().sum::<f64>() / 3.0;
        let objective =
            evaluation.objectives.first().copied().ok_or("an evaluation has no objective")?;
        assert!((objective - average).abs() < 1e-12);
    }
    let round_trip: Vec<EvaluationRecord> =
        serde_json::from_str(&serde_json::to_string(&result.log)?)?;
    assert_eq!(round_trip, result.log);
    Ok(())
}

#[test]
fn a_search_cancels_the_noise_candidates_share_through_common_random_numbers() -> TestResult {
    let random = cases().into_iter().find(|case| case.name == "random").ok_or("no random case")?;
    let mut small = options(&random.create);
    small.budget = 30;
    let result = run_search(&small)?;
    let record = |id: u64, replicate: u32| {
        result.log.iter().find(|r| r.candidate.id == id && r.replicate == replicate)
    };
    for replicate in 0..REPLICATES {
        let (Some(a), Some(b)) = (record(0, replicate), record(1, replicate)) else {
            return Err("missing records".into());
        };
        let metric = |r: &EvaluationRecord| r.metrics.get("value").copied().ok_or("no value");
        let gap =
            metric(b)? - metric(a)? - (sphere(&b.candidate.values) - sphere(&a.candidate.values));
        assert!(gap.abs() < 1e-9, "replicate {replicate}: {gap}");
    }
    Ok(())
}

#[test]
fn a_search_penalises_a_candidate_that_breaks_a_constraint_behind_every_feasible_one() -> TestResult
{
    let random = cases().into_iter().find(|case| case.name == "random").ok_or("no random case")?;
    let mut constrained = options(&random.create);
    constrained.budget = 60;
    constrained.objectives = vec![ObjectiveSpec::new("value", Direction::Minimise).bounded(20.0)];
    let result = run_search(&constrained)?;
    let objectives: Vec<f64> =
        result.evaluations.iter().filter_map(|e| e.objectives.first().copied()).collect();
    let (infeasible, feasible): (Vec<f64>, Vec<f64>) =
        objectives.iter().partition(|value| **value > 1e20);
    assert_ne!(infeasible, Vec::<f64>::new());
    assert_ne!(feasible, Vec::<f64>::new());
    assert!(feasible.iter().all(|value| *value <= 21.0));
    Ok(())
}

/// A searcher that offers a fixed number of candidates and then no more.
struct Finite {
    space: ParameterSpace,
    remaining: u64,
    next_id: u64,
}

impl Searcher for Finite {
    fn name(&self) -> &'static str {
        "finite"
    }

    fn ask(&mut self, count: usize) -> MotesResult<Vec<Candidate>> {
        let requested = u64::try_from(count)
            .map_err(|_| Error::OutOfRange("the count does not fit 64 bits".to_owned()))?;
        let take = self.remaining.min(requested);
        let candidates = (0..take)
            .map(|offset| {
                Ok(Candidate {
                    id: self.next_id + offset,
                    values: decode_unit(&self.space, &[0.5, 0.5, 0.5])?,
                })
            })
            .collect::<MotesResult<Vec<_>>>()?;
        self.remaining -= take;
        self.next_id += take;
        Ok(candidates)
    }

    fn tell(&mut self, _results: &[Evaluation]) -> MotesResult<()> {
        Ok(())
    }

    fn state(&self) -> Value {
        serde_json::json!({ "remaining": self.remaining, "nextId": self.next_id })
    }
}

#[test]
fn a_search_stops_when_the_searcher_has_no_more_candidates() -> TestResult {
    let create: Arc<SearcherFactory> = Arc::new(|context| {
        Ok(Box::new(Finite { space: context.space.clone(), remaining: 64, next_id: 0 }))
    });
    let mut exhausting = options(&create);
    exhausting.budget = 100_000;
    exhausting.replicates = 1;
    assert_eq!(run_search(&exhausting)?.evaluations.len(), 64);
    Ok(())
}

#[test]
fn a_search_rejects_a_foreign_log_bad_budgets_and_bad_metrics() -> TestResult {
    let random = cases().into_iter().find(|case| case.name == "random").ok_or("no random case")?;
    let full = run_search(&options(&random.create))?;
    let mut other_seed = options(&random.create);
    other_seed.search_seed = SEED + 1;
    assert!(matches!(
        resume_from(&other_seed, &full.log),
        Err(Error::LogMismatch { candidate: 0, replicate: 0 })
    ));
    let mut no_budget = options(&random.create);
    no_budget.budget = 0;
    assert!(matches!(run_search(&no_budget), Err(Error::Range(_))));
    let mut no_replicates = options(&random.create);
    no_replicates.replicates = 0;
    assert!(matches!(run_search(&no_replicates), Err(Error::Range(_))));
    let mut no_batch = options(&random.create);
    no_batch.batch_size = 0;
    assert!(matches!(run_search(&no_batch), Err(Error::Range(_))));
    let mut not_finite = options(&random.create);
    not_finite.evaluate = Arc::new(|_, _| Ok(metrics(&[("value", f64::NAN)])));
    assert!(matches!(run_search(&not_finite), Err(Error::Range(_))));
    let mut missing = options(&random.create);
    missing.evaluate = Arc::new(|_, _| Ok(metrics(&[("other", 1.0)])));
    assert!(matches!(run_search(&missing), Err(Error::Range(_))));
    Ok(())
}

#[test]
fn best_evaluation_is_the_smallest_first_objective_and_the_earliest_on_a_tie() -> TestResult {
    let evaluation = |id: u64, objective: f64| Evaluation {
        candidate: Candidate { id, values: Values::new() },
        objectives: vec![objective],
    };
    let evaluations =
        [evaluation(0, 3.0), evaluation(1, 1.0), evaluation(2, 1.0), evaluation(3, 2.0)];
    assert_eq!(best_evaluation(&evaluations)?.candidate.id, 1);
    assert!(best_evaluation(&[]).is_err());
    Ok(())
}

// Pinned against the reference: values the TypeScript computed for the variation operators, a generational search, tied crowding distances and fronts found out of index order (`tests/fixtures/variation-reference.json`).

#[test]
fn the_variation_operators_reproduce_the_reference_bit_for_bit() -> TestResult {
    let reference = fixture("variation-reference.json")?;
    let mut rng = Rng::new(9);
    let shape = CrossoverShape { index: 15.0, probability: 0.9 };
    let mut drawn = Vec::new();
    for _ in 0..6 {
        let a = [rng.next_float(), rng.next_float(), rng.next_float()];
        let b = [rng.next_float(), rng.next_float(), rng.next_float()];
        let (first, second) = simulated_binary_crossover(&mut rng, &a, &b, shape)?;
        let mutated = polynomial_mutation(&mut rng, &first, 20.0, 0.5);
        let deviate = gaussian(&mut rng)?;
        let bits = |values: &[f64]| values.iter().copied().map(hex).collect::<Vec<_>>();
        drawn.push(serde_json::json!({
            "a": bits(&a),
            "b": bits(&b),
            "first": bits(&first),
            "second": bits(&second),
            "mutated": bits(&mutated),
            "gaussian": hex(deviate),
        }));
    }
    assert_eq!(&Value::Array(drawn), at(&reference, "/variation")?);
    Ok(())
}

#[test]
fn a_generational_searcher_follows_the_reference_trajectory() -> TestResult {
    let reference = fixture("variation-reference.json")?;
    let context = SearcherContext { space: sphere_space(3), objective_count: 1, seed: SEED };
    let mut searcher = GenerationalSearcher::new(settings(&context), Mutating { size: 8 })?;
    let mut asked = Vec::new();
    for _ in 0..7 {
        let candidates = searcher.ask(5)?;
        asked.push(Value::Array(
            candidates
                .iter()
                .map(|candidate| {
                    let values: Vec<String> = candidate
                        .values
                        .iter()
                        .filter_map(|(_, v)| v.as_number())
                        .map(hex)
                        .collect();
                    serde_json::json!({ "id": candidate.id, "values": values })
                })
                .collect(),
        ));
        let results: Vec<Evaluation> = candidates
            .into_iter()
            .map(|candidate| {
                let objectives = vec![sphere(&candidate.values)];
                Evaluation { candidate, objectives }
            })
            .collect();
        searcher.tell(&results)?;
    }
    assert_eq!(&Value::Array(asked), at(&reference, "/generational/asked")?);
    let state = searcher.state();
    for key in ["generation", "planStart", "issued"] {
        assert_eq!(state.get(key), Some(at(&reference, &format!("/generational/{key}"))?), "{key}");
    }
    Ok(())
}

#[test]
fn crowding_ties_and_out_of_order_fronts_match_the_reference() -> TestResult {
    let reference = fixture("variation-reference.json")?;
    let tied = vectors(at(&reference, "/crowdingTies/points")?)?;
    let members: Vec<usize> =
        serde_json::from_value(at(&reference, "/crowdingTies/members")?.clone())?;
    assert_eq!(
        crowding_distance(&tied, &members)?,
        distances(at(&reference, "/crowdingTies/distances")?)?
    );
    let points = vectors(at(&reference, "/sortOrder/points")?)?;
    let fronts: Vec<Vec<usize>> =
        serde_json::from_value(at(&reference, "/sortOrder/fronts")?.clone())?;
    assert_eq!(non_dominated_sort(&points)?, fronts);
    Ok(())
}

#[test]
fn resuming_refuses_a_record_whose_values_or_seed_alone_differ() -> TestResult {
    let random = cases().into_iter().find(|case| case.name == "random").ok_or("no random case")?;
    let options = options(&random.create);
    let full = run_search(&options)?;
    let prefix = full.log.get(..7).ok_or("a short log")?;
    let mut other_values = prefix.to_vec();
    let mut other_seed = prefix.to_vec();
    let target = 4;
    let (Some(values_record), Some(seed_record)) =
        (other_values.get_mut(target), other_seed.get_mut(target))
    else {
        return Err("no record to edit".into());
    };
    values_record.candidate.values.insert("x0", 0.25);
    seed_record.seed = seed_record.seed.wrapping_add(1);
    let expected = (values_record.candidate.id, values_record.replicate);
    for log in [other_values, other_seed] {
        match resume_from(&options, &log) {
            Err(Error::LogMismatch { candidate, replicate }) => {
                assert_eq!((candidate, replicate), expected);
            }
            other => return Err(format!("expected a log mismatch, got {other:?}").into()),
        }
    }
    Ok(())
}
