import { createGeodesicSphere, createModelWorld } from "@mearman/motes-wasm";
import { loadPrintedModel } from "./runtime/printed-model.ts";
import type { BuildWorld } from "./runtime/printed-model.ts";
import { failureOf } from "./runtime/stage-failure.ts";
import { NOTHING_INSPECTED, traceStep } from "./runtime/trace-step.ts";
import { travelThrough } from "./runtime/world-travel.ts";
import { describedLayer, groundOf, pictureAt, picturesOf } from "./pictures.ts";
import type { Drawn, Picture, Pictures } from "./pictures.ts";
import type {
  AgentLayerSpec,
  LayerSpec,
  ModelWorld,
  SegmentFrame,
  ShownCell,
  SpaceDescription,
  SpaceView,
} from "@mearman/motes-wasm";
import {
  agentGlobeProjection,
  agentProjection,
  agentVolumeProjection,
  categoricalClassCount,
  cellMesh,
  cellOrderLayout,
  cellPlace,
  cellPolygons,
  fitLayer,
  fnv1a64,
  frequencyOf,
  normaliseView,
  normaliseWorldView,
  paletteColour,
  projectAgents,
  projectOrbitalAgents,
  projectSegmentStrokes,
  projectStrokes,
  projectTopopolisAgents,
  readSlice,
  sampleHistory,
  sliceLayout,
  topopolisCellCoords,
  viewModes,
  volumeLayout,
} from "@mearman/motes/web";
import type {
  AgentLayerMarks,
  AgentMarks,
  StrokeMarks,
  AgentProjection,
  DrawnSpace,
  GlobeMesh,
  InspectedValue,
  SliceLayout,
  TimeTravel,
  TopopolisInfo,
  Trace,
  ViewMode,
  ViewSelection,
  WorkerRequest,
  WorkerResponse,
} from "@mearman/motes/web";

/** The points a frame's metric series is sampled to, which bounds the cost of drawing the plot however long the run is. */
const PLOT_POINTS = 240;
const MILLISECONDS_PER_SECOND = 1000;
/** The most frames drawn per second while playing; faster speeds compute several ticks per frame instead. */
const MAX_FRAMES_PER_SECOND = 60;
const HALF = 0.5;
/** The milliseconds of ticks a move to another tick computes before it says how far it has got and yields, so the page shows the progress of a long one and a pause stops it. It bounds how long a pause waits and decides no state: every tick is computed the same way however the move is cut. */
const SEEK_SLICE_MS = 100;
/** The requests that compute ticks, whose failure is a tick's. */
const TICKS: ReadonlySet<WorkerRequest["type"]> = new Set(["back", "seek", "step"]);
const XYZ = 3;
const BITS_PER_BYTE = 8;
const RED_SHIFT = BITS_PER_BYTE * 2;
const INSPECT_COORD_PARTS = 4;
/** The kind of a layer that reads the cells themselves. */
const CELL_KIND = "cell";

/** Loads a program the stage runs in place of a registered model and gives the function that builds its world. */
export type LoadBuild = (source: string) => BuildWorld | Promise<BuildWorld>;

/** Where an error the runner answers with was thrown. */
interface ThrownAt {
  /** The program that threw it; the one whose world is on the stage unless given. */
  readonly source?: string | undefined;
  /** The last tick the run computed whole, when it threw on the way to another. */
  readonly tick?: number | undefined;
}

interface Running extends Pictures {
  readonly run: TimeTravel;
  /** The program that built the world, or undefined for a registered model. */
  readonly source: string | undefined;
}

