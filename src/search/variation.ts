import { cos, log, pow } from "../core/math.ts";

/** The draws a variation operator needs from a generator. */
export interface Draw {
  nextFloat: () => number;
  nextInt: (bound: number) => number;
}

const TWO_PI = 2 * Math.PI;
const HALF = 0.5;
const RADIUS_FACTOR = -2;
/** Genes closer than this are copied unchanged by crossover, which cannot separate them. */
const CROSSOVER_GENE_TOLERANCE = 1e-14;

/** How simulated binary crossover spreads its children and how often it applies. */
export interface CrossoverShape {
  readonly index: number;
  readonly probability: number;
}

/**
 * Clamps to the unit interval.
 * @param value - Any number.
 * @returns `value` limited to [0, 1].
 */
export function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * A standard normal deviate by the Box-Muller transform, from two uniform draws. `nextFloat` can return zero, so the logarithm takes one minus the first draw, which lies in (0, 1].
 * @param rng - The generator.
 * @returns A deviate with mean 0 and variance 1.
 */
export function gaussian(rng: Readonly<Draw>): number {
  const radius = Math.sqrt(RADIUS_FACTOR * log(1 - rng.nextFloat()));

  return radius * cos(TWO_PI * rng.nextFloat());
}

/**
 * Simulated binary crossover (Deb and Agrawal) on points of the unit cube: each gene crosses with probability one half, the children spread about the parents by a polynomial distribution whose sharpness is the distribution index.
 * @param rng - The generator.
 * @param first - One parent.
 * @param second - The other parent, of the same length.
 * @param shape - The distribution index (larger keeps children nearer their parents) and the probability that the pair crosses at all (otherwise the children are copies).
 * @returns The two children, clamped to the unit cube.
 */
export function simulatedBinaryCrossover(
  rng: Readonly<Draw>,
  first: readonly number[],
  second: readonly number[],
  shape: CrossoverShape,
): [number[], number[]] {
  const { index, probability } = shape;
  const childA = [...first];
  const childB = [...second];
  if (rng.nextFloat() >= probability) {
    return [childA, childB];
  }
  const exponent = 1 / (index + 1);
  for (let g = 0; g < first.length; g++) {
    const a = first[g] ?? 0;
    const b = second[g] ?? 0;
    if (rng.nextFloat() < HALF && Math.abs(a - b) > CROSSOVER_GENE_TOLERANCE) {
      const u = rng.nextFloat();
      const spread = u <= HALF ? pow(2 * u, exponent) : pow(1 / (2 * (1 - u)), exponent);
      childA[g] = clampUnit(HALF * ((1 + spread) * a + (1 - spread) * b));
      childB[g] = clampUnit(HALF * ((1 - spread) * a + (1 + spread) * b));
    }
  }

  return [childA, childB];
}

/**
 * Polynomial mutation (Deb) on a point of the unit cube: each gene mutates with the given probability by a perturbation whose scale is set by the distribution index.
 * @param rng - The generator.
 * @param point - The point to mutate; not modified.
 * @param index - The distribution index; larger gives smaller perturbations.
 * @param probability - The probability that one gene mutates.
 * @returns The mutated copy, clamped to the unit cube.
 */
export function polynomialMutation(
  rng: Readonly<Draw>,
  point: readonly number[],
  index: number,
  probability: number,
): number[] {
  const exponent = 1 / (index + 1);

  return point.map((gene) => {
    if (rng.nextFloat() >= probability) {
      return gene;
    }
    const u = rng.nextFloat();
    const delta = u < HALF ? pow(2 * u, exponent) - 1 : 1 - pow(2 * (1 - u), exponent);

    return clampUnit(gene + delta);
  });
}
