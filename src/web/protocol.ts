import type {
  AgentLayerSpec,
  LayerSpec,
  ModelCallback,
  OrbitalFrame,
  PaletteName,
  ParameterValue,
  SegmentFrame,
  SpaceKind,
} from "@mearman/motes-wasm";
import type { AgentMarks } from "./agents.ts";
import type { StrokeMarks } from "./strokes.ts";
import type { CutawayMode, ViewMode, WorldView } from "./volume.ts";

/**
 * How the system is shown: which layer, and the slice of a lattice of more than two dimensions or topopolis segment.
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
  /** The three-dimensional view, or `undefined` (or absent) for the slice. */
  readonly world?: WorldView | undefined;
  /** Optional viewed topopolis segment index. */
  readonly segment?: number | undefined;
  /** Optional cutaway mode when drawing a topopolis segment. */
  readonly cutaway?: CutawayMode | undefined;
}

/** Builds a model and puts it at a tick; every later message refers to this system. */
export interface InitRequest {
  readonly type: "init";
  /** The identifier of a model of the registry. */
  readonly model: string;
  /** The program whose `build` makes the world in place of the registry's model, the TypeScript a document prints or a model written as code in the runner's language, or `undefined` (or absent) to run the registry's. */
  readonly source?: string | undefined;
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

/** Asks what is at an entry of the frame's layout: a pixel of a slice, a position of a box, a cell of a globe. */
export interface InspectRequest {
  readonly type: "inspect";
  /** The entry, in the frame's layout order. */
  readonly entry: number;
}

/** Asks for the digest of the system's world at a tick, which leaves the system at its own tick and a run playing. It waits for a build that was asked for before it. */
export interface DigestRequest {
  readonly type: "digest";
  /** A number the page knows the answer by. */
  readonly key: number;
  readonly tick: number;
}

/** Asks what a rule computes for the motes in the cell inspected last, in the tick after the system's own, which leaves the system at its own tick and a run playing. It waits for a build that was asked for before it. */
export interface TraceRequest {
  readonly type: "trace";
  /** A number the page knows the answer by. */
  readonly key: number;
  /** The program of the system's model with the rule's steps recorded, which builds the world the tick is computed in. */
  readonly program: string;
}

/**
 * What the page asks of the worker.
 */
export type WorkerRequest =
  | BackRequest
  | DigestRequest
  | InitRequest
  | InspectRequest
  | PauseRequest
  | PlayRequest
  | SeekRequest
  | StepRequest
  | TraceRequest
  | ViewRequest;

/** A request as the page posts it: numbered, so the worker's `AnsweredResponse` says which request it has finished with. */
export type SentRequest = WorkerRequest & {
  /** The request's number, which no other request of the page has, whichever worker it goes to. */
  readonly id: number;
};

/** What a renderer needs to know about a layer, as plain data: a cell layer of the model, or the bare cells of a tier that has none. */
export interface LayerInfo {
  /** Present for the bare cells of a tier no cell layer is drawn on, which are drawn under its agents and strokes: every value of its picture is `NaN`, so its palette and range colour nothing. */
  readonly bare?: true | undefined;
  /** The layer drawn beneath this one in a picture or on a globe, as terrain is beneath water; absent for a layer drawn alone. */
  readonly ground?: Pick<LayerSpec, "label" | "palette" | "range"> | undefined;
  readonly label: string;
  readonly palette: PaletteName;
  readonly range: LayerSpec["range"];
  /** The index, in the system's spaces, of the space the layer is drawn on. */
  readonly space: number;
}

/** What a page knows of the topopolis ring a model is drawn as. */
export interface TopopolisInfo {
  readonly segments: number;
  readonly dockSegments: readonly number[];
  /** The segment simulated in more detail than the rest, absent when every segment is simulated alike. */
  readonly focusSegment?: number;
  /** The parameter that chooses the focus segment, absent when none does. */
  readonly focusParameter?: string;
}

/** A space layers are drawn on: what a page needs to fit a view to it and draw it. */
export interface DrawnSpace {
  /** The number of cells along each lattice axis, or an empty list for a space that is not a lattice. */
  readonly axisSizes: readonly number[];
  /** What the space is, with its sizes. */
  readonly space: SpaceKind;
  /** The name of the tier drawn on it, or `undefined` for a model of one world and for a registered model. */
  readonly tier?: string | undefined;
  /** The modes the space can be drawn in, the preferred first. */
  readonly modes: readonly ViewMode[];
  /** The triangles of a geodesic sphere's cells for the globe, or `undefined` for any other space. Its typed arrays are transferred. */
  readonly globe: GlobeMesh | undefined;
  /** What a page knows of the ring, for a topopolis, or `undefined` for any other space. */
  readonly topopolis?: TopopolisInfo | undefined;
  /** For a star system, the first layer on offer of the ring it lies around, whose segments its orbital view opens; `undefined` where none is, and for any other space. */
  readonly ringLayer?: number | undefined;
}

/** The system is built: what can be shown of it. */
export interface ReadyResponse {
  readonly type: "ready";
  /** The layers on offer, first the default: the model's cell layers in its order, then the bare cells of each tier with agent layers and no cell layer. A system that declares neither offers the bare cells of its primary tier, so there is always one. */
  readonly layers: readonly LayerInfo[];
  /** The spaces the layers are drawn on, one for each tier that is drawn. */
  readonly spaces: readonly DrawnSpace[];
  /** The layers of free motes drawn over the cells, in drawing order. */
  readonly agentLayers: readonly AgentLayerSpec[];
}

/** A geodesic sphere as the globe draws it. */
export interface GlobeMesh {
  /** Three coordinates per vertex, three vertices per triangle: each cell's polygon as a fan from its centre. */
  readonly positions: Float32Array;
  /** The cell of each vertex. */
  readonly cells: Uint32Array;
  /** Every cell's centre, three coordinates each, for picking. */
  readonly centres: Float64Array;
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
  /** What the frame's values are laid out as: a picture of `width` by `height` for `slice`, a box of `width` by `height` by `depth` (x fastest) for the volume modes, every cell in order (`width` cells) for `globe`, or an orbital/topopolis frame. */
  readonly mode: ViewMode;
  /** The box's cells in depth; 1 for a picture or a globe. */
  readonly depth: number;
  /** The picture's width in pixels. */
  readonly width: number;
  /** The picture's height in pixels. */
  readonly height: number;
  /** One value per pixel, row by row from the top. */
  readonly values: Float32Array;
  /** The values of the layer beneath (`LayerInfo.ground`), laid out as `values`; absent for a layer drawn alone and for a mode that draws none beneath. */
  readonly ground?: Float32Array | undefined;
  /** The marks of every drawn agent layer, in drawing order. */
  readonly agents: readonly AgentLayerMarks[];
  /** The world's drawing on the view, under the marks; its typed arrays are transferred, not copied. */
  readonly strokes: StrokeMarks;
  /** The metrics at this tick. */
  readonly metrics: Readonly<Record<string, number>>;
  /** The sampled ticks of the metrics history. */
  readonly ticks: Float64Array;
  /** Each metric at the sampled ticks. */
  readonly series: Readonly<Record<string, Float64Array>>;
  /** The 64-bit FNV-1a digest of the world's snapshot at this tick, as 16 hexadecimal digits: equal digests in two engines show the same world. */
  readonly digest: string;
  /** Pure Tier 0 orbital frame projection for multi-scale orbital views. */
  readonly orbital?: OrbitalFrame | undefined;
  /** Pure Tier 1/2 topopolis segment frame projection for topopolis and slice fallback views. */
  readonly segmentFrame?: SegmentFrame | undefined;
}

/** One layer's value at an inspected cell. */
export interface InspectedValue {
  /** The layer's label. */
  readonly label: string;
  /** The kind the layer reads: `cell` for the cells themselves, else a free kind whose motes the cell may hold none of. */
  readonly kind: string;
  /** The value there, or `undefined` for a cell that holds no mote of a free kind, which has nothing to read. */
  readonly value: number | undefined;
}

/** What is at an entry of the frame's layout. */
export interface InspectionResponse {
  readonly type: "inspection";
  /** The entry asked about. */
  readonly entry: number;
  /** The cell there. */
  readonly cell: number;
  /** The cell's centre in the space's embedding: its lattice coordinates, or its point of the unit sphere. */
  readonly centre: readonly number[];
  /** The index, in the system's spaces, of the space the cell is of. */
  readonly space: number;
  /** The value at the cell of every cell layer drawn on its space, in the model's layer order. */
  readonly values: readonly InspectedValue[];
}

/** Something failed; the worker has stopped running the system. */
export interface ErrorResponse {
  readonly type: "error";
  readonly message: string;
  /** The rule, setup or other function of the model that threw the error; absent for an error none did. */
  readonly callback?: ModelCallback | undefined;
  /** Where in the program the system was built from (`InitRequest.source`) the error was thrown, as a UTF-16 offset; absent when the engine's stack does not say, and for a model of the registry. */
  readonly offset?: number | undefined;
  /** The last tick the run computed whole, for an error thrown on the way to the next; absent for a system that did not build and for an error of no tick. */
  readonly tick?: number | undefined;
}

/** The digest of the system's world at a tick. */
export interface DigestResponse {
  readonly type: "digest";
  /** The key of the request. */
  readonly key: number;
  /** The 64-bit FNV-1a digest of the world's snapshot at the tick, as a frame's, or `undefined` when no system is built. */
  readonly digest: string | undefined;
}

/** One step of a traced rule: a statement it came to, or an expression it computed. */
export interface TracedStep {
  /** The number the traced program gives the statement or expression. */
  readonly probe: number;
  /** What the expression gave, as text; absent for a statement. */
  readonly value?: string | undefined;
}

/** A traced rule's visit to one mote. */
export interface TracedVisit {
  /** The mote's kind. */
  readonly kind: string;
  /** The mote's slot. */
  readonly slot: number;
  /** What the rule did, in order. */
  readonly steps: readonly TracedStep[];
}

/** The mote a traced rule failed on. */
export interface FailedMote {
  /** The mote's kind. */
  readonly kind: string;
  /** The mote's slot. */
  readonly slot: number;
  /** The cell the picture shows it in, with the picture's entry of that cell, which `InspectRequest` picks it by; absent for a mote the picture does not show. */
  readonly shown?: { readonly cell: number; readonly entry: number } | undefined;
}

/** What tracing a rule for one tick found: its visits, or why the tick could not be traced. */
export type Trace =
  | {
      readonly outcome: "traced";
      /** The tick the step started from. */
      readonly tick: number;
      /** How many motes the rule visited, wherever they were. */
      readonly visited: number;
      /** The visits to the motes in the cell, in the order the rule made them. */
      readonly visits: readonly TracedVisit[];
      /** How many further steps of those visits were left out of the answer. */
      readonly omitted: number;
      /** What the tick threw, for one that did not finish; an error of another part of the model than the rule traced names the part. */
      readonly failure?: string | undefined;
      /** The mote the rule was at when the tick threw, or absent when it was at none, as when another rule failed. */
      readonly failedAt?: FailedMote | undefined;
    }
  | { readonly outcome: "refused"; readonly reason: string };

/** What a rule did in the cell inspected. */
export interface TraceResponse {
  readonly type: "trace";
  /** The key of the request. */
  readonly key: number;
  readonly trace: Trace;
}

/** A move to a tick (a build's or a seek's) has not reached it yet: the worker has computed up to `tick` and goes on, and a pause stops it there. A move that ends at once sends none; the frame that ends a longer one follows the last of these. */
export interface SeekingResponse {
  readonly type: "seeking";
  /** The last tick computed. */
  readonly tick: number;
  /** The tick being moved to. */
  readonly target: number;
}

/** The worker has finished with a request: everything it says to that request came before, except the later frames of a run the request set playing. Every request is answered with exactly one, a request that draws nothing and a build a later one replaced included, so a page knows which of its requests the worker still holds; no other response says which request it belongs to. */
export interface AnsweredResponse {
  readonly type: "answered";
  /** The number of the request (`SentRequest`). */
  readonly id: number;
}

/**
 * What the worker tells the page.
 */
export type WorkerResponse =
  | AnsweredResponse
  | DigestResponse
  | ErrorResponse
  | FrameResponse
  | InspectionResponse
  | ReadyResponse
  | SeekingResponse
  | TraceResponse;

function uniqueArrayBuffers(candidates: readonly ArrayBufferLike[]): ArrayBuffer[] {
  const seen = new Set<ArrayBuffer>();
  for (const buffer of candidates) {
    if (buffer instanceof ArrayBuffer) {
      seen.add(buffer);
    }
  }

  return [...seen];
}

/**
 * The typed-array buffers of a response, to pass as the transfer list of `postMessage` so they move instead of being copied.
 * @param response - A response.
 * @returns The buffers.
 */
export function transferablesOf(response: WorkerResponse): ArrayBuffer[] {
  if (response.type === "ready") {
    return uniqueArrayBuffers(
      response.spaces.flatMap(({ globe }) =>
        globe === undefined
          ? []
          : [globe.positions.buffer, globe.cells.buffer, globe.centres.buffer],
      ),
    );
  }
  if (response.type !== "frame") {
    return [];
  }
  const buffers: ArrayBufferLike[] = [response.values.buffer, response.ticks.buffer];
  if (response.ground !== undefined) {
    buffers.push(response.ground.buffer);
  }
  for (const { marks } of response.agents) {
    buffers.push(
      marks.x.buffer,
      marks.y.buffer,
      marks.colour.buffer,
      marks.size.buffer,
      marks.dx.buffer,
      marks.dy.buffer,
      marks.z.buffer,
      marks.dz.buffer,
    );
  }
  const { strokes } = response;
  buffers.push(
    strokes.x0.buffer,
    strokes.y0.buffer,
    strokes.z0.buffer,
    strokes.x1.buffer,
    strokes.y1.buffer,
    strokes.z1.buffer,
    strokes.colour.buffer,
    strokes.width.buffer,
  );
  for (const values of Object.values(response.series)) {
    buffers.push(values.buffer);
  }

  return uniqueArrayBuffers(buffers);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumberList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "number");
}

