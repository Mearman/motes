//! Observed runs, the aggregate of a search's replicates and the checks of a model's values: what each statistic is, that a bound holds at every seed under the worst replicate, and where the steps of a check land.

use motes::model::checks::ModelChecks;
use motes::model::{evaluate_model, instantiate, model_by_id, observe_model};
use motes::search::check::{CheckOptions, Criterion, run_check, steps_around};
use motes::search::objective::{Aggregate, Direction, ObjectiveSpec, PENALTY_OFFSET};
use motes::search::observe::{
    Observation, STATISTICS, missing_metric, observed_metrics, observed_names,
};
use motes::search::parameter::{ParameterSpace, ParameterSpec, Values};
use motes::search::run::{Metrics, SearchOptions, SequentialExecutor, run_search};
use motes::search::searchers::grid::{GridOptions, GridSearcher};
use motes::search::threaded::ThreadedExecutor;
use motes::{Error, Result as MotesResult};
use std::sync::Arc;

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn read(value: f64) -> Metrics {
    Metrics::from([("m".to_owned(), value)])
}

/// A metric of a run, or an error naming it.
fn of(metrics: &Metrics, name: &str) -> MotesResult<f64> {
    metrics.get(name).copied().ok_or_else(|| Error::Range(format!("no metric {name}")))
}

fn series(values: &[f64]) -> MotesResult<Metrics> {
    let samples: Vec<Metrics> = values.iter().copied().map(read).collect();
    observed_metrics(&samples, &read(9.0))
}

#[test]
fn each_statistic_is_what_its_name_says() -> TestResult {
    let observed = series(&[2.0, 6.0, 1.0, 7.0])?;
    let expected = [
        ("m", 9.0),
        ("m.crossings", 3.0),
        ("m.drift", 0.0),
        ("m.max", 7.0),
        ("m.mean", 4.0),
        ("m.min", 1.0),
        ("m.sd", 6.5_f64.sqrt()),
        ("m.start", 2.0),
    ];
    assert_eq!(observed, expected.map(|(name, value)| (name.to_owned(), value)).into());
    assert_eq!(observed.keys().cloned().collect::<Vec<_>>(), observed_names(["m"]));
    assert_eq!(observed.len(), STATISTICS.len() + 1);
    Ok(())
}

#[test]
fn drift_compares_the_halves_and_a_metric_that_stands_still_neither_spreads_nor_crosses()
-> TestResult {
    // The middle one of an odd number of samples belongs to neither half.
    let rising = series(&[1.0, 3.0, 50.0, 7.0, 9.0])?;
    assert_eq!(of(&rising, "m.drift")?, 6.0);
    let still = series(&[4.0, 4.0, 4.0])?;
    assert_eq!(
        (of(&still, "m.sd")?, of(&still, "m.crossings")?, of(&still, "m.drift")?),
        (0.0, 0.0, 0.0)
    );
    // A sample on the mean is on neither side, so passing through it counts once.
    let through = series(&[1.0, 2.0, 3.0])?;
    assert_eq!(of(&through, "m.crossings")?, 1.0);
    let single = series(&[5.0])?;
    assert_eq!(
        (of(&single, "m.min")?, of(&single, "m.max")?, of(&single, "m.drift")?),
        (5.0, 5.0, 0.0)
    );
    Ok(())
}

#[test]
fn a_run_without_samples_or_with_one_lacking_a_metric_is_refused() {
    assert!(matches!(series(&[]), Err(Error::Range(_))));
    assert!(matches!(observed_metrics(&[Metrics::new()], &read(1.0)), Err(Error::Range(_))));
}

#[test]
fn an_observed_run_samples_the_ticks_asked_for_and_ends_where_the_unobserved_one_does() -> TestResult
{
    let life = model_by_id("life")?;
    let values = Values::new().with("size", 16.0);
    let mut instance = instantiate(&life, &values, 3)?;
    let mut alive = Vec::new();
    for tick in 0..=20_u32 {
        if tick >= 4 && (tick - 4).is_multiple_of(7) {
            alive.push(of(&instance.metrics()?, "alive")?);
        }
        if tick < 20 {
            instance.step()?;
        }
    }
    assert_eq!(alive.len(), 3, "ticks 4, 11 and 18");
    let samples: Vec<Metrics> = alive.iter().copied().map(read).collect();
    let expected = observed_metrics(&samples, &read(0.0))?;
    let window = Observation { from: 4, every: 7 };
    let observed = observe_model(&life, &values, 3, 20, Some(window))?;
    for statistic in STATISTICS {
        assert_eq!(
            of(&observed, &format!("alive.{statistic}"))?,
            of(&expected, &format!("m.{statistic}"))?
        );
    }
    let plain = evaluate_model(&life, &values, 3, 20)?;
    assert_eq!(observe_model(&life, &values, 3, 20, None)?, plain);
    for (name, value) in &plain {
        assert_eq!(of(&observed, name)?, *value);
    }
    Ok(())
}

