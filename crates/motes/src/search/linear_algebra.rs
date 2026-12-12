//! Dense linear algebra for the searchers that model or adapt a covariance.
//!
//! The parts are Cholesky factorisation with a documented jitter, triangular solves, the log determinant and the cyclic Jacobi eigendecomposition.
//!
//! Matrices are `Vec<Vec<f64>>` (rows). Every operation sums in a fixed order with plain arithmetic, so a result is identical on every platform. Positions outside a matrix and shapes that do not fit are reported as [`Error::Range`]; nothing here panics.

use crate::error::{Error, Result};
use crate::js;
use crate::math;
use core::cmp::Ordering;

/// A dense matrix as a vector of rows.
pub type Matrix = Vec<Vec<f64>>;

/// The relative size of the first diagonal jitter [`cholesky_with_jitter`] tries, as a fraction of the mean diagonal entry.
const INITIAL_JITTER: f64 = 1e-10;
/// The factor by which the jitter grows after each failed factorisation.
const JITTER_GROWTH: f64 = 10.0;
/// How many jittered factorisations are tried before giving up.
const MAX_JITTER_ATTEMPTS: usize = 9;
/// The Jacobi iteration stops when the Frobenius norm of the off-diagonal part is at most this fraction of the Frobenius norm of the matrix.
const JACOBI_RELATIVE_TOLERANCE: f64 = 1e-15;
/// The most sweeps a Jacobi iteration may take; cyclic Jacobi converges quadratically, so reaching this means the input was not a finite symmetric matrix.
const JACOBI_MAX_SWEEPS: usize = 60;
/// A symmetric input may differ from its transpose by at most this fraction of its largest entry.
const SYMMETRY_TOLERANCE: f64 = 1e-9;

/// The product of two numbers. It is a function so that a product and a sum written together are rounded twice, as in the reference, and never contracted to a fused multiply-add.
#[must_use]
pub const fn times(a: f64, b: f64) -> f64 {
    a * b
}

fn outside(index: usize, length: usize) -> Error {
    Error::Range(format!("index {index} is outside a vector of length {length}"))
}

/// Reads an element of a vector.
///
/// # Errors
///
/// [`Error::Range`] when `index` is outside the vector.
///
/// ```
/// use motes::search::linear_algebra::at;
/// assert_eq!(at(&[1.0, 2.0], 1)?, 2.0);
/// assert!(at(&[1.0], 1).is_err());
/// # Ok::<(), motes::Error>(())
/// ```
pub fn at(vector: &[f64], index: usize) -> Result<f64> {
    vector.get(index).copied().ok_or_else(|| outside(index, vector.len()))
}

/// Writes an element of a vector.
///
/// # Errors
///
/// [`Error::Range`] when `index` is outside the vector.
///
/// ```
/// use motes::search::linear_algebra::set;
/// let mut vector = vec![1.0, 2.0];
/// set(&mut vector, 0, 5.0)?;
/// assert_eq!(vector, [5.0, 2.0]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn set(vector: &mut [f64], index: usize, value: f64) -> Result<()> {
    let length = vector.len();
    *vector.get_mut(index).ok_or_else(|| outside(index, length))? = value;
    Ok(())
}

/// Reads an entry of a matrix.
///
/// # Errors
///
/// [`Error::Range`] when the position is outside the matrix.
///
/// ```
/// use motes::search::linear_algebra::entry;
/// assert_eq!(entry(&[vec![1.0, 2.0], vec![3.0, 4.0]], 1, 0)?, 3.0);
/// assert!(entry(&[vec![1.0]], 1, 0).is_err());
/// # Ok::<(), motes::Error>(())
/// ```
pub fn entry(matrix: &[Vec<f64>], row: usize, column: usize) -> Result<f64> {
    at(matrix.get(row).ok_or_else(|| outside(row, matrix.len()))?, column)
}

/// The identity matrix of `size` rows and columns.
///
/// ```
/// assert_eq!(motes::search::linear_algebra::identity(2), [vec![1.0, 0.0], vec![0.0, 1.0]]);
/// ```
#[must_use]
pub fn identity(size: usize) -> Matrix {
    (0..size).map(|i| (0..size).map(|j| if i == j { 1.0 } else { 0.0 }).collect()).collect()
}

