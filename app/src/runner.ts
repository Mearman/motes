import { createGeodesicSphere, createModelWorld } from "@mearman/motes-wasm";
import { loadPrintedModel } from "./runtime/printed-model.ts";
import type {
  AgentLayerSpec,
  LayerSpec,
  ModelWorld,
  SegmentFrame,
  SpaceDescription,
} from "@mearman/motes-wasm";
import {
  agentGlobeProjection,
  agentProjection,
  agentVolumeProjection,
  categoricalClassCount,
  cellMesh,
  cellOrderLayout,
  cellPolygons,
  createTimeTravel,
  fnv1a64,
  frequencyOf,
  normaliseView,
  normaliseWorldView,
  paletteColour,
  projectAgents,
  projectStrokes,
  projectTopopolisAgents,
  readSlice,
  sampleHistory,
  sliceLayout,
  spaceShape,
  topopolisCellCoords,
  viewModes,
  volumeLayout,
} from "@mearman/motes/web";
import type {
  AgentLayerMarks,
  AgentMarks,
  StrokeMarks,
  AgentProjection,
  GlobeMesh,
  InspectedValue,
  SliceLayout,
  SpaceShape,
  TimeTravel,
  TopopolisInfo,
  ViewMode,
  ViewSelection,
  WorkerRequest,
  WorkerResponse,
} from "@mearman/motes/web";

/** The points a frame's metric series is sampled to, which bounds the cost of drawing the plot however long the run is. */
const PLOT_POINTS = 240;
/** The ticks between snapshots at the start of a run. */
const SNAPSHOT_INTERVAL = 50;
const BYTES_PER_MEBIBYTE = 1_048_576;
/** The memory the snapshots of a run may use. */
const SNAPSHOT_BUDGET_MEBIBYTES = 128;
const SNAPSHOT_BUDGET_BYTES = SNAPSHOT_BUDGET_MEBIBYTES * BYTES_PER_MEBIBYTE;
const MILLISECONDS_PER_SECOND = 1000;
/** The most frames drawn per second while playing; faster speeds compute several ticks per frame instead. */
const MAX_FRAMES_PER_SECOND = 60;
const HALF = 0.5;
const XYZ = 3;
const BITS_PER_BYTE = 8;
const RED_SHIFT = BITS_PER_BYTE * 2;
const INSPECT_COORD_PARTS = 4;
/** The kind of a layer that reads the cells themselves. */
const CELL_KIND = "cell";

