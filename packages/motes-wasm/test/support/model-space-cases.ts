import { expect } from "vitest";
import {
  createContinuousSpace,
  createGeodesicSphere,
  createHexLattice,
  createSmallWorld,
} from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import { declare, FIVE, FOUR, HALF, SEED, SIDE, SIX, THREE, withWalkers } from "./model-probe.ts";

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
/** The distance between the centres of two rows of a hexagonal lattice. */
const ROW_SPACING = 1.5;

/** The length of every axis of the continuous probes, and their bin. */
const EXTENT = 10;
const BIN = 1;
/** Where the continuous probe's particles start, as the first two coordinates of a point whose other coordinates are 1: two a wrapped step apart across the seam, one far off and one exactly the radius away. */
const NEAR_ORIGIN = 0.5;
const ACROSS_SEAM = 9.5;
const FAR_OFF = 6;
const RADIUS = 1.5;
const FIRST: readonly [number, number] = [NEAR_ORIGIN, 1];
const SEAM: readonly [number, number] = [ACROSS_SEAM, 1];
const BOUNDARY: readonly [number, number] = [NEAR_ORIGIN, 1 + RADIUS];
const PARTICLES: readonly (readonly [number, number])[] = [FIRST, SEAM, [FAR_OFF, 1], BOUNDARY];
/** The slots within the radius of the first particle, itself included (the one across the seam and the one on the boundary), and where they start. */
const BOUNDARY_SLOT = 3;
const NEAR_FIRST: readonly number[] = [0, 1, BOUNDARY_SLOT];
const NEAR_FIRST_POINTS: readonly (readonly [number, number])[] = [FIRST, SEAM, BOUNDARY];

/**
 * A point of the continuous probe in some dimensions.
 * @param first - Its first two coordinates.
 * @param dimensions - How many coordinates it has, at least 2.
 * @returns The point, 1 on every axis after the second.
 */
function pointIn(first: readonly [number, number], dimensions: number): number[] {
  return [...first, ...Array.from({ length: dimensions - 2 }, () => 1)];
}

/**
 * A model in a wrapped continuous space of a number of dimensions given by a parameter, with the probe's particles placed and a patch kind on its bins.
 * @returns The model, its dimensions parameter and its kinds.
 */
