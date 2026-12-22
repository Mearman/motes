import type * as Motes from "../src/index.ts";

/**
 * The shared worlds of `crates/motes-fixtures/src/worlds.rs`, written as TypeScript behaviours, and the `worlds` entries of `crates/motes/tests/golden/v3_manifest.json` they must reproduce. The module only takes the package as an argument, so the same code runs against the Node build in vitest and the browser build in each engine.
 */

/** One world's golden entry: snapshots after several tick counts and reads after every tick of a run. */
export interface GoldenEntry {
  readonly snapshots: Readonly<Record<string, string>>;
  readonly probesAfterEachTick: readonly (readonly string[])[];
}

/** The number of ticks probed, which is also the last tick count snapshotted. */
const PROBED_TICKS = 60;
/** A tick count between the first ticks and the last. */
const MIDDLE_TICKS = 7;
/** The tick counts the snapshots are taken at, as `crates/motes-fixtures` takes them. */
const TICK_COUNTS = [0, 1, MIDDLE_TICKS, PROBED_TICKS] as const;
/** The seed of the second rich world; the first has seed 1. */
const SECOND_RICH_SEED = 7;
/** The seeds of the two rich worlds. */
const RICH_SEEDS = [1, SECOND_RICH_SEED] as const;
const SNAPSHOT_DIGITS = 3;
const HEX = 16;
const HEX_DIGITS = 16;
const STEP_CHOICES = 3;

/**
 * A double as its bit pattern in 16 hex digits, or `"NaN"`.
 * @param value - The double.
 * @returns The bits.
 */
export function bits(value: number): string {
  if (Number.isNaN(value)) {
    return "NaN";
  }
  const view = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));
  view.setFloat64(0, value);

  return view.getBigUint64(0).toString(HEX).padStart(HEX_DIGITS, "0");
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const GROUP = 3;
const SEXTET = 6;
const SEXTET_MASK = 0b11_1111;
const BYTE = 8;

/**
 * Bytes as standard base64 with padding, without depending on `Buffer` or `btoa`.
 * @param bytes - The bytes.
 * @returns The text.
 */
export function base64(bytes: Uint8Array): string {
  let text = "";
  for (let start = 0; start < bytes.length; start += GROUP) {
    const chunk = bytes.subarray(start, start + GROUP);
    let group = 0;
    for (let index = 0; index < GROUP; index++) {
      group = group * (1 << BYTE) + (chunk[index] ?? 0);
    }
    for (let position = 0; position <= GROUP; position++) {
      const shift = (GROUP - position) * SEXTET;
      text += position <= chunk.length ? ALPHABET.charAt((group >> shift) & SEXTET_MASK) : "=";
    }
  }

  return text;
}

/**
 * A torus of two wrapped axes.
 * @param motes - The package.
 * @param side - The side.
 * @param neighbourhood - The neighbourhood.
 * @returns The lattice.
 */
function torus(
  motes: typeof Motes,
  side: number,
  neighbourhood: Motes.Neighbourhood,
): Motes.CubicLattice {
  return motes.createCubicLattice(
    [
      { size: side, wrap: true },
      { size: side, wrap: true },
    ],
    neighbourhood,
  );
}

/**
 * The first two coordinates of a mote, as the Rust fixtures read them.
 * @param mote - The mote.
 * @returns Its x and y.
 */
function xy(mote: Motes.Mote): readonly [number, number] {
  const [x = 0, y = 0] = mote.position;

  return [x, y];
}

/**
 * Moves a mote one random step on a torus of a side, folding the point back into range as the Rust fixtures do.
 * @param mote - The mote.
 * @param context - Its context.
 * @param side - The torus side.
 */
function wanderOnTorus(mote: Motes.Mote, context: Motes.Context, side: number): void {
  const [x, y] = xy(mote);
  const stepX = context.rng.nextInt(STEP_CHOICES);
  const stepY = context.rng.nextInt(STEP_CHOICES);
  mote.moveTo([(x + stepX - 1 + side) % side, (y + stepY - 1 + side) % side]);
}

