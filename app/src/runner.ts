import { createGeodesicSphere, createModelWorld } from "@mearman/motes-wasm";
import { loadPrintedModel } from "./runtime/printed-model.ts";
import type { ModelWorld, SpaceDescription } from "@mearman/motes-wasm";
import {
  agentGlobeProjection,
  agentProjection,
  agentVolumeProjection,
  axisSizes,
  cellMesh,
  cellOrderLayout,
  cellPolygons,
  createTimeTravel,
  fnv1a64,
  frequencyOf,
  projectAgents,
  readSlice,
  sampleHistory,
  sliceLayout,
  spaceShape,
  viewModes,
  volumeLayout,
} from "@mearman/motes/web";
import type {
  AgentLayerMarks,
  AgentProjection,
  GlobeMesh,
  SliceLayout,
  TimeTravel,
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

interface Running {
  readonly world: ModelWorld;
  readonly run: TimeTravel;
  /** The space, read once: its cells never change. */
  readonly space: SpaceDescription;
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
  const choice = { axes: view.axes, fixed: view.fixed };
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
  let timer: ReturnType<typeof setTimeout> | undefined;

  function running(): Running {
    if (current === undefined) {
      throw new Error("no system has been built yet");
    }

    return current;
  }

  function stop(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function frame(): void {
    const { run, world } = running();
    const layer = world.layers[view.layer];
    if (layer === undefined) {
      throw new RangeError(`there is no layer ${String(view.layer)}`);
    }
    const key = JSON.stringify([view.world?.mode, view.world?.axes, view.axes, view.fixed]);
    if (sliced === undefined || key !== layoutKey) {
      sliced = drawingOf(world, running().space, view);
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
      digest: fnv1a64(world.serialise()),
      height,
      metrics: world.metrics(),
      mode,
      playing: timer !== undefined,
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
    const { space, world } = running();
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
      values: world.layers.map((layer) => ({
        label: layer.label,
        value: readSlice(world, one, layer).values[0] ?? Number.NaN,
      })),
    });
  }

  /** How many builds were asked for, so a program that loads after a later request is not started. */
  let initialised = 0;

  function tickLoop(): void {
    const { run } = running();
    const frameMs = Math.max(
      MILLISECONDS_PER_SECOND / MAX_FRAMES_PER_SECOND,
      MILLISECONDS_PER_SECOND / ticksPerSecond,
    );
    run.run(Math.max(1, Math.round((ticksPerSecond * frameMs) / MILLISECONDS_PER_SECOND)));
    frame();
    timer = setTimeout(tickLoop, frameMs);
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
        if (asked === initialised) {
          start(request, build(request.seed, request.values));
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
    current = { run, space, world };
    view = request.view;
    sliced = undefined;
    const modes = viewModes(spaceShape(world));
    emit({
      agentLayers: world.agentLayers,
      axisSizes: axisSizes(world),
      globe: modes.includes("globe") ? globeMesh(space) : undefined,
      layers: world.layers.map(({ label, palette, range }) => ({ label, palette, range })),
      modes,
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
          stop();
          ticksPerSecond = request.ticksPerSecond;
          tickLoop();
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
          view = request.view;
          frame();
          break;
        case "inspect":
          inspect(request.entry);
          break;
      }
    } catch (error) {
      stop();
      emit({ message: error instanceof Error ? error.message : String(error), type: "error" });
    }
  };
}
