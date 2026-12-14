import { expect } from "vitest";
import { createGeodesicSphere, createSmallWorld } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import { declare, FIVE, FOUR, SEED, SIDE, SIX, THREE, withWalkers } from "./model-probe.ts";

const TWELVE = 12;
const MOST = 40;
const STEPS = [-1, 0, 1];
/** The cells one step from cell 0 of the square probe on its torus (a step along either axis or both, wrapping), in ascending order. */
const NEIGHBOURS_OF_ORIGIN: readonly number[] = STEPS.flatMap((down) =>
  STEPS.map((across) => ({ across, down })),
)
  .filter((step) => step.across !== 0 || step.down !== 0)
  .map((step) => ((step.down + SIDE) % SIDE) * SIDE + ((step.across + SIDE) % SIDE))
  .toSorted((a, b) => a - b);
const AROUND_ORIGIN: readonly number[] = [0, ...NEIGHBOURS_OF_ORIGIN];
const FRACTION = 1.5;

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
  "model.sphere": () => {
    const m = api.model("globe");
    const frequency = m.integer("frequency", { initial: THREE, max: FIVE, min: 1 });
    m.sphere(frequency);
    const node = m.patches("node", { mark: api.u8() });
    const links: number[] = [];
    const centre: number[] = [];
    m.metric("links", () => {
      links.push(...Array.from(api.itemAt(node.all(), 0).neighbours(), api.cellIndex));
      centre.push(...api.itemAt(node.all(), 0).position);

      return links.length;
    });
    const expected = createGeodesicSphere({ frequency: THREE });
    const world = m.build(SEED);
    world.metrics();
    expect(links).toStrictEqual(Array.from(expected.neighbours(0)));
    expect(centre).toStrictEqual(Array.from(expected.centreOf(0)));
    expect(world.space().cellCount).toBe(expected.cellCount);
    expect(world.space().dimensions).toBe(THREE);
    expect(world.space().axisSizes).toStrictEqual([]);
    expect(m.build(SEED, { frequency: FIVE }).space().cellCount).toBe(
      createGeodesicSphere({ frequency: FIVE }).cellCount,
    );
    expect(() => {
      m.sphere(THREE);
    }).toThrow(Error);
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
    expect(world.space().axisSizes).toStrictEqual([]);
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
  "kind.occupantsAt": () => {
    const probe = withWalkers([
      [1, 2],
      [THREE, 0],
    ]);
    const seen: number[] = [];
    probe.m.metric("seen", () => {
      seen.push(
        probe.walker.occupantsAt(2 * SIDE + 1).length,
        probe.walker.occupantsAt(THREE).at(0)?.slot ?? -1,
        probe.walker.occupantsAt(0).length,
        probe.cell.occupantsAt(FIVE).at(0)?.slot ?? -1,
      );

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen).toStrictEqual([1, 1, 0, FIVE]);
    probe.m.metric("outside", () => probe.walker.occupantsAt(SIDE * SIDE).length);
    expect(() => probe.m.build(SEED).metrics()).toThrow(RangeError);
  },
  "module.cellOf": () => {
    const probe = withWalkers([]);
    const seen: number[] = [];
    probe.m.metric("seen", () => {
      seen.push(api.cellOf([1, 2]), api.cellOf([SIDE, 0]), api.cellOf([-1, 0]));

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen).toStrictEqual([2 * SIDE + 1, 0, SIDE - 1]);
    const open = api.model("open");
    open.bounded([SIDE, SIDE]);
    open.patches("cell", { mark: api.u8() });
    open.metric("outside", () => api.cellOf([SIDE, 0]));
    expect(() => open.build(SEED).metrics()).toThrow(RangeError);
  },
  "module.cellsWithin": () => {
    const probe = withWalkers([]);
    const seen: number[][] = [];
    probe.m.metric("seen", () => {
      seen.push(api.cellsWithin(0, 0), api.cellsWithin(0, 1));

      return 0;
    });
    probe.m.build(SEED).metrics();
    const [self, ring] = seen;
    expect(self).toStrictEqual([0]);
    expect(ring?.[0]).toBe(0);
    expect(ring?.toSorted((a, b) => a - b)).toStrictEqual(AROUND_ORIGIN);
    probe.m.metric("fraction", () => api.cellsWithin(0, FRACTION).length);
    expect(() => probe.m.build(SEED).metrics()).toThrow(RangeError);
  },
  "module.centreOf": () => {
    const probe = withWalkers([]);
    const seen: number[][] = [];
    probe.m.metric("seen", () => {
      seen.push(api.centreOf(FIVE), api.centreOf(SIDE * SIDE - 1));

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen).toStrictEqual([
      [1, 1],
      [THREE, THREE],
    ]);
    probe.m.metric("outside", () => api.centreOf(SIDE * SIDE).length);
    expect(() => probe.m.build(SEED).metrics()).toThrow(RangeError);
  },
  "module.groupSizes": () => {
    const probe = withWalkers([
      [1, 2],
      [THREE, 0],
    ]);
    const seen: number[][] = [];
    probe.m.metric("seen", () => {
      seen.push(
        api.groupSizes(probe.walker.all(), FOUR, THREE),
        api.groupSizes(probe.walker.all(), FOUR, 1),
        api.groupSizes(probe.walker.byCell(), FOUR, THREE),
      );

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen).toStrictEqual([[2], [1, 1], [2]]);
  },
  "module.meanNearestNeighbour": () => {
    const probe = withWalkers([
      [1, 2],
      [THREE, 0],
    ]);
    const seen: number[] = [];
    probe.m.metric("seen", () => {
      seen.push(
        api.meanNearestNeighbour(probe.walker.all(), FOUR),
        api.meanNearestNeighbour(probe.walker.occupantsAt(0), FOUR),
      );

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen).toStrictEqual([api.hypot(2, 2), 0]);
  },
  "module.neighboursOf": () => {
    const probe = withWalkers([]);
    const seen: number[][] = [];
    probe.m.metric("seen", () => {
      seen.push(api.neighboursOf(0));

      return 0;
    });
    probe.m.build(SEED).metrics();
    expect(seen).toStrictEqual([NEIGHBOURS_OF_ORIGIN]);
    probe.m.metric("outside", () => api.neighboursOf(-1).length);
    expect(() => probe.m.build(SEED).metrics()).toThrow(RangeError);
  },
  "world.inspectSegmentCell": () => {
    expect(() => declare().m.build(SEED).inspectSegmentCell(0, "heat", 0)).toThrow(RangeError);
  },
  "world.orbitalFrame": () => {
    expect(declare().m.build(SEED).orbitalFrame()).toBeUndefined();
  },
  "world.segmentFrame": () => {
    expect(declare().m.build(SEED).segmentFrame(0, "heat")).toBeUndefined();
  },
  "world.tierCount": () => {
    expect(declare().m.build(SEED).tierCount()).toBe(1);
  },
  "world.tierSpace": () => {
    const world = declare().m.build(SEED);
    expect(world.tierSpace(0)).toStrictEqual(world.space());
    expect(() => world.tierSpace(1)).toThrow(RangeError);
  },
};
