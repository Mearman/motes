/**
 * Heaven's River: a three-tier coupled atlas in Eta Leporis.
 *
 * Tier 0 is the star system (the star, six planets, 360 sectors of the topopolis and nine docks) with Boojum patrol craft and a conserved heat ledger. Tier 1 is the 1,800,000-segment topopolis, a sparse kind whose untouched segments are generated on demand and whose active segments follow the focus and the docks. Tier 2 is a three-segment interior cylinder with four counter-flowing rivers, storms, erosion and the Quinlan, wildlife, monorail and Crew motes. Signals travel at light speed between docks and between segments, and each coupling passes alerts down and results up.
 *
 * The model API (`@mearman/motes-wasm/model`) declares single-tier models, so this model is written with the engine's own world and atlas API, and its blocks view stays code-only. The same seed and values give the same atlas as the engine's registered model and the Python source, bit for bit.
 */
import {
  atan2,
  CH_COMMS,
  CH_MONORAIL,
  cos,
  createAtlas,
  createOrbitalSystemSpace,
  createRng,
  createTopopolisSpace,
  DOCK_COUNT,
  hypot,
  riverDirection,
  sin,
} from "@mearman/motes-wasm";
import type {
  Atlas,
  AtlasAccess,
  Context,
  FieldSpec,
  KindSpec,
  Mote,
  OrbitalBodySpec,
  OrbitalSystemSpace,
  Point3,
  SystemSpec,
  TierCouplingSpec,
  TopopolisSpace,
  TopopolisSpec,
  WorldSpec,
} from "@mearman/motes-wasm";

/** The parameters of the model, each a number in a range, by name. */
export type Values = Readonly<Record<string, number>>;

/** What `metrics` reports: named numbers that summarise the atlas. */
export type Metrics = Readonly<Record<string, number>>;

/** One parameter: its default and the range a value may lie in. */
interface ParameterRange {
  readonly initial: number;
  readonly min: number;
  readonly max: number;
}

const SEGMENTS_MAX = 1_800_000;
const SEGMENTS_MIN = 360;
/** The parameters in declaration order. `segments` and `focusSegment` are whole numbers. */
const PARAMETERS: Readonly<Record<string, ParameterRange>> = {
  focusSegment: { initial: 900_000, max: SEGMENTS_MAX - 1, min: 0 },
  riverFlow: { initial: 1, max: 2, min: 0.1 },
  segments: { initial: SEGMENTS_MAX, max: SEGMENTS_MAX, min: SEGMENTS_MIN },
  stormIntensity: { initial: 0.7, max: 2, min: 0 },
  surveillance: { initial: 0.65, max: 1, min: 0 },
  techDrift: { initial: 0.35, max: 1, min: 0 },
};
const WHOLE_PARAMETERS: readonly string[] = ["focusSegment", "segments"];

/** The parameters of a world, each checked against its range. */
interface Parameters {
  readonly segments: number;
  /** `focusSegment` folded onto the ring of `segments`. */
  readonly focus: number;
  readonly riverFlow: number;
  readonly stormIntensity: number;
  readonly techDrift: number;
  readonly surveillance: number;
}

/**
 * The parameters of a world: the defaults with the values chosen over them.
 * @param values - The values chosen.
 * @returns The parameters.
 * @throws RangeError when a name is not a parameter or a value is outside its range or not a whole number where one is needed.
 */
function parametersOf(values: Values): Parameters {
  for (const name of Object.keys(values)) {
    if (!(name in PARAMETERS)) {
      throw new RangeError(`heavens-river has no parameter ${name}`);
    }
  }
  const chosen = (name: string): number => {
    const range = PARAMETERS[name];
    if (range === undefined) {
      throw new RangeError(`heavens-river has no parameter ${name}`);
    }
    const value = values[name] ?? range.initial;
    if (!(value >= range.min && value <= range.max)) {
      throw new RangeError(`${name} is ${String(value)}, outside ${String(range.min)} to ${String(range.max)}`);
    }
    if (WHOLE_PARAMETERS.includes(name) && !Number.isInteger(value)) {
      throw new RangeError(`${name} is ${String(value)}, not a whole number`);
    }

    return value;
  };
  const segments = chosen("segments");

  return {
    focus: chosen("focusSegment") % segments,
    riverFlow: chosen("riverFlow"),
    segments,
    stormIntensity: chosen("stormIntensity"),
    surveillance: chosen("surveillance"),
    techDrift: chosen("techDrift"),
  };
}

// The tiers, kinds and fields.
const BODY = "body";
const BOOJUM = "boojum";
const SEGMENT = "segment";
const PATCH = "patch";
const QUINLAN = "quinlan";
const WILDLIFE = "wildlife";
const MONORAIL = "monorail";
const CREW = "crew";
const ORBITAL_TIER = 0;
const MACRO_TIER = 1;
const INTERIOR_TIER = 2;

const HEAT = "heat";
const WATER = "water";
const ELEVATION = "elevation";
const BAFFLE_LIGHT = "baffle_light";
const WIND = "wind";
const SURVEILLANCE = "surveillance";
const TECH = "tech";
const DIAPHRAGM = "diaphragm";
const EROSION = "erosion";
const ALERT = "alert";
const RESISTANCE = "resistance";
const POPULATION = "population";
const TEMPLATE_ID = "template_id";
const CLIMATE_ZONE = "climate_zone";
const IR_SIGNATURE = "ir_signature";
const STATION_KEEPING = "station_keeping";
const VX = "vx";
const VY = "vy";
const VZ = "vz";
const ROLE = "role";
const STATE = "state";
const SCALE = "scale";

/** The power-of-two quantum of the conserved heat and water. */
const QUANTUM = 0.0625;
/** Ticks in each alternating day or night of the baffles. */
const DAY_HALF_PERIOD = 12;
const SECTORS = 360;
/** The first cell of the sectors in tier 0: the star, six planets, then the sectors, then the docks. */
const SECTOR_START = 7;
const DOCK_START = SECTOR_START + SECTORS;
const STAR_CELL = 0;
const QUIN_CELL = 2;
const SPARSE_CHUNK = 64;
const GENERATOR_CHUNK = 64;
/** Separates the stream that places the Boojums and interior motes from the world's own stream. */
const INITIAL_SALT = 0x48_52_00_01;
const SEGMENT_SALT = 0x10_10;
const INTERIOR_SEGMENTS = 3;
const AXIAL_CELLS = 8;
const CIRC_CELLS = 16;
const RADIAL_SHELLS = 3;
const FOCUS_RADIUS = 4;

