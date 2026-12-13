/**
 * The WebAssembly engine as the TypeScript layer uses it. The build generates the bindings from `crates/motes-wasm` and type-checks them against {@link Engine}, so a change on either side that breaks the other fails the build.
 */

import type { AgentLayerSpec, LayerSpec, Metrics, ModelDefinition, Values } from "./models.ts";
import type {
  AnalysisOutcome,
  EvaluationRecord,
  LogSummary,
  RunRequest,
  SearchOutcome,
} from "./search.ts";

/** A space held by the engine. Handles are passed back into the engine, so they declare every member of the generated class. */
export interface EngineSpaceHandle extends Disposable {
  free: () => void;
  neighbours: (cell: number) => Uint32Array;
  readonly dimensions: number;
  readonly cellCount: number;
  readonly edgeCount: number;
  topologyArrays: () => Int32Array;
  centreOf: (cell: number) => Float64Array;
  cellContaining: (point: Float64Array) => number | undefined;
  cellsWithin: (cell: number, rings: number) => Uint32Array;
  axisSizes: () => Uint32Array;
  axisWraps: () => Uint8Array;
  coordinatesOf: (cell: number) => Uint32Array;
  cellAt: (coordinates: Int32Array) => number | undefined;
  frequency: () => number | undefined;
}

/** A world specification being built in the engine. Fields are numbered by column, their index among every field of the specification. */
export interface EngineSpecHandle extends Disposable {
  free: () => void;
  addKind: (name: string, anchored: boolean) => number;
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
  occupants: (kind: number, cell: number) => Uint32Array;
  transfer: (column: number, from: number, to: number, amount: number) => void;
  spawn: (kind: number, position: Float64Array, columns: Uint32Array, values: Float64Array) => void;
  nextU32: () => number;
  nextFloat: () => number;
  nextInt: (bound: number) => number;
  rngState: () => Uint32Array;
}

/** A running world held by the engine. */
export interface EngineWorldHandle {
  readonly pass: EnginePassHandle;
  readonly tick: number;
  step: () => void;
  run: (ticks: number) => void;
  spawn: (
    kind: number,
    position: Float64Array,
    columns: Uint32Array,
    values: Float64Array,
  ) => number;
  read: (kind: string, slot: number, field: string) => number;
  write: (kind: string, slot: number, field: string, value: number) => void;
  positionOf: (kind: string, slot: number) => Float64Array;
  occupants: (kind: string, cell: number) => Uint32Array;
  slotOf: (kind: string, id: number) => number | undefined;
  slots: (kind: string) => Uint32Array;
  count: (kind: string) => number;
  total: (kind: string, field: string) => number;
  serialise: () => Uint8Array;
  load: (bytes: Uint8Array) => void;
}

/** One field of the living motes of a kind, held by the engine until freed. */
export interface EngineLayerHandle {
  free: () => void;
  readonly anchored: boolean;
  slots: () => Uint32Array;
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
  run: (ticks: number) => void;
  metrics: () => Metrics;
  serialise: () => Uint8Array;
  restore: (bytes: Uint8Array) => void;
  dimensions: () => number;
  centres: () => Float64Array;
  axisSizes: () => Uint32Array;
  cellContaining: (point: Float64Array) => number | undefined;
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
    cubic: (sizes: Uint32Array, wraps: Uint8Array, moore: boolean) => EngineSpaceHandle;
    hex: (columns: number, rows: number, wrapQ: boolean, wrapR: boolean) => EngineSpaceHandle;
    geodesic: (frequency: number) => EngineSpaceHandle;
    smallWorld: (nodes: number, reach: number, rewiring: number, seed: number) => EngineSpaceHandle;
  };
  readonly EngineSpec: new (space: EngineSpaceHandle, seed: number) => EngineSpecHandle;
  readonly EngineWorld: {
    create: (spec: Readonly<EngineSpecHandle>) => EngineWorldHandle;
    restore: (spec: Readonly<EngineSpecHandle>, bytes: Uint8Array) => EngineWorldHandle;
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
  summariseLog: (request: string, records: string) => LogSummary;
  analysisRuns: (request: string) => readonly RunRequest[];
  analysisFinish: (request: string, records: string) => AnalysisOutcome;
  runModelAnalysis: (request: string) => AnalysisOutcome;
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
  meanNearestNeighbour: (points: Float64Array, size: number) => number;
  groupSizes: (points: Float64Array, size: number, link: number) => Uint32Array;
  fractalNoise: (seed: number, point: Float64Array, octaves: number, shape: Float64Array) => number;
  seedState: (seed: number) => Uint32Array;
  settleTransfers: (
    balances: Float64Array,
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
