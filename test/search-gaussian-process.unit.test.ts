import path from "node:path";
import { describe, expect, it } from "vitest";
import { createRng } from "../src/core/rng.ts";
import * as original from "../src/search/gaussian-process.ts";
import { isRecord } from "../src/search/internal.ts";
import { gaussian } from "../src/search/variation.ts";
import { loadMutant } from "./support/mutate.ts";
import type { Mutation } from "./support/mutate.ts";

type Module = typeof original;

const NOISELESS = 1e-10;
/** The standard deviation of the noise added to the smooth function in the noise-estimation check. */
const NOISE_SPREAD = 0.5;
const SMOOTH_POINTS = [0, 0.15, 0.4, 0.55, 0.8, 1].map((x) => [x]);
const smooth = (x: number): number => Math.sin(6 * x);
/** The 0.975 and 0.025 quantile cumulative values and some tail values of the standard normal, from published tables to the digits shown. */
const CDF_VALUES: readonly (readonly [number, number])[] = [
  [0, 0.5],
  [1.96, 0.9750021048517795],
  [-1.96, 0.024997895148220435],
  [3, 0.9986501019683699],
  [2.8, 0.9974448696695],
  [2.9, 0.9981341867],
  [-5, 2.866515718791939e-7],
  [-8, 6.220960574271784e-16],
];

/** Every behaviour of the Gaussian process module that a test pins down, as a list of failed expectations (empty when the module is right). */
function failures(module: Module): string[] {
  const found: string[] = [];
  const check = (name: string, ok: boolean): void => {
    if (!ok) {
      found.push(name);
    }
  };
  const close = (a: number, b: number, tolerance: number): boolean =>
    Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b));
  const unit = { lengthScales: [1], signalVariance: 1, noiseVariance: 0 };

  check(
    "the kernel equals the signal variance at zero distance",
    module.matern52([0], [0], { ...unit, signalVariance: 2 }) === 2,
  );
  const radius = Math.sqrt(5);
  check(
    "the Matern 5/2 value at distance one",
    close(module.matern52([0], [1], unit), (1 + radius + 5 / 3) * Math.exp(-radius), 1e-12),
  );
  const ard = { lengthScales: [1, 100], signalVariance: 1, noiseVariance: 0 };
  check(
    "a long length scale makes a dimension nearly irrelevant",
    module.matern52([0, 0], [0, 1], ard) > 0.999,
  );
  check(
    "a unit length scale keeps a dimension relevant",
    close(module.matern52([0, 0], [1, 0], ard), module.matern52([0], [1], unit), 1e-12),
  );

  const targets = SMOOTH_POINTS.map((point) => smooth(point[0] ?? 0));
  const exact = module.fitGaussianProcess(SMOOTH_POINTS, targets, {
    lengthScales: [0.3],
    signalVariance: 1,
    noiseVariance: NOISELESS,
  });
  const atData = SMOOTH_POINTS.map((point) => exact.predict(point));
  check(
    "the noiseless posterior mean interpolates the observations",
    atData.every((p, i) => close(p.mean, targets[i] ?? 0, 1e-5)),
  );
  check(
    "the noiseless posterior variance vanishes at the observations",
    atData.every((p) => p.variance < 1e-6),
  );
  check(
    "the posterior variance is larger between observations",
    exact.predict([0.275]).variance > 1e-3,
  );
  check(
    "far from the data the posterior reverts to the prior",
    close(exact.predict([50]).variance, 1, 1e-6) && Math.abs(exact.predict([50]).mean) < 1e-6,
  );
  const noisy = module.fitGaussianProcess(SMOOTH_POINTS, targets, {
    lengthScales: [0.3],
    signalVariance: 1,
    noiseVariance: 0.5,
  });
  check(
    "observation noise stops the posterior mean interpolating",
    Math.abs(noisy.predict([0.4]).mean - smooth(0.4)) > 0.05,
  );
  check(
    "observation noise leaves variance at the observations",
    noisy.predict([0.4]).variance > 0.05,
  );
  const single = module.fitGaussianProcess([[0.5]], [1], {
    lengthScales: [1],
    signalVariance: 2,
    noiseVariance: 1,
  });
  check(
    "the log marginal likelihood of one observation",
    close(single.logMarginalLikelihood, -(1 / 3 + Math.log(3) + Math.log(2 * Math.PI)) / 2, 1e-12),
  );

  const rng = createRng(5);
  const cloud = Array.from({ length: 40 }, () => [rng.nextFloat(), rng.nextFloat()]);
  const relevantOnly = cloud.map((point) => Math.sin(6 * (point[0] ?? 0)));
  const fitted = module.fitHyperparameters(cloud, relevantOnly);
  check(
    "an irrelevant input gets a much longer length scale",
    (fitted.lengthScales[1] ?? 0) > 3 * (fitted.lengthScales[0] ?? 1),
  );
  check("smooth noiseless data gets a small noise variance", fitted.noiseVariance < 1e-3);
  const noiseRng = createRng(6);
  const corrupted = relevantOnly.map((value) => value + NOISE_SPREAD * gaussian(noiseRng));
  const centre = corrupted.reduce((sum, value) => sum + value, 0) / corrupted.length;
  const spread = Math.sqrt(
    corrupted.reduce((sum, value) => sum + (value - centre) * (value - centre), 0) /
      corrupted.length,
  );
  const unpredictable = module.fitHyperparameters(
    cloud,
    corrupted.map((value) => (value - centre) / spread),
  );
  check("data with added noise gets a large noise variance", unpredictable.noiseVariance > 0.1);

  check("the density at zero", close(module.normalPdf(0), 1 / Math.sqrt(2 * Math.PI), 1e-12));
  for (const [z, expected] of CDF_VALUES) {
    check(
      `the normal cdf at ${String(z)}`,
      Math.abs(module.normalCdf(z) - expected) <= 1e-9 * Math.abs(expected),
    );
  }
  check(
    "improvement at the best value with unit variance is the density at zero",
    close(
      module.expectedImprovement({ mean: 0, variance: 1 }, 0),
      1 / Math.sqrt(2 * Math.PI),
      1e-12,
    ),
  );
  check(
    "improvement far below the best is about the gap",
    close(module.expectedImprovement({ mean: -10, variance: 1 }, 0), 10, 1e-9),
  );
  check(
    "improvement far above the best is about zero",
    module.expectedImprovement({ mean: 10, variance: 1 }, 0) < 1e-20,
  );
  check(
    "improvement without variance is the gap or zero",
    module.expectedImprovement({ mean: -2, variance: 0 }, 1) === 3 &&
      module.expectedImprovement({ mean: 2, variance: 0 }, 1) === 0,
  );
  check(
    "more variance means more improvement at the same mean",
    module.expectedImprovement({ mean: 1, variance: 4 }, 0) >
      module.expectedImprovement({ mean: 1, variance: 1 }, 0),
  );

  return found;
}

