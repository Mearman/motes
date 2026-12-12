//! Sobol indices by the Saltelli estimator: analytic values of the Ishigami and g-functions within tolerance, bootstrap intervals that cover them, the design's structure, the evaluation count and the refusals.
//!
//! How the sample sizes and tolerances were chosen: Ishigami (a = 7, b = 0.1) and the g-function with a = (0, 1, 4.5, 9) were run on search seeds 1 to 10 and the worst absolute error over every first-order and total index was doubled and rounded up to give each tolerance. Ishigami: 8.9e-2 with 256 rows, 2.4e-2 with 1024 and 3.6e-3 with 4096 (tolerance 0.008 at 4096, which costs 20480 model runs); the g-function: 7.3e-3 with 1024 rows and 1.5e-3 with 4096 (tolerance 0.003 at 4096); the additive model 1.6e-3 (0.004) and the pure interaction 5.3e-4 (0.002) at 4096. The 95% bootstrap intervals held the analytic value for all 60 Ishigami estimates at each of the three sizes (and all 80 of the g-function at two), whose mean widths were 0.26, 0.13 and 0.063.

use motes::js;
use motes::math;
use motes::search::linear_algebra::times;
use motes::search::searchers::sobol::SOBOL_MAX_DIMENSIONS;
use motes::search::sensitivity::sobol_indices::{
    SobolIndices, SobolIndicesOptions, SobolOutputs, sobol, sobol_design, sobol_indices,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

const ROWS: usize = 4096;
const FEW_ROWS: usize = 256;
const SEED: u32 = 1;
const ISHIGAMI_TOLERANCE: f64 = 0.008;
const G_TOLERANCE: f64 = 0.003;
const ADDITIVE_TOLERANCE: f64 = 0.004;
const PRODUCT_TOLERANCE: f64 = 0.002;
/// The Ishigami constants of the usual test case.
const ISHIGAMI_A: f64 = 7.0;
const ISHIGAMI_B: f64 = 0.1;
/// The g-function's coefficients; a small one marks an important parameter.
const G_COEFFICIENTS: [f64; 4] = [0.0, 1.0, 4.5, 9.0];

const fn options(dimension: usize, samples: usize) -> SobolIndicesOptions {
    SobolIndicesOptions { dimension, samples, seed: SEED, resamples: None }
}

fn at(values: &[f64], i: usize) -> Result<f64, motes::Error> {
    values
        .get(i)
        .copied()
        .ok_or_else(|| motes::Error::OutOfRange(format!("a point has no coordinate {i}")))
}

struct Analytic {
    first: Vec<f64>,
    total: Vec<f64>,
}

fn ishigami_variance() -> f64 {
    let pi = core::f64::consts::PI;
    let (pi4, pi8) = (math::pow_int(pi, 4), math::pow_int(pi, 8));
    times(ISHIGAMI_A, ISHIGAMI_A) / 8.0
        + times(ISHIGAMI_B, pi4) / 5.0
        + times(times(ISHIGAMI_B, ISHIGAMI_B), pi8) / 18.0
        + 0.5
}

fn ishigami_analytic() -> Analytic {
    let pi = core::f64::consts::PI;
    let (pi4, pi8) = (math::pow_int(pi, 4), math::pow_int(pi, 8));
    let variance = ishigami_variance();
    let main = 1.0 + times(ISHIGAMI_B, pi4) / 5.0;
    let first_one = main * main / 2.0 / variance;
    let first_two = times(ISHIGAMI_A, ISHIGAMI_A) / 8.0 / variance;
    let interaction = times(times(8.0 * ISHIGAMI_B, ISHIGAMI_B), pi8) / 225.0 / variance;
    Analytic {
        first: vec![first_one, first_two, 0.0],
        total: vec![first_one + interaction, first_two, interaction],
    }
}

fn ishigami(point: &[f64]) -> motes::Result<f64> {
    let pi = core::f64::consts::PI;
    let x: Vec<f64> = point.iter().map(|u| -pi + times(2.0 * pi, *u)).collect();
    let (s1, s2) = (math::sin(at(&x, 0)?)?, math::sin(at(&x, 1)?)?);
    let second = times(ISHIGAMI_A, times(s2, s2));
    let third = times(times(ISHIGAMI_B, math::pow_int(at(&x, 2)?, 4)), s1);
    Ok(s1 + second + third)
}

fn g_analytic() -> Analytic {
    let partial: Vec<f64> =
        G_COEFFICIENTS.iter().map(|a| 1.0 / 3.0 / ((1.0 + a) * (1.0 + a))).collect();
    let variance = partial.iter().fold(1.0, |product, v| product * (1.0 + v)) - 1.0;
    let total = partial
        .iter()
        .enumerate()
        .map(|(i, v)| {
            let others = partial
                .iter()
                .enumerate()
                .fold(1.0, |product, (j, w)| if j == i { product } else { product * (1.0 + w) });
            times(*v, others) / variance
        })
        .collect();
    Analytic { first: partial.iter().map(|v| v / variance).collect(), total }
}

fn g_function(point: &[f64]) -> f64 {
    let mut product = 1.0;
    for (u, a) in point.iter().zip(G_COEFFICIENTS) {
        product = times(product, (4.0 * u - 2.0).abs() + a) / (1.0 + a);
    }
    product
}

fn worst_error(result: &SobolIndices, expected: &Analytic) -> f64 {
    let first = result.first_order.iter().zip(&expected.first).map(|(e, x)| (e.value - x).abs());
    let total = result.total.iter().zip(&expected.total).map(|(e, x)| (e.value - x).abs());
    first.chain(total).fold(0.0, js::max)
}

fn contains(result: &SobolIndices, expected: &Analytic) -> bool {
    let inside = |estimate: &motes::search::sensitivity::sobol_indices::IndexEstimate,
                  value: &f64| {
        *value >= estimate.interval[0] && *value <= estimate.interval[1]
    };
    result.first_order.iter().zip(&expected.first).all(|(e, x)| inside(e, x))
        && result.total.iter().zip(&expected.total).all(|(e, x)| inside(e, x))
}

fn width(result: &SobolIndices) -> f64 {
    result.total.iter().map(|e| e.interval[1] - e.interval[0]).sum()
}

#[test]
fn ishigami_indices_match_the_analytic_values_and_the_intervals_contain_them() -> TestResult {
    let expected = ishigami_analytic();
    let result = sobol(&options(3, ROWS), ishigami)?;
    assert!(worst_error(&result, &expected) < ISHIGAMI_TOLERANCE);
    assert!(contains(&result, &expected));
    for estimate in result.first_order.iter().chain(&result.total) {
        assert!(estimate.interval[0] <= estimate.value && estimate.value <= estimate.interval[1]);
    }
    assert!((result.variance - ishigami_variance()).abs() < 0.1 * ishigami_variance());
    let third = result.first_order.get(2).ok_or("an index per parameter")?;
    assert!(third.value.abs() < ISHIGAMI_TOLERANCE);
    assert!(result.total.get(2).ok_or("an index per parameter")?.value > 0.2);
    Ok(())
}

#[test]
fn intervals_narrow_as_the_sample_grows() -> TestResult {
    let large = sobol(&options(3, ROWS), ishigami)?;
    let few = sobol(&options(3, FEW_ROWS), ishigami)?;
    assert!(width(&large) > 0.0 && width(&large) < width(&few) / 2.0);
    Ok(())
}

#[test]
fn g_function_indices_match_the_analytic_values() -> TestResult {
    let result = sobol(&options(G_COEFFICIENTS.len(), ROWS), |p| Ok(g_function(p)))?;
    let expected = g_analytic();
    assert!(worst_error(&result, &expected) < G_TOLERANCE);
    assert!(contains(&result, &expected));
    Ok(())
}

#[test]
fn an_additive_model_has_first_order_equal_to_total_one_fifth_and_four_fifths() -> TestResult {
    let result = sobol(&options(2, ROWS), |p| Ok(at(p, 0)? + times(2.0, at(p, 1)?)))?;
    let expected = Analytic { first: vec![0.2, 0.8], total: vec![0.2, 0.8] };
    assert!(worst_error(&result, &expected) < ADDITIVE_TOLERANCE);
    Ok(())
}

#[test]
fn a_pure_interaction_has_no_main_effects_and_total_effects_of_one() -> TestResult {
    let result = sobol(&options(2, ROWS), |p| Ok((at(p, 0)? - 0.5) * (at(p, 1)? - 0.5)))?;
    let expected = Analytic { first: vec![0.0, 0.0], total: vec![1.0, 1.0] };
    assert!(worst_error(&result, &expected) < PRODUCT_TOLERANCE);
    Ok(())
}

#[test]
fn the_design_has_n_rows_in_the_unit_cube_with_ab_taking_one_column_from_b() -> TestResult {
    let design = sobol_design(&options(3, FEW_ROWS))?;
    assert_eq!((design.a.len(), design.b.len()), (FEW_ROWS, FEW_ROWS));
    for row in design.a.iter().chain(&design.b) {
        assert_eq!(row.len(), 3);
        assert!(row.iter().all(|x| (0.0..1.0).contains(x)));
    }
    for (i, matrix) in design.ab.iter().enumerate() {
        for (j, row) in matrix.iter().enumerate() {
            for (k, value) in row.iter().enumerate() {
                let source = if k == i { &design.b } else { &design.a };
                let expected = source.get(j).ok_or("a row")?.get(k).ok_or("a column")?;
                assert!(js::same_value(*value, *expected));
            }
        }
    }
    for (a_row, b_row) in design.a.iter().zip(&design.b) {
        assert!(a_row.iter().zip(b_row).all(|(x, y)| !js::same_value(*x, *y)));
    }
    assert_eq!(sobol_design(&options(3, FEW_ROWS))?, design);
    assert_ne!(
        sobol_design(&SobolIndicesOptions { seed: SEED + 1, ..options(3, FEW_ROWS) })?,
        design
    );
    Ok(())
}

#[test]
fn an_analysis_costs_n_times_dimension_plus_two_evaluations_and_its_intervals_repeat() -> TestResult
{
    let mut calls = 0;
    sobol(&options(3, FEW_ROWS), |point| {
        calls += 1;
        ishigami(point)
    })?;
    assert_eq!(calls, FEW_ROWS * 5);
    assert_eq!(sobol(&options(3, FEW_ROWS), ishigami)?, sobol(&options(3, FEW_ROWS), ishigami)?);
    Ok(())
}

#[test]
fn rejects_bad_options_mismatched_outputs_and_a_constant_model() {
    let base = options(2, 8);
    assert!(sobol_design(&SobolIndicesOptions { dimension: 0, ..base }).is_err());
    assert!(
        sobol_design(&SobolIndicesOptions { dimension: SOBOL_MAX_DIMENSIONS / 2 + 1, ..base })
            .is_err()
    );
    assert!(sobol_design(&SobolIndicesOptions { samples: 1, ..base }).is_err());
    assert!(sobol_design(&SobolIndicesOptions { resamples: Some(1), ..base }).is_err());
    assert!(sobol(&base, |_| Ok(1.0)).is_err());
    assert!(sobol_indices(&base, &SobolOutputs { a: vec![], b: vec![], ab: vec![] }).is_err());
}

#[test]
fn is_exact_for_outputs_whose_indices_are_known_in_closed_form_on_a_tiny_design() -> TestResult {
    let tiny = SobolIndicesOptions { dimension: 1, samples: 2, seed: 1, resamples: Some(2) };
    let outputs = SobolOutputs { a: vec![0.0, 1.0], b: vec![1.0, 3.0], ab: vec![vec![1.0, 3.0]] };
    let result = sobol_indices(&tiny, &outputs)?;
    // The outputs 0, 1, 1, 3 have mean 5/4 and variance 19/16; the Saltelli sum is (1 * 1 + 3 * 2) / 2 and the Jansen sum is (1 + 4) / 2.
    let variance = 19.0 / 16.0;
    assert!((result.variance - variance).abs() < 1e-12);
    let first = result.first_order.first().ok_or("an index")?.value;
    assert!((first - 3.5 / variance).abs() < 1e-12);
    let total = result.total.first().ok_or("an index")?.value;
    assert!((total - 2.5 / (2.0 * variance)).abs() < 1e-12);
    Ok(())
}
