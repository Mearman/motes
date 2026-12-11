import { createWorld } from "../core/world.ts";
import type { World, WorldSpec } from "../core/world-types.ts";
import type { ParameterValue } from "../search/parameter.ts";
import { defineModel } from "./define.ts";
import { squareTorus, torusDistance, wrapDelta } from "./torus.ts";
import type { Point } from "./torus.ts";

const SIZE_MIN = 16;
const SIZE_MAX = 96;
const SIZE_DEFAULT = 32;
const ANTS_MAX = 300;
const ANTS_DEFAULT = 30;
const DEPOSIT_MAX = 100;
const DEPOSIT_DEFAULT = 10;
const TRAIL_DECAY_DEFAULT = 0.6;
const DIFFUSION_DEFAULT = 0.3;
const EVAPORATION_MAX = 0.5;
const EVAPORATION_DEFAULT = 0.05;
const WIGGLE_DEFAULT = 0.2;
const FOOD_MAX = 20;
const FOOD_DEFAULT = 5;
const BASELINE_TICKS = 300;
/** Where the nest and the food piles are, as fractions of the side of the torus. */
const MIDDLE = 0.5;
const EAST = 0.85;
const WEST = 0.2;
const NORTH = 0.2;
const SOUTH = 0.85;
const WEST_OF_MIDDLE = 0.3;
const PILE_CENTRES: readonly Readonly<Point>[] = [
  { x: EAST, y: MIDDLE },
  { x: WEST, y: NORTH },
  { x: WEST_OF_MIDDLE, y: SOUTH },
];
/** The Chebyshev radius, in cells, of the nest and of each food pile. */
const NEST_RADIUS = 1;
const PILE_RADIUS = 1;
/** An ant ignores a trail weaker than this, which is only the diffusing tail of one. */
const SNIFF_MIN = 0.05;
/** The tick no ant has picked food up at. */
const NEVER = -1;

/** The values of the parameters of the ant-foraging model. */
export interface AntForagingParameters {
  /** The side of the torus, in cells. */
  readonly size: number;
  /** The number of ants. */
  readonly ants: number;
  /** The strength of the trail an ant lays where it picks food up. Zero disables the pheromone. */
  readonly deposit: number;
  /** The share of its strength a laden ant's trail keeps each step, so trails are strongest near the food. */
  readonly trailDecay: number;
  /** The share of a patch's pheromone exchanged with its neighbours each tick. */
  readonly diffusion: number;
  /** The share of the pheromone that evaporates from each patch each tick. */
  readonly evaporation: number;
  /** The probability that an ant searching for food steps at random rather than up the pheromone gradient. */
  readonly wiggle: number;
  /** The food in each cell of a pile at the start. */
  readonly food: number;
}

/**
 * Reads the ant-foraging parameters out of the values a model is built with.
 * @param values - A value for every parameter.
 * @returns The typed parameters.
 */
export function antForagingParameters(
  values: Readonly<Record<string, ParameterValue>>,
): AntForagingParameters {
  return {
    ants: Number(values.ants),
    deposit: Number(values.deposit),
    diffusion: Number(values.diffusion),
    evaporation: Number(values.evaporation),
    food: Number(values.food),
    size: Number(values.size),
    trailDecay: Number(values.trailDecay),
    wiggle: Number(values.wiggle),
  };
}

/**
 * The specification of the ant-foraging world. Ants leave the nest, wander until they stand on food, take one unit and carry it home by climbing the nest's scent, laying a trail of pheromone whose strength fades with each step. The pheromone diffuses and evaporates on the patches, and ants that are not carrying climb it. An ant only writes itself, so it stamps the tick of a pickup and the patches settle the food in a second pass; an ant counts the pickups already stamped on its cell this tick, so no unit is taken twice.
 * @param values - A value for every parameter.
 * @param seed - The seed of the world's generator.
 * @returns The specification, with no ants yet and no food laid out.
 */
