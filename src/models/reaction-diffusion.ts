import { createCubicLattice } from "../core/cubic-lattice.ts";
import { createRng } from "../core/rng.ts";
import { createWorld } from "../core/world.ts";
import { defineModel } from "./define.ts";
import type { WorldSpec } from "../core/world-types.ts";
import type { ParameterValue } from "../search/parameter.ts";

const SIZE_MIN = 16;
const SIZE_MAX = 256;
const SIZE_DEFAULT = 48;
const RATE_MAX = 0.1;
/** The feed rate of the spot-forming regime of the Gray-Scott system, where v stays in a few compact spots covering a small share of the field. */
export const SPOTS_FEED = 0.035;
/** The kill rate of the spot-forming regime of the Gray-Scott system. */
export const SPOTS_KILL = 0.065;
/** The feed rate of the stripe-forming regime, where v spreads into connected bands covering about half of the field, of the Gray-Scott system. */
export const STRIPES_FEED = 0.04;
/** The kill rate of the stripe-forming regime of the Gray-Scott system. */
export const STRIPES_KILL = 0.06;
/** Diffusion of u and v per tick, in units of the lattice spacing squared; u diffuses twice as fast as v. Four neighbours times the larger must stay below 1 for the explicit step to be stable. */
const U_DIFFUSION = 0.2;
const V_DIFFUSION = 0.1;
/** The concentrations inside the seeded square; the rest of the field is u = 1 and v = 0. */
const SEED_U = 0.5;
const SEED_V = 0.25;
/** The share of the lattice side the seeded square covers, and its smallest side. */
const SEED_SIDE_DIVISOR = 8;
const SEED_SIDE_MIN = 4;
/** The amplitude of the random perturbation of the seeded square, which breaks its symmetry. */
const SEED_NOISE = 0.02;
const BASELINE_TICKS = 300;
/** Separates the stream that perturbs the seeded square from the world's own stream, which no initial state may consume. */
const INITIAL_STATE_SALT = 0x6b6b;

/**
 * The specification of a Gray-Scott world: two concentrations on a torus, updated synchronously from the Laplacian over the four neighbours and the reaction of one u and two v into three v, with u fed in and v removed.
 * @param values - A value for every parameter of the model.
 * @param seed - The seed of the world's generator.
 * @returns The world specification.
 */
export function reactionDiffusionSpec(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): WorldSpec {
  const size = Number(values.size);
  const feed = Number(values.feed);
  const kill = Number(values.kill);
  const space = createCubicLattice(
    [
      { size, wrap: true },
      { size, wrap: true },
    ],
    "von-neumann",
  );

  return {
    kinds: [
      {
        anchored: true,
        fields: { u: { initial: 1, type: "f64" }, v: { initial: 0, type: "f64" } },
        name: "cell",
      },
    ],
    seed,
    space,
    systems: [
      {
        kind: "cell",
        mode: "synchronous",
        name: "gray-scott",
        run: (mote, context) => {
          const u = mote.get("u");
          const v = mote.get("v");
          let laplacianU = -u * context.space.neighbours(mote.slot).length;
          let laplacianV = -v * context.space.neighbours(mote.slot).length;
          for (const neighbour of context.space.neighbours(mote.slot)) {
            laplacianU += context.read("cell", neighbour, "u");
            laplacianV += context.read("cell", neighbour, "v");
          }
          const reaction = u * v * v;
          mote.set("u", u + U_DIFFUSION * laplacianU - reaction + feed * (1 - u));
          mote.set("v", v + V_DIFFUSION * laplacianV + reaction - (feed + kill) * v);
        },
      },
    ],
  };
}

/**
 * The Gray-Scott reaction-diffusion system: a substance u is fed in and diffuses, and reacts with a second substance v (one u and two v become three v) that diffuses more slowly and is removed. A small square of v in a field of u grows into spots, stripes or other patterns depending on the feed and kill rates.
 */
export const reactionDiffusion = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const spec = reactionDiffusionSpec(values, seed);
    const world = createWorld(spec);
    const size = Number(values.size);
    const side = Math.max(SEED_SIDE_MIN, Math.round(size / SEED_SIDE_DIVISOR));
    const start = Math.floor((size - side) / 2);
    const noise = createRng(seed ^ INITIAL_STATE_SALT);
    for (let y = start; y < start + side; y++) {
      for (let x = start; x < start + side; x++) {
        const cell = x + y * size;
        world.write("cell", cell, "u", SEED_U);
        world.write("cell", cell, "v", SEED_V + SEED_NOISE * noise.nextFloat());
      }
    }
    const cells = spec.space.cellCount;

    return {
      layers: [
        { field: "v", kind: "cell", label: "Substance v", palette: "sequential", range: "auto" },
        { field: "u", kind: "cell", label: "Substance u", palette: "sequential", range: [0, 1] },
      ],
      metrics: () => {
        const meanV = world.total("cell", "v") / cells;
        let squares = 0;
        for (let cell = 0; cell < cells; cell++) {
          const deviation = world.read("cell", cell, "v") - meanV;
          squares += deviation * deviation;
        }

        return { meanU: world.total("cell", "u") / cells, meanV, varianceV: squares / cells };
      },
      space: spec.space,
      world,
    };
  },
  category: "lattice",
  defaults: { feed: SPOTS_FEED, kill: SPOTS_KILL, size: SIZE_DEFAULT },
  id: "reaction-diffusion",
  parameters: {
    feed: { kind: "real", max: RATE_MAX, min: 0 },
    kill: { kind: "real", max: RATE_MAX, min: 0 },
    size: { kind: "integer", max: SIZE_MAX, min: SIZE_MIN },
  },
  summary:
    "The Gray-Scott reaction-diffusion system: a seeded square of one substance spreads through a field of another, forming spots or stripes according to the feed and kill rates.",
  title: "Reaction-diffusion",
});
