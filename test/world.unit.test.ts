import { describe, expect, it } from "vitest";
import { createCubicLattice, createWorld, restoreWorld } from "../src/core/index.ts";
import type { SystemSpec, World, WorldSpec } from "../src/core/index.ts";
import cases from "./fixtures/world-cases.json" with { type: "json" };
import { INITIAL_WATER, Q, richSpec, seeded, SIDE, torus } from "./support/rich-world.ts";

/** The seed whose run is interrupted and resumed, and the seeds compared for difference and for conservation. */
const RESUME_SEED = 7;
const CONSERVATION_SEED = 3;
/** The length in bytes of a buffer too short to be a snapshot. */
const FOREIGN_BYTES = 4;
const COMPARISON_TICKS = 20;
/** The ticks a world is advanced to before and after the snapshot a load returns to. */
const LOAD_EARLIER = 5;
const LOAD_LATER = 17;
const DIFFUSION_TICKS = 40;
/** The number of ticks after which Life's glider has moved one cell diagonally and has the same shape again. */
const GLIDER_PERIOD = 4;
/** A dead cell with exactly this many live neighbours is born. */
const BIRTH_NEIGHBOURS = 3;
/** The cells of the one-dimensional lattice the lifecycle checks run on, and the motes they spawn. */
const LINE_SIZE = 4;
const NEXT_ID = 3;
const VISIT_MOTES = 8;
const VISIT_TICKS = 6;
const VISIT_SEED = 5;
const OTHER_VISIT_SEED = 6;
/** Each tick's marker is the tick times this plus the id or mark it records, so the two parts stay apart while both are below it. */
const TICK_WEIGHT = 100;
const SLOW_PERIOD = 4;
const SLOW_TICKS = 9;
/** The ticks 0, 4 and 8 of `SLOW_TICKS` ticks are multiples of `SLOW_PERIOD`. */
const SLOW_RUNS = 3;
const SWAP_TICKS = 3;

/** The state read through the public API, so a fault in the serialiser cannot hide itself by corrupting both sides alike. */
function observed(world: Readonly<World>): unknown {
  const walkers = Array.from({ length: world.count("walker") + SIDE * SIDE }, (_, slot) => ({
    energy: world.read("walker", slot, "energy"),
    position: world.positionOf("walker", slot),
  }));
  const cells = Array.from({ length: SIDE * SIDE }, (_, slot) => [
    world.read("cell", slot, "water"),
    world.read("cell", slot, "soil"),
  ]);

  return { cells, tick: world.tick, walkers };
}

describe("snapshot and resume", () => {
  it("gives byte-identical state whether or not the run was interrupted", () => {
    const TOTAL = 60;
    const straight = seeded(RESUME_SEED);
    straight.run(TOTAL);
    for (const interruptAt of cases.interruptions) {
      const first = seeded(RESUME_SEED);
      first.run(interruptAt);
      const resumed = restoreWorld(richSpec(RESUME_SEED), first.serialise());
      resumed.run(TOTAL - interruptAt);
      expect(Array.from(resumed.serialise())).toEqual(Array.from(straight.serialise()));
      expect(observed(resumed)).toEqual(observed(straight));
      expect(resumed.tick).toBe(TOTAL);
    }
  });

  it("loads an earlier snapshot in place and continues as a straight run does", () => {
    const earlier = seeded(RESUME_SEED);
    earlier.run(LOAD_EARLIER);
    const bytes = earlier.serialise();
    const world = seeded(RESUME_SEED);
    world.run(LOAD_LATER);
    world.load(bytes);
    expect(world.tick).toBe(LOAD_EARLIER);
    expect(Array.from(world.serialise())).toEqual(Array.from(bytes));
    world.run(LOAD_LATER - LOAD_EARLIER);
    const straight = seeded(RESUME_SEED);
    straight.run(LOAD_LATER);
    expect(Array.from(world.serialise())).toEqual(Array.from(straight.serialise()));
    expect(observed(world)).toEqual(observed(straight));
  });

  it("round trips an unstepped world and rejects foreign bytes", () => {
    const world = seeded(1);
    expect(Array.from(restoreWorld(richSpec(1), world.serialise()).serialise())).toEqual(
      Array.from(world.serialise()),
    );
    expect(() => restoreWorld(richSpec(1), new Uint8Array(FOREIGN_BYTES))).toThrow(RangeError);
    const truncated = world.serialise().subarray(0, world.serialise().length - 1);
    expect(() => restoreWorld(richSpec(1), truncated)).toThrow(RangeError);
  });

  it("differs for a different seed and repeats for the same one", () => {
    const a = seeded(1);
    const b = seeded(1);
    const c = seeded(2);
    a.run(COMPARISON_TICKS);
    b.run(COMPARISON_TICKS);
    c.run(COMPARISON_TICKS);
    expect(Array.from(a.serialise())).toEqual(Array.from(b.serialise()));
    expect(Array.from(a.serialise())).not.toEqual(Array.from(c.serialise()));
  });
});

