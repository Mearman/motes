import { createRng } from "../core/rng.ts";
import { createWorld } from "../core/world.ts";
import type { Context, World, WorldSpec } from "../core/world-types.ts";
import type { ParameterValue } from "../search/parameter.ts";
import { defineModel } from "./define.ts";
import { squareTorus } from "./torus.ts";

const SIZE_MIN = 8;
const SIZE_MAX = 128;
const SIZE_DEFAULT = 24;
const TERMITES_MAX = 500;
const TERMITES_DEFAULT = 40;
const DENSITY_MAX = 0.5;
const DENSITY_DEFAULT = 0.2;
const BASELINE_TICKS = 200;
/** A termite whose last action was never: no tick equals it. */
const NEVER = -1;
const NO_ACTION = 0;
const PICKED_UP = 1;
const PUT_DOWN = 2;
/** Separates the stream that scatters the initial chips and termites from the world's own stream, which no initial state may consume. */
const INITIAL_STATE_SALT = 0x7e51;

/** The values of the parameters of the termites model. */
export interface TermitesParameters {
  /** The side of the torus, in cells. */
  readonly size: number;
  /** The number of termites. */
  readonly termites: number;
  /** The share of cells that hold a wood chip at the start. */
  readonly density: number;
}

/**
 * Reads the termites parameters out of the values a model is built with.
 * @param values - A value for every parameter.
 * @returns The typed parameters.
 */
export function termitesParameters(
  values: Readonly<Record<string, ParameterValue>>,
): TermitesParameters {
  return {
    density: Number(values.density),
    size: Number(values.size),
    termites: Number(values.termites),
  };
}

/**
 * How many chips a cell holds once the actions termites have already taken this tick are counted: a chip picked up where the termite stands is gone, a chip put down on the cell from the termite's own or a neighbouring cell is there. Only termites that acted this tick count, so two termites cannot take the same chip or fill the same cell.
 */
function chipsAfterActions(context: Context, cell: number): number {
  let chips = context.read("patch", cell, "chip");
  for (const other of context.occupants("termite", cell)) {
    if (
      context.read("termite", other, "actionTick") === context.tick &&
      context.read("termite", other, "action") === PICKED_UP
    ) {
      chips -= 1;
    }
  }
  for (const near of [cell, ...context.space.neighbours(cell)]) {
    for (const other of context.occupants("termite", near)) {
      if (
        context.read("termite", other, "actionTick") === context.tick &&
        context.read("termite", other, "action") === PUT_DOWN &&
        context.read("termite", other, "dropCell") === cell
      ) {
        chips += 1;
      }
    }
  }

  return chips;
}

/**
 * The specification of the termites world: termites wander over a torus of cells that each hold a wood chip or not. A termite with empty hands that stands on a chip picks it up; one carrying a chip that stands on another puts its own down on a free neighbouring cell. Termites only write themselves, so each records its action and the chip cells settle the books in a second pass; a termite reads the actions already taken this tick, so no chip is taken twice and none is lost.
 * @param values - A value for every parameter.
 * @param seed - The seed of the world's generator.
 * @returns The specification, with no termites and no chips yet.
 */