const RICH_SIDE = 8;
const WATER_QUANTUM = 0.0625;
const DIFFUSION_SHARE = 8;
const BREED_ENERGY = 6;
const NEWBORN_ENERGY = 3;
const GROWTH_CHOICES = 4;
const GROW_PERIOD = 3;
const INITIAL_WATER = 100;
const SECOND_WATER_CELL = 27;
const SECOND_WATER_AMOUNT = 50.5;
const WALKER_COUNT = 5;
const WALKER_ENERGY = 4;

/**
 * The rich world: conserved diffusion, walkers that move, breed and die, and a slower growth system.
 * @param motes - The package.
 * @param seed - The world's seed.
 * @returns The world at tick 0 with its water and walkers placed.
 */
function rich(motes: typeof Motes, seed: number): Motes.World {
  const space = torus(motes, RICH_SIDE, "moore");
  const world = motes.createWorld({
    kinds: [
      {
        anchored: true,
        fields: {
          soil: { initial: 0, type: "i32" },
          water: { initial: 0, quantum: WATER_QUANTUM, type: "f64" },
        },
        name: "cell",
      },
      {
        anchored: false,
        fields: { energy: { initial: WALKER_ENERGY, type: "f64" } },
        name: "walker",
      },
    ],
    seed,
    space,
    systems: [
      {
        kind: "cell",
        mode: "synchronous",
        name: "diffuse",
        run: (mote, context): void => {
          const amount = mote.get("water") / DIFFUSION_SHARE;
          for (const neighbour of space.neighbours(mote.slot)) {
            context.transfer("water", mote.slot, neighbour, amount);
          }
        },
      },
      {
        kind: "walker",
        mode: "sequential",
        name: "wander",
        run: (mote, context): void => {
          const [x, y] = xy(mote);
          const stepX = context.rng.nextInt(STEP_CHOICES);
          const stepY = context.rng.nextInt(STEP_CHOICES);
          mote.moveTo([x + stepX - 1, y + stepY - 1]);
          const energy = mote.get("energy") - 1;
          const gain = context.rng.nextInt(STEP_CHOICES);
          mote.set("energy", energy + gain);
          if (mote.get("energy") > BREED_ENERGY) {
            context.spawn("walker", { fields: { energy: NEWBORN_ENERGY }, position: [x, y] });
            mote.set("energy", NEWBORN_ENERGY);
          } else if (mote.get("energy") <= 0) {
            mote.kill();
          }
        },
      },
      {
        kind: "cell",
        mode: "sequential",
        name: "grow",
        period: GROW_PERIOD,
        run: (mote, context): void => {
          const soil = mote.get("soil");
          mote.set("soil", soil + context.rng.nextInt(GROWTH_CHOICES));
        },
      },
    ],
  });
  world.write("cell", 0, "water", INITIAL_WATER);
  world.write("cell", SECOND_WATER_CELL, "water", SECOND_WATER_AMOUNT);
  for (let index = 0; index < WALKER_COUNT; index++) {
    world.spawn("walker", { position: [index, index] });
  }

  return world;
}

const TERRAIN_SIDE = 40;
const CHUNK = 64;
const TERRAIN_SEED = 99;
const NOISE_SCALE = 9;
const HEIGHT_RANGE = 100;
const OCTAVES = 3;
const HEIGHT_QUANTUM = 0.125;
const MARK_CHOICES = 3;
const DROP_THRESHOLD = 20;
const DIG_AMOUNT = 0.5;
const DIG_PERIOD = 5;
const PROBED_HEIGHT_CELL = 5;
const PROBED_MARK_CELL = 777;

/**
 * A generated terrain dug by a synchronous system every fifth tick.
 * @param motes - The package.
 * @returns The world at tick 0.
 */
