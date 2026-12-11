import { hypot, log } from "../core/math.ts";
import { at } from "./internal.ts";

/** A dense matrix as an array of rows. */
export type Matrix = number[][];

/** The relative size of the first diagonal jitter {@link choleskyWithJitter} tries, as a fraction of the mean diagonal entry. */
const INITIAL_JITTER = 1e-10;
/** The factor by which the jitter grows after each failed factorisation. */
const JITTER_GROWTH = 10;
/** How many jittered factorisations are tried before giving up. */
const MAX_JITTER_ATTEMPTS = 9;
/** The Jacobi iteration stops when the Frobenius norm of the off-diagonal part is at most this fraction of the Frobenius norm of the matrix. */
const JACOBI_RELATIVE_TOLERANCE = 1e-15;
/** The most sweeps a Jacobi iteration may take; cyclic Jacobi converges quadratically, so reaching this means the input was not a finite symmetric matrix. */
const JACOBI_MAX_SWEEPS = 60;
/** A symmetric input may differ from its transpose by at most this fraction of its largest entry. */
const SYMMETRY_TOLERANCE = 1e-9;

/**
 * Reads an entry of a matrix.
 * @param matrix - The matrix.
 * @param row - A row index.
 * @param column - A column index.
 * @returns The entry.
 * @throws RangeError when the position is outside the matrix.
 */
export function entry(matrix: readonly (readonly number[])[], row: number, column: number): number {
  return at(at(matrix, row), column);
}

/**
 * The identity matrix.
 * @param size - The number of rows and columns.
 * @returns A new matrix.
 */
export function identity(size: number): Matrix {
  return Array.from({ length: size }, (_, i) =>
    Array.from({ length: size }, (_unused, j) => (i === j ? 1 : 0)),
  );
}

/**
 * A copy of a matrix.
 * @param matrix - The matrix.
 * @returns A new matrix with the same entries.
 */
export function copyMatrix(matrix: readonly (readonly number[])[]): Matrix {
  return matrix.map((row) => [...row]);
}

/**
 * The transpose of a matrix.
 * @param matrix - A rectangular matrix with at least one row.
 * @returns A new matrix.
 */
export function transpose(matrix: readonly (readonly number[])[]): Matrix {
  return Array.from({ length: at(matrix, 0).length }, (_, j) =>
    matrix.map((_row, i) => entry(matrix, i, j)),
  );
}

/**
 * The dot product of two vectors, summed from the first element to the last.
 * @param a - A vector.
 * @param b - A vector of the same length.
 * @returns The sum of the products of corresponding elements.
 * @throws RangeError when the lengths differ.
 */
export function dot(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) {
    throw new RangeError("vectors must have the same length");
  }
  let sum = 0;
  for (const [i, value] of a.entries()) {
    sum += value * at(b, i);
  }

  return sum;
}

/**
 * The product of a matrix and a vector.
 * @param matrix - A matrix whose rows have the vector's length.
 * @param vector - A vector.
 * @returns The vector of row dot products.
 */
export function matVec(
  matrix: readonly (readonly number[])[],
  vector: readonly number[],
): number[] {
  return matrix.map((row) => dot(row, vector));
}

/**
 * The product of two matrices.
 * @param left - A matrix of r rows and k columns.
 * @param right - A matrix of k rows.
 * @returns A new matrix of r rows.
 */
export function matMul(
  left: readonly (readonly number[])[],
  right: readonly (readonly number[])[],
): Matrix {
  const columns = transpose(right);

  return left.map((row) => columns.map((column) => dot(row, column)));
}

/**
 * Checks that a matrix is square and symmetric.
 * @param matrix - The matrix.
 * @returns The number of rows.
 * @throws RangeError when the matrix is empty, not square, not finite or not symmetric to within a relative tolerance.
 */
function checkSymmetric(matrix: readonly (readonly number[])[]): number {
  const size = matrix.length;
  if (size === 0 || matrix.some((row) => row.length !== size)) {
    throw new RangeError("a symmetric matrix must be square and non-empty");
  }
  const largest = Math.max(...matrix.flatMap((row) => row.map(Math.abs)));
  if (!Number.isFinite(largest)) {
    throw new RangeError("a symmetric matrix must be finite");
  }
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < i; j++) {
      if (Math.abs(entry(matrix, i, j) - entry(matrix, j, i)) > SYMMETRY_TOLERANCE * largest) {
        throw new RangeError("the matrix is not symmetric");
      }
    }
  }

  return size;
}

/**
 * The Cholesky factorisation A = L L^T of a symmetric positive definite matrix, reading only the lower triangle.
 * @param matrix - A symmetric positive definite matrix.
 * @returns The lower triangular factor L, with a positive diagonal.
 * @throws RangeError when the matrix is not square or a pivot is not positive, that is when it is not positive definite.
 */
