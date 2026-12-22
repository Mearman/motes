import type * as Motes from "../src/index.ts";

/**
 * The shared worlds of `crates/motes-fixtures/src/worlds.rs` whose walkers draw with their pens, one for each kind of space, written as TypeScript behaviours, and the sample spaces the manifest's `spaces` and these worlds share. The module only takes the package as an argument, as `golden-worlds.ts` does.
 */

const DRAWING_KIND = "walker";
const DRAWING_TAG = "tag";
const DRAWING_WALKERS = 5;
/** The extent of the wrapped axis. */
const DRAWING_ACROSS = 5;
/** The extent of the bounded axis. */
const DRAWING_DOWN = 4;
const DRAWING_BIN = 1;
const DRAWING_SEED = 13;
const DRAWING_STEP = 0.75;
const DRAWING_STEP_CHOICES = 3;
/** How far the synchronous pass carries each walker across, far enough to cross the seam often. */
const DRAWING_DRIFT = 1.5;
const DRAWING_TOGGLE_PERIOD = 4;
const DRAWING_COLOUR_PERIOD = 3;
const DRAWING_COLOURS = 5;
const DRAWING_WIDTH_PERIOD = 5;
const DRAWING_BASE_WIDTH = 0.5;
const DRAWING_WIDTH_STEP = 0.25;
const DRAWING_WIDTHS = 3;
/** The walker that clears its strokes, and how often. */
const DRAWING_CLEARER = 1;
const DRAWING_CLEAR_PERIOD = 13;
const DRAWING_PLACEMENT_X = 0.875;
const DRAWING_PLACEMENT_Y = 0.625;
/** The walker whose pen is lowered and the one whose colour is set before the run, outside any pass. */
const DRAWING_LOWERED = 0;
const DRAWING_COLOURED = 2;
const DRAWING_START_COLOUR = 4;

/**
 * Walkers in a continuous plane, wrapped across and bounded down, that lower and raise their pens, change colour and width, wander a sequential pass and drift a synchronous one across the seam, and now and then clear what they drew.
 * @param motes - The package.
 * @returns The world at tick 0 with its walkers placed, one pen lowered and one coloured.
 */
function drawing(motes: typeof Motes): Motes.World {
  const world = motes.createWorld({
    kinds: [
      {
        anchored: false,
        fields: { [DRAWING_TAG]: { initial: 0, type: "f64" } },
        name: DRAWING_KIND,
      },
    ],
    seed: DRAWING_SEED,
    space: motes.createContinuousSpace({
      axes: [
        { extent: DRAWING_ACROSS, wrap: true },
        { extent: DRAWING_DOWN, wrap: false },
      ],
      bin: DRAWING_BIN,
    }),
    systems: [
      {
        kind: DRAWING_KIND,
        mode: "sequential",
        name: "wander",
        run: (mote, context): void => {
          const { slot } = mote;
          const { tick } = context;
          if ((tick + slot) % DRAWING_TOGGLE_PERIOD === 0) {
            if (mote.pen.down) {
              mote.penUp();
            } else {
              mote.penDown();
            }
          }
          if (tick % DRAWING_COLOUR_PERIOD === 0) {
            mote.setPenColour((slot + tick) % DRAWING_COLOURS);
          }
          if (tick % DRAWING_WIDTH_PERIOD === 1) {
            mote.setPenWidth(DRAWING_BASE_WIDTH + DRAWING_WIDTH_STEP * (slot % DRAWING_WIDTHS));
          }
          const [x = 0, y = 0] = mote.position;
          const stepX = (context.rng.nextInt(DRAWING_STEP_CHOICES) - 1) * DRAWING_STEP;
          const stepY = (context.rng.nextInt(DRAWING_STEP_CHOICES) - 1) * DRAWING_STEP;
          const movedY = y + stepY;
          // A step that would leave the bounded axis is taken the other way.
          const nextY = movedY >= 0 && movedY < DRAWING_DOWN ? movedY : y - stepY;
          mote.moveTo([x + stepX, nextY]);
          if (
            slot === DRAWING_CLEARER &&
            tick % DRAWING_CLEAR_PERIOD === DRAWING_CLEAR_PERIOD - 1
          ) {
            mote.clearDrawing();
          }
        },
      },
      {
        kind: DRAWING_KIND,
        mode: "synchronous",
        name: "drift",
        run: (mote): void => {
          const [x = 0, y = 0] = mote.position;
          mote.moveTo([x + DRAWING_DRIFT, y]);
        },
      },
    ],
  });
  for (let index = 0; index < DRAWING_WALKERS; index++) {
    world.spawn(DRAWING_KIND, {
      position: [index * DRAWING_PLACEMENT_X, (index * DRAWING_PLACEMENT_Y) % DRAWING_DOWN],
    });
  }
  world.penDown(DRAWING_KIND, DRAWING_LOWERED);
  world.setPenColour(DRAWING_KIND, DRAWING_COLOURED, DRAWING_START_COLOUR);

  return world;
}

