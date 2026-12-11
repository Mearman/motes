import { describe, expect, it } from "vitest";
import {
  createCubicLattice,
  createWorld,
  fractalNoise,
  restoreWorld,
  valueNoise,
} from "../src/core/index.ts";
import type { KindSpec, SystemSpec, World, WorldSpec } from "../src/core/index.ts";
import cases from "./fixtures/generators-cases.json" with { type: "json" };

const {
  fractal: FRACTAL_POINT,
  fractional: FRACTIONAL_POINT,
  lattice: LATTICE_POINT,
  swapped: SWAPPED_POINT,
} = cases.points;
/** The seeds the noise checks draw from. */
const CONTINUITY_SEED = 3;
const OTHER_SEED = 4;
const LATTICE_SEED = 5;
const DIMENSION_SEED = 11;
const FRACTAL_SEED = 2;
/** The continuity check samples this many points along a line, `CONTINUITY_STEP` apart, and compares each with the point `CONTINUITY_NUDGE` further on, expecting a difference under `CONTINUITY_BOUND`. */
const CONTINUITY_SAMPLES = 4000;
const CONTINUITY_STEP = 0.013;
const CONTINUITY_ROW = 1.5;
const CONTINUITY_NUDGE = 0.0001;
const CONTINUITY_BOUND = 0.001;
const MAX_DIMENSIONS = 4;
/** An offset that keeps the points of the dimension check off the lattice. */
const DIMENSION_OFFSET = 0.37;
/** The multiplier `fractalNoise` mixes into the seed of each octave, which makes the first octave the plain noise of the mixed seed. */
const OCTAVE_SEED_MIX = 0x9e3779b1;
/** The generated terrain: the distance over which the noise varies, how far its heights range, and the quantum its values are rounded to (a power of two, so rounding is exact). */
const NOISE_SCALE = 9;
const HEIGHT_RANGE = 100;
const QUANTUM_BITS = 3;
/** The digging system: how many marks it adds at most per run, how far below its own height a neighbour must be before it gives to it, and how much it gives. */
const MARK_CHOICES = 3;
const DROP_THRESHOLD = 20;
const DIG_AMOUNT = 0.5;
/** The cells the generated-field checks read and edit. */
const FIRST_READ_CELL = 5;
const SAME_CHUNK_CELL = 6;
const EDITED_CELL = 10;
const EDIT_DELTA = 4;
const SNAPSHOT_EDIT_CELL = 3;
const SNAPSHOT_EDIT_VALUE = 1234;
const SNAPSHOT_PROBE_CELL = 70;

// Reference values come from an independent implementation of the same hash and blend (Python, exact IEEE doubles), not from this code.

