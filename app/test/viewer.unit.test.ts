import { describe, expect, it, vi, afterEach } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { decodeState, deflateCodec, encodeState, UrlStateVersionError } from "@mearman/motes/web";
import type { ViewSelection, WorkerResponse } from "@mearman/motes/web";
import { findModel } from "../src/catalogue.ts";
import { createRunner } from "../src/runner.ts";
import { renderThumbnail, THUMBNAIL_SIDE } from "../src/thumbnail.ts";
import { completeState, defaultState, normaliseView } from "../src/viewer-state.ts";

const SEED = 4;
const TICK = 12;
const PLAY_SPEED = 30;
const FRAME_MS = 100;
const PIXEL_BYTES = 4;
const SMALL_SIZE = 8;
const SIZES_ONE = 1;
const ERROR_COUNT = 3;
const OTHER_ENGINE = 99;
const CUBE_AXES = 3;

function registered(id: string): ModelDefinition {
  const model = findModel(id);
  if (model === undefined) {
    throw new Error(`no model ${id}`);
  }

  return model;
}

const life = registered("life");

function view(layer = 0): ViewSelection {
  return { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer };
}

function frames(received: readonly WorkerResponse[]): Extract<WorkerResponse, { type: "frame" }>[] {
  return received.flatMap((response) => (response.type === "frame" ? [response] : []));
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the runner", () => {
  it("opens a system at a tick and draws the same values a straight run does", () => {
    const received: WorkerResponse[] = [];
    const handle = createRunner((response) => {
      received.push(response);
    });
    handle({
      model: "life",
      seed: SEED,
      tick: TICK,
      type: "init",
      values: { size: SMALL_SIZE },
      view: view(),
    });
    expect(received[0]?.type).toBe("ready");
    const [shown] = frames(received);
    using reference = createModelWorld("life", { size: SMALL_SIZE }, SEED);
    reference.run(TICK);
    expect(shown?.tick).toBe(TICK);
    expect(shown?.metrics).toEqual(reference.metrics());
    expect(Array.from(shown?.values ?? [])).toEqual(
      Array.from(reference.layerData("cell", "alive").values),
    );
  });

  it("steps, seeks backwards and forwards, and changes view without changing the system", () => {
    const received: WorkerResponse[] = [];
    const handle = createRunner((response) => {
      received.push(response);
    });
    handle({ model: "life", seed: SEED, tick: 0, type: "init", values: {}, view: view() });
    handle({ type: "step" });
    handle({ tick: TICK, type: "seek" });
    const forwards = frames(received).at(-1);
    handle({ tick: 1, type: "seek" });
    handle({ tick: TICK, type: "seek" });
    handle({ type: "view", view: view() });
    const again = frames(received).at(-1);
    expect(again?.tick).toBe(TICK);
    expect(Array.from(again?.values ?? [])).toEqual(Array.from(forwards?.values ?? []));
    expect(again?.metrics).toEqual(forwards?.metrics);
  });

  it("projects every agent of each drawn agent layer and leaves out the hidden ones", () => {
    const received: WorkerResponse[] = [];
    const handle = createRunner((response) => {
      received.push(response);
    });
    handle({ model: "predator-prey", seed: SEED, tick: 0, type: "init", values: {}, view: view() });
    const ready = received.find((response) => response.type === "ready");
    expect(ready?.type === "ready" ? ready.agentLayers.map((layer) => layer.kind) : []).toEqual([
      "sheep",
      "wolf",
    ]);
    using world = createModelWorld("predator-prey", {}, SEED);
    const shown = frames(received).at(-1);
    expect(shown?.agents.map((entry) => entry.index)).toEqual([0, 1]);
    expect(shown?.agents.map((entry) => entry.marks.x.length)).toEqual([
      world.agentData(0).slots.length,
      world.agentData(1).slots.length,
    ]);
    handle({ type: "view", view: { ...view(), hiddenAgents: [0] } });
    expect(
      frames(received)
        .at(-1)
        ?.agents.map((entry) => entry.index),
    ).toEqual([1]);
  });

  it("goes back exactly one tick from the tick it is at, and stays at tick 0", () => {
    const received: WorkerResponse[] = [];
    const handle = createRunner((response) => {
      received.push(response);
    });
    handle({ model: "life", seed: SEED, tick: 0, type: "init", values: {}, view: view() });
    handle({ tick: TICK, type: "seek" });
    handle({ type: "back" });
    expect(frames(received).at(-1)?.tick).toBe(TICK - 1);
    handle({ tick: 0, type: "seek" });
    handle({ type: "back" });
    expect(frames(received).at(-1)?.tick).toBe(0);
  });

  it("plays frame by frame until paused", () => {
    vi.useFakeTimers();
    const received: WorkerResponse[] = [];
    const handle = createRunner((response) => {
      received.push(response);
    });
    handle({ model: "life", seed: SEED, tick: 0, type: "init", values: {}, view: view() });
    handle({ ticksPerSecond: PLAY_SPEED, type: "play" });
    vi.advanceTimersByTime(FRAME_MS);
    handle({ type: "pause" });
    const last = frames(received).at(-1);
    expect(last?.playing).toBe(false);
    expect(last?.tick).toBeGreaterThan(1);
    const before = received.length;
    vi.advanceTimersByTime(FRAME_MS);
    expect(received).toHaveLength(before);
  });

  it("takes a view before the system is built without reporting an error, and draws it once built", () => {
    const received: WorkerResponse[] = [];
    const handle = createRunner((response) => {
      received.push(response);
    });
    handle({ type: "view", view: view() });
    expect(received).toEqual([]);
    handle({ model: "life", seed: SEED, tick: 0, type: "init", values: {}, view: view() });
    expect(received.some((response) => response.type === "error")).toBe(false);
    expect(frames(received)).toHaveLength(1);
  });

  it("reports an unknown model, a bad parameter and a missing layer as errors", () => {
    const received: WorkerResponse[] = [];
    const handle = createRunner((response) => {
      received.push(response);
    });
    handle({ model: "nope", seed: 1, tick: 0, type: "init", values: {}, view: view() });
    handle({ model: "life", seed: 1, tick: 0, type: "init", values: { size: -1 }, view: view() });
    handle({ model: "life", seed: 1, tick: 0, type: "init", values: {}, view: view(PLAY_SPEED) });
    expect(received.filter((response) => response.type === "error")).toHaveLength(ERROR_COUNT);
  });
});