interface Running {
  readonly world: ModelWorld;
  readonly run: TimeTravel;
  /** The space, read once: its cells never change. */
  readonly space: SpaceDescription;
  /** The space's lattice axes, coordinates per point and kind, read once: reading them reads the space again, every cell's centre included. */
  readonly shape: SpaceShape;
  /** Multi-scale topopolis metadata when the world uses a hierarchical space. */
  readonly topopolis: TopopolisInfo | undefined;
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

function isTopopolisSpace(space: SpaceDescription): boolean {
  return space.spaceKind.kind === "topopolis" || space.spaceKind.kind === "orbitalSystem";
}

function topopolisInfoOf(world: ModelWorld, space: SpaceDescription): TopopolisInfo | undefined {
  if (!isTopopolisSpace(space)) {
    return undefined;
  }
  let segments = Math.max(1, Math.trunc(Number(world.values.segments ?? space.axisSizes[0] ?? 1)));
  if (space.spaceKind.kind === "topopolis") {
    segments = space.spaceKind.segments;
  } else if (world.tierCount() > 1) {
    const tierOne = world.tierSpace(1);
    if (tierOne.spaceKind.kind === "topopolis") {
      segments = tierOne.spaceKind.segments;
    }
  }
  const orbital = world.orbitalFrame();
  const dockSegments = orbital?.dockSegments ?? [];
  const rawFocus = Number(world.values.focusSegment ?? 0);
  const focusSegment = Math.min(segments - 1, Math.max(0, Math.trunc(rawFocus)));

  return { dockSegments, focusSegment, segments };
}

/**
 * A layer's value at an inspected cell. A free kind has a value only where a mote of it stands, so the engine's NaN for an empty cell is the absence of a value; a layer of the cells themselves has a value at every cell, so a non-finite one there is a defect of the model and stops the run instead of reaching a panel.
 * @param layer - The layer.
 * @param value - What the engine read at the cell.
 * @returns The layer's label and kind with the value, or none for an empty cell.
 * @throws RangeError for a non-finite value of a layer of the cells.
 */
function inspectedValue(layer: LayerSpec, value: number): InspectedValue {
  if (Number.isFinite(value)) {
    return { kind: layer.kind, label: layer.label, value };
  }
  if (layer.kind === CELL_KIND) {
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
  const layerOffset = Math.max(0, agentLayers.length - segmentFrame.agents.length);
  const classes = categoricalClassCount();
  const projected: AgentLayerMarks[] = [];

  for (const [localIndex, data] of segmentFrame.agents.entries()) {
    const specIndex = localIndex + layerOffset;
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
      const axial =
        ((rawAxial % segmentFrame.axialCells) + segmentFrame.axialCells) % segmentFrame.axialCells;
      const circ =
        ((rawCirc % segmentFrame.circCells) + segmentFrame.circCells) % segmentFrame.circCells;
      xs[slot] = circ + HALF;
      ys[slot] = axial + HALF;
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
 * The triangles of a geodesic sphere's cells, built from the engine's own sphere of the same frequency: its centres must equal the world's bit for bit, so the polygons are the world's cells.
 * @param space - The world's space, a geodesic sphere.
 * @returns The mesh, with the centres for picking.
 * @throws RangeError when the engine's sphere of that frequency is not the world's space.
 */
function globeMesh(space: SpaceDescription): GlobeMesh {
  const sphere = createGeodesicSphere({ frequency: frequencyOf(space.cellCount) });
  const centres: number[] = [];
  for (let cell = 0; cell < sphere.cellCount; cell++) {
    centres.push(...sphere.centreOf(cell));
  }
  if (centres.some((value, index) => !Object.is(value, space.centres[index]))) {
    throw new RangeError("the world's sphere is not the engine's geodesic sphere of its size");
  }
  const cells = {
    cellCount: sphere.cellCount,
    centres: space.centres,
    neighbours: (cell: number) => sphere.neighbours(cell),
  };
  const mesh = cellMesh(cells, cellPolygons(cells));

  return {
    cells: mesh.cells,
    centres: Float64Array.from(space.centres),
    positions: mesh.positions,
  };
}

/**
 * How a view draws a world: the slice's picture, a box of three axes, or every cell of a globe.
 * @param world - The model's world.
 * @param space - Its space.
 * @param view - The view.
 * @returns The drawing.
 */
function drawingOf(world: ModelWorld, space: SpaceDescription, view: ViewSelection): Drawing {
  const mode = view.world?.mode ?? "slice";
  if (view.world !== undefined && (mode === "volume3d" || mode === "volume4d")) {
    const { axes } = view.world;
    const layout = volumeLayout(world, axes, view.fixed);
    const [width, height, depth] = layout.size;

    return {
      depth,
      height,
      layout,
      mode,
      projection: agentVolumeProjection(world, layout, axes),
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
      projection: agentGlobeProjection(world, layout),
      width: space.cellCount,
    };
  }
  const choice = {
    axes: view.axes,
    fixed: view.fixed,
    ...(view.segment === undefined ? {} : { segment: view.segment }),
  };
  const layout = sliceLayout(world, choice);

  return {
    depth: 1,
    height: layout.height,
    layout,
    mode: "slice",
    projection: agentProjection(world, layout, choice),
    width: layout.width,
  };
}

/**
 * The strokes of a topopolis model's views: none. A model world's drawing is its primary tier's, the star system of a topopolis model, whose orbital view draws bodies rather than positions of a space, and the other views show a segment of another tier.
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
 * Fits a view to the system it is drawn from. The page fits its view to each system it hears of, but it sends a rebuild with the view of the last build, and may send that view again before it hears of the new one; a parameter such as a model's number of dimensions or size, or an edit of its document, changes the lattice or the layers in between, and a link edited by hand or made for another model may name a view the system has not, so the runner fits every view itself rather than draw the system with axes, coordinates, a layer, a segment or a mode it does not have.
 * @param state - The system.
 * @param view - The view, possibly made for another system.
 * @returns The view, its slice and three-dimensional view fitted to the system's lattice, layers, segments and modes.
 */
function fittedTo(state: Running, view: ViewSelection): ViewSelection {
  const { shape, topopolis, world } = state;
  const fitted = normaliseView(view, {
    agentLayers: world.agentLayers.length,
    axisSizes: shape.axisSizes,
    layers: world.layers.length,
    segments: topopolis?.segments,
  });
  const box = normaliseWorldView(view.world, shape);

  return box === undefined ? fitted : { ...fitted, world: box };
}

/**
 * The part of the worker that does not depend on the worker: it takes requests, owns the system (a registered model's world in the WebAssembly engine) and says what to draw. The module worker wires it to `postMessage`, and the tests drive it directly.
 * @param emit - Receives each response.
 * @returns A function that takes one request.
 */
export function createRunner(
  emit: (response: WorkerResponse) => void,
): (request: WorkerRequest) => void {
  let current: Running | undefined;
  let view: ViewSelection = { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 };
  let sliced: Drawing | undefined;
  let layoutKey = "";
  let ticksPerSecond = 1;
  /** The timer of the playing run's next tick. */
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Whether the run plays: set by a play and cleared by whatever stops it, and what every frame reports, so the frame that answers a play says so before the run's first tick is computed. */
  let playing = false;
  /** The ticks the playing run has computed since it last drew a frame. */
  let undrawn = 0;
  let lastSegmentFrame: SegmentFrame | undefined;
  let lastSegment = 0;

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
  }

  function frameTopopolis(
    state: Running,
    layer: ModelWorld["layers"][number],
    topopolis: TopopolisInfo,
  ): void {
    const { run, world } = state;
    const viewedSegment = clampSegment(view.segment ?? topopolis.focusSegment, topopolis.segments);
    const cutaway = view.cutaway ?? "cutaway";
    const mode = view.world?.mode ?? "slice";
    const { series, ticks } = sampleHistory(run.history, PLOT_POINTS);
    const digest = fnv1a64(world.serialise());
    const metrics = world.metrics();

    if (mode === "orbital") {
      const orbital = world.orbitalFrame();
      lastSegmentFrame = undefined;
      emit({
        agents: [],
        depth: 1,
        digest,
        height: 0,
        strokes: noStrokes(),
        metrics,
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

      return;
    }

    const segmentFrame = world.segmentFrame(viewedSegment, layer.field);
    if (segmentFrame === undefined) {
      throw new RangeError(`no segment frame for segment ${String(viewedSegment)}`);
    }
    lastSegmentFrame = segmentFrame;
    lastSegment = viewedSegment;

    if (mode === "topopolis") {
      const agents = projectTopopolisAgents(
        segmentFrame,
        world.agentLayers,
        view.hiddenAgents,
        cutaway,
      );
      emit({
        agents,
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
    const key = JSON.stringify(["slice", view.axes, view.fixed, viewedSegment, cutaway]);
    if (sliced === undefined || key !== layoutKey) {
      sliced = drawingOf(world, state.space, effectiveView);
      layoutKey = key;
    }
    const slice = readSlice(world, sliced.layout, layer);
    emit({
      agents: projectSliceTopopolisAgents(segmentFrame, world.agentLayers, view.hiddenAgents),
      depth: 1,
      strokes: noStrokes(),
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
      values: Float32Array.from(slice.values),
      view,
      width: sliced.width,
    });
  }

  function frame(): void {
    const state = running();
    const { run, topopolis, world } = state;
    const layer = world.layers[view.layer];
    if (layer === undefined) {
      throw new RangeError(`there is no layer ${String(view.layer)}`);
    }
    if (topopolis !== undefined) {
      frameTopopolis(state, layer, topopolis);

      return;
    }
    const key = JSON.stringify([view.world?.mode, view.world?.axes, view.axes, view.fixed]);
    if (sliced === undefined || key !== layoutKey) {
      sliced = drawingOf(world, state.space, view);
      layoutKey = key;
    }
    const { depth, height, layout, mode, projection, width } = sliced;
    const slice = readSlice(world, layout, layer);
    const agents: AgentLayerMarks[] = [];
    for (const [index, spec] of world.agentLayers.entries()) {
      if (!view.hiddenAgents.includes(index)) {
        agents.push({ index, marks: projectAgents(world.agentData(index), spec, projection) });
      }
    }
    const { series, ticks } = sampleHistory(run.history, PLOT_POINTS);
    emit({
      agents,
      depth,
      strokes: projectStrokes(world.strokes(), projection),
      digest: fnv1a64(world.serialise()),
      height,
      metrics: world.metrics(),
      mode,
      playing,
      series,
      tick: run.tick,
      ticks,
      type: "frame",
      values: Float32Array.from(slice.values),
      view,
      width,
    });
  }

  function inspect(entry: number): void {
    const { space, topopolis, world } = running();
    if (topopolis !== undefined) {
      if (lastSegmentFrame === undefined) {
        throw new RangeError("no topopolis segment is active to inspect");
      }
      const cell = view.world?.mode === "topopolis" ? entry : sliced?.layout.cells[entry];
      if (
        cell === undefined ||
        !Number.isInteger(cell) ||
        cell < 0 ||
        cell >= lastSegmentFrame.values.length
      ) {
        throw new RangeError(`the picture has no entry ${String(entry)}`);
      }
      const coords = topopolisCellCoords(cell, lastSegmentFrame);
      const centre = [lastSegment, coords.axial, coords.circ, coords.shell];
      if (centre.length !== INSPECT_COORD_PARTS) {
        throw new RangeError("invalid topopolis inspection coordinates");
      }
      emit({
        cell,
        centre,
        entry,
        type: "inspection",
        values: world.layers.map((layer) =>
          inspectedValue(layer, world.inspectSegmentCell(lastSegment, layer.field, cell)),
        ),
      });

      return;
    }
    const cell = sliced?.layout.cells[entry];
    if (cell === undefined) {
      throw new RangeError(`the picture has no entry ${String(entry)}`);
    }
    const one = { cells: Int32Array.of(cell), height: 1, width: 1 };
    emit({
      cell,
      centre: Array.from(
        space.centres.subarray(cell * space.dimensions, (cell + 1) * space.dimensions),
      ),
      entry,
      type: "inspection",
      values: world.layers.map((layer) =>
        inspectedValue(layer, readSlice(world, one, layer).values[0] ?? Number.NaN),
      ),
    });
  }

  /** How many builds were asked for, so a program that loads after a later request is not started. */
  let initialised = 0;

  /**
   * Stops the run and answers with the error, for a request or a tick of the playing run that failed.
   * @param error - What was thrown.
   */
  function fail(error: unknown): void {
    stop();
    emit({ message: error instanceof Error ? error.message : String(error), type: "error" });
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
      running().run.run(1);
      undrawn += 1;
      if (undrawn >= ticksPerFrame) {
        undrawn = 0;
        frame();
      }
      timer = setTimeout(tickLoop, frameMs / ticksPerFrame);
    } catch (error) {
      fail(error);
    }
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

  function init(request: Extract<WorkerRequest, { type: "init" }>): void {
    stop();
    // A later request supersedes this one while a program loads.
    initialised += 1;
    const asked = initialised;
    const { source } = request;
    if (source === undefined) {
      start(request, createModelWorld(request.model, request.values, request.seed));

      return;
    }
    void loadPrintedModel(source).then(
      (build) => {
        // Building, seeking and drawing run outside the request's handler once the program loads, so a failure there is answered here.
        try {
          if (asked === initialised) {
            start(request, build(request.seed, request.values));
          }
        } catch (error) {
          fail(error);
        }
      },
      (error: unknown) => {
        if (asked === initialised) {
          emit({ message: error instanceof Error ? error.message : String(error), type: "error" });
        }
      },
    );
  }

  function start(request: Extract<WorkerRequest, { type: "init" }>, world: ModelWorld): void {
    const run = createTimeTravel({
      budgetBytes: SNAPSHOT_BUDGET_BYTES,
      build: () => ({
        metrics: () => world.metrics(),
        world: {
          load: (bytes) => {
            world.restore(bytes);
          },
          serialise: () => world.serialise(),
          step: () => {
            world.step();
          },
          get tick() {
            return world.tick;
          },
        },
      }),
      interval: SNAPSHOT_INTERVAL,
    });
    current?.world[Symbol.dispose]();
    const space = world.space();
    const topopolis = topopolisInfoOf(world, space);
    const shape = spaceShape(world);
    current = { run, shape, space, topopolis, world };
    view = fittedTo(current, request.view);
    sliced = undefined;
    layoutKey = "";
    lastSegmentFrame = undefined;
    lastSegment = 0;
    const modes = viewModes(shape);
    emit({
      agentLayers: world.agentLayers,
      axisSizes: shape.axisSizes,
      globe: modes.includes("globe") ? globeMesh(space) : undefined,
      layers: world.layers.map(({ label, palette, range }) => ({ label, palette, range })),
      modes,
      space: space.spaceKind,
      ...(topopolis === undefined ? {} : { topopolis }),
      type: "ready",
    });
    run.seek(request.tick);
    frame();
  }

  return (request) => {
    try {
      switch (request.type) {
        case "init":
          init(request);
          break;
        case "play":
          play(request.ticksPerSecond);
          break;
        case "pause":
          stop();
          frame();
          break;
        case "step":
          stop();
          running().run.step();
          frame();
          break;
        case "back":
          stop();
          running().run.seek(Math.max(0, running().run.tick - 1));
          frame();
          break;
        case "seek":
          stop();
          running().run.seek(request.tick);
          frame();
          break;
        case "view":
          view = current === undefined ? request.view : fittedTo(current, request.view);
          // The page sends its view as it mounts, before it sends the system to build; the build draws it.
          if (current !== undefined) {
            frame();
          }
          break;
        case "inspect":
          inspect(request.entry);
          break;
      }
    } catch (error) {
      fail(error);
    }
  };
}
