import { expect } from "vitest";
import { FIVE, HALF, SEED, SEVEN, SIDE, SIX, declare } from "./model-probe.ts";

/** The hand-written cases of the layer member, keyed by `scope.typescript`. */
export const LAYER_CASES: Readonly<Record<string, () => void>> = {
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