#[test]
fn an_observation_a_run_cannot_make_is_refused() -> TestResult {
    let life = model_by_id("life")?;
    // The last two sample the run once, which spreads, drifts and crosses nothing whatever the run does.
    for (from, every) in [(0, 0), (11, 1), (10, 1), (4, 7)] {
        let window = Observation { from, every };
        let refused = observe_model(&life, &Values::new(), 1, 10, Some(window));
        assert!(matches!(refused, Err(Error::Range(_))), "{window:?}");
    }
    Ok(())
}

#[test]
fn the_window_offered_for_a_run_is_one_it_can_be_observed_in() -> TestResult {
    for ticks in 1..=1_000 {
        let window = Observation::suggested(ticks);
        window.validate(ticks)?;
        let samples = (ticks - window.from) / window.every + 1;
        assert!(samples <= 41, "{samples} samples of {ticks} ticks");
        assert!(ticks < 25 || samples >= 21, "{samples} samples of {ticks} ticks");
        assert!(ticks < 5 || window.from > 0, "{ticks} ticks have no warm-up");
    }
    assert_eq!(Observation::suggested(100), Observation { from: 20, every: 4 });
    Ok(())
}

#[test]
fn a_missing_metric_is_told_with_those_there_are_or_with_how_to_observe_it() {
    let plain = ["density", "alive"];
    assert_eq!(
        missing_metric("life", plain, "alive.min", "observe the run"),
        "life reports no metric alive.min: it is a statistic of an observed run, so observe the run"
    );
    assert_eq!(
        missing_metric("life", plain, "alive.least", "observe the run"),
        "life reports no metric alive.least; its metrics are density and alive"
    );
    let observed = observed_names(plain);
    assert_eq!(
        missing_metric("life", observed.iter().map(String::as_str), "none.min", "observe the run"),
        "life reports no metric none.min; its metrics are alive and density, each with the statistics .crossings, .drift, .max, .mean, .min, .sd and .start"
    );
    assert_eq!(
        missing_metric("life", [], "alive", "observe the run"),
        "life reports no metric alive; it reports none"
    );
}

/// A model that gives its parameter back on every seed but one in the candidates above a half, where it gives 0.
fn one_bad_seed(values: &Values, seed: u32) -> MotesResult<Metrics> {
    let x = values.number("x")?;
    let bad = motes::search::replicates::replicate_seed(5, 1);
    Ok(Metrics::from([("y".to_owned(), if seed == bad && x > 0.5 { 0.0 } else { x })]))
}

#[test]
fn a_bound_on_the_worst_replicate_holds_at_every_seed_where_one_on_the_mean_does_not() -> TestResult
{
    let search = |aggregate: Aggregate, replicates: u32| {
        let options = SearchOptions::new(
            ParameterSpace::new().with("x", ParameterSpec::real(0.0, 1.0)),
            vec![ObjectiveSpec::new("y", Direction::Maximise).bounded(0.4)],
            Arc::new(|context| {
                Ok(Box::new(GridSearcher::new(GridOptions::new(context.clone(), 3))?))
            }),
            Arc::new(one_bad_seed),
            12,
            replicates,
            5,
        )
        .with_aggregate(aggregate);
        run_search(&options).map(|result| {
            result
                .evaluations
                .iter()
                .map(|evaluation| evaluation.objectives.first().copied())
                .collect::<Vec<_>>()
        })
    };
    let infeasible = PENALTY_OFFSET * (1.0 + 0.4);
    assert_eq!(search(Aggregate::Mean, 4)?, [Some(infeasible), Some(-0.5), Some(-0.75)]);
    assert_eq!(search(Aggregate::Worst, 4)?, [Some(infeasible), Some(-0.5), Some(infeasible)]);
    // One run is both the worst and the mean, so asking for either would change nothing.
    assert!(search(Aggregate::Mean, 1).is_ok());
    assert!(matches!(
        search(Aggregate::Worst, 1),
        Err(Error::Range(said)) if said.starts_with("aggregate worst needs replicates of at least 2")
    ));
    Ok(())
}

fn space() -> ParameterSpace {
    ParameterSpace::new()
        .with("rate", ParameterSpec::real(0.0, 1.0))
        .with("wind", ParameterSpec::real(0.0, 2.0))
        .with("count", ParameterSpec::integer(1.0, 100.0))
        .with("few", ParameterSpec::integer(1.0, 9.0))
        .with("mode", ParameterSpec::choice(["a", "b"]))
}