export function cholesky(matrix: readonly (readonly number[])[]): Matrix {
  const size = matrix.length;
  if (size === 0 || matrix.some((row) => row.length !== size)) {
    throw new RangeError("a Cholesky factorisation needs a square, non-empty matrix");
  }
  const factor: Matrix = Array.from({ length: size }, () => Array.from({ length: size }, () => 0));
  for (let i = 0; i < size; i++) {
    const rowI = at(factor, i);
    for (let j = 0; j <= i; j++) {
      let sum = entry(matrix, i, j);
      const rowJ = at(factor, j);
      for (let k = 0; k < j; k++) {
        sum -= at(rowI, k) * at(rowJ, k);
      }
      if (i === j) {
        if (!(sum > 0)) {
          throw new RangeError("the matrix is not positive definite");
        }
        rowI[j] = Math.sqrt(sum);
      } else {
        rowI[j] = sum / at(rowJ, j);
      }
    }
  }

  return factor;
}

/** A Cholesky factor and the diagonal jitter that was added to obtain it. */
export interface JitteredCholesky {
  readonly factor: Matrix;
  /** The amount added to every diagonal entry; zero when the matrix factorised as given. */
  readonly jitter: number;
}

/**
 * The Cholesky factorisation of a symmetric matrix that is positive definite in exact arithmetic but may have lost definiteness to rounding, as a kernel matrix does. When the plain factorisation fails, a diagonal jitter is added: first 1e-10 times the mean diagonal entry, then ten times more after each failure, for nine attempts, the last at 1e-2 times the mean diagonal. The jitter used is returned so a caller can see that the matrix was altered.
 * @param matrix - A symmetric matrix with a positive mean diagonal.
 * @returns The factor of the matrix plus the smallest jitter that made it positive definite.
 * @throws RangeError when no attempt succeeds, which means the matrix is not nearly positive semidefinite.
 */
export function choleskyWithJitter(matrix: readonly (readonly number[])[]): JitteredCholesky {
  const size = checkSymmetric(matrix);
  try {
    return { factor: cholesky(matrix), jitter: 0 };
  } catch {
    // The plain factorisation failed; fall through to the jittered attempts.
  }
  let diagonalSum = 0;
  for (let i = 0; i < size; i++) {
    diagonalSum += entry(matrix, i, i);
  }
  let jitter = (INITIAL_JITTER * diagonalSum) / size;
  for (let attempt = 0; attempt < MAX_JITTER_ATTEMPTS; attempt++) {
    const shifted = matrix.map((row, i) =>
      row.map((value, j) => (i === j ? value + jitter : value)),
    );
    try {
      return { factor: cholesky(shifted), jitter };
    } catch {
      jitter *= JITTER_GROWTH;
    }
  }
  throw new RangeError("the matrix is not positive semidefinite, even with jitter");
}

/**
 * Solves L y = b by forward substitution.
 * @param lower - A lower triangular matrix with a non-zero diagonal.
 * @param b - The right-hand side.
 * @returns y.
 */
export function solveLower(lower: readonly (readonly number[])[], b: readonly number[]): number[] {
  const solution: number[] = [];
  for (const [i, row] of lower.entries()) {
    let sum = at(b, i);
    for (let k = 0; k < i; k++) {
      sum -= at(row, k) * at(solution, k);
    }
    solution.push(sum / at(row, i));
  }

  return solution;
}

/**
 * Solves L^T x = y by back substitution, reading only the lower triangle of L.
 * @param lower - A lower triangular matrix with a non-zero diagonal.
 * @param y - The right-hand side.
 * @returns x.
 */
export function solveLowerTransposed(
  lower: readonly (readonly number[])[],
  y: readonly number[],
): number[] {
  const size = lower.length;
  const solution: number[] = Array.from({ length: size }, () => 0);
  for (let i = size - 1; i >= 0; i--) {
    let sum = at(y, i);
    for (let k = i + 1; k < size; k++) {
      sum -= entry(lower, k, i) * at(solution, k);
    }
    solution[i] = sum / entry(lower, i, i);
  }

  return solution;
}

/**
 * Solves A x = b given the Cholesky factor of A.
 * @param lower - The factor L of A = L L^T.
 * @param b - The right-hand side.
 * @returns x.
 */
export function solveCholesky(
  lower: readonly (readonly number[])[],
  b: readonly number[],
): number[] {
  return solveLowerTransposed(lower, solveLower(lower, b));
}

/**
 * The log determinant of A given its Cholesky factor, twice the sum of the logarithms of the diagonal of L.
 * @param lower - The factor L of A = L L^T.
 * @returns log det A.
 */
export function logDeterminant(lower: readonly (readonly number[])[]): number {
  let sum = 0;
  for (const [i, row] of lower.entries()) {
    sum += log(at(row, i));
  }

  return 2 * sum;
}

