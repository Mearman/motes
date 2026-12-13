import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  createCubicLattice,
  createGeodesicSphere,
  createHexLattice,
  createRng,
  createSmallWorld,
  createWorld,
  DEFAULT_QUANTUM,
  exactPowerOfTwo,
  MAX_TRIG_ARGUMENT,
  restoreWorld,
  seedState,
  settleTransfers,
  sin,
} from "@mearman/motes-wasm";
import type { Mote, Space, SystemSpec, WorldSpec } from "@mearman/motes-wasm";

const SIDE = 4;
const RNG_SEED = 42;
const DRAWS = 5;
const LOW_EXPONENT = -20;
const HEAT = 64;
const TICKS = 3;
const ICOSAHEDRON_CORNERS = 12;
const SPHERE_DIMENSIONS = 3;
/** One past the largest 32-bit word: the largest bound `nextInt` accepts. */
const TWO_POW_32 = 4_294_967_296;
/** A bound between two integers. */
const FRACTIONAL_BOUND = 1.5;
/** Bounds outside [1, 2^32] or not integers, each of which a 32-bit argument would silently wrap or truncate. */
const INVALID_BOUNDS = [
  0,
  -1,
  FRACTIONAL_BOUND,
  TWO_POW_32 + 1,
  Number.NaN,
  Number.POSITIVE_INFINITY,
];

/** The heat the README example starts with and keeps. */
const README_HEAT = 100;

/**
 * A small world of anchored cells with a conserved and a plain field, and the given systems.
 * @param systems - The systems.
 * @returns The specification.
 */
function cellsWith(systems: readonly SystemSpec[]): WorldSpec {
  return {
    kinds: [
      {
        anchored: true,
        fields: {
          heat: { initial: 0, quantum: 1, type: "f64" },
          mark: { initial: 0, type: "i32" },
        },
        name: "cell",
      },
    ],
    seed: 1,
    space: createCubicLattice([{ size: SIDE, wrap: true }], "moore"),
    systems,
  };
}

describe("behaviours", () => {
  test("an exception a behaviour throws reaches the caller unchanged", () => {
    const thrown = new Error("from the behaviour");
    const world = createWorld(
      cellsWith([
        {
          kind: "cell",
          mode: "sequential",
          name: "fail",
          run: () => {
            throw thrown;
          },
        },
      ]),
    );
    expect(() => {
      world.step();
    }).toThrow(thrown);
  });

  test("a conserved field cannot be written, only transferred", () => {
    const world = createWorld(
      cellsWith([
        {
          kind: "cell",
          mode: "sequential",
          name: "cheat",
          run: (mote) => {
            mote.set("heat", HEAT);
          },
        },
      ]),
    );
    expect(() => {
      world.step();
    }).toThrow(new RangeError("cell.heat is conserved: use transfer"));
    expect(world.total("cell", "heat")).toBe(0);
  });

  test("a synchronous pass cannot write another mote, nor any pass a conserved field", () => {
    const writeFrom = (mode: SystemSpec["mode"], field: string): (() => void) => {
      const world = createWorld(
        cellsWith([
          {
            kind: "cell",
            mode,
            name: "write",
            run: (mote, context) => {
              context.write("cell", (mote.slot + 1) % SIDE, field, 1);
            },
          },
        ]),
      );

      return () => {
        world.step();
      };
    };
    expect(writeFrom("synchronous", "mark")).toThrow(RangeError);
    expect(writeFrom("sequential", "heat")).toThrow(
      new RangeError("cell.heat is conserved: use transfer"),
    );
    expect(writeFrom("sequential", "mark")).not.toThrow();
  });

  test("the mote object stands for each visited mote in turn and is refused once its call returns", () => {
    const seen: number[] = [];
    let kept: Mote | undefined;
    const world = createWorld(
      cellsWith([
        {
          kind: "cell",
          mode: "synchronous",
          name: "record",
          run: (mote) => {
            seen.push(mote.slot);
            mote.set("mark", mote.slot + 1);
            kept = mote;
          },
        },
      ]),
    );
    world.step();
    const slots = Array.from({ length: SIDE }, (_, slot) => slot);
    expect(seen).toEqual(slots);
    expect(slots.map((slot) => world.read("cell", slot, "mark"))).toEqual(
      slots.map((slot) => slot + 1),
    );
    expect(() => kept?.slot).toThrow(
      "a mote is valid only during the behaviour call it was passed to",
    );
    expect(() => kept?.get("mark")).toThrow(Error);
  });

  test("a behaviour of one world cannot act through the mote of another", () => {
    let outer: Mote | undefined;
    const inner = createWorld(
      cellsWith([
        {
          kind: "cell",
          mode: "sequential",
          name: "reach",
          run: () => {
            outer?.get("mark");
          },
        },
      ]),
    );
    const world = createWorld(
      cellsWith([
        {
          kind: "cell",
          mode: "sequential",
          name: "nest",
          run: (mote) => {
            outer = mote;
            inner.step();
          },
        },
      ]),
    );
    expect(() => {
      world.step();
    }).toThrow(/valid only during the behaviour call of their own world/u);
  });

  test("an unknown field is refused with the engine's message", () => {
    const world = createWorld(
      cellsWith([
        {
          kind: "cell",
          mode: "sequential",
          name: "typo",
          run: (mote) => {
            mote.get("hear");
          },
        },
      ]),
    );
    expect(() => {
      world.step();
    }).toThrow(new RangeError("cell has no field hear"));
  });
});