export function termitesWorldSpec(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): WorldSpec {
  return {
    kinds: [
      { anchored: true, fields: { chip: { initial: 0, type: "u8" } }, name: "patch" },
      {
        anchored: false,
        fields: {
          action: { initial: NO_ACTION, type: "u8" },
          actionTick: { initial: NEVER, type: "i32" },
          carrying: { initial: 0, type: "u8" },
          dropCell: { initial: 0, type: "i32" },
        },
        name: "termite",
      },
    ],
    seed,
    space: squareTorus(termitesParameters(values).size, "moore"),
    systems: [
      {
        kind: "termite",
        mode: "sequential",
        name: "forage",
        run: (mote, context) => {
          const cell = mote.cell;
          if (cell === undefined) {
            throw new RangeError("a termite has left the torus");
          }
          const around = context.space.neighbours(cell);
          const here = around[context.rng.nextInt(around.length)] ?? cell;
          mote.moveTo(context.space.centreOf(here));
          if (chipsAfterActions(context, here) === 0) {
            return;
          }
          if (mote.get("carrying") === 0) {
            mote.set("carrying", 1);
            mote.set("action", PICKED_UP);
            mote.set("actionTick", context.tick);

            return;
          }
          const free = context.space
            .neighbours(here)
            .filter((neighbour) => chipsAfterActions(context, neighbour) === 0);
          const target = free[context.rng.nextInt(Math.max(free.length, 1))];
          if (target !== undefined) {
            mote.set("carrying", 0);
            mote.set("action", PUT_DOWN);
            mote.set("actionTick", context.tick);
            mote.set("dropCell", target);
          }
        },
      },
      {
        kind: "patch",
        mode: "synchronous",
        name: "settle",
        run: (mote, context) => {
          let chips = mote.get("chip");
          for (const near of [mote.slot, ...context.space.neighbours(mote.slot)]) {
            for (const other of context.occupants("termite", near)) {
              if (context.read("termite", other, "actionTick") !== context.tick) {
                continue;
              }
              const action = context.read("termite", other, "action");
              if (action === PICKED_UP && near === mote.slot) {
                chips -= 1;
              } else if (
                action === PUT_DOWN &&
                context.read("termite", other, "dropCell") === mote.slot
              ) {
                chips += 1;
              }
            }
          }
          mote.set("chip", chips);
        },
      },
    ],
  };
}

function piles(world: Readonly<World>, space: WorldSpec["space"]): number[] {
  const seen = new Set<number>();
  const sizes: number[] = [];
  for (let start = 0; start < space.cellCount; start++) {
    if (world.read("patch", start, "chip") === 0 || seen.has(start)) {
      continue;
    }
    seen.add(start);
    const pending = [start];
    let size = 0;
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      size += 1;
      for (const neighbour of space.neighbours(next)) {
        if (world.read("patch", neighbour, "chip") === 1 && !seen.has(neighbour)) {
          seen.add(neighbour);
          pending.push(neighbour);
        }
      }
    }
    sizes.push(size);
  }

  return sizes;
}

/**
 * Termites wander over a torus, pick up a wood chip when they meet one with empty hands and put theirs down beside the next chip they meet. Nobody plans piles, yet the chips gather into fewer and larger piles.
 */
export const termites = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const { density, size, termites: count } = termitesParameters(values);
    const spec = termitesWorldSpec(values, seed);
    const world = createWorld(spec);
    const scatter = createRng(seed ^ INITIAL_STATE_SALT);
    for (let cell = 0; cell < spec.space.cellCount; cell++) {
      world.write("patch", cell, "chip", scatter.nextFloat() < density ? 1 : 0);
    }
    for (let index = 0; index < count; index++) {
      world.spawn("termite", { position: [scatter.nextInt(size), scatter.nextInt(size)] });
    }

    return {
      layers: [
        { field: "chip", kind: "patch", label: "Wood chip", palette: "binary", range: [0, 1] },
      ],
      metrics: () => {
        const sizes = piles(world, spec.space);
        const onGround = sizes.reduce((sum, pile) => sum + pile, 0);

        return {
          chips: onGround + world.total("termite", "carrying"),
          clusters: sizes.length,
          meanPileSize: sizes.length === 0 ? 0 : onGround / sizes.length,
        };
      },
      space: spec.space,
      world,
    };
  },
  category: "collective",
  defaults: { density: DENSITY_DEFAULT, size: SIZE_DEFAULT, termites: TERMITES_DEFAULT },
  id: "termites",
  parameters: {
    density: { kind: "real", max: DENSITY_MAX, min: 0 },
    size: { kind: "integer", max: SIZE_MAX, min: SIZE_MIN },
    termites: { kind: "integer", max: TERMITES_MAX, min: 1 },
  },
  summary:
    "Termites move wood chips at random, picking one up when they meet it and putting it down by the next, until the chips lie in a few piles.",
  title: "Termites",
});
