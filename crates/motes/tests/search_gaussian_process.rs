//! The Gaussian process surrogate: kernel values, interpolation and variance, observation noise, the log marginal likelihood, hyperparameter fitting, the normal distribution against published values and expected improvement.

use motes::Rng;
use motes::search::gaussian_process::{
    GaussianProcess, Hyperparameters, LENGTH_SCALE_BOUNDS, NOISE_VARIANCE_BOUNDS, Prediction,
    expected_improvement, fit_hyperparameters, matern52, normal_cdf, normal_pdf,
};
use motes::search::linear_algebra::times;
use motes::search::variation::gaussian;
use motes::{js, math};

type TestResult = Result<(), Box<dyn std::error::Error>>;

const NOISELESS: f64 = 1e-10;
/// The standard deviation of the noise added to the smooth function in the noise-estimation check.
const NOISE_SPREAD: f64 = 0.5;
const SQRT_TWO_PI: f64 = 2.506_628_274_631_000_7;

fn smooth_points() -> Vec<Vec<f64>> {
    [0.0, 0.15, 0.4, 0.55, 0.8, 1.0].iter().map(|x| vec![*x]).collect()
}

fn smooth(x: f64) -> Result<f64, motes::Error> {
    math::sin(times(6.0, x))
}

fn first_coordinate(point: &[f64]) -> Result<f64, motes::Error> {
    point
        .first()
        .copied()
        .ok_or_else(|| motes::Error::OutOfRange("a point has no coordinate".to_owned()))
}

fn smooth_targets() -> Result<Vec<f64>, motes::Error> {
    smooth_points().iter().map(|point| smooth(first_coordinate(point)?)).collect()
}

fn hyper(length_scales: &[f64], signal_variance: f64, noise_variance: f64) -> Hyperparameters {
    Hyperparameters { length_scales: length_scales.to_vec(), signal_variance, noise_variance }
}

/// Agreement to a relative tolerance, floored at one.
fn close(a: f64, b: f64, tolerance: f64) -> bool {
    (a - b).abs() <= tolerance * js::max(1.0, b.abs())
}

fn fit_smooth(noise_variance: f64) -> Result<GaussianProcess, motes::Error> {
    GaussianProcess::fit(&smooth_points(), &smooth_targets()?, &hyper(&[0.3], 1.0, noise_variance))
}

#[test]
fn the_kernel_equals_the_signal_variance_at_zero_distance() -> TestResult {
    assert_eq!(matern52(&[0.0], &[0.0], &hyper(&[1.0], 2.0, 0.0))?, 2.0);
    Ok(())
}

#[test]
fn the_matern_value_at_distance_one() -> TestResult {
    let radius = 5.0_f64.sqrt();
    let expected = (1.0 + radius + 5.0 / 3.0) * math::exp(-radius);
    assert!(close(matern52(&[0.0], &[1.0], &hyper(&[1.0], 1.0, 0.0))?, expected, 1e-12));
    Ok(())
}

#[test]
fn a_long_length_scale_makes_a_dimension_nearly_irrelevant() -> TestResult {
    let ard = hyper(&[1.0, 100.0], 1.0, 0.0);
    assert!(matern52(&[0.0, 0.0], &[0.0, 1.0], &ard)? > 0.999);
    let one = matern52(&[0.0], &[1.0], &hyper(&[1.0], 1.0, 0.0))?;
    assert!(close(matern52(&[0.0, 0.0], &[1.0, 0.0], &ard)?, one, 1e-12));
    assert!(matern52(&[0.0], &[0.0, 1.0], &ard).is_err());
    Ok(())
}

#[test]
fn the_noiseless_posterior_interpolates_with_vanishing_variance_at_the_observations() -> TestResult
{
    let exact = fit_smooth(NOISELESS)?;
    for (point, target) in smooth_points().iter().zip(smooth_targets()?) {
        let prediction = exact.predict(point)?;
        assert!(close(prediction.mean, target, 1e-5), "{prediction:?} against {target}");
        assert!(prediction.variance < 1e-6);
    }
    assert!(exact.predict(&[0.275])?.variance > 1e-3);
    Ok(())
}