/** What a frame's values are laid out as, and how free motes land on it. */
interface Drawing {
  readonly layout: SliceLayout;
  readonly projection: AgentProjection;
  readonly mode: ViewMode;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

/**
 * What the page is told of the tiers that are drawn.
 * @param state - The system.
 * @returns One description a tier, in the order of the system's spaces.
 */
function describedSpaces(state: Readonly<Running>): readonly DrawnSpace[] {
  const { pictures, spaces, world } = state;

  return spaces.map(({ ring, shape, space, topopolis, view }): DrawnSpace => {
    const modes = viewModes(shape);
    // A star system's orbital view shows the ring it lies around, whose segments are drawn with a picture of the ring.
    const ringLayer =
      space.spaceKind.kind === "orbitalSystem"
        ? pictures.findIndex(({ drawn }) => drawn.view === ring)
        : -1;

    return {
      axisSizes: shape.axisSizes,
      globe: modes.includes("globe") ? globeMesh(view, space) : undefined,
      modes,
      ...(ringLayer < 0 ? {} : { ringLayer }),
      space: space.spaceKind,
      tier: world.tierViews().find((one) => one === view)?.name,
      ...(topopolis === undefined ? {} : { topopolis }),
    };
  });
}

/**
 * The value of each pixel of a picture.
 * @param world - The model's world.
 * @param layout - The cell each pixel shows.
 * @param layer - The cell layer, or `undefined` for bare cells.
 * @returns The layer's values, or `NaN` throughout for bare cells, which the palettes draw as background.
 */
function pictureValues(
  world: ModelWorld,
  layout: SliceLayout,
  layer: LayerSpec | undefined,
): Float32Array {
  return layer === undefined
    ? new Float32Array(layout.cells.length).fill(Number.NaN)
    : Float32Array.from(readSlice(world, layout, layer).values);
}

/**
 * A layer's value at an inspected cell. A free kind has a value only where a mote of it stands, and a layer of a ring's window only in the segments it simulates or says something of, so the engine's NaN elsewhere is the absence of a value; a layer of the cells themselves has a value at every simulated cell, so a non-finite one there is a defect of the model and stops the run instead of reaching a panel.
 * @param layer - The layer.
 * @param value - What the engine read at the cell.
 * @param simulated - Whether the cell is simulated, as every cell is but those of a ring's segments outside its window.
 * @returns The layer's label and kind with the value, or none for an empty cell.
 * @throws RangeError for a non-finite value of a layer of the cells at a simulated one.
 */
function inspectedValue(layer: LayerSpec, value: number, simulated: boolean): InspectedValue {
  if (Number.isFinite(value)) {
    return { kind: layer.kind, label: layer.label, value };
  }
  if (simulated && layer.kind === CELL_KIND) {
    throw new RangeError(`the ${layer.label} layer reads ${String(value)} at an inspected cell`);
  }

  return { kind: layer.kind, label: layer.label, value: undefined };
}

function clampSegment(segment: number, segments: number): number {
  return Math.min(Math.max(0, segments - 1), Math.max(0, Math.trunc(segment)));
}

function fieldRange(
  values: readonly number[],
  declared: readonly [number, number] | "auto",
): readonly [number, number] {
  if (declared !== "auto") {
    return declared;
  }
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (Number.isFinite(value)) {
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  }

  return Number.isFinite(low) && Number.isFinite(high) ? [low, high] : [0, 1];
}

function packRgb(rgb: readonly [number, number, number]): number {
  return (rgb[0] << RED_SHIFT) | (rgb[1] << BITS_PER_BYTE) | rgb[2];
}

function projectSliceTopopolisAgents(
  segmentFrame: SegmentFrame,
  agentLayers: readonly AgentLayerSpec[],
  hiddenAgents: readonly number[],
): readonly AgentLayerMarks[] {
  const classes = categoricalClassCount();
  const projected: AgentLayerMarks[] = [];

  for (const [specIndex, data] of segmentFrame.agents.entries()) {
    const spec = agentLayers[specIndex];
    if (spec === undefined || hiddenAgents.includes(specIndex)) {
      continue;
    }
    const [low, high] =
      spec.colour.by === "field" ? fieldRange(data.colour, spec.colour.range) : [0, 1];
    const colourSpan = high - low;
    const [sizeLow, sizeHigh] =
      spec.size === undefined ? [0, 1] : fieldRange(data.size, spec.size.range);
    const sizeSpan = sizeHigh - sizeLow;
    const xs = new Float32Array(data.slots.length);
    const ys = new Float32Array(data.slots.length);
    const colours = new Uint32Array(data.slots.length);
    const sizes = new Float32Array(spec.size === undefined ? 0 : data.slots.length);

    for (let slot = 0; slot < data.slots.length; slot++) {
      const base = slot * XYZ;
      const rawAxial = data.positions[base] ?? 0;
      const rawCirc = data.positions[base + 1] ?? 0;
      xs[slot] = cellPlace(rawCirc, segmentFrame.circCells);
      ys[slot] = cellPlace(rawAxial, segmentFrame.axialCells);
      if (spec.colour.by === "class") {
        colours[slot] = packRgb(
          paletteColour("categorical", ((spec.colour.class % classes) + HALF) / classes),
        );
      } else {
        const value = data.colour[slot] ?? low;
        const unit = colourSpan <= 0 ? HALF : Math.min(1, Math.max(0, (value - low) / colourSpan));
        colours[slot] = packRgb(paletteColour(spec.colour.palette, unit));
      }
      if (spec.size !== undefined) {
        const rawSize = data.size[slot] ?? sizeLow;
        sizes[slot] =
          sizeSpan <= 0 ? HALF : Math.min(1, Math.max(0, (rawSize - sizeLow) / sizeSpan));
      }
    }
    const marks: AgentMarks = {
      colour: colours,
      dx: new Float32Array(0),
      dy: new Float32Array(0),
      dz: new Float32Array(0),
      size: sizes,
      total: data.slots.length,
      x: xs,
      y: ys,
      z: new Float32Array(0),
    };
    projected.push({ index: specIndex, marks });
  }

  return projected;
}

/**
 * The triangles of a geodesic sphere's cells, built from the engine's own sphere of the same frequency: its centres must equal the tier's bit for bit, so the polygons are the tier's cells.
 * @param view - The tier.
 * @param space - Its space, a geodesic sphere.
 * @returns The mesh, with the centres for picking.
 * @throws RangeError when the engine's sphere of that frequency is not the tier's space.
 */
function globeMesh(view: SpaceView, space: SpaceDescription): GlobeMesh {
  const sphere = createGeodesicSphere({ frequency: frequencyOf(space.cellCount) });
  const centres: number[] = [];
  for (let cell = 0; cell < sphere.cellCount; cell++) {
    centres.push(...sphere.centreOf(cell));
  }
  const own = Array.from({ length: space.cellCount }, (_unused, cell) =>
    view.centreOf(cell),
  ).flat();
  if (centres.some((value, index) => !Object.is(value, own[index]))) {
    throw new RangeError("the world's sphere is not the engine's geodesic sphere of its size");
  }
  const cells = {
    cellCount: sphere.cellCount,
    centres: Float64Array.from(centres),
    neighbours: (cell: number) => sphere.neighbours(cell),
  };
  const mesh = cellMesh(cells, cellPolygons(cells));

  return {
    cells: mesh.cells,
    centres: cells.centres,
    positions: mesh.positions,
  };
}

/**
 * How a view draws a tier: the slice's picture, a box of three axes, or every cell of a globe.
 * @param drawn - The tier the view's layer is drawn on.
 * @param view - The view.
 * @returns The drawing.
 */
function drawingOf(drawn: Drawn, view: ViewSelection): Drawing {
  const { space, view: tier } = drawn;
  const mode = view.world?.mode ?? "slice";
  if (view.world !== undefined && (mode === "volume3d" || mode === "volume4d")) {
    const { axes } = view.world;
    const layout = volumeLayout(tier, axes, view.fixed);
    const [width, height, depth] = layout.size;

    return {
      depth,
      height,
      layout,
      mode,
      projection: agentVolumeProjection(tier, layout, axes),
      width,
    };
  }
  if (mode === "globe") {
    const layout = cellOrderLayout(space.cellCount);

    return {
      depth: 1,
      height: 1,
      layout,
      mode,
      projection: agentGlobeProjection(tier, layout),
      width: space.cellCount,
    };
  }
  const choice = {
    axes: view.axes,
    fixed: view.fixed,
    ...(view.segment === undefined ? {} : { segment: view.segment }),
  };
  const layout = sliceLayout(tier, choice);

  return {
    depth: 1,
    height: layout.height,
    layout,
    mode: "slice",
    projection: agentProjection(tier, layout, choice),
    width: layout.width,
  };
}

/**
 * The marks of a frame that shows part of a tier's motes, a segment's or a star system's, each counted against every living mote of its layer, as the marks of any other picture are.
 * @param world - The model's world.
 * @param layers - The marks.
 * @returns The marks, counted.
 */
function countedAgents(
  world: ModelWorld,
  layers: readonly AgentLayerMarks[],
): readonly AgentLayerMarks[] {
  return layers.map(({ index, marks }) => ({
    index,
    marks: { ...marks, total: world.agentData(index).slots.length },
  }));
}

/**
 * The strokes of an orbital view or of a view of a topopolis segment in three dimensions: none. An orbital view draws bodies rather than positions of a space, and a segment's curved tube has no lines drawn over it. The segment's unwrapped slice shows them.
 * @returns An empty drawing.
 */
function noStrokes(): StrokeMarks {
  return {
    colour: new Uint32Array(0),
    total: 0,
    width: new Float32Array(0),
    x0: new Float32Array(0),
    x1: new Float32Array(0),
    y0: new Float32Array(0),
    y1: new Float32Array(0),
    z0: new Float32Array(0),
    z1: new Float32Array(0),
  };
}

/**
 * Fits a view to the system it is drawn from. The page fits its view to each system it hears of, but it sends a rebuild with the view of the last build, and may send that view again before it hears of the new one; a parameter such as a model's number of dimensions or size, or an edit of its document, changes the lattice or the layers in between, and a link edited by hand or made for another model may name a view the system has not, so the runner fits every view itself rather than draw the system with axes, coordinates, a layer, a segment or a mode it does not have. The layer is fitted first, since the rest of the view is of the tier the layer is drawn on.
 * @param state - The system.
 * @param view - The view, possibly made for another system.
 * @returns The view, its slice and three-dimensional view fitted to the lattice, segments and modes of its layer's tier.
 */
function fittedTo(state: Running, view: ViewSelection): ViewSelection {
  const { pictures, world } = state;
  const { shape, topopolis } = pictureAt(state, fitLayer(view.layer, pictures.length)).drawn;
  const fitted = normaliseView(view, {
    agentLayers: world.agentLayers.length,
    axisSizes: shape.axisSizes,
    layers: pictures.length,
    segments: topopolis?.segments,
  });
  const box = normaliseWorldView(view.world, shape);

  return box === undefined ? fitted : { ...fitted, world: box };
}

/**
 * The part of the worker that does not depend on the worker: it takes requests, owns the system (a registered model's world in the WebAssembly engine) and says what to draw. The module worker wires it to `postMessage`, and the tests drive it directly.
 * @param emit - Receives each response.
 * @param load - Loads the program a build names, in the language of its worker; TypeScript unless given.
 * @param now - The clock a long move to a tick is cut into slices by, in milliseconds. Unless given it stands still, so every move ends within the request that asks for it; the served worker gives `performance.now`.
 * @returns A function that takes one request, and calls `answered` once the runner has finished with it: after everything the request emits, and after its program has loaded when it is a build. It is called exactly once for every request, one that emits nothing included; a caller that does not wait for the runner leaves it out.
 */
export function createRunner(
  emit: (response: WorkerResponse) => void,
  load: LoadBuild = loadPrintedModel,
  now: () => number = () => 0,
): (request: WorkerRequest, answered?: () => void) => void {
  let current: Running | undefined;
  let view: ViewSelection = { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 };
  let sliced: Drawing | undefined;
  let layoutKey = "";
  let ticksPerSecond = 1;
  /** The move to another tick that has yielded and not yet arrived: ends its wait and settles the promise its request is answered by. */
  let abandonTravel: (() => void) | undefined;
  /** The timer of the playing run's next tick, or of a move's next slice. */
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Whether the run plays: set by a play and cleared by whatever stops it, and what every frame reports, so the frame that answers a play says so before the run's first tick is computed. */
  let playing = false;
  /** The ticks the playing run has computed since it last drew a frame. */
  let undrawn = 0;
  let lastSegmentFrame: SegmentFrame | undefined;
  let lastSegment = 0;
  /** The cell inspected last in the system built, which a trace follows the motes of. */
  let inspected: ShownCell | undefined;

  function running(): Running {
    if (current === undefined) {
      throw new Error("no system has been built yet");
    }

    return current;
  }

  function stop(): void {
    playing = false;
    undrawn = 0;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    // A move that was under way ends where it is, and its request is answered.
    const abandoned = abandonTravel;
    abandonTravel = undefined;
    abandoned?.();
  }

  function frameOrbital(state: Running, drawn: Drawn): void {
    const { run, world } = state;
    const { series, ticks } = sampleHistory(run.history, PLOT_POINTS);
    const orbital = drawn.view.orbitalFrame();
    lastSegmentFrame = undefined;
    const hiddenAgents = [...view.hiddenAgents, ...drawn.absentAgents];
    emit({
      agents:
        orbital === undefined
          ? []
          : countedAgents(world, projectOrbitalAgents(orbital, world.agentLayers, hiddenAgents)),
      depth: 1,
      digest: fnv1a64(world.serialise()),
      height: 0,
      strokes: noStrokes(),
      metrics: world.metrics(),
      mode: "orbital",
      ...(orbital === undefined ? {} : { orbital }),
      playing,
      series,
      tick: run.tick,
      ticks,
      type: "frame",
      values: new Float32Array(0),
      view,
      width: 0,
    });
  }

  function frameTopopolis(
    state: Running,
    { drawn, layer }: Picture,
    topopolis: TopopolisInfo,
  ): void {
    const { run, world } = state;
    const hiddenAgents = [...view.hiddenAgents, ...drawn.absentAgents];
    const viewedSegment = clampSegment(
      view.segment ?? topopolis.focusSegment ?? 0,
      topopolis.segments,
    );
    const cutaway = view.cutaway ?? "cutaway";
    const mode = view.world?.mode ?? "slice";
    const { series, ticks } = sampleHistory(run.history, PLOT_POINTS);
    const digest = fnv1a64(world.serialise());
    const metrics = world.metrics();

    const segmentFrame = drawn.view.segmentFrame(viewedSegment, layer?.field, layer?.kind);
    if (segmentFrame === undefined) {
      throw new RangeError(`no segment frame for segment ${String(viewedSegment)}`);
    }
    lastSegmentFrame = segmentFrame;
    lastSegment = viewedSegment;

    if (mode === "topopolis") {
      emit({
        agents: countedAgents(
          world,
          projectTopopolisAgents(segmentFrame, world.agentLayers, hiddenAgents, cutaway),
        ),
        depth: segmentFrame.radialShells,
        strokes: noStrokes(),
        digest,
        height: segmentFrame.axialCells,
        metrics,
        mode: "topopolis",
        playing,
        segmentFrame,
        series,
        tick: run.tick,
        ticks,
        type: "frame",
        values: Float32Array.from(segmentFrame.values),
        view,
        width: segmentFrame.circCells,
      });

      return;
    }

    const effectiveView: ViewSelection = { ...view, segment: viewedSegment };
    const key = JSON.stringify([
      state.spaces.indexOf(drawn),
      "slice",
      view.axes,
      view.fixed,
      viewedSegment,
      cutaway,
    ]);
    if (sliced === undefined || key !== layoutKey) {
      sliced = drawingOf(drawn, effectiveView);
      layoutKey = key;
    }
    emit({
      agents: countedAgents(
        world,
        projectSliceTopopolisAgents(segmentFrame, world.agentLayers, hiddenAgents),
      ),
      depth: 1,
      strokes: projectSegmentStrokes(drawn.view.segmentStrokes(viewedSegment), segmentFrame),
      digest,
      height: sliced.height,
      metrics,
      mode: "slice",
      playing,
      segmentFrame,
      series,
      tick: run.tick,
      ticks,
      type: "frame",
      values: pictureValues(world, sliced.layout, layer),
      view,
      width: sliced.width,
    });
  }

  function frame(): void {
    const state = running();
    const { run, world } = state;
    const picture = pictureAt(state, view.layer);
    const { drawn, layer } = picture;
    if (view.world?.mode === "orbital") {
      frameOrbital(state, drawn);

      return;
    }
    if (drawn.topopolis !== undefined) {
      frameTopopolis(state, picture, drawn.topopolis);

      return;
    }
    const key = JSON.stringify([
      state.spaces.indexOf(drawn),
      view.world?.mode,
      view.world?.axes,
      view.axes,
      view.fixed,
    ]);
    if (sliced === undefined || key !== layoutKey) {
      sliced = drawingOf(drawn, view);
      layoutKey = key;
    }
    const { depth, height, layout, mode, projection, width } = sliced;
    const agents: AgentLayerMarks[] = [];
    for (const [index, spec] of world.agentLayers.entries()) {
      if (!view.hiddenAgents.includes(index) && !drawn.absentAgents.includes(index)) {
        agents.push({ index, marks: projectAgents(world.agentData(index), spec, projection) });
      }
    }
    const { series, ticks } = sampleHistory(run.history, PLOT_POINTS);
    // A box shows its cells' own colours, so nothing lies beneath them.
    const ground =
      layer === undefined || (mode !== "slice" && mode !== "globe")
        ? undefined
        : groundOf(world, layer);
    emit({
      agents,
      depth,
      ...(ground === undefined ? {} : { ground: pictureValues(world, layout, ground) }),
      strokes: projectStrokes(drawn.view.strokes(), projection),
      digest: fnv1a64(world.serialise()),
      height,
      metrics: world.metrics(),
      mode,
      playing,
      series,
      tick: run.tick,
      ticks,
      type: "frame",
      values: pictureValues(world, layout, layer),
      view,
      width,
    });
  }

  function inspect(entry: number): void {
    const state = running();
    const { world } = state;
    const { drawn } = pictureAt(state, view.layer);
    const { topopolis, view: tier } = drawn;
    const space = state.spaces.indexOf(drawn);
    if (topopolis !== undefined) {
      const segment = lastSegmentFrame;
      if (segment === undefined) {
        throw new RangeError("no topopolis segment is active to inspect");
      }
      const cell = view.world?.mode === "topopolis" ? entry : sliced?.layout.cells[entry];
      if (
        cell === undefined ||
        !Number.isInteger(cell) ||
        cell < 0 ||
        cell >= segment.values.length
      ) {
        throw new RangeError(`the picture has no entry ${String(entry)}`);
      }
      const coords = topopolisCellCoords(cell, segment);
      inspected = {
        cell,
        segment: lastSegment,
        tier: world.tierViews().findIndex((one) => one === tier),
      };
      const centre = [lastSegment, coords.axial, coords.circ, coords.shell];
      if (centre.length !== INSPECT_COORD_PARTS) {
        throw new RangeError("invalid topopolis inspection coordinates");
      }
      emit({
        cell,
        centre,
        entry,
        space,
        type: "inspection",
        values: tier.layers.map((layer) =>
          inspectedValue(
            layer,
            tier.inspectSegmentCell(lastSegment, layer.field, cell, layer.kind),
            segment.isFocused,
          ),
        ),
      });

      return;
    }
    // An orbital view draws bodies and has no entry of a cell.
    const cell = view.world?.mode === "orbital" ? undefined : sliced?.layout.cells[entry];
    if (cell === undefined) {
      throw new RangeError(`the picture has no entry ${String(entry)}`);
    }
    inspected = { cell, tier: world.tierViews().findIndex((one) => one === tier) };
    const one = { cells: Int32Array.of(cell), height: 1, width: 1 };
    emit({
      cell,
      centre: tier.centreOf(cell),
      entry,
      space,
      type: "inspection",
      values: tier.layers.map((layer) =>
        inspectedValue(layer, readSlice(world, one, layer).values[0] ?? Number.NaN, true),
      ),
    });
  }

  /**
   * The cells the picture shows, by the entry each is picked by.
   * @returns The cells; none for a picture of bodies.
   */
  function cellsDrawn(): readonly number[] {
    const mode = view.world?.mode;
    if (mode === "orbital") {
      return [];
    }

    return mode === "topopolis"
      ? Array.from(lastSegmentFrame?.values ?? [], (_, cell) => cell)
      : Array.from(sliced?.layout.cells ?? []);
  }

  /** The build asked for last, while its program loads and after. */
  let building: Promise<void> | undefined;

  /**
   * Answers with the digest of the world at a tick, which the stage's own tick, drawing and run are untouched by.
   * @param request - The tick, and what the page knows the answer by.
   */
  function answerDigest(request: Extract<WorkerRequest, { type: "digest" }>): void {
    try {
      emit({
        digest: current === undefined ? undefined : fnv1a64(current.run.snapshotAt(request.tick)),
        key: request.key,
        type: "digest",
      });
    } catch (error) {
      fail(error);
    }
  }

  /**
   * Answers with what a rule does in the cell inspected last, in the tick after the stage's, which the stage's own tick, drawing and run are untouched by. A program that does not load, or a world it does not build, refuses the trace and stops nothing.
   * @param request - The traced program, and what the page knows the answer by.
   */
  async function answerTrace(request: Extract<WorkerRequest, { type: "trace" }>): Promise<void> {
    const cell = inspected;
    let trace: Trace;
    if (current === undefined || cell === undefined) {
      trace = { outcome: "refused", reason: NOTHING_INSPECTED };
    } else {
      const { seed, values } = current.world;
      const snapshot = current.world.serialise();
      try {
        trace = await traceStep(request.program, { seed, snapshot, values }, cell, cellsDrawn());
      } catch (error) {
        trace = {
          outcome: "refused",
          reason: error instanceof Error ? error.message : String(error),
        };
      }
    }
    emit({ key: request.key, trace, type: "trace" });
  }

  /** How many builds were asked for, so a program that loads after a later request is not started. */
  let initialised = 0;

  /**
   * Stops the run and answers with the error, for a build, a request or a tick of the playing run that failed.
   * @param error - What was thrown.
   * @param at - Where it was thrown.
   */
  function fail(error: unknown, at: ThrownAt = {}): void {
    const { source = current?.source, tick } = at;
    stop();
    emit({ ...failureOf(error, source), ...(tick === undefined ? {} : { tick }) });
  }

  /**
   * Computes ticks. When one fails, stops the run, draws the last tick computed whole, which the run is left at and which the page may not have been shown, and then answers with the error, so what is drawn, the tick read out and the words of the failure agree.
   * @param compute - Computes them.
   * @returns Whether every tick was computed.
   */
  function computed(compute: (run: TimeTravel) => void): boolean {
    const { run, source } = running();
    try {
      compute(run);

      return true;
    } catch (error) {
      stop();
      try {
        frame();
      } finally {
        // Said even when the last whole tick cannot be drawn, whose own error is answered after it.
        emit({ ...failureOf(error, source), tick: run.tick });
      }

      return false;
    }
  }

  /**
   * Computes one tick of the playing run, and draws a frame once a frame's ticks are computed. Each tick is a task of its own, so a request that arrives while a tick computes, a pause above all, is answered as soon as that tick ends, however long it takes and however many ticks a frame draws. The tick runs in a timer, outside the handler of any request, so a tick that fails is answered here.
   */
  function tickLoop(): void {
    try {
      const frameMs = Math.max(
        MILLISECONDS_PER_SECOND / MAX_FRAMES_PER_SECOND,
        MILLISECONDS_PER_SECOND / ticksPerSecond,
      );
      const ticksPerFrame = Math.max(
        1,
        Math.round((ticksPerSecond * frameMs) / MILLISECONDS_PER_SECOND),
      );
      const ticked = computed((run) => {
        run.run(1);
      });
      if (!ticked) {
        return;
      }
      undrawn += 1;
      if (undrawn >= ticksPerFrame) {
        undrawn = 0;
        frame();
      }
      timer = setTimeout(tickLoop, frameMs / ticksPerFrame);
    } catch (error) {
      fail(error, { tick: current?.run.tick });
    }
  }

  /**
   * Computes one tick on the way of a step or a step back and draws the run there, or at the last whole tick when it fails.
   * @param to - Moves it.
   */
  function move(to: (run: TimeTravel) => void): void {
    stop();
    if (computed(to)) {
      frame();
    }
  }

  /**
   * Moves the run to a tick and draws it there, or at the last whole tick on the way when one fails. A move that outlasts a slice says how far it has got and goes on in a task of its own, so a pause, or any request that moves the run, ends it where it is.
   * @param target - The tick.
   * @returns Settles once the run arrives, fails or is stopped; `undefined` for a move already over.
   */
  function travel(target: number): Promise<void> | undefined {
    stop();
    let settle: (() => void) | undefined;
    /**
     * Computes the ticks of one slice.
     * @returns Whether the move goes on.
     */
    const advance = (): boolean => {
      const from = now();
      const arrived = computed((run) => {
        // The nearest snapshot at or before the target is loaded at once; only the ticks after it are computed a slice at a time.
        const start = Math.max(...run.snapshotTicks.filter((tick) => tick <= target));
        if (run.tick > target || run.tick < start) {
          run.seek(start);
        }
        while (run.tick < target) {
          run.step();
          if (now() - from >= SEEK_SLICE_MS) {
            break;
          }
        }
      });
      if (!arrived) {
        return false;
      }
      const { tick } = running().run;
      if (tick === target) {
        frame();

        return false;
      }
      emit({ target, tick, type: "seeking" });

      return true;
    };
    const next = (): void => {
      try {
        if (advance()) {
          timer = setTimeout(next, 0);

          return;
        }
      } catch (error) {
        fail(error, { tick: current?.run.tick });
      }
      abandonTravel = undefined;
      settle?.();
    };
    if (!advance()) {
      return undefined;
    }

    return new Promise<void>((resolve) => {
      settle = resolve;
      abandonTravel = resolve;
      timer = setTimeout(next, 0);
    });
  }

  /**
   * Plays the run at a speed: the play is answered with a frame at once, and the first tick follows in a task of its own.
   * @param speed - The ticks a second.
   */
  function play(speed: number): void {
    stop();
    ticksPerSecond = speed;
    playing = true;
    frame();
    timer = setTimeout(tickLoop, 0);
  }

  /**
   * Builds the system a request asks for, at once for a registered model and once its program has loaded for any other.
   * @param request - The build.
   * @returns Settles once the program has loaded and its system is built, has failed or was replaced by a later build; `undefined` for a build already done.
   */
  function init(request: Extract<WorkerRequest, { type: "init" }>): Promise<void> | undefined {
    stop();
    // A later request supersedes this one while a program loads.
    initialised += 1;
    const asked = initialised;
    const { source } = request;
    if (source === undefined) {
      return start(request, createModelWorld(request.model, request.values, request.seed));
    }

    return Promise.resolve(source)
      .then(load)
      .then(
        async (build) => {
          // Building, seeking and drawing run outside the request's handler once the program loads, so a failure there is answered here.
          try {
            if (asked === initialised) {
              await start(request, build(request.seed, request.values));
            }
          } catch (error) {
            fail(error, { source });
          }
        },
        (error: unknown) => {
          if (asked === initialised) {
            emit({
              message: error instanceof Error ? error.message : String(error),
              type: "error",
            });
          }
        },
      );
  }

  function start(
    request: Extract<WorkerRequest, { type: "init" }>,
    world: ModelWorld,
  ): Promise<void> | undefined {
    const run = travelThrough(world, () => world.metrics());
    current?.world[Symbol.dispose]();
    const state: Running = { ...picturesOf(world), run, source: request.source, world };
    current = state;
    view = fittedTo(state, request.view);
    sliced = undefined;
    layoutKey = "";
    lastSegmentFrame = undefined;
    lastSegment = 0;
    inspected = undefined;
    emit({
      agentLayers: world.agentLayers,
      layers: state.pictures.map((picture) => describedLayer(state, picture)),
      spaces: describedSpaces(state),
      type: "ready",
    });

    return travel(request.tick);
  }

  return (request, answered) => {
    let loading: Promise<void> | undefined;
    try {
      switch (request.type) {
        case "init":
          loading = init(request);
          building = loading;
          break;
        case "play":
          play(request.ticksPerSecond);
          break;
        case "pause":
          stop();
          frame();
          break;
        case "step":
          move((run) => {
            run.step();
          });
          break;
        case "back":
          move((run) => {
            run.seek(Math.max(0, run.tick - 1));
          });
          break;
        case "seek":
          loading = travel(request.tick);
          building = loading ?? building;
          break;
        case "view":
          view = current === undefined ? request.view : fittedTo(current, request.view);
          // The page sends its view as it mounts, before it sends the system to build; the build draws it, and a move under way draws it where it arrives, so no frame of a tick on the way is sent.
          if (current !== undefined && abandonTravel === undefined) {
            frame();
          }
          break;
        case "digest":
          if (building === undefined) {
            answerDigest(request);
          } else {
            loading = building.then(() => {
              answerDigest(request);
            });
          }
          break;
        case "trace":
          loading = (building ?? Promise.resolve()).then(async () => answerTrace(request));
          break;
        case "inspect":
          inspect(request.entry);
          break;
      }
    } catch (error) {
      fail(error, { tick: TICKS.has(request.type) ? current?.run.tick : undefined });
    }
    if (loading === undefined) {
      answered?.();
    } else {
      void loading.then(answered);
    }
  };
}