/**
 * Whether a segment is in its day phase.
 * @param segment - The segment.
 * @param tick - The tick.
 * @returns 1 in the day phase and 0 in the night phase; neighbouring segments are in opposite phases.
 */
function dayPhase(segment: number, tick: number): number {
  return (segment + Math.floor(tick / DAY_HALF_PERIOD)) % 2 === 0 ? 1 : 0;
}

/**
 * The sector of the star system a segment belongs to.
 * @param segment - The segment.
 * @param segments - The number of segments in the ring.
 * @returns The sector, from 0 to 359.
 */
function sectorOf(segment: number, segments: number): number {
  return Math.min(Math.floor((segment * SECTORS) / segments), SECTORS - 1);
}

/**
 * The segment of the global ring that a segment of the interior window is.
 * @param focus - The focus segment.
 * @param segments - The number of segments in the ring.
 * @param local - 0, 1 or 2 for the segment before the focus, the focus and the one after it.
 * @returns The segment.
 */
function globalSegment(focus: number, segments: number, local: number): number {
  if (local === 0) {
    return focus === 0 ? segments - 1 : focus - 1;
  }

  return local === 1 ? focus : (focus + 1) % segments;
}

/**
 * The value a field of a segment has before anything has changed it, a pure function of the segment.
 * @param cell - The segment.
 * @param segments - The number of segments in the ring.
 * @param field - The field.
 * @param surveillance - The surveillance parameter.
 * @returns The value.
 */
function baselineSegmentField(
  cell: number,
  segments: number,
  field: string,
  surveillance: number,
): number {
  const template = cell % 12;
  const strandSpan = Math.max(Math.floor(segments / 3), 1);
  const climate = Math.floor(((cell % strandSpan) * 6) / strandSpan);
  switch (field) {
    case TEMPLATE_ID:
      return template;
    case CLIMATE_ZONE:
      return climate;
    case HEAT:
      return Math.round((288 + (climate * 2 + template * 0.25)) / QUANTUM) * QUANTUM;
    case WATER:
      return Math.round((4 + ((12 - template) * 0.125 + climate * 0.0625)) / QUANTUM) * QUANTUM;
    case POPULATION:
      return 1 + template * 0.125;
    case TECH:
      return 0.15 + (template / 11) * 0.2;
    case ALERT:
      return surveillance * (0.1 + (template / 11) * 0.15);
    case RESISTANCE:
      return 0.08 + ((11 - template) / 11) * 0.12;
    case EROSION:
      return 0.05 + climate * 0.02;
    case DIAPHRAGM:
      return 1;
    default:
      return 0;
  }
}

/**
 * The elevation of a cell of the interior before erosion: mountain walls, river trenches and stays.
 * @param axial - The axial index.
 * @param circ - The circumferential index.
 * @param shell - The radial shell.
 * @returns The elevation.
 */
function baselineElevation(axial: number, circ: number, shell: number): number {
  const mountain = axial === 0 || axial === AXIAL_CELLS - 1;
  const quadrant = circ % 4;
  if (mountain && quadrant === 1) {
    return 1.5;
  }
  if (mountain) {
    return shell === 1 ? 8.5 : 10.5;
  }
  if (shell === 2) {
    return 0.5;
  }
  if (quadrant === 0) {
    return 6;
  }

  return quadrant === 1 || quadrant === 2 ? 2 : 4.5;
}

/**
 * The water of a cell of the interior before the rivers move it.
 * @param axial - The axial index.
 * @param circ - The circumferential index.
 * @param shell - The radial shell.
 * @returns The water, a multiple of the quantum.
 */
function baselineWater(axial: number, circ: number, shell: number): number {
  if (shell !== 0) {
    return 0;
  }
  const quadrant = circ % 4;
  if ((axial === 0 || axial === AXIAL_CELLS - 1) && quadrant !== 1) {
    return 0.5;
  }

  return quadrant === 1 || quadrant === 2 ? 8 : 1.5;
}

/**
 * The heat of a cell of the interior at a tick.
 * @param shell - The radial shell.
 * @param segment - The segment of the global ring.
 * @param tick - The tick.
 * @returns The heat, a multiple of the quantum.
 */
function baselineHeat(shell: number, segment: number, tick: number): number {
  const day = dayPhase(segment, tick);
  if (shell === 0) {
    return 288 + day * 8;
  }

  return shell === 1 ? 284 : 296 - (1 - day) * 12;
}

/**
 * A float field.
 * @param initial - The value a mote starts with.
 * @returns The field.
 */
function real(initial: number): FieldSpec {
  return { initial, type: "f64" };
}

/**
 * An unsigned byte field.
 * @param initial - The value a mote starts with.
 * @returns The field.
 */
function byte(initial: number): FieldSpec {
  return { initial, type: "u8" };
}

/**
 * A conserved float field.
 * @param initial - The value a mote starts with.
 * @returns The field.
 */
function conserved(initial: number): FieldSpec {
  return { initial, quantum: QUANTUM, type: "f64" };
}

/**
 * A field computed from the cell when something first looks at its chunk.
 * @param field - The field without a generator.
 * @param seed - The generator's seed.
 * @param generate - The value at a cell.
 * @returns The field.
 */
function generated(
  field: FieldSpec,
  seed: number,
  generate: (cell: number) => number,
): FieldSpec {
  return { ...field, generator: { chunkSize: GENERATOR_CHUNK, generate, seed } };
}

/**
 * The free kind of an interior mote: a role, a state, a glyph scale and a heading.
 * @param name - The kind.
 * @param scale - The glyph scale a mote starts with.
 * @returns The kind.
 */
function freeKind(name: string, scale: number): KindSpec {
  return {
    anchored: false,
    fields: {
      [ROLE]: byte(0),
      [STATE]: byte(0),
      [SCALE]: real(scale),
      [VX]: real(0),
      [VY]: real(0),
      [VZ]: real(0),
    },
    name,
  };
}

/**
 * Moves a free mote and records a step as its heading.
 * @param mote - The mote.
 * @param to - Where it goes.
 * @param heading - The step the heading records, which may differ from the move by a nudge.
 */
function moveWithHeading(mote: Mote, to: Point3, heading: Point3): void {
  mote.moveTo(to);
  mote.set(VX, heading[0]);
  mote.set(VY, heading[1]);
  mote.set(VZ, heading[2]);
}

