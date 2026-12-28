/**
 * The WebAssembly engine as the TypeScript layer uses it. The build generates the bindings from `crates/motes-wasm` and type-checks them against {@link Engine}, so a change on either side that breaks the other fails the build.
 */

import type {
  AgentLayerSpec,
  LayerSpec,
  Metrics,
  ModelDefinition,
  OrbitalFrame,
  SegmentFrame,
  SpaceKind,
  Values,
} from "./models.ts";
import type {
  AnalysisOutcome,
  EvaluationRecord,
  LogSummary,
  Observation,
  RunRequest,
  SearchOutcome,
} from "./search.ts";
import type { OrbitalBodySpec, TopopolisSpec } from "./space.ts";

/** A space held by the engine. Handles are passed back into the engine, so they declare every member of the generated class. */
export interface EngineSpaceHandle extends Disposable {
  free: () => void;
  readonly dimensions: number;
  readonly cellCount: number;
  readonly edgeCount: number | undefined;
  kind: () => SpaceKind;
  denseTopologyArrays: () => Float64Array | undefined;
  materializeTopology: (maxCells: number) => Float64Array;
  neighbours: (cell: number) => Float64Array;
  links: (cell: number, channel?: number | null) => Float64Array;
  centreOf: (cell: number) => Float64Array;
  cellContaining: (point: Float64Array) => number | undefined;
  cellsWithin: (cell: number, rings: number) => Float64Array;
  foldPoint: (point: Float64Array) => Float64Array;
  squaredDistance: (a: Float64Array, b: Float64Array) => number;
  axisSizes: () => Float64Array;
  axisWraps: () => Uint8Array;
  coordinatesOf: (cell: number) => Float64Array;
  cellAt: (coordinates: Float64Array) => number | undefined;
  frequency: () => number | undefined;
  topopolisSpec: () => TopopolisSpec;
  segmentStride: () => number;
  totalLengthMiles: () => number;
  totalSurfaceSqMiles: () => number;
  cellId: (segment: number, axial: number, circ: number, shell: number) => number;
  decode: (cell: number) => Float64Array;
  riverQuadrant: (circ: number) => number;
  dockSegment: (dockIndex: number) => number;
  alongTubeMiles: (segA: number, segB: number) => number;
  centerlineAu: (segmentPos: number) => Float64Array;
  frameAt: (segmentPos: number) => Float64Array;
  point3dAu: (
    segmentPos: number,
    thetaRad: number,
    radialOffsetMiles: number,
    radiusExaggeration: number,
  ) => Float64Array;
  topopolisLightDelayTicks: (segA: number, segB: number) => number;
  orbitalBodies: () => readonly OrbitalBodySpec[];
  sectorStart: () => number;
  sectorCount: () => number;
  dockStart: () => number;
  dockCount: () => number;
  positionAtTick: (cell: number, tick: number) => Float64Array;
  orbitalLightDelayTicks: (cellA: number, cellB: number, tick: number) => number;
  orbitalFrame: (system: Readonly<EngineSpaceHandle>, request: string) => OrbitalFrame;
  withLinks: (
    sources: Float64Array,
    targets: Float64Array,
    channels: Uint16Array,
    delays: Uint32Array,
  ) => EngineSpaceHandle;
}

/** A world specification being built in the engine. Fields are numbered by column, their index among every field of the specification. */
export interface EngineSpecHandle extends Disposable {
  free: () => void;
  addKind: (name: string, anchored: boolean, chunkSize?: number | null) => number;
  addField: (kind: number, name: string, fieldType: string, initial: number) => number;
  conserve: (column: number, quantum: number) => void;
  generate: (
    column: number,
    seed: number,
    chunkSize: number,
    generate: (cell: number, seed: number) => number,
  ) => void;
  addSystem: (name: string, kind: string, mode: string, run: (slot: number) => void) => number;
  every: (system: number, period: number) => void;
  setScope: (system: number, mode: string, halo: number) => void;
}

