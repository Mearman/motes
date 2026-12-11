import { createRng } from "../core/rng.ts";
import { createWorld } from "../core/world.ts";
import type { WorldSpec } from "../core/world-types.ts";
import type { ParameterValue } from "../search/parameter.ts";
import { defineModel } from "./define.ts";
import { squareTorus, torusDistance } from "./torus.ts";

const SIZE_MIN = 16;
const SIZE_MAX = 128;
const SIZE_DEFAULT = 32;
const BUGS_MAX = 500;
const BUGS_DEFAULT = 40;
const DRIVE_DEFAULT = 0.9;
const WIGGLE_DEFAULT = 0.1;
const TOLERANCE_MAX = 10;
const TOLERANCE_DEFAULT = 0.01;
const DIFFUSION_DEFAULT = 0.5;
const COOLING_MAX = 0.5;
const COOLING_DEFAULT = 0.02;
const RADIUS_DEFAULT = 4;
const SOURCE_HEAT = 100;
const BASELINE_TICKS = 100;
/** Separates the stream that scatters the initial bugs from the world's own stream, which no initial state may consume. */
const INITIAL_STATE_SALT = 0x4ea7;

/** The values of the parameters of the heat-seekers model. */
export interface HeatSeekersParameters {
  /** The side of the torus, in cells. */
  readonly size: number;
  /** The number of bugs. */
  readonly bugs: number;
  /** The probability that a bug climbs the temperature gradient rather than stepping at random. */
  readonly drive: number;
  /** The probability that a bug steps at random whatever the gradient. */
  readonly wiggle: number;
  /** The smallest rise in temperature a bug thinks worth a step. */
  readonly tolerance: number;
  /** The share of a cell's heat exchanged with its neighbours each tick. */
  readonly diffusion: number;
  /** The share of heat each cell loses to the surroundings each tick. */
  readonly cooling: number;
  /** How close to the source, in cells, a bug counts as having arrived. */
  readonly radius: number;
}

/**
 * Reads the heat-seekers parameters out of the values a model is built with.
 * @param values - A value for every parameter.
 * @returns The typed parameters.
 */
export function heatSeekersParameters(
  values: Readonly<Record<string, ParameterValue>>,
): HeatSeekersParameters {
  return {
    bugs: Number(values.bugs),
    cooling: Number(values.cooling),
    diffusion: Number(values.diffusion),
    drive: Number(values.drive),
    radius: Number(values.radius),
    size: Number(values.size),
    tolerance: Number(values.tolerance),
    wiggle: Number(values.wiggle),
  };
}

/**
 * The specification of the heat-seekers world: a heat field held at a fixed temperature in the middle cell, spreading to the neighbours and cooling, and bugs that step to the warmest neighbouring cell when it is warmer than their own by more than their tolerance, or at random. Heat is not conserved: the source supplies it and cooling removes it, so the field settles to a profile that falls away from the source.
 * @param values - A value for every parameter.
 * @param seed - The seed of the world's generator.
 * @returns The specification, with no bugs yet.
 */