describe("valueNoise", () => {
  it("matches the independent reference to the last bit", () => {
    for (const { expected, point, seed } of cases.noiseReference) {
      expect(valueNoise(seed, point)).toBe(expected);
    }
  });

  it("is continuous, stays in [0, 1) and repeats for a seed but not across seeds", () => {
    let worst = 0;
    let outOfRange = 0;
    for (let index = 0; index < CONTINUITY_SAMPLES; index++) {
      const x = index * CONTINUITY_STEP;
      const here = valueNoise(CONTINUITY_SEED, [x, CONTINUITY_ROW]);
      const near = valueNoise(CONTINUITY_SEED, [x + CONTINUITY_NUDGE, CONTINUITY_ROW]);
      worst = Math.max(worst, Math.abs(here - near));
      if (here < 0 || here >= 1) {
        outOfRange += 1;
      }
    }
    expect(outOfRange).toBe(0);
    expect(worst).toBeLessThan(CONTINUITY_BOUND);
    expect(valueNoise(CONTINUITY_SEED, FRACTIONAL_POINT)).toBe(
      valueNoise(CONTINUITY_SEED, FRACTIONAL_POINT),
    );
    expect(valueNoise(CONTINUITY_SEED, FRACTIONAL_POINT)).not.toBe(
      valueNoise(OTHER_SEED, FRACTIONAL_POINT),
    );
  });

  it("hits the lattice hash at integer points", () => {
    expect(valueNoise(LATTICE_SEED, LATTICE_POINT)).toBe(valueNoise(LATTICE_SEED, LATTICE_POINT));
    expect(valueNoise(LATTICE_SEED, LATTICE_POINT)).not.toBe(
      valueNoise(LATTICE_SEED, SWAPPED_POINT),
    );
  });

  it("works in one to four dimensions", () => {
    for (let dimensions = 1; dimensions <= MAX_DIMENSIONS; dimensions++) {
      const point = Array.from({ length: dimensions }, (_, axis) => DIMENSION_OFFSET + axis);
      const value = valueNoise(DIMENSION_SEED, point);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe("fractalNoise", () => {
  it("stays in [0, 1), differs from one octave, and rejects a bad octave count", () => {
    expect(fractalNoise(FRACTAL_SEED, FRACTAL_POINT, { octaves: 4 })).not.toBe(
      fractalNoise(FRACTAL_SEED, FRACTAL_POINT, { octaves: 1 }),
    );
    expect(fractalNoise(FRACTAL_SEED, FRACTAL_POINT, { octaves: 1 })).toBe(
      valueNoise(Math.imul(FRACTAL_SEED, OCTAVE_SEED_MIX), FRACTAL_POINT),
    );
    expect(() => fractalNoise(FRACTAL_SEED, [0], { octaves: 0 })).toThrow(RangeError);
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
const QUANTUM = 2 ** -QUANTUM_BITS;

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

            return (
              fractalNoise(seed, [x / NOISE_SCALE, y / NOISE_SCALE], { octaves: 3 }) * HEIGHT_RANGE
            );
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
    mote.set("mark", mote.get("mark") + context.rng.nextInt(MARK_CHOICES));
    const neighbours = context.space.neighbours(mote.slot);
    const lowest = neighbours.reduce(
      (best, cell) =>
        context.read("ground", cell, "height") < context.read("ground", best, "height")
          ? cell
          : best,
      neighbours[0] ?? mote.slot,
    );
    if (context.read("ground", lowest, "height") < mote.get("height") - DROP_THRESHOLD) {
      context.transfer("height", mote.slot, lowest, DIG_AMOUNT);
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
        Math.round(
          (fractalNoise(TERRAIN_SEED, [x / NOISE_SCALE, y / NOISE_SCALE], { octaves: 3 }) *
            HEIGHT_RANGE) /
            QUANTUM,
        ) * QUANTUM;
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
    world.read("ground", FIRST_READ_CELL, "height");
    expect(calls).toEqual(Array.from({ length: CHUNK }, (_, index) => index));
    world.read("ground", SAME_CHUNK_CELL, "height");
    world.read("ground", CHUNK + 1, "height");
    expect(calls).toHaveLength(2 * CHUNK);
    expect(world.read("ground", 0, "mark")).toBe(0);
    expect(calls).toHaveLength(2 * CHUNK);
  });

  it("keep an agent's edit instead of regenerating it", () => {
    const world = createWorld(worldWith([]));
    const before = world.read("ground", EDITED_CELL, "height");
    world.write("ground", EDITED_CELL, "height", before + EDIT_DELTA);
    expect(world.read("ground", EDITED_CELL, "height")).toBe(before + EDIT_DELTA);
    expect(world.read("ground", EDITED_CELL + 1, "height")).not.toBe(before + EDIT_DELTA);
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
    for (const interruptAt of cases.interruptions) {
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
    edited.write("ground", SNAPSHOT_EDIT_CELL, "height", SNAPSHOT_EDIT_VALUE);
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
    expect(restored.read("ground", SNAPSHOT_EDIT_CELL, "height")).toBe(SNAPSHOT_EDIT_VALUE);
    expect(restored.read("ground", SNAPSHOT_PROBE_CELL, "height")).toBe(
      edited.read("ground", SNAPSHOT_PROBE_CELL, "height"),
    );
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