/** The pass of a running behaviour, as one world's behaviours reach it. */
export interface EnginePassHandle {
  tick: () => number;
  id: () => number;
  position: () => Float64Array;
  cell: () => number | undefined;
  get: (column: number) => number;
  set: (column: number, value: number) => void;
  moveTo: (point: Float64Array) => void;
  kill: () => void;
  read: (column: number, slot: number) => number;
  write: (column: number, slot: number, value: number) => void;
  killMote: (kind: number, slot: number) => void;
  occupants: (kind: number, cell: number) => Float64Array;
  positionOf: (kind: number, slot: number) => Float64Array;
  withinRadius: (kind: number, centre: Float64Array, radius: number) => Float64Array;
  pen: () => Float64Array;
  penDown: () => void;
  penUp: () => void;
  setPenColour: (colour: number) => void;
  setPenWidth: (width: number) => void;
  clearDrawing: () => void;
  transfer: (column: number, from: number, to: number, amount: number) => void;
  spawn: (kind: number, position: Float64Array, columns: Uint32Array, values: Float64Array) => void;
  links: (channel?: number | null) => Float64Array;
  emit: (header: Float64Array, meta: Uint16Array, payload: Float64Array) => void;
  signalsAt: (cell: number) => Float64Array;
  signalsHere: () => Float64Array;
  wake: (cell: number) => void;
  nextU32: () => number;
  nextFloat: () => number;
  nextInt: (bound: number) => number;
  rngState: () => Uint32Array;
}

/** A running world held by the engine. */
export interface EngineWorldHandle {
  free: () => void;
  readonly pass: EnginePassHandle;
  readonly tick: number;
  readonly cellCount: number;
  step: () => void;
  run: (ticks: number) => void;
  spawn: (
    kind: number,
    position: Float64Array,
    columns: Uint32Array,
    values: Float64Array,
  ) => number;
  read: (kind: string, slot: number, field: string) => number;
  readCells: (kind: string, cells: Float64Array, field: string) => Float64Array;
  write: (kind: string, slot: number, field: string, value: number) => void;
  positionOf: (kind: string, slot: number) => Float64Array;
  occupants: (kind: string, cell: number) => Float64Array;
  withinRadius: (kind: string, centre: Float64Array, radius: number) => Float64Array;
  pen: (kind: string, slot: number) => Float64Array;
  penDown: (kind: string, slot: number) => void;
  penUp: (kind: string, slot: number) => void;
  setPenColour: (kind: string, slot: number, colour: number) => void;
  setPenWidth: (kind: string, slot: number, width: number) => void;
  clearDrawing: (kind: string, slot: number) => void;
  strokes: () => Float64Array;
  slotOf: (kind: string, id: number) => number | undefined;
  slots: (kind: string) => Float64Array;
  count: (kind: string) => number;
  total: (kind: string, field: string) => number;
  addFocus: (id: number, center: number, radius: number) => void;
  removeFocus: (id: number) => boolean;
  focusRegions: () => Float64Array;
  wakeCell: (cell: number) => void;
  wokenCells: () => Float64Array;
  emit: (header: Float64Array, meta: Uint16Array, payload: Float64Array) => void;
  pendingSignalCount: () => number;
  pendingSignals: () => Float64Array;
  materialisedCells: (kind: string) => Float64Array;
  materialisedChunkCount: (kind: string) => number;
  compactKind: (kind: string) => number;
  materialisedTotal: (kind: string, field: string) => number;
  editedCells: (kind: string, field: string) => Float64Array;
  serialise: () => Uint8Array;
  load: (bytes: Uint8Array) => void;
}