/**
 * A point of the star system or the interior, which are three-dimensional.
 * @param values - The coordinates.
 * @returns The point.
 * @throws RangeError when there are not three coordinates.
 */
function point3(values: readonly number[]): Point3 {
  const [x, y, z] = values;
  if (values.length !== 3 || x === undefined || y === undefined || z === undefined) {
    throw new RangeError("a point of Heaven's River has three coordinates");
  }

  return [x, y, z];
}

/**
 * The point a fraction of the way from one point to another.
 * @param from - The start.
 * @param to - The end.
 * @param fraction - How far to go.
 * @returns The point reached.
 */
function stepToward(from: Point3, to: Point3, fraction: number): Point3 {
  return [
    from[0] + (to[0] - from[0]) * fraction,
    from[1] + (to[1] - from[1]) * fraction,
    from[2] + (to[2] - from[2]) * fraction,
  ];
}

/**
 * The difference of two points.
 * @param to - The end.
 * @param from - The start.
 * @returns The step from `from` to `to`.
 */
function difference(to: Point3, from: Point3): Point3 {
  return [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
}

// Tier 1: the topopolis, one cell per segment.

/**
 * The topopolis the macro tier lives in.
 * @param segments - The number of segments in the ring.
 * @returns The space.
 */
function macroSpace(segments: number): TopopolisSpace {
  return createTopopolisSpace({
    axialCells: 1,
    braidRadiusAu: 0.08,
    circumferentialCells: 1,
    orbitRadiusAu: 1,
    radialShells: 1,
    segmentLengthMiles: 560,
    segments,
    strands: 3,
    tubeRadiusMiles: 56,
    twists: 2,
  });
}

/**
 * The rule of a segment: river and heat flow to its neighbours, technology, alert and resistance drift, the iris closes under alert, and alerts and monorail loads travel as signals.
 * @param space - The topopolis.
 * @param parameters - The parameters.
 * @returns The system, which visits only the segments near the focus and the docks.
 */
function segmentSystem(space: TopopolisSpace, parameters: Parameters): SystemSpec {
  const { riverFlow, segments, surveillance, techDrift } = parameters;

  return {
    kind: SEGMENT,
    mode: "synchronous",
    name: "segment_dynamics",
    period: 1,
    run: (mote: Mote, context: Context): void => {
      const { slot } = mote;
      const { tick } = context;
      const phase = dayPhase(slot, tick);
      const diaphragm = mote.get(DIAPHRAGM);
      let comms = 0;
      let transit = 0;
      for (const signal of context.signalsHere()) {
        const [value] = signal.payload;
        if (signal.channel === CH_COMMS) {
          comms += value;
        } else {
          transit += value;
        }
      }
      const next = (slot + 1) % segments;
      const previous = slot === 0 ? segments - 1 : slot - 1;
      const flux = Math.round((0.125 * riverFlow * diaphragm) / QUANTUM) * QUANTUM;
      if (flux > 0) {
        context.transfer(WATER, slot, next, flux);
        context.transfer(HEAT, slot, previous, QUANTUM);
      }
      const tech = mote.get(TECH);
      const alert = mote.get(ALERT);
      const resistance = mote.get(RESISTANCE);
      const erosion = mote.get(EROSION);
      const population = mote.get(POPULATION);

      const drift = techDrift * 0.02 * (0.5 + 0.5 * resistance);
      const crackdown = surveillance * 0.015 * alert;
      const nextTech = Math.min(1, Math.max(0, tech + drift - crackdown + transit * 0.05));
      mote.set(TECH, nextTech);

      const maintenance = 0.012 * (1 - alert * 0.25);
      const rain = 0.01 * riverFlow * (1 + 0.2 * phase);
      const nextErosion = Math.min(1, Math.max(0, erosion + rain - maintenance));
      mote.set(EROSION, nextErosion);

      const excessTech = Math.max(0, nextTech - 0.5);
      const nextAlert = Math.min(
        1,
        Math.max(0, alert * 0.96 + surveillance * 0.04 * excessTech + comms * 0.1),
      );
      mote.set(ALERT, nextAlert);
      mote.set(
        RESISTANCE,
        Math.min(1, Math.max(0, resistance + 0.008 * excessTech - crackdown * 0.5)),
      );
      mote.set(DIAPHRAGM, nextAlert > 0.72 ? 0.25 : 1);
      mote.set(POPULATION, Math.max(0.25, population + 0.005 * phase - nextErosion * 0.004));

      if (tick % 10 === 0 && nextAlert > 0.2) {
        const link = context.links(CH_COMMS)[0];
        if (link !== undefined && link.target !== slot) {
          context.emit({
            channel: CH_COMMS,
            deliverTick: tick + Math.max(space.lightDelayTicks(slot, link.target), 1),
            kind: 1,
            payload: [nextAlert * 0.5, 0, 0, 0],
            source: slot,
            target: link.target,
          });
        }
      }
      if (tick % 12 === 0) {
        const link = context.links(CH_MONORAIL)[0];
        if (link !== undefined && link.target !== slot) {
          context.emit({
            channel: CH_MONORAIL,
            deliverTick: tick + Math.max(link.delay, 1),
            kind: 2,
            payload: [nextTech * 0.25, 0, 0, 0],
            source: slot,
            target: link.target,
          });
        }
      }
    },
    scope: { halo: 1, mode: "active" },
  };
}

/**
 * The macro tier: the sparse segments of the ring with the focus and the docks awake.
 * @param space - The topopolis.
 * @param parameters - The parameters.
 * @param seed - The world's seed.
 * @returns The tier's specification.
 */
function macroTier(space: TopopolisSpace, parameters: Parameters, seed: number): WorldSpec {
  const { segments, surveillance } = parameters;
  const generatorSeed = (seed + SEGMENT_SALT) >>> 0;
  const field = (name: string, base: FieldSpec): FieldSpec =>
    generated(base, generatorSeed, (cell) =>
      baselineSegmentField(cell, segments, name, surveillance),
    );

  return {
    kinds: [
      {
        anchored: true,
        chunkSize: SPARSE_CHUNK,
        fields: {
          [TEMPLATE_ID]: field(TEMPLATE_ID, byte(0)),
          [CLIMATE_ZONE]: field(CLIMATE_ZONE, byte(0)),
          [HEAT]: field(HEAT, conserved(288)),
          [WATER]: field(WATER, conserved(4)),
          [POPULATION]: field(POPULATION, real(1)),
          [TECH]: field(TECH, real(0.2)),
          [ALERT]: field(ALERT, real(0.1)),
          [RESISTANCE]: field(RESISTANCE, real(0.1)),
          [EROSION]: field(EROSION, real(0.05)),
          [DIAPHRAGM]: field(DIAPHRAGM, real(1)),
        },
        name: SEGMENT,
      },
    ],
    seed,
    space,
    systems: [segmentSystem(space, parameters)],
  };
}

// Tier 0: the star system.

/** The first six bodies: the star, a scorched planet, Quin, the mined gap and three gas giants. */
const PLANETS: readonly OrbitalBodySpec[] = [
  { angularVelocityRadPerTick: 0, bodyKind: "star", initialAngleRad: 0, name: "Eta Leporis", semiMajorAu: 0, zAu: 0 },
  { angularVelocityRadPerTick: 0.021, bodyKind: "rocky", initialAngleRad: 0.35, name: "Scorched Inner", semiMajorAu: 0.42, zAu: 0 },
  { angularVelocityRadPerTick: 0.0095, bodyKind: "rockyDead", initialAngleRad: 1.45, name: "Quin", semiMajorAu: 0.74, zAu: 0 },
  { angularVelocityRadPerTick: 0.0042, bodyKind: "rockyMined", initialAngleRad: 3.1, name: "Mined Gap", semiMajorAu: 1.28, zAu: 0 },
  { angularVelocityRadPerTick: 0.0018, bodyKind: "gasGiant", initialAngleRad: 0.85, name: "Outer Giant I", semiMajorAu: 3.1, zAu: 0 },
  { angularVelocityRadPerTick: 0.0009, bodyKind: "gasGiant", initialAngleRad: 2.6, name: "Outer Giant II", semiMajorAu: 5.8, zAu: 0 },
  { angularVelocityRadPerTick: 0.0004, bodyKind: "gasGiant", initialAngleRad: 4.9, name: "Outer Giant III", semiMajorAu: 9.4, zAu: 0 },
];
/** How fast the ring of sectors precesses, in radians a tick. */
const RING_OMEGA = 0.0005;
const STAR_HEAT = 16_384;
const BODY_HEAT = 64;
/** How much of a dock's alert its relay carries. */
const DOCK_ALERT_GAIN = 1;
/** The heat the star sends out each tick. */
const RADIATION = 0.25;

/**
 * Every body of the star system: the planets, a sector for each 1/360 of the topopolis and a dock for each of the nine docks.
 * @param macro - The topopolis, whose centreline places the sectors and the docks.
 * @returns The bodies in cell order.
 */
function orbitalBodies(macro: TopopolisSpace): readonly OrbitalBodySpec[] {
  const bodies: OrbitalBodySpec[] = [...PLANETS];
  const total = macro.spec.segments;
  const place = (name: string, bodyKind: "spaceDock" | "topopolisSector", position: number) => {
    const [x, y, z] = macro.centerlineAu(position);
    bodies.push({
      angularVelocityRadPerTick: RING_OMEGA,
      bodyKind,
      initialAngleRad: atan2(y, x),
      name,
      semiMajorAu: hypot(x, y),
      zAu: z,
    });
  };
  for (let sector = 0; sector < SECTORS; sector += 1) {
    place(`Sector ${String(sector)}`, "topopolisSector", ((sector + 0.5) * total) / SECTORS);
  }
  for (let dock = 0; dock < DOCK_COUNT; dock += 1) {
    place(`Space Dock ${String(dock + 1)}`, "spaceDock", macro.dockSegment(dock) + 0.5);
  }

  return bodies;
}

/**
 * The rule of a body: the star radiates heat to the sectors and Quin, a body hotter than it began returns heat, alerts arrive as signals and decay, and each dock relays an alert to the next dock across the light delay.
 * @param space - The star system.
 * @returns The system.
 */
function thermalSystem(space: OrbitalSystemSpace): SystemSpec {
  return {
    kind: BODY,
    mode: "synchronous",
    name: "orbital_thermal",
    run: (mote: Mote, context: Context): void => {
      const { slot } = mote;
      if (slot === STAR_CELL) {
        context.transfer(HEAT, STAR_CELL, SECTOR_START + (context.tick % SECTORS), RADIATION);
        context.transfer(HEAT, STAR_CELL, QUIN_CELL, RADIATION);

        return;
      }
      const heat = mote.get(HEAT);
      if (heat > BODY_HEAT) {
        context.transfer(HEAT, slot, STAR_CELL, RADIATION);
      }
      let received = 0;
      for (const signal of context.signalsHere()) {
        received += signal.payload[0];
      }
      const alert = Math.min(1, Math.max(0, mote.get(ALERT) * 0.95 + received * 0.15));
      mote.set(ALERT, alert);
      mote.set(IR_SIGNATURE, Math.min(1, 0.1 + Math.abs(heat - BODY_HEAT) * 0.05 + alert * 0.2));
      mote.set(STATION_KEEPING, Math.max(0.5, 1 - alert * 0.125));
      if (slot >= DOCK_START && context.tick % 12 === 0) {
        const relay = DOCK_START + ((slot - DOCK_START + 1) % DOCK_COUNT);
        context.emit({
          channel: CH_COMMS,
          deliverTick: context.tick + space.lightDelayTicks(slot, relay, context.tick),
          kind: 1,
          payload: [alert * DOCK_ALERT_GAIN, 0, 0, 0],
          source: slot,
          target: relay,
        });
      }
    },
  };
}

/**
 * The rule of a Boojum: it flies toward a dock, weaving a little, and reports an alert to the dead planet across the light delay.
 * @param space - The star system.
 * @returns The system.
 */
function patrolSystem(space: OrbitalSystemSpace): SystemSpec {
  return {
    kind: BOOJUM,
    mode: "sequential",
    name: "boojum_patrol",
    run: (mote: Mote, context: Context): void => {
      const { tick } = context;
      const dock = DOCK_START + ((mote.slot + tick) % DOCK_COUNT);
      const target = space.positionAtTick(dock, tick);
      const [px, py, pz] = point3(mote.position);
      const theta = (tick % 60) * 0.1;
      const x = px + (target[0] - px) * 0.0625 + cos(theta) * 0.015;
      const y = py + (target[1] - py) * 0.0625 + sin(theta) * 0.015;
      const z = pz + (target[2] - pz) * 0.0625;
      moveWithHeading(mote, [x, y, z], difference([x, y, z], [px, py, pz]));
      const alert = context.read(BODY, dock, ALERT);
      mote.set(STATE, alert > 0.45 ? 1 : 0);
      if (alert > 0.5 && tick % 8 === 0) {
        context.emit({
          channel: CH_COMMS,
          deliverTick: tick + space.lightDelayTicks(QUIN_CELL, dock, tick),
          kind: 2,
          payload: [alert, 0, 0, 0],
          source: QUIN_CELL,
          target: dock,
        });
      }
    },
  };
}

/**
 * The orbital tier's specification.
 * @param space - The star system.
 * @param seed - The world's seed.
 * @param surveillance - The surveillance parameter.
 * @returns The specification.
 */
function orbitalTier(space: OrbitalSystemSpace, seed: number, surveillance: number): WorldSpec {
  return {
    kinds: [
      {
        anchored: true,
        fields: {
          [HEAT]: conserved(BODY_HEAT),
          [IR_SIGNATURE]: real(0.125),
          [STATION_KEEPING]: real(1),
          [ALERT]: real(surveillance * 0.25),
          [POPULATION]: real(0),
          [RESISTANCE]: real(0.05),
        },
        name: BODY,
      },
      {
        anchored: false,
        fields: { [STATE]: byte(0), [SCALE]: real(1), [VX]: real(0), [VY]: real(0), [VZ]: real(0) },
        name: BOOJUM,
      },
    ],
    seed,
    space,
    systems: [thermalSystem(space), patrolSystem(space)],
  };
}

// Tier 2: the interior.

/** The interior's topopolis: three segments of an 8 by 16 by 3 grid. */
const INTERIOR_SPEC: TopopolisSpec = {
  axialCells: AXIAL_CELLS,
  braidRadiusAu: 0.08,
  circumferentialCells: CIRC_CELLS,
  orbitRadiusAu: 1,
  radialShells: RADIAL_SHELLS,
  segmentLengthMiles: 560,
  segments: INTERIOR_SEGMENTS,
  strands: 3,
  tubeRadiusMiles: 56,
  twists: 2,
};

/**
 * Moves river water along the axis in the direction of the cell's river, across a strait through the iris, and spreads some to the next quadrant mid-segment.
 * @param context - The pass's context.
 * @param space - The interior.
 * @param slot - The cell.
 * @param riverFlow - The river flow parameter.
 * @param diaphragm - The cell's iris aperture.
 * @param water - The cell's water.
 */
function flowWater(
  context: Context,
  space: TopopolisSpace,
  slot: number,
  riverFlow: number,
  diaphragm: number,
  water: number,
): void {
  const { axial, circ, segment, shell } = space.decode(slot);
  if (shell !== 0 || water < QUANTUM) {
    return;
  }
  const downstream = riverDirection(space.riverQuadrant(circ)) > 0;
  const nextAxial = downstream
    ? (axial + 1) % AXIAL_CELLS
    : axial === 0
      ? AXIAL_CELLS - 1
      : axial - 1;
  let nextSegment = segment;
  if (downstream && axial + 1 === AXIAL_CELLS) {
    nextSegment = (segment + 1) % INTERIOR_SEGMENTS;
  } else if (!downstream && axial === 0) {
    nextSegment = segment === 0 ? INTERIOR_SEGMENTS - 1 : segment - 1;
  }
  const strait = axial === 0 || axial === AXIAL_CELLS - 1;
  const advected = Math.min(
    Math.round((0.5 * riverFlow * (strait ? diaphragm : 1)) / QUANTUM) * QUANTUM,
    water - QUANTUM,
  );
  if (advected >= QUANTUM) {
    context.transfer(
      WATER,
      slot,
      space.cellId({ axial: nextAxial, circ, segment: nextSegment, shell: 0 }),
      advected,
    );
  }
  if ((axial === 3 || axial === 4) && water >= QUANTUM * 2) {
    context.transfer(
      WATER,
      slot,
      space.cellId({ axial, circ: (circ + 4) % CIRC_CELLS, segment, shell: 0 }),
      QUANTUM,
    );
  }
}

/**
 * Moves heat outward through the shells, raises the wind from the gradient between segments, erodes and re-sculpts the terrain, and drifts technology and surveillance.
 * @param mote - The cell.
 * @param context - The pass's context.
 * @param space - The interior.
 * @param phase - The day phase of the cell's segment.
 * @param parameters - The parameters.
 */
function stepCell(
  mote: Mote,
  context: Context,
  space: TopopolisSpace,
  phase: number,
  parameters: Parameters,
): void {
  const { slot } = mote;
  const { axial, circ, segment, shell } = space.decode(slot);
  const heat = mote.get(HEAT);
  let nextShell = 2;
  if (shell === 0) {
    nextShell = 1;
  } else if (shell === 2 && phase > 0.5) {
    nextShell = 0;
  }
  if (heat > 64 && nextShell !== shell) {
    context.transfer(
      HEAT,
      slot,
      space.cellId({ axial, circ, segment, shell: nextShell }),
      QUANTUM * 4,
    );
  }
  const neighbour = space.cellId({
    axial,
    circ,
    segment: (segment + 1) % INTERIOR_SEGMENTS,
    shell,
  });
  const gradient = mote.get(HEAT) - context.read(PATCH, neighbour, HEAT);
  mote.set(WIND, (phase > 0.5 ? 1 : -1) * parameters.stormIntensity * (0.5 + Math.abs(gradient) * 0.125));

  const erosion = Math.min(
    1,
    Math.max(
      0,
      mote.get(EROSION) +
        parameters.riverFlow * 0.005 -
        0.004 * (1 - parameters.surveillance * 0.2),
    ),
  );
  mote.set(EROSION, erosion);
  const elevation = mote.get(ELEVATION);
  mote.set(
    ELEVATION,
    Math.max(
      0.25,
      elevation + (baselineElevation(axial, circ, shell) - elevation) * 0.125 - erosion * 0.01,
    ),
  );

  const tech = mote.get(TECH);
  const surveillance = mote.get(SURVEILLANCE);
  const delta = parameters.techDrift * 0.015 - surveillance * parameters.surveillance * 0.012;
  mote.set(TECH, Math.min(1, Math.max(0, tech + delta)));
  mote.set(
    SURVEILLANCE,
    Math.min(
      1,
      Math.max(0, surveillance * 0.94 + parameters.surveillance * 0.06 + tech * 0.03),
    ),
  );
}

/**
 * The rule of an interior cell: the day phase of its baffle, then water, heat, wind, erosion, technology and surveillance.
 * @param space - The interior.
 * @param parameters - The parameters.
 * @returns The system.
 */
function cellSystem(space: TopopolisSpace, parameters: Parameters): SystemSpec {
  return {
    kind: PATCH,
    mode: "synchronous",
    name: "interior_physics",
    run: (mote: Mote, context: Context): void => {
      const phase = dayPhase(
        globalSegment(parameters.focus, parameters.segments, space.decode(mote.slot).segment),
        context.tick,
      );
      mote.set(BAFFLE_LIGHT, phase);
      flowWater(context, space, mote.slot, parameters.riverFlow, mote.get(DIAPHRAGM), mote.get(WATER));
      stepCell(mote, context, space, phase, parameters);
    },
  };
}

/**
 * The rule of a river mote or an animal: it drifts one step downstream and sideways at random, a fraction of the way to the next cell; a Quinlan reads the cell's technology and surveillance.
 * @param kind - The kind.
 * @param space - The interior.
 * @param riverFlow - The river flow parameter.
 * @param quinlan - Whether the kind is the Quinlan.
 * @returns The system.
 */
function driftSystem(
  kind: string,
  space: TopopolisSpace,
  riverFlow: number,
  quinlan: boolean,
): SystemSpec {
  return {
    kind,
    mode: "sequential",
    name: `${kind}_move`,
    run: (mote: Mote, context: Context): void => {
      const { cell } = mote;
      if (cell === undefined) {
        return;
      }
      const { axial, circ, segment } = space.decode(cell);
      const downstream = riverDirection(space.riverQuadrant(circ)) >= 0;
      const nextAxial = downstream
        ? (axial + 1) % AXIAL_CELLS
        : axial === 0
          ? AXIAL_CELLS - 1
          : axial - 1;
      const left = context.rng.nextFloat();
      const right = context.rng.nextFloat();
      let nextCirc = circ;
      if (left < 0.25) {
        nextCirc = (circ + 1) % CIRC_CELLS;
      } else if (right < 0.25) {
        nextCirc = circ === 0 ? CIRC_CELLS - 1 : circ - 1;
      }
      const from = point3(mote.position);
      const reached = stepToward(
        from,
        point3(space.centreOf(space.cellId({ axial: nextAxial, circ: nextCirc, segment, shell: 0 }))),
        0.25 * Math.min(riverFlow, 1.5),
      );
      moveWithHeading(mote, reached, difference(reached, from));
      if (quinlan) {
        const tech = context.read(PATCH, cell, TECH);
        const surveillance = context.read(PATCH, cell, SURVEILLANCE);
        mote.set(STATE, tech > 0.45 && surveillance < 0.7 ? 1 : 0);
      }
    },
  };
}

/**
 * The rule of a monorail pod: it jumps to the next segment, two cells along, in the vacuum shell.
 * @param space - The interior.
 * @returns The system.
 */
function monorailSystem(space: TopopolisSpace): SystemSpec {
  return {
    kind: MONORAIL,
    mode: "sequential",
    name: "monorail_transit",
    run: (mote: Mote): void => {
      const { cell } = mote;
      if (cell === undefined) {
        return;
      }
      const { axial, circ, segment } = space.decode(cell);
      const from = point3(mote.position);
      const to = point3(
        space.centreOf(
          space.cellId({
            axial: (axial + 2) % AXIAL_CELLS,
            circ: Math.floor(circ / 4) * 4,
            segment: (segment + 1) % INTERIOR_SEGMENTS,
            shell: 1,
          }),
        ),
      );
      moveWithHeading(mote, to, difference(to, from));
      mote.set(STATE, 1);
    },
  };
}

/**
 * The rule of a Crew drone: it sweeps the cylinder, faster the higher the surveillance, and is alerted where technology is high.
 * @param space - The interior.
 * @param surveillance - The surveillance parameter.
 * @returns The system.
 */
function crewSystem(space: TopopolisSpace, surveillance: number): SystemSpec {
  return {
    kind: CREW,
    mode: "sequential",
    name: "crew_patrol",
    run: (mote: Mote, context: Context): void => {
      const { cell } = mote;
      if (cell === undefined) {
        return;
      }
      const { axial, circ, segment } = space.decode(cell);
      const theta = (2 * Math.PI * (context.tick + mote.slot)) / CIRC_CELLS;
      const target = space.cellId({
        axial: (axial + 1) % AXIAL_CELLS,
        circ: (circ + (Math.abs(cos(theta)) >= 0.5 ? 1 : 0)) % CIRC_CELLS,
        segment,
        shell: 0,
      });
      const from = point3(mote.position);
      const reached = stepToward(from, point3(space.centreOf(target)), 0.35 + surveillance * 0.25);
      const drift = sin(theta) * 0.01;
      moveWithHeading(
        mote,
        [reached[0] + drift, reached[1] - drift, reached[2]],
        difference(reached, from),
      );
      mote.set(STATE, context.read(PATCH, target, TECH) > 0.4 ? 1 : 0);
    },
  };
}

/**
 * The interior tier's specification.
 * @param space - The interior.
 * @param parameters - The parameters.
 * @param seed - The world's seed.
 * @returns The specification.
 */
function interiorTier(space: TopopolisSpace, parameters: Parameters, seed: number): WorldSpec {
  const { focus, segments } = parameters;
  const coordinates = (cell: number): ReturnType<TopopolisSpace["decode"]> => space.decode(cell);

  return {
    kinds: [
      {
        anchored: true,
        fields: {
          [WATER]: generated(conserved(0), (seed ^ 0x57_41) >>> 0, (cell) => {
            const { axial, circ, shell } = coordinates(cell);

            return baselineWater(axial, circ, shell);
          }),
          [HEAT]: generated(conserved(288), (seed ^ 0x48_45) >>> 0, (cell) => {
            const { segment, shell } = coordinates(cell);

            return baselineHeat(shell, globalSegment(focus, segments, segment), 0);
          }),
          [ELEVATION]: generated(real(3), (seed ^ 0x45_4c) >>> 0, (cell) => {
            const { axial, circ, shell } = coordinates(cell);

            return baselineElevation(axial, circ, shell);
          }),
          [BAFFLE_LIGHT]: byte(0),
          [WIND]: real(0),
          [SURVEILLANCE]: real(parameters.surveillance * 0.5),
          [TECH]: real(parameters.techDrift * 0.5),
          [DIAPHRAGM]: real(1),
          [EROSION]: real(0.05),
        },
        name: PATCH,
      },
      freeKind(QUINLAN, 1),
      freeKind(WILDLIFE, 0.8),
      freeKind(MONORAIL, 1.3),
      freeKind(CREW, 1.1),
    ],
    seed,
    space,
    systems: [
      cellSystem(space, parameters),
      driftSystem(QUINLAN, space, parameters.riverFlow, true),
      driftSystem(WILDLIFE, space, parameters.riverFlow, false),
      monorailSystem(space),
      crewSystem(space, parameters.surveillance),
    ],
  };
}

// The couplings.

/**
 * Mixes a value into a field of a segment, the fraction `keep` of the old value and the rest of the new one, kept within 0 to 1.
 * @param access - The coupling's access.
 * @param tier - The tier written.
 * @param kind - The kind written.
 * @param slot - The cell written.
 * @param field - The field written.
 * @param keep - The share of the old value kept.
 * @param incoming - The new part, already scaled.
 */
function blend(
  access: AtlasAccess,
  tier: number,
  kind: string,
  slot: number,
  field: string,
  keep: number,
  incoming: number,
): void {
  const current = access.read(tier, kind, slot, field) * keep;
  access.write({ field, kind, slot, tier }, Math.min(1, current + incoming));
}

/**
 * The couplings between the tiers.
 * @param macro - The topopolis of tier 1.
 * @param interior - The interior of tier 2.
 * @param parameters - The parameters.
 * @returns The couplings, from the star system to the topopolis and from the topopolis to the interior.
 */
function couplings(
  macro: TopopolisSpace,
  interior: TopopolisSpace,
  parameters: Parameters,
): readonly TierCouplingSpec[] {
  const { focus, segments } = parameters;
  const focusSector = SECTOR_START + sectorOf(focus, segments);
  const neighbours = [focus === 0 ? segments - 1 : focus - 1, focus, (focus + 1) % segments];
  const docks = Array.from({ length: DOCK_COUNT }, (_unused, dock) => macro.dockSegment(dock));
  const cellsPerSegment = AXIAL_CELLS * CIRC_CELLS;
  const interiorCell = (local: number, axial: number, circ: number): number =>
    interior.cellId({ axial, circ, segment: local, shell: 0 });

  return [
    {
      ledgers: [
        {
          childField: HEAT,
          childKind: SEGMENT,
          parentField: HEAT,
          parentKind: BODY,
          quantum: QUANTUM,
        },
      ],
      childTier: MACRO_TIER,
      name: "orbital_macro",
      parentTier: ORBITAL_TIER,
      periodRatio: 1,
      syncDown: (access, tick) => {
        const orbitalAlert = access.read(ORBITAL_TIER, BODY, focusSector, ALERT);
        for (const segment of neighbours) {
          blend(access, MACRO_TIER, SEGMENT, segment, ALERT, 0.75, orbitalAlert * 0.25);
          access.setWatermark(MACRO_TIER, segment, tick);
        }
        for (const segment of docks) {
          const sector = SECTOR_START + sectorOf(segment, segments);
          blend(
            access,
            MACRO_TIER,
            SEGMENT,
            segment,
            ALERT,
            0.8,
            access.read(ORBITAL_TIER, BODY, sector, ALERT) * 0.2,
          );
          access.setWatermark(MACRO_TIER, segment, tick);
        }
      },
      syncUp: (access, tick) => {
        const population = access.read(MACRO_TIER, SEGMENT, focus, POPULATION);
        const resistance = access.read(MACRO_TIER, SEGMENT, focus, RESISTANCE);
        const alert = access.read(MACRO_TIER, SEGMENT, focus, ALERT) * 0.4;
        access.write({ field: POPULATION, kind: BODY, slot: focusSector, tier: ORBITAL_TIER }, population);
        access.write({ field: RESISTANCE, kind: BODY, slot: focusSector, tier: ORBITAL_TIER }, resistance);
        blend(access, ORBITAL_TIER, BODY, focusSector, ALERT, 0.6, alert);
        access.setWatermark(MACRO_TIER, focus, tick + 1);
        for (const segment of docks) {
          const sector = SECTOR_START + sectorOf(segment, segments);
          access.write(
            { field: RESISTANCE, kind: BODY, slot: sector, tier: ORBITAL_TIER },
            access.read(MACRO_TIER, SEGMENT, segment, RESISTANCE),
          );
          access.setWatermark(MACRO_TIER, segment, tick + 1);
        }
      },
    },
    {
      ledgers: [
        { childField: WATER, childKind: PATCH, parentField: WATER, parentKind: SEGMENT, quantum: QUANTUM },
        { childField: HEAT, childKind: PATCH, parentField: HEAT, parentKind: SEGMENT, quantum: QUANTUM },
      ],
      childTier: INTERIOR_TIER,
      name: "macro_interior",
      parentTier: MACRO_TIER,
      periodRatio: 1,
      syncDown: (access, tick) => {
        for (let local = 0; local < INTERIOR_SEGMENTS; local += 1) {
          const segment = globalSegment(focus, segments, local);
          const diaphragm = access.read(MACRO_TIER, SEGMENT, segment, DIAPHRAGM);
          const alert = access.read(MACRO_TIER, SEGMENT, segment, ALERT) * 0.3;
          for (let circ = 0; circ < CIRC_CELLS; circ += 1) {
            for (const axial of [0, AXIAL_CELLS - 1]) {
              const slot = interiorCell(local, axial, circ);
              access.write({ field: DIAPHRAGM, kind: PATCH, slot, tier: INTERIOR_TIER }, diaphragm);
              blend(access, INTERIOR_TIER, PATCH, slot, SURVEILLANCE, 0.7, alert);
            }
          }
          access.setWatermark(INTERIOR_TIER, local, tick);
        }
      },
      syncUp: (access, tick) => {
        for (let local = 0; local < INTERIOR_SEGMENTS; local += 1) {
          const segment = globalSegment(focus, segments, local);
          let tech = 0;
          let surveillance = 0;
          let erosion = 0;
          for (let axial = 0; axial < AXIAL_CELLS; axial += 1) {
            for (let circ = 0; circ < CIRC_CELLS; circ += 1) {
              const slot = interiorCell(local, axial, circ);
              tech += access.read(INTERIOR_TIER, PATCH, slot, TECH);
              surveillance += access.read(INTERIOR_TIER, PATCH, slot, SURVEILLANCE);
              erosion += access.read(INTERIOR_TIER, PATCH, slot, EROSION);
            }
          }
          access.write({ field: TECH, kind: SEGMENT, slot: segment, tier: MACRO_TIER }, tech / cellsPerSegment);
          access.write({ field: ALERT, kind: SEGMENT, slot: segment, tier: MACRO_TIER }, surveillance / cellsPerSegment);
          access.write({ field: EROSION, kind: SEGMENT, slot: segment, tier: MACRO_TIER }, erosion / cellsPerSegment);
          access.setWatermark(INTERIOR_TIER, local, tick + 1);
        }
      },
    },
  ];
}

// The world's opening state.

/**
 * Sets the opening state of the star system: the star's heat, every sector and dock populated, and a Boojum at each dock.
 * @param atlas - The atlas.
 * @param space - The star system.
 * @param seed - The world's seed.
 */
function openOrbital(atlas: Atlas, space: OrbitalSystemSpace, seed: number): void {
  atlas.tierWrite({ field: HEAT, kind: BODY, slot: STAR_CELL, tier: ORBITAL_TIER }, STAR_HEAT);
  for (let cell = 1; cell < space.cellCount; cell += 1) {
    atlas.tierWrite(
      { field: POPULATION, kind: BODY, slot: cell, tier: ORBITAL_TIER },
      cell >= SECTOR_START ? 1 : 0,
    );
  }
  const scatter = createRng((seed ^ INITIAL_SALT) >>> 0);
  for (let dock = 0; dock < DOCK_COUNT; dock += 1) {
    const [x, y, z] = space.positionAtTick(DOCK_START + dock, 0);
    const jitter = (scatter.nextFloat() - 0.5) * 0.02;
    atlas.tierSpawn(ORBITAL_TIER, BOOJUM, {
      fields: { [SCALE]: 1 },
      position: [x + jitter, y - jitter, z],
    });
  }
}

/** How many motes of each interior kind begin, and the shell each begins in. */
const INTERIOR_MOTES: readonly (readonly [string, number, number])[] = [
  [QUINLAN, 24, 0],
  [WILDLIFE, 16, 0],
  [MONORAIL, 8, 1],
  [CREW, 8, 0],
];

/**
 * Scatters the interior's motes over the cylinder.
 * @param atlas - The atlas.
 * @param space - The interior.
 * @param seed - The world's seed.
 */
function openInterior(atlas: Atlas, space: TopopolisSpace, seed: number): void {
  const scatter = createRng((seed ^ INITIAL_SALT ^ 0x51_51) >>> 0);
  for (const [kind, count, shell] of INTERIOR_MOTES) {
    for (let index = 0; index < count; index += 1) {
      const axial = scatter.nextInt(AXIAL_CELLS);
      const circ = scatter.nextInt(CIRC_CELLS);
      atlas.tierSpawn(INTERIOR_TIER, kind, {
        fields: { [ROLE]: index % 3 },
        position: space.centreOf(
          space.cellId({ axial, circ, segment: index % INTERIOR_SEGMENTS, shell }),
        ),
      });
    }
  }
}

/**
 * Builds the atlas at tick 0.
 * @param seed - The world's seed.
 * @param values - Parameter values chosen over the defaults.
 * @returns The atlas, whose tiers are the star system, the topopolis and the interior.
 * @throws RangeError when a value is not valid for its parameter.
 */
export function build(seed: number, values: Values = {}): Atlas {
  const parameters = parametersOf(values);
  const macro = macroSpace(parameters.segments);
  const orbital = createOrbitalSystemSpace({
    bodies: orbitalBodies(macro),
    starName: "Eta Leporis",
  });
  const interior = createTopopolisSpace(INTERIOR_SPEC);
  const atlas = createAtlas({
    couplings: couplings(macro, interior, parameters),
    tiers: [
      orbitalTier(orbital, seed, parameters.surveillance),
      macroTier(macro, parameters, seed),
      interiorTier(interior, parameters, seed),
    ],
  });
  openOrbital(atlas, orbital, seed);
  atlas.tierAddFocus(MACRO_TIER, 0, parameters.focus, FOCUS_RADIUS);
  for (let dock = 0; dock < DOCK_COUNT; dock += 1) {
    atlas.tierAddFocus(MACRO_TIER, dock + 1, macro.dockSegment(dock), 0);
  }
  openInterior(atlas, interior, seed);

  return atlas;
}

/**
 * Summarises an atlas as named numbers.
 * @param atlas - An atlas built by `build`.
 * @param values - The values `atlas` was built with.
 * @returns The metrics: the active segments, the craft and motes counted, the focus segment's alert, resistance and technology, the interior's means, and the heat and water ledgers.
 */
export function metrics(atlas: Atlas, values: Values = {}): Metrics {
  const { focus } = parametersOf(values);
  const woken = atlas.tierWokenCells(MACRO_TIER).length;
  const patches = atlas.tierCountOf(INTERIOR_TIER, PATCH);
  const mean = (field: string): number =>
    patches > 0 ? atlas.tierTotal(INTERIOR_TIER, PATCH, field) / patches : 0;
  const meanTech = mean(TECH);
  const meanSurveillance = mean(SURVEILLANCE);
  const meanWind = mean(WIND);

  return {
    active_segments: woken,
    boojums: atlas.tierCountOf(ORBITAL_TIER, BOOJUM),
    crew: atlas.tierCountOf(INTERIOR_TIER, CREW),
    focus_alert: atlas.tierRead(MACRO_TIER, SEGMENT, focus, ALERT),
    focus_resistance: atlas.tierRead(MACRO_TIER, SEGMENT, focus, RESISTANCE),
    focus_tech: atlas.tierRead(MACRO_TIER, SEGMENT, focus, TECH),
    interior_mean_surv: meanSurveillance,
    interior_mean_tech: meanTech,
    interior_mean_wind: meanWind,
    monorail_pods: atlas.tierCountOf(INTERIOR_TIER, MONORAIL),
    orbital_heat: atlas.tierTotal(ORBITAL_TIER, BODY, HEAT),
    patch_heat: atlas.tierTotal(INTERIOR_TIER, PATCH, HEAT),
    patch_water: atlas.tierTotal(INTERIOR_TIER, PATCH, WATER),
    quin_ir: atlas.tierRead(ORBITAL_TIER, BODY, QUIN_CELL, IR_SIGNATURE),
    quinlans: atlas.tierCountOf(INTERIOR_TIER, QUINLAN),
    wildlife: atlas.tierCountOf(INTERIOR_TIER, WILDLIFE),
  };
}