/// The transpose of a rectangular matrix with at least one row.
///
/// # Errors
///
/// [`Error::Range`] when the matrix has no rows or its rows differ in length.
///
/// ```
/// use motes::search::linear_algebra::transpose;
/// assert_eq!(transpose(&[vec![1.0, 2.0, 3.0]])?, [vec![1.0], vec![2.0], vec![3.0]]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn transpose(matrix: &[Vec<f64>]) -> Result<Matrix> {
    let width = matrix.first().ok_or_else(|| outside(0, 0))?.len();
    if matrix.iter().any(|row| row.len() != width) {
        return Err(Error::Range("a matrix must be rectangular".to_owned()));
    }
    (0..width).map(|j| matrix.iter().map(|row| at(row, j)).collect()).collect()
}

/// The dot product of two vectors, summed from the first element to the last.
///
/// # Errors
///
/// [`Error::Range`] when the lengths differ.
///
/// ```
/// use motes::search::linear_algebra::dot;
/// assert_eq!(dot(&[1.0, 2.0, 3.0], &[4.0, -5.0, 6.0])?, 12.0);
/// assert!(dot(&[1.0], &[1.0, 2.0]).is_err());
/// # Ok::<(), motes::Error>(())
/// ```
pub fn dot(a: &[f64], b: &[f64]) -> Result<f64> {
    if a.len() != b.len() {
        return Err(Error::Range("vectors must have the same length".to_owned()));
    }
    let mut sum = 0.0;
    for (x, y) in a.iter().zip(b) {
        sum += times(*x, *y);
    }
    Ok(sum)
}

/// The product of a matrix and a vector: the vector of row dot products.
///
/// # Errors
///
/// [`Error::Range`] when a row's length differs from the vector's.
///
/// ```
/// use motes::search::linear_algebra::mat_vec;
/// assert_eq!(mat_vec(&[vec![1.0, 2.0], vec![3.0, 4.0]], &[1.0, -1.0])?, [-1.0, -1.0]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn mat_vec(matrix: &[Vec<f64>], vector: &[f64]) -> Result<Vec<f64>> {
    matrix.iter().map(|row| dot(row, vector)).collect()
}

/// The product of two matrices.
///
/// # Errors
///
/// [`Error::Range`] when the shapes do not multiply.
///
/// ```
/// use motes::search::linear_algebra::mat_mul;
/// let product = mat_mul(&[vec![1.0, 2.0], vec![3.0, 4.0]], &[vec![5.0, 6.0], vec![7.0, 8.0]])?;
/// assert_eq!(product, [vec![19.0, 22.0], vec![43.0, 50.0]]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn mat_mul(left: &[Vec<f64>], right: &[Vec<f64>]) -> Result<Matrix> {
    let columns = transpose(right)?;
    left.iter().map(|row| columns.iter().map(|column| dot(row, column)).collect()).collect()
}

/// Checks that a matrix is square, non-empty, finite and symmetric to within a relative tolerance, and returns its size.
fn check_symmetric(matrix: &[Vec<f64>]) -> Result<usize> {
    let size = matrix.len();
    if size == 0 || matrix.iter().any(|row| row.len() != size) {
        return Err(Error::Range("a symmetric matrix must be square and non-empty".to_owned()));
    }
    let mut largest = 0.0;
    for value in matrix.iter().flatten() {
        if !value.is_finite() {
            return Err(Error::Range("a symmetric matrix must be finite".to_owned()));
        }
        largest = js::max(largest, value.abs());
    }
    for i in 0..size {
        for j in 0..i {
            if (entry(matrix, i, j)? - entry(matrix, j, i)?).abs() > SYMMETRY_TOLERANCE * largest {
                return Err(Error::Range("the matrix is not symmetric".to_owned()));
            }
        }
    }
    Ok(size)
}

