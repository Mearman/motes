import { describe, expect, it } from "vitest";
import { createRng } from "../src/core/rng.ts";
import { at } from "../src/search/internal.ts";
import {
  cholesky,
  choleskyWithJitter,
  dot,
  entry,
  identity,
  logDeterminant,
  matMul,
  matVec,
  solveCholesky,
  solveLower,
  solveLowerTransposed,
  symmetricEigen,
  transpose,
} from "../src/search/linear-algebra.ts";
import type { Matrix } from "../src/search/linear-algebra.ts";

/** Decimal places of agreement for hand-checked exact results. */
const EXACT_PRECISION = 12;
/** Largest residual allowed for a solve or an eigenpair on a matrix of modest condition. */
const RESIDUAL_LIMIT = 1e-10;
/** The sizes of the random symmetric matrices the eigendecomposition is checked on. */
const RANDOM_SIZES = [2, 3, 5, 8];
/** Random matrices per size. */
const MATRICES_PER_SIZE = 8;

function randomSymmetric(size: number, seed: number): Matrix {
  const rng = createRng(seed);
  const matrix = Array.from({ length: size }, () => Array.from({ length: size }, () => 0));
  for (let i = 0; i < size; i++) {
    for (let j = 0; j <= i; j++) {
      const value = rng.nextFloat() * 4 - 2;
      at(matrix, i)[j] = value;
      at(matrix, j)[i] = value;
    }
  }

  return matrix;
}

/** A symmetric positive definite matrix B B^T plus the identity. */
function randomPositiveDefinite(size: number, seed: number): Matrix {
  const rng = createRng(seed);
  const factor = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => rng.nextFloat() * 2 - 1),
  );
  const product = matMul(factor, transpose(factor));

  return product.map((row, i) => row.map((value, j) => value + (i === j ? 1 : 0)));
}

describe("vector and matrix helpers", () => {
  it("multiplies and transposes small matrices by hand", () => {
    expect(
      matMul(
        [
          [1, 2],
          [3, 4],
        ],
        [
          [5, 6],
          [7, 8],
        ],
      ),
    ).toEqual([
      [19, 22],
      [43, 50],
    ]);
    expect(
      matVec(
        [
          [1, 2],
          [3, 4],
        ],
        [1, -1],
      ),
    ).toEqual([-1, -1]);
    expect(
      transpose([
        [1, 2, 3],
        [4, 5, 6],
      ]),
    ).toEqual([
      [1, 4],
      [2, 5],
      [3, 6],
    ]);
    expect(dot([1, 2, 3], [4, -5, 6])).toBe(12);
    expect(identity(3)).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expect(
      entry(
        [
          [1, 2],
          [3, 4],
        ],
        1,
        0,
      ),
    ).toBe(3);
    expect(() => dot([1], [1, 2])).toThrow(RangeError);
    expect(() => entry([[1]], 1, 0)).toThrow(RangeError);
  });
});

