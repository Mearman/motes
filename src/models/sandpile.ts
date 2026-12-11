import { createCubicLattice } from "../core/cubic-lattice.ts";
import { exactPowerOfTwo } from "../core/math.ts";
import { createWorld } from "../core/world.ts";
import { defineModel } from "./define.ts";
import type { Space } from "../core/topology.ts";
import type { WorldSpec } from "../core/world-types.ts";
import type { ParameterValue } from "../search/parameter.ts";

const SIZE_MIN = 4;
const SIZE_MAX = 128;
const SIZE_DEFAULT = 24;
const BASELINE_TICKS = 2000;
const RESERVOIR_EXPONENT = 30;
/** A cell holding at least this many grains topples, giving one to each of its four neighbours. */
export const TOPPLING_THRESHOLD = 4;
/** The cell that holds the grains yet to be added. It is a corner of the sink ring, which no toppling reaches. */
export const RESERVOIR_CELL = 0;
/** The grains the reservoir starts with: a power of two, so every balance stays an exact integer. */
export const RESERVOIR_GRAINS = exactPowerOfTwo(RESERVOIR_EXPONENT);
/** The grain is a whole number, the smallest amount a transfer can move. */
const GRAIN = 1;

/**
 * Whether a cell belongs to the pile rather than to the sink ring around it.
 * @param space - The space of the world.
 * @param cell - A cell.
 * @param size - The side of the pile.
 * @returns True for the cells that can topple.
 */
export function isPileCell(space: Space, cell: number, size: number): boolean {
  const [x = 0, y = 0] = space.centreOf(cell);

  return x >= 1 && x <= size && y >= 1 && y <= size;
}

/**
 * The cell at a position of the pile.
 * @param size - The side of the pile.
 * @param x - The column, from 0 at the left edge of the pile.
 * @param y - The row, from 0 at the top edge of the pile.
 * @returns The cell index in the lattice, whose sink ring adds one cell on every side.
 */
export function pileCell(size: number, x: number, y: number): number {
  return x + 1 + (y + 1) * (size + 2);
}

/**
 * The specification of a sandpile world: a square pile inside a ring of sink cells, a reservoir of grains in a corner of the ring, a system that adds one grain to the pile whenever it is stable and a system that topples every unstable cell at once.
 * @param values - A value for every parameter of the model.
 * @param seed - The seed of the world's generator.
 * @returns The world specification.
 */
export function sandpileSpec(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): WorldSpec {
  const size = Number(values.size);
  const centre = values.drive === "centre";
  const side = size + 2;
  const space = createCubicLattice(
    [
      { size: side, wrap: false },
      { size: side, wrap: false },
    ],
    "von-neumann",
  );

  return {
    kinds: [
      {
        anchored: true,
        fields: {
          grains: { initial: 0, quantum: GRAIN, type: "f64" },
          toppled: { initial: 0, type: "u8" },
          topplings: { initial: 0, type: "i32" },
        },
        name: "cell",
      },
    ],
    seed,
    space,
    systems: [
      {
        kind: "cell",
        mode: "synchronous",
        name: "drive",
        run: (mote, context) => {
          if (mote.slot !== RESERVOIR_CELL) {
            return;
          }
          for (let cell = 0; cell < space.cellCount; cell++) {
            if (
              isPileCell(space, cell, size) &&
              context.read("cell", cell, "grains") >= TOPPLING_THRESHOLD
            ) {
              return;
            }
          }
          const target = centre
            ? pileCell(size, Math.floor(size / 2), Math.floor(size / 2))
            : pileCell(size, context.rng.nextInt(size), context.rng.nextInt(size));
          context.transfer("grains", RESERVOIR_CELL, target, GRAIN);
        },
      },
      {
        kind: "cell",
        mode: "synchronous",
        name: "topple",
        run: (mote, context) => {
          const unstable =
            isPileCell(space, mote.slot, size) && mote.get("grains") >= TOPPLING_THRESHOLD;
          mote.set("toppled", unstable ? 1 : 0);
          if (!unstable) {
            return;
          }
          mote.set("topplings", mote.get("topplings") + 1);
          for (const neighbour of context.space.neighbours(mote.slot)) {
            context.transfer("grains", mote.slot, neighbour, GRAIN);
          }
        },
      },
    ],
  };
}

/**
 * The Bak-Tang-Wiesenfeld sandpile on a square pile. Grains are added one at a time, at random or at the centre, whenever the pile is stable. A cell holding four or more grains topples, giving one to each neighbour, and every unstable cell topples at once each tick. Grains that reach the ring of sink cells around the pile are lost to it, and grains are only ever moved, so every grain is accounted for exactly.
 */
export const sandpile = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const spec = sandpileSpec(values, seed);
    const world = createWorld(spec);
    const size = Number(values.size);
    world.write("cell", RESERVOIR_CELL, "grains", RESERVOIR_GRAINS);

    return {
      layers: [
        {
          field: "grains",
          kind: "cell",
          label: "Grains",
          palette: "sequential",
          range: [0, TOPPLING_THRESHOLD],
        },
      ],
      metrics: () => {
        let pile = 0;
        let sunk = 0;
        for (let cell = 0; cell < spec.space.cellCount; cell++) {
          const grains = world.read("cell", cell, "grains");
          if (isPileCell(spec.space, cell, size)) {
            pile += grains;
          } else if (cell !== RESERVOIR_CELL) {
            sunk += grains;
          }
        }

        return {
          avalanche: world.total("cell", "toppled"),
          grains: pile,
          lost: sunk,
          topplings: world.total("cell", "topplings"),
        };
      },
      space: spec.space,
      world,
    };
  },
  category: "lattice",
  defaults: { drive: "random", size: SIZE_DEFAULT },
  id: "sandpile",
  parameters: {
    drive: { choices: ["random", "centre"], kind: "choice" },
    size: { kind: "integer", max: SIZE_MAX, min: SIZE_MIN },
  },
  summary:
    "The Bak-Tang-Wiesenfeld sandpile: grains are added one at a time and a cell with four or more grains topples one to each neighbour, producing avalanches of every size.",
  title: "Sandpile",
});
