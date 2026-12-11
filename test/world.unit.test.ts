import { describe, expect, it } from "vitest";
import { createCubicLattice, createWorld, restoreWorld } from "../src/core/index.ts";
import type { SystemSpec, World, WorldSpec } from "../src/core/index.ts";

const SIDE = 8;
const torus = createCubicLattice(
  [
    { size: SIDE, wrap: true },
    { size: SIDE, wrap: true },
  ],
  "moore",
);
const Q = 2 ** -4;

/** A model that exercises every feature at once: a synchronous conserved diffusion on anchored cells, a sequential system of free walkers that move, breed and die, and a slower system on another period. */
function richSpec(seed: number): WorldSpec {
  const systems: SystemSpec[] = [
    {
      kind: "cell",
      mode: "synchronous",
      name: "diffuse",
      run: (mote, context) => {
        const amount = mote.get("water") / 8;
        for (const neighbour of context.space.neighbours(mote.slot)) {
          context.transfer("water", mote.slot, neighbour, amount);
        }
      },
    },
    {
      kind: "walker",
      mode: "sequential",
      name: "wander",
      run: (mote, context) => {
        const [x = 0, y = 0] = mote.position;
        mote.moveTo([x + context.rng.nextInt(3) - 1, y + context.rng.nextInt(3) - 1]);
        mote.set("energy", mote.get("energy") - 1 + context.rng.nextInt(3));
        if (mote.get("energy") > 6) {
          context.spawn("walker", { fields: { energy: 3 }, position: [x, y] });
          mote.set("energy", 3);
        } else if (mote.get("energy") <= 0) {
          mote.kill();
        }
      },
    },
    {
      kind: "cell",
      mode: "sequential",
      name: "grow",
      period: 3,
      run: (mote, context) => {
        mote.set("soil", mote.get("soil") + context.rng.nextInt(4));
      },
    },
  ];

  return {
    kinds: [
      {
        anchored: true,
        fields: {
          soil: { initial: 0, type: "i32" },
          water: { initial: 0, quantum: Q, type: "f64" },
        },
        name: "cell",
      },
      { anchored: false, fields: { energy: { initial: 4, type: "f64" } }, name: "walker" },
    ],
    seed,
    space: torus,
    systems,
  };
}

function seeded(seed: number): World {
  const world = createWorld(richSpec(seed));
  world.write("cell", 0, "water", 100);
  world.write("cell", 27, "water", 50.5);
  for (let index = 0; index < 5; index++) {
    world.spawn("walker", { position: [index, index] });
  }

  return world;
}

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
    const straight = seeded(7);
    straight.run(TOTAL);
    for (const interruptAt of [0, 1, 2, 3, 17, 30, 59, 60]) {
      const first = seeded(7);
      first.run(interruptAt);
      const resumed = restoreWorld(richSpec(7), first.serialise());
      resumed.run(TOTAL - interruptAt);
      expect(Array.from(resumed.serialise())).toEqual(Array.from(straight.serialise()));
      expect(observed(resumed)).toEqual(observed(straight));
      expect(resumed.tick).toBe(TOTAL);
    }
  });

  it("round trips an unstepped world and rejects foreign bytes", () => {
    const world = seeded(1);
    expect(Array.from(restoreWorld(richSpec(1), world.serialise()).serialise())).toEqual(
      Array.from(world.serialise()),
    );
    expect(() => restoreWorld(richSpec(1), new Uint8Array(4))).toThrow(RangeError);
    const truncated = world.serialise().subarray(0, world.serialise().length - 1);
    expect(() => restoreWorld(richSpec(1), truncated)).toThrow(RangeError);
  });

  it("differs for a different seed and repeats for the same one", () => {
    const a = seeded(1);
    const b = seeded(1);
    const c = seeded(2);
    a.run(20);
    b.run(20);
    c.run(20);
    expect(Array.from(a.serialise())).toEqual(Array.from(b.serialise()));
    expect(Array.from(a.serialise())).not.toEqual(Array.from(c.serialise()));
  });
});

describe("conservation", () => {
  it("keeps the total of a conserved field exactly constant through diffusion", () => {
    const world = seeded(3);
    const before = world.total("cell", "water");
    world.run(40);
    expect(world.total("cell", "water")).toBe(before);
  });

  it("spreads water out", () => {
    const world = seeded(3);
    world.run(40);
    expect(world.read("cell", 0, "water")).toBeLessThan(100);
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
            mote.set("on", neighbours === 3 || (on && neighbours === 2) ? 1 : 0);
          },
        },
      ],
    };
    const world = createWorld(spec);
    // A glider.
    for (const [x, y] of [
      [1, 0],
      [2, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ] as const) {
      world.write("cell", x + y * SIDE, "on", 1);
    }

    return world;
  }

  it("synchronous Life moves a glider one cell diagonally every four ticks", () => {
    const world = life("synchronous");
    world.run(4);
    const expected = new Set(
      [
        [2, 1],
        [3, 2],
        [1, 3],
        [2, 3],
        [3, 3],
      ].map(([x = 0, y = 0]) => x + y * SIDE),
    );
    for (let cell = 0; cell < SIDE * SIDE; cell++) {
      expect(world.read("cell", cell, "on")).toBe(expected.has(cell) ? 1 : 0);
    }
  });

  it("sequential Life, where cells see earlier writes, does not", () => {
    const sync = life("synchronous");
    const sequential = life("sequential");
    sync.run(4);
    sequential.run(4);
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
      space: createCubicLattice([{ size: 4, wrap: true }], "von-neumann"),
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
    const d = killing.spawn("m", { position: [3] });
    expect(d).toBe(3);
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
    const born = world.spawn("m", { position: [3] });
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
        space: createCubicLattice([{ size: 4, wrap: true }], "von-neumann"),
        systems: [system],
      });
      for (let index = 0; index < 8; index++) {
        world.spawn("m", { position: [index % 4] });
      }
      world.run(6);

      return perTick;
    }
    const ascending = [0, 1, 2, 3, 4, 5, 6, 7];
    expect(orders(5)).toEqual(orders(5));
    expect(orders(5)).not.toEqual(orders(6));
    expect(orders(5).some((order) => order.join() !== ascending.join())).toBe(true);
    for (const order of orders(5)) {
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
        acted.push(context.tick * 100 + mote.id);
        if (mote.id === 0 && context.tick === 0) {
          context.spawn("m", { position: [1] });
        }
      },
    };
    const world = plain([breeder]);
    world.spawn("m", { position: [0] });
    world.run(2);
    expect(acted.toSorted((x, y) => x - y)).toEqual([0, 100, 101]);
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
        period: 4,
        run: () => {
          runs += 1;
        },
      },
    ]);
    world.spawn("m", { position: [0] });
    world.run(9);
    expect(runs).toBe(3);
  });

  it("applies a synchronous pass's kills and spawns together when it ends", () => {
    const seen: number[] = [];
    const system: SystemSpec = {
      kind: "m",
      mode: "synchronous",
      name: "swap",
      run: (mote, context) => {
        seen.push(context.tick * 100 + context.read("m", 0, "mark"));
        mote.kill();
        context.spawn("m", { fields: { mark: 1 }, position: [0] });
      },
    };
    const world = plain([system]);
    world.spawn("m", { position: [0] });
    world.run(3);
    expect(world.count("m")).toBe(1);
    expect(seen).toEqual([0, 101, 201]);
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