describe("conservation", () => {
  it("keeps the total of a conserved field exactly constant through diffusion", () => {
    const world = seeded(CONSERVATION_SEED);
    const before = world.total("cell", "water");
    world.run(DIFFUSION_TICKS);
    expect(world.total("cell", "water")).toBe(before);
  });

  it("spreads water out", () => {
    const world = seeded(CONSERVATION_SEED);
    world.run(DIFFUSION_TICKS);
    expect(world.read("cell", 0, "water")).toBeLessThan(INITIAL_WATER);
    expect(world.read("cell", 1, "water")).toBeGreaterThan(0);
  });

  it("refuses to let a behaviour write or create a conserved field", () => {
    const base = richSpec(1);
    const writes: SystemSpec = {
      kind: "cell",
      mode: "sequential",
      name: "cheat",
      run: (mote) => {
        mote.set("water", 1);
      },
    };
    expect(() => {
      createWorld({ ...base, systems: [writes] }).step();
    }).toThrow(RangeError);
    const world = seeded(1);
    expect(() => {
      world.write("cell", 0, "water", 1);
    }).not.toThrow();
  });
});

describe("update modes", () => {
  /** Conway's Game of Life on the torus: a rule that is only correct if every cell reads the old state. */
  function life(mode: SystemSpec["mode"]): World {
    const spec: WorldSpec = {
      kinds: [{ anchored: true, fields: { on: { initial: 0, type: "u8" } }, name: "cell" }],
      seed: 1,
      space: torus,
      systems: [
        {
          kind: "cell",
          mode,
          name: "life",
          run: (mote, context) => {
            let neighbours = 0;
            for (const cell of context.space.neighbours(mote.slot)) {
              neighbours += context.read("cell", cell, "on");
            }
            const on = mote.get("on") === 1;
            mote.set("on", neighbours === BIRTH_NEIGHBOURS || (on && neighbours === 2) ? 1 : 0);
          },
        },
      ],
    };
    const world = createWorld(spec);
    // A glider.
    for (const [x = 0, y = 0] of cases.glider) {
      world.write("cell", x + y * SIDE, "on", 1);
    }

    return world;
  }

  it("synchronous Life moves a glider one cell diagonally every four ticks", () => {
    const world = life("synchronous");
    world.run(GLIDER_PERIOD);
    const expected = new Set(cases.gliderAfterOnePeriod.map(([x = 0, y = 0]) => x + y * SIDE));
    for (let cell = 0; cell < SIDE * SIDE; cell++) {
      expect(world.read("cell", cell, "on")).toBe(expected.has(cell) ? 1 : 0);
    }
  });

  it("sequential Life, where cells see earlier writes, does not", () => {
    const sync = life("synchronous");
    const sequential = life("sequential");
    sync.run(GLIDER_PERIOD);
    sequential.run(GLIDER_PERIOD);
    expect(Array.from(sequential.serialise())).not.toEqual(Array.from(sync.serialise()));
  });
});