/**
 * Every walker's pen, the number of strokes and each stroke drawn in the last tick computed.
 * @param world - The drawing world.
 * @returns The reads, as the Rust fixtures make them.
 */
export function drawingProbe(world: Motes.World): number[] {
  const values: number[] = [];
  for (let slot = 0; slot < DRAWING_WALKERS; slot++) {
    const pen = world.pen(DRAWING_KIND, slot);
    values.push(pen.down ? 1 : 0, pen.colour, pen.width);
  }
  const strokes = world.strokes();
  values.push(strokes.length);
  const last = Math.max(world.tick - 1, 0);
  for (const stroke of strokes) {
    if (stroke.tick === last) {
      values.push(
        stroke.mote,
        stroke.tick,
        stroke.colour,
        stroke.width,
        ...stroke.start,
        ...stroke.end,
      );
    }
  }

  return values;
}

const HALF = 0.5;
const HEX_COLUMNS = 5;
const HEX_ROWS = 4;
const HEX_SEED = 17;
const HEX_ROW_SPACING = 1.5;
const HEX_STEP_CHOICES = 6;
/** How many columns the synchronous pass carries each walker along its row, so it crosses the seam of q often. */
const HEX_DRIFT_COLUMNS = 2;
const HEX_TOGGLE_PERIOD = 3;
const HEX_COLOUR_PERIOD = 4;
const HEX_COLOURS = 5;
/** The walker whose pen is lowered before the run, outside any pass. */
const HEX_LOWERED = 1;
/** The square of the distance between the centres of two hexagons of circumradius 1 side by side. */
const SIDE_BY_SIDE_SQUARED = 3;
const SQRT_THREE = Math.sqrt(SIDE_BY_SIDE_SQUARED);
const HALF_ACROSS = SQRT_THREE * HALF;
/** The six steps in the plane to the centres of the adjacent hexagons, in the order a draw picks them. */
const HEX_STEPS: readonly (readonly [number, number])[] = [
  [SQRT_THREE, 0],
  [-SQRT_THREE, 0],
  [HALF_ACROSS, HEX_ROW_SPACING],
  [-HALF_ACROSS, -HEX_ROW_SPACING],
  [HALF_ACROSS, -HEX_ROW_SPACING],
  [-HALF_ACROSS, HEX_ROW_SPACING],
];

/**
 * Walkers on a hexagonal lattice wrapped on both axes that lower and raise their pens, change colour, step to an adjacent hexagon in a sequential pass and drift a synchronous one along a row across the seam, so the engine splits their strokes where they cross it.
 * @param motes - The package.
 * @returns The world at tick 0 with a walker at the centre of each of the first cells along the diagonal and one pen lowered.
 */
function hexDrawing(motes: typeof Motes): Motes.World {
  const space = motes.createHexLattice({
    columns: HEX_COLUMNS,
    rows: HEX_ROWS,
    wrapQ: true,
    wrapR: true,
  });
  const world = motes.createWorld({
    kinds: [
      {
        anchored: false,
        fields: { [DRAWING_TAG]: { initial: 0, type: "f64" } },
        name: DRAWING_KIND,
      },
    ],
    seed: HEX_SEED,
    space,
    systems: [
      {
        kind: DRAWING_KIND,
        mode: "sequential",
        name: "wander",
        run: (mote, context): void => {
          const { slot } = mote;
          const { tick } = context;
          if ((tick + slot) % HEX_TOGGLE_PERIOD === 0) {
            if (mote.pen.down) {
              mote.penUp();
            } else {
              mote.penDown();
            }
          }
          if (tick % HEX_COLOUR_PERIOD === 0) {
            mote.setPenColour((slot + tick) % HEX_COLOURS);
          }
          const [x = 0, y = 0] = mote.position;
          const step = HEX_STEPS[context.rng.nextInt(HEX_STEP_CHOICES)];
          if (step === undefined) {
            throw new RangeError("a draw picked no step to an adjacent hexagon");
          }
          mote.moveTo([x + step[0], y + step[1]]);
        },
      },
      {
        kind: DRAWING_KIND,
        mode: "synchronous",
        name: "drift",
        run: (mote): void => {
          const [x = 0, y = 0] = mote.position;
          mote.moveTo([x + HEX_DRIFT_COLUMNS * SQRT_THREE, y]);
        },
      },
    ],
  });
  for (let index = 0; index < DRAWING_WALKERS; index++) {
    const cell = (index * (HEX_COLUMNS + 1)) % (HEX_COLUMNS * HEX_ROWS);
    world.spawn(DRAWING_KIND, { position: Array.from(space.centreOf(cell)) });
  }
  world.penDown(DRAWING_KIND, HEX_LOWERED);

  return world;
}

