import { createModelWorld } from "@mearman/motes-wasm";
import type { ModelWorld } from "@mearman/motes-wasm";
import {
  axisSizes,
  createTimeTravel,
  fnv1a64,
  readSlice,
  sampleHistory,
  sliceLayout,
} from "@mearman/motes/web";
import type {
  SliceLayout,
  TimeTravel,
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
  let view: ViewSelection = { axes: [0, 1], fixed: [], layer: 0 };
  let layout: SliceLayout | undefined;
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
    const key = JSON.stringify([view.axes, view.fixed]);
    if (layout === undefined || key !== layoutKey) {
      layout = sliceLayout(world, { axes: view.axes, fixed: view.fixed });
      layoutKey = key;
    }
    const slice = readSlice(world, layout, layer);
    const { series, ticks } = sampleHistory(run.history, PLOT_POINTS);
    emit({
      digest: fnv1a64(world.serialise()),
      height: slice.height,
      metrics: world.metrics(),
      playing: timer !== undefined,
      series,
      tick: run.tick,
      ticks,
      type: "frame",
      values: Float32Array.from(slice.values),
      view,
      width: slice.width,
    });
  }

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
    const world = createModelWorld(request.model, request.values, request.seed);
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
    current = { run, world };
    view = request.view;
    layout = undefined;
    emit({
      axisSizes: axisSizes(world),
      layers: world.layers.map(({ label, palette, range }) => ({ label, palette, range })),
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
      }
    } catch (error) {
      stop();
      emit({ message: error instanceof Error ? error.message : String(error), type: "error" });
    }
  };
}
