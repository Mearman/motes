import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  assertCellId,
  CH_COMMS,
  CH_MONORAIL,
  CH_RIVER,
  CH_SPIN_TRANSFER,
  CH_STAY,
  CH_SURFACE,
  createAtlas,
  createCanonicalInteriorTopopolis,
  createCanonicalMacroTopopolis,
  createContinuousSpace,
  createCubicLattice,
  createGeodesicSphere,
  createHexLattice,
  createNetworkFromEdges,
  createOrbitalSystemSpace,
  createRingNetwork,
  createRng,
  createSmallWorld,
  createSmallWorldNetwork,
  createTopopolisSpace,
  createWorld,
  DEFAULT_QUANTUM,
  DOCK_COUNT,
  exactPowerOfTwo,
  isValidCellId,
  materializeTopology,
  MAX_CELL_ID,
  MAX_TRIG_ARGUMENT,
  restoreAtlas,
  restoreWorld,
  riverDirection,
  seedState,
  settleTransfers,
  settleTransfersSparse,
  sin,
} from "@mearman/motes-wasm";
import type { AtlasAccess, Mote, Space, SystemSpec, WorldSpec } from "@mearman/motes-wasm";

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
    expect(world.withinRadius("particle", [HALF, 1], RADIUS)).toStrictEqual([0, 1, 3]);
    expect(world.withinRadius("particle", [-SPLIT, 1], HALF)).toStrictEqual([1]);
    expect(world.withinRadius("particle", [HALF, 1], 0)).toStrictEqual([0]);
    expect(() => world.withinRadius("particle", [HALF, 1], -1)).toThrow(RangeError);
    world.step();
    expect(seen).toStrictEqual([
      {
        near: [0, 1, 3],
        positions: [
          [HALF, 1],
          [NEAR_END, 1],
          [HALF, 1 + RADIUS],
        ],
      },
    ]);
  });

  test("a radius query is refused for an anchored kind and in a space of discrete cells", () => {
    const anchored = createWorld(cellsWith([]));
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

const FRAC_HALF = 1.5;
const FRAC_QUARTER = 1.25;
const TEN = 10;
const NET_NODES = 8;
const NET_EDGES = 32;
const SW_NODE_COUNT = 12;
const SW_P = 0.25;
const SW_RANDOM_SEED = 77;
const SMALL_CUSTOM_EDGES = 4;
const SMALL_TOPO_LIMIT = 10;
const MACRO_SEGMENTS = 1_800_000;
const MACRO_SEG_MILES = 560;
const TOPO_TUBE_MILES = 56;
const FLOAT_TOLERANCE_6 = 6;
const FLOAT_TOLERANCE_9 = 9;
const MAX_MAT_CAP = 4096;
const VECTOR_DIM = 3;
const INTERIOR_AXIAL = 4;
const INTERIOR_CIRC = 8;
const SAMPLE_SEG = 123_456;
const SMALL_TOPO_CELLS = 48;
const SMALL_TOPO_CAP = 64;
const ORBITAL_RADIUS = 1.5;
const SPARSE_CELLS = 256;
const SPARSE_CHUNK = 16;
const SPARSE_SEED = 9;
const SPARSE_SIGNAL_VAL = 3.5;
const SPARSE_TARGET = 200;
const SPARSE_WAKE = 48;
const SPARSE_NEXT = 17;
const SPARSE_SIGNAL_KIND = 7;
const SPARSE_SIGNAL_P3 = 4;
const SPARSE_ENERGY_INIT = 10;
const SPARSE_ENERGY_LOW = 8;
const SPARSE_ENERGY_HIGH = 12;
const SPARSE_QUANTUM = 0.5;
const HIGH_CELL_A = 1_000_000_000_000;
const HIGH_CELL_B = 1_000_000_000_001;
const SMALL_DELTA = 4;
const ATLAS_RUN_TICKS = 3;
const ATLAS_CHILD_SIDE = 8;

describe("v3 Clean-Slate APIs", () => {
  test("validates 53-bit safe-integer CellIds cleanly across JS and WASM", () => {
    expect(isValidCellId(0)).toBe(true);
    expect(isValidCellId(MAX_CELL_ID)).toBe(true);
    expect(assertCellId(MAX_CELL_ID)).toBe(MAX_CELL_ID);

    for (const invalid of [-1, FRAC_HALF, Number.NaN, Number.POSITIVE_INFINITY, MAX_CELL_ID + 1]) {
      expect(isValidCellId(invalid)).toBe(false);
      expect(() => assertCellId(invalid)).toThrow(RangeError);
    }

    const lattice = createCubicLattice([{ size: 100, wrap: true }], "von-neumann");
    expect(() => lattice.neighbours(-1)).toThrow(RangeError);
    expect(() => lattice.neighbours(FRAC_QUARTER)).toThrow(RangeError);
    expect(() => lattice.neighbours(MAX_CELL_ID + 1)).toThrow(RangeError);
    expect(() => settleTransfersSparse([[MAX_CELL_ID + 1, TEN]], [], 1)).toThrow(RangeError);
  });

  test("constructs ring, small-world, and edge-list NetworkSpaces with delayed links", () => {
    const ring = createRingNetwork(NET_NODES, 2);
    expect(ring.cellCount).toBe(NET_NODES);
    expect(ring.edgeCount).toBe(NET_EDGES);
    expect(ring.topology.targets.length).toBe(NET_EDGES);
    expect(ring.kind()).toEqual({ kind: "network", node_count: NET_NODES });
    expect(Array.from(ring.neighbours(0))).toEqual([1, 2, SIDE + 2, SIDE + VECTOR_DIM]);

    const sw = createSmallWorldNetwork(SW_NODE_COUNT, 2, SW_P, SW_RANDOM_SEED);
    expect(sw.cellCount).toBe(SW_NODE_COUNT);
    const linked = sw.withLinks([
      { channel: CH_COMMS, delay: VECTOR_DIM, source: 0, target: SIDE + 2 },
    ]);
    expect(linked.links(0, CH_COMMS)).toEqual([
      { channel: CH_COMMS, delay: VECTOR_DIM, target: SIDE + 2 },
    ]);

    const custom = createNetworkFromEdges({
      edges: [
        [0, 1],
        [1, 2],
      ],
      nodeCount: VECTOR_DIM,
    });
    expect(custom.edgeCount).toBe(SMALL_CUSTOM_EDGES);
    expect(materializeTopology(custom, SMALL_TOPO_LIMIT).edgeCount).toBe(SMALL_CUSTOM_EDGES);
  });

  test("keeps 1.8M TopopolisSpace O(1)-RAM and computes deterministic coordinates, frames, and delays", () => {
    const macro = createCanonicalMacroTopopolis();
    expect(macro.cellCount).toBe(MACRO_SEGMENTS);
    expect(macro.topology).toBeUndefined();
    expect(macro.edgeCount).toBeUndefined();
    expect(macro.segmentStride).toBe(1);
    expect(macro.totalLengthMiles).toBeCloseTo(MACRO_SEGMENTS * MACRO_SEG_MILES, FLOAT_TOLERANCE_6);
    expect(() => materializeTopology(macro, MAX_MAT_CAP)).toThrow(RangeError);

    const dock0 = macro.dockSegment(0);
    const dock1 = macro.dockSegment(1);
    expect(dock0).toBe(0);
    expect(dock1).toBe(MACRO_SEGMENTS / DOCK_COUNT);
    expect(macro.alongTubeMiles(dock0, dock1)).toBeGreaterThan(0);
    expect(macro.lightDelayTicks(dock0, dock1)).toBeGreaterThan(0);

    const centre = macro.centerlineAu(dock1);
    expect(centre).toHaveLength(VECTOR_DIM);
    const [tangent, normal1, normal2] = macro.frameAt(dock1);
    expect(Math.hypot(...tangent)).toBeCloseTo(1, FLOAT_TOLERANCE_9);
    expect(Math.hypot(...normal1)).toBeCloseTo(1, FLOAT_TOLERANCE_9);
    expect(Math.hypot(...normal2)).toBeCloseTo(1, FLOAT_TOLERANCE_9);
    expect(macro.point3dAu(dock1, 0, TOPO_TUBE_MILES, 1)).toHaveLength(VECTOR_DIM);

    const interior = createCanonicalInteriorTopopolis(INTERIOR_AXIAL, INTERIOR_CIRC);
    expect(interior.segmentStride).toBe(INTERIOR_AXIAL * INTERIOR_CIRC);
    const coord = { axial: 2, circ: VECTOR_DIM + 2, segment: SAMPLE_SEG, shell: 0 };
    const cell = interior.cellId(coord);
    expect(interior.decode(cell)).toEqual(coord);
    expect(riverDirection(interior.riverQuadrant(0))).toBe(1);
    expect(riverDirection(interior.riverQuadrant(2))).toBe(-1);

    const links0 = interior.links(interior.cellId({ axial: 0, circ: 0, segment: 0, shell: 0 }));
    expect(links0.some((link) => link.channel === CH_SURFACE)).toBe(true);
    expect(
      [CH_SURFACE, CH_RIVER, CH_MONORAIL, CH_SPIN_TRANSFER, CH_STAY, CH_COMMS].every(
        (ch) => typeof ch === "number",
      ),
    ).toBe(true);

    // Each channel constant names the channel the engine gives its links: a Spin Transfer link joins a dock to the next dock, a monorail link leaves every segment for many others, and a stay joins a cell to another of its ring.
    const firstDock = macro.dockSegment(0);
    expect(macro.links(firstDock, CH_SPIN_TRANSFER)).toEqual([
      {
        channel: CH_SPIN_TRANSFER,
        delay: macro.lightDelayTicks(firstDock, macro.dockSegment(1)),
        target: macro.dockSegment(1),
      },
    ]);
    expect(macro.links(0, CH_MONORAIL).length).toBeGreaterThan(1);
    expect(macro.links(0, CH_MONORAIL).every((link) => link.channel === CH_MONORAIL)).toBe(true);
    const stayCell = interior.cellId({ axial: 0, circ: 0, segment: 0, shell: 0 });
    const stays = interior.links(stayCell, CH_STAY);
    expect(stays.length).toBeGreaterThan(0);
    for (const stay of stays) {
      expect(stay.channel).toBe(CH_STAY);
      expect(interior.decode(stay.target)).toMatchObject({ axial: 0, segment: 0 });
      expect(stay.target).not.toBe(stayCell);
    }

    const small = createTopopolisSpace({
      axialCells: 2,
      braidRadiusAu: 0.04,
      circumferentialCells: SIDE,
      orbitRadiusAu: ORBITAL_RADIUS,
      radialShells: 1,
      segmentLengthMiles: 100,
      segments: SIDE + 2,
      strands: VECTOR_DIM,
      tubeRadiusMiles: TEN,
      twists: 2,
    });
    expect(small.cellCount).toBe(SMALL_TOPO_CELLS);
    expect(materializeTopology(small, SMALL_TOPO_CAP).cellCount).toBe(SMALL_TOPO_CELLS);
  });

  test("builds OrbitalSystemSpace with Keplerian motion and light delays", () => {
    const orbital = createOrbitalSystemSpace({
      bodies: [
        {
          angularVelocityRadPerTick: 0,
          bodyKind: "star",
          initialAngleRad: 0,
          name: "Eta Leporis",
          semiMajorAu: 0,
          zAu: 0,
        },
        {
          angularVelocityRadPerTick: 0.01,
          bodyKind: "topopolisSector",
          initialAngleRad: 0,
          name: "Sector 0",
          semiMajorAu: ORBITAL_RADIUS,
          zAu: 0,
        },
        {
          angularVelocityRadPerTick: 0.01,
          bodyKind: "spaceDock",
          initialAngleRad: Math.PI,
          name: "Dock 0",
          semiMajorAu: ORBITAL_RADIUS,
          zAu: 0,
        },
      ],
      starName: "Eta Leporis",
    });
    expect(orbital.cellCount).toBe(VECTOR_DIM);
    expect(orbital.sectorStart).toBe(1);
    expect(orbital.sectorCount).toBe(1);
    expect(orbital.dockStart).toBe(2);
    expect(orbital.dockCount).toBe(1);
    expect(orbital.positionAtTick(0, TEN)).toEqual([0, 0, 0]);
    expect(orbital.positionAtTick(1, 0)[0]).toBeCloseTo(ORBITAL_RADIUS, FLOAT_TOLERANCE_9);
    expect(orbital.lightDelayTicks(1, 2, 0)).toBeGreaterThan(0);
  });

  test("supports sparse anchored storage, focus regions, delayed signals, and sparse transfers", () => {
    const space = createCubicLattice([{ size: SPARSE_CELLS, wrap: true }], "von-neumann");
    const delivered: number[] = [];
    const world = createWorld({
      kinds: [
        {
          anchored: true,
          chunkSize: SPARSE_CHUNK,
          fields: {
            alert: { initial: 0, type: "f64" },
            energy: { initial: SPARSE_ENERGY_INIT, quantum: SPARSE_QUANTUM, type: "f64" },
          },
          name: "seg",
        },
      ],
      seed: SPARSE_SEED,
      space,
      systems: [
        {
          kind: "seg",
          mode: "synchronous",
          name: "pulse",
          scope: { halo: 1, mode: "active" },
          run: (mote, context) => {
            if (context.tick === 0 && mote.slot === SPARSE_CHUNK) {
              context.emit({
                channel: CH_COMMS,
                deliverTick: 2,
                kind: SPARSE_SIGNAL_KIND,
                payload: [SPARSE_SIGNAL_VAL, 1, 2, SPARSE_SIGNAL_P3],
                source: mote.slot,
                target: SPARSE_TARGET,
              });
              context.wake(SPARSE_WAKE);
              context.transfer("energy", mote.slot, SPARSE_NEXT, 2);
            }
            for (const sig of context.signalsHere()) {
              delivered.push(sig.target);
              mote.set("alert", mote.get("alert") + sig.payload[0]);
            }
          },
        },
      ],
    });

    world.addFocus(1, SPARSE_CHUNK, 1);
    expect(world.focusRegions()).toEqual([{ center: SPARSE_CHUNK, id: 1, radius: 1 }]);
    expect(world.materialisedChunkCount("seg")).toBe(0);

    world.step();
    expect(world.pendingSignalCount()).toBe(1);
    expect(world.pendingSignals()).toHaveLength(1);
    expect(world.wokenCells()).toContain(SPARSE_WAKE);
    expect(world.read("seg", SPARSE_CHUNK, "energy")).toBe(SPARSE_ENERGY_LOW);
    expect(world.read("seg", SPARSE_NEXT, "energy")).toBe(SPARSE_ENERGY_HIGH);

    world.step();
    world.step();
    expect(delivered).toEqual([SPARSE_TARGET]);
    expect(world.read("seg", SPARSE_TARGET, "alert")).toBe(SPARSE_SIGNAL_VAL);
    expect(Array.from(world.readCells("seg", [SPARSE_CHUNK, SPARSE_TARGET], "alert"))).toEqual([
      0,
      SPARSE_SIGNAL_VAL,
    ]);
    expect(world.editedCells("seg", "alert")).toEqual([[SPARSE_TARGET, SPARSE_SIGNAL_VAL]]);
    expect(world.materialisedTotal("seg", "alert")).toBe(SPARSE_SIGNAL_VAL);
    expect(world.compactKind("seg")).toBeGreaterThanOrEqual(0);
    expect(world.removeFocus(1)).toBe(true);
    expect(world.removeFocus(1)).toBe(false);

    const sparse = settleTransfersSparse(
      [
        [HIGH_CELL_A, TEN],
        [HIGH_CELL_B, 2],
      ],
      [{ amount: SMALL_DELTA, from: HIGH_CELL_A, to: HIGH_CELL_B }],
      SPARSE_QUANTUM,
    );
    expect(sparse.get(HIGH_CELL_A)).toBe(-SMALL_DELTA);
    expect(sparse.get(HIGH_CELL_B)).toBe(SMALL_DELTA);
  });

  test("runs multi-tier Atlas couplings, watermarks, ledger conservation, and snapshot restore", () => {
    const parentSpace = createCubicLattice([{ size: SIDE, wrap: true }], "von-neumann");
    const childSpace = createCubicLattice([{ size: ATLAS_CHILD_SIDE, wrap: true }], "von-neumann");
    let capturedAccess: Readonly<AtlasAccess> | undefined;

    const atlasSpec = {
      couplings: [
        {
          childTier: 1,
          ledgers: [
            {
              childField: "budget",
              childKind: "local",
              parentField: "budget",
              parentKind: "macro",
              quantum: 1,
            },
          ],
          name: "macro-to-local",
          parentTier: 0,
          periodRatio: 2,
          syncDown: (access: Readonly<AtlasAccess>, tick: number): void => {
            capturedAccess = access;
            const current = access.getWatermark(0, 0) ?? 0;
            if (tick >= current) {
              access.setWatermark(0, 0, tick + 1);
              access.wakeCell(1, 0);
            }
          },
          syncUp: (access: Readonly<AtlasAccess>, tick: number): void => {
            const localVal = access.read(1, "local", 0, "work");
            if (localVal > 0) {
              access.write({ field: "summary", kind: "macro", slot: 0, tier: 0 }, tick + localVal);
            }
          },
        },
      ],
      tiers: [
        {
          kinds: [
            {
              anchored: true,
              fields: {
                budget: { initial: TEN, quantum: 1, type: "f64" as const },
                summary: { initial: 0, type: "f64" as const },
              },
              name: "macro",
            },
          ],
          seed: 1,
          space: parentSpace,
          systems: [
            {
              kind: "macro",
              mode: "sequential" as const,
              name: "step-macro",
              run: (mote: Mote): void => {
                mote.set("summary", mote.get("summary") + 1);
              },
            },
          ],
        },
        {
          kinds: [
            {
              anchored: true,
              chunkSize: SIDE,
              fields: {
                budget: { initial: 0, quantum: 1, type: "f64" as const },
                work: { initial: 0, type: "f64" as const },
              },
              name: "local",
            },
          ],
          seed: 2,
          space: childSpace,
          systems: [
            {
              kind: "local",
              mode: "sequential" as const,
              name: "step-local",
              scope: { halo: 0, mode: "active" as const },
              run: (mote: Mote): void => {
                mote.set("work", mote.get("work") + 1);
              },
            },
          ],
        },
      ],
    };

    using atlas = createAtlas(atlasSpec);
    expect(atlas.tierCount).toBe(2);
    atlas.tierAddFocus(1, 0, 0, 0);
    atlas.run(ATLAS_RUN_TICKS);
    expect(atlas.tick).toBe(ATLAS_RUN_TICKS);
    expect(atlas.tierTick(0)).toBe(ATLAS_RUN_TICKS);
    expect(atlas.tierTick(1)).toBe(ATLAS_RUN_TICKS);
    expect(atlas.tierRead(0, "macro", 0, "summary")).toBeGreaterThan(0);
    expect(atlas.watermarks()).toEqual([{ cell: 0, scope: 0, tick: ATLAS_RUN_TICKS }]);
    expect(() => capturedAccess?.read(0, "macro", 0, "summary")).toThrow(RangeError);

    const saved = atlas.serialise();
    atlas.step();
    const afterStep = atlas.tierRead(0, "macro", 0, "summary");

    using restored = restoreAtlas(atlasSpec, saved);
    restored.step();
    expect(restored.tierRead(0, "macro", 0, "summary")).toBe(afterStep);
    expect(restored.watermarks()).toEqual(atlas.watermarks());
  });
});