describe("ids, slots, spawning and death", () => {
  const kinds = [
    { anchored: false, fields: { mark: { initial: 0, type: "i32" as const } }, name: "m" },
  ];
  function plain(systems: readonly SystemSpec[]): World {
    return createWorld({
      kinds,
      seed: 1,
      space: createCubicLattice([{ size: LINE_SIZE, wrap: true }], "von-neumann"),
      systems,
    });
  }

  it("never reuses an id and reuses the lowest free slot", () => {
    const world = plain([]);
    const a = world.spawn("m", { position: [0] });
    const b = world.spawn("m", { position: [1] });
    const c = world.spawn("m", { position: [2] });
    expect([a, b, c]).toEqual([0, 1, 2]);
    const killer: SystemSpec = {
      kind: "m",
      mode: "sequential",
      name: "kill-odd",
      run: (mote) => {
        if (mote.id % 2 === 1 || mote.id === 2) {
          mote.kill();
        }
      },
    };
    const killing = plain([killer]);
    killing.spawn("m", { position: [0] });
    killing.spawn("m", { position: [1] });
    killing.spawn("m", { position: [2] });
    killing.step();
    expect(killing.count("m")).toBe(1);
    const d = killing.spawn("m", { position: [LINE_SIZE - 1] });
    expect(d).toBe(NEXT_ID);
    expect(killing.read("m", 0, "mark")).toBe(0);
  });

  it("gives a new mote the lowest free slot, whatever order slots were freed in", () => {
    const reaper: SystemSpec = {
      kind: "m",
      mode: "sequential",
      name: "reap",
      run: (mote, context) => {
        // Slot 0 dies first, slot 2 a tick later, so a last-freed-first-reused rule would hand out slot 2.
        if ((mote.id === 0 && context.tick === 0) || (mote.id === 2 && context.tick === 1)) {
          mote.kill();
        }
      },
    };
    const world = plain([reaper]);
    for (const x of [0, 1, 2]) {
      world.spawn("m", { position: [x] });
    }
    world.run(2);
    const born = world.spawn("m", { position: [LINE_SIZE - 1] });
    expect(world.slotOf("m", born)).toBe(0);
    expect(world.slotOf("m", 0)).toBeUndefined();
  });

  it("visits sequentially in a seeded shuffled order, not slot order", () => {
    function orders(seed: number): number[][] {
      const perTick: number[][] = [];
      const system: SystemSpec = {
        kind: "m",
        mode: "sequential",
        name: "visit",
        run: (mote, context) => {
          (perTick[context.tick] ??= []).push(mote.id);
        },
      };
      const world = createWorld({
        kinds,
        seed,
        space: createCubicLattice([{ size: LINE_SIZE, wrap: true }], "von-neumann"),
        systems: [system],
      });
      for (let index = 0; index < VISIT_MOTES; index++) {
        world.spawn("m", { position: [index % LINE_SIZE] });
      }
      world.run(VISIT_TICKS);

      return perTick;
    }
    const ascending = Array.from({ length: VISIT_MOTES }, (_, index) => index);
    expect(orders(VISIT_SEED)).toEqual(orders(VISIT_SEED));
    expect(orders(VISIT_SEED)).not.toEqual(orders(OTHER_VISIT_SEED));
    expect(orders(VISIT_SEED).some((order) => order.join() !== ascending.join())).toBe(true);
    for (const order of orders(VISIT_SEED)) {
      expect(order.toSorted((x, y) => x - y)).toEqual(ascending);
    }
  });

  it("lets a newborn first act on the next tick", () => {
    const acted: number[] = [];
    const breeder: SystemSpec = {
      kind: "m",
      mode: "sequential",
      name: "breed",
      run: (mote, context) => {
        acted.push(context.tick * TICK_WEIGHT + mote.id);
        if (mote.id === 0 && context.tick === 0) {
          context.spawn("m", { position: [1] });
        }
      },
    };
    const world = plain([breeder]);
    world.spawn("m", { position: [0] });
    world.run(2);
    expect(acted.toSorted((x, y) => x - y)).toEqual([0, TICK_WEIGHT, TICK_WEIGHT + 1]);
  });

  it("skips a mote killed by an earlier system in the same tick", () => {
    const visits: string[] = [];
    const systems: SystemSpec[] = [
      {
        kind: "m",
        mode: "sequential",
        name: "reap",
        run: (mote) => {
          visits.push(`reap${String(mote.id)}`);
          if (mote.id === 0) {
            mote.kill();
          }
        },
      },
      {
        kind: "m",
        mode: "sequential",
        name: "after",
        run: (mote) => {
          visits.push(`after${String(mote.id)}`);
        },
      },
    ];
    const world = plain(systems);
    world.spawn("m", { position: [0] });
    world.spawn("m", { position: [1] });
    world.step();
    expect(visits.filter((visit) => visit.startsWith("after"))).toEqual(["after1"]);
  });

  it("runs a system only on ticks that are a multiple of its period", () => {
    let runs = 0;
    const world = plain([
      {
        kind: "m",
        mode: "synchronous",
        name: "slow",
        period: SLOW_PERIOD,
        run: () => {
          runs += 1;
        },
      },
    ]);
    world.spawn("m", { position: [0] });
    world.run(SLOW_TICKS);
    expect(runs).toBe(SLOW_RUNS);
  });

  it("applies a synchronous pass's kills and spawns together when it ends", () => {
    const seen: number[] = [];
    const system: SystemSpec = {
      kind: "m",
      mode: "synchronous",
      name: "swap",
      run: (mote, context) => {
        seen.push(context.tick * TICK_WEIGHT + context.read("m", 0, "mark"));
        mote.kill();
        context.spawn("m", { fields: { mark: 1 }, position: [0] });
      },
    };
    const world = plain([system]);
    world.spawn("m", { position: [0] });
    world.run(SWAP_TICKS);
    expect(world.count("m")).toBe(1);
    expect(seen).toEqual([0, TICK_WEIGHT + 1, 2 * TICK_WEIGHT + 1]);
  });
});