const NETWORK_NODES = 16;
const NETWORK_REACH = 2;
const NETWORK_REWIRING = 0.25;
const NETWORK_SEED = 77;

/**
 * The sample small-world network, which the manifest's `spaces` record and the network drawing world uses.
 * @param motes - The package.
 * @returns The space.
 */
export function sampleNetwork(motes: typeof Motes): Motes.Space {
  return motes.createSmallWorldNetwork(
    NETWORK_NODES,
    NETWORK_REACH,
    NETWORK_REWIRING,
    NETWORK_SEED,
  );
}

const TOPOPOLIS_SEGMENTS = 12;
const TOPOPOLIS_STRANDS = 3;
const TOPOPOLIS_TWISTS = 2;
const TOPOPOLIS_SEGMENT_MILES = 560;
const TOPOPOLIS_TUBE_MILES = 56;
const TOPOPOLIS_ORBIT_AU = 1.9;
const TOPOPOLIS_BRAID_AU = 0.04;
const TOPOPOLIS_CIRCUMFERENTIAL_CELLS = 4;

/**
 * The sample topopolis, which the manifest's `spaces` record and the topopolis drawing world uses.
 * @param motes - The package.
 * @returns The space.
 */
export function sampleTopopolis(motes: typeof Motes): Motes.Space {
  return motes.createTopopolisSpace({
    axialCells: 1,
    braidRadiusAu: TOPOPOLIS_BRAID_AU,
    circumferentialCells: TOPOPOLIS_CIRCUMFERENTIAL_CELLS,
    orbitRadiusAu: TOPOPOLIS_ORBIT_AU,
    radialShells: 1,
    segmentLengthMiles: TOPOPOLIS_SEGMENT_MILES,
    segments: TOPOPOLIS_SEGMENTS,
    strands: TOPOPOLIS_STRANDS,
    tubeRadiusMiles: TOPOPOLIS_TUBE_MILES,
    twists: TOPOPOLIS_TWISTS,
  });
}

const QUIN_AU = 1.4;
const QUIN_ANGLE = 0.25;
const QUIN_VELOCITY = 0.005;
const SECTOR_VELOCITY = 0.002;
const SECTOR_Z_AU = 0.02;
const SECOND_SECTOR_ANGLE = 2;
const DOCK_ANGLE = 1;

/**
 * The sample orbital system, which the manifest's `spaces` record and the orbital drawing world uses.
 * @param motes - The package.
 * @returns The space.
 */
export function sampleOrbitalSystem(motes: typeof Motes): Motes.Space {
  return motes.createOrbitalSystemSpace({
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
        angularVelocityRadPerTick: QUIN_VELOCITY,
        bodyKind: "rockyDead",
        initialAngleRad: QUIN_ANGLE,
        name: "Quin",
        semiMajorAu: QUIN_AU,
        zAu: 0,
      },
      {
        angularVelocityRadPerTick: SECTOR_VELOCITY,
        bodyKind: "topopolisSector",
        initialAngleRad: 0,
        name: "Sector 0",
        semiMajorAu: TOPOPOLIS_ORBIT_AU,
        zAu: SECTOR_Z_AU,
      },
      {
        angularVelocityRadPerTick: SECTOR_VELOCITY,
        bodyKind: "topopolisSector",
        initialAngleRad: SECOND_SECTOR_ANGLE,
        name: "Sector 1",
        semiMajorAu: TOPOPOLIS_ORBIT_AU,
        zAu: -SECTOR_Z_AU,
      },
      {
        angularVelocityRadPerTick: SECTOR_VELOCITY,
        bodyKind: "spaceDock",
        initialAngleRad: DOCK_ANGLE,
        name: "Dock 0",
        semiMajorAu: TOPOPOLIS_ORBIT_AU,
        zAu: 0,
      },
    ],
    secondsPerTick: motes.DEFAULT_SECONDS_PER_TICK,
    starName: "Eta Leporis",
  });
}

