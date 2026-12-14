import { engine } from "./engine.ts";
import type { EngineRngHandle } from "./engine.ts";

/** The four 32-bit words of a generator's state. */
export type RngState = readonly [number, number, number, number];

/** A random generator: xoshiro128** seeded by splitmix32, the same stream on every platform. */
export interface Rng {
  /** The next unsigned 32-bit integer. */
  nextU32: () => number;
  /** A float in [0, 1) with 32 bits of resolution. */
  nextFloat: () => number;
  /** An integer in [0, bound), unbiased. */
  nextInt: (bound: number) => number;
  /** A copy of the current state. */
  state: () => RngState;
}

/** A transfer request between two balances. */
export interface Transfer {
  /** The index of the balance the amount leaves. */
  readonly from: number;
  /** The index of the balance the amount arrives at. */
  readonly to: number;
  /** How much is requested, finite and at least 0. */
  readonly amount: number;
}

/** The options of fractal noise. */
export interface FractalOptions {
  /** The number of octaves, at least 1. */
  readonly octaves: number;
  /** The frequency ratio between octaves; the engine's default when absent. */
  readonly lacunarity?: number;
  /** The amplitude ratio between octaves; the engine's default when absent. */
  readonly gain?: number;
}

/** Largest valid 53-bit cell identifier (`Number.MAX_SAFE_INTEGER`). */
export const MAX_CELL_ID = Number.MAX_SAFE_INTEGER;

/** Returns whether `value` is a valid non-negative safe-integer `CellId` (`< 2^53`). */
export function isValidCellId(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * Validates a `CellId` (`0 <= value < 2^53`).
 * @param value - Candidate cell or slot index.
 * @param label - Name used in validation errors.
 * @returns The validated safe integer.
 * @throws RangeError when `value` is negative, fractional, non-finite, or `>= 2^53`.
 */
export function assertCellId(value: number, label = "cell"): number {
  if (!isValidCellId(value)) {
    throw new RangeError(
      `${label} must be a non-negative safe integer (< 2^53), received ${String(value)}`,
    );
  }

  return value;
}

/** The default transfer quantum, 2^-20. */
export const DEFAULT_QUANTUM = 0.000_000_953_674_316_406_25;

/** The largest magnitude the trigonometric functions accept. */
export const MAX_TRIG_ARGUMENT = 1_000_000;

/**
 * A generator state as a tuple of its words, the form a state is saved and restored in.
 * @param words - The four words.
 * @returns The state.
 */
export function rngState(words: Uint32Array): RngState {
  const [a, b, c, d] = words;
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    throw new RangeError("a generator state has four words");
  }

  return [a, b, c, d];
}

/** One past the largest 32-bit word: the largest bound an integer draw accepts. */
const TWO_POW_32 = 4_294_967_296;

/** The draws of an engine generator an integer draw is made from. */
export interface WordDraws {
  /** An integer below a bound that fits a 32-bit word, unbiased. */
  readonly nextInt: (bound: number) => number;
  /** A uniform 32-bit word. */
  readonly nextU32: () => number;
}

/**
 * Draws an integer below a bound from an engine generator. The engine takes the bound as a 32-bit word, which would wrap 2^32 to 0 and truncate or wrap any other value outside the words, so the bound is checked here; a bound of 2^32 draws a whole word, which is the engine's rejection sampling for that bound (nothing is rejected and nothing reduced).
 * @param draws - The generator's draws.
 * @param bound - The bound, an integer in [1, 2^32].
 * @returns An integer in [0, bound).
 * @throws RangeError when the bound is not an integer in [1, 2^32].
 */
export function drawBelow(draws: Readonly<WordDraws>, bound: number): number {
  if (!Number.isInteger(bound) || bound < 1 || bound > TWO_POW_32) {
    throw new RangeError(`bound must be an integer in [1, 2^32], received ${String(bound)}`);
  }

  return bound === TWO_POW_32 ? draws.nextU32() : draws.nextInt(bound);
}

/**
 * Wraps the engine's generator.
 * @param handle - The engine's generator.
 * @returns The generator.
 */
function wrapRng(handle: Readonly<EngineRngHandle>): Rng {
  return {
    nextFloat: () => handle.nextFloat(),
    nextInt: (bound) => drawBelow(handle, bound),
    nextU32: () => handle.nextU32(),
    state: () => rngState(handle.state()),
  };
}

