import { expect } from "vitest";
import * as api from "@mearman/motes-wasm/model";
import { FIVE, HALF, SEED, SEVEN, SIDE, SIX, declare } from "./model-probe.ts";

/** The hand-written cases of the layer member, keyed by `scope.typescript`. */
export const LAYER_CASES: Readonly<Record<string, () => void>> = {
  "model.constant": () => {
    const probe = declare();
    const half = probe.m.constant("half", HALF);
    const same = probe.m.constant("same", probe.size);
    const side = probe.m.constant("side", () => same.value + half.value * 2);
    expect(side.name).toBe("side");
    expect(() => side.value).toThrow(Error);
    for (const taken of ["half", "size"]) {
      expect(() => probe.m.constant(taken, 1)).toThrow(RangeError);
    }
    expect(() => probe.m.real("half", { initial: 0, max: 1, min: 0 })).toThrow(RangeError);
    expect(() => probe.m.constant("Half", 1)).toThrow(RangeError);
    probe.m.layer(probe.cell.heat, "Heat", "sequential", [half, side]);
    probe.m.metric("side", () => side.value);
    expect(Object.keys(probe.m.definition().parameters)).not.toContain("side");
    expect(probe.m.definition().layers[0]?.range).toStrictEqual([HALF, SIDE + 1]);
    const world = probe.m.build(SEED, { size: SIX });
    expect(world.metrics().side).toBe(SEVEN);
    expect(world.layers[0]?.range).toStrictEqual([HALF, SEVEN]);
    expect(world.values).not.toHaveProperty("side");

    const m = api.model("sized");
    const rows = m.integer("rows", { initial: SIDE, max: SIX, min: 1 });
    const ring = m.constant("ring", () => rows.value + 2);
    m.bounded([ring, SIDE]);
    m.patches("cell", { mark: api.f64(0) });
    expect(m.build(SEED).space().axisSizes).toStrictEqual([SIX, SIDE]);
    expect(m.build(SEED, { rows: 1 }).space().axisSizes).toStrictEqual([1 + 2, SIDE]);
  },
  "model.layer": () => {
    const probe = declare();
    probe.m.layer(probe.cell.mark, "Mark", "categorical", [0, 2]);
    expect(probe.m.definition().layers).toStrictEqual([
      { field: "mark", kind: "cell", label: "Mark", palette: "categorical", range: [0, 2] },
    ]);
    probe.m.layer(probe.walker.energy, "Energy", "binary");
    probe.m.layer(probe.cell.heat, "Heat", "sequential", [probe.rate, () => probe.size.value + 1]);
    probe.m.layer(probe.cell.store, "Store", "water", [0, probe.size]);
    const ranges = (layers: readonly { readonly range: unknown }[]): unknown[] =>
      layers.map((layer) => layer.range);
    expect(ranges(probe.m.definition().layers)).toStrictEqual([
      [0, 2],
      "auto",
      [HALF, FIVE],
      [0, SIDE],
    ]);
    expect(ranges(probe.m.build(SEED, { size: SIX }).layers)).toStrictEqual([
      [0, 2],
      "auto",
      [HALF, SEVEN],
      [0, SIX],
    ]);
    expect(probe.m.definition().layers[1]).toStrictEqual({
      field: "energy",
      kind: "walker",
      label: "Energy",
      palette: "binary",
      range: "auto",
    });
    const inverted = declare();
    inverted.m.layer(inverted.cell.heat, "Heat", "sequential", [inverted.size, inverted.rate]);
    expect(() => inverted.m.definition()).toThrow(RangeError);
    expect(() => inverted.m.build(SEED)).toThrow(RangeError);
    const unordered = declare();
    unordered.m.layer(unordered.cell.heat, "Heat", "sequential", [0, () => Number.NaN]);
    expect(() => unordered.m.build(SEED)).toThrow(RangeError);
  },
};
