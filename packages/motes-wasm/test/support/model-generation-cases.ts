import { expect } from "vitest";
import { fractalNoise } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import {
  CELLS,
  FIVE,
  FOUR,
  HALF,
  SALT,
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
  "module.attempts": () => {
    let tests = 0;
    const passes = Array.from(
      api.attempts(FIVE, () => {
        tests += 1;

        return tests > THREE;
      }),
    );
    expect(passes).toStrictEqual([0, 1, 2]);
    expect(tests).toBe(FOUR);
    expect(Array.from(api.attempts(1, () => true))).toStrictEqual([]);
    let always = 0;
    expect(() =>
      Array.from(
        api.attempts(THREE, () => {
          always += 1;

          return false;
        }),
      ),
    ).toThrow(RangeError);
    expect(always).toBe(FOUR);
    for (const limit of [0, -1, HALF, Number.NaN]) {
      expect(() => Array.from(api.attempts(limit, () => true))).toThrow(RangeError);
    }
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
  "module.emptyMotes": () => {
    const probe = declare();
    const seen: number[][] = [];
    const slots = (list: Readonly<Iterable<{ readonly slot: number }>>): number[] =>
      Array.from(list, (mote) => mote.slot);
    probe.m.setup(SALT, () => {
      let evens = api.emptyMotes(probe.cell);
      expect(evens.length).toBe(0);
      expect(() => api.pick(evens)).toThrow(RangeError);
      for (const cell of probe.cell.all()) {
        if (cell.slot % 2 === 0) {
          evens = api.withAppended(evens, cell);
        }
      }
      seen.push(
        slots(evens),
        [api.itemAt(evens, 0).slot, api.itemAt(evens, 2).slot],
        slots(api.takeFirst(evens, THREE)),
        slots(api.takeFirst(evens, CELLS)),
        slots(api.without(probe.cell.all(), evens)),
        [evens.sum(probe.cell.heat)],
      );
      for (const index of [-1, HALF, evens.length, Number.NaN]) {
        expect(() => api.itemAt(evens, index)).toThrow(RangeError);
      }
      expect(() => api.takeFirst(evens, -1)).toThrow(RangeError);
      const swapped = api.withItemAt(evens, 1, probe.cell.at(FIVE));
      expect(slots(swapped).slice(0, THREE)).toStrictEqual([0, FIVE, FOUR]);
      expect(swapped.sum(probe.cell.heat)).toBe(evens.length);
      expect(api.includesValue(swapped, probe.cell.at(FIVE))).toBe(true);
      expect(api.includesValue(evens, probe.cell.at(FIVE))).toBe(false);
      expect(() => api.withItemAt(evens, evens.length, probe.cell.at(0))).toThrow(RangeError);
      expect(slots(evens)).toStrictEqual(seen[0]);
      const only = api.withAppended(api.emptyMotes(probe.cell), probe.cell.at(FIVE));
      expect(api.pick(only).slot).toBe(FIVE);
      seen.push([api.random()]);
    });
    probe.m.build(SEED);
    const evens = api.range(CELLS).filter((cell) => cell % 2 === 0);
    expect(seen.slice(0, -1)).toStrictEqual([
      evens,
      [0, FOUR],
      [0, 2, FOUR],
      evens,
      api.range(CELLS).filter((cell) => cell % 2 === 1),
      [evens.length],
    ]);
    const control = declare();
    const drawn: number[] = [];
    control.m.setup(SALT, () => {
      api.below(1);
      drawn.push(api.random());
    });
    control.m.build(SEED);
    expect(seen[6]).toStrictEqual(drawn);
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