/**
 * A generator from a seed, converted to 32 bits as `seed >>> 0`.
 * @param seed - The seed.
 * @returns The generator.
 */
export function createRng(seed: number): Rng {
  return wrapRng(new (engine().EngineRng)(seed));
}

/**
 * A generator continuing from a saved state.
 * @param state - The four words.
 * @returns The generator.
 * @throws RangeError for the all-zero state.
 */
export function createRngFromState(state: RngState): Rng {
  return wrapRng(engine().EngineRng.fromState(Uint32Array.from(state)));
}

/**
 * The state a seed starts a generator in.
 * @param seed - The seed, converted to 32 bits as `seed >>> 0`.
 * @returns The four words.
 */
export function seedState(seed: number): RngState {
  return rngState(engine().seedState(seed));
}

/**
 * The sine of `x`, identical on every platform.
 * @param x - An angle in radians, at most `MAX_TRIG_ARGUMENT` in magnitude.
 * @returns The sine.
 */
export function sin(x: number): number {
  return engine().sin(x);
}

/**
 * The cosine of `x`, identical on every platform.
 * @param x - An angle in radians, at most `MAX_TRIG_ARGUMENT` in magnitude.
 * @returns The cosine.
 */
export function cos(x: number): number {
  return engine().cos(x);
}

/**
 * The tangent of `x`, identical on every platform.
 * @param x - An angle in radians, at most `MAX_TRIG_ARGUMENT` in magnitude.
 * @returns The tangent.
 */
export function tan(x: number): number {
  return engine().tan(x);
}

/**
 * The arcsine of `x`, identical on every platform.
 * @param x - A value in [-1, 1].
 * @returns The angle.
 */
export function asin(x: number): number {
  return engine().asin(x);
}

/**
 * The arccosine of `x`, identical on every platform.
 * @param x - A value in [-1, 1].
 * @returns The angle.
 */
export function acos(x: number): number {
  return engine().acos(x);
}

/**
 * The arctangent of `x`, identical on every platform.
 * @param x - Any value.
 * @returns The angle.
 */
export function atan(x: number): number {
  return engine().atan(x);
}

/**
 * The angle of the point `(x, y)`, identical on every platform.
 * @param y - The second coordinate.
 * @param x - The first coordinate.
 * @returns The angle.
 */
export function atan2(y: number, x: number): number {
  return engine().atan2(y, x);
}

/**
 * The exponential of `x`, identical on every platform.
 * @param x - Any value.
 * @returns e^x.
 */
export function exp(x: number): number {
  return engine().exp(x);
}

/**
 * The natural logarithm of `x`, identical on every platform.
 * @param x - Any value.
 * @returns ln x.
 */
export function log(x: number): number {
  return engine().log(x);
}

/**
 * `base` raised to `exponent`, identical on every platform.
 * @param base - The base.
 * @param exponent - The exponent.
 * @returns The power.
 */
export function pow(base: number, exponent: number): number {
  return engine().pow(base, exponent);
}

/**
 * `base` raised to an integer `exponent`, identical on every platform.
 * @param base - The base.
 * @param exponent - A 32-bit integer.
 * @returns The power.
 */
export function powInt(base: number, exponent: number): number {
  return engine().powInt(base, exponent);
}

/**
 * Two raised to an integer exponent, exactly.
 * @param exponent - A 32-bit integer.
 * @returns 2^exponent.
 */
export function exactPowerOfTwo(exponent: number): number {
  return engine().exactPowerOfTwo(exponent);
}

/**
 * The length of the vector `(x, y)`, identical on every platform.
 * @param x - The first coordinate.
 * @param y - The second coordinate.
 * @returns The length.
 */
export function hypot(x: number, y: number): number {
  return engine().hypot(x, y);
}

/**
 * The cube root of `x`, identical on every platform.
 * @param x - Any value.
 * @returns The cube root.
 */
export function cbrt(x: number): number {
  return engine().cbrt(x);
}

/**
 * A float in [0, 1) hashed from a seed and integer coordinates.
 * @param seed - The seed.
 * @param coordinates - Unsigned 32-bit integers.
 * @returns The hash.
 */
export function hashToUnit(seed: number, coordinates: readonly number[]): number {
  return engine().hashToUnit(seed, Uint32Array.from(coordinates));
}

