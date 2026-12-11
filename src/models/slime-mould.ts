import { exp } from "../core/math.ts";
import { createRng } from "../core/rng.ts";
import { createWorld } from "../core/world.ts";
import type { WorldSpec } from "../core/world-types.ts";
import type { ParameterValue } from "../search/parameter.ts";
import { defineModel } from "./define.ts";
import { groupSizes, meanNearestNeighbour, squareTorus } from "./torus.ts";
import type { Point } from "./torus.ts";

const SIZE_MIN = 16;
const SIZE_MAX = 128;
const SIZE_DEFAULT = 32;
const CELLS_MAX = 500;
const CELLS_DEFAULT = 80;
const SENSITIVITY_MAX = 20;
const SENSITIVITY_DEFAULT = 0.4;
const DEPOSIT_MAX = 10;
const DEPOSIT_DEFAULT = 1;
const DIFFUSION_DEFAULT = 0.5;
const EVAPORATION_MAX = 0.5;
const EVAPORATION_DEFAULT = 0.05;
const BASELINE_TICKS = 100;
/** Cells in neighbouring or the same grid cells, at most this far apart in cell units, belong to one aggregate. */
const AGGREGATE_LINK = 1.5;
/** Separates the stream that scatters the initial cells from the world's own stream, which no initial state may consume. */
const INITIAL_STATE_SALT = 0x51a1;

/** The values of the parameters of the slime-mould model. */
export interface SlimeMouldParameters {
  /** The side of the torus, in cells. */
  readonly size: number;
  /** The number of slime-mould cells. */
  readonly cells: number;
  /** How strongly a cell prefers the more concentrated of the places it can step to. Zero is a random walk. */
  readonly sensitivity: number;
  /** The chemical each cell deposits where it stands every tick. */
  readonly deposit: number;
  /** The share of a patch's chemical exchanged with its neighbours each tick. */
  readonly diffusion: number;
  /** The share of the chemical that evaporates from each patch each tick. */
  readonly evaporation: number;
}

/**
 * Reads the slime-mould parameters out of the values a model is built with.
 * @param values - A value for every parameter.
 * @returns The typed parameters.
 */
export function slimeMouldParameters(
  values: Readonly<Record<string, ParameterValue>>,
): SlimeMouldParameters {
  return {
    cells: Number(values.cells),
    deposit: Number(values.deposit),
    diffusion: Number(values.diffusion),
    evaporation: Number(values.evaporation),
    sensitivity: Number(values.sensitivity),
    size: Number(values.size),
  };
}

/**
 * The specification of the slime-mould world: cells that each step to the place among their own and their neighbours' with probability rising exponentially with its chemical concentration, and a chemical that every cell deposits where it stands, that diffuses to the neighbouring patches and that evaporates.
 * @param values - A value for every parameter.
 * @param seed - The seed of the world's generator.
 * @returns The specification, with no slime-mould cells yet.
 */
export function slimeMouldWorldSpec(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): WorldSpec {
  const { deposit, diffusion, evaporation, sensitivity, size } = slimeMouldParameters(values);

  return {
    kinds: [
      { anchored: true, fields: { chemical: { initial: 0, type: "f64" } }, name: "patch" },
      { anchored: false, fields: {}, name: "slime" },
    ],
    seed,
    space: squareTorus(size, "moore"),
    systems: [
      {
        kind: "slime",
        mode: "sequential",
        name: "crawl",
        run: (mote, context) => {
          const cell = mote.cell;
          if (cell === undefined) {
            throw new RangeError("a slime-mould cell has left the torus");
          }
          const options = [cell, ...context.space.neighbours(cell)];
          const levels = options.map((option) => context.read("patch", option, "chemical"));
          const strongest = Math.max(...levels);
          const weights = levels.map((level) => exp(sensitivity * (level - strongest)));
          let remaining =
            context.rng.nextFloat() * weights.reduce((sum, weight) => sum + weight, 0);
          let chosen = cell;
          for (const [index, weight] of weights.entries()) {
            chosen = options[index] ?? cell;
            remaining -= weight;
            if (remaining < 0) {
              break;
            }
          }
          mote.moveTo(context.space.centreOf(chosen));
        },
      },
      {
        kind: "patch",
        mode: "synchronous",
        name: "diffuse",
        run: (mote, context) => {
          const around = context.space.neighbours(mote.slot);
          let neighbours = 0;
          for (const neighbour of around) {
            neighbours += context.read("patch", neighbour, "chemical");
          }
          const mixed =
            mote.get("chemical") * (1 - diffusion) + (diffusion * neighbours) / around.length;
          mote.set(
            "chemical",
            mixed * (1 - evaporation) + deposit * context.occupants("slime", mote.slot).length,
          );
        },
      },
    ],
  };
}

/**
 * Slime-mould cells deposit a chemical that diffuses and evaporates, and crawl toward higher concentrations with noise. Above a critical sensitivity the cells aggregate into a few clumps; at zero they wander without ever gathering.
 */
export const slimeMould = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const { cells, size } = slimeMouldParameters(values);
    const spec = slimeMouldWorldSpec(values, seed);
    const world = createWorld(spec);
    const scatter = createRng(seed ^ INITIAL_STATE_SALT);
    for (let index = 0; index < cells; index++) {
      world.spawn("slime", { position: [scatter.nextInt(size), scatter.nextInt(size)] });
    }

    return {
      layers: [
        {
          field: "chemical",
          kind: "patch",
          label: "Chemical",
          palette: "sequential",
          range: "auto",
        },
      ],
      metrics: () => {
        const points: Point[] = Array.from({ length: world.count("slime") }, (_, slot) => {
          const [x = 0, y = 0] = world.positionOf("slime", slot);

          return { x, y };
        });
        const largest = groupSizes(points, size, AGGREGATE_LINK)[0] ?? 0;

        return {
          largestAggregate: largest / Math.max(points.length, 1),
          meanNearestNeighbour: meanNearestNeighbour(points, size),
        };
      },
      space: spec.space,
      world,
    };
  },
  category: "collective",
  defaults: {
    cells: CELLS_DEFAULT,
    deposit: DEPOSIT_DEFAULT,
    diffusion: DIFFUSION_DEFAULT,
    evaporation: EVAPORATION_DEFAULT,
    sensitivity: SENSITIVITY_DEFAULT,
    size: SIZE_DEFAULT,
  },
  id: "slime-mould",
  parameters: {
    cells: { kind: "integer", max: CELLS_MAX, min: 2 },
    deposit: { kind: "real", max: DEPOSIT_MAX, min: 0 },
    diffusion: { kind: "real", max: 1, min: 0 },
    evaporation: { kind: "real", max: EVAPORATION_MAX, min: 0 },
    sensitivity: { kind: "real", max: SENSITIVITY_MAX, min: 0 },
    size: { kind: "integer", max: SIZE_MAX, min: SIZE_MIN },
  },
  summary:
    "Slime-mould cells deposit a diffusing, evaporating chemical and crawl toward higher concentrations, aggregating above a critical sensitivity.",
  title: "Slime mould",
});
