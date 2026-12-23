import { createGeodesicSphere, createModelWorld } from "@mearman/motes-wasm";
import { loadPrintedModel } from "./runtime/printed-model.ts";
import type { BuildWorld } from "./runtime/printed-model.ts";
import type {
  AgentLayerSpec,
  LayerSpec,
  ModelWorld,
  SegmentFrame,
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
  createTimeTravel,
  fitLayer,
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
  DrawnSpace,
  GlobeMesh,
  InspectedValue,
  LayerInfo,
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
/** What the picture of a tier with no cell layer is called, which shows its cells and none of their fields. */
const BARE_LABEL = "Cells";

/** Loads a program the stage runs in place of a registered model and gives the function that builds its world. */
export type LoadBuild = (source: string) => BuildWorld | Promise<BuildWorld>;

/** A tier that is drawn, with what is read of it once. */
interface Drawn {
  readonly view: SpaceView;
  /** The ring the tier is or lies around, as `TierView` gives it. */
  readonly ring: SpaceView | undefined;
  /** The agent layers of other tiers, which are not drawn with the layers of this one. The star system around a ring counts as the ring's own, so a segment shows none of its motes instead of leaving them out. */
  readonly absentAgents: readonly number[];
  /** The space, read once: its cells never change. */
  readonly space: SpaceDescription;
  /** The space's lattice axes, coordinates per point and kind, read once: reading them reads the space again, every cell's centre included. */
  readonly shape: SpaceShape;
  /** What the page knows of the ring, for a topopolis. */
  readonly topopolis: TopopolisInfo | undefined;
}

interface Running {
  readonly world: ModelWorld;
  readonly run: TimeTravel;
  /** The tiers the pictures are of, each once, in the order of their first pictures. */
  readonly spaces: readonly Drawn[];
  /** What a view's layer chooses between: at least one, whatever the world declares. */
  readonly pictures: readonly Picture[];
}

/** A picture of a tier: of a cell layer, or of the tier's bare cells under its agents and strokes where no cell layer is drawn on it. */
interface Picture {
  /** The cell layer, `undefined` for bare cells. */
  readonly layer: LayerSpec | undefined;
  /** The tier it is drawn on. */
  readonly drawn: Drawn;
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

function topopolisInfoOf(view: SpaceView, space: SpaceDescription): TopopolisInfo | undefined {
  if (space.spaceKind.kind !== "topopolis") {
    return undefined;
  }
  const { segments } = space.spaceKind;
  const orbital = view.orbitalFrame();
  if (orbital === undefined) {
    throw new Error("a tier on a topopolis gives no orbital frame");
  }
  const { dockSegments, focusParameter, focusSegment } = orbital;

  return {
    dockSegments,
    segments,
    ...(focusParameter === undefined ? {} : { focusParameter }),
    ...(focusSegment === undefined ? {} : { focusSegment }),
  };
}

/**
 * What is read once of a tier that is drawn.
 * @param world - The model's world.
 * @param view - The tier.
 * @param ring - The ring the tier is or lies around, if any.
 * @returns The tier, described.
 */
function drawnTier(world: ModelWorld, view: SpaceView, ring: SpaceView | undefined): Drawn {
  const space = view.space();

  return {
    absentAgents: world.agentLayers.flatMap(({ kind }, index) => {
      const tier = world.tierView(kind);

      return tier === view || tier.ring === view ? [] : [index];
    }),
    ring,
    shape: spaceShape(view),
    space,
    topopolis: topopolisInfoOf(view, space),
    view,
  };
}

/**
 * The pictures a world has: one of each cell layer, then one of the bare cells of each tier that holds an agent layer and no cell layer, so its agents are seen too. A star system belongs to the picture of the ring it lies around, whose orbital view shows it, so it has one of its own only where that ring has none. A world that declares neither is drawn as the bare cells of its primary tier, so every model that builds has a picture. The bare ones come last, so a layer keeps the index a link names it by.
 * @param world - The model's world.
 * @returns The tiers drawn, each once, and the pictures.
 */
function picturesOf(world: ModelWorld): Pick<Running, "pictures" | "spaces"> {
  const layered = world.layers.map(({ kind }) => world.tierView(kind));
  const held = [...layered, ...world.agentLayers.map(({ kind }) => world.tierView(kind))];
  const bare = [...new Set(held)].filter(
    (view) =>
      !layered.includes(view) &&
      (view.ring === undefined || view.ring === view || !held.includes(view.ring)),
  );
  if (layered.length + bare.length === 0) {
    const drawn = drawnTier(world, world, undefined);

    return { pictures: [{ drawn, layer: undefined }], spaces: [drawn] };
  }
  const spaces = [...new Set([...layered, ...bare])].map((view) =>
    drawnTier(world, view, view.ring),
  );
  const pictureOf = (view: SpaceView, layer?: LayerSpec): Picture => {
    const drawn = spaces.find((space) => space.view === view);
    if (drawn === undefined) {
      throw new RangeError(`a tier of ${world.id} is drawn on no space`);
    }

    return { drawn, layer };
  };

  return {
    pictures: [
      ...world.layers.map((layer) => pictureOf(world.tierView(layer.kind), layer)),
      ...bare.map((view) => pictureOf(view)),
    ],
    spaces,
  };
}

/**
 * The picture a view's layer chooses.
 * @param state - The system.
 * @param layer - The index a view names.
 * @returns The picture.
 * @throws RangeError when the world has none of the index.
 */
function pictureAt(state: Readonly<Running>, layer: number): Picture {
  const picture = state.pictures[layer];
  if (picture === undefined) {
    throw new RangeError(`there is no layer ${String(layer)}`);
  }

  return picture;
}

/**
 * What the page is told of a picture. Bare cells hold no values, so their palette and range colour nothing.
 * @param state - The system.
 * @param picture - The picture.
 * @returns The layer the page offers for it, bare cells named by the agents that stand on them.
 */
function describedLayer(state: Readonly<Running>, picture: Picture): LayerInfo {
  const { drawn, layer } = picture;
  const space = state.spaces.indexOf(drawn);
  if (layer !== undefined) {
    const { label, palette, range } = layer;

    return { label, palette, range, space };
  }
  const { agentLayers } = state.world;
  const standing = agentLayers.filter(({ kind }) => state.world.tierView(kind) === drawn.view);

  return {
    bare: true,
    label:
      standing.length === 0
        ? BARE_LABEL
        : `${BARE_LABEL} under ${standing.map(({ label }) => label).join(", ")}`,
    palette: "sequential",
    range: [0, 1],
    space,
  };
}

/**
 * What the page is told of the tiers that are drawn.
 * @param state - The system.
 * @returns One description a tier, in the order of the system's spaces.
 */
function describedSpaces(state: Readonly<Running>): readonly DrawnSpace[] {
  const { pictures, spaces } = state;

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
 * The strokes of an orbital view or of a view of a topopolis segment: none. An orbital view draws bodies rather than positions of a space, and a segment is drawn from its own grid of cells.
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
 * @returns A function that takes one request, and calls `answered` once the runner has finished with it: after everything the request emits, and after its program has loaded when it is a build. It is called exactly once for every request, one that emits nothing included; a caller that does not wait for the runner leaves it out.
 */
export function createRunner(
  emit: (response: WorkerResponse) => void,
  load: LoadBuild = loadPrintedModel,
): (request: WorkerRequest, answered?: () => void) => void {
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

  function frameOrbital(state: Running, drawn: Drawn): void {
    const { run, world } = state;
    const { series, ticks } = sampleHistory(run.history, PLOT_POINTS);
    const orbital = drawn.view.orbitalFrame();
    lastSegmentFrame = undefined;
    emit({
      agents: [],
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
      const agents = projectTopopolisAgents(segmentFrame, world.agentLayers, hiddenAgents, cutaway);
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
      agents: projectSliceTopopolisAgents(segmentFrame, world.agentLayers, hiddenAgents),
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
    emit({
      agents,
      depth,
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
      start(request, createModelWorld(request.model, request.values, request.seed));

      return undefined;
    }

    return Promise.resolve(source)
      .then(load)
      .then(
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
            emit({
              message: error instanceof Error ? error.message : String(error),
              type: "error",
            });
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
    const state: Running = { ...picturesOf(world), run, world };
    current = state;
    view = fittedTo(state, request.view);
    sliced = undefined;
    layoutKey = "";
    lastSegmentFrame = undefined;
    lastSegment = 0;
    emit({
      agentLayers: world.agentLayers,
      layers: state.pictures.map((picture) => describedLayer(state, picture)),
      spaces: describedSpaces(state),
      type: "ready",
    });
    run.seek(request.tick);
    frame();
  }

  return (request, answered) => {
    let loading: Promise<void> | undefined;
    try {
      switch (request.type) {
        case "init":
          loading = init(request);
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
    if (loading === undefined) {
      answered?.();
    } else {
      void loading.then(answered);
    }
  };
}
