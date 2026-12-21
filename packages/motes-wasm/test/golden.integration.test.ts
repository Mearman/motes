import { describe, expect, test } from "vitest";
import * as motes from "@mearman/motes-wasm";
import { bits, goldenWorlds } from "./golden-worlds.ts";
import { storedManifest } from "./stored-goldens.ts";
import { budgetFor } from "../../../test/support/test-budget.ts";

const POINT_LOOKUPS = 64;
/** What building and reading back one golden space costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_SPACE = 25;
/** What one exponent of the deterministic maths costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_EXPONENT = 0.03;
/** What one dimension of the noise goldens costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_DIMENSION = 1;
/** What one draw of the random streams costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_DRAW = 0.005;
const MAX_GOLDEN_SPACE_CELLS = 4096;
const HEX = 16;
const MANIFEST_VERSION = 3;
const MAX_CUBIC_DIMS = 4;
const SIZE_THREE = 3;
const SIZE_FOUR = 4;
const SIZE_FIVE = 5;
const HEX_HEIGHT_FIVE = 5;
const HEX_WIDTH_FOUR = 4;
const CUBIC_SIZES = [1, 2, SIZE_THREE] as const;
const MAX_4D_SIZE = 2;
const HEX_SHAPES: readonly (readonly [number, number])[] = [
  [1, 1],
  [2, SIZE_THREE],
  [SIZE_THREE, SIZE_THREE],
  [HEX_HEIGHT_FIVE, HEX_WIDTH_FOUR],
];
const GEODESIC_FREQS = [1, 2, SIZE_THREE] as const;
const SW_NODES = 16;
const SW_REACH = 2;
const SW_REWIRING = 0.25;
const SW_SEED = 77;
const TOPO_SEGMENTS = 12;
const TOPO_STRANDS = 3;
const TOPO_TWISTS = 2;
const TOPO_SEG_MILES = 560;
const TOPO_RADIUS_MILES = 56;
const TOPO_ORBIT_AU = 1.9;
const TOPO_BRAID_AU = 0.04;
const TOPO_CIRC = 4;
const QUIN_AU = 1.4;
const QUIN_ANGLE = 0.25;
const QUIN_VEL = 0.005;
const SECTOR_VEL = 0.002;
const SECTOR_Z_AU = 0.02;
const DOCK_ANGLE = 1;
const SECTOR1_ANGLE = 2;
/** The axis extents of the golden continuous spaces, taken in order for each dimension, as `crates/motes-fixtures` takes them. */
const CONTINUOUS_EXTENT_FRACTIONAL = 2.5;
const CONTINUOUS_EXTENT_QUARTERS = 1.75;
const CONTINUOUS_EXTENTS = [
  SIZE_THREE,
  CONTINUOUS_EXTENT_FRACTIONAL,
  CONTINUOUS_EXTENT_QUARTERS,
  2,
] as const;
/** The bin sizes of the golden continuous spaces: one that divides every extent's whole part and one that divides none of them. */
const CONTINUOUS_FINE_BIN = 0.75;
const CONTINUOUS_BINS = [1, CONTINUOUS_FINE_BIN] as const;
const LOOKUP_STRIDE = 7;
const LOOKUP_MOD = 113;
const LOOKUP_SCALE = 0.087;
const LOOKUP_OFFSET = -1.3;
const HYPOT_Y = 3.5;
const REVERSE_SCALE = 0.75;
const POW_MOD_SCALE = 7;
const POW_DIV = 40;
const POW_SHIFT = 2;
const POW_CUBE = 3;
const MIN_EXP = -1080;
const MAX_EXP = 1030;
const SPECIALS_PAIR_FIELDS = 3;
const HALF = 0.5;
const SQRT2_MINUS_1 = 0.414_213_562_373_095_03;
const EXP_MAX_POS = 709.782_712_893_384;
const EXP_MIN_NEG = -745.133_219_101_941_1;
const TINY_MAG = 1e-300;
const ARBITRARY_NUM = 123_456.789;
const SEED_SEVEN = 7;
const SEED_TEN = 10;
const SEED_FORTY_TWO = 42;
const SEED_NINETY_NINE = 99;
const SEED_THOUSAND = 1000;
const SEED_12345 = 12_345;
const U32_HIGH_BIT = 0x8000_0000;
const U32_NEAR_MAX = 0xffff_fff0;
const U32_MAX = 0xffff_ffff;
const HASH_SEEDS = [0, 1, SEED_NINETY_NINE, U32_MAX] as const;
const HASH_COORDS = [
  [],
  [0],
  [1, 2],
  [U32_MAX, U32_HIGH_BIT, SEED_SEVEN],
  [SIZE_THREE, 1, SIZE_FOUR, 1, SIZE_FIVE],
] as const;
const NOISE_SEED = 5;
const NOISE_DIMS = 4;
const NOISE_AXIS_OFFSET = 3;
const NOISE_STEP = 0.173;
const NOISE_SHIFT = 4.9;
const FRACTAL_COUNT = 64;
const FRACTAL_X = 0.37;
const FRACTAL_Y = 0.41;
const FRACTAL_Y_MOD = 9;
const FRACTAL_LAC_MOD = 3;
const FRACTAL_LAC_STEP = 0.25;
const FRACTAL_GAIN = 0.5;
const FRACTAL_OCTAVES_MOD = 5;
const RNG_SEEDS = [0, 1, SEED_SEVEN, SEED_FORTY_TWO, SEED_12345, U32_HIGH_BIT, U32_MAX] as const;
const RNG_BOUNDS = [1, 2, SIZE_THREE, SEED_TEN, SEED_THOUSAND, U32_NEAR_MAX] as const;
const RNG_DRAWS = 64;
const RNG_BOUNDED_DRAWS = 16;
const DECIMAL_PAD = 10;
const DECIMAL_BASE = 10;
const CUBIC_MODES = [
  [false, "moore"],
  [false, "von-neumann"],
  [true, "moore"],
  [true, "von-neumann"],
] as const;