describe("living slots", () => {
  /** The tick at which the reaper kills the mote in slot 0. */
  const FIRST_DEATH_TICK = 0;
  /** The tick at which the reaper kills the mote in slot 2. */
  const SECOND_DEATH_TICK = 1;
  const FIRST_SLOT = 0;
  const SECOND_SLOT = 1;
  const THIRD_SLOT = 2;

  test("a free kind lists its living slots in ascending order, without the killed, and a spawn takes the lowest free slot", () => {
    const world = createWorld({
      kinds: [{ anchored: false, fields: {}, name: "walker" }],
      seed: 1,
      space: createCubicLattice([{ size: SIDE, wrap: true }], "moore"),
      systems: [
        {
          kind: "walker",
          mode: "sequential",
          name: "reap",
          run: (mote, context) => {
            // Slot 0 dies first and slot 2 a tick later, so a last-freed-first-reused rule would hand out slot 2.
            if (
              (mote.slot === FIRST_SLOT && context.tick === FIRST_DEATH_TICK) ||
              (mote.slot === THIRD_SLOT && context.tick === SECOND_DEATH_TICK)
            ) {
              mote.kill();
            }
          },
        },
      ],
    });
    expect(world.slots("walker")).toStrictEqual([]);
    for (const x of [FIRST_SLOT, SECOND_SLOT, THIRD_SLOT]) {
      world.spawn("walker", { position: [x] });
    }
    expect(world.slots("walker")).toStrictEqual([FIRST_SLOT, SECOND_SLOT, THIRD_SLOT]);
    world.step();
    expect(world.slots("walker")).toStrictEqual([SECOND_SLOT, THIRD_SLOT]);
    world.step();
    expect(world.slots("walker")).toStrictEqual([SECOND_SLOT]);
    expect(world.count("walker")).toBe(world.slots("walker").length);
    const born = world.spawn("walker", { position: [0] });
    expect(world.slotOf("walker", born)).toBe(FIRST_SLOT);
    expect(world.slots("walker")).toStrictEqual([FIRST_SLOT, SECOND_SLOT]);
  });

  test("an anchored kind lists every cell, and an unknown kind is refused", () => {
    const world = createWorld(cellsWith([]));
    expect(world.slots("cell")).toStrictEqual(Array.from({ length: SIDE }, (_, cell) => cell));
    expect(() => {
      world.slots("nothing");
    }).toThrow(RangeError);
  });
});

describe("snapshots", () => {
  test("a restored world continues the identical run", () => {
    const spec = cellsWith([
      {
        kind: "cell",
        mode: "synchronous",
        name: "spread",
        run: (mote, context) => {
          context.transfer("heat", mote.slot, (mote.slot + 1) % SIDE, mote.get("heat") / 2);
          context.rng.nextInt(SIDE);
        },
      },
    ]);
    const world = createWorld(spec);
    world.write("cell", 0, "heat", HEAT);
    world.run(TICKS);
    const restored = restoreWorld(spec, world.serialise());
    world.run(TICKS);
    restored.run(TICKS);
    expect(restored.serialise()).toEqual(world.serialise());
    expect(restored.tick).toBe(TICKS + TICKS);
  });

  test("bytes of another specification are refused", () => {
    const world = createWorld(cellsWith([]));
    const other = createWorld({
      ...cellsWith([]),
      space: createCubicLattice([{ size: SIDE + 1, wrap: true }], "moore"),
    });
    expect(() => {
      world.load(other.serialise());
    }).toThrow(RangeError);
  });
});

