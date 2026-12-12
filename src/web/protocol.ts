import type { AgentLayerSpec, LayerSpec, PaletteName, ParameterValue } from "@mearman/motes-wasm";
import type { AgentMarks } from "./agents.ts";

/**
 * How the system is shown: which layer, and the slice of a lattice of more than two dimensions.
 */
export interface ViewSelection {
  /** The index of the layer, in the order the model lists them. */
  readonly layer: number;
  /** The two lattice axes drawn horizontally and vertically. */
  readonly axes: readonly [number, number];
  /** One coordinate per lattice axis; the entries at the drawn axes are ignored. */
  readonly fixed: readonly number[];
  /** Whether the cell layer is drawn. */
  readonly cells: boolean;
  /** The indices of the agent layers not drawn. */
  readonly hiddenAgents: readonly number[];
}

/** Builds a model and puts it at a tick; every later message refers to this system. */
export interface InitRequest {
  readonly type: "init";
  /** The identifier of a model of the registry. */
  readonly model: string;
  /** A value for every parameter. */
  readonly values: Readonly<Record<string, ParameterValue>>;
  /** The seed. */
  readonly seed: number;
  /** The tick to start at. */
  readonly tick: number;
  /** How to show it. */
  readonly view: ViewSelection;
}

/** Runs the system, `ticksPerSecond` ticks per second at most, until a pause or an error. */
export interface PlayRequest {
  readonly type: "play";
  readonly ticksPerSecond: number;
}

/** Stops running. */
export interface PauseRequest {
  readonly type: "pause";
}

/** Computes one tick. */
export interface StepRequest {
  readonly type: "step";
}

/** Goes back one tick, stopping at tick 0; the worker applies it to the tick it is at, so a request sent before the page has drawn the latest frame still moves exactly one tick. */
export interface BackRequest {
  readonly type: "back";
}

/** Moves to a tick, earlier or later. */
export interface SeekRequest {
  readonly type: "seek";
  readonly tick: number;
}

/** Changes how the system is shown without changing it. */
export interface ViewRequest {
  readonly type: "view";
  readonly view: ViewSelection;
}

/**
 * What the page asks of the worker.
 */
export type WorkerRequest =
  BackRequest | InitRequest | PauseRequest | PlayRequest | SeekRequest | StepRequest | ViewRequest;

/** What a renderer needs to know about a layer, as plain data. */
export interface LayerInfo {
  readonly label: string;
  readonly palette: PaletteName;
  readonly range: LayerSpec["range"];
}

/** The system is built: what can be shown of it. */
export interface ReadyResponse {
  readonly type: "ready";
  /** The layers on offer, first the default. */
  readonly layers: readonly LayerInfo[];
  /** The number of cells along each lattice axis, or an empty list for a space that is not a lattice. */
  readonly axisSizes: readonly number[];
  /** The layers of free motes drawn over the cells, in drawing order. */
  readonly agentLayers: readonly AgentLayerSpec[];
}

/** The marks of one drawn agent layer in a frame. */
export interface AgentLayerMarks {
  /** The layer's index in the model's agent layers. */
  readonly index: number;
  /** The marks; their typed arrays are transferred, not copied. */
  readonly marks: AgentMarks;
}

/** One picture of the system and what goes with it. The typed arrays are transferred, not copied. */
export interface FrameResponse {
  readonly type: "frame";
  /** The tick shown. */
  readonly tick: number;
  /** Whether the worker is running the system. */
  readonly playing: boolean;
  /** The view this frame was made for. */
  readonly view: ViewSelection;
  /** The picture's width in pixels. */
  readonly width: number;
  /** The picture's height in pixels. */
  readonly height: number;
  /** One value per pixel, row by row from the top. */
  readonly values: Float32Array;
  /** The marks of every drawn agent layer, in drawing order. */
  readonly agents: readonly AgentLayerMarks[];
  /** The metrics at this tick. */
  readonly metrics: Readonly<Record<string, number>>;
  /** The sampled ticks of the metrics history. */
  readonly ticks: Float64Array;
  /** Each metric at the sampled ticks. */
  readonly series: Readonly<Record<string, Float64Array>>;
  /** The 64-bit FNV-1a digest of the world's snapshot at this tick, as 16 hexadecimal digits: equal digests in two engines show the same world. */
  readonly digest: string;
}

/** Something failed; the worker has stopped running the system. */
export interface ErrorResponse {
  readonly type: "error";
  readonly message: string;
}

/**
 * What the worker tells the page.
 */
export type WorkerResponse = ErrorResponse | FrameResponse | ReadyResponse;

/**
 * The typed-array buffers of a response, to pass as the transfer list of `postMessage` so they move instead of being copied.
 * @param response - A response.
 * @returns The buffers.
 */
export function transferablesOf(response: WorkerResponse): ArrayBuffer[] {
  if (response.type !== "frame") {
    return [];
  }
  const buffers = [response.values.buffer, response.ticks.buffer];
  for (const { marks } of response.agents) {
    buffers.push(
      marks.x.buffer,
      marks.y.buffer,
      marks.colour.buffer,
      marks.size.buffer,
      marks.dx.buffer,
      marks.dy.buffer,
    );
  }
  for (const values of Object.values(response.series)) {
    buffers.push(values.buffer);
  }

  return buffers.filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumberList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "number");
}

function isView(value: unknown): value is ViewSelection {
  return (
    isRecord(value) &&
    typeof value.layer === "number" &&
    isNumberList(value.axes) &&
    value.axes.length === 2 &&
    isNumberList(value.fixed) &&
    typeof value.cells === "boolean" &&
    isNumberList(value.hiddenAgents)
  );
}