function fromBits(hex: string): number {
  if (hex === "NaN") {
    return Number.NaN;
  }
  const view = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));
  view.setBigUint64(0, BigInt(`0x${hex}`));

  return view.getFloat64(0);
}

function fallible(call: () => number): string {
  try {
    return bits(call());
  } catch {
    return "error";
  }
}

function buildCubicSpaces(): [string, motes.Space][] {
  const entries: [string, motes.Space][] = [];
  for (let dimensions = 1; dimensions <= MAX_CUBIC_DIMS; dimensions += 1) {
    for (const [wrap, neighbourhood] of CUBIC_MODES) {
      for (const size of CUBIC_SIZES) {
        if (dimensions === MAX_CUBIC_DIMS && size > MAX_4D_SIZE) {
          continue;
        }
        const axes: motes.Axis[] = Array.from({ length: dimensions }, (_dim, axis) => ({
          size: size + (axis % 2 === 1 ? 1 : 0),
          wrap,
        }));
        const label = `cubic ${String(dimensions)}d size ${String(size)} ${
          wrap ? "wrapped" : "bounded"
        } ${neighbourhood === "moore" ? "Moore" : "VonNeumann"}`;
        entries.push([label, motes.createCubicLattice(axes, neighbourhood)]);
      }
    }
  }

  return entries;
}

function buildHexSpaces(): [string, motes.Space][] {
  const entries: [string, motes.Space][] = [];
  for (const [columns, rows] of HEX_SHAPES) {
    for (const wrapQ of [false, true]) {
      for (const wrapR of [false, true]) {
        const label = `hex ${String(columns)}x${String(rows)} wrap q ${String(wrapQ)} r ${String(wrapR)}`;
        entries.push([label, motes.createHexLattice({ columns, rows, wrapQ, wrapR })]);
      }
    }
  }

  return entries;
}

/**
 * The wrap patterns of a golden continuous space, as `crates/motes-fixtures` labels them.
 * @param dimensions - The number of axes.
 * @returns Each pattern's label and whether each axis wraps.
 */
function continuousWrapPatterns(dimensions: number): [string, boolean[]][] {
  const patterns: [string, boolean[]][] = [
    ["wrapped", Array.from({ length: dimensions }, () => true)],
    ["bounded", Array.from({ length: dimensions }, () => false)],
  ];
  if (dimensions > 1) {
    patterns.push(["mixed", Array.from({ length: dimensions }, (_, axis) => axis % 2 === 0)]);
  }

  return patterns;
}

function buildContinuousSpaces(): [string, motes.Space][] {
  const entries: [string, motes.Space][] = [];
  for (let dimensions = 1; dimensions <= CONTINUOUS_EXTENTS.length; dimensions += 1) {
    for (const [label, wraps] of continuousWrapPatterns(dimensions)) {
      for (const bin of CONTINUOUS_BINS) {
        if (dimensions === CONTINUOUS_EXTENTS.length && bin < 1) {
          continue;
        }
        const axes = CONTINUOUS_EXTENTS.slice(0, dimensions).map((extent, axis) => ({
          extent,
          wrap: wraps[axis] === true,
        }));
        entries.push([
          `continuous ${String(dimensions)}d ${label} bin ${String(bin)}`,
          motes.createContinuousSpace({ axes, bin }),
        ]);
      }
    }
  }

  return entries;
}