/** The eigenvalues of a symmetric matrix in ascending order and the matching unit eigenvectors. */
export interface SymmetricEigen {
  readonly values: readonly number[];
  /** `vectors[k]` is the eigenvector of `values[k]`, with its component of largest magnitude positive (the first such on a tie), so the result does not depend on rotation order. */
  readonly vectors: readonly (readonly number[])[];
}

/** The sum of squares of the entries off the diagonal. */
function offDiagonalSquares(matrix: readonly (readonly number[])[]): number {
  let sum = 0;
  for (const [i, row] of matrix.entries()) {
    for (const [j, value] of row.entries()) {
      if (i !== j) {
        sum += value * value;
      }
    }
  }

  return sum;
}

/**
 * Applies one Jacobi rotation that zeroes the entry (p, q) of the working matrix and accumulates it into the eigenvector matrix, whose columns are the vectors so far.
 * @param work - The symmetric working matrix, updated in place.
 * @param vectors - The accumulated rotations, updated in place.
 * @param p - The row of the entry to zero.
 * @param q - The column of the entry to zero, greater than `p`.
 */
function rotate(work: Matrix, vectors: Matrix, p: number, q: number): void {
  const apq = entry(work, p, q);
  if (apq === 0) {
    return;
  }
  const app = entry(work, p, p);
  const aqq = entry(work, q, q);
  const theta = (aqq - app) / (2 * apq);
  const tangent = (theta < 0 ? -1 : 1) / (Math.abs(theta) + hypot(theta, 1));
  const cosine = 1 / Math.sqrt(tangent * tangent + 1);
  const sine = tangent * cosine;
  for (let k = 0; k < work.length; k++) {
    const rowK = at(work, k);
    const akp = at(rowK, p);
    const akq = at(rowK, q);
    rowK[p] = cosine * akp - sine * akq;
    rowK[q] = sine * akp + cosine * akq;
  }
  const rowP = at(work, p);
  const rowQ = at(work, q);
  for (let k = 0; k < work.length; k++) {
    const apk = at(rowP, k);
    const aqk = at(rowQ, k);
    rowP[k] = cosine * apk - sine * aqk;
    rowQ[k] = sine * apk + cosine * aqk;
  }
  rowP[q] = 0;
  rowQ[p] = 0;
  for (const row of vectors) {
    const vp = at(row, p);
    const vq = at(row, q);
    row[p] = cosine * vp - sine * vq;
    row[q] = sine * vp + cosine * vq;
  }
}

/**
 * The eigendecomposition of a symmetric matrix by the cyclic Jacobi method: sweeps visit the pairs (0, 1), (0, 2), ..., (0, n-1), (1, 2), ... in that fixed order and rotate each to zero its entry, until the Frobenius norm of the off-diagonal part is at most 1e-15 times that of the whole matrix, tested before every sweep. It uses plain arithmetic in a fixed order, so the result is identical in every engine.
 * @param matrix - A finite symmetric matrix.
 * @returns The eigenvalues ascending (ties keep the order in which the iteration produced them) and their unit eigenvectors, each signed so that its component of largest magnitude is positive.
 * @throws RangeError when the matrix is not square, finite and symmetric, or the iteration does not converge within sixty sweeps.
 */
export function symmetricEigen(matrix: readonly (readonly number[])[]): SymmetricEigen {
  const size = checkSymmetric(matrix);
  const work = copyMatrix(matrix);
  const rotations = identity(size);
  const totalSquares =
    offDiagonalSquares(work) + work.reduce((s, row, i) => s + entry(work, i, i) * at(row, i), 0);
  const limit = JACOBI_RELATIVE_TOLERANCE * JACOBI_RELATIVE_TOLERANCE * totalSquares;
  for (let sweep = 0; offDiagonalSquares(work) > limit; sweep++) {
    if (sweep >= JACOBI_MAX_SWEEPS) {
      throw new RangeError("the Jacobi iteration did not converge");
    }
    for (let p = 0; p < size - 1; p++) {
      for (let q = p + 1; q < size; q++) {
        rotate(work, rotations, p, q);
      }
    }
  }
  const order = Array.from({ length: size }, (_, i) => i).toSorted(
    (a, b) => entry(work, a, a) - entry(work, b, b) || a - b,
  );
  const columns = transpose(rotations);

  return {
    values: order.map((i) => entry(work, i, i)),
    vectors: order.map((i) => signed(at(columns, i))),
  };
}

/** The vector, negated when needed so that its component of largest magnitude is positive. */
function signed(vector: readonly number[]): number[] {
  let pivot = 0;
  for (const [i, value] of vector.entries()) {
    if (Math.abs(value) > Math.abs(at(vector, pivot))) {
      pivot = i;
    }
  }

  return at(vector, pivot) < 0 ? vector.map((value) => -value) : [...vector];
}