#[test]
fn far_from_the_data_the_posterior_reverts_to_the_prior() -> TestResult {
    let far = fit_smooth(NOISELESS)?.predict(&[50.0])?;
    assert!(close(far.variance, 1.0, 1e-6));
    assert!(far.mean.abs() < 1e-6);
    Ok(())
}

#[test]
fn observation_noise_stops_the_mean_interpolating_and_leaves_variance_at_the_observations()
-> TestResult {
    let noisy = fit_smooth(0.5)?;
    let prediction = noisy.predict(&[0.4])?;
    assert!((prediction.mean - smooth(0.4)?).abs() > 0.05);
    assert!(prediction.variance > 0.05);
    Ok(())
}

#[test]
fn the_log_marginal_likelihood_of_one_observation() -> TestResult {
    let single = GaussianProcess::fit(&[vec![0.5]], &[1.0], &hyper(&[1.0], 2.0, 1.0))?;
    let expected = -(1.0 / 3.0 + math::log(3.0) + math::log(2.0 * core::f64::consts::PI)) / 2.0;
    assert!(close(single.log_marginal_likelihood, expected, 1e-12));
    Ok(())
}

#[test]
fn rejects_mismatched_data_and_falls_back_to_jitter_for_a_duplicated_input() -> TestResult {
    let flat = hyper(&[0.3], 1.0, 0.0);
    assert!(GaussianProcess::fit(&[vec![0.0]], &[1.0, 2.0], &flat).is_err());
    assert!(GaussianProcess::fit(&[], &[], &flat).is_err());
    let duplicated = GaussianProcess::fit(&[vec![0.2], vec![0.2]], &[1.0, 1.0], &flat)?;
    assert!(duplicated.jitter > 0.0);
    assert!(fit_smooth(NOISELESS)?.predict(&[0.1, 0.2]).is_err());
    Ok(())
}

fn cloud() -> Vec<Vec<f64>> {
    let mut rng = Rng::new(5);
    (0..40).map(|_| vec![rng.next_float(), rng.next_float()]).collect()
}

fn relevant_only(points: &[Vec<f64>]) -> Result<Vec<f64>, motes::Error> {
    points.iter().map(|point| smooth(first_coordinate(point)?)).collect()
}

#[test]
fn an_irrelevant_input_gets_a_much_longer_length_scale_and_smooth_data_a_small_noise() -> TestResult
{
    let points = cloud();
    let fitted = fit_hyperparameters(&points, &relevant_only(&points)?, None)?;
    let relevant = fitted.length_scales.first().copied().ok_or("length scale")?;
    let irrelevant = fitted.length_scales.get(1).copied().ok_or("length scale")?;
    assert!(irrelevant > 3.0 * relevant, "{fitted:?}");
    assert!(fitted.noise_variance < 1e-3, "{fitted:?}");
    Ok(())
}

#[test]
fn data_with_added_noise_gets_a_large_noise_variance() -> TestResult {
    let points = cloud();
    let mut noise_rng = Rng::new(6);
    let mut corrupted = Vec::new();
    for value in relevant_only(&points)? {
        corrupted.push(value + times(NOISE_SPREAD, gaussian(&mut noise_rng)?));
    }
    let count = js::usize_to_f64(corrupted.len());
    let centre = corrupted.iter().sum::<f64>() / count;
    let squares: f64 = corrupted.iter().map(|value| times(value - centre, value - centre)).sum();
    let spread = (squares / count).sqrt();
    let standardised: Vec<f64> = corrupted.iter().map(|value| (value - centre) / spread).collect();
    let fitted = fit_hyperparameters(&points, &standardised, None)?;
    assert!(fitted.noise_variance > 0.1, "{fitted:?}");
    Ok(())
}

