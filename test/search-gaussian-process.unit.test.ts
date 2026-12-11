import path from "node:path";
import { describe, expect, it } from "vitest";
import { createRng } from "../src/core/rng.ts";
import * as original from "../src/search/gaussian-process.ts";
import { isRecord } from "../src/search/internal.ts";
import { gaussian } from "../src/search/variation.ts";
import { loadMutant } from "./support/mutate.ts";
import type { Mutation } from "./support/mutate.ts";

/** Literals of the hand-checked cases, named by their value. */
const NUM_0_024997895148220435 = 0.024997895148220435;
const NUM_0_05 = 0.05;
const NUM_0_1 = 0.1;
const NUM_0_15 = 0.15;
const NUM_0_2 = 0.2;
const NUM_0_275 = 0.275;
const NUM_0_3 = 0.3;
const NUM_0_4 = 0.4;
const NUM_0_5 = 0.5;
const NUM_0_55 = 0.55;
const NUM_0_8 = 0.8;
const NUM_0_9750021048517795 = 0.9750021048517795;
const NUM_0_9974448696695 = 0.9974448696695;
const NUM_0_9981341867 = 0.9981341867;
const NUM_0_9986501019683699 = 0.9986501019683699;
const NUM_0_999 = 0.999;
const NUM_10 = 10;
const NUM_100 = 100;
const NUM_1ENEG_12 = 1e-12;
const NUM_1ENEG_20 = 1e-20;
const NUM_1ENEG_3 = 1e-3;
const NUM_1ENEG_5 = 1e-5;
const NUM_1ENEG_6 = 1e-6;
const NUM_1ENEG_9 = 1e-9;
const NUM_1_96 = 1.96;
const NUM_2_8 = 2.8;
const NUM_2_866515718791939ENEG_7 = 2.866515718791939e-7;
const NUM_2_9 = 2.9;
const NUM_3 = 3;
const NUM_5 = 5;
const NUM_50 = 50;
const NUM_6 = 6;
const NUM_6_220960574271784ENEG_16 = 6.220960574271784e-16;
const NUM_NEG_1_96 = -1.96;
const NUM_NEG_5 = -5;
const NUM_NEG_8 = -8;

type Module = typeof original;