function continuousProbe(): {
  readonly m: api.Model;
  readonly particle: api.AgentKind<{ readonly seen: api.FieldSpec }>;
  readonly bin: api.PatchKind<{ readonly mark: api.FieldSpec }>;
} {
  const m = api.model("particles");
  const dimensions = m.integer("dimensions", { initial: 2, max: FOUR, min: 2 });
  m.continuous(dimensions, EXTENT, BIN);
  const particle = m.agents("particle", { seen: api.f64(0) });
  const bin = m.patches("bin", { mark: api.u8() });
  m.setup(1, () => {
    for (const first of PARTICLES) {
      api.spawn(particle, {}, pointIn(first, dimensions.value));
    }
  });

  return { bin, m, particle };
}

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
  "model.continuous": () => {
    const { m } = continuousProbe();
    for (const dimensions of [2, THREE, FOUR]) {
      const expected = createContinuousSpace({
        axes: Array.from({ length: dimensions }, () => ({ extent: EXTENT, wrap: true })),
        bin: BIN,
      });
      const space = m.build(SEED, { dimensions }).space();
      expect(space.dimensions).toBe(dimensions);
      expect(space.cellCount).toBe(expected.cellCount);
      expect(space.axisSizes).toStrictEqual([]);
      expect(space.spaceKind).toStrictEqual(expected.kind());
    }
    const world = m.build(SEED);
    expect(world.cellContaining([EXTENT, 0])).toBe(0);
    const edges = api.model("edges");
    const boundary = edges.choice("boundary", { choices: ["periodic", "open"], initial: "open" });
    const extent = edges.real("extent", { initial: EXTENT, max: EXTENT * 2, min: 1 });
    edges.continuous(
      1,
      () => extent.value / 2,
      () => extent.value / FIVE,
      () => boundary.value === "periodic",
    );
    edges.patches("bin", { mark: api.u8() });
    const open = edges.build(SEED);
    expect(open.space().spaceKind).toStrictEqual({
      axes: [{ extent: EXTENT / 2, wrap: false }],
      bin: EXTENT / FIVE,
      kind: "continuous",
    });
    expect(open.cellContaining([EXTENT / 2])).toBeUndefined();
    expect(edges.build(SEED, { boundary: "periodic" }).cellContaining([EXTENT / 2])).toBe(0);
    expect(() => {
      m.continuous(2, EXTENT, BIN);
    }).toThrow(Error);
    for (const [dimensions, length, side] of [
      [0, EXTENT, BIN],
      [FRACTION, EXTENT, BIN],
      [2, 0, BIN],
      [2, EXTENT, 0],
      [2, Number.POSITIVE_INFINITY, BIN],
    ] as const) {
      const bad = api.model("bad");
      bad.continuous(dimensions, length, side);
      bad.patches("bin", { mark: api.u8() });
      expect(() => bad.build(SEED)).toThrow(RangeError);
    }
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
  "model.hex": () => {
    const m = api.model("honeycomb");
    const columns = m.integer("columns", { initial: FIVE, max: MOST, min: 1 });
    const wrapped = m.choice("edges", { choices: ["wrapped", "open"], initial: "wrapped" });
    m.hex(
      columns,
      () => FOUR,
      () => wrapped.value === "wrapped",
    );
    const cell = m.patches("cell", { mark: api.u8() });
    const links: number[] = [];
    const centre: number[] = [];
    m.metric("links", () => {
      links.push(...Array.from(api.itemAt(cell.all(), SIX).neighbours(), api.cellIndex));
      centre.push(...api.itemAt(cell.all(), SIX).position);

      return links.length;
    });
    const expected = createHexLattice({ columns: FIVE, rows: FOUR, wrapQ: true, wrapR: true });
    const world = m.build(SEED);
    world.metrics();
    expect(links).toStrictEqual(Array.from(expected.neighbours(SIX)));
    expect(links).toHaveLength(SIX);
    expect(centre).toStrictEqual(Array.from(expected.centreOf(SIX)));
    expect(world.space().spaceKind).toStrictEqual(expected.kind());
    expect(world.space().dimensions).toBe(2);
    expect(world.space().axisSizes).toStrictEqual([]);
    // The centre of axial (0, -1), a row before the first: the wrapped lattice folds it onto the last row, and the open one has no cell there.
    const beyond = [-Math.sqrt(THREE) * HALF, -ROW_SPACING];
    expect(world.cellContaining(beyond)).toBe(expected.cellAt(0, -1));
    expect(expected.cellAt(0, -1)).toBe(THREE * FIVE);
    expect(m.build(SEED, { edges: "open" }).cellContaining(beyond)).toBeUndefined();
    expect(m.build(SEED, { columns: SIX }).space().cellCount).toBe(SIX * FOUR);
    for (const [across, down] of [
      [0, FOUR],
      [FRACTION, FOUR],
      [FIVE, 0],
    ] as const) {
      const bad = api.model("bad");
      bad.hex(across, down);
      bad.patches("cell", { mark: api.u8() });
      expect(() => bad.build(SEED)).toThrow(RangeError);
    }
    expect(() => {
      m.hex(FIVE, FOUR);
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
  "mote.near": () => {
    const { bin, m, particle } = continuousProbe();
    const fromRule: { near: number[]; positions: (readonly number[])[] }[] = [];
    m.rule("look", particle, "synchronous", (me) => {
      if (me.slot === 0) {
        const near = me.near(particle, RADIUS);
        fromRule.push({
          near: Array.from(near, (each) => each.slot),
          positions: Array.from(near, (each) => each.position),
        });
      }
    });
    let fromMetric: number[] = [];
    let fromBin: number[] = [];
    m.metric("seen", () => {
      fromMetric = Array.from(particle.at(0).near(particle, RADIUS), (each) => each.slot);
      fromBin = Array.from(bin.at(0).near(particle, 1), (each) => each.slot);

      return 0;
    });
    for (const dimensions of [2, THREE, FOUR]) {
      fromRule.length = 0;
      const world = m.build(SEED, { dimensions });
      world.metrics();
      expect(fromMetric).toStrictEqual(NEAR_FIRST);
      expect(fromBin).toStrictEqual([0]);
      world.step(1);
      expect(fromRule).toStrictEqual([
        {
          near: NEAR_FIRST,
          positions: NEAR_FIRST_POINTS.map((first) => pointIn(first, dimensions)),
        },
      ]);
    }
    const lattice = withWalkers([[0, 0]]);
    lattice.m.metric("near", () => lattice.walker.at(0).near(lattice.walker, 1).length);
    expect(() => lattice.m.build(SEED).metrics()).toThrow(RangeError);
    const tiers = api.model("tiers");
    const cloud = tiers.tier("cloud");
    cloud.continuous(2, EXTENT, BIN);
    const drop = cloud.agents("drop", { seen: api.f64(0) });
    cloud.setup(1, () => {
      for (const first of PARTICLES) {
        api.spawn(drop, {}, [...first]);
      }
    });
    const ground = tiers.tier("ground");
    ground.torus([FOUR]);
    ground.patches("plot", { mark: api.u8() });
    let fromTier: number[] = [];
    tiers.metric("near", () => {
      fromTier = Array.from(drop.at(0).near(drop, RADIUS), (each) => each.slot);

      return 0;
    });
    tiers.build(SEED).metrics();
    expect(fromTier).toStrictEqual(NEAR_FIRST);
  },
};
