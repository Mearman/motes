const HASH_MULTIPLIER_A = 0x9e3779b1;
const HASH_MULTIPLIER_B = 0x85ebca77;
const HASH_MULTIPLIER_C = 0xc2b2ae3d;
const SHIFT_A = 15;
const SHIFT_B = 13;
const SHIFT_C = 16;
const TWO_POW_32 = 4294967296;
const SMOOTH_LINEAR = 3;
const SMOOTH_QUADRATIC = 2;

/**
 * Hashes a seed and integer lattice coordinates to a float in [0, 1). Only 32-bit integer operations and one division by a power of two are used, so the result is identical on every engine.
 * @param seed - Any integer; only its low 32 bits are used.
 * @param coordinates - Integer lattice coordinates; only their low 32 bits are used.
 * @returns A deterministic pseudo-random float in [0, 1).
 */
export function hashToUnit(seed: number, coordinates: readonly number[]): number {
  let hash = seed >>> 0;
  for (const coordinate of coordinates) {
    hash = (hash ^ (coordinate >>> 0)) >>> 0;
    hash = Math.imul(hash, HASH_MULTIPLIER_A) >>> 0;
    hash = (hash ^ (hash >>> SHIFT_A)) >>> 0;
    hash = Math.imul(hash, HASH_MULTIPLIER_B) >>> 0;
    hash = (hash ^ (hash >>> SHIFT_B)) >>> 0;
  }
  hash = Math.imul((hash ^ (hash >>> SHIFT_C)) >>> 0, HASH_MULTIPLIER_C) >>> 0;
  hash = (hash ^ (hash >>> SHIFT_C)) >>> 0;

  return hash / TWO_POW_32;
}

function smooth(t: number): number {
  return t * t * (SMOOTH_LINEAR - SMOOTH_QUADRATIC * t);
}

/**
 * Smooth value noise in any number of dimensions: random values at the integer lattice points, blended with a smoothstep weight. The result is a continuous function of the point, in [0, 1), and the same on every engine.
 * @param seed - Selects the noise field.
 * @param point - One coordinate per dimension, at most about four (the cost is 2^N lattice lookups).
 * @returns The noise value at the point, in [0, 1).
 */
export function valueNoise(seed: number, point: readonly number[]): number {
  const base = point.map((coordinate) => Math.floor(coordinate));
  const weights = point.map((coordinate, axis) => smooth(coordinate - (base[axis] ?? 0)));
  const corners = 1 << point.length;
  let total = 0;
  for (let corner = 0; corner < corners; corner++) {
    let weight = 1;
    const lattice: number[] = [];
    for (const [axis, origin] of base.entries()) {
      const upper = (corner >> axis) & 1;
      const smoothWeight = weights[axis] ?? 0;
      weight *= upper === 1 ? smoothWeight : 1 - smoothWeight;
      lattice.push(origin + upper);
    }
    total += weight * hashToUnit(seed, lattice);
  }

  return total;
}

/**
 * The shape of fractal noise.
 */
export interface FractalOptions {
  /** How many layers to add, at least 1. */
  readonly octaves: number;
  /** The frequency multiplier from one octave to the next. Defaults to 2. */
  readonly lacunarity?: number;
  /** The amplitude multiplier from one octave to the next. Defaults to 0.5. */
  readonly gain?: number;
}

/**
 * Fractal noise: several octaves of value noise, each at a higher frequency and lower amplitude, normalised to stay in [0, 1).
 * @param seed - Selects the noise field; each octave derives its own seed from it.
 * @param point - One coordinate per dimension.
 * @param options - The number of octaves and how each differs from the last.
 * @returns The noise value, in [0, 1).
 */
export function fractalNoise(
  seed: number,
  point: readonly number[],
  options: FractalOptions,
): number {
  const { octaves } = options;
  const lacunarity = options.lacunarity ?? SMOOTH_QUADRATIC;
  const gain = options.gain ?? 1 / SMOOTH_QUADRATIC;
  if (!Number.isInteger(octaves) || octaves < 1) {
    throw new RangeError(`octaves must be a positive integer, received ${String(octaves)}`);
  }
  let total = 0;
  let amplitude = 1;
  let amplitudeSum = 0;
  let frequency = 1;
  for (let octave = 0; octave < octaves; octave++) {
    const octaveSeed = Math.imul(seed >>> 0, HASH_MULTIPLIER_A) + octave;
    total +=
      amplitude *
      valueNoise(
        octaveSeed,
        point.map((coordinate) => coordinate * frequency),
      );
    amplitudeSum += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }

  return total / amplitudeSum;
}
