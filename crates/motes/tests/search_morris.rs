//! Morris elementary effects: the design's structure, the indices of linear, quadratic and interacting models, and the refusals.

use motes::js;
use motes::search::sensitivity::morris::{
    MorrisIndices, MorrisOptions, morris, morris_design, morris_indices,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

const LEVELS: usize = 4;
const TRAJECTORIES: usize = 8;
const SEED: u32 = 3;
/// The coefficients of the linear model, with a negative one and a parameter that does nothing.
const COEFFICIENTS: [f64; 4] = [3.0, -2.0, 0.5, 0.0];
/// Trajectories for the one-parameter quadratic, enough that the mean of its two possible effects settles.
const QUADRATIC_TRAJECTORIES: usize = 64;
/// The tolerance for the quadratic's mean effect: its two effects, 2/3 and 4/3, have a standard deviation of 1/3, so 64 trajectories give a standard error near 0.04.
const QUADRATIC_TOLERANCE: f64 = 0.2;
const EXACT: f64 = 1e-12;

const OPTIONS: MorrisOptions = MorrisOptions {
    dimension: COEFFICIENTS.len(),
    levels: LEVELS,
    trajectories: TRAJECTORIES,
    seed: SEED,
};

fn linear(point: &[f64]) -> f64 {
    let mut sum = 0.0;
    for (coefficient, x) in COEFFICIENTS.iter().zip(point) {
        sum += coefficient * x;
    }
    sum
}

fn nth(indices: &[MorrisIndices], i: usize) -> Result<&MorrisIndices, Box<dyn std::error::Error>> {
    Ok(indices.get(i).ok_or("an index per parameter")?)
}

fn at(values: &[f64], i: usize) -> Result<f64, motes::Error> {
    values
        .get(i)
        .copied()
        .ok_or_else(|| motes::Error::OutOfRange(format!("a point has no coordinate {i}")))
}

#[test]
fn every_trajectory_visits_dimension_plus_one_points_and_changes_each_coordinate_once() -> TestResult
{
    let design = morris_design(&OPTIONS)?;
    assert_eq!(design.points.len(), TRAJECTORIES);
    assert!(design.points.iter().all(|trajectory| trajectory.len() == COEFFICIENTS.len() + 1));
    for order in &design.changed {
        let mut sorted = order.clone();
        sorted.sort_unstable();
        assert_eq!(sorted, [0, 1, 2, 3]);
    }
    Ok(())
}

#[test]
fn each_step_changes_exactly_the_named_coordinate_by_delta() -> TestResult {
    let delta = js::usize_to_f64(LEVELS) / (2.0 * js::usize_to_f64(LEVELS - 1));
    let design = morris_design(&OPTIONS)?;
    for (trajectory, order) in design.points.iter().zip(&design.changed) {
        for (k, coordinate) in order.iter().enumerate() {
            let before = trajectory.get(k).ok_or("a point")?;
            let after = trajectory.get(k + 1).ok_or("a point")?;
            for (i, (b, a)) in before.iter().zip(after).enumerate() {
                if i == *coordinate {
                    assert!(((a - b).abs() - delta).abs() < EXACT);
                } else {
                    assert!(js::same_value(*a, *b));
                }
            }
        }
    }
    Ok(())
}

#[test]
fn points_stay_on_the_grid_inside_the_unit_cube() -> TestResult {
    let design = morris_design(&OPTIONS)?;
    let top = js::usize_to_f64(LEVELS - 1);
    for x in design.points.iter().flatten().flatten() {
        assert!((0.0..=1.0).contains(x));
        assert!((x * top - js::round(x * top)).abs() < EXACT);
    }
    Ok(())
}

#[test]
fn the_design_is_repeatable_depends_on_the_seed_and_varies_between_trajectories() -> TestResult {
    let design = morris_design(&OPTIONS)?;
    assert_eq!(morris_design(&OPTIONS)?, design);
    assert_ne!(morris_design(&MorrisOptions { seed: SEED + 1, ..OPTIONS })?, design);
    let orders: std::collections::BTreeSet<&Vec<usize>> = design.changed.iter().collect();
    assert!(orders.len() > 1);
    let bases: std::collections::BTreeSet<String> =
        design.points.iter().map(|trajectory| format!("{:?}", trajectory.first())).collect();
    assert!(bases.len() > 1);
    Ok(())
}

#[test]
fn a_linear_model_has_mu_equal_to_its_coefficient_and_no_spread() -> TestResult {
    let results = morris(&OPTIONS, |p| Ok(linear(p)))?;
    for (i, coefficient) in COEFFICIENTS.iter().enumerate() {
        let own = nth(&results, i)?;
        assert!((own.mu - coefficient).abs() < EXACT);
        assert!((own.mu_star - coefficient.abs()).abs() < EXACT);
        assert!(own.sigma < EXACT);
        assert_eq!(own.effects.len(), TRAJECTORIES);
    }
    Ok(())
}

#[test]
fn a_screening_costs_trajectories_times_dimension_plus_one_evaluations() -> TestResult {
    let mut calls = 0;
    morris(&OPTIONS, |point| {
        calls += 1;
        Ok(linear(point))
    })?;
    assert_eq!(calls, TRAJECTORIES * (COEFFICIENTS.len() + 1));
    Ok(())
}

#[test]
fn the_quadratic_has_effects_of_two_thirds_or_four_thirds_a_mean_near_one_and_a_spread_near_a_third()
-> TestResult {
    let options = MorrisOptions {
        dimension: 1,
        levels: LEVELS,
        trajectories: QUADRATIC_TRAJECTORIES,
        seed: SEED,
    };
    let result = morris(&options, |p| Ok(at(p, 0)? * at(p, 0)?))?;
    let square = nth(&result, 0)?;
    let third = 1.0 / 3.0;
    for effect in &square.effects {
        assert!(
            (effect - 2.0 * third).abs() < EXACT || (effect - 4.0 * third).abs() < EXACT,
            "{effect}"
        );
    }
    assert!((square.mu - 1.0).abs() < QUADRATIC_TOLERANCE);
    assert!((square.sigma - third).abs() < QUADRATIC_TOLERANCE / 2.0);
    let count = js::usize_to_f64(QUADRATIC_TRAJECTORIES);
    let centre = square.effects.iter().sum::<f64>() / count;
    let squares: f64 = square.effects.iter().map(|e| (e - centre) * (e - centre)).sum();
    assert!((square.sigma - (squares / (count - 1.0)).sqrt()).abs() < EXACT);
    Ok(())
}

#[test]
fn interacting_parameters_have_a_spread_and_a_bystander_has_none() -> TestResult {
    let product = morris(&OPTIONS, |p| Ok(at(p, 0)? * at(p, 1)?))?;
    assert!(nth(&product, 0)?.sigma > 0.1);
    assert!(nth(&product, 1)?.sigma > 0.1);
    assert!(nth(&product, 2)?.mu_star < EXACT);
    Ok(())
}

#[test]
fn mu_star_bounds_mu_and_a_sign_changing_effect_leaves_mu_near_zero() -> TestResult {
    let swing = morris(&MorrisOptions { trajectories: 32, ..OPTIONS }, |p| {
        Ok((at(p, 0)? - 0.5) * (at(p, 0)? - 0.5))
    })?;
    for own in &swing {
        assert!(own.mu_star >= own.mu.abs() - EXACT);
    }
    let first = nth(&swing, 0)?;
    assert!(
        (first.mu_star - 1.0 / 3.0).abs() < EXACT,
        "every effect of a parabola about the middle has magnitude 1/3"
    );
    assert!(first.mu.abs() < 0.2);
    Ok(())
}

#[test]
fn rejects_odd_levels_too_few_trajectories_a_bad_dimension_and_mismatched_outputs() -> TestResult {
    let base = MorrisOptions { dimension: 2, levels: 4, trajectories: 3, seed: 1 };
    assert!(morris_design(&MorrisOptions { levels: 3, ..base }).is_err());
    assert!(morris_design(&MorrisOptions { levels: 0, ..base }).is_err());
    assert!(morris_design(&MorrisOptions { trajectories: 1, ..base }).is_err());
    assert!(morris_design(&MorrisOptions { dimension: 0, ..base }).is_err());
    assert!(morris_indices(&morris_design(&base)?, &[vec![0.0, 0.0, 0.0]]).is_err());
    Ok(())
}