/// The Cholesky factorisation A = L L^T of a symmetric positive definite matrix, reading only the lower triangle.
///
/// Returns the lower triangular factor L, with a positive diagonal and zeros above it.
///
/// # Errors
///
/// [`Error::Range`] when the matrix is empty or not square, or a pivot is not positive, that is when it is not positive definite.
///
/// ```
/// use motes::search::linear_algebra::cholesky;
/// let factor = cholesky(&[vec![4.0, 2.0], vec![2.0, 3.0]])?;
/// assert_eq!(factor[0], [2.0, 0.0]);
/// assert_eq!(factor[1][0], 1.0);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn cholesky(matrix: &[Vec<f64>]) -> Result<Matrix> {
    let size = matrix.len();
    if size == 0 || matrix.iter().any(|row| row.len() != size) {
        return Err(Error::Range(
            "a Cholesky factorisation needs a square, non-empty matrix".to_owned(),
        ));
    }
    let mut factor: Matrix = Vec::with_capacity(size);
    for i in 0..size {
        let mut row_i: Vec<f64> = Vec::with_capacity(size);
        for j in 0..i {
            let row_j = factor.get(j).ok_or_else(|| outside(j, factor.len()))?;
            let mut sum = entry(matrix, i, j)?;
            for (x, y) in row_i.iter().zip(row_j).take(j) {
                sum -= times(*x, *y);
            }
            row_i.push(sum / at(row_j, j)?);
        }
        let mut sum = entry(matrix, i, i)?;
        for x in &row_i {
            sum -= times(*x, *x);
        }
        if sum.is_nan() || sum <= 0.0 {
            return Err(Error::Range("the matrix is not positive definite".to_owned()));
        }
        row_i.push(sum.sqrt());
        row_i.resize(size, 0.0);
        factor.push(row_i);
    }
    Ok(factor)
}

/// A Cholesky factor and the diagonal jitter that was added to obtain it.
#[derive(Debug, Clone, PartialEq)]
pub struct JitteredCholesky {
    /// The lower triangular factor.
    pub factor: Matrix,
    /// The amount added to every diagonal entry; zero when the matrix factorised as given.
    pub jitter: f64,
}

/// The Cholesky factorisation of a symmetric matrix that is positive definite in exact arithmetic but may have lost definiteness to rounding, as a kernel matrix does.
///
/// When the plain factorisation fails, a diagonal jitter is added: first 1e-10 times the mean diagonal entry, then ten times more after each failure, for nine attempts, the last at 1e-2 times the mean diagonal. The jitter used is returned so a caller can see that the matrix was altered.
///
/// # Errors
///
/// [`Error::Range`] when the matrix is not square, finite and symmetric, or no attempt succeeds, which means it is not nearly positive semidefinite.
///
/// ```
/// use motes::search::linear_algebra::cholesky_with_jitter;
/// let singular = cholesky_with_jitter(&[vec![1.0, 1.0], vec![1.0, 1.0]])?;
/// assert!(singular.jitter > 0.0 && singular.jitter < 1e-6);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn cholesky_with_jitter(matrix: &[Vec<f64>]) -> Result<JitteredCholesky> {
    let size = check_symmetric(matrix)?;
    if let Ok(factor) = cholesky(matrix) {
        return Ok(JitteredCholesky { factor, jitter: 0.0 });
    }
    let mut diagonal_sum = 0.0;
    for i in 0..size {
        diagonal_sum += entry(matrix, i, i)?;
    }
    let mut jitter = (INITIAL_JITTER * diagonal_sum) / js::usize_to_f64(size);
    for _ in 0..MAX_JITTER_ATTEMPTS {
        let shifted: Matrix = matrix
            .iter()
            .enumerate()
            .map(|(i, row)| {
                row.iter()
                    .enumerate()
                    .map(|(j, value)| if i == j { value + jitter } else { *value })
                    .collect()
            })
            .collect();
        if let Ok(factor) = cholesky(&shifted) {
            return Ok(JitteredCholesky { factor, jitter });
        }
        jitter *= JITTER_GROWTH;
    }
    Err(Error::Range("the matrix is not positive semidefinite, even with jitter".to_owned()))
}

/// Solves L y = b by forward substitution.
///
/// # Errors
///
/// [`Error::Range`] when `b` is shorter than the matrix or the matrix is not square.
///
/// ```
/// use motes::search::linear_algebra::solve_lower;
/// let factor = [vec![2.0, 0.0, 0.0], vec![6.0, 1.0, 0.0], vec![-8.0, 5.0, 3.0]];
/// assert_eq!(solve_lower(&factor, &[2.0, 7.0, 0.0])?, [1.0, 1.0, 1.0]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn solve_lower(lower: &[Vec<f64>], b: &[f64]) -> Result<Vec<f64>> {
    let mut solution: Vec<f64> = Vec::with_capacity(lower.len());
    for (i, row) in lower.iter().enumerate() {
        let mut sum = at(b, i)?;
        for (x, y) in row.iter().zip(&solution).take(i) {
            sum -= times(*x, *y);
        }
        solution.push(sum / at(row, i)?);
    }
    Ok(solution)
}

