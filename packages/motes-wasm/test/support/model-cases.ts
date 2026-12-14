import { expect } from "vitest";
import { HALF, SEED, THREE, CELLS, withWalkers } from "./model-probe.ts";
import * as api from "@mearman/motes-wasm/model";

/** The model API's `byCell` of a kind: a patch kind lists every cell, and a free kind lists its motes by the cell they stand in and then by slot. */
export const byCellCase = (): void => {
  const far = 2 + HALF;
  const middle = 1 + HALF;
  const probe = withWalkers([
    [far, far],
    [HALF, HALF],
    [middle, HALF],
    [HALF, HALF],
  ]);
  let patches: number[] = [];
  let agents: number[] = [];
  probe.m.metric("seen", () => {
    patches = Array.from(probe.cell.byCell(), (each) => each.slot);
    agents = Array.from(probe.walker.byCell(), (each) => each.slot);

    return 0;
  });
  probe.m.build(SEED).metrics();
  expect(patches).toStrictEqual(api.range(CELLS));
  expect(agents).toStrictEqual([1, THREE, 2, 0]);
};

/** A patch gives the first free mote on it, and refuses a patch with none. */
export const firstOccupantCase = (): void => {
  const probe = withWalkers([
    [0, 0],
    [0, 0],
  ]);
  const seen: number[] = [];
  let refused = 0;
  probe.m.rule("look", probe.cell, "synchronous", (me) => {
    if (me.slot === 0) {
      seen.push(me.firstOccupant(probe.walker).slot);
    } else if (me.slot === 1) {
      try {
        me.firstOccupant(probe.walker);
      } catch (error) {
        expect(error).toBeInstanceOf(RangeError);
        refused += 1;
      }
    }
  });
  seen.length = 0;
  refused = 0;
  probe.m.build(SEED).step();
  expect(seen).toStrictEqual([0]);
  expect(refused).toBe(1);
};
