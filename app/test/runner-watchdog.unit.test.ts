import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_LOOP_PRODUCT } from "@mearman/motes/document";
import type { ViewSelection, WorkerRequest, WorkerResponse } from "@mearman/motes/web";
import {
  TICK_STALLED_MESSAGE,
  TICK_WATCHDOG_MS,
  tickWatchdogMs,
  createRunnerWatchdog,
} from "../src/runtime/runner-watchdog.ts";
import { budgetFor } from "../../test/support/test-budget.ts";

const VIEW: ViewSelection = { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 };
const INIT: WorkerRequest = {
  model: "life",
  seed: 1,
  tick: 0,
  type: "init",
  values: {},
  view: VIEW,
};
const STEP: WorkerRequest = { type: "step" };
const PLAY: WorkerRequest = { ticksPerSecond: 10, type: "play" };
const ERROR: WorkerResponse = { message: "no", type: "error" };
const INSPECTION: WorkerResponse = {
  cell: 0,
  centre: [],
  entry: 0,
  space: 0,
  type: "inspection",
  values: [],
};
const READY: WorkerResponse = {
  agentLayers: [],
  layers: [],
  spaces: [{ axisSizes: [], globe: undefined, modes: [], space: { axes: [], kind: "cubic" } }],
  type: "ready",
};
/** The numbers of the requests a test sends, in order. */
const FIRST = 1;
const SECOND = 2;
const THIRD = 3;
const MILLISECONDS_PER_SECOND = 1000;
const MICROSECONDS_PER_MILLISECOND = 1000;
/** How many times slower than an idle machine the watchdog lets a tick run. */
const SHARED_MACHINE_SLOWDOWN = 10;
/** The ticks a build, a seek and a frame of a fast run are asked to compute. */
const BUILD_TICK = 3;
const SEEK_TICK = 9;
/** What one tick the watchdog waits for costs a test on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_TICK = 0.5;
const FAST_FRAME_TICKS = 3;
/** The frames the runner draws in a second. */
const FRAMES_PER_SECOND = 60;
const JUST_UNDER = TICK_WATCHDOG_MS - 1;
/** A build that opens later than tick 0, so its wait is longer than any one tick's. */
const BUILD: WorkerRequest = { ...INIT, tick: BUILD_TICK };
/** A request of every type. Keyed by the types of `WorkerRequest`, so a type added to it fails to compile until the watchdog is checked with it. */
const REQUESTS: {
  readonly [Type in WorkerRequest["type"]]: Extract<WorkerRequest, { type: Type }>;
} = {
  back: { type: "back" },
  digest: { key: 1, tick: SEEK_TICK, type: "digest" },
  init: { model: "life", seed: 1, tick: 0, type: "init", values: {}, view: VIEW },
  inspect: { entry: 0, type: "inspect" },
  pause: { type: "pause" },
  play: { ticksPerSecond: 10, type: "play" },
  seek: { tick: SEEK_TICK, type: "seek" },
  step: { type: "step" },
  trace: { key: 1, program: "", type: "trace" },
  view: { type: "view", view: VIEW },
};

/**
 * The runner's word that it has finished with a request.
 * @param id - The request's number.
 * @returns The response.
 */
function answered(id: number): WorkerResponse {
  return { id, type: "answered" };
}

/**
 * A frame the runner sent.
 * @param playing - Whether it is running.
 * @returns The response.
 */
function frame(playing: boolean): WorkerResponse {
  return {
    agents: [],
    depth: 1,
    digest: "0",
    height: 1,
    metrics: {},
    mode: "slice",
    playing,
    series: {},
    strokes: {
      colour: new Uint32Array(),
      total: 0,
      width: new Float32Array(),
      x0: new Float32Array(),
      x1: new Float32Array(),
      y0: new Float32Array(),
      y1: new Float32Array(),
      z0: new Float32Array(),
      z1: new Float32Array(),
    },
    tick: 0,
    ticks: new Float64Array(),
    type: "frame",
    values: new Float32Array(),
    view: VIEW,
    width: 1,
  };
}

