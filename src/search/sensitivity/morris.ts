import { createRng } from "../../core/rng.ts";
import { at, mixSeed, range, SEARCHER_STREAM } from "../internal.ts";
import { mean } from "../replicates.ts";

/** The stream that separates a sensitivity analysis's draws from a search with the same seed. */
const MORRIS_STREAM_TAG = 0x6d6f7272;
const MORRIS_STREAM = SEARCHER_STREAM ^ MORRIS_STREAM_TAG;

/** What shapes a Morris screening. */
export interface MorrisOptions {
  /** The number of parameters, at least 1. */
  readonly dimension: number;
  /** The number p of equally spaced levels each coordinate takes in [0, 1], an even integer of at least 2. */
  readonly levels: number;
  /** The number r of trajectories, at least 2 so that a spread can be estimated. Each costs `dimension + 1` evaluations. */
  readonly trajectories: number;
  readonly seed: number;
}

/** The design of a Morris screening: for each trajectory the `dimension + 1` points it visits and the coordinate changed between consecutive points. */
export interface MorrisDesign {
  readonly levels: number;
  /** `points[t][k]` is the k-th point of trajectory t, with coordinates in [0, 1]. */
  readonly points: readonly (readonly (readonly number[])[])[];
  /** `changed[t][k]` is the coordinate that differs between `points[t][k]` and `points[t][k + 1]`; every coordinate appears once per trajectory. */
  readonly changed: readonly (readonly number[])[];
}

/** The sensitivity measures of one parameter. */
export interface MorrisIndices {
  /** The mean of the elementary effects, which cancels when the effect changes sign. */
  readonly mu: number;
  /** The mean of the absolute elementary effects (Campolongo et al.), the usual measure of overall influence. */
  readonly muStar: number;
  /** The sample standard deviation of the elementary effects, large for a parameter that interacts or acts non-linearly. */
  readonly sigma: number;
  /** The elementary effects themselves, one per trajectory. */
  readonly effects: readonly number[];
}

function checkOptions(options: MorrisOptions): void {
  if (!Number.isInteger(options.dimension) || options.dimension < 1) {
    throw new RangeError("the dimension must be a positive integer");
  }
  if (!Number.isInteger(options.levels) || options.levels < 2 || options.levels % 2 !== 0) {
    throw new RangeError("the number of levels must be an even integer of at least 2");
  }
  if (!Number.isInteger(options.trajectories) || options.trajectories < 2) {
    throw new RangeError("at least two trajectories are needed");
  }
}

/**
 * Builds the trajectories of a Morris screening. The coordinates take the levels k / (levels - 1). A trajectory starts at a uniformly random level in every coordinate and then changes the coordinates one at a time, in a random order, each by the step of levels / 2 grid levels (Delta = levels / (2 (levels - 1)), the step that gives every level the same chance of being visited), upwards when that stays inside [0, 1] and downwards otherwise.
 * @param options - The dimension, levels, number of trajectories and seed.
 * @returns The points of every trajectory and which coordinate changed at each step.
 * @throws RangeError when an option is out of range.
 */
export function morrisDesign(options: MorrisOptions): MorrisDesign {
  checkOptions(options);
  const rng = createRng(mixSeed(options.seed, MORRIS_STREAM));
  const top = options.levels - 1;
  const step = options.levels / 2;
  const points: number[][][] = [];
  const changed: number[][] = [];
  for (let trajectory = 0; trajectory < options.trajectories; trajectory++) {
    const current = Array.from({ length: options.dimension }, () => rng.nextInt(options.levels));
    const order = range(options.dimension);
    for (let i = order.length - 1; i > 0; i--) {
      const j = rng.nextInt(i + 1);
      [order[i], order[j]] = [at(order, j), at(order, i)];
    }
    const visited = [current.map((level) => level / top)];
    for (const coordinate of order) {
      const level = at(current, coordinate);
      current[coordinate] = level + step <= top ? level + step : level - step;
      visited.push(current.map((value) => value / top));
    }
    points.push(visited);
    changed.push(order);
  }

  return { levels: options.levels, points, changed };
}

/**
 * Computes the elementary effects of a Morris design from the model outputs at its points.
 * @param design - The design from {@link morrisDesign}.
 * @param outputs - `outputs[t][k]` is the model output at `design.points[t][k]`.
 * @returns One {@link MorrisIndices} per coordinate, in coordinate order.
 * @throws RangeError when the outputs do not match the design.
 */
export function morrisIndices(
  design: MorrisDesign,
  outputs: readonly (readonly number[])[],
): MorrisIndices[] {
  if (
    outputs.length !== design.points.length ||
    outputs.some((row, t) => row.length !== at(design.points, t).length)
  ) {
    throw new RangeError("the outputs must match the design's points");
  }
  const dimension = at(design.changed, 0).length;
  const effects: number[][] = Array.from({ length: dimension }, () => []);
  for (const [t, trajectory] of design.points.entries()) {
    for (const [k, coordinate] of at(design.changed, t).entries()) {
      const before = at(trajectory, k);
      const after = at(trajectory, k + 1);
      const move = at(after, coordinate) - at(before, coordinate);
      at(effects, coordinate).push((at(at(outputs, t), k + 1) - at(at(outputs, t), k)) / move);
    }
  }

  return effects.map((own) => {
    const centre = mean(own);
    const squares = own.reduce((sum, value) => sum + (value - centre) * (value - centre), 0);

    return {
      mu: centre,
      muStar: mean(own.map((value) => Math.abs(value))),
      sigma: Math.sqrt(squares / (own.length - 1)),
      effects: own,
    };
  });
}

/**
 * Morris elementary-effects screening of a model on the unit cube: a cheap, global ranking of the parameters by influence, `trajectories * (dimension + 1)` evaluations in all.
 * @param options - The dimension, levels, number of trajectories and seed.
 * @param evaluate - The model: a finite number for a point of the unit cube.
 * @returns One {@link MorrisIndices} per coordinate, in coordinate order.
 * @throws RangeError when an option is out of range.
 */
export function morris(
  options: MorrisOptions,
  evaluate: (unitPoint: readonly number[]) => number,
): MorrisIndices[] {
  const design = morrisDesign(options);

  return morrisIndices(
    design,
    design.points.map((trajectory) => trajectory.map((point) => evaluate(point))),
  );
}
