//! Sensitivity analysis of a model over a parameter space: results keyed by parameter name, the replicate seeds of a search, executors and the refusals.
//!
//! The model has a known dependence: the metric is 5 times the rate (real, `[0, 1]`) plus 3 times the size's position in its range (integer, `[10, 20]`) and does not depend on the mode (a choice). The seed adds the same offset to every point, which replicate averaging and the differences of an elementary effect cancel.

use motes::search::analyse::{
    AnalysisOptions, MorrisAnalysisOptions, SobolAnalysisOptions, analyse_morris, analyse_sobol,
};
use motes::search::linear_algebra::times;
use motes::search::parameter::{ParameterSpace, ParameterSpec, Values};
use motes::search::replicates::replicate_seed;
use motes::search::run::{EvaluationRecord, Executor, Job, Metrics, Model, Work};
use std::collections::BTreeSet;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

type TestResult = Result<(), Box<dyn std::error::Error>>;

const RATE_WEIGHT: f64 = 5.0;
const SIZE_WEIGHT: f64 = 3.0;
const SIZE_MIN: f64 = 10.0;
const SIZE_SPAN: f64 = 10.0;
const SEED: u32 = 4;
const REPLICATES: u32 = 3;
const MORRIS_LEVELS: usize = 4;
const MORRIS_TRAJECTORIES: usize = 6;
const SOBOL_ROWS: usize = 512;
const SOBOL_RESAMPLES: usize = 20;
/// The exact first-order indices of the toy model: variances 25/12 and 9/12 of a uniform unit coordinate give shares 25/34 and 9/34 (the integer size is a step function of its coordinate, so it is checked within a tolerance).
const SOBOL_TOLERANCE: f64 = 0.05;

fn space() -> ParameterSpace {
    ParameterSpace::new()
        .with("rate", ParameterSpec::real(0.0, 1.0))
        .with("size", ParameterSpec::integer(10.0, 20.0))
        .with("mode", ParameterSpec::choice(["slow", "fast", "steady"]))
}

fn toy_metrics(values: &Values, seed: u32) -> motes::Result<Metrics> {
    let rate = times(RATE_WEIGHT, values.number("rate")?);
    let size = times(SIZE_WEIGHT, values.number("size")? - SIZE_MIN) / SIZE_SPAN;
    let offset = times(f64::from(seed % 7), 0.01);
    Ok(Metrics::from([("outcome".to_owned(), rate + size + offset), ("other".to_owned(), 0.0)]))
}

fn toy() -> Arc<Model> {
    Arc::new(toy_metrics)
}

fn morris_options(model: Arc<Model>, metric: &str, replicates: u32) -> MorrisAnalysisOptions {
    MorrisAnalysisOptions {
        analysis: AnalysisOptions::new(space(), model, metric, replicates, SEED),
        levels: MORRIS_LEVELS,
        trajectories: MORRIS_TRAJECTORIES,
    }
}

#[test]
fn morris_returns_the_measures_by_parameter_name_with_the_weights_of_the_toy_model_as_mu()
-> TestResult {
    let result = analyse_morris(&morris_options(toy(), "outcome", REPLICATES))?;
    let names: Vec<&str> = result.keys().map(String::as_str).collect();
    assert_eq!(names, ["mode", "rate", "size"]);
    let rate = result.get("rate").ok_or("rate")?;
    assert!((rate.mu - RATE_WEIGHT).abs() < 1e-9);
    assert!((rate.mu_star - RATE_WEIGHT).abs() < 1e-9);
    assert!(result.get("mode").ok_or("mode")?.mu_star.abs() < 1e-12);
    // The integer is rounded from its coordinate, so its effect is the weight to within the rounding of one step in ten.
    let size = result.get("size").ok_or("size")?;
    assert!(size.mu_star > SIZE_WEIGHT * 0.8 && size.mu_star < SIZE_WEIGHT * 1.2);
    Ok(())
}