/**
 * Smoothly interpolated value noise at a point.
 * @param seed - Selects the noise field.
 * @param point - One coordinate per dimension.
 * @returns The noise, in [0, 1).
 */
export function valueNoise(seed: number, point: readonly number[]): number {
  return engine().valueNoise(seed, Float64Array.from(point));
}

/**
 * Octaves of value noise summed.
 * @param seed - Selects the noise field.
 * @param point - One coordinate per dimension.
 * @param options - The number of octaves and how each differs from the last.
 * @returns The noise.
 */
export function fractalNoise(
  seed: number,
  point: readonly number[],
  options: Readonly<FractalOptions>,
): number {
  const [lacunarity, gain] = engine().fractalDefaults(options.octaves);
  if (lacunarity === undefined || gain === undefined) {
    throw new RangeError("the engine returned no fractal defaults");
  }

  return engine().fractalNoise(
    seed,
    Float64Array.from(point),
    options.octaves,
    Float64Array.of(options.lacunarity ?? lacunarity, options.gain ?? gain),
  );
}

/**
 * Settles transfer requests between balances: each amount is rounded down to the quantum and scaled down when a source cannot afford all its requests, so the total is exactly conserved.
 * @param balances - The balances.
 * @param transfers - The requests.
 * @param quantum - The quantum amounts are rounded to.
 * @returns The change of each balance.
 */
export function settleTransfers(
  balances: Readonly<Float64Array>,
  transfers: readonly Transfer[],
  quantum: number = DEFAULT_QUANTUM,
): Float64Array {
  return engine().settleTransfers(
    Float64Array.from(balances),
    Float64Array.from(
      transfers.flatMap((transfer) => [
        assertCellId(transfer.from, "from"),
        assertCellId(transfer.to, "to"),
        transfer.amount,
      ]),
    ),
    quantum,
  );
}

/**
 * Settles transfer requests against sparse `balances` keyed by 53-bit cell index, returning non-zero deltas keyed by cell.
 * @param balances - Map or iterable of `[cell, balance]` accounts.
 * @param transfers - The transfer requests.
 * @param quantum - The quantum amounts are rounded to.
 * @returns Map of cell indices to net balance deltas.
 */
export function settleTransfersSparse(
  balances: ReadonlyMap<number, number> | Iterable<readonly [number, number]>,
  transfers: readonly Transfer[],
  quantum: number = DEFAULT_QUANTUM,
): Map<number, number> {
  const cells: number[] = [];
  const values: number[] = [];
  for (const [cell, balance] of balances) {
    cells.push(assertCellId(cell, "cell"));
    values.push(balance);
  }
  const packed = engine().settleTransfersSparse(
    Float64Array.from(cells),
    Float64Array.from(values),
    Float64Array.from(
      transfers.flatMap((transfer) => [
        assertCellId(transfer.from, "from"),
        assertCellId(transfer.to, "to"),
        transfer.amount,
      ]),
    ),
    quantum,
  );
  const deltas = new Map<number, number>();
  for (let i = 0; i < packed.length; i += 2) {
    const cell = packed[i];
    const delta = packed[i + 1];
    if (cell === undefined || delta === undefined) {
      throw new RangeError("truncated sparse transfer delta entry from engine");
    }
    deltas.set(cell, delta);
  }

  return deltas;
}

/** A point of a square torus, in cell units: its `x` then its `y`. */
export type TorusPoint = readonly [number, number];

/**
 * The mean over points of the distance to the nearest other point, along the shortest way round a square torus.
 * @param points - The points, summed in this order.
 * @param size - The side of the torus, in cells.
 * @returns The mean, or 0 for fewer than two points.
 */
export function meanNearestNeighbour(points: readonly TorusPoint[], size: number): number {
  return engine().meanNearestNeighbour(Float64Array.from(points.flat()), size);
}

/**
 * The groups of points linked, directly or through others, by lying within a distance of each other on a square torus.
 * @param points - The points.
 * @param size - The side of the torus, in cells.
 * @param link - The greatest distance between two points of a group that are linked.
 * @returns The size of each group, largest first.
 */
export function groupSizes(points: readonly TorusPoint[], size: number, link: number): number[] {
  return Array.from(engine().groupSizes(Float64Array.from(points.flat()), size, link));
}