/// Solves L^T x = y by back substitution, reading only the lower triangle of L.
///
/// # Errors
///
/// [`Error::Range`] when `y` is shorter than the matrix or the matrix is not square.
///
/// ```
/// use motes::search::linear_algebra::solve_lower_transposed;
/// let x = solve_lower_transposed(&[vec![2.0, 0.0], vec![1.0, 1.0]], &[3.0, 1.0])?;
/// assert_eq!(x, [1.0, 1.0]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn solve_lower_transposed(lower: &[Vec<f64>], y: &[f64]) -> Result<Vec<f64>> {
    let size = lower.len();
    let mut solution = vec![0.0; size];
    for i in (0..size).rev() {
        let mut sum = at(y, i)?;
        for k in (i + 1)..size {
            sum -= times(entry(lower, k, i)?, at(&solution, k)?);
        }
        set(&mut solution, i, sum / entry(lower, i, i)?)?;
    }
    Ok(solution)
}

/// Solves A x = b given the Cholesky factor of A.
///
/// # Errors
///
/// As [`solve_lower`] and [`solve_lower_transposed`].
///
/// ```
/// use motes::search::linear_algebra::{cholesky, solve_cholesky};
/// let factor = cholesky(&[vec![4.0, 2.0], vec![2.0, 3.0]])?;
/// let x = solve_cholesky(&factor, &[6.0, 5.0])?;
/// assert!((x[0] - 1.0).abs() < 1e-12 && (x[1] - 1.0).abs() < 1e-12);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn solve_cholesky(lower: &[Vec<f64>], b: &[f64]) -> Result<Vec<f64>> {
    solve_lower_transposed(lower, &solve_lower(lower, b)?)
}

/// The log determinant of A given its Cholesky factor: twice the sum of the logarithms of the diagonal of L.
///
/// # Errors
///
/// [`Error::Range`] when the factor is not square.
///
/// ```
/// use motes::search::linear_algebra::{cholesky, log_determinant};
/// let factor = cholesky(&[vec![4.0, 2.0], vec![2.0, 3.0]])?;
/// assert!((log_determinant(&factor)? - motes::math::log(8.0)).abs() < 1e-12);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn log_determinant(lower: &[Vec<f64>]) -> Result<f64> {
    let mut sum = 0.0;
    for (i, row) in lower.iter().enumerate() {
        sum += math::log(at(row, i)?);
    }
    Ok(2.0 * sum)
}

/// The eigenvalues of a symmetric matrix in ascending order and the matching unit eigenvectors.
#[derive(Debug, Clone, PartialEq)]
pub struct SymmetricEigen {
    /// The eigenvalues, ascending; ties keep the order in which the iteration produced them.
    pub values: Vec<f64>,
    /// `vectors[k]` is the eigenvector of `values[k]`, with its component of largest magnitude positive (the first such on a tie), so the result does not depend on rotation order.
    pub vectors: Matrix,
}

/// The sum of squares of the entries off the diagonal.
fn off_diagonal_squares(matrix: &[Vec<f64>]) -> f64 {
    let mut sum = 0.0;
    for (i, row) in matrix.iter().enumerate() {
        for (j, value) in row.iter().enumerate() {
            if i != j {
                sum += times(*value, *value);
            }
        }
    }
    sum
}

/// Rotates the pair of positions `p` and `q` of a row by the angle with this cosine and sine.
fn rotate_pair(row: &mut [f64], p: usize, q: usize, cosine: f64, sine: f64) -> Result<()> {
    let first = at(row, p)?;
    let second = at(row, q)?;
    set(row, p, times(cosine, first) - times(sine, second))?;
    set(row, q, times(sine, first) + times(cosine, second))
}

/// Applies one Jacobi rotation that zeroes the entry (p, q) of the working matrix and accumulates it into the eigenvector matrix, whose columns are the vectors so far. `p` is less than `q`.
fn rotate(work: &mut [Vec<f64>], vectors: &mut [Vec<f64>], p: usize, q: usize) -> Result<()> {
    let apq = entry(work, p, q)?;
    if apq == 0.0 {
        return Ok(());
    }
    let app = entry(work, p, p)?;
    let aqq = entry(work, q, q)?;
    let theta = (aqq - app) / (2.0 * apq);
    let tangent = (if theta < 0.0 { -1.0 } else { 1.0 }) / (theta.abs() + math::hypot(theta, 1.0));
    let cosine = 1.0 / (times(tangent, tangent) + 1.0).sqrt();
    let sine = tangent * cosine;
    for row in work.iter_mut() {
        rotate_pair(row, p, q, cosine, sine)?;
    }
    let (head, tail) = work.split_at_mut(q);
    let row_p = head.get_mut(p).ok_or_else(|| outside(p, q))?;
    let row_q = tail.first_mut().ok_or_else(|| outside(q, p))?;
    for (a, b) in row_p.iter_mut().zip(row_q.iter_mut()) {
        let (apk, aqk) = (*a, *b);
        *a = times(cosine, apk) - times(sine, aqk);
        *b = times(sine, apk) + times(cosine, aqk);
    }
    set(row_p, q, 0.0)?;
    set(row_q, p, 0.0)?;
    for row in vectors.iter_mut() {
        rotate_pair(row, p, q, cosine, sine)?;
    }
    Ok(())
}