describe("the Gaussian process", () => {
  it("meets every pinned behaviour", () => {
    expect(failures(original)).toEqual([]);
  });

  it("rejects mismatched data and falls back to jitter for a duplicated input", () => {
    const hyper = { lengthScales: [0.3], signalVariance: 1, noiseVariance: 0 };
    expect(() => original.fitGaussianProcess([[0]], [1, 2], hyper)).toThrow(RangeError);
    expect(() => original.fitGaussianProcess([], [], hyper)).toThrow(RangeError);
    const duplicated = original.fitGaussianProcess([[0.2], [0.2]], [1, 1], hyper);
    expect(duplicated.jitter).toBeGreaterThan(0);
  });

  it("keeps every fitted hyperparameter within its bounds", () => {
    const rng = createRng(2);
    const points = Array.from({ length: 12 }, () => [rng.nextFloat()]);
    const fitted = original.fitHyperparameters(
      points,
      points.map(() => gaussian(rng)),
    );
    const [shortest, longest] = original.HYPERPARAMETER_BOUNDS.lengthScale;
    expect(
      fitted.lengthScales.every((value) => value >= shortest - 1e-12 && value <= longest + 1e-12),
    ).toBe(true);
    expect(fitted.noiseVariance).toBeLessThanOrEqual(
      original.HYPERPARAMETER_BOUNDS.noiseVariance[1],
    );
  });

  it("is repeatable", () => {
    const targets = SMOOTH_POINTS.map((p) => smooth(p[0] ?? 0));
    expect(JSON.stringify(original.fitHyperparameters(SMOOTH_POINTS, targets))).toBe(
      JSON.stringify(original.fitHyperparameters(SMOOTH_POINTS, targets)),
    );
  });
});

const SOURCE = path.resolve(import.meta.dirname, "../src/search/gaussian-process.ts");

function isModule(loaded: unknown): loaded is Module {
  return isRecord(loaded) && typeof loaded.fitGaussianProcess === "function";
}

const mutations: readonly Mutation[] = [
  {
    name: "the posterior variance ignores the observations",
    from: "hyperparameters.signalVariance - dot(reduced, reduced)",
    to: "hyperparameters.signalVariance",
  },
  {
    name: "the posterior mean is zero",
    from: "mean: dot(cross, weights)",
    to: "mean: 0 * dot(cross, weights)",
  },
  {
    name: "the noise is left off the diagonal",
    from: "(i === j ? hyperparameters.noiseVariance : 0)",
    to: "(i === j ? 0 : 0)",
  },
  {
    name: "every dimension uses the first length scale",
    from: "(value - at(b, i)) / at(hyperparameters.lengthScales, i)",
    to: "(value - at(b, i)) / at(hyperparameters.lengthScales, 0)",
  },
  {
    name: "improvement is measured in the wrong direction",
    from: "const gain = best - prediction.mean;",
    to: "const gain = prediction.mean - best;",
  },
  {
    name: "the improvement weighs the gap with the mirrored probability",
    from: "gain * normalCdf(z)",
    to: "gain * normalCdf(-z)",
  },
  {
    name: "the hyperparameter search minimises the likelihood",
    from: "if (score > result.score) {",
    to: "if (score < result.score) {",
  },
  { name: "the likelihood omits the determinant", from: "logDeterminant(factor) + ", to: "" },
];

describe("mutation checks: breaking a behaviour of the Gaussian process fails a pinned expectation", () => {
  it.each(mutations)("$name", async (mutation) => {
    const mutant = await loadMutant(SOURCE, mutation, isModule);
    expect(failures(mutant).length).toBeGreaterThan(0);
  });
});