describe("spaces and functions", () => {
  test("the spaces answer as the engine's", () => {
    const hex = createHexLattice({ columns: SIDE, rows: SIDE, wrapQ: true, wrapR: true });
    expect(hex.coordinatesOf(SIDE + 1)).toEqual([1, 1]);
    expect(hex.cellAt(1, 1)).toBe(SIDE + 1);
    const sphere = createGeodesicSphere({ frequency: 1 });
    expect(sphere.cellCount).toBe(ICOSAHEDRON_CORNERS);
    expect(sphere.dimensions).toBe(SPHERE_DIMENSIONS);
    const ring = createSmallWorld({ nodes: SIDE * 2, reach: 1, rewiring: 0, seed: RNG_SEED });
    expect(Array.from(ring.neighbours(0))).toEqual([1, SIDE * 2 - 1]);
    expect(ring.cellContaining([2])).toBe(2);
    expect(() => createSmallWorld({ nodes: 2, reach: 1, rewiring: 0, seed: 1 })).toThrow(
      RangeError,
    );
    expect(() => createSmallWorld({ nodes: SIDE, reach: 1, rewiring: 2, seed: 1 })).toThrow(
      RangeError,
    );
    const lattice = createCubicLattice([{ size: SIDE, wrap: false }], "moore");
    expect(Array.from(lattice.neighbours(0))).toEqual([1]);
    expect(lattice.cellContaining([SIDE + 1])).toBeUndefined();
  });

  test("an integer draw accepts every bound in [1, 2^32] and refuses the rest", () => {
    const rng = createRng(RNG_SEED);
    const words = createRng(RNG_SEED);
    expect(rng.nextInt(TWO_POW_32)).toBe(words.nextU32());
    expect(rng.nextInt(1)).toBe(0);
    words.nextU32();
    expect(rng.state()).toEqual(words.state());
    for (const bound of INVALID_BOUNDS) {
      expect(() => rng.nextInt(bound)).toThrow(RangeError);
    }
    const drawn: number[] = [];
    const world = createWorld(
      cellsWith([
        {
          kind: "cell",
          mode: "sequential",
          name: "draw",
          run: (_mote, context) => {
            drawn.push(context.rng.nextInt(TWO_POW_32));
            expect(() => context.rng.nextInt(0)).toThrow(RangeError);
          },
        },
      ]),
    );
    world.step();
    expect(drawn).toHaveLength(SIDE);
  });

  test("a space not made by the package is refused", () => {
    const lattice = createCubicLattice([{ size: SIDE, wrap: true }], "moore");
    const copy: Space = { ...lattice };
    expect(() => createWorld({ kinds: [], seed: 1, space: copy, systems: [] })).toThrow(TypeError);
  });

  test("the generator and the constants match the engine", () => {
    const rng = createRng(RNG_SEED);
    const draws = Array.from({ length: DRAWS }, () => rng.nextU32());
    expect(seedState(RNG_SEED)).toHaveLength(SIDE);
    expect(new Set(draws).size).toBe(DRAWS);
    expect(DEFAULT_QUANTUM).toBe(exactPowerOfTwo(LOW_EXPONENT));
    expect(() => sin(MAX_TRIG_ARGUMENT)).not.toThrow();
    expect(() => sin(MAX_TRIG_ARGUMENT + MAX_TRIG_ARGUMENT)).toThrow(RangeError);
    expect(
      Array.from(settleTransfers(new Float64Array([1, 0]), [{ amount: 1, from: 0, to: 1 }], 1)),
    ).toEqual([-1, 1]);
  });
});

describe("the README", () => {
  test("its example is test/readme-example.ts and runs as it says", async () => {
    const example = readFileSync(join(import.meta.dirname, "readme-example.ts"), "utf8");
    const readme = readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8");
    expect(readme).toContain(`\`\`\`ts\n${example}\`\`\``);
    const { identical, total } = await import("./readme-example.ts");
    expect(total).toBe(README_HEAT);
    expect(identical).toBe(true);
  });
});
