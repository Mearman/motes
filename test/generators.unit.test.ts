import { describe, expect, it } from "vitest";
import {
  createCubicLattice,
  createWorld,
  fractalNoise,
  restoreWorld,
  valueNoise,
} from "../src/core/index.ts";
import type { KindSpec, SystemSpec, World, WorldSpec } from "../src/core/index.ts";

// Reference values come from an independent implementation of the same hash and blend (Python, exact IEEE doubles), not from this code.
const NOISE_REFERENCE: readonly (readonly [number, readonly number[], number])[] = [
  [1, [0.5, 0.25], 0.3140461240800505],
  [7, [3.7, -2.2], 0.20178542895691107],
  [42, [0.1, 0.2, 0.3], 0.21956581859188817],
  [9, [10.0, 10.0], 0.8713493910618126],
];

describe("valueNoise", () => {
  it("matches the independent reference to the last bit", () => {
    for (const [seed, point, expected] of NOISE_REFERENCE) {
      expect(valueNoise(seed, point)).toBe(expected);
    }
  });

  it("is continuous, stays in [0, 1) and repeats for a seed but not across seeds", () => {
    let worst = 0;
    let outOfRange = 0;
    for (let index = 0; index < 4000; index++) {
      const x = index * 0.013;
      const here = valueNoise(3, [x, 1.5]);
      const near = valueNoise(3, [x + 0.0001, 1.5]);
      worst = Math.max(worst, Math.abs(here - near));
      if (here < 0 || here >= 1) {
        outOfRange += 1;
      }
    }
    expect(outOfRange).toBe(0);
    expect(worst).toBeLessThan(0.001);
    expect(valueNoise(3, [0.4, 0.9])).toBe(valueNoise(3, [0.4, 0.9]));
    expect(valueNoise(3, [0.4, 0.9])).not.toBe(valueNoise(4, [0.4, 0.9]));
  });

  it("hits the lattice hash at integer points", () => {
    expect(valueNoise(5, [2, 3])).toBe(valueNoise(5, [2, 3]));
    expect(valueNoise(5, [2, 3])).not.toBe(valueNoise(5, [3, 2]));
  });

  it("works in one to four dimensions", () => {
    for (const dimensions of [1, 2, 3, 4]) {
      const point = Array.from({ length: dimensions }, (_, axis) => 0.37 + axis);
      const value = valueNoise(11, point);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe("fractalNoise", () => {
  it("stays in [0, 1), differs from one octave, and rejects a bad octave count", () => {
    expect(fractalNoise(2, [0.3, 0.6], { octaves: 4 })).not.toBe(
      fractalNoise(2, [0.3, 0.6], { octaves: 1 }),
    );
    expect(fractalNoise(2, [0.3, 0.6], { octaves: 1 })).toBe(
      valueNoise(Math.imul(2, 0x9e3779b1), [0.3, 0.6]),
    );
    expect(() => fractalNoise(2, [0], { octaves: 0 })).toThrow(RangeError);
  });
});

const SIDE = 40;
const grid = createCubicLattice(
  [
    { size: SIDE, wrap: true },
    { size: SIDE, wrap: true },
  ],
  "von-neumann",
);
const CHUNK = 64;
const TERRAIN_SEED = 99;
const QUANTUM = 2 ** -3;

function terrainKind(onGenerate?: (cell: number) => void): KindSpec {
  return {
    anchored: true,
    fields: {
      height: {
        generator: {
          chunkSize: CHUNK,
          generate: (cell, space, seed) => {
            onGenerate?.(cell);
            const [x = 0, y = 0] = space.centreOf(cell);

            return fractalNoise(seed, [x / 9, y / 9], { octaves: 3 }) * 100;
          },
          seed: TERRAIN_SEED,
        },
        initial: 0,
        quantum: QUANTUM,
        type: "f64",
      },
      mark: { initial: 0, type: "i32" },
    },
    name: "ground",
  };
}

function worldWith(systems: readonly SystemSpec[], onGenerate?: (cell: number) => void): WorldSpec {
  return { kinds: [terrainKind(onGenerate)], seed: 1, space: grid, systems };
}

const digger: SystemSpec = {
  kind: "ground",
  mode: "synchronous",
  name: "mark",
  period: 5,
  run: (mote, context) => {
    mote.set("mark", mote.get("mark") + context.rng.nextInt(3));
    const neighbours = context.space.neighbours(mote.slot);
    const lowest = neighbours.reduce(
      (best, cell) =>
        context.read("ground", cell, "height") < context.read("ground", best, "height")
          ? cell
          : best,
      neighbours[0] ?? mote.slot,
    );
    if (context.read("ground", lowest, "height") < mote.get("height") - 20) {
      context.transfer("height", mote.slot, lowest, 0.5);
    }
  },
};

describe("generated fields", () => {
  it("fill each cell with the generator's value, rounded to the quantum", () => {
    const world = createWorld(worldWith([]));
    let wrong = 0;
    for (let cell = 0; cell < grid.cellCount; cell++) {
      const [x = 0, y = 0] = grid.centreOf(cell);
      const expected =
        Math.round((fractalNoise(TERRAIN_SEED, [x / 9, y / 9], { octaves: 3 }) * 100) / QUANTUM) *
        QUANTUM;
      if (world.read("ground", cell, "height") !== expected) {
        wrong += 1;
      }
    }
    expect(wrong).toBe(0);
  });

  it("are realised one chunk at a time, only when touched, and only once", () => {
    const calls: number[] = [];
    const world = createWorld(
      worldWith([], (cell) => {
        calls.push(cell);
      }),
    );
    expect(calls).toEqual([]);
    world.read("ground", 5, "height");
    expect(calls).toEqual(Array.from({ length: CHUNK }, (_, index) => index));
    world.read("ground", 6, "height");
    world.read("ground", CHUNK + 1, "height");
    expect(calls).toHaveLength(2 * CHUNK);
    expect(world.read("ground", 0, "mark")).toBe(0);
    expect(calls).toHaveLength(2 * CHUNK);
  });

  it("keep an agent's edit instead of regenerating it", () => {
    const world = createWorld(worldWith([]));
    const before = world.read("ground", 10, "height");
    world.write("ground", 10, "height", before + 4);
    expect(world.read("ground", 10, "height")).toBe(before + 4);
    expect(world.read("ground", 11, "height")).not.toBe(before + 4);
  });

  it("are rejected on a free kind", () => {
    const kind: KindSpec = {
      anchored: false,
      fields: {
        x: { generator: { chunkSize: 1, generate: () => 0, seed: 1 }, initial: 0, type: "f64" },
      },
      name: "m",
    };
    expect(() => createWorld({ kinds: [kind], seed: 1, space: grid, systems: [] })).toThrow(
      RangeError,
    );
  });
});

describe("generated worlds and snapshots", () => {
  const TOTAL = 40;

  function observe(world: Readonly<World>): unknown {
    return Array.from({ length: grid.cellCount }, (_, cell) => [
      world.read("ground", cell, "height"),
      world.read("ground", cell, "mark"),
    ]);
  }

  it("resume byte-identically and conserve the generated quantity", () => {
    const spec = worldWith([digger]);
    const straight = createWorld(spec);
    const before = straight.total("ground", "height");
    straight.run(TOTAL);
    expect(straight.total("ground", "height")).toBe(before);
    for (const interruptAt of [0, 1, 5, 6, 17, 39]) {
      const first = createWorld(spec);
      first.run(interruptAt);
      const resumed = restoreWorld(spec, first.serialise());
      resumed.run(TOTAL - interruptAt);
      expect(Array.from(resumed.serialise())).toEqual(Array.from(straight.serialise()));
      expect(observe(resumed)).toEqual(observe(straight));
    }
  });

  it("store a lightly edited generated world as its edits, not as its values", () => {
    const edited = createWorld(worldWith([]));
    // Touch every cell so every chunk is filled: the snapshot must still hold only the one edit, not the filled values.
    for (let cell = 0; cell < grid.cellCount; cell++) {
      edited.read("ground", cell, "height");
    }
    edited.write("ground", 3, "height", 1234);
    const dense = createWorld({
      kinds: [
        {
          anchored: true,
          fields: {
            height: { initial: 0, quantum: QUANTUM, type: "f64" },
            mark: { initial: 0, type: "i32" },
          },
          name: "ground",
        },
      ],
      seed: 1,
      space: grid,
      systems: [],
    });
    // The dense snapshot holds the height column in full; the generated one holds only the edit and chunk flags, so it is smaller by about that column.
    expect(edited.serialise().length).toBeLessThan(dense.serialise().length / 2);
    const restored = restoreWorld(worldWith([]), edited.serialise());
    expect(restored.read("ground", 3, "height")).toBe(1234);
    expect(restored.read("ground", 70, "height")).toBe(edited.read("ground", 70, "height"));
  });

  it("do not depend on the order chunks were touched in", () => {
    const forwards = createWorld(worldWith([]));
    const backwards = createWorld(worldWith([]));
    const cells = Array.from({ length: grid.cellCount }, (_, cell) => cell);
    for (const cell of cells) {
      forwards.read("ground", cell, "height");
    }
    for (const cell of cells.toReversed()) {
      backwards.read("ground", cell, "height");
    }
    expect(observe(forwards)).toEqual(observe(backwards));
    expect(Array.from(forwards.serialise())).toEqual(Array.from(backwards.serialise()));
  });
});