/// The vector, negated when needed so that its component of largest magnitude is positive.
fn signed(vector: &[f64]) -> Vec<f64> {
    let mut pivot = 0.0_f64;
    for value in vector {
        if value.abs() > pivot.abs() {
            pivot = *value;
        }
    }
    if pivot < 0.0 { vector.iter().map(|value| -value).collect() } else { vector.to_vec() }
}

/// The eigendecomposition of a symmetric matrix by the cyclic Jacobi method.
///
/// Sweeps visit the pairs (0, 1), (0, 2), ..., (0, n-1), (1, 2), ... in that fixed order and rotate each to zero its entry, until the Frobenius norm of the off-diagonal part is at most 1e-15 times that of the whole matrix, tested before every sweep. It uses plain arithmetic in a fixed order, so the result is identical on every platform. Returns the eigenvalues ascending (ties keep the order in which the iteration produced them) and their unit eigenvectors, each signed so that its component of largest magnitude is positive.
///
/// # Errors
///
/// [`Error::Range`] when the matrix is not square, finite and symmetric, or the iteration does not converge within sixty sweeps.
///
/// ```
/// use motes::search::linear_algebra::symmetric_eigen;
/// let eigen = symmetric_eigen(&[vec![2.0, 0.0], vec![0.0, 1.0]])?;
/// assert_eq!(eigen.values, [1.0, 2.0]);
/// assert_eq!(eigen.vectors, [vec![0.0, 1.0], vec![1.0, 0.0]]);
/// # Ok::<(), motes::Error>(())
/// ```
pub fn symmetric_eigen(matrix: &[Vec<f64>]) -> Result<SymmetricEigen> {
    let size = check_symmetric(matrix)?;
    let mut work: Matrix = matrix.to_vec();
    let mut rotations = identity(size);
    let mut diagonal_squares = 0.0;
    for i in 0..size {
        let diagonal = entry(&work, i, i)?;
        diagonal_squares += times(diagonal, diagonal);
    }
    let total_squares = off_diagonal_squares(&work) + diagonal_squares;
    let limit = JACOBI_RELATIVE_TOLERANCE * JACOBI_RELATIVE_TOLERANCE * total_squares;
    let mut sweep = 0;
    // A NaN norm ends the loop, as the reference's `while (norm > limit)` does.
    while off_diagonal_squares(&work).partial_cmp(&limit) == Some(Ordering::Greater) {
        if sweep >= JACOBI_MAX_SWEEPS {
            return Err(Error::Range("the Jacobi iteration did not converge".to_owned()));
        }
        for p in 0..size.saturating_sub(1) {
            for q in (p + 1)..size {
                rotate(&mut work, &mut rotations, p, q)?;
            }
        }
        sweep += 1;
    }
    let diagonal: Vec<f64> = (0..size).map(|i| entry(&work, i, i)).collect::<Result<Vec<f64>>>()?;
    let mut keyed: Vec<(usize, f64)> = diagonal.iter().copied().enumerate().collect();
    // The comparator is the difference of the two eigenvalues, then the index, as the reference's `a - b || i - j`: a difference that is zero or NaN falls through to the index.
    keyed.sort_by(|(a, x), (b, y)| match (x - y).partial_cmp(&0.0) {
        Some(Ordering::Equal) | None => a.cmp(b),
        Some(ordering) => ordering,
    });
    let order: Vec<usize> = keyed.into_iter().map(|(index, _)| index).collect();
    let columns = transpose(&rotations)?;
    let mut values = Vec::with_capacity(size);
    let mut vectors = Vec::with_capacity(size);
    for index in order {
        values.push(at(&diagonal, index)?);
        vectors.push(signed(columns.get(index).ok_or_else(|| outside(index, size))?));
    }
    Ok(SymmetricEigen { values, vectors })
}