describe("the runner's watchdog", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("allows the work budget's steps at a microsecond each, ten times over, to the next whole second", () => {
    const allowedMicroseconds = TICK_WATCHDOG_MS * MICROSECONDS_PER_MILLISECOND;
    const budgetMicroseconds = MAX_LOOP_PRODUCT * SHARED_MACHINE_SLOWDOWN;
    expect(allowedMicroseconds).toBeGreaterThanOrEqual(budgetMicroseconds);
    expect(allowedMicroseconds - budgetMicroseconds).toBeLessThan(
      MILLISECONDS_PER_SECOND * MICROSECONDS_PER_MILLISECOND,
    );
    expect(TICK_WATCHDOG_MS % MILLISECONDS_PER_SECOND).toBe(0);
  });

  it(
    "waits for each tick a request asks for: a build at a later tick, a seek and a fast play",
    { timeout: budgetFor(BUILD_TICK + SEEK_TICK + FAST_FRAME_TICKS, MS_PER_TICK) },
    () => {
      const stalled = vi.fn<() => void>();
      const watchdog = createRunnerWatchdog(stalled);
      watchdog.sent(FIRST, { ...INIT, tick: BUILD_TICK });
      vi.advanceTimersByTime(TICK_WATCHDOG_MS * (BUILD_TICK + 1) - 1);
      expect(stalled).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(stalled).toHaveBeenCalledTimes(1);
      const seeking = vi.fn<() => void>();
      const other = createRunnerWatchdog(seeking);
      other.sent(FIRST, { tick: SEEK_TICK, type: "seek" });
      vi.advanceTimersByTime(TICK_WATCHDOG_MS * (SEEK_TICK + 1) - 1);
      expect(seeking).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(seeking).toHaveBeenCalledTimes(1);
      const playing = vi.fn<() => void>();
      const fast = createRunnerWatchdog(playing);
      fast.sent(FIRST, { ticksPerSecond: FAST_FRAME_TICKS * FRAMES_PER_SECOND, type: "play" });
      vi.advanceTimersByTime(TICK_WATCHDOG_MS * FAST_FRAME_TICKS - 1);
      expect(playing).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(playing).toHaveBeenCalledTimes(1);
    },
  );

  it("waits a tick at a time for a move that says how far it has got", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, { ...INIT, tick: BUILD_TICK });
    watchdog.received({ target: BUILD_TICK, tick: 1, type: "seeking" });
    vi.advanceTimersByTime(JUST_UNDER);
    expect(stalled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it("waits for a tick far off without its timer overflowing", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, { tick: Number.MAX_SAFE_INTEGER, type: "seek" });
    vi.advanceTimersByTime(TICK_WATCHDOG_MS);
    expect(stalled).not.toHaveBeenCalled();
  });

  it("says the model did not finish a tick", () => {
    expect(TICK_STALLED_MESSAGE).toContain("did not finish a tick");
  });

  it("stops the runner when a request is not answered in time, once", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, STEP);
    vi.advanceTimersByTime(JUST_UNDER);
    expect(stalled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stalled).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it("is satisfied by an answer to the request", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, STEP);
    watchdog.received(frame(false));
    watchdog.received(answered(FIRST));
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).not.toHaveBeenCalled();
  });

  it("keeps waiting through `ready`, since the ticks to the starting tick come after it", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, INIT);
    watchdog.received(READY);
    vi.advanceTimersByTime(TICK_WATCHDOG_MS);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it("expects the next frame while playing, and stops expecting one after a pause is answered", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, PLAY);
    watchdog.received(frame(true));
    watchdog.received(answered(FIRST));
    vi.advanceTimersByTime(JUST_UNDER);
    watchdog.received(frame(true));
    vi.advanceTimersByTime(JUST_UNDER);
    expect(stalled).not.toHaveBeenCalled();
    watchdog.sent(SECOND, { type: "pause" });
    watchdog.received(frame(false));
    watchdog.received(answered(SECOND));
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).not.toHaveBeenCalled();
  });

  it("gives a request sent while playing its whole time, though the next frame was due", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, PLAY);
    watchdog.received(frame(true));
    watchdog.received(answered(FIRST));
    vi.advanceTimersByTime(JUST_UNDER);
    watchdog.sent(SECOND, STEP);
    vi.advanceTimersByTime(JUST_UNDER);
    expect(stalled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it("still expects a frame after an answer that is not one while playing", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, PLAY);
    watchdog.received(frame(true));
    watchdog.received(answered(FIRST));
    watchdog.sent(SECOND, { entry: 0, type: "inspect" });
    watchdog.received(INSPECTION);
    watchdog.received(answered(SECOND));
    vi.advanceTimersByTime(TICK_WATCHDOG_MS);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it("stops expecting frames after an error", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, PLAY);
    watchdog.received(frame(true));
    watchdog.received(answered(FIRST));
    watchdog.received(ERROR);
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).not.toHaveBeenCalled();
  });

  it("after a stall accepts only a new build, which it then watches", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    expect(watchdog.accepts(STEP)).toBe(true);
    watchdog.sent(FIRST, STEP);
    vi.advanceTimersByTime(TICK_WATCHDOG_MS);
    expect(watchdog.accepts(STEP)).toBe(false);
    expect(watchdog.accepts(PLAY)).toBe(false);
    expect(watchdog.accepts(INIT)).toBe(true);
    watchdog.sent(SECOND, INIT);
    expect(watchdog.accepts(STEP)).toBe(true);
    watchdog.received(frame(false));
    watchdog.received(answered(SECOND));
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it("stops watching when disposed", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, STEP);
    watchdog.dispose();
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).not.toHaveBeenCalled();
  });

  for (const [type, earlier] of Object.entries(REQUESTS)) {
    it(`keeps waiting for a build whatever answers a ${type} request sent before it`, () => {
      for (const late of [frame(false), frame(true), READY, ERROR, INSPECTION]) {
        const stalled = vi.fn<() => void>();
        const watchdog = createRunnerWatchdog(stalled);
        watchdog.sent(FIRST, earlier);
        watchdog.sent(SECOND, BUILD);
        watchdog.received(late);
        watchdog.received(answered(FIRST));
        vi.advanceTimersByTime(TICK_WATCHDOG_MS * (BUILD_TICK + 1) - 1);
        expect(stalled, late.type).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(stalled, late.type).toHaveBeenCalledTimes(1);
      }
    });

    if (type !== "init") {
      it(`keeps waiting for a build whose program loads while a ${type} request sent after it is answered`, () => {
        for (const overtaking of [frame(false), ERROR, INSPECTION]) {
          const stalled = vi.fn<() => void>();
          const watchdog = createRunnerWatchdog(stalled);
          watchdog.sent(FIRST, BUILD);
          watchdog.sent(SECOND, earlier);
          watchdog.received(overtaking);
          watchdog.received(answered(SECOND));
          vi.advanceTimersByTime(TICK_WATCHDOG_MS * (BUILD_TICK + 1) - 1);
          expect(stalled, overtaking.type).not.toHaveBeenCalled();
          vi.advanceTimersByTime(1);
          expect(stalled, overtaking.type).toHaveBeenCalledTimes(1);
        }
      });
    }

    it(`waits for nothing once a ${type} request is answered with nothing drawn`, () => {
      const stalled = vi.fn<() => void>();
      const watchdog = createRunnerWatchdog(stalled);
      watchdog.sent(FIRST, earlier);
      watchdog.received(answered(FIRST));
      vi.advanceTimersByTime(TICK_WATCHDOG_MS * (SEEK_TICK + 1));
      expect(stalled).not.toHaveBeenCalled();
    });
  }

  it("does not put off the end of a hung runner's wait when it is asked for more", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, STEP);
    vi.advanceTimersByTime(JUST_UNDER);
    watchdog.sent(SECOND, STEP);
    vi.advanceTimersByTime(1);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  for (const [name, first, second] of [
    ["a seek that overtakes a build whose program loads", INIT, REQUESTS.seek],
    ["a build still computing when a later one is sent", { ...INIT, tick: SEEK_TICK }, INIT],
    ["a seek still computing when a step is sent", REQUESTS.seek, STEP],
  ] as const) {
    it(`gives the runner the time of the longest request it may be computing: ${name}`, () => {
      const stalled = vi.fn<() => void>();
      const watchdog = createRunnerWatchdog(stalled);
      watchdog.sent(FIRST, first);
      watchdog.sent(SECOND, second);
      vi.advanceTimersByTime(TICK_WATCHDOG_MS * (SEEK_TICK + 1) - 1);
      expect(stalled).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(stalled).toHaveBeenCalledTimes(1);
    });
  }

  it("stops waiting for a build once a later one is answered, though its program never loads", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(FIRST, INIT);
    watchdog.sent(SECOND, BUILD);
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * (BUILD_TICK + 1) - 1);
    expect(stalled).not.toHaveBeenCalled();
    watchdog.received(answered(SECOND));
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).not.toHaveBeenCalled();
  });

  it("while held waits for nothing, and once released for every request sent meanwhile and not answered", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.hold();
    watchdog.sent(FIRST, STEP);
    watchdog.received(answered(FIRST));
    watchdog.sent(SECOND, BUILD);
    watchdog.sent(THIRD, STEP);
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * SEEK_TICK);
    expect(stalled).not.toHaveBeenCalled();
    watchdog.release();
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * (BUILD_TICK + 1) - 1);
    expect(stalled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it("waits longer for a tick of a model written in Python than of one written in TypeScript", () => {
    expect(tickWatchdogMs("typescript")).toBe(TICK_WATCHDOG_MS);
    expect(tickWatchdogMs("python")).toBeGreaterThan(TICK_WATCHDOG_MS);
  });
});
