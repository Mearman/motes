import { expect } from "vitest";
import { createSmallWorld } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import { FIVE, SEED, SIDE, SIX, THREE } from "./model-probe.ts";

const TWELVE = 12;
const MOST = 40;

/** The hand-written cases of the members that declare a space other than a lattice, keyed by `scope.typescript`. */
export const SPACE_CASES: Readonly<Record<string, () => void>> = {
  "model.space": () => {
    const m = api.model("chosen");
    const choices = ["periodic", "insulating"];
    const boundary = m.choice("boundary", { choices, initial: "periodic" });
    m.space(() => boundary.value === "periodic", [SIDE, SIDE], "von-neumann");
    m.patches("cell", { mark: api.u8() });
    expect(m.build(SEED).cellContaining([SIDE, 0])).toBe(0);
    expect(m.build(SEED, { boundary: "insulating" }).cellContaining([SIDE, 0])).toBeUndefined();
  },
  "model.smallWorld": () => {
    const salt = 0x51;
    const rewiring = 0.5;
    const m = api.model("ring");
    const nodes = m.integer("nodes", { initial: TWELVE, max: MOST, min: THREE });
    m.smallWorld(nodes, 2, () => rewiring, salt);
    const node = m.patches("node", { mark: api.u8() });
    const links: number[] = [];
    m.metric("links", () => {
      links.push(...Array.from(api.itemAt(node.all(), 0).neighbours(), api.cellIndex));

      return links.length;
    });
    const expected = createSmallWorld({ nodes: TWELVE, reach: 2, rewiring, seed: SEED ^ salt });
    const world = m.build(SEED);
    world.metrics();
    expect(links).toStrictEqual(Array.from(expected.neighbours(0)));
    expect(world.space().cellCount).toBe(TWELVE);
    expect(world.space().dimensions).toBe(1);
    expect(world.space().axisSizes).toStrictEqual(Uint32Array.of());
    expect(world.cellContaining([SIX])).toBe(SIX);
    expect(m.build(SEED, { nodes: SIX }).space().cellCount).toBe(SIX);
    expect(() => m.build(SEED, { nodes: FIVE })).toThrow(
      /ring of 5 nodes cannot hold 2 links on each side/,
    );
    expect(() => m.build(SEED, { nodes: FIVE })).toThrow(RangeError);
    expect(() => {
      m.smallWorld(TWELVE, 2, 0, 0);
    }).toThrow(Error);
  },
};