describe("Cholesky factorisation", () => {
  it("factorises [[4, 2], [2, 3]] to [[2, 0], [1, sqrt 2]], whose log determinant is log 8", () => {
    const factor = cholesky([
      [4, 2],
      [2, 3],
    ]);
    expect(entry(factor, 0, 0)).toBe(2);
    expect(entry(factor, 1, 0)).toBe(1);
    expect(entry(factor, 0, 1)).toBe(0);
    expect(entry(factor, 1, 1)).toBeCloseTo(Math.SQRT2, EXACT_PRECISION);
    expect(logDeterminant(factor)).toBeCloseTo(Math.log(8), EXACT_PRECISION);
  });

  it("solves a 3 by 3 system whose answer is known", () => {
    const a = [
      [4, 12, -16],
      [12, 37, -43],
      [-16, -43, 98],
    ];
    const factor = cholesky(a);
    expect(factor).toEqual([
      [2, 0, 0],
      [6, 1, 0],
      [-8, 5, 3],
    ]);
    const x = solveCholesky(factor, matVec(a, [1, 2, 3]));
    x.forEach((value, i) => {
      expect(value).toBeCloseTo(i + 1, EXACT_PRECISION);
    });
    expect(solveLower(factor, [2, 7, 0])).toEqual([1, 1, 1]);
    expect(
      solveLowerTransposed(
        [
          [2, 0],
          [1, 1],
        ],
        [3, 1],
      ),
    ).toEqual([1, 1]);
  });

  it("leaves A x = b with a tiny residual on random positive definite matrices", () => {
    const failures: string[] = [];
    for (const size of RANDOM_SIZES) {
      for (let seed = 1; seed <= MATRICES_PER_SIZE; seed++) {
        const a = randomPositiveDefinite(size, seed);
        const b = Array.from({ length: size }, (_, i) => i - 1.5);
        const x = solveCholesky(cholesky(a), b);
        const residual = Math.max(...matVec(a, x).map((value, i) => Math.abs(value - (b[i] ?? 0))));
        if (!(residual < RESIDUAL_LIMIT)) {
          failures.push(`size ${String(size)} seed ${String(seed)}: ${String(residual)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("rejects an indefinite matrix, a non-square one and an asymmetric one passed to the jittered form", () => {
    expect(() =>
      cholesky([
        [1, 2],
        [2, 1],
      ]),
    ).toThrow(RangeError);
    expect(() =>
      cholesky([
        [1, 2, 3],
        [2, 1, 0],
      ]),
    ).toThrow(RangeError);
    expect(() =>
      choleskyWithJitter([
        [1, 2],
        [3, 1],
      ]),
    ).toThrow(RangeError);
    expect(() =>
      choleskyWithJitter([
        [1, 2],
        [2, 1],
      ]),
    ).toThrow(RangeError);
  });

  it("adds no jitter to a definite matrix and a small one to a singular matrix", () => {
    expect(
      choleskyWithJitter([
        [4, 2],
        [2, 3],
      ]).jitter,
    ).toBe(0);
    const singular = choleskyWithJitter([
      [1, 1],
      [1, 1],
    ]);
    expect(singular.jitter).toBeGreaterThan(0);
    expect(singular.jitter).toBeLessThan(1e-6);
    const rebuilt = matMul(singular.factor, transpose(singular.factor));
    expect(entry(rebuilt, 0, 0)).toBeCloseTo(1 + singular.jitter, EXACT_PRECISION);
    expect(entry(rebuilt, 0, 1)).toBeCloseTo(1, EXACT_PRECISION);
  });
});

describe("the Jacobi eigendecomposition", () => {
  it("orders a diagonal matrix's eigenvalues and keeps its axes", () => {
    const { values, vectors } = symmetricEigen([
      [2, 0],
      [0, 1],
    ]);
    expect(values).toEqual([1, 2]);
    expect(vectors).toEqual([
      [0, 1],
      [1, 0],
    ]);
  });

  it("finds 1 and 3 with the diagonal directions for [[2, 1], [1, 2]]", () => {
    const { values, vectors } = symmetricEigen([
      [2, 1],
      [1, 2],
    ]);
    expect(values[0]).toBeCloseTo(1, EXACT_PRECISION);
    expect(values[1]).toBeCloseTo(3, EXACT_PRECISION);
    expect(entry(vectors, 0, 0)).toBeCloseTo(Math.SQRT1_2, EXACT_PRECISION);
    expect(entry(vectors, 0, 1)).toBeCloseTo(-Math.SQRT1_2, EXACT_PRECISION);
    expect(entry(vectors, 1, 0)).toBeCloseTo(Math.SQRT1_2, EXACT_PRECISION);
    expect(entry(vectors, 1, 1)).toBeCloseTo(Math.SQRT1_2, EXACT_PRECISION);
  });

  it("finds 2 - sqrt 2, 2 and 2 + sqrt 2 for the second-difference matrix", () => {
    const { values } = symmetricEigen([
      [2, -1, 0],
      [-1, 2, -1],
      [0, -1, 2],
    ]);
    expect(values[0]).toBeCloseTo(2 - Math.SQRT2, EXACT_PRECISION);
    expect(values[1]).toBeCloseTo(2, EXACT_PRECISION);
    expect(values[2]).toBeCloseTo(2 + Math.SQRT2, EXACT_PRECISION);
  });

  it("satisfies A v = lambda v, orthonormality and the trace on random symmetric matrices", () => {
    const failures: string[] = [];
    for (const size of RANDOM_SIZES) {
      for (let seed = 1; seed <= MATRICES_PER_SIZE; seed++) {
        const a = randomSymmetric(size, seed);
        const { values, vectors } = symmetricEigen(a);
        let worst = 0;
        for (const [k, vector] of vectors.entries()) {
          const image = matVec(a, vector);
          for (const [i, component] of image.entries()) {
            worst = Math.max(worst, Math.abs(component - (values[k] ?? 0) * (vector[i] ?? 0)));
          }
          for (const [l, other] of vectors.entries()) {
            worst = Math.max(worst, Math.abs(dot(vector, other) - (k === l ? 1 : 0)));
          }
        }
        const trace = a.reduce((sum, row, i) => sum + (row[i] ?? 0), 0);
        worst = Math.max(worst, Math.abs(values.reduce((s, v) => s + v, 0) - trace));
        const ascending = values.every((value, i) => i === 0 || value >= (values[i - 1] ?? 0));
        if (!(worst < RESIDUAL_LIMIT) || !ascending) {
          failures.push(`size ${String(size)} seed ${String(seed)}: ${String(worst)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("is repeatable and rejects matrices that are not symmetric, square or finite", () => {
    const a = randomSymmetric(5, 3);
    expect(JSON.stringify(symmetricEigen(a))).toBe(JSON.stringify(symmetricEigen(a)));
    expect(() =>
      symmetricEigen([
        [1, 2],
        [0, 1],
      ]),
    ).toThrow(RangeError);
    expect(() =>
      symmetricEigen([
        [1, 2, 3],
        [2, 1, 0],
      ]),
    ).toThrow(RangeError);
    expect(() => symmetricEigen([[Number.NaN]])).toThrow(RangeError);
    expect(() => symmetricEigen([])).toThrow(RangeError);
  });
});