/** Scoped handle passed to atlas coupling hooks. */
export interface EngineAtlasAccessHandle {
  readonly tick: number;
  readonly tierCount: number;
  read: (tier: number, kind: string, slot: number, field: string) => number;
  write: (slotRef: Float64Array, kind: string, field: string, value: number) => void;
  wakeCell: (tier: number, cell: number) => void;
  emit: (tier: number, header: Float64Array, meta: Uint16Array, payload: Float64Array) => void;
  total: (tier: number, kind: string, field: string) => number;
  materialisedTotal: (tier: number, kind: string, field: string) => number;
  getWatermark: (scope: number, cell: number) => number | undefined;
  setWatermark: (scope: number, cell: number, tick: number) => void;
}

/** A multi-tier hierarchical simulation atlas specification held by the engine. */
export interface EngineAtlasSpecHandle extends Disposable {
  free: () => void;
  addTier: (spec: Readonly<EngineSpecHandle>) => number;
  addCoupling: (
    name: string,
    timing: Float64Array,
    syncDown: ((access: Readonly<EngineAtlasAccessHandle>, tick: number) => void) | null,
    syncUp: ((access: Readonly<EngineAtlasAccessHandle>, tick: number) => void) | null,
  ) => number;
  addLedger: (coupling: number, ledgerJson: string, quantum: number) => void;
}

/** A running multi-tier simulation atlas held by the engine. */
export interface EngineAtlasHandle {
  free: () => void;
  readonly tick: number;
  readonly tierCount: number;
  step: () => void;
  run: (ticks: number) => void;
  tierTick: (tier: number) => number;
  tierPass: (tier: number) => EnginePassHandle;
  tierRead: (tier: number, kind: string, slot: number, field: string) => number;
  tierWrite: (slotRef: Float64Array, kind: string, field: string, value: number) => void;
  tierTotal: (tier: number, kind: string, field: string) => number;
  tierCountOf: (tier: number, kind: string) => number;
  tierMaterialisedChunkCount: (tier: number, kind: string) => number;
  tierWakeCell: (tier: number, cell: number) => void;
  tierAddFocus: (tier: number, id: number, center: number, radius: number) => void;
  tierSpawn: (tier: number, kind: string, position: Float64Array, fields: string) => number;
  tierWokenCells: (tier: number) => Float64Array;
  tierPendingSignals: (tier: number) => Float64Array;
  tierSlots: (tier: number, kind: string) => Float64Array;
  tierPositionOf: (tier: number, kind: string, slot: number) => Float64Array;
  tierOccupants: (tier: number, kind: string, cell: number) => Float64Array;
  tierWithinRadius: (
    tier: number,
    kind: string,
    centre: Float64Array,
    radius: number,
  ) => Float64Array;
  tierPen: (tier: number, kind: string, slot: number) => Float64Array;
  tierPenDown: (tier: number, kind: string, slot: number) => void;
  tierPenUp: (tier: number, kind: string, slot: number) => void;
  tierSetPenColour: (tier: number, kind: string, slot: number, colour: number) => void;
  tierSetPenWidth: (tier: number, kind: string, slot: number, width: number) => void;
  tierClearDrawing: (tier: number, kind: string, slot: number) => void;
  tierStrokes: (tier: number) => Float64Array;
  watermarks: () => Float64Array;
  serialise: () => Uint8Array;
  load: (bytes: Uint8Array) => void;
}

/** One field of the living motes of a kind, held by the engine until freed. */
export interface EngineLayerHandle {
  free: () => void;
  readonly anchored: boolean;
  slots: () => Float64Array;
  values: () => Float64Array;
  positions: () => Float64Array;
}

/** The living motes of an agent layer, held by the engine until freed. */
export interface EngineAgentsHandle {
  free: () => void;
  slots: () => Uint32Array;
  positions: () => Float64Array;
  colour: () => Float64Array;
  size: () => Float64Array;
  heading: () => Float64Array;
}

/** Snapshot description of one tier's space in a registered model. */
export interface EngineSpaceDescriptionHandle {
  free: () => void;
  readonly dimensions: number;
  readonly cellCount: number;
  centres: () => Float64Array;
  axisSizes: () => Float64Array;
  spaceKind: () => SpaceKind;
}