function buildGoldenSpaces(): Record<string, motes.Space> {
  const out: Record<string, motes.Space> = Object.fromEntries([
    ...buildCubicSpaces(),
    ...buildHexSpaces(),
    ...buildContinuousSpaces(),
    ...GEODESIC_FREQS.map((frequency): [string, motes.Space] => [
      `geodesic ${String(frequency)}`,
      motes.createGeodesicSphere({ frequency }),
    ]),
  ]);
  out["network small world 16"] = motes.createSmallWorldNetwork(
    SW_NODES,
    SW_REACH,
    SW_REWIRING,
    SW_SEED,
  );
  out["topopolis sample"] = motes.createTopopolisSpace({
    axialCells: 1,
    braidRadiusAu: TOPO_BRAID_AU,
    circumferentialCells: TOPO_CIRC,
    orbitRadiusAu: TOPO_ORBIT_AU,
    radialShells: 1,
    segmentLengthMiles: TOPO_SEG_MILES,
    segments: TOPO_SEGMENTS,
    strands: TOPO_STRANDS,
    tubeRadiusMiles: TOPO_RADIUS_MILES,
    twists: TOPO_TWISTS,
  });
  out["orbital sample"] = motes.createOrbitalSystemSpace({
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
        angularVelocityRadPerTick: QUIN_VEL,
        bodyKind: "rockyDead",
        initialAngleRad: QUIN_ANGLE,
        name: "Quin",
        semiMajorAu: QUIN_AU,
        zAu: 0,
      },
      {
        angularVelocityRadPerTick: SECTOR_VEL,
        bodyKind: "topopolisSector",
        initialAngleRad: 0,
        name: "Sector 0",
        semiMajorAu: TOPO_ORBIT_AU,
        zAu: SECTOR_Z_AU,
      },
      {
        angularVelocityRadPerTick: SECTOR_VEL,
        bodyKind: "topopolisSector",
        initialAngleRad: SECTOR1_ANGLE,
        name: "Sector 1",
        semiMajorAu: TOPO_ORBIT_AU,
        zAu: -SECTOR_Z_AU,
      },
      {
        angularVelocityRadPerTick: SECTOR_VEL,
        bodyKind: "spaceDock",
        initialAngleRad: DOCK_ANGLE,
        name: "Dock 0",
        semiMajorAu: TOPO_ORBIT_AU,
        zAu: 0,
      },
    ],
    secondsPerTick: motes.DEFAULT_SECONDS_PER_TICK,
    starName: "Eta Leporis",
  });

  return out;
}

