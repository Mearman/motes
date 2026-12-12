import {
  acos,
  asin,
  atan,
  atan2,
  cbrt,
  cos,
  createRng,
  exp,
  fractalNoise,
  hypot,
  log,
  pow,
  sin,
  tan,
  valueNoise,
} from "../src/core/index.ts";
import { fnv1a64 } from "../src/web/digest.ts";
import { digestDoubles } from "../test/support/digest.ts";
import { seeded } from "../test/support/rich-world.ts";

const GRID = 3001;
const ANGLE_SPAN = 400;
const EXP_SPAN = 1400;
const NOISE_GRID = 40;
const RICH_TICKS = 60;
const RICH_SEED = 7;
const RNG_DRAWS = 5000;
const RNG_SEED = 12_345;
/** The range of the strictly positive arguments, which starts just above zero because logarithms and powers need positive input. */
const POSITIVE_FROM = 1e-9;
const POSITIVE_TO = 1000;
/** The spacing of the noise sample points along each axis, chosen as distinct non-lattice steps so the samples fall between lattice corners. */
const NOISE_STEP_X = 0.37;
const NOISE_STEP_Y = 0.41;
const NOISE_SEED = 5;
/** The stride through the angle grid that pairs each `atan2` ordinate with a scattered abscissa. */
const ATAN2_STRIDE = 7;
const HYPOT_SECOND_ARGUMENT = 3.5;
/** The exponents of `pow` cycle through `POW_CYCLE` values from -1 upward in steps of 1 / `POW_DIVISOR`. */
const POW_CYCLE = 9;
const POW_DIVISOR = 3;
/** The tangent argument spans this multiple of the unit interval, which stays clear of the pole at a quarter turn (about 1.5708). */
const TAN_SCALE = 1.5;
const BYTE_MASK = 255;
const BYTE_BITS = 8;
const WORD_BYTES = 4;

function grid(from: number, to: number): number[] {
  return Array.from({ length: GRID }, (_, index) => from + ((to - from) * index) / (GRID - 1));
}

/**
 * Hashes of everything an engine could compute differently: the elementary functions over dense grids, noise, the random stream and whole simulated worlds, each as a digest of exact bit patterns or bytes. Two engines that agree on every digest produce identical worlds.
 * @returns The digests by name.
 */
export function computeDigests(): Record<string, string> {
  const angles = grid(-ANGLE_SPAN / 2, ANGLE_SPAN / 2);
  const exponents = grid(-EXP_SPAN / 2, EXP_SPAN / 2);
  const positives = grid(POSITIVE_FROM, POSITIVE_TO);
  const unit = grid(-1, 1);
  const noisePoints = Array.from({ length: NOISE_GRID * NOISE_GRID }, (_, index) => [
    (index % NOISE_GRID) * NOISE_STEP_X,
    Math.floor(index / NOISE_GRID) * NOISE_STEP_Y,
  ]);
  const rng = createRng(RNG_SEED);
  const draws = Array.from({ length: RNG_DRAWS }, () => rng.nextU32());
  const world = seeded(RICH_SEED);
  world.run(RICH_TICKS);

  return {
    atan: digestDoubles(angles.map(atan)),
    atan2: digestDoubles(
      angles.map((y, index) => atan2(y, angles[(index * ATAN2_STRIDE) % GRID] ?? 1)),
    ),
    cbrt: digestDoubles(exponents.map(cbrt)),
    exp: digestDoubles(exponents.map(exp)),
    hypot: digestDoubles(angles.map((x) => hypot(x, HYPOT_SECOND_ARGUMENT))),
    inverseTrig: digestDoubles([...unit.map(asin), ...unit.map(acos)]),
    log: digestDoubles(positives.map(log)),
    noise: digestDoubles(
      noisePoints.flatMap((point) => [
        valueNoise(NOISE_SEED, point),
        fractalNoise(NOISE_SEED, point, { octaves: 4 }),
      ]),
    ),
    pow: digestDoubles(positives.map((x, index) => pow(x, (index % POW_CYCLE) / POW_DIVISOR - 1))),
    rng: fnv1a64(
      Uint8Array.from(
        draws.flatMap((draw) =>
          Array.from(
            { length: WORD_BYTES },
            (_, byte) => (draw >>> (byte * BYTE_BITS)) & BYTE_MASK,
          ),
        ),
      ),
    ),
    sinCosTan: digestDoubles([
      ...angles.map(sin),
      ...angles.map(cos),
      ...unit.map((x) => tan(x * TAN_SCALE)),
    ]),
    world: fnv1a64(world.serialise()),
  };
}