/** A registered model's world held by the engine. Plain-data results are built by `JSON.parse` from the engine's JSON text. */
export interface EngineModelWorldHandle {
  free: () => void;
  readonly id: string;
  readonly seed: number;
  readonly tick: number;
  values: () => Values;
  layers: () => readonly LayerSpec[];
  agentLayers: () => readonly AgentLayerSpec[];
  agents: (index: number) => EngineAgentsHandle;
  strokes: () => Float64Array;
  run: (ticks: number) => void;
  metrics: () => Metrics;
  serialise: () => Uint8Array;
  restore: (bytes: Uint8Array) => void;
  dimensions: () => number;
  cellCount: () => number;
  spaceKind: () => SpaceKind;
  centres: () => Float64Array;
  axisSizes: () => Float64Array;
  readonly tierCount: number;
  tierSpace: (tier: number) => EngineSpaceDescriptionHandle;
  orbitalFrame: () => OrbitalFrame | null;
  segmentFrame: (segment: number, layer: string, kind: string | undefined) => SegmentFrame | null;
  inspectSegmentCell: (
    segment: number,
    layer: string,
    cell: number,
    kind: string | undefined,
  ) => number;
  cellContaining: (point: Float64Array) => number | undefined;
  centreOf: (cell: number) => Float64Array;
  layer: (kind: string, field: string) => EngineLayerHandle;
}

/** A search driven a step at a time, held by the engine. Requests and records cross as JSON text. */
export interface EngineSearchHandle {
  free: () => void;
  readonly done: boolean;
  ask: (count: number) => readonly RunRequest[];
  tell: (records: string) => void;
  runBatch: () => readonly EvaluationRecord[];
  outcome: () => SearchOutcome;
  logJson: () => string;
}

/** The engine's random generator. */
export interface EngineRngHandle {
  nextU32: () => number;
  nextFloat: () => number;
  nextInt: (bound: number) => number;
  state: () => Uint32Array;
}