describe("v3 manifest golden parity", () => {
  const manifest = storedManifest();

  test("the manifest formatVersion is 3 and schemaHash matches", () => {
    expect(manifest.formatVersion).toBe(MANIFEST_VERSION);
    expect(manifest.schemaHash).toMatch(/^[0-9a-f]{16}$/u);
  });

  test("reproduces every golden world in v3_manifest.json", () => {
    expect(goldenWorlds(motes)).toEqual(manifest.worlds);
  });

  test(
    "reproduces every golden space (cubic, hex, geodesic, network, topopolis, orbital, continuous) to the bit",
    { timeout: budgetFor(Object.keys(buildGoldenSpaces()).length, MS_PER_SPACE) },
    () => {
      const spaces = buildGoldenSpaces();
      expect(Object.keys(spaces).sort()).toEqual(Object.keys(manifest.spaces).sort());

      const computed: Record<string, unknown> = {};
      for (const [name, space] of Object.entries(spaces)) {
        const topology = motes.materializeTopology(space, MAX_GOLDEN_SPACE_CELLS);
        const kind = space.kind();
        const axisSizes =
          kind.kind === "cubic"
            ? kind.axes.map((axis) => axis.size)
            : kind.kind === "topopolis"
              ? [kind.segments, kind.axialCells * kind.circumferentialCells, kind.radialShells]
              : [];
        const centres = Array.from({ length: space.cellCount }, (_, cell) =>
          Array.from(space.centreOf(cell), bits),
        );
        const cellContaining: (number | null)[] = [];
        for (let index = 0; index < POINT_LOOKUPS; index += 1) {
          const point = Array.from(
            { length: space.dimensions },
            (_, axis) =>
              ((index * (2 * axis + LOOKUP_STRIDE)) % LOOKUP_MOD) * LOOKUP_SCALE + LOOKUP_OFFSET,
          );
          cellContaining.push(space.cellContaining(point) ?? null);
        }

        computed[name] = {
          axisSizes,
          cellContaining,
          cellCount: space.cellCount,
          "cellsWithin(0, 2)": motes.cellsWithin(space, 0, 2),
          centres,
          kind,
          reverseEdge: Array.from(topology.reverseEdge),
          rowStart: Array.from(topology.rowStart),
          sources: Array.from(topology.sources),
          targets: Array.from(topology.targets),
        };
      }

      expect(computed).toEqual(manifest.spaces);
    },
  );

  test(
    "reproduces every deterministic maths golden to the bit",
    { timeout: budgetFor(MAX_EXP - MIN_EXP + 1, MS_PER_EXPONENT) },
    () => {
      const { inputs, outputs } = manifest.maths;
      const angles = (inputs.angles ?? []).map(fromBits);
      const exponents = (inputs.exponents ?? []).map(fromBits);
      const positives = (inputs.positives ?? []).map(fromBits);
      const unit = (inputs.unit ?? []).map(fromBits);
      const wide = (inputs.wide ?? []).map(fromBits);

      expect(angles.map((x) => fallible(() => motes.sin(x)))).toEqual(outputs["sin(angles)"]);
      expect(angles.map((x) => fallible(() => motes.cos(x)))).toEqual(outputs["cos(angles)"]);
      expect(angles.map((x) => fallible(() => motes.tan(x)))).toEqual(outputs["tan(angles)"]);
      expect(wide.map((x) => fallible(() => motes.sin(x)))).toEqual(outputs["sin(wide)"]);
      expect(wide.map((x) => bits(motes.atan(x)))).toEqual(outputs["atan(wide)"]);
      expect(unit.map((x) => bits(motes.asin(x)))).toEqual(outputs["asin(unit)"]);
      expect(unit.map((x) => bits(motes.acos(x)))).toEqual(outputs["acos(unit)"]);
      expect(exponents.map((x) => bits(motes.exp(x)))).toEqual(outputs["exp(exponents)"]);
      expect(positives.map((x) => bits(motes.log(x)))).toEqual(outputs["log(positives)"]);
      expect(exponents.map((x) => bits(motes.log(x)))).toEqual(outputs["log(exponents)"]);
      expect(exponents.map((x) => bits(motes.cbrt(x)))).toEqual(outputs["cbrt(exponents)"]);
      expect(angles.map((x) => bits(motes.hypot(x, HYPOT_Y)))).toEqual(
        outputs["hypot(angles, 3.5)"],
      );
      expect(angles.map((y) => bits(motes.atan2(y, -y * REVERSE_SCALE + 1)))).toEqual(
        outputs["atan2(angles, reversed angles)"],
      );
      expect(
        positives.map((x) =>
          bits(motes.pow(x, Math.floor(x * POW_MOD_SCALE) / POW_DIV - POW_SHIFT)),
        ),
      ).toEqual(outputs["pow(positives, angles / 40)"]);
      expect(angles.map((x) => bits(motes.pow(x, POW_CUBE)))).toEqual(outputs["pow(angles, 3)"]);

      const powers: string[] = [];
      for (let exponent = MIN_EXP; exponent <= MAX_EXP; exponent += 1) {
        powers.push(bits(motes.exactPowerOfTwo(exponent)));
      }
      expect(powers).toEqual(outputs["exact_power_of_two(-1080..=1030)"]);

      const expectedPairs = outputs["atan2, pow, hypot, max, min (specials x specials)"];
      if (!Array.isArray(expectedPairs)) {
        throw new TypeError("expected array for specials x specials");
      }
      const specials = [
        0,
        -0,
        1,
        -1,
        HALF,
        -HALF,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        Number.NaN,
        fromBits("0010000000000000"),
        Number.MIN_VALUE,
        Number.MAX_VALUE,
        -Number.MAX_VALUE,
        Number.EPSILON,
        Math.PI,
        Math.PI / 2,
        Math.PI / 2 / 2,
        SQRT2_MINUS_1,
        motes.MAX_TRIG_ARGUMENT,
        -motes.MAX_TRIG_ARGUMENT,
        EXP_MAX_POS,
        EXP_MIN_NEG,
        TINY_MAG,
        ARBITRARY_NUM,
      ];
      let pairIndex = 0;
      for (const y of specials) {
        for (const x of specials) {
          const expected: unknown = expectedPairs[pairIndex];
          if (!Array.isArray(expected)) {
            throw new TypeError("expected tuple");
          }
          expect([bits(motes.atan2(y, x)), bits(motes.pow(y, x)), bits(motes.hypot(y, x))]).toEqual(
            expected.slice(0, SPECIALS_PAIR_FIELDS),
          );
          pairIndex += 1;
        }
      }
    },
  );

  test(
    "reproduces every noise golden to the bit",
    { timeout: budgetFor(NOISE_DIMS, MS_PER_DIMENSION) },
    () => {
      const hashes = HASH_SEEDS.flatMap((seed) =>
        HASH_COORDS.map((point) => bits(motes.hashToUnit(seed, point))),
      );
      expect(hashes).toEqual(manifest.noise.hashToUnit);

      for (let dimensions = 1; dimensions <= NOISE_DIMS; dimensions += 1) {
        const points = Array.from({ length: FRACTAL_COUNT }, (_idx, index) =>
          Array.from(
            { length: dimensions },
            (_ax, axis) => index * (axis + NOISE_AXIS_OFFSET) * NOISE_STEP - NOISE_SHIFT,
          ),
        );
        expect(points.map((point) => bits(motes.valueNoise(NOISE_SEED, point)))).toEqual(
          manifest.noise.valueNoise[`${String(dimensions)}d`],
        );
      }

      const fractal = Array.from({ length: FRACTAL_COUNT }, (_, index) =>
        bits(
          motes.fractalNoise(index, [index * FRACTAL_X, (index % FRACTAL_Y_MOD) * FRACTAL_Y], {
            gain: FRACTAL_GAIN,
            lacunarity: (index % FRACTAL_LAC_MOD) * FRACTAL_LAC_STEP + 2,
            octaves: 1 + (index % FRACTAL_OCTAVES_MOD),
          }),
        ),
      );
      expect(fractal).toEqual(manifest.noise.fractalNoise);
    },
  );

  test(
    "reproduces every RNG golden stream and bounded draw to the bit",
    {
      timeout: budgetFor(
        RNG_SEEDS.length * (RNG_DRAWS + RNG_BOUNDED_DRAWS * (1 + RNG_BOUNDS.length)),
        MS_PER_DRAW,
      ),
    },
    () => {
      const computed: Record<string, unknown> = {};

      for (const seed of RNG_SEEDS) {
        const rng = motes.createRng(seed);
        const seedState = Array.from(motes.seedState(seed));
        const stream = Array.from({ length: RNG_DRAWS }, () => rng.nextU32());
        const floats = Array.from({ length: RNG_BOUNDED_DRAWS }, () => bits(rng.nextFloat()));
        const nextInt: Record<string, number[]> = {};
        for (const bound of RNG_BOUNDS) {
          nextInt[String(bound)] = Array.from({ length: RNG_BOUNDED_DRAWS }, () =>
            rng.nextInt(bound),
          );
        }
        const key = seed.toString(DECIMAL_BASE).padStart(DECIMAL_PAD, "0");
        expect(Number(key).toString(HEX)).toBeDefined();
        computed[key] = {
          floats,
          nextInt,
          seedState,
          stateAfter: Array.from(rng.state()),
          stream,
        };
      }

      expect(computed).toEqual(manifest.rng);
    },
  );

  test("reproduces every transfer settlement golden to the bit (dense & sparse)", () => {
    for (const entry of manifest.transfers) {
      const quantum = fromBits(entry.quantum);
      const balances = Float64Array.from(entry.balances, fromBits);
      const requests: motes.Transfer[] = entry.requests.map(([from, to, amountBits]) => ({
        amount: fromBits(amountBits),
        from,
        to,
      }));
      const denseDelta = motes.settleTransfers(balances, requests, quantum);
      expect(Array.from(denseDelta, bits)).toEqual(entry.change);

      const sparseBalances = new Map<number, number>(
        Array.from(balances, (balance, cell) => [cell, balance]),
      );
      const sparseDelta = motes.settleTransfersSparse(sparseBalances, requests, quantum);
      for (let cell = 0; cell < balances.length; cell += 1) {
        const expected = entry.change[cell];
        const actual = sparseDelta.get(cell);
        if (actual !== undefined) {
          expect(bits(actual)).toBe(expected);
        } else {
          expect(expected).toBe("0000000000000000");
        }
      }
    }
  });
});
