import { describe, expect, it } from "vitest";
import { cellsWithin, createCubicLattice, createWorld, restoreWorld } from "../src/core/index.ts";
import type { SystemSpec, WorldSpec } from "../src/core/index.ts";

const SIDE = 5;
const SEED = 4;
const WALKERS = 12;
const TICKS = 25;
const RINGS_NEAR = 1;
const RINGS_FAR = 2;
const FIRST = 0;
const SECOND = 1;
const THIRD = 2;
const TARGET_X = 3;
const TARGET_Y = 2;
const OUTSIDE = 99;
/** Far less than a cell, so a mote offset by it is still in the same cell. */
const WITHIN_CELL = 0.1;
/** The neighbour steps a walker may take on each axis are -1, 0 and 1. */
const STEP_CHOICES = 3;

const bounded = createCubicLattice(
  [
    { size: SIDE, wrap: false },
    { size: SIDE, wrap: false },
  ],
  "moore",
);
const torus = createCubicLattice(
  [
    { size: SIDE, wrap: true },
    { size: SIDE, wrap: true },
  ],
  "von-neumann",
);

function cellOf(x: number, y: number): number {
  return x + y * SIDE;
}

function spec(systems: readonly SystemSpec[]): WorldSpec {
  return {
    kinds: [{ anchored: false, fields: { tag: { initial: 0, type: "i32" } }, name: "walker" }],
    seed: SEED,
    space: bounded,
    systems,
  };
}

