//! The dense linear algebra behind the Gaussian process and CMA-ES: hand-checked matrices, residuals of `A x = b` and `A v = lambda v` on seeded random matrices, and the refusals.

use motes::Rng;
use motes::js;
use motes::search::linear_algebra::{
    Matrix, at, cholesky, cholesky_with_jitter, dot, entry, identity, log_determinant, mat_mul,
    mat_vec, set, solve_cholesky, solve_lower, solve_lower_transposed, symmetric_eigen, times,
    transpose,
};

type TestResult = Result<(), Box<dyn std::error::Error>>;

/// Decimal places of agreement for hand-checked exact results.
const EXACT_PRECISION: i32 = 12;
/// Largest residual allowed for a solve or an eigenpair on a matrix of modest condition.
const RESIDUAL_LIMIT: f64 = 1e-10;
/// The sizes of the random symmetric matrices the eigendecomposition is checked on.
const RANDOM_SIZES: [usize; 4] = [2, 3, 5, 8];
/// Random matrices per size.
const MATRICES_PER_SIZE: u32 = 8;

/// Agreement to `digits` decimal places, as the reference's `toBeCloseTo`.
fn close(actual: f64, expected: f64, digits: i32) -> bool {
    (actual - expected).abs() < motes::math::pow_int(10.0, -digits) / 2.0
}

fn rows(values: &[&[f64]]) -> Matrix {
    values.iter().map(|row| row.to_vec()).collect()
}

fn random_symmetric(size: usize, seed: u32) -> Result<Matrix, Box<dyn std::error::Error>> {
    let mut rng = Rng::new(seed);
    let mut matrix = vec![vec![0.0; size]; size];
    for i in 0..size {
        for j in 0..=i {
            let value = times(rng.next_float(), 4.0) - 2.0;
            set(matrix.get_mut(i).ok_or("row")?, j, value)?;
            set(matrix.get_mut(j).ok_or("row")?, i, value)?;
        }
    }
    Ok(matrix)
}

/// A symmetric positive definite matrix B B^T plus the identity.
fn random_positive_definite(size: usize, seed: u32) -> Result<Matrix, Box<dyn std::error::Error>> {
    let mut rng = Rng::new(seed);
    let factor: Matrix = (0..size)
        .map(|_| (0..size).map(|_| times(rng.next_float(), 2.0) - 1.0).collect())
        .collect();
    let product = mat_mul(&factor, &transpose(&factor)?)?;
    Ok(product
        .iter()
        .enumerate()
        .map(|(i, row)| {
            row.iter()
                .enumerate()
                .map(|(j, value)| value + if i == j { 1.0 } else { 0.0 })
                .collect()
        })
        .collect())
}

fn largest(values: impl IntoIterator<Item = f64>) -> f64 {
    values.into_iter().fold(0.0, js::max)
}

#[test]
fn multiplies_and_transposes_small_matrices_by_hand() -> TestResult {
    let a = rows(&[&[1.0, 2.0], &[3.0, 4.0]]);
    let b = rows(&[&[5.0, 6.0], &[7.0, 8.0]]);
    assert_eq!(mat_mul(&a, &b)?, rows(&[&[19.0, 22.0], &[43.0, 50.0]]));
    assert_eq!(mat_vec(&a, &[1.0, -1.0])?, [-1.0, -1.0]);
    assert_eq!(
        transpose(&rows(&[&[1.0, 2.0, 3.0], &[4.0, 5.0, 6.0]]))?,
        rows(&[&[1.0, 4.0], &[2.0, 5.0], &[3.0, 6.0]])
    );
    assert_eq!(dot(&[1.0, 2.0, 3.0], &[4.0, -5.0, 6.0])?, 12.0);
    assert_eq!(identity(3), rows(&[&[1.0, 0.0, 0.0], &[0.0, 1.0, 0.0], &[0.0, 0.0, 1.0]]));
    assert_eq!(entry(&a, 1, 0)?, 3.0);
    assert!(dot(&[1.0], &[1.0, 2.0]).is_err());
    assert!(entry(&[vec![1.0]], 1, 0).is_err());
    assert!(at(&[1.0], 1).is_err());
    assert!(set(&mut [1.0], 1, 0.0).is_err());
    assert!(transpose(&[]).is_err());
    assert!(transpose(&rows(&[&[1.0], &[1.0, 2.0]])).is_err());
    Ok(())
}