export function antForagingWorldSpec(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): WorldSpec {
  const { diffusion, evaporation, trailDecay, wiggle } = antForagingParameters(values);
  const { deposit } = antForagingParameters(values);

  return {
    kinds: [
      {
        anchored: true,
        fields: {
          chemical: { initial: 0, type: "f64" },
          food: { initial: 0, type: "i32" },
          nest: { initial: 0, type: "u8" },
          scent: { initial: 0, type: "f64" },
        },
        name: "patch",
      },
      {
        anchored: false,
        fields: {
          carrying: { initial: 0, type: "u8" },
          delivered: { initial: 0, type: "i32" },
          pickedAt: { initial: NEVER, type: "i32" },
          strength: { initial: 0, type: "f64" },
        },
        name: "ant",
      },
    ],
    seed,
    space: squareTorus(antForagingParameters(values).size, "moore"),
    systems: [
      {
        kind: "ant",
        mode: "sequential",
        name: "forage",
        run: (mote, context) => {
          const cell = mote.cell;
          if (cell === undefined) {
            throw new RangeError("an ant has left the torus");
          }
          const around = context.space.neighbours(cell);
          const randomStep = (): number => around[context.rng.nextInt(around.length)] ?? cell;
          // The neighbours that score highest, ties kept so the choice among them is random.
          const best = (score: (neighbour: number) => number): number[] => {
            let top = Number.NEGATIVE_INFINITY;
            let chosen: number[] = [];
            for (const neighbour of around) {
              const value = score(neighbour);
              if (value > top) {
                top = value;
                chosen = [neighbour];
              } else if (value === top) {
                chosen.push(neighbour);
              }
            }

            return chosen;
          };
          const pick = (options: readonly number[]): number =>
            options[context.rng.nextInt(options.length)] ?? cell;

          if (mote.get("carrying") === 1) {
            if (context.read("patch", cell, "nest") === 1) {
              mote.set("carrying", 0);
              mote.set("delivered", mote.get("delivered") + 1);
              mote.set("strength", 0);

              return;
            }
            mote.set("strength", mote.get("strength") * trailDecay);
            const home = pick(best((neighbour) => context.read("patch", neighbour, "scent")));
            mote.moveTo(context.space.centreOf(home));

            return;
          }
          let claimed = 0;
          for (const other of context.occupants("ant", cell)) {
            claimed += context.read("ant", other, "pickedAt") === context.tick ? 1 : 0;
          }
          if (context.read("patch", cell, "food") - claimed > 0) {
            mote.set("carrying", 1);
            mote.set("pickedAt", context.tick);
            mote.set("strength", deposit);

            return;
          }
          const level = (neighbour: number): number => context.read("patch", neighbour, "chemical");
          const uphill = best(level);
          const target =
            context.rng.nextFloat() < wiggle ||
            level(pick(uphill)) < Math.max(SNIFF_MIN, context.read("patch", cell, "chemical"))
              ? randomStep()
              : pick(uphill);
          mote.moveTo(context.space.centreOf(target));
        },
      },
      {
        kind: "patch",
        mode: "synchronous",
        name: "ground",
        run: (mote, context) => {
          let taken = 0;
          let laid = 0;
          for (const other of context.occupants("ant", mote.slot)) {
            taken += context.read("ant", other, "pickedAt") === context.tick ? 1 : 0;
            laid +=
              context.read("ant", other, "carrying") === 1
                ? context.read("ant", other, "strength")
                : 0;
          }
          const around = context.space.neighbours(mote.slot);
          let neighbours = 0;
          for (const neighbour of around) {
            neighbours += context.read("patch", neighbour, "chemical");
          }
          const mixed =
            mote.get("chemical") * (1 - diffusion) + (diffusion * neighbours) / around.length;
          mote.set("chemical", mixed * (1 - evaporation) + laid);
          mote.set("food", mote.get("food") - taken);
        },
      },
    ],
  };
}

/** The distance in whole cells, counting a diagonal step as one, between two points of a torus. */
function chebyshev(a: Readonly<Point>, b: Readonly<Point>, size: number): number {
  return Math.max(Math.abs(wrapDelta(b.x - a.x, size)), Math.abs(wrapDelta(b.y - a.y, size)));
}

/** The food that is not yet in the nest: on the ground and in the mandibles of ants. */
function outsideNest(world: Readonly<World>): number {
  return world.total("patch", "food") + world.total("ant", "carrying");
}

/**
 * Ants forage from a nest for food piles. A laden ant lays pheromone on its way home, strongest near the food, so the ants that follow it find the food faster than those that search alone. The food is conserved: what is in the nest, in the mandibles of ants and on the ground always adds up to what there was at the start.
 */
export const antForaging = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const { ants, food, size } = antForagingParameters(values);
    const spec = antForagingWorldSpec(values, seed);
    const world = createWorld(spec);
    const nestCentre = { x: size * MIDDLE, y: size * MIDDLE };
    const nestCell = spec.space.cellContaining([nestCentre.x, nestCentre.y]) ?? 0;
    const piles = PILE_CENTRES.map((pile) => ({
      x: Math.round(pile.x * size),
      y: Math.round(pile.y * size),
    }));
    for (let cell = 0; cell < spec.space.cellCount; cell++) {
      const [x = 0, y = 0] = spec.space.centreOf(cell);
      world.write("patch", cell, "scent", -torusDistance({ x, y }, nestCentre, size));
      world.write(
        "patch",
        cell,
        "nest",
        chebyshev({ x, y }, nestCentre, size) <= NEST_RADIUS ? 1 : 0,
      );
      if (piles.some((pile) => chebyshev({ x, y }, pile, size) <= PILE_RADIUS)) {
        world.write("patch", cell, "food", food);
      }
    }
    for (let index = 0; index < ants; index++) {
      world.spawn("ant", { position: spec.space.centreOf(nestCell) });
    }

    return {
      layers: [
        {
          field: "chemical",
          kind: "patch",
          label: "Pheromone",
          palette: "sequential",
          range: "auto",
        },
        { field: "food", kind: "patch", label: "Food", palette: "sequential", range: [0, food] },
      ],
      metrics: () => ({
        foodCarried: world.total("ant", "carrying"),
        foodInNest: world.total("ant", "delivered"),
        foodRemaining: outsideNest(world),
      }),
      space: spec.space,
      world,
    };
  },
  category: "collective",
  defaults: {
    ants: ANTS_DEFAULT,
    deposit: DEPOSIT_DEFAULT,
    diffusion: DIFFUSION_DEFAULT,
    evaporation: EVAPORATION_DEFAULT,
    food: FOOD_DEFAULT,
    size: SIZE_DEFAULT,
    trailDecay: TRAIL_DECAY_DEFAULT,
    wiggle: WIGGLE_DEFAULT,
  },
  id: "ant-foraging",
  parameters: {
    ants: { kind: "integer", max: ANTS_MAX, min: 1 },
    deposit: { kind: "real", max: DEPOSIT_MAX, min: 0 },
    diffusion: { kind: "real", max: 1, min: 0 },
    evaporation: { kind: "real", max: EVAPORATION_MAX, min: 0 },
    food: { kind: "integer", max: FOOD_MAX, min: 1 },
    size: { kind: "integer", max: SIZE_MAX, min: SIZE_MIN },
    trailDecay: { kind: "real", max: 1, min: 0 },
    wiggle: { kind: "real", max: 1, min: 0 },
  },
  summary:
    "Ants search for food piles and carry it to the nest, laying a pheromone trail that diffuses and evaporates and that other ants climb.",
  title: "Ant foraging",
});