function generated(motes: typeof Motes): Motes.World {
  const space = torus(motes, TERRAIN_SIDE, "von-neumann");

  return motes.createWorld({
    kinds: [
      {
        anchored: true,
        chunkSize: CHUNK,
        fields: {
          height: {
            generator: {
              chunkSize: CHUNK,
              generate: (cell, inSpace, seed): number => {
                const [x = 0, y = 0] = inSpace.centreOf(cell);

                return (
                  motes.fractalNoise(seed, [x / NOISE_SCALE, y / NOISE_SCALE], {
                    octaves: OCTAVES,
                  }) * HEIGHT_RANGE
                );
              },
              seed: TERRAIN_SEED,
            },
            initial: 0,
            quantum: HEIGHT_QUANTUM,
            type: "f64",
          },
          mark: { initial: 0, type: "i32" },
        },
        name: "ground",
      },
    ],
    seed: 1,
    space,
    systems: [
      {
        kind: "ground",
        mode: "synchronous",
        name: "mark",
        period: DIG_PERIOD,
        run: (mote, context): void => {
          mote.set("mark", mote.get("mark") + context.rng.nextInt(MARK_CHOICES));
          const neighbours = space.neighbours(mote.slot);
          let lowest = neighbours[0] ?? mote.slot;
          for (const cell of neighbours) {
            if (context.read("ground", cell, "height") < context.read("ground", lowest, "height")) {
              lowest = cell;
            }
          }
          if (context.read("ground", lowest, "height") < mote.get("height") - DROP_THRESHOLD) {
            context.transfer("height", mote.slot, lowest, DIG_AMOUNT);
          }
        },
      },
    ],
  });
}

const OCCUPANTS_SIDE = 5;
const OCCUPANTS_WALKERS = 12;
const OCCUPANTS_SEED = 4;

/**
 * Walkers that count the crowd in their cell.
 * @param motes - The package.
 * @returns The world at tick 0 with its walkers placed.
 */
function occupants(motes: typeof Motes): Motes.World {
  const world = motes.createWorld({
    kinds: [{ anchored: false, fields: { tag: { initial: 0, type: "i32" } }, name: "walker" }],
    seed: OCCUPANTS_SEED,
    space: torus(motes, OCCUPANTS_SIDE, "von-neumann"),
    systems: [
      {
        kind: "walker",
        mode: "sequential",
        name: "wander",
        run: (mote, context): void => {
          wanderOnTorus(mote, context, OCCUPANTS_SIDE);
          const crowd = context.occupants("walker", mote.cell ?? 0).length;
          mote.set("tag", mote.get("tag") + crowd);
        },
      },
    ],
  });
  for (let index = 0; index < OCCUPANTS_WALKERS; index++) {
    world.spawn("walker", {
      position: [index % OCCUPANTS_SIDE, Math.floor(index / OCCUPANTS_SIDE)],
    });
  }

  return world;
}

const CROSS_SIDE = 4;
const CROSS_WALKERS = 6;
const CROSS_SEED = 6;
const CROSS_WATER_QUANTUM = 0.5;

/**
 * Walkers that trample the patches they stand on.
 * @param motes - The package.
 * @returns The world at tick 0 with its walkers placed.
 */
function crossWrites(motes: typeof Motes): Motes.World {
  const world = motes.createWorld({
    kinds: [
      {
        anchored: true,
        fields: {
          mud: { initial: 0, type: "i32" },
          water: { initial: 0, quantum: CROSS_WATER_QUANTUM, type: "f64" },
        },
        name: "patch",
      },
      { anchored: false, fields: { life: { initial: 1, type: "i32" } }, name: "walker" },
    ],
    seed: CROSS_SEED,
    space: torus(motes, CROSS_SIDE, "von-neumann"),
    systems: [
      {
        kind: "walker",
        mode: "sequential",
        name: "trample",
        run: (mote, context): void => {
          wanderOnTorus(mote, context, CROSS_SIDE);
          const cell = mote.cell ?? 0;
          context.write("patch", cell, "mud", context.read("patch", cell, "mud") + 1);
        },
      },
    ],
  });
  for (let index = 0; index < CROSS_WALKERS; index++) {
    world.spawn("walker", { position: [index % CROSS_SIDE, Math.floor(index / CROSS_SIDE)] });
  }

  return world;
}

