//! The plain-data layer every binding shares, checked against the committed golden files and baselines: a search stepped with its runs told back in shuffled order writes the library's log, shards merge into it, the two-step analysis gives the library's indices, and every registered model reproduces its baseline.

use motes::model::{evaluate_model, model_by_id, models};
use motes::search::analyse::{
    AnalysisOptions, MorrisAnalysisOptions, SobolAnalysisOptions, analyse_morris, analyse_sobol,
};
use motes::search::linear_algebra::times;
use motes::search::parameter::Values;
use motes::search::run::{EvaluationRecord, Metrics, Model, SearchOptions, run_search};
use motes::{Error, Result, Rng, js, math};
use motes_fixtures::baselines::{BASELINE_SEED, all};
use motes_fixtures::digest::{digest_doubles, fnv1a64};
use motes_fixtures::golden::bits;
use motes_host::analysis::{
    AnalysisOutcome, AnalysisRequest, merge_analysis_logs, run_model_analysis,
    run_model_analysis_shard,
};
use motes_host::request::{SearchRequest, parse, write};
use motes_host::scenario::{ModelWorld, list_models};
use motes_host::stepped::{Outcome, SteppedSearch, merge_logs, run_model_search};
use motes_host::summary::summarise_log;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::Arc;

/// The settings of `motes_fixtures::golden::searches`.
const SEARCH_SEED: u32 = 20_260;
const SEARCH_BUDGET: usize = 120;
const SEARCH_REPLICATES: u32 = 2;
const SEARCH_BATCH: usize = 5;
/// The seed the completion order of the runs is shuffled with.
const SHUFFLE_SEED: u32 = 99;
/// The ticks the model searches and analyses below run for, small so the tests stay quick.
const MODEL_TICKS: u64 = 3;

fn golden(name: &str) -> Result<Value> {
    let path: PathBuf =
        [env!("CARGO_MANIFEST_DIR"), "..", "motes", "tests", "golden", name].iter().collect();
    let text = std::fs::read_to_string(path).map_err(|error| Error::Range(error.to_string()))?;
    serde_json::from_str(&text).map_err(|error| Error::Range(error.to_string()))
}

fn field<'v>(value: &'v Value, key: &str) -> Result<&'v Value> {
    value.get(key).ok_or_else(|| Error::Range(format!("no {key}")))
}

/// The square, rounded once, as the fixtures write it.
const fn square(x: f64) -> f64 {
    x * x
}

/// The golden searches' model, as `motes_fixtures::golden` writes it.
fn near_far(values: &Values, seed: u32) -> Metrics {
    let mut near = f64::from(seed % 1000) / 1000.0;
    let mut far = 0.0;
    for x in values.iter().filter_map(|(_, value)| value.as_number()) {
        near += square(x);
        far += square(x - 2.0);
    }
    Metrics::from([("near".to_owned(), near), ("far".to_owned(), far)])
}

