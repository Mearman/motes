import { describe, expect, test } from "vitest";
import { createContinuousSpace, createCubicLattice, createWorld } from "@mearman/motes-wasm";

const SIDE = 4;

describe("continuous spaces", () => {
  const LONG = 10;
  const SHORT = 4.5;
  const NEAR_END = 9.5;
  const INSIDE = 4.25;
  const HALF = 0.5;
  const SPLIT = 0.75;
  const RADIUS = 1.5;
  const CELLS = 50;
  const FAR = 6;
  /** The slot of the particle across the seam from the first, and of the one exactly the radius from it. */
  const ACROSS_SEAM = 1;
  const ON_BOUNDARY = 3;
  /** The particles within the radius of the first, itself included. */
  const NEAR_FIRST = [0, ACROSS_SEAM, ON_BOUNDARY];

  /**
   * A space ten long and wrapped by four and a half long and bounded, in unit bins.
   * @returns The space.
   */
  function strip(): ReturnType<typeof createContinuousSpace> {
    return createContinuousSpace({
      axes: [
        { extent: LONG, wrap: true },
        { extent: SHORT, wrap: false },
      ],
      bin: 1,
    });
  }

  test("a continuous space folds wrapped axes, refuses points off a bounded one and describes itself", () => {
    const space = strip();
    expect(space.cellCount).toBe(CELLS);
    expect(space.dimensions).toBe(2);
    expect(space.bin).toBe(1);
    expect(space.axes).toStrictEqual([
      { extent: LONG, wrap: true },
      { extent: SHORT, wrap: false },
    ]);
    expect(space.kind()).toStrictEqual({
      axes: [
        { extent: LONG, wrap: true },
        { extent: SHORT, wrap: false },
      ],
      bin: 1,
      kind: "continuous",
    });
    expect(space.foldPoint([-HALF, INSIDE])).toStrictEqual([NEAR_END, INSIDE]);
    expect(() => space.foldPoint([0, SHORT])).toThrow(RangeError);
    expect(() => space.foldPoint([Number.NaN, 0])).toThrow(RangeError);
    expect(space.squaredDistance([HALF, 1], [NEAR_END, 1])).toBe(1);
    expect(space.cellContaining([0, SHORT])).toBeUndefined();
    expect(() => createContinuousSpace({ axes: [], bin: 1 })).toThrow(RangeError);
    expect(() => createContinuousSpace({ axes: [{ extent: 1, wrap: true }], bin: 0 })).toThrow(
      RangeError,
    );
  });

  test("the world and a behaviour find free motes within a radius, the short way round a wrapped axis, and read their positions", () => {
    const seen: { near: readonly number[]; positions: (readonly number[])[] }[] = [];
    const world = createWorld({
      kinds: [{ anchored: false, fields: {}, name: "particle" }],
      seed: 1,
      space: strip(),
      systems: [
        {
          kind: "particle",
          mode: "synchronous",
          name: "look",
          run: (mote, context) => {
            if (mote.slot === 0) {
              const near = context.withinRadius("particle", mote.position, RADIUS);
              seen.push({
                near,
                positions: near.map((slot) => context.positionOf("particle", slot)),
              });
            }
          },
        },
      ],
    });
    world.spawn("particle", { position: [HALF, 1] });
    world.spawn("particle", { position: [NEAR_END, 1] });
    world.spawn("particle", { position: [FAR, 1] });
    world.spawn("particle", { position: [HALF, 1 + RADIUS] });
    expect(world.withinRadius("particle", [HALF, 1], RADIUS)).toStrictEqual(NEAR_FIRST);
    expect(world.withinRadius("particle", [-SPLIT, 1], HALF)).toStrictEqual([ACROSS_SEAM]);
    expect(world.withinRadius("particle", [HALF, 1], 0)).toStrictEqual([0]);
    expect(() => world.withinRadius("particle", [HALF, 1], -1)).toThrow(RangeError);
    world.step();
    expect(seen).toStrictEqual([
      {
        near: NEAR_FIRST,
        positions: [
          [HALF, 1],
          [NEAR_END, 1],
          [HALF, 1 + RADIUS],
        ],
      },
    ]);
  });

  test("a radius query is refused for an anchored kind and in a space of discrete cells", () => {
    const anchored = createWorld({
      kinds: [{ anchored: true, fields: {}, name: "cell" }],
      seed: 1,
      space: createCubicLattice([{ size: SIDE, wrap: true }], "moore"),
      systems: [],
    });
    expect(() => anchored.withinRadius("cell", [0], 1)).toThrow(RangeError);
    const lattice = createWorld({
      kinds: [{ anchored: false, fields: {}, name: "walker" }],
      seed: 1,
      space: createCubicLattice([{ size: SIDE, wrap: true }], "moore"),
      systems: [],
    });
    lattice.spawn("walker", { position: [0] });
    expect(() => lattice.withinRadius("walker", [0], 1)).toThrow(RangeError);
  });
});