const SPARSE_SIDE = 128;
const SPARSE_CHUNK = 16;
const SPARSE_GEN_SEED = 42;
const SPARSE_WORLD_SEED = 5;
const SPARSE_FOCUS_CELL = 10;
const SPARSE_TARGET_CELL = 90;
const SPARSE_NEXT_CELL = 11;
const SPARSE_DELAY = 2;
const SPARSE_SIGNAL_VAL = 1.5;
const SPARSE_QUANTUM = 0.125;
const SPARSE_TRANSFER = 0.25;
const SPARSE_MOD = 8;
const SPARSE_SCALE = 0.5;

/**
 * Sparse anchored storage with focus-only active scheduling, delayed cross-chunk signals and conserved transfer.
 * @param motes - The package.
 * @returns The world at tick 0.
 */
function sparseSignals(motes: typeof Motes): Motes.World {
  const space = motes.createCubicLattice([{ size: SPARSE_SIDE, wrap: true }], "von-neumann");
  const world = motes.createWorld({
    kinds: [
      {
        anchored: true,
        chunkSize: SPARSE_CHUNK,
        fields: {
          energy: {
            generator: {
              chunkSize: SPARSE_CHUNK,
              generate: (cell): number => ((cell % SPARSE_MOD) + 1) * SPARSE_SCALE,
              seed: SPARSE_GEN_SEED,
            },
            initial: 0,
            quantum: SPARSE_QUANTUM,
            type: "f64",
          },
          alert: { initial: 0, type: "f64" },
        },
        name: "seg",
      },
    ],
    seed: SPARSE_WORLD_SEED,
    space,
    systems: [
      {
        kind: "seg",
        mode: "synchronous",
        name: "ping",
        scope: { halo: 1, mode: "active" },
        run: (mote, context): void => {
          const { slot } = mote;
          if (context.tick === 0 && slot === SPARSE_FOCUS_CELL) {
            context.emit({
              channel: 0,
              deliverTick: SPARSE_DELAY,
              kind: 1,
              payload: [SPARSE_SIGNAL_VAL, 0, 0, 0],
              source: slot,
              target: SPARSE_TARGET_CELL,
            });
          }
          let added = 0;
          for (const signal of context.signalsHere()) {
            added += signal.payload[0];
          }
          if (added !== 0) {
            mote.set("alert", mote.get("alert") + added);
          }
          if (slot === SPARSE_FOCUS_CELL) {
            context.transfer("energy", slot, (slot + 1) % SPARSE_SIDE, SPARSE_TRANSFER);
          }
        },
      },
    ],
  });
  world.addFocus(0, SPARSE_FOCUS_CELL, 1);

  return world;
}

/**
 * Snapshots after each tick count and reads after every tick of a run, as `crates/motes-fixtures` computes them.
 * @param make - Builds the world at tick 0.
 * @param probe - The reads after each tick.
 * @returns The entry.
 */
function entry(make: () => Motes.World, probe: (world: Motes.World) => number[]): GoldenEntry {
  const snapshots: Record<string, string> = {};
  for (const ticks of TICK_COUNTS) {
    const world = make();
    world.run(ticks);
    snapshots[String(ticks).padStart(SNAPSHOT_DIGITS, "0")] = base64(world.serialise());
  }
  const world = make();
  const probes: string[][] = [];
  for (let tick = 0; tick < PROBED_TICKS; tick++) {
    world.step();
    probes.push(probe(world).map((value) => bits(value)));
  }

  return { probesAfterEachTick: probes, snapshots };
}