#[test]
fn factorises_a_two_by_two_whose_log_determinant_is_log_eight() -> TestResult {
    let factor = cholesky(&rows(&[&[4.0, 2.0], &[2.0, 3.0]]))?;
    assert_eq!(entry(&factor, 0, 0)?, 2.0);
    assert_eq!(entry(&factor, 1, 0)?, 1.0);
    assert_eq!(entry(&factor, 0, 1)?, 0.0);
    assert!(close(entry(&factor, 1, 1)?, core::f64::consts::SQRT_2, EXACT_PRECISION));
    assert!(close(log_determinant(&factor)?, motes::math::log(8.0), EXACT_PRECISION));
    Ok(())
}

#[test]
fn solves_a_three_by_three_system_whose_answer_is_known() -> TestResult {
    let a = rows(&[&[4.0, 12.0, -16.0], &[12.0, 37.0, -43.0], &[-16.0, -43.0, 98.0]]);
    let factor = cholesky(&a)?;
    assert_eq!(factor, rows(&[&[2.0, 0.0, 0.0], &[6.0, 1.0, 0.0], &[-8.0, 5.0, 3.0]]));
    let x = solve_cholesky(&factor, &mat_vec(&a, &[1.0, 2.0, 3.0])?)?;
    for (value, expected) in x.iter().zip([1.0, 2.0, 3.0]) {
        assert!(close(*value, expected, EXACT_PRECISION), "{value} is not {expected}");
    }
    assert_eq!(solve_lower(&factor, &[2.0, 7.0, 0.0])?, [1.0, 1.0, 1.0]);
    assert_eq!(
        solve_lower_transposed(&rows(&[&[2.0, 0.0], &[1.0, 1.0]]), &[3.0, 1.0])?,
        [1.0, 1.0]
    );
    Ok(())
}

#[test]
fn leaves_a_tiny_residual_on_random_positive_definite_matrices() -> TestResult {
    let mut failures: Vec<String> = Vec::new();
    for size in RANDOM_SIZES {
        for seed in 1..=MATRICES_PER_SIZE {
            let a = random_positive_definite(size, seed)?;
            let b: Vec<f64> = (0..size).map(|i| js::usize_to_f64(i) - 1.5).collect();
            let x = solve_cholesky(&cholesky(&a)?, &b)?;
            let image = mat_vec(&a, &x)?;
            let residual =
                largest(image.iter().zip(&b).map(|(value, target)| (value - target).abs()));
            if residual.is_nan() || residual >= RESIDUAL_LIMIT {
                failures.push(format!("size {size} seed {seed}: {residual}"));
            }
        }
    }
    assert!(failures.is_empty(), "{failures:?}");
    Ok(())
}

#[test]
fn rejects_an_indefinite_matrix_a_non_square_one_and_an_asymmetric_one_passed_to_the_jittered_form()
{
    assert!(cholesky(&rows(&[&[1.0, 2.0], &[2.0, 1.0]])).is_err());
    assert!(cholesky(&rows(&[&[1.0, 2.0, 3.0], &[2.0, 1.0, 0.0]])).is_err());
    assert!(cholesky(&[]).is_err());
    assert!(cholesky_with_jitter(&rows(&[&[1.0, 2.0], &[3.0, 1.0]])).is_err());
    assert!(cholesky_with_jitter(&rows(&[&[1.0, 2.0], &[2.0, 1.0]])).is_err());
}

#[test]
fn adds_no_jitter_to_a_definite_matrix_and_a_small_one_to_a_singular_matrix() -> TestResult {
    assert_eq!(cholesky_with_jitter(&rows(&[&[4.0, 2.0], &[2.0, 3.0]]))?.jitter, 0.0);
    let singular = cholesky_with_jitter(&rows(&[&[1.0, 1.0], &[1.0, 1.0]]))?;
    assert!(singular.jitter > 0.0);
    assert!(singular.jitter < 1e-6);
    let rebuilt = mat_mul(&singular.factor, &transpose(&singular.factor)?)?;
    assert!(close(entry(&rebuilt, 0, 0)?, 1.0 + singular.jitter, EXACT_PRECISION));
    assert!(close(entry(&rebuilt, 0, 1)?, 1.0, EXACT_PRECISION));
    Ok(())
}