const CELL_SEED = 19;
/** How many cells apart the walkers are placed, folded into the space. */
const CELL_PLACEMENT_STRIDE = 7;
const CELL_TOGGLE_PERIOD = 3;
const CELL_COLOUR_PERIOD = 4;
const CELL_COLOURS = 5;
/** Each walker clears its strokes every this many ticks, offset by its slot. */
const CELL_CLEAR_PERIOD = 11;
/** The walker whose pen is lowered before the run, outside any pass. */
const CELL_LOWERED = 1;
const CUBIC_DRAWING_COLUMNS = 4;
const CUBIC_DRAWING_ROWS = 3;
const GEODESIC_DRAWING_FREQUENCY = 2;

/**
 * Moves a walker to the centre of a neighbour of the cell it stands in.
 * @param space - The world's space.
 * @param mote - The walker.
 * @param choose - Picks a place in the list of neighbours from its length.
 */
function stepToNeighbour(
  space: Motes.Space,
  mote: Motes.Mote,
  choose: (count: number) => number,
): void {
  const cell = space.cellContaining(mote.position);
  if (cell === undefined) {
    throw new RangeError("a walker stands outside every cell");
  }
  const cells = space.neighbours(cell);
  const next = cells[choose(cells.length)];
  if (next === undefined) {
    throw new RangeError(`cell ${String(cell)} has no neighbour at the place chosen`);
  }
  mote.moveTo(space.centreOf(next));
}

/**
 * Walkers that lower and raise their pens, change colour, step to a neighbouring cell's centre in a sequential pass and in a synchronous one, and clear what they drew.
 * @param motes - The package.
 * @param space - The space they walk in.
 * @returns The world at tick 0 with the walkers at the centres of cells a stride apart and one pen lowered.
 */
function cellDrawing(motes: typeof Motes, space: Motes.Space): Motes.World {
  const world = motes.createWorld({
    kinds: [
      {
        anchored: false,
        fields: { [DRAWING_TAG]: { initial: 0, type: "f64" } },
        name: DRAWING_KIND,
      },
    ],
    seed: CELL_SEED,
    space,
    systems: [
      {
        kind: DRAWING_KIND,
        mode: "sequential",
        name: "wander",
        run: (mote, context): void => {
          const { slot } = mote;
          const { tick } = context;
          if ((tick + slot) % CELL_CLEAR_PERIOD === CELL_CLEAR_PERIOD - 1) {
            mote.clearDrawing();
          }
          if ((tick + slot) % CELL_TOGGLE_PERIOD === 0) {
            if (mote.pen.down) {
              mote.penUp();
            } else {
              mote.penDown();
            }
          }
          if (tick % CELL_COLOUR_PERIOD === 0) {
            mote.setPenColour((slot + tick) % CELL_COLOURS);
          }
          stepToNeighbour(space, mote, (count) => context.rng.nextInt(count));
        },
      },
      {
        kind: DRAWING_KIND,
        mode: "synchronous",
        name: "follow",
        run: (mote): void => {
          stepToNeighbour(space, mote, (count) => mote.slot % count);
        },
      },
    ],
  });
  for (let index = 0; index < DRAWING_WALKERS; index++) {
    const cell = (index * CELL_PLACEMENT_STRIDE) % space.cellCount;
    world.spawn(DRAWING_KIND, { position: space.centreOf(cell) });
  }
  world.penDown(DRAWING_KIND, CELL_LOWERED);

  return world;
}

/**
 * How to build every world whose walkers draw.
 * @param motes - The package, from the Node or the browser build.
 * @returns The makers, keyed as in `v3_manifest.json`.
 */
export function drawingWorlds(motes: typeof Motes): Record<string, () => Motes.World> {
  return {
    "cubic drawing": () =>
      cellDrawing(
        motes,
        motes.createCubicLattice(
          [
            { size: CUBIC_DRAWING_COLUMNS, wrap: true },
            { size: CUBIC_DRAWING_ROWS, wrap: false },
          ],
          "moore",
        ),
      ),
    drawing: () => drawing(motes),
    "geodesic drawing": () =>
      cellDrawing(motes, motes.createGeodesicSphere({ frequency: GEODESIC_DRAWING_FREQUENCY })),
    "hex drawing": () => hexDrawing(motes),
    "network drawing": () => cellDrawing(motes, sampleNetwork(motes)),
    "orbital drawing": () => cellDrawing(motes, sampleOrbitalSystem(motes)),
    "topopolis drawing": () => cellDrawing(motes, sampleTopopolis(motes)),
  };
}