#[test]
fn keeps_every_fitted_hyperparameter_within_its_bounds() -> TestResult {
    let mut rng = Rng::new(2);
    let points: Vec<Vec<f64>> = (0..12).map(|_| vec![rng.next_float()]).collect();
    let mut targets = Vec::new();
    for _ in &points {
        targets.push(gaussian(&mut rng)?);
    }
    let fitted = fit_hyperparameters(&points, &targets, None)?;
    for scale in &fitted.length_scales {
        assert!(*scale >= LENGTH_SCALE_BOUNDS.min - 1e-12);
        assert!(*scale <= LENGTH_SCALE_BOUNDS.max + 1e-12);
    }
    assert!(fitted.noise_variance <= NOISE_VARIANCE_BOUNDS.max);
    assert!(fit_hyperparameters(&[], &[], None).is_err());
    assert!(fit_hyperparameters(&points, &[1.0], None).is_err());
    Ok(())
}

#[test]
fn fitting_is_repeatable_and_a_warm_start_continues_from_the_earlier_fit() -> TestResult {
    let points = smooth_points();
    let targets = smooth_targets()?;
    let first = fit_hyperparameters(&points, &targets, None)?;
    assert_eq!(first, fit_hyperparameters(&points, &targets, None)?);
    let again = fit_hyperparameters(&points, &targets, Some(&first))?;
    let before = GaussianProcess::fit(&points, &targets, &first)?.log_marginal_likelihood;
    let after = GaussianProcess::fit(&points, &targets, &again)?.log_marginal_likelihood;
    assert!(after >= before);
    Ok(())
}

#[test]
fn the_density_at_zero() {
    assert!(close(normal_pdf(0.0), 1.0 / SQRT_TWO_PI, 1e-12));
}

/// The 0.975 and 0.025 quantile cumulative values and some tail values of the standard normal, from published tables to the digits shown.
const CDF_VALUES: [(f64, f64); 8] = [
    (0.0, 0.5),
    (1.96, 0.975_002_104_851_779_5),
    (-1.96, 0.024_997_895_148_220_435),
    (3.0, 0.998_650_101_968_369_9),
    (2.8, 0.997_444_869_669_5),
    (2.9, 0.998_134_186_7),
    (-5.0, 2.866_515_718_791_939e-7),
    (-8.0, 6.220_960_574_271_784e-16),
];

#[test]
fn the_normal_cdf_matches_published_values_in_both_tails() {
    for (z, expected) in CDF_VALUES {
        let actual = normal_cdf(z);
        assert!((actual - expected).abs() <= 1e-9 * expected.abs(), "cdf({z}) = {actual}");
    }
}

fn improvement(mean: f64, variance: f64, best: f64) -> f64 {
    expected_improvement(Prediction { mean, variance }, best)
}

#[test]
fn expected_improvement_at_the_best_value_with_unit_variance_is_the_density_at_zero() {
    assert!(close(improvement(0.0, 1.0, 0.0), 1.0 / SQRT_TWO_PI, 1e-12));
}

#[test]
fn expected_improvement_far_below_the_best_is_about_the_gap_and_far_above_about_zero() {
    assert!(close(improvement(-10.0, 1.0, 0.0), 10.0, 1e-9));
    assert!(improvement(10.0, 1.0, 0.0) < 1e-20);
}

#[test]
fn expected_improvement_without_variance_is_the_gap_or_zero() {
    assert!((improvement(-2.0, 0.0, 1.0) - 3.0).abs() < f64::EPSILON);
    assert!(improvement(2.0, 0.0, 1.0).abs() < f64::EPSILON);
}

#[test]
fn more_variance_means_more_improvement_at_the_same_mean() {
    assert!(improvement(1.0, 4.0, 0.0) > improvement(1.0, 1.0, 0.0));
}