#[test]
fn the_steps_of_a_check_stay_in_range_and_leave_out_what_cannot_move_a_little() -> TestResult {
    let centre = Values::new()
        .with("rate", 1.0)
        .with("wind", 0.0)
        .with("count", 20.0)
        .with("few", 4.0)
        .with("mode", "a");
    // The rate is at the top of its range, so it only steps down; the wind is 0, so its step is a share of its range, and only up; 4 moves by 0.4, which is no whole number; a mode has no small step.
    assert_eq!(
        steps_around(&space(), &centre, 0.1)?,
        [
            Values::new().with("rate", 0.9),
            Values::new().with("wind", 0.2),
            Values::new().with("count", 18.0),
            Values::new().with("count", 22.0),
        ]
    );
    // A step is written with the digits that say where it lands, and the run takes the value written.
    let third = ParameterSpace::new().with("rate", ParameterSpec::real(0.0, 1.0));
    assert_eq!(
        steps_around(&third, &Values::new().with("rate", 0.3), 0.1)?,
        [Values::new().with("rate", 0.27), Values::new().with("rate", 0.33)]
    );
    for step in [0.0, -0.1, f64::NAN] {
        assert!(matches!(steps_around(&space(), &centre, step), Err(Error::Range(_))));
    }
    Ok(())
}

fn criterion(least: Option<f64>, most: Option<f64>, share: Option<f64>) -> Criterion {
    Criterion { metric: "y".to_owned(), at_least: least, at_most: most, share }
}

fn options(criteria: Vec<Criterion>) -> CheckOptions {
    CheckOptions::new(
        ParameterSpace::new().with("x", ParameterSpec::real(0.0, 1.0)),
        Values::new().with("x", 0.5),
        criteria,
        Arc::new(one_bad_seed),
        5,
        4,
    )
    .with_perturb(0.2)
}

#[test]
fn a_check_counts_the_seeds_at_the_values_and_at_each_step() -> TestResult {
    let all = options(vec![criterion(Some(0.45), Some(0.7), None)]);
    let points = run_check(&all)?;
    let held: Vec<(usize, u32, bool)> = points
        .iter()
        .flat_map(|point| {
            point.criteria.iter().map(|outcome| (point.moved.len(), outcome.held, outcome.passed))
        })
        .collect();
    // At 0.5 every seed holds, at 0.4 none does and at 0.6 the one bad seed fails.
    assert_eq!(held, [(0, 4, true), (1, 0, false), (1, 3, false)]);
    assert_eq!(points.iter().map(|point| point.passed).collect::<Vec<_>>(), [true, false, false]);
    let most = run_check(&options(vec![criterion(Some(0.45), None, Some(0.75))]))?;
    assert_eq!(most.iter().map(|point| point.passed).collect::<Vec<_>>(), [true, false, true]);
    let last = most.last().and_then(|point| point.criteria.first()).ok_or("no outcome")?;
    assert_eq!((last.lowest, last.highest), (0.0, 0.6));
    let threaded = run_check(&all.with_executor(Arc::new(ThreadedExecutor::new(3)?)))?;
    assert_eq!(threaded, points);
    Ok(())
}

#[test]
fn a_check_that_cannot_be_judged_is_refused() {
    let refused = [
        vec![],
        vec![criterion(None, None, None)],
        vec![criterion(Some(2.0), Some(1.0), None)],
        vec![criterion(Some(f64::NAN), None, None)],
        vec![criterion(Some(1.0), None, Some(0.0))],
        vec![criterion(Some(1.0), None, Some(1.5))],
        vec![Criterion { metric: "z".to_owned(), ..criterion(Some(1.0), None, None) }],
    ];
    for criteria in refused {
        let shown = format!("{criteria:?}");
        assert!(matches!(run_check(&options(criteria)), Err(Error::Range(_))), "{shown}");
    }
    let mut none = options(vec![criterion(Some(1.0), None, None)]);
    none.replicates = 0;
    assert!(matches!(run_check(&none), Err(Error::Range(_))));
}

#[test]
fn a_check_file_follows_the_models_defaults_and_refuses_what_it_does_not_know() -> TestResult {
    let text = r#"{"model":"life","behaviour":"Some cells live on.","cases":[{"name":"small","values":{"size":16},"ticks":20,"observe":{"from":5,"every":5},"criteria":[{"metric":"alive.min","atLeast":0}],"seed":1,"replicates":2}]}"#;
    let checks: ModelChecks = serde_json::from_str(text)?;
    let life = model_by_id(&checks.model)?;
    let case = checks.cases.first().ok_or("no case")?;
    let chosen = Values::new().with("density", 0.5);
    let options = case.options(&life, &chosen, Arc::new(SequentialExecutor))?;
    assert_eq!(options.values.number("size")?, 16.0);
    assert_eq!(options.values.number("density")?, 0.5);
    let own = case.options(&life, &Values::new(), Arc::new(SequentialExecutor))?;
    assert_eq!(own.values.number("density")?, life.defaults.number("density")?);
    let [point] = run_check(&options)?.try_into().map_err(|_| "one point")?;
    assert!(point.passed);
    for unknown in [
        text.replace("\"seed\":1", "\"seed\":1,\"perturbation\":1"),
        text.replace("atLeast", "least"),
        text.replace("\"behaviour\":\"Some cells live on.\",", ""),
    ] {
        assert!(serde_json::from_str::<ModelChecks>(&unknown).is_err(), "{unknown}");
    }
    Ok(())
}