const RADIUS_KIND = "particle";
const RADIUS_CHARGE = "charge";
const RADIUS_PARTICLES = 10;
const RADIUS = 1.75;
const RADIUS_PROBE_X = 0.25;
const RADIUS_PROBE_Y = 1.5;
const RADIUS_PROBE_Z = 4.5;
const RADIUS_PROBE_CENTRE = [RADIUS_PROBE_X, RADIUS_PROBE_Y, RADIUS_PROBE_Z] as const;
const RADIUS_EXTENT_X = 6;
const RADIUS_EXTENT_Y = 4;
const RADIUS_EXTENT_Z = 5;
const RADIUS_EXTENTS = [RADIUS_EXTENT_X, RADIUS_EXTENT_Y, RADIUS_EXTENT_Z] as const;
/** The axis whose ends bound it; the others wrap. */
const RADIUS_BOUNDED_AXIS = 1;
const RADIUS_BIN = 1.25;
const RADIUS_QUANTUM = 0.0625;
const RADIUS_STEP = 0.375;
const RADIUS_SHARE = 0.125;
const RADIUS_HALF = 2;
const RADIUS_SEED = 11;
const RADIUS_PLACEMENT_X = 0.625;
const RADIUS_PLACEMENT_Y = 0.375;
const RADIUS_PLACEMENT_Z = 0.5;
const RADIUS_PLACEMENT = [RADIUS_PLACEMENT_X, RADIUS_PLACEMENT_Y, RADIUS_PLACEMENT_Z] as const;
const RADIUS_CHARGE_STEP = 2.5;

/**
 * One coordinate moved a step back, nowhere or a step on, as the Rust fixtures move it: on the bounded axis a step that would leave the axis is taken the other way.
 * @param context - The visiting system's context, whose stream draws the step.
 * @param value - The coordinate.
 * @param extent - The bounded axis's extent, or undefined on a wrapped axis.
 * @returns The new coordinate.
 */
function radiusStep(context: Motes.Context, value: number, extent: number | undefined): number {
  const offset = (context.rng.nextInt(STEP_CHOICES) - 1) * RADIUS_STEP;
  const moved = value + offset;

  return extent !== undefined && (moved < 0 || moved >= extent) ? value - offset : moved;
}

/**
 * Particles in a continuous space that jostle and share a conserved charge with every other particle within a radius.
 * @param motes - The package.
 * @returns The world at tick 0 with its particles placed.
 */
function radius(motes: typeof Motes): Motes.World {
  const world = motes.createWorld({
    kinds: [
      {
        anchored: false,
        fields: { [RADIUS_CHARGE]: { initial: 0, quantum: RADIUS_QUANTUM, type: "f64" } },
        name: RADIUS_KIND,
      },
    ],
    seed: RADIUS_SEED,
    space: motes.createContinuousSpace({
      axes: RADIUS_EXTENTS.map((extent, axis) => ({ extent, wrap: axis !== RADIUS_BOUNDED_AXIS })),
      bin: RADIUS_BIN,
    }),
    systems: [
      {
        kind: RADIUS_KIND,
        mode: "sequential",
        name: "jostle",
        run: (mote, context): void => {
          mote.moveTo(
            mote.position.map((value, axis) =>
              radiusStep(
                context,
                value,
                axis === RADIUS_BOUNDED_AXIS ? RADIUS_EXTENTS[axis] : undefined,
              ),
            ),
          );
        },
      },
      {
        kind: RADIUS_KIND,
        mode: "synchronous",
        name: "share",
        run: (mote, context): void => {
          const { position, slot } = mote;
          const own = mote.get(RADIUS_CHARGE);
          for (const other of context.withinRadius(RADIUS_KIND, position, RADIUS)) {
            if (other === slot) {
              continue;
            }
            const [there = 0] = context.positionOf(RADIUS_KIND, other);
            const [here = 0] = position;
            const share = there > here ? RADIUS_SHARE : RADIUS_SHARE / RADIUS_HALF;
            context.transfer(RADIUS_CHARGE, slot, other, own * share);
          }
        },
      },
    ],
  });
  for (let index = 0; index < RADIUS_PARTICLES; index++) {
    const [x, y, z] = RADIUS_PLACEMENT;
    world.spawn(RADIUS_KIND, {
      fields: { [RADIUS_CHARGE]: index * RADIUS_CHARGE_STEP },
      position: [index * x, (index * y) % RADIUS_EXTENTS[RADIUS_BOUNDED_AXIS], index * z],
    });
  }

  return world;
}