/** What the TypeScript layer needs from the generated bindings. */
export interface Engine {
  readonly EngineSpace: {
    cubic: (sizes: Float64Array, wraps: Uint8Array, moore: boolean) => EngineSpaceHandle;
    continuousSpace: (extents: Float64Array, wraps: Uint8Array, bin: number) => EngineSpaceHandle;
    hex: (columns: number, rows: number, wrapQ: boolean, wrapR: boolean) => EngineSpaceHandle;
    geodesic: (frequency: number) => EngineSpaceHandle;
    networkRing: (nodes: number, reach: number) => EngineSpaceHandle;
    networkSmallWorld: (
      nodes: number,
      reach: number,
      rewiring: number,
      seed: number,
    ) => EngineSpaceHandle;
    networkFromEdges: (
      nodeCount: number,
      edges: Float64Array,
      dimensions: number,
      centres: Float64Array,
    ) => EngineSpaceHandle;
    topopolis: (specJson: string) => EngineSpaceHandle;
    canonicalMacroTopopolis: (secondsPerTick?: number | null) => EngineSpaceHandle;
    canonicalInteriorTopopolis: (
      axialCells: number,
      circumferentialCells: number,
      secondsPerTick?: number | null,
    ) => EngineSpaceHandle;
    orbitalSystem: (specJson: string) => EngineSpaceHandle;
    orbitalAroundRing: (specJson: string, ring: Readonly<EngineSpaceHandle>) => EngineSpaceHandle;
    smallWorld: (nodes: number, reach: number, rewiring: number, seed: number) => EngineSpaceHandle;
  };
  readonly EngineSpec: new (space: EngineSpaceHandle, seed: number) => EngineSpecHandle;
  readonly EngineWorld: {
    create: (spec: Readonly<EngineSpecHandle>) => EngineWorldHandle;
    restore: (spec: Readonly<EngineSpecHandle>, bytes: Uint8Array) => EngineWorldHandle;
  };
  readonly EngineAtlasSpec: new () => EngineAtlasSpecHandle;
  readonly EngineAtlas: {
    create: (spec: Readonly<EngineAtlasSpecHandle>) => EngineAtlasHandle;
    restore: (spec: Readonly<EngineAtlasSpecHandle>, bytes: Uint8Array) => EngineAtlasHandle;
  };
  readonly EngineRng: {
    new (seed: number): EngineRngHandle;
    fromState: (state: Uint32Array) => EngineRngHandle;
  };
  readonly EngineModelWorld: {
    create: (id: string, values: string, seed: number) => EngineModelWorldHandle;
  };
  readonly EngineSearch: { create: (request: string) => EngineSearchHandle };
  listModels: () => readonly ModelDefinition[];
  evaluateModel: (id: string, values: string, seed: number, ticks: number) => Metrics;
  runModelSearch: (request: string) => SearchOutcome;
  evaluateRun: (request: string, run: string) => EvaluationRecord;
  mergeLogs: (logs: string) => readonly EvaluationRecord[];
  shareLink: (run: string, baseUrl: string | undefined) => string;
  recordLink: (request: string, record: string, baseUrl: string | undefined) => string;
  recordLinks: (request: string, records: string, baseUrl: string | undefined) => string[];
  summariseLog: (request: string, records: string) => LogSummary;
  observedMetrics: (samples: string, last: string) => Metrics;
  observedNames: (metrics: string) => string[];
  suggestedObservation: (ticks: string) => Observation;
  analysisRuns: (request: string) => readonly RunRequest[];
  analysisFinish: (request: string, records: string) => AnalysisOutcome;
  runModelAnalysis: (request: string) => AnalysisOutcome;
  runModelAnalysisShard: (request: string) => EvaluationRecord[];
  mergeAnalysisLogs: (request: string, logs: string) => AnalysisOutcome;
  sin: (x: number) => number;
  cos: (x: number) => number;
  tan: (x: number) => number;
  asin: (x: number) => number;
  acos: (x: number) => number;
  atan: (x: number) => number;
  atan2: (y: number, x: number) => number;
  exp: (x: number) => number;
  log: (x: number) => number;
  pow: (base: number, exponent: number) => number;
  powInt: (base: number, exponent: number) => number;
  exactPowerOfTwo: (exponent: number) => number;
  hypot: (x: number, y: number) => number;
  cbrt: (x: number) => number;
  hashToUnit: (seed: number, coordinates: Uint32Array) => number;
  valueNoise: (seed: number, point: Float64Array) => number;
  fractalDefaults: (octaves: number) => Float64Array;
  fractalNoise: (seed: number, point: Float64Array, octaves: number, shape: Float64Array) => number;
  meanNearestNeighbour: (points: Float64Array, size: number) => number;
  groupSizes: (points: Float64Array, size: number, link: number) => Uint32Array;
  seedState: (seed: number) => Uint32Array;
  settleTransfers: (
    balances: Float64Array,
    requests: Float64Array,
    quantum: number,
  ) => Float64Array;
  settleTransfersSparse: (
    balanceCells: Float64Array,
    balanceValues: Float64Array,
    requests: Float64Array,
    quantum: number,
  ) => Float64Array;
}

let installed: Engine | undefined;

/**
 * Makes the engine available to the TypeScript layer. The package's entry points call this once, after instantiating the WebAssembly module, before any of their exports can run.
 * @param bindings - The generated bindings.
 */
export function installEngine(bindings: Engine): void {
  installed = bindings;
}

/**
 * The installed engine.
 * @returns The generated bindings.
 * @throws Error when the module was imported other than through the package's entry points, which install it.
 */
export function engine(): Engine {
  if (installed === undefined) {
    throw new Error("the motes engine is not instantiated: import @mearman/motes-wasm itself");
  }

  return installed;
}
