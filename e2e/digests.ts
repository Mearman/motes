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
import { digestDoubles, fnv1a64 } from "../test/support/digest.ts";
import { seeded } from "../test/support/rich-world.ts";

const GRID = 3001;
const ANGLE_SPAN = 400;
const EXP_SPAN = 1400;
const NOISE_GRID = 40;
const RICH_TICKS = 60;
const RICH_SEED = 7;
const RNG_DRAWS = 5000;
const RNG_SEED = 12_345;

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
  const positives = grid(1e-9, 1000);
  const unit = grid(-1, 1);
  const noisePoints = Array.from({ length: NOISE_GRID * NOISE_GRID }, (_, index) => [
    (index % NOISE_GRID) * 0.37,
    Math.floor(index / NOISE_GRID) * 0.41,
  ]);
  const rng = createRng(RNG_SEED);
  const draws = Array.from({ length: RNG_DRAWS }, () => rng.nextU32());
  const world = seeded(RICH_SEED);
  world.run(RICH_TICKS);

  return {
    atan: digestDoubles(angles.map(atan)),
    atan2: digestDoubles(angles.map((y, index) => atan2(y, angles[(index * 7) % GRID] ?? 1))),
    cbrt: digestDoubles(exponents.map(cbrt)),
    exp: digestDoubles(exponents.map(exp)),
    hypot: digestDoubles(angles.map((x) => hypot(x, 3.5))),
    inverseTrig: digestDoubles([...unit.map(asin), ...unit.map(acos)]),
    log: digestDoubles(positives.map(log)),
    noise: digestDoubles(
      noisePoints.flatMap((point) => [
        valueNoise(5, point),
        fractalNoise(5, point, { octaves: 4 }),
      ]),
    ),
    pow: digestDoubles(positives.map((x, index) => pow(x, (index % 9) / 3 - 1))),
    rng: fnv1a64(
      Uint8Array.from(
        draws.flatMap((draw) => [draw & 255, (draw >>> 8) & 255, (draw >>> 16) & 255, draw >>> 24]),
      ),
    ),
    sinCosTan: digestDoubles([
      ...angles.map(sin),
      ...angles.map(cos),
      ...unit.map((x) => tan(x * 1.5)),
    ]),
    world: fnv1a64(world.serialise()),
  };
}