describe("occupants", () => {
  it("lists the living motes of a cell in ascending slot order", () => {
    const world = createWorld(spec([]));
    const here = cellOf(TARGET_X, TARGET_Y);
    for (const offset of [FIRST, SECOND, THIRD]) {
      world.spawn("walker", { position: [TARGET_X + offset * WITHIN_CELL, TARGET_Y] });
    }
    world.spawn("walker", { position: [0, 0] });
    expect(world.occupants("walker", here)).toEqual([FIRST, SECOND, THIRD]);
    expect(world.occupants("walker", cellOf(0, 0))).toEqual([THIRD + 1]);
    expect(world.occupants("walker", cellOf(1, 1))).toEqual([]);
  });

  it("lists slots in ascending order even when they arrived in another order", () => {
    // The higher slot moves in first, so a list kept in arrival order would read [SECOND, FIRST].
    const arrive: SystemSpec = {
      kind: "walker",
      mode: "sequential",
      name: "arrive",
      run: (mote, context) => {
        if (mote.slot === SECOND - context.tick) {
          mote.moveTo([TARGET_X, TARGET_Y]);
        }
      },
    };
    const world = createWorld(spec([arrive]));
    world.spawn("walker", { position: [0, 0] });
    world.spawn("walker", { position: [1, 1] });
    world.run(RINGS_FAR);
    expect(world.occupants("walker", cellOf(TARGET_X, TARGET_Y))).toEqual([FIRST, SECOND]);
  });

  it("leaves out a mote that has left a bounded space", () => {
    const world = createWorld(spec([]));
    world.spawn("walker", { position: [OUTSIDE, OUTSIDE] });
    let found = 0;
    for (let cell = 0; cell < bounded.cellCount; cell++) {
      found += world.occupants("walker", cell).length;
    }
    expect(found).toBe(0);
  });

  it("follows a sequential mote as it moves and drops it when it dies", () => {
    const seen: number[][] = [];
    const mover: SystemSpec = {
      kind: "walker",
      mode: "sequential",
      name: "move",
      run: (mote, context) => {
        if (context.tick === FIRST) {
          mote.moveTo([TARGET_X, TARGET_Y]);
          seen.push([...context.occupants("walker", cellOf(TARGET_X, TARGET_Y))]);
        } else {
          mote.kill();
        }
      },
    };
    const world = createWorld(spec([mover]));
    world.spawn("walker", { position: [0, 0] });
    world.step();
    expect(seen).toEqual([[FIRST]]);
    expect(world.occupants("walker", cellOf(0, 0))).toEqual([]);
    expect(world.occupants("walker", cellOf(TARGET_X, TARGET_Y))).toEqual([FIRST]);
    world.step();
    expect(world.occupants("walker", cellOf(TARGET_X, TARGET_Y))).toEqual([]);
  });

  it("shows a synchronous pass the cells as they were when it began, then updates", () => {
    const during: number[][] = [];
    const mover: SystemSpec = {
      kind: "walker",
      mode: "synchronous",
      name: "move",
      run: (mote, context) => {
        mote.moveTo([TARGET_X, TARGET_Y]);
        during.push([...context.occupants("walker", cellOf(0, 0))]);
      },
    };
    const world = createWorld(spec([mover]));
    world.spawn("walker", { position: [0, 0] });
    world.spawn("walker", { position: [0, 0] });
    world.step();
    expect(during).toEqual([
      [FIRST, SECOND],
      [FIRST, SECOND],
    ]);
    expect(world.occupants("walker", cellOf(0, 0))).toEqual([]);
    expect(world.occupants("walker", cellOf(TARGET_X, TARGET_Y))).toEqual([FIRST, SECOND]);
  });

  it("is rebuilt from a snapshot so a resumed run sees the same neighbours", () => {
    const wander: SystemSpec = {
      kind: "walker",
      mode: "sequential",
      name: "wander",
      run: (mote, context) => {
        const [x = 0, y = 0] = mote.position;
        mote.moveTo([
          (x + context.rng.nextInt(STEP_CHOICES) - 1 + SIDE) % SIDE,
          (y + context.rng.nextInt(STEP_CHOICES) - 1 + SIDE) % SIDE,
        ]);
        const crowd = context.occupants("walker", mote.cell ?? 0).length;
        mote.set("tag", mote.get("tag") + crowd);
      },
    };
    const torusSpec: WorldSpec = { ...spec([wander]), space: torus };
    const fresh = (): ReturnType<typeof createWorld> => {
      const world = createWorld(torusSpec);
      for (let index = 0; index < WALKERS; index++) {
        world.spawn("walker", { position: [index % SIDE, Math.floor(index / SIDE)] });
      }

      return world;
    };
    const straight = fresh();
    straight.run(TICKS);
    for (const interruptAt of [1, TICKS - 1]) {
      const first = fresh();
      first.run(interruptAt);
      const resumed = restoreWorld(torusSpec, first.serialise());
      resumed.run(TICKS - interruptAt);
      expect(Array.from(resumed.serialise())).toEqual(Array.from(straight.serialise()));
    }
  });
});

describe("cellsWithin", () => {
  it("gives the cell alone for zero rings and the neighbourhood for one", () => {
    const centre = cellOf(TARGET_X, TARGET_Y);
    expect(cellsWithin(bounded, centre, 0)).toEqual([centre]);
    expect(cellsWithin(bounded, centre, RINGS_NEAR)).toEqual(
      [...bounded.neighbours(centre), centre].toSorted((a, b) => a - b),
    );
  });

  it("grows by whole rings, is ascending and respects the edge", () => {
    const corner = cellsWithin(bounded, 0, RINGS_FAR);
    expect(corner).toEqual(corner.toSorted((a, b) => a - b));
    expect(corner).toHaveLength((RINGS_FAR + 1) * (RINGS_FAR + 1));
    expect(cellsWithin(torus, 0, RINGS_FAR)).toHaveLength(RINGS_FAR * (RINGS_FAR + 1) * 2 + 1);
  });

  it("rejects a negative or fractional ring count", () => {
    expect(() => cellsWithin(bounded, 0, -1)).toThrow(RangeError);
    expect(() => cellsWithin(bounded, 0, RINGS_NEAR / RINGS_FAR)).toThrow(RangeError);
  });
});