/// Each golden search's searcher and objectives as plain data, keyed as in the `search` entry of `v3_manifest.json`.
fn golden_searchers() -> Vec<(&'static str, &'static str, &'static str)> {
    let one = r#"[{"name":"near","direction":"minimise"}]"#;
    let two = r#"[{"name":"near","direction":"minimise"},{"name":"far","direction":"minimise"}]"#;
    vec![
        ("grid", r#"{"name":"grid","levels":4}"#, one),
        ("random", r#"{"name":"random"}"#, one),
        ("latin-hypercube", r#"{"name":"latin-hypercube","samples":40}"#, one),
        ("sobol", r#"{"name":"sobol"}"#, one),
        (
            "annealing",
            r#"{"name":"annealing","initialTemperature":5,"finalTemperature":0.05,"coolingMoves":60,"stepSize":0.15}"#,
            one,
        ),
        ("genetic", r#"{"name":"genetic","populationSize":8}"#, one),
        ("nsga2 one objective", r#"{"name":"nsga2","populationSize":8}"#, one),
        ("nsga2 two objectives", r#"{"name":"nsga2","populationSize":8}"#, two),
    ]
}

fn golden_request(searcher: &str, objectives: &str, shard: &str) -> Result<SearchRequest> {
    parse(&format!(
        r#"{{"space":{{"x0":{{"kind":"real","min":-3,"max":3}},"x1":{{"kind":"real","min":-3,"max":3}},"x2":{{"kind":"real","min":-3,"max":3}}}},"objectives":{objectives},"searcher":{searcher},"budget":{SEARCH_BUDGET},"replicates":{SEARCH_REPLICATES},"seed":{SEARCH_SEED},"batchSize":{SEARCH_BATCH}{shard}}}"#
    ))
}

/// Drives a stepped search to its end, performing the runs with `evaluate` and telling each batch back in an order shuffled by `rng`, in pieces of at most three.
fn drive(
    mut search: SteppedSearch,
    evaluate: &dyn Fn(&Values, u32) -> Result<Metrics>,
    rng: &mut Rng,
) -> Result<Outcome> {
    while !search.is_done() {
        let mut records: Vec<EvaluationRecord> = search
            .ask(usize::MAX)?
            .into_iter()
            .map(|run| {
                Ok(EvaluationRecord {
                    metrics: evaluate(&run.candidate.values, run.seed)?,
                    candidate: run.candidate,
                    replicate: run.replicate,
                    seed: run.seed,
                })
            })
            .collect::<Result<_>>()?;
        for index in (1..records.len()).rev() {
            let bound = u32::try_from(index + 1)
                .map_err(|_| Error::Range("too many records to shuffle".to_owned()))?;
            let other = js::index_of(rng.next_int(bound)?)?;
            records.swap(index, other);
        }
        while !records.is_empty() {
            let rest = records.split_off(records.len().min(3));
            search.tell(records)?;
            records = rest;
        }
    }
    search.outcome()
}

fn search_entry(outcome: &Outcome) -> Result<Value> {
    let evaluations =
        outcome.evaluations.as_ref().ok_or_else(|| Error::Range("a shard".to_owned()))?;
    let metrics: Vec<f64> =
        outcome.log.iter().flat_map(|record| record.metrics.values().copied()).collect();
    let best = evaluations
        .iter()
        .filter_map(|evaluation| evaluation.objectives.first().copied())
        .fold(f64::INFINITY, js::min);
    Ok(json!({
        "runs": outcome.log.len(),
        "candidates": evaluations.len(),
        "logDigest": fnv1a64(write(&outcome.log)?.as_bytes()),
        "metricsDigest": digest_doubles(&metrics),
        "best": bits(best),
    }))
}

#[test]
fn a_stepped_search_told_in_shuffled_order_reproduces_every_golden_search() -> Result<()> {
    let manifest = golden("v3_manifest.json")?;
    let expected = field(&manifest, "search")?;
    let mut rng = Rng::new(SHUFFLE_SEED);
    for (name, searcher, objectives) in golden_searchers() {
        let search = SteppedSearch::new(golden_request(searcher, objectives, "")?)?;
        let outcome = drive(search, &|values, seed| Ok(near_far(values, seed)), &mut rng)?;
        assert_eq!(&search_entry(&outcome)?, field(expected, name)?, "{name}");
    }
    Ok(())
}

#[test]
fn shards_merge_into_the_unsharded_log() -> Result<()> {
    let mut rng = Rng::new(SHUFFLE_SEED);
    let evaluate = |values: &Values, seed: u32| Ok(near_far(values, seed));
    for (name, searcher, objectives) in golden_searchers() {
        let whole = drive(
            SteppedSearch::new(golden_request(searcher, objectives, "")?)?,
            &evaluate,
            &mut rng,
        )?;
        let count = 3;
        let mut shards = Vec::new();
        for index in 1..=count {
            let shard = format!(r#","shard":{{"index":{index},"count":{count}}}"#);
            let outcome = drive(
                SteppedSearch::new(golden_request(searcher, objectives, &shard)?)?,
                &evaluate,
                &mut rng,
            )?;
            assert_eq!(outcome.evaluations, None, "{name}");
            shards.push(outcome.log);
        }
        assert!(shards.iter().all(|log| !log.is_empty()), "{name}");
        assert_eq!(merge_logs(shards)?, whole.log, "{name}");
    }
    Ok(())
}

#[test]
fn merging_refuses_a_gap_or_a_duplicate() -> Result<()> {
    let evaluate = |values: &Values, seed: u32| Ok(near_far(values, seed));
    let mut rng = Rng::new(SHUFFLE_SEED);
    let (_, searcher, objectives) = golden_searchers().swap_remove(1);
    let log =
        drive(SteppedSearch::new(golden_request(searcher, objectives, "")?)?, &evaluate, &mut rng)?
            .log;
    let mut gap = log.clone();
    gap.remove(4);
    assert!(merge_logs(vec![gap]).is_err());
    assert!(merge_logs(vec![log.clone(), log.iter().take(1).cloned().collect()]).is_err());
    let mut short = log;
    short.pop();
    assert!(merge_logs(vec![short]).is_err());
    Ok(())
}

#[test]
fn tell_refuses_records_that_were_not_asked_for() -> Result<()> {
    let (_, searcher, objectives) = golden_searchers().swap_remove(1);
    let mut search = SteppedSearch::new(golden_request(searcher, objectives, "")?)?;
    let runs = search.ask(2)?;
    let record =
        |index: usize, change: &dyn Fn(&mut EvaluationRecord)| -> Result<EvaluationRecord> {
            let run = runs.get(index).ok_or_else(|| Error::Range("no run".to_owned()))?.clone();
            let mut record = EvaluationRecord {
                metrics: near_far(&run.candidate.values, run.seed),
                candidate: run.candidate,
                replicate: run.replicate,
                seed: run.seed,
            };
            change(&mut record);
            Ok(record)
        };
    assert!(search.tell(vec![record(0, &|r| r.seed += 1)?]).is_err());
    assert!(search.tell(vec![record(0, &|r| r.candidate.values.insert("x0", 9.0))?]).is_err());
    assert!(search.tell(vec![record(0, &|r| r.candidate.id += 1000)?]).is_err());
    assert!(
        search
            .tell(vec![record(0, &|r| {
                r.metrics.insert("near".to_owned(), f64::NAN);
            })?])
            .is_err()
    );
    search.tell(vec![record(1, &|_| ())?])?;
    assert!(search.tell(vec![record(1, &|_| ())?]).is_err(), "told twice");
    let told = runs.get(1).map(|run| (run.candidate.id, run.replicate));
    let more = search.ask(usize::MAX)?;
    assert!(more.iter().all(|run| Some((run.candidate.id, run.replicate)) != told));
    Ok(())
}

fn numeric_entry(outcome: &Outcome) -> Result<Value> {
    let evaluations =
        outcome.evaluations.as_ref().ok_or_else(|| Error::Range("a shard".to_owned()))?;
    let values: Vec<f64> = outcome
        .log
        .iter()
        .flat_map(|record| {
            record.candidate.values.iter().filter_map(|(_, value)| value.as_number())
        })
        .collect();
    let objectives: Vec<Value> =
        evaluations.iter().filter_map(|e| e.objectives.first().copied()).map(bits).collect();
    Ok(
        json!({ "evaluations": evaluations.len(), "objectives": objectives, "valuesDigest": digest_doubles(&values) }),
    )
}

fn coordinates(values: &Values) -> Result<Vec<f64>> {
    values.names().map(|name| values.number(name)).collect()
}

#[test]
fn the_numerical_searchers_reproduce_their_golden_logs() -> Result<()> {
    let manifest = golden("v3_manifest.json")?;
    let expected = field(&manifest, "searchNumeric")?;
    let mut rng = Rng::new(SHUFFLE_SEED);
    let rosenbrock = |values: &Values, _seed: u32| {
        let x = coordinates(values)?;
        let mut sum = 0.0;
        for pair in x.windows(2) {
            if let [a, b] = pair {
                let valley = square(b - square(*a));
                sum += times(100.0, valley) + square(1.0 - a);
            }
        }
        Ok(Metrics::from([("value".to_owned(), sum)]))
    };
    let cmaes = parse(
        r#"{"space":{"x0":{"kind":"real","min":-2.048,"max":2.048},"x1":{"kind":"real","min":-2.048,"max":2.048}},"objectives":[{"name":"value","direction":"minimise"}],"searcher":{"name":"cmaes"},"budget":160,"seed":3,"batchSize":8}"#,
    )?;
    let outcome = drive(SteppedSearch::new(cmaes)?, &rosenbrock, &mut rng)?;
    assert_eq!(&numeric_entry(&outcome)?, field(expected, "cmaes")?);
    let multimodal = |values: &Values, _seed: u32| {
        let x = values.number("x")?;
        Ok(Metrics::from([(
            "value".to_owned(),
            -times(1.4 - times(3.0, x), math::sin(times(18.0, x))?),
        )]))
    };
    let bayesian = parse(
        r#"{"space":{"x":{"kind":"real","min":0,"max":1.2}},"objectives":[{"name":"value","direction":"minimise"}],"searcher":{"name":"bayesian"},"budget":12,"seed":2,"batchSize":1}"#,
    )?;
    let outcome = drive(SteppedSearch::new(bayesian)?, &multimodal, &mut rng)?;
    assert_eq!(&numeric_entry(&outcome)?, field(expected, "bayesian")?);
    Ok(())
}

fn unit_cube_analysis(method: &str) -> Result<AnalysisRequest> {
    parse(&format!(
        r#"{{"space":{{"a":{{"kind":"real","min":0,"max":1}},"b":{{"kind":"real","min":0,"max":1}},"c":{{"kind":"real","min":0,"max":1}}}},"metric":"value","seed":1,"method":{method}}}"#
    ))
}

fn analyse(
    request: &AnalysisRequest,
    function: &dyn Fn(&[f64]) -> Result<f64>,
) -> Result<AnalysisOutcome> {
    let mut records: Vec<EvaluationRecord> = request
        .runs()?
        .into_iter()
        .map(|run| {
            let value = function(&coordinates(&run.candidate.values)?)?;
            Ok(EvaluationRecord {
                metrics: Metrics::from([("value".to_owned(), value)]),
                candidate: run.candidate,
                replicate: run.replicate,
                seed: run.seed,
            })
        })
        .collect::<Result<_>>()?;
    records.reverse();
    request.finish(records)
}

#[test]
fn the_two_step_analyses_reproduce_the_golden_indices() -> Result<()> {
    let manifest = golden("v3_manifest.json")?;
    let expected = field(&manifest, "searchNumeric")?;
    let morris =
        analyse(&unit_cube_analysis(r#"{"name":"morris","levels":4,"trajectories":8}"#)?, &|p| {
            let [a, b, c] = p else { return Err(Error::Range("three coordinates".to_owned())) };
            Ok(a + times(*b, *b) + math::sin(times(3.0, *c))?)
        })?;
    let AnalysisOutcome::Morris { parameters } = morris else {
        return Err(Error::Range("morris".to_owned()));
    };
    let screened: Vec<Value> = parameters
        .values()
        .map(|own| json!({ "mu": bits(own.mu), "muStar": bits(own.mu_star), "sigma": bits(own.sigma), "effects": own.effects.iter().copied().map(bits).collect::<Vec<_>>() }))
        .collect();
    assert_eq!(&Value::Array(screened), field(expected, "morris")?);
    let pi = core::f64::consts::PI;
    let sobol =
        analyse(&unit_cube_analysis(r#"{"name":"sobol","samples":256,"resamples":20}"#)?, &|p| {
            let x: Vec<f64> = p.iter().map(|u| -pi + times(2.0 * pi, *u)).collect();
            let [x0, x1, x2] = x.as_slice() else {
                return Err(Error::Range("three coordinates".to_owned()));
            };
            let first = math::sin(*x0)?;
            let second = math::sin(*x1)?;
            Ok(first
                + times(7.0, times(second, second))
                + times(times(0.1, math::pow_int(*x2, 4)), first))
        })?;
    let AnalysisOutcome::Sobol { parameters, variance } = sobol else {
        return Err(Error::Range("sobol".to_owned()));
    };
    let estimates = |pick: &dyn Fn(
        &motes_host::analysis::SobolResult,
    ) -> motes_host::analysis::Estimate|
     -> Value {
        Value::Array(parameters.values().map(|own| { let e = pick(own); json!({ "value": bits(e.value), "interval": [bits(e.interval[0]), bits(e.interval[1])] }) }).collect())
    };
    let actual = json!({ "firstOrder": estimates(&|own| own.first_order), "total": estimates(&|own| own.total), "variance": bits(variance) });
    assert_eq!(&actual, field(expected, "sobol")?);
    Ok(())
}

#[test]
fn a_model_analysis_equals_the_librarys() -> Result<()> {
    let life = model_by_id("life")?;
    let fixed = Values::new().with("size", 8.0);
    let evaluate: Arc<Model> = Arc::new(move |values: &Values, seed: u32| {
        let mut chosen = fixed.clone();
        for (name, value) in values.iter() {
            chosen.insert(name, value.clone());
        }
        evaluate_model(&life, &chosen, seed, MODEL_TICKS)
    });
    let space = parse(r#"{"density":{"kind":"real","min":0.1,"max":0.6}}"#)?;
    let analysis = AnalysisOptions::new(space, evaluate, "density", 2, 4);
    let request = |method: &str| -> Result<AnalysisRequest> {
        parse(&format!(
            r#"{{"model":"life","values":{{"size":8}},"ranges":{{"density":{{"min":0.1,"max":0.6}}}},"ticks":{MODEL_TICKS},"metric":"density","replicates":2,"seed":4,"method":{method}}}"#
        ))
    };
    let morris = run_model_analysis(&request(r#"{"name":"morris","levels":4,"trajectories":3}"#)?)?;
    let library = analyse_morris(&MorrisAnalysisOptions {
        analysis: analysis.clone(),
        levels: 4,
        trajectories: 3,
    })?;
    let AnalysisOutcome::Morris { parameters } = morris else {
        return Err(Error::Range("morris".to_owned()));
    };
    let own = parameters.get("density").ok_or_else(|| Error::Range("density".to_owned()))?;
    let theirs = library.get("density").ok_or_else(|| Error::Range("density".to_owned()))?;
    assert_eq!(
        (own.mu.to_bits(), own.mu_star.to_bits(), own.sigma.to_bits()),
        (theirs.mu.to_bits(), theirs.mu_star.to_bits(), theirs.sigma.to_bits())
    );
    let sobol = run_model_analysis(&request(r#"{"name":"sobol","samples":8}"#)?)?;
    let library = analyse_sobol(&SobolAnalysisOptions { analysis, samples: 8, resamples: None })?;
    let AnalysisOutcome::Sobol { parameters, .. } = sobol else {
        return Err(Error::Range("sobol".to_owned()));
    };
    let own = parameters.get("density").ok_or_else(|| Error::Range("density".to_owned()))?;
    let theirs = library.get("density").ok_or_else(|| Error::Range("density".to_owned()))?;
    assert_eq!(own.first_order.value.to_bits(), theirs.first_order.value.to_bits());
    assert_eq!(own.total.value.to_bits(), theirs.total.value.to_bits());
    Ok(())
}

/// A model analysis over two parameters, optionally one shard of its design.
fn model_analysis(method: &str, shard: &str) -> Result<AnalysisRequest> {
    parse(&format!(
        r#"{{"model":"life","values":{{"size":8}},"ranges":{{"density":{{"min":0.1,"max":0.6}}}},"ticks":{MODEL_TICKS},"metric":"density","replicates":2,"seed":4,"method":{method}{shard}}}"#
    ))
}

#[test]
fn analysis_shards_merge_into_the_unsharded_analysis() -> Result<()> {
    for method in [
        r#"{"name":"morris","levels":4,"trajectories":3}"#,
        r#"{"name":"sobol","samples":8,"resamples":20}"#,
    ] {
        let whole = run_model_analysis(&model_analysis(method, "")?)?;
        for count in [2_u64, 3, 7] {
            let mut logs = Vec::new();
            for index in 1..=count {
                let shard = format!(r#","shard":{{"index":{index},"count":{count}}}"#);
                let request = model_analysis(method, &shard)?;
                let owned = request.runs()?;
                let log = run_model_analysis_shard(&request)?;
                assert_eq!(log.len(), owned.len(), "{method} {index}/{count}");
                assert!(!log.is_empty(), "{method} {index}/{count}");
                logs.push(log);
            }
            logs.reverse();
            let merged = merge_analysis_logs(&model_analysis(method, "")?, logs)?;
            assert_eq!(format!("{merged:?}"), format!("{whole:?}"), "{method} in {count} shards");
            assert_eq!(merged, whole, "{method} in {count} shards");
        }
    }
    Ok(())
}

#[test]
fn analysis_shards_refuse_a_gap_a_duplicate_and_a_whole_run() -> Result<()> {
    let method = r#"{"name":"morris","levels":4,"trajectories":3}"#;
    let request = model_analysis(method, "")?;
    let shard = |index: u64| -> Result<Vec<EvaluationRecord>> {
        run_model_analysis_shard(&model_analysis(
            method,
            &format!(r#","shard":{{"index":{index},"count":2}}"#),
        )?)
    };
    assert!(merge_analysis_logs(&request, vec![shard(1)?]).is_err(), "a gap");
    assert!(
        merge_analysis_logs(&request, vec![shard(1)?, shard(2)?, shard(1)?]).is_err(),
        "a duplicate"
    );
    assert!(
        run_model_analysis(&model_analysis(method, r#","shard":{"index":1,"count":2}"#)?).is_err()
    );
    assert!(model_analysis(method, r#","shard":{"index":3,"count":2}"#)?.runs().is_err());
    Ok(())
}

#[test]
fn a_model_search_equals_the_librarys() -> Result<()> {
    let request: SearchRequest = parse(&format!(
        r#"{{"model":"life","values":{{"size":8}},"ranges":{{"density":{{"min":0.1,"max":0.6}}}},"ticks":{MODEL_TICKS},"objectives":[{{"name":"density","direction":"maximise"}}],"searcher":{{"name":"genetic","populationSize":4}},"budget":12,"replicates":2,"seed":5,"batchSize":3}}"#
    ))?;
    let ours = run_model_search(request)?;
    let life = model_by_id("life")?;
    let options = SearchOptions::new(
        parse(r#"{"density":{"kind":"real","min":0.1,"max":0.6}}"#)?,
        parse(r#"[{"name":"density","direction":"maximise"}]"#)?,
        parse::<SearchRequest>(r#"{"space":{},"objectives":[],"searcher":{"name":"genetic","populationSize":4},"budget":12,"seed":5}"#)?.factory(),
        Arc::new(move |values: &Values, seed: u32| {
            evaluate_model(&life, &Values::new().with("size", 8.0).with("density", values.number("density")?), seed, MODEL_TICKS)
        }),
        12,
        2,
        5,
    )
    .with_batch_size(3);
    let library = run_search(&options)?;
    assert_eq!(ours.log, library.log);
    assert_eq!(ours.evaluations, Some(library.evaluations));
    Ok(())
}

#[test]
fn a_logs_summary_gives_the_evaluations_the_search_told_and_their_fronts() -> Result<()> {
    let request: SearchRequest = parse(&format!(
        r#"{{"model":"life","values":{{"size":8}},"ranges":{{"density":{{"min":0.1,"max":0.6}}}},"ticks":{MODEL_TICKS},"objectives":[{{"name":"density","direction":"maximise"}},{{"name":"alive","direction":"minimise","bound":40}}],"searcher":{{"name":"random"}},"budget":12,"replicates":2,"seed":5,"batchSize":3}}"#
    ))?;
    let outcome = run_model_search(request.clone())?;
    let summary = summarise_log(&request, &outcome.log)?;
    assert_eq!(summary.pending, 0);
    let told: Vec<(u64, Vec<f64>)> = summary
        .candidates
        .iter()
        .map(|candidate| (candidate.candidate.id, candidate.objectives.clone()))
        .collect();
    let evaluations = outcome.evaluations.ok_or_else(|| Error::Range("unsharded".to_owned()))?;
    let expected: Vec<(u64, Vec<f64>)> = evaluations
        .iter()
        .map(|evaluation| (evaluation.candidate.id, evaluation.objectives.clone()))
        .collect();
    assert_eq!(told, expected);
    assert!(summary.candidates.iter().any(|candidate| candidate.rank == 0));
    for candidate in &summary.candidates {
        let spread = candidate
            .replicates
            .get("density")
            .ok_or_else(|| Error::Range("no density".to_owned()))?;
        assert_eq!(spread.count, 2);
        assert!(spread.interval[0] <= spread.mean && spread.mean <= spread.interval[1]);
        // A front-0 candidate is dominated by none; every other is dominated by one of a better front.
        let dominated = summary.candidates.iter().any(|other| {
            other.objectives.iter().zip(&candidate.objectives).all(|(a, b)| a <= b)
                && other.objectives != candidate.objectives
        });
        assert_eq!(dominated, candidate.rank > 0, "candidate {}", candidate.candidate.id);
    }
    let partial = summarise_log(
        &request,
        outcome.log.get(..3).ok_or_else(|| Error::Range("short log".to_owned()))?,
    )?;
    assert_eq!((partial.candidates.len(), partial.pending), (1, 1));
    let mut doubled = outcome.log.clone();
    doubled.extend(outcome.log);
    assert!(summarise_log(&request, &doubled).is_err());
    Ok(())
}

#[test]
fn every_registered_model_is_listed_and_reproduces_its_baseline() -> Result<()> {
    let baselines = all()?;
    let listed: Vec<String> = list_models()?.into_iter().map(|model| model.id).collect();
    let registered: Vec<String> = models()?.into_iter().map(|model| model.id).collect();
    let stored: Vec<String> = baselines
        .as_object()
        .ok_or_else(|| Error::Range("the baselines are not an object".to_owned()))?
        .keys()
        .cloned()
        .collect();
    assert_eq!(listed, registered);
    assert_eq!(listed, stored);
    for model in models()? {
        let mut world = ModelWorld::new(&model.id, &Values::new(), BASELINE_SEED)?;
        world.run(model.baseline_ticks)?;
        let metrics: serde_json::Map<String, Value> =
            world.metrics()?.into_iter().map(|(name, value)| (name, bits(value))).collect();
        let stored: serde_json::Map<String, Value> =
            field(field(field(&baselines, &model.id)?, &BASELINE_SEED.to_string())?, "metrics")?
                .as_object()
                .ok_or_else(|| Error::Range("metrics is not an object".to_owned()))?
                .iter()
                .map(|(name, metric)| Ok((name.clone(), field(metric, "bits")?.clone())))
                .collect::<Result<_>>()?;
        assert_eq!(metrics, stored, "{}", model.id);
    }
    Ok(())
}

#[test]
fn a_model_world_saves_restores_and_reads_out_its_layers() -> Result<()> {
    let mut world = ModelWorld::new("life", &Values::new().with("size", 8.0), 3)?;
    world.run(2)?;
    let saved = world.serialise()?;
    world.run(3)?;
    let after_five = world.metrics()?;
    world.restore(&saved)?;
    assert_eq!(world.tick(), 2);
    world.run(3)?;
    assert_eq!(world.metrics()?, after_five);
    let space = world.space()?;
    assert_eq!(space.centres.len(), js::cell_to_usize(space.cell_count)? * space.dimensions);
    assert_eq!(space.axis_sizes, vec![8, 8]);
    let layer =
        world.layers().first().cloned().ok_or_else(|| Error::Range("no layer".to_owned()))?;
    let data = world.layer(&layer.kind, &layer.field)?;
    assert!(data.anchored);
    assert_eq!(data.values.len(), js::cell_to_usize(space.cell_count)?);
    assert_eq!(data.positions, Vec::<f64>::new());
    assert!(world.layer("nothing", &layer.field).is_err());
    Ok(())
}

#[test]
fn heavens_river_model_world_exposes_tiers_and_pure_views() -> Result<()> {
    let mut world = ModelWorld::new("heavens-river", &Values::new(), 7)?;
    assert_eq!(world.tier_count(), 3);
    let macro_space = world.space()?;
    assert_eq!(macro_space.cell_count, 1_800_000);
    assert!(macro_space.centres.is_empty(), "1.8M macro space must not allocate eager centres");
    assert_eq!(world.tier_space(0)?.cell_count, 376);
    assert_eq!(world.tier_space(2)?.cell_count, 3 * 8 * 16 * 3);

    world.run(5)?;
    let before = world.serialise()?;
    assert!(before.starts_with(&0x4d4f_5441_u32.to_le_bytes()), "expected MAGIC_ATLAS header");
    assert!(world.orbital_frame()?.is_some());
    assert!(world.segment_frame(1_234_567, "water", None)?.is_some());
    assert_eq!(
        world.serialise()?,
        before,
        "ModelWorld pure view projections must not mutate state"
    );
    Ok(())
}

/// A small search of the life model as text, to spoil one field at a time.
const LIFE_SEARCH: &str = r#"{"model":"life","values":{"size":8},"ranges":{"density":{"min":0.1,"max":0.6}},"ticks":20,"observe":{"from":4,"every":2},"objectives":[{"name":"alive.min","direction":"maximise"}],"searcher":{"name":"random"},"budget":4,"replicates":2,"aggregate":"worst","seed":1}"#;

/// The message a refusal carries.
fn refusal<T>(outcome: Result<T>) -> Result<String> {
    match outcome {
        Err(Error::Range(message)) => Ok(message),
        Err(other) => Err(other),
        Ok(_) => Err(Error::Range("nothing was refused".to_owned())),
    }
}

#[test]
fn a_request_that_cannot_be_read_names_the_field_and_not_the_text_it_was_sent_as() -> Result<()> {
    assert_eq!(parse::<SearchRequest>(LIFE_SEARCH).and_then(run_model_search)?.log.len(), 4);
    for (from, to, said) in [
        (r#","every":2"#, "", "observe: missing field `every`"),
        (
            r#""worst""#,
            r#""median""#,
            "aggregate: unknown value `median`, expected `mean` or `worst`",
        ),
        (
            r#""budget":4"#,
            r#""budget":-4"#,
            "budget: invalid value: `-4`, expected a whole number, 0 or more",
        ),
        (
            r#""budget":4"#,
            r#""budget":"four""#,
            "budget: invalid type: \"four\", expected a whole number, 0 or more",
        ),
        (r#""seed":1"#, r#""sed":1"#, "unknown field `sed`, expected one of `model`"),
        (r#","seed":1"#, "", "missing field `seed`"),
        (
            r#"{"min":0.1,"max":0.6}"#,
            r#"{"least":0.1}"#,
            "ranges.density: expected an object of min and max, or of choices",
        ),
        (
            r#"{"min":0.1,"max":0.6}"#,
            "0.1",
            "ranges.density: expected an object of min and max, or of choices",
        ),
        (
            r#"[{"name":"alive.min","direction":"maximise"}]"#,
            "5",
            "objectives: invalid type: `5`, expected a list",
        ),
        (
            r#""direction":"maximise""#,
            r#""direction":"up""#,
            "objectives[0].direction: unknown value `up`, expected ",
        ),
        (
            r#"{"name":"random"}"#,
            r#"{"name":"luck"}"#,
            "searcher.name: unknown value `luck`, expected one of `grid`",
        ),
        (r#"{"name":"random"}"#, "7", "searcher: invalid type: `7`, expected an object"),
    ] {
        assert!(LIFE_SEARCH.contains(from), "{from}");
        let message = refusal(parse::<SearchRequest>(&LIFE_SEARCH.replacen(from, to, 1)))?;
        assert!(message.starts_with(said), "{to}: {message}");
        assert!(!message.contains(" at line "), "{to}: {message}");
    }
    // Text that is no JSON at all is the caller's own, so where it breaks is worth saying.
    assert!(refusal(parse::<SearchRequest>("{\"model\":"))?.contains(" at line 1 column "));
    Ok(())
}

#[test]
fn a_search_judged_by_the_worst_of_one_replicate_is_refused_before_a_run() -> Result<()> {
    let single = LIFE_SEARCH.replace(r#""replicates":2"#, r#""replicates":1"#);
    let message = refusal(parse::<SearchRequest>(&single).and_then(SteppedSearch::new))?;
    assert_eq!(
        message,
        "aggregate worst needs replicates of at least 2: one run is both the worst and the mean"
    );
    let mean = single.replace(r#""worst""#, r#""mean""#);
    assert_eq!(parse::<SearchRequest>(&mean).and_then(run_model_search)?.log.len(), 4);
    Ok(())
}

#[test]
fn a_metric_no_run_reports_is_refused_with_the_metrics_there_are_or_with_how_to_observe()
-> Result<()> {
    let unobserved = LIFE_SEARCH.replace(r#""observe":{"from":4,"every":2},"#, "");
    let hint = r#"life reports no metric alive.min: it is a statistic of an observed run, so give observe, as in {"from": 4, "every": 1}"#;
    // Before the first run, so a search whose runs happen elsewhere is refused where it is made.
    assert_eq!(refusal(parse(&unobserved).and_then(SteppedSearch::new))?, hint);
    let unknown = LIFE_SEARCH.replace("alive.min", "alive.least");
    let listed = "life reports no metric alive.least; its metrics are alive and density, each with the statistics .crossings, .drift, .max, .mean, .min, .sd and .start";
    // Once one run has said what the model reports, before the rest of the batch is run or told.
    let mut search = SteppedSearch::new(parse(&unknown)?)?;
    let run = search.ask(1)?.pop().ok_or_else(|| Error::Range("no run".to_owned()))?;
    let told = EvaluationRecord {
        metrics: search
            .model()
            .ok_or_else(|| Error::Range("no model".to_owned()))?
            .evaluate(&run.candidate.values, run.seed)?,
        candidate: run.candidate,
        replicate: run.replicate,
        seed: run.seed,
    };
    assert_eq!(refusal(search.tell(vec![told]))?, listed);
    assert_eq!(refusal(parse(&unknown).and_then(run_model_search))?, listed);

    let analysis = |metric: &str| {
        parse::<AnalysisRequest>(&format!(
            r#"{{"model":"life","values":{{"size":8}},"ticks":20,"metric":"{metric}","seed":1,"method":{{"name":"morris","levels":4,"trajectories":2}}}}"#
        ))
        .and_then(|request| run_model_analysis(&request))
    };
    assert_eq!(refusal(analysis("alive.min"))?, hint);
    assert_eq!(
        refusal(analysis("cells"))?,
        "life reports no metric cells; its metrics are alive and density"
    );
    Ok(())
}