#[test]
fn orders_a_diagonal_matrixs_eigenvalues_and_keeps_its_axes() -> TestResult {
    let eigen = symmetric_eigen(&rows(&[&[2.0, 0.0], &[0.0, 1.0]]))?;
    assert_eq!(eigen.values, [1.0, 2.0]);
    assert_eq!(eigen.vectors, rows(&[&[0.0, 1.0], &[1.0, 0.0]]));
    Ok(())
}

#[test]
fn finds_one_and_three_with_the_diagonal_directions() -> TestResult {
    let eigen = symmetric_eigen(&rows(&[&[2.0, 1.0], &[1.0, 2.0]]))?;
    let half_root = core::f64::consts::FRAC_1_SQRT_2;
    assert!(close(at(&eigen.values, 0)?, 1.0, EXACT_PRECISION));
    assert!(close(at(&eigen.values, 1)?, 3.0, EXACT_PRECISION));
    assert!(close(entry(&eigen.vectors, 0, 0)?, half_root, EXACT_PRECISION));
    assert!(close(entry(&eigen.vectors, 0, 1)?, -half_root, EXACT_PRECISION));
    assert!(close(entry(&eigen.vectors, 1, 0)?, half_root, EXACT_PRECISION));
    assert!(close(entry(&eigen.vectors, 1, 1)?, half_root, EXACT_PRECISION));
    Ok(())
}

#[test]
fn finds_the_eigenvalues_of_the_second_difference_matrix() -> TestResult {
    let eigen =
        symmetric_eigen(&rows(&[&[2.0, -1.0, 0.0], &[-1.0, 2.0, -1.0], &[0.0, -1.0, 2.0]]))?;
    let root = core::f64::consts::SQRT_2;
    assert!(close(at(&eigen.values, 0)?, 2.0 - root, EXACT_PRECISION));
    assert!(close(at(&eigen.values, 1)?, 2.0, EXACT_PRECISION));
    assert!(close(at(&eigen.values, 2)?, 2.0 + root, EXACT_PRECISION));
    Ok(())
}

#[test]
fn satisfies_the_eigen_equation_orthonormality_and_the_trace_on_random_symmetric_matrices()
-> TestResult {
    let mut failures: Vec<String> = Vec::new();
    for size in RANDOM_SIZES {
        for seed in 1..=MATRICES_PER_SIZE {
            let a = random_symmetric(size, seed)?;
            let eigen = symmetric_eigen(&a)?;
            let mut worst = 0.0_f64;
            for (k, vector) in eigen.vectors.iter().enumerate() {
                let image = mat_vec(&a, vector)?;
                for (component, element) in image.iter().zip(vector) {
                    worst = js::max(worst, (component - at(&eigen.values, k)? * element).abs());
                }
                for (l, other) in eigen.vectors.iter().enumerate() {
                    let target = if k == l { 1.0 } else { 0.0 };
                    worst = js::max(worst, (dot(vector, other)? - target).abs());
                }
            }
            let mut trace = 0.0;
            for i in 0..size {
                trace += entry(&a, i, i)?;
            }
            let sum: f64 = eigen.values.iter().sum();
            worst = js::max(worst, (sum - trace).abs());
            let ascending = eigen.values.windows(2).all(|pair| pair.first() <= pair.get(1));
            if worst.is_nan() || worst >= RESIDUAL_LIMIT || !ascending {
                failures.push(format!("size {size} seed {seed}: {worst}"));
            }
        }
    }
    assert!(failures.is_empty(), "{failures:?}");
    Ok(())
}

#[test]
fn is_repeatable_and_rejects_matrices_that_are_not_symmetric_square_or_finite() -> TestResult {
    let a = random_symmetric(5, 3)?;
    assert_eq!(symmetric_eigen(&a)?, symmetric_eigen(&a)?);
    assert!(symmetric_eigen(&rows(&[&[1.0, 2.0], &[0.0, 1.0]])).is_err());
    assert!(symmetric_eigen(&rows(&[&[1.0, 2.0, 3.0], &[2.0, 1.0, 0.0]])).is_err());
    assert!(symmetric_eigen(&rows(&[&[f64::NAN]])).is_err());
    assert!(symmetric_eigen(&[]).is_err());
    Ok(())
}