const NOISELESS = 1e-10;
/** The standard deviation of the noise added to the smooth function in the noise-estimation check. */
const NOISE_SPREAD = 0.5;
const SMOOTH_POINTS = [0, NUM_0_15, NUM_0_4, NUM_0_55, NUM_0_8, 1].map((x) => [x]);
const smooth = (x: number): number => Math.sin(NUM_6 * x);
/** The 0.975 and 0.025 quantile cumulative values and some tail values of the standard normal, from published tables to the digits shown. */
const CDF_VALUES: readonly (readonly [number, number])[] = [
  [0, NUM_0_5],
  [NUM_1_96, NUM_0_9750021048517795],
  [NUM_NEG_1_96, NUM_0_024997895148220435],
  [NUM_3, NUM_0_9986501019683699],
  [NUM_2_8, NUM_0_9974448696695],
  [NUM_2_9, NUM_0_9981341867],
  [NUM_NEG_5, NUM_2_866515718791939ENEG_7],
  [NUM_NEG_8, NUM_6_220960574271784ENEG_16],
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
  const radius = Math.sqrt(NUM_5);
  check(
    "the Matern 5/2 value at distance one",
    close(
      module.matern52([0], [1], unit),
      (1 + radius + NUM_5 / NUM_3) * Math.exp(-radius),
      NUM_1ENEG_12,
    ),
  );
  const ard = { lengthScales: [1, NUM_100], signalVariance: 1, noiseVariance: 0 };
  check(
    "a long length scale makes a dimension nearly irrelevant",
    module.matern52([0, 0], [0, 1], ard) > NUM_0_999,
  );
  check(
    "a unit length scale keeps a dimension relevant",
    close(module.matern52([0, 0], [1, 0], ard), module.matern52([0], [1], unit), NUM_1ENEG_12),
  );

  const targets = SMOOTH_POINTS.map((point) => smooth(point[0] ?? 0));
  const exact = module.fitGaussianProcess(SMOOTH_POINTS, targets, {
    lengthScales: [NUM_0_3],
    signalVariance: 1,
    noiseVariance: NOISELESS,
  });
  const atData = SMOOTH_POINTS.map((point) => exact.predict(point));
  check(
    "the noiseless posterior mean interpolates the observations",
    atData.every((p, i) => close(p.mean, targets[i] ?? 0, NUM_1ENEG_5)),
  );
  check(
    "the noiseless posterior variance vanishes at the observations",
    atData.every((p) => p.variance < NUM_1ENEG_6),
  );
  check(
    "the posterior variance is larger between observations",
    exact.predict([NUM_0_275]).variance > NUM_1ENEG_3,
  );
  check(
    "far from the data the posterior reverts to the prior",
    close(exact.predict([NUM_50]).variance, 1, NUM_1ENEG_6) &&
      Math.abs(exact.predict([NUM_50]).mean) < NUM_1ENEG_6,
  );
  const noisy = module.fitGaussianProcess(SMOOTH_POINTS, targets, {
    lengthScales: [NUM_0_3],
    signalVariance: 1,
    noiseVariance: 0.5,
  });
  check(
    "observation noise stops the posterior mean interpolating",
    Math.abs(noisy.predict([NUM_0_4]).mean - smooth(NUM_0_4)) > NUM_0_05,
  );
  check(
    "observation noise leaves variance at the observations",
    noisy.predict([NUM_0_4]).variance > NUM_0_05,
  );
  const single = module.fitGaussianProcess([[NUM_0_5]], [1], {
    lengthScales: [1],
    signalVariance: 2,
    noiseVariance: 1,
  });
  check(
    "the log marginal likelihood of one observation",
    close(
      single.logMarginalLikelihood,
      -(1 / NUM_3 + Math.log(NUM_3) + Math.log(2 * Math.PI)) / 2,
      NUM_1ENEG_12,
    ),
  );

  const rng = createRng(NUM_5);
  const cloud = Array.from({ length: 40 }, () => [rng.nextFloat(), rng.nextFloat()]);
  const relevantOnly = cloud.map((point) => Math.sin(NUM_6 * (point[0] ?? 0)));
  const fitted = module.fitHyperparameters(cloud, relevantOnly);
  check(
    "an irrelevant input gets a much longer length scale",
    (fitted.lengthScales[1] ?? 0) > NUM_3 * (fitted.lengthScales[0] ?? 1),
  );
  check("smooth noiseless data gets a small noise variance", fitted.noiseVariance < NUM_1ENEG_3);
  const noiseRng = createRng(NUM_6);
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
  check("data with added noise gets a large noise variance", unpredictable.noiseVariance > NUM_0_1);

  check(
    "the density at zero",
    close(module.normalPdf(0), 1 / Math.sqrt(2 * Math.PI), NUM_1ENEG_12),
  );
  for (const [z, expected] of CDF_VALUES) {
    check(
      `the normal cdf at ${String(z)}`,
      Math.abs(module.normalCdf(z) - expected) <= NUM_1ENEG_9 * Math.abs(expected),
    );
  }
  check(
    "improvement at the best value with unit variance is the density at zero",
    close(
      module.expectedImprovement({ mean: 0, variance: 1 }, 0),
      1 / Math.sqrt(2 * Math.PI),
      NUM_1ENEG_12,
    ),
  );
  check(
    "improvement far below the best is about the gap",
    close(module.expectedImprovement({ mean: -10, variance: 1 }, 0), NUM_10, NUM_1ENEG_9),
  );
  check(
    "improvement far above the best is about zero",
    module.expectedImprovement({ mean: 10, variance: 1 }, 0) < NUM_1ENEG_20,
  );
  check(
    "improvement without variance is the gap or zero",
    module.expectedImprovement({ mean: -2, variance: 0 }, 1) === NUM_3 &&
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
    const hyper = { lengthScales: [NUM_0_3], signalVariance: 1, noiseVariance: 0 };
    expect(() => original.fitGaussianProcess([[0]], [1, 2], hyper)).toThrow(RangeError);
    expect(() => original.fitGaussianProcess([], [], hyper)).toThrow(RangeError);
    const duplicated = original.fitGaussianProcess([[NUM_0_2], [NUM_0_2]], [1, 1], hyper);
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
      fitted.lengthScales.every(
        (value) => value >= shortest - NUM_1ENEG_12 && value <= longest + NUM_1ENEG_12,
      ),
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