/**
 * The total charge, the slots within the radius of the probe's centre and every particle's position.
 * @param world - The radius world.
 * @returns The reads, as the Rust fixtures make them.
 */
function radiusProbe(world: Motes.World): number[] {
  const near = world.withinRadius(RADIUS_KIND, RADIUS_PROBE_CENTRE, RADIUS);
  const values = [world.total(RADIUS_KIND, RADIUS_CHARGE), near.length, ...near];
  for (let slot = 0; slot < RADIUS_PARTICLES; slot++) {
    values.push(...world.positionOf(RADIUS_KIND, slot));
  }

  return values;
}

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
          const stepX = (context.rng.nextInt(STEP_CHOICES) - 1) * DRAWING_STEP;
          const stepY = (context.rng.nextInt(STEP_CHOICES) - 1) * DRAWING_STEP;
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
function drawingProbe(world: Motes.World): number[] {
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

/**
 * Every golden world entry, computed with the given package.
 * @param motes - The package, from the Node or the browser build.
 * @returns The entries, keyed as in `v3_manifest.json`.
 */
export function goldenWorlds(motes: typeof Motes): Record<string, GoldenEntry> {
  const crossProbe = (world: Motes.World): number[] => {
    const values = [world.total("patch", "mud"), world.count("walker")];
    for (let slot = 0; slot < CROSS_WALKERS; slot++) {
      values.push(...world.positionOf("walker", slot));
    }

    return values;
  };
  const occupantsProbe = (world: Motes.World): number[] => [
    world.total("walker", "tag"),
    ...Array.from(
      { length: OCCUPANTS_SIDE * OCCUPANTS_SIDE },
      (_, cell) => world.occupants("walker", cell).length,
    ),
  ];
  const richProbe = (world: Motes.World): number[] => [
    world.total("cell", "water"),
    world.total("cell", "soil"),
    world.count("walker"),
    world.total("walker", "energy"),
  ];
  const sparseProbe = (world: Motes.World): number[] => [
    world.read("seg", SPARSE_FOCUS_CELL, "energy"),
    world.read("seg", SPARSE_NEXT_CELL, "energy"),
    world.read("seg", SPARSE_TARGET_CELL, "alert"),
    world.materialisedChunkCount("seg"),
  ];

  return {
    "cross writes": entry(() => crossWrites(motes), crossProbe),
    generated: entry(
      () => generated(motes),
      (world) => [
        world.total("ground", "height"),
        world.total("ground", "mark"),
        world.read("ground", PROBED_HEIGHT_CELL, "height"),
        world.read("ground", PROBED_MARK_CELL, "mark"),
      ],
    ),
    occupants: entry(() => occupants(motes), occupantsProbe),
    ...Object.fromEntries(
      RICH_SEEDS.map((seed) => [
        `rich seed ${String(seed)}`,
        entry(() => rich(motes, seed), richProbe),
      ]),
    ),
    drawing: entry(() => drawing(motes), drawingProbe),
    "hex drawing": entry(() => hexDrawing(motes), drawingProbe),
    radius: entry(() => radius(motes), radiusProbe),
    "sparse signals": entry(() => sparseSignals(motes), sparseProbe),
  };
}