#[test]
fn morris_runs_each_design_point_once_per_replicate_with_the_replicate_seeds_of_a_search()
-> TestResult {
    let seeds = Arc::new(Mutex::new(BTreeSet::new()));
    let calls = Arc::new(AtomicUsize::new(0));
    let (recorded, counted) = (Arc::clone(&seeds), Arc::clone(&calls));
    let model: Arc<Model> = Arc::new(move |values: &Values, seed: u32| {
        if let Ok(mut set) = recorded.lock() {
            set.insert(seed);
        }
        counted.fetch_add(1, Ordering::SeqCst);
        toy_metrics(values, seed)
    });
    analyse_morris(&morris_options(model, "outcome", REPLICATES))?;
    let expected: BTreeSet<u32> = (0..REPLICATES).map(|r| replicate_seed(SEED, r)).collect();
    assert_eq!(*seeds.lock().map_err(|_| "a poisoned lock")?, expected);
    let parameters = space().len();
    assert_eq!(
        calls.load(Ordering::SeqCst),
        MORRIS_TRAJECTORIES * (parameters + 1) * usize::try_from(REPLICATES)?
    );
    Ok(())
}

/// An executor that counts the jobs it is given.
struct Counting(AtomicUsize);

impl Executor for Counting {
    fn map(&self, jobs: &[Job], work: &Work<'_>) -> motes::Result<Vec<EvaluationRecord>> {
        self.0.fetch_add(jobs.len(), Ordering::SeqCst);
        jobs.iter().map(work).collect()
    }
}

#[test]
fn morris_accepts_an_executor_and_rejects_a_missing_metric_and_zero_replicates() -> TestResult {
    let executor = Arc::new(Counting(AtomicUsize::new(0)));
    let mut options = morris_options(toy(), "outcome", 1);
    options.analysis = options.analysis.with_executor(executor.clone());
    analyse_morris(&options)?;
    assert_eq!(executor.0.load(Ordering::SeqCst), MORRIS_TRAJECTORIES * (space().len() + 1));
    assert!(analyse_morris(&morris_options(toy(), "absent", 1)).is_err());
    assert!(analyse_morris(&morris_options(toy(), "outcome", 0)).is_err());
    Ok(())
}

fn sobol_options(
    metric: &str,
    replicates: u32,
    samples: usize,
    resamples: usize,
) -> SobolAnalysisOptions {
    SobolAnalysisOptions {
        analysis: AnalysisOptions::new(space(), toy(), metric, replicates, SEED),
        samples,
        resamples: Some(resamples),
    }
}

#[test]
fn sobol_attributes_the_variance_of_the_toy_model_to_its_parameters_by_name() -> TestResult {
    let result = analyse_sobol(&sobol_options("outcome", 2, SOBOL_ROWS, SOBOL_RESAMPLES))?;
    let names: Vec<&str> = result.keys().map(String::as_str).collect();
    assert_eq!(names, ["mode", "rate", "size"]);
    let share = times(RATE_WEIGHT, RATE_WEIGHT)
        / (times(RATE_WEIGHT, RATE_WEIGHT) + times(SIZE_WEIGHT, SIZE_WEIGHT));
    let rate = result.get("rate").ok_or("rate")?;
    assert!((rate.first_order.value - share).abs() < SOBOL_TOLERANCE);
    let size = result.get("size").ok_or("size")?;
    assert!((size.first_order.value - (1.0 - share)).abs() < SOBOL_TOLERANCE);
    assert!(result.get("mode").ok_or("mode")?.total.value.abs() < SOBOL_TOLERANCE / 5.0);
    assert!(rate.total.interval[0] <= rate.total.value);
    Ok(())
}

#[test]
fn sobol_rejects_a_metric_the_model_does_not_return_and_a_model_that_ignores_every_parameter() {
    assert!(analyse_sobol(&sobol_options("absent", 1, 8, 2)).is_err());
    assert!(analyse_sobol(&sobol_options("other", 1, 8, 2)).is_err());
}
