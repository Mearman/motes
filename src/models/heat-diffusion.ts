import { createCubicLattice } from "../core/cubic-lattice.ts";
import { exactPowerOfTwo } from "../core/math.ts";
import { createRng } from "../core/rng.ts";
import { createWorld } from "../core/world.ts";
import { defineModel } from "./define.ts";
import type { WorldSpec } from "../core/world-types.ts";
import type { ParameterValue } from "../search/parameter.ts";

const SIZE_MIN = 8;
const SIZE_MAX = 256;
const SIZE_DEFAULT = 32;
/** The most conductivity a von Neumann cell can have per neighbour while the hottest cell still never rises: its four neighbours together take at most the whole difference. */
const CONDUCTIVITY_MAX = 0.25;
const CONDUCTIVITY_DEFAULT = 0.2;
const HEAT_MAX = 1_000_000;
const HEAT_DEFAULT = 1000;
const HOT_FRACTION_DEFAULT = 0.05;
const BASELINE_TICKS = 200;
const QUANTUM_EXPONENT = -10;
/** The smallest amount of heat a transfer moves: a power of two, so that every temperature stays a multiple of it and sums are exact. */
export const HEAT_QUANTUM = exactPowerOfTwo(QUANTUM_EXPONENT);
/** Separates the stream that scatters the initial hot cells from the world's own stream, which no initial state may consume. */
const INITIAL_STATE_SALT = 0x7a7a;

/**
 * The specification of a heat diffusion world: a conserved temperature on a lattice that either wraps or has insulated edges, and a synchronous system in which each cell offers a share of its excess over every cooler neighbour.
 * @param values - A value for every parameter of the model.
 * @param seed - The seed of the world's generator.
 * @returns The world specification.
 */
export function heatDiffusionSpec(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): WorldSpec {
  const size = Number(values.size);
  const conductivity = Number(values.conductivity);
  const wrap = values.boundary === "periodic";
  const space = createCubicLattice(
    [
      { size, wrap },
      { size, wrap },
    ],
    "von-neumann",
  );

  return {
    kinds: [
      {
        anchored: true,
        fields: { temperature: { initial: 0, quantum: HEAT_QUANTUM, type: "f64" } },
        name: "cell",
      },
    ],
    seed,
    space,
    systems: [
      {
        kind: "cell",
        mode: "synchronous",
        name: "conduction",
        run: (mote, context) => {
          const own = mote.get("temperature");
          for (const neighbour of context.space.neighbours(mote.slot)) {
            const excess = own - context.read("cell", neighbour, "temperature");
            if (excess > 0) {
              context.transfer("temperature", mote.slot, neighbour, conductivity * excess);
            }
          }
        },
      },
    ],
  };
}

/**
 * Heat conduction on a square lattice. Each tick every cell passes a share, the conductivity, of its excess temperature over each cooler neighbour to that neighbour, all cells acting on the temperatures at the start of the tick. Heat is only moved, in multiples of a power of two, so the total is exactly conserved; with a periodic boundary nothing leaves, and with an insulating one the edge cells simply have fewer neighbours.
 */
export const heatDiffusion = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const spec = heatDiffusionSpec(values, seed);
    const world = createWorld(spec);
    const size = Number(values.size);
    const heat = Number(values.heat);
    if (values.start === "random") {
      const hotFraction = Number(values.hotFraction);
      const scatter = createRng(seed ^ INITIAL_STATE_SALT);
      for (let cell = 0; cell < spec.space.cellCount; cell++) {
        if (scatter.nextFloat() < hotFraction) {
          world.write("cell", cell, "temperature", heat);
        }
      }
    } else {
      const middle = Math.floor(size / 2);
      world.write("cell", middle + middle * size, "temperature", heat);
    }

    return {
      layers: [
        {
          field: "temperature",
          kind: "cell",
          label: "Temperature",
          palette: "sequential",
          range: "auto",
        },
      ],
      metrics: () => {
        let hottest = -Infinity;
        let coolest = Infinity;
        for (let cell = 0; cell < spec.space.cellCount; cell++) {
          const temperature = world.read("cell", cell, "temperature");
          hottest = Math.max(hottest, temperature);
          coolest = Math.min(coolest, temperature);
        }

        return {
          coolest,
          hottest,
          spread: hottest - coolest,
          total: world.total("cell", "temperature"),
        };
      },
      space: spec.space,
      world,
    };
  },
  category: "lattice",
  defaults: {
    boundary: "periodic",
    conductivity: CONDUCTIVITY_DEFAULT,
    heat: HEAT_DEFAULT,
    hotFraction: HOT_FRACTION_DEFAULT,
    size: SIZE_DEFAULT,
    start: "spot",
  },
  id: "heat-diffusion",
  parameters: {
    boundary: { choices: ["periodic", "insulating"], kind: "choice" },
    conductivity: { kind: "real", max: CONDUCTIVITY_MAX, min: 0 },
    heat: { kind: "integer", max: HEAT_MAX, min: 1 },
    hotFraction: { kind: "real", max: 1, min: 0 },
    size: { kind: "integer", max: SIZE_MAX, min: SIZE_MIN },
    start: { choices: ["spot", "random"], kind: "choice" },
  },
  summary:
    "Heat conducting between neighbouring cells of a lattice from a hot spot or random hot cells, with the total heat exactly conserved and the temperature evening out.",
  title: "Heat diffusion",
});