describe("specification errors", () => {
  const base = richSpec(1);

  it("rejects duplicate kinds, unknown kinds and bad periods", () => {
    const [cell, walker] = base.kinds;
    if (cell === undefined || walker === undefined) {
      throw new Error("fixture kinds missing");
    }
    expect(() => createWorld({ ...base, kinds: [cell, cell] })).toThrow(RangeError);
    expect(() => createWorld({ ...base, kinds: [cell] })).toThrow(RangeError);
    const [first] = base.systems;
    if (first === undefined) {
      throw new Error("fixture system missing");
    }
    expect(() => createWorld({ ...base, systems: [{ ...first, period: 0 }] })).toThrow(RangeError);
    expect(() =>
      createWorld({
        ...base,
        kinds: [
          { anchored: true, fields: { x: { initial: 0, quantum: 3, type: "f64" } }, name: "c" },
        ],
        systems: [],
      }),
    ).toThrow(RangeError);
    expect(() =>
      createWorld({
        ...base,
        kinds: [
          { anchored: true, fields: { x: { initial: 0, quantum: Q, type: "i32" } }, name: "c" },
        ],
        systems: [],
      }),
    ).toThrow(RangeError);
  });

  it("rejects spawning an anchored kind or with the wrong dimension", () => {
    const world = seeded(1);
    expect(() => world.spawn("cell", { position: [0, 0] })).toThrow(RangeError);
    expect(() => world.spawn("walker", { position: [0] })).toThrow(RangeError);
  });
});
