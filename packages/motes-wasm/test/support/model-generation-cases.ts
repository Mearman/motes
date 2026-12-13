import { expect } from "vitest";
import { fractalNoise } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import {
  CELLS,
  FIVE,
  FOUR,
  SEED,
  SIDE,
  THREE,
  UINT32_MAX,
  declare,
  withWalkers,
} from "./model-probe.ts";

/** The hand-written cases of the members that generate, read the seed or locate a mote, keyed by `scope.typescript`. */
export const GENERATION_CASES: Readonly<Record<string, () => void>> = {
  "module.INFINITY": () => {
    expect(api.INFINITY).toBe(Number.POSITIVE_INFINITY);
    expect(-api.INFINITY).toBe(Number.NEGATIVE_INFINITY);
  },
  "module.cellIndex": () => {
    const probe = withWalkers([
      [1, 2],
      [THREE, 0],
    ]);
    const seen: number[] = [];
    probe.m.metric("seen", () => {
      seen.push(
        api.cellIndex(probe.cell.at(FIVE)),
        ...Array.from(probe.walker.all(), (walker) => api.cellIndex(walker)),
      );

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen).toStrictEqual([FIVE, 2 * SIDE + 1, THREE]);
  },
  "module.generated": () => {
    const m = api.model("terrain");
    m.bounded([SIDE, SIDE]);
    const ground = m.patches("ground", {
      height: api.generated(FIVE, (me) =>
        api.fractalNoise(
          api.seed(),
          [api.coordinate(me.position, 0) / FOUR, api.coordinate(me.position, 1) / FOUR],
          THREE,
        ),
      ),
    });
    m.rule("dig", ground, "sequential", (me) => {
      if (me.slot === THREE) {
        me.set(ground.height, -1);
      }
    });
    const generatedAt = (cell: number): number =>
      fractalNoise(SEED, [(cell % SIDE) / FOUR, Math.floor(cell / SIDE) / FOUR], {
        octaves: THREE,
      });
    const world = m.build(SEED);
    const before = Array.from(world.layerData("ground", "height").values);
    expect(before).toStrictEqual(api.range(CELLS).map(generatedAt));
    world.run(1);
    const after = Array.from(world.layerData("ground", "height").values);
    expect(after).toStrictEqual(
      api.range(CELLS).map((cell) => (cell === THREE ? -1 : generatedAt(cell))),
    );
    const restored = m.build(SEED);
    restored.restore(world.serialise());
    expect(Array.from(restored.layerData("ground", "height").values)).toStrictEqual(after);
  },
  "module.seed": () => {
    const probe = declare();
    probe.m.metric("seed", api.seed);
    expect(probe.m.build(SEED).metrics().seed).toBe(SEED);
    expect(probe.m.build(UINT32_MAX + 1 + SEED).metrics().seed).toBe(SEED);
  },
};
