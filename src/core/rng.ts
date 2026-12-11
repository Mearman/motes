/**
 * The four 32-bit words of a xoshiro128** generator. Serialisable as four unsigned integers, so a run can be snapshotted and resumed.
 */
export type RngState = readonly [number, number, number, number];

/**
 * A deterministic pseudo-random generator. Every operation uses exact 32-bit integer arithmetic (and a division by a power of two for floats), so the same state yields the same stream on every JavaScript engine and platform.
 */
export interface Rng {
  /** The next unsigned 32-bit integer. */
  nextU32: () => number;
  /** A float in [0, 1) with 32 bits of resolution. */
  nextFloat: () => number;
  /** An integer in [0, bound), unbiased. `bound` must be an integer in [1, 2^32]. */
  nextInt: (bound: number) => number;
  /** A copy of the current state. */
  state: () => RngState;
}

const WORD_BITS = 32;
const WORD_COUNT = 4;
const TWO_POW_32 = 4294967296;

/** splitmix32 constants (the golden-ratio increment and the two finaliser multipliers) and shifts. */
const SPLITMIX_INCREMENT = 0x9e3779b9;
const SPLITMIX_MULTIPLIER_A = 0x85ebca6b;
const SPLITMIX_MULTIPLIER_B = 0xc2b2ae35;
const SPLITMIX_SHIFT_A = 16;
const SPLITMIX_SHIFT_B = 13;

/** xoshiro128** parameters: the scrambler `rotl(s1 * 5, 7) * 9`, the state shift and the state rotation. */
const STARSTAR_MULTIPLIER_INNER = 5;
const STARSTAR_ROTATION_INNER = 7;
const STARSTAR_MULTIPLIER_OUTER = 9;
const STATE_SHIFT = 9;
const STATE_ROTATION = 11;

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (WORD_BITS - k))) >>> 0;
}

function splitmix32(state: number): { readonly next: number; readonly value: number } {
  const next = (state + SPLITMIX_INCREMENT) >>> 0;
  let z = next;
  z = Math.imul(z ^ (z >>> SPLITMIX_SHIFT_A), SPLITMIX_MULTIPLIER_A) >>> 0;
  z = Math.imul(z ^ (z >>> SPLITMIX_SHIFT_B), SPLITMIX_MULTIPLIER_B) >>> 0;

  return { next, value: (z ^ (z >>> SPLITMIX_SHIFT_A)) >>> 0 };
}

/**
 * Expands one 32-bit seed into a full generator state with splitmix32, so that nearby seeds give unrelated streams and the state is never all zero.
 * @param seed - Any integer; only its low 32 bits are used.
 * @returns A generator state.
 */
export function seedState(seed: number): RngState {
  let cursor = seed >>> 0;
  const words: number[] = [];
  for (let i = 0; i < WORD_COUNT; i++) {
    const { next, value } = splitmix32(cursor);
    cursor = next;
    words.push(value);
  }
  const [a, b, c, d] = words;
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    throw new Error("seedState produced fewer words than a generator state holds");
  }

  return [a, b, c, d];
}

/**
 * Creates a xoshiro128** generator from a full state.
 * @param initial - The state to start from. It must not be all zero, which is a fixed point of the generator.
 * @returns A generator that continues from `initial`.
 */
export function createRngFromState(initial: RngState): Rng {
  let [s0, s1, s2, s3] = initial;
  if ((s0 | s1 | s2 | s3) === 0) {
    throw new Error("an all-zero state is a fixed point of xoshiro128**");
  }

  function nextU32(): number {
    const result =
      Math.imul(
        rotl(Math.imul(s1, STARSTAR_MULTIPLIER_INNER) >>> 0, STARSTAR_ROTATION_INNER),
        STARSTAR_MULTIPLIER_OUTER,
      ) >>> 0;
    const t = (s1 << STATE_SHIFT) >>> 0;
    s2 = (s2 ^ s0) >>> 0;
    s3 = (s3 ^ s1) >>> 0;
    s1 = (s1 ^ s2) >>> 0;
    s0 = (s0 ^ s3) >>> 0;
    s2 = (s2 ^ t) >>> 0;
    s3 = rotl(s3, STATE_ROTATION);

    return result;
  }

  return {
    nextU32,
    nextFloat: () => nextU32() / TWO_POW_32,
    nextInt(bound: number): number {
      if (!Number.isInteger(bound) || bound < 1 || bound > TWO_POW_32) {
        throw new RangeError(`bound must be an integer in [1, 2^32], received ${String(bound)}`);
      }
      // Rejection sampling removes modulo bias: draws below `threshold` fall in the short final bucket.
      const threshold = TWO_POW_32 % bound;
      let draw = nextU32();
      while (draw < threshold) {
        draw = nextU32();
      }

      return draw % bound;
    },
    state: () => [s0, s1, s2, s3],
  };
}

/**
 * Creates a generator from a 32-bit seed.
 * @param seed - Any integer; only its low 32 bits are used.
 * @returns A generator at the start of the stream for `seed`.
 */
export function createRng(seed: number): Rng {
  return createRngFromState(seedState(seed));
}