export function heatSeekersWorldSpec(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): WorldSpec {
  const { cooling, diffusion, drive, tolerance, wiggle } = heatSeekersParameters(values);

  return {
    kinds: [
      {
        anchored: true,
        fields: { heat: { initial: 0, type: "f64" }, source: { initial: 0, type: "u8" } },
        name: "patch",
      },
      { anchored: false, fields: {}, name: "bug" },
    ],
    seed,
    space: squareTorus(heatSeekersParameters(values).size, "moore"),
    systems: [
      {
        kind: "bug",
        mode: "sequential",
        name: "seek",
        run: (mote, context) => {
          const cell = mote.cell;
          if (cell === undefined) {
            throw new RangeError("a bug has left the torus");
          }
          const around = context.space.neighbours(cell);
          let target = around[context.rng.nextInt(around.length)] ?? cell;
          if (context.rng.nextFloat() >= wiggle && context.rng.nextFloat() < drive) {
            const here = context.read("patch", cell, "heat");
            let warmest = here + tolerance;
            let best: number[] = [];
            for (const neighbour of around) {
              const heat = context.read("patch", neighbour, "heat");
              if (heat > warmest) {
                warmest = heat;
                best = [neighbour];
              } else if (heat === warmest && best.length > 0) {
                best.push(neighbour);
              }
            }
            target = best.length === 0 ? cell : (best[context.rng.nextInt(best.length)] ?? cell);
          }
          mote.moveTo(context.space.centreOf(target));
        },
      },
      {
        kind: "patch",
        mode: "synchronous",
        name: "spread",
        run: (mote, context) => {
          if (mote.get("source") === 1) {
            mote.set("heat", SOURCE_HEAT);

            return;
          }
          const around = context.space.neighbours(mote.slot);
          let neighbours = 0;
          for (const neighbour of around) {
            neighbours += context.read("patch", neighbour, "heat");
          }
          const mixed =
            mote.get("heat") * (1 - diffusion) + (diffusion * neighbours) / around.length;
          mote.set("heat", mixed * (1 - cooling));
        },
      },
    ],
  };
}

/**
 * Bugs that want to be warm climb the temperature gradient toward a heat source, with a random wiggle and a tolerance below which a rise is not worth a step. Without a drive they wander at random and only chance brings them near the source.
 */
export const heatSeekers = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const { bugs, radius, size } = heatSeekersParameters(values);
    const spec = heatSeekersWorldSpec(values, seed);
    const world = createWorld(spec);
    const centre = Math.floor(size / 2);
    const sourceCell = spec.space.cellContaining([centre, centre]) ?? 0;
    world.write("patch", sourceCell, "source", 1);
    world.write("patch", sourceCell, "heat", SOURCE_HEAT);
    const scatter = createRng(seed ^ INITIAL_STATE_SALT);
    for (let index = 0; index < bugs; index++) {
      world.spawn("bug", {
        position: [scatter.nextInt(size), scatter.nextInt(size)],
      });
    }

    return {
      layers: [
        {
          field: "heat",
          kind: "patch",
          label: "Temperature",
          palette: "sequential",
          range: [0, SOURCE_HEAT],
        },
      ],
      metrics: () => {
        let near = 0;
        let temperature = 0;
        for (let slot = 0; slot < world.count("bug"); slot++) {
          const [x = 0, y = 0] = world.positionOf("bug", slot);
          if (torusDistance({ x, y }, { x: centre, y: centre }, size) <= radius) {
            near += 1;
          }
          const cell = spec.space.cellContaining([x, y]) ?? 0;
          temperature += world.read("patch", cell, "heat");
        }
        const count = Math.max(world.count("bug"), 1);

        return { meanTemperature: temperature / count, nearSource: near / count };
      },
      space: spec.space,
      world,
    };
  },
  category: "collective",
  defaults: {
    bugs: BUGS_DEFAULT,
    cooling: COOLING_DEFAULT,
    diffusion: DIFFUSION_DEFAULT,
    drive: DRIVE_DEFAULT,
    radius: RADIUS_DEFAULT,
    size: SIZE_DEFAULT,
    tolerance: TOLERANCE_DEFAULT,
    wiggle: WIGGLE_DEFAULT,
  },
  id: "heat-seekers",
  parameters: {
    bugs: { kind: "integer", max: BUGS_MAX, min: 1 },
    cooling: { kind: "real", max: COOLING_MAX, min: 0 },
    diffusion: { kind: "real", max: 1, min: 0 },
    drive: { kind: "real", max: 1, min: 0 },
    radius: { kind: "real", max: SIZE_MAX, min: 1 },
    size: { kind: "integer", max: SIZE_MAX, min: SIZE_MIN },
    tolerance: { kind: "real", max: TOLERANCE_MAX, min: 0 },
    wiggle: { kind: "real", max: 1, min: 0 },
  },
  summary:
    "Bugs climb the temperature gradient of a diffusing, cooling heat field to its source, with a tolerance and a random wiggle.",
  title: "Heat seekers",
});