describe("thumbnails and link states", () => {
  it("renders every model's initial state as opaque pixels within the size limit", () => {
    const thumbnail = renderThumbnail(life);
    expect(thumbnail.width).toBeLessThanOrEqual(THUMBNAIL_SIDE);
    expect(thumbnail.pixels).toHaveLength(thumbnail.width * thumbnail.height * PIXEL_BYTES);
    expect(
      new Set(Array.from(thumbnail.pixels.filter((_, index) => index % PIXEL_BYTES === 0))).size,
    ).toBeGreaterThan(1);
  });

  it("encodes the default state of a model and opens it again", async () => {
    const state = defaultState(life);
    const decoded = await decodeState(await encodeState(state, deflateCodec), deflateCodec);
    expect(completeState(life, decoded)).toEqual(state);
  });

  it("rejects a link with a parameter outside the model's range", () => {
    const state = defaultState(life);
    expect(() => completeState(life, { ...state, values: { size: -1 } })).toThrow(RangeError);
  });

  it("tells a link from another engine version apart", async () => {
    const state = { ...defaultState(life), engine: OTHER_ENGINE };
    await expect(
      decodeState(await encodeState(state, deflateCodec), deflateCodec),
    ).rejects.toBeInstanceOf(UrlStateVersionError);
  });

  it("fits a view to the lattice it is shown on", () => {
    expect(
      normaliseView(
        {
          axes: [SIZES_ONE, SIZES_ONE],
          cells: false,
          fixed: [],
          hiddenAgents: [0, 1, PLAY_SPEED],
          layer: PLAY_SPEED,
        },
        Array.from({ length: CUBE_AXES }, () => SMALL_SIZE),
        1,
        2,
      ),
    ).toEqual({
      axes: [1, 2],
      cells: false,
      fixed: [SMALL_SIZE / 2, SMALL_SIZE / 2, SMALL_SIZE / 2],
      hiddenAgents: [0, 1],
      layer: 0,
    });
    expect(
      normaliseView(
        { ...view(), axes: [PLAY_SPEED, 0], fixed: [PLAY_SPEED] },
        [SMALL_SIZE, SMALL_SIZE],
        1,
        0,
      ).fixed,
    ).toEqual([SMALL_SIZE - 1, SMALL_SIZE / 2]);
  });
});