const VIEW_MODE_NAMES: readonly unknown[] = [
  "globe",
  "orbital",
  "slice",
  "topopolis",
  "volume3d",
  "volume4d",
];
const VOLUME_AXES = 3;

function isViewMode(value: unknown): value is ViewMode {
  return VIEW_MODE_NAMES.includes(value);
}

function isTriple(value: unknown): value is [number, number, number] {
  return isNumberList(value) && value.length === VOLUME_AXES;
}

function isWorldView(value: unknown): value is WorldView {
  if (!isRecord(value) || !isViewMode(value.mode) || !isTriple(value.axes)) {
    return false;
  }
  const { camera, clip } = value;
  const clipped =
    clip === undefined ||
    (isRecord(clip) && typeof clip.axis === "number" && typeof clip.position === "number");

  return (
    clipped &&
    isRecord(camera) &&
    typeof camera.yaw === "number" &&
    typeof camera.pitch === "number" &&
    typeof camera.distance === "number" &&
    isTriple(camera.target)
  );
}

function isCutaway(value: unknown): value is CutawayMode {
  return value === "exterior" || value === "cutaway" || value === "interior";
}

function isView(value: unknown): value is ViewSelection {
  return (
    isRecord(value) &&
    typeof value.layer === "number" &&
    isNumberList(value.axes) &&
    value.axes.length === 2 &&
    isNumberList(value.fixed) &&
    typeof value.cells === "boolean" &&
    isNumberList(value.hiddenAgents) &&
    (value.world === undefined || isWorldView(value.world)) &&
    (value.segment === undefined || typeof value.segment === "number") &&
    (value.cutaway === undefined || isCutaway(value.cutaway))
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
          (data.source === undefined || typeof data.source === "string") &&
          isValues(data.values) &&
          typeof data.seed === "number" &&
          typeof data.tick === "number" &&
          isView(data.view)
        ) {
          return {
            model: data.model,
            ...(typeof data.source === "string" ? { source: data.source } : {}),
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
      case "digest":
        if (typeof data.key === "number" && typeof data.tick === "number") {
          return { key: data.key, tick: data.tick, type: "digest" };
        }
        break;
      case "trace":
        if (typeof data.key === "number" && typeof data.program === "string") {
          return { key: data.key, program: data.program, type: "trace" };
        }
        break;
      case "inspect":
        if (typeof data.entry === "number") {
          return { entry: data.entry, type: "inspect" };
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
    value.z instanceof Float32Array &&
    value.dz instanceof Float32Array &&
    typeof value.total === "number"
  );
}

function isStrokeMarks(value: unknown): value is StrokeMarks {
  return (
    isRecord(value) &&
    value.x0 instanceof Float32Array &&
    value.y0 instanceof Float32Array &&
    value.z0 instanceof Float32Array &&
    value.x1 instanceof Float32Array &&
    value.y1 instanceof Float32Array &&
    value.z1 instanceof Float32Array &&
    value.colour instanceof Uint32Array &&
    value.width instanceof Float32Array &&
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

function isGlobeMesh(value: unknown): value is GlobeMesh {
  return (
    isRecord(value) &&
    value.positions instanceof Float32Array &&
    value.cells instanceof Uint32Array &&
    value.centres instanceof Float64Array
  );
}

function isTopopolisInfo(value: unknown): value is TopopolisInfo {
  return (
    isRecord(value) &&
    typeof value.segments === "number" &&
    (value.focusSegment === undefined || typeof value.focusSegment === "number") &&
    (value.focusParameter === undefined || typeof value.focusParameter === "string") &&
    isNumberList(value.dockSegments)
  );
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

function isFlag(value: unknown): value is boolean {
  return typeof value === "boolean";
}

/** The check of each field of each kind of space. Keyed by the union's own kinds and fields, so a kind or a field added to it fails to compile until it is checked here. */
const SPACE_FIELDS: {
  readonly [Kind in SpaceKind["kind"]]: Readonly<
    Record<
      Exclude<keyof Extract<SpaceKind, { readonly kind: Kind }>, "kind">,
      (value: unknown) => boolean
    >
  >;
} = {
  continuous: {
    axes: (value) =>
      Array.isArray(value) &&
      value.every((axis) => isRecord(axis) && isNumber(axis.extent) && isFlag(axis.wrap)),
    bin: isNumber,
  },
  cubic: {
    axes: (value) =>
      Array.isArray(value) &&
      value.every((axis) => isRecord(axis) && isNumber(axis.size) && isFlag(axis.wrap)),
  },
  geodesic: { frequency: isNumber },
  hex: { columns: isNumber, rows: isNumber, wrap_q: isFlag, wrap_r: isFlag },
  network: { node_count: isNumber },
  orbitalSystem: {
    bodyCount: isNumber,
    dockCount: isNumber,
    starName: isText,
    topopolisSectors: isNumber,
  },
  topopolis: {
    axialCells: isNumber,
    braidRadiusAu: isNumber,
    circumferentialCells: isNumber,
    orbitRadiusAu: isNumber,
    radialShells: isNumber,
    segmentLengthMiles: isNumber,
    segments: isNumber,
    strands: isNumber,
    tubeRadiusMiles: isNumber,
    twists: isNumber,
  },
};

function isSpaceKindName(value: unknown): value is SpaceKind["kind"] {
  return typeof value === "string" && Object.hasOwn(SPACE_FIELDS, value);
}

function isSpaceKind(value: unknown): value is SpaceKind {
  return (
    isRecord(value) &&
    isSpaceKindName(value.kind) &&
    Object.entries(SPACE_FIELDS[value.kind]).every(([field, holds]) => holds(value[field]))
  );
}

function isOrbitalFrame(value: unknown): value is OrbitalFrame {
  return (
    isRecord(value) &&
    typeof value.tick === "number" &&
    Array.isArray(value.bodies) &&
    Array.isArray(value.knotCenterline) &&
    isNumberList(value.activeSegments) &&
    isNumberList(value.dockSegments) &&
    Array.isArray(value.lightSignals) &&
    Array.isArray(value.agents)
  );
}

function isSegmentFrame(value: unknown): value is SegmentFrame {
  return (
    isRecord(value) &&
    typeof value.tick === "number" &&
    typeof value.segment === "number" &&
    typeof value.axialCells === "number" &&
    typeof value.circCells === "number" &&
    typeof value.radialShells === "number" &&
    isNumberList(value.values) &&
    Array.isArray(value.agents) &&
    typeof value.isFocused === "boolean"
  );
}

function isColoured(value: unknown): value is Pick<LayerSpec, "label" | "palette" | "range"> {
  return (
    isRecord(value) &&
    typeof value.label === "string" &&
    PALETTE_NAMES.includes(value.palette) &&
    (value.range === "auto" || isRange(value.range))
  );
}

function isLayerInfo(value: unknown): value is LayerInfo {
  return (
    isRecord(value) &&
    (value.bare === undefined || value.bare === true) &&
    (value.ground === undefined || isColoured(value.ground)) &&
    isColoured(value) &&
    "space" in value &&
    typeof value.space === "number"
  );
}

function isDrawnSpace(value: unknown): value is DrawnSpace {
  return (
    isRecord(value) &&
    isNumberList(value.axisSizes) &&
    isSpaceKind(value.space) &&
    Array.isArray(value.modes) &&
    value.modes.every(isViewMode) &&
    (value.globe === undefined || isGlobeMesh(value.globe)) &&
    (value.topopolis === undefined || isTopopolisInfo(value.topopolis)) &&
    (value.tier === undefined || typeof value.tier === "string") &&
    (value.ringLayer === undefined || typeof value.ringLayer === "number")
  );
}

function isTracedStep(value: unknown): value is TracedStep {
  return (
    isRecord(value) &&
    typeof value.probe === "number" &&
    (value.value === undefined || typeof value.value === "string")
  );
}

function isTracedVisit(value: unknown): value is TracedVisit {
  return (
    isRecord(value) &&
    typeof value.kind === "string" &&
    typeof value.slot === "number" &&
    Array.isArray(value.steps) &&
    value.steps.every(isTracedStep)
  );
}

function isFailedMote(value: unknown): value is FailedMote {
  return (
    isRecord(value) &&
    typeof value.kind === "string" &&
    typeof value.slot === "number" &&
    (value.shown === undefined ||
      (isRecord(value.shown) &&
        typeof value.shown.cell === "number" &&
        typeof value.shown.entry === "number"))
  );
}

function isTrace(value: unknown): value is Trace {
  if (!isRecord(value)) {
    return false;
  }
  if (value.outcome === "refused") {
    return typeof value.reason === "string";
  }

  return (
    value.outcome === "traced" &&
    typeof value.tick === "number" &&
    typeof value.visited === "number" &&
    typeof value.omitted === "number" &&
    (value.failure === undefined || typeof value.failure === "string") &&
    (value.failedAt === undefined || isFailedMote(value.failedAt)) &&
    Array.isArray(value.visits) &&
    value.visits.every(isTracedVisit)
  );
}

/**
 * Reads the callback an error response names.
 * @param data - What the response holds.
 * @returns The callback.
 * @throws TypeError for anything else.
 */
function parseCallback(data: unknown): ModelCallback {
  if (isRecord(data)) {
    const { kind, label, name, role, tier } = data;
    if (tier === undefined || typeof tier === "string") {
      if (role === "setup" || role === "space") {
        return { role, tier };
      }
      if (role === "rule" && typeof name === "string") {
        return { name, role, tier };
      }
    }
    if (role === "layer" && typeof label === "string") {
      return { label, role };
    }
    if (
      (role === "constant" || role === "coupling" || role === "metric") &&
      typeof name === "string"
    ) {
      return { name, role };
    }
    if (role === "field" && typeof name === "string" && typeof kind === "string") {
      return { kind, name, role };
    }
  }
  throw new TypeError("the error names no callback of a model");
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
          Array.isArray(data.agentLayers) &&
          data.agentLayers.every(isAgentLayer) &&
          Array.isArray(data.spaces) &&
          data.spaces.every(isDrawnSpace)
        ) {
          return {
            agentLayers: data.agentLayers,
            layers: data.layers,
            spaces: data.spaces,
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
          typeof data.depth === "number" &&
          isViewMode(data.mode) &&
          data.values instanceof Float32Array &&
          (data.ground === undefined || data.ground instanceof Float32Array) &&
          isMetrics(data.metrics) &&
          data.ticks instanceof Float64Array &&
          isSeries(data.series) &&
          typeof data.digest === "string" &&
          Array.isArray(data.agents) &&
          data.agents.every(isLayerMarks) &&
          isStrokeMarks(data.strokes) &&
          (data.orbital === undefined || isOrbitalFrame(data.orbital)) &&
          (data.segmentFrame === undefined || isSegmentFrame(data.segmentFrame))
        ) {
          return {
            agents: data.agents,
            depth: data.depth,
            digest: data.digest,
            ...(data.ground === undefined ? {} : { ground: data.ground }),
            height: data.height,
            metrics: data.metrics,
            mode: data.mode,
            ...(data.orbital === undefined ? {} : { orbital: data.orbital }),
            playing: data.playing,
            ...(data.segmentFrame === undefined ? {} : { segmentFrame: data.segmentFrame }),
            series: data.series,
            strokes: data.strokes,
            tick: data.tick,
            ticks: data.ticks,
            type: "frame",
            values: data.values,
            view: data.view,
            width: data.width,
          };
        }
        break;
      case "inspection":
        if (
          typeof data.entry === "number" &&
          typeof data.cell === "number" &&
          isNumberList(data.centre) &&
          typeof data.space === "number" &&
          Array.isArray(data.values) &&
          data.values.every(
            (item) =>
              isRecord(item) &&
              typeof item.label === "string" &&
              typeof item.kind === "string" &&
              (item.value === undefined || typeof item.value === "number"),
          )
        ) {
          return {
            cell: data.cell,
            centre: data.centre,
            entry: data.entry,
            space: data.space,
            type: "inspection",
            values: data.values,
          };
        }
        break;
      case "digest":
        if (
          typeof data.key === "number" &&
          (data.digest === undefined || typeof data.digest === "string")
        ) {
          return { digest: data.digest, key: data.key, type: "digest" };
        }
        break;
      case "trace":
        if (typeof data.key === "number" && isTrace(data.trace)) {
          return { key: data.key, trace: data.trace, type: "trace" };
        }
        break;
      case "seeking":
        if (typeof data.tick === "number" && typeof data.target === "number") {
          return { target: data.target, tick: data.tick, type: "seeking" };
        }
        break;
      case "answered":
        if (typeof data.id === "number") {
          return { id: data.id, type: "answered" };
        }
        break;
      case "error":
        if (typeof data.message === "string") {
          return {
            message: data.message,
            type: "error",
            ...(data.callback === undefined ? {} : { callback: parseCallback(data.callback) }),
            ...(typeof data.offset === "number" ? { offset: data.offset } : {}),
            ...(typeof data.tick === "number" ? { tick: data.tick } : {}),
          };
        }
        break;
      default:
        break;
    }
  }
  throw new TypeError("the message is not a response from the worker");
}
