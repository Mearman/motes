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