function isValues(value: unknown): value is Readonly<Record<string, ParameterValue>> {
  return (
    isRecord(value) &&
    Object.values(value).every((entry) => typeof entry === "number" || typeof entry === "string")
  );
}

/**
 * Checks a message from the page.
 * @param data - The `data` of a message event.
 * @returns The request.
 * @throws TypeError when the data is not a request.
 */
export function parseRequest(data: unknown): WorkerRequest {
  if (isRecord(data)) {
    switch (data.type) {
      case "init":
        if (
          typeof data.model === "string" &&
          isValues(data.values) &&
          typeof data.seed === "number" &&
          typeof data.tick === "number" &&
          isView(data.view)
        ) {
          return {
            model: data.model,
            seed: data.seed,
            tick: data.tick,
            type: "init",
            values: data.values,
            view: data.view,
          };
        }
        break;
      case "play":
        if (typeof data.ticksPerSecond === "number") {
          return { ticksPerSecond: data.ticksPerSecond, type: "play" };
        }
        break;
      case "pause":
        return { type: "pause" };
      case "step":
        return { type: "step" };
      case "back":
        return { type: "back" };
      case "seek":
        if (typeof data.tick === "number") {
          return { tick: data.tick, type: "seek" };
        }
        break;
      case "view":
        if (isView(data.view)) {
          return { type: "view", view: data.view };
        }
        break;
      default:
        break;
    }
  }
  throw new TypeError("the message is not a request to the worker");
}

function isSeries(value: unknown): value is Readonly<Record<string, Float64Array>> {
  return isRecord(value) && Object.values(value).every((entry) => entry instanceof Float64Array);
}

function isMetrics(value: unknown): value is Readonly<Record<string, number>> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === "number");
}

const PALETTE_NAMES: readonly unknown[] = [
  "binary",
  "categorical",
  "diverging",
  "sequential",
  "terrain",
  "water",
];

function isRange(value: unknown): value is readonly [number, number] {
  return isNumberList(value) && value.length === 2;
}

function isMarks(value: unknown): value is AgentMarks {
  return (
    isRecord(value) &&
    value.x instanceof Float32Array &&
    value.y instanceof Float32Array &&
    value.colour instanceof Uint32Array &&
    value.size instanceof Float32Array &&
    value.dx instanceof Float32Array &&
    value.dy instanceof Float32Array &&
    typeof value.total === "number"
  );
}

function isLayerMarks(value: unknown): value is AgentLayerMarks {
  return isRecord(value) && typeof value.index === "number" && isMarks(value.marks);
}

function isAgentLayer(value: unknown): value is AgentLayerSpec {
  if (!isRecord(value) || typeof value.kind !== "string" || typeof value.label !== "string") {
    return false;
  }
  const { colour } = value;
  const coloured =
    isRecord(colour) &&
    ((colour.by === "class" && typeof colour.class === "number") ||
      (colour.by === "field" &&
        typeof colour.field === "string" &&
        PALETTE_NAMES.includes(colour.palette) &&
        (colour.range === "auto" || isRange(colour.range))));
  const sized =
    !("size" in value) ||
    (isRecord(value.size) &&
      typeof value.size.field === "string" &&
      (value.size.range === "auto" || isRange(value.size.range)));
  const headed =
    !("heading" in value) ||
    (Array.isArray(value.heading) && value.heading.every((field) => typeof field === "string"));

  return coloured && sized && headed;
}

function isLayerInfo(value: unknown): value is LayerInfo {
  return (
    isRecord(value) &&
    typeof value.label === "string" &&
    PALETTE_NAMES.includes(value.palette) &&
    (value.range === "auto" || isRange(value.range))
  );
}

/**
 * Checks a message from the worker.
 * @param data - The `data` of a message event.
 * @returns The response.
 * @throws TypeError when the data is not a response.
 */
export function parseResponse(data: unknown): WorkerResponse {
  if (isRecord(data)) {
    switch (data.type) {
      case "ready":
        if (
          Array.isArray(data.layers) &&
          data.layers.every(isLayerInfo) &&
          isNumberList(data.axisSizes) &&
          Array.isArray(data.agentLayers) &&
          data.agentLayers.every(isAgentLayer)
        ) {
          return {
            agentLayers: data.agentLayers,
            axisSizes: data.axisSizes,
            layers: data.layers,
            type: "ready",
          };
        }
        break;
      case "frame":
        if (
          typeof data.tick === "number" &&
          typeof data.playing === "boolean" &&
          isView(data.view) &&
          typeof data.width === "number" &&
          typeof data.height === "number" &&
          data.values instanceof Float32Array &&
          isMetrics(data.metrics) &&
          data.ticks instanceof Float64Array &&
          isSeries(data.series) &&
          typeof data.digest === "string" &&
          Array.isArray(data.agents) &&
          data.agents.every(isLayerMarks)
        ) {
          return {
            agents: data.agents,
            digest: data.digest,
            height: data.height,
            metrics: data.metrics,
            playing: data.playing,
            series: data.series,
            tick: data.tick,
            ticks: data.ticks,
            type: "frame",
            values: data.values,
            view: data.view,
            width: data.width,
          };
        }
        break;
      case "error":
        if (typeof data.message === "string") {
          return { message: data.message, type: "error" };
        }
        break;
      default:
        break;
    }
  }
  throw new TypeError("the message is not a response from the worker");
}
