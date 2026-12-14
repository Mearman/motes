import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_LOOP_PRODUCT } from "@mearman/motes/document";
import type { ViewSelection, WorkerRequest, WorkerResponse } from "@mearman/motes/web";
import {
  TICK_STALLED_MESSAGE,
  TICK_WATCHDOG_MS,
  createRunnerWatchdog,
} from "../src/runtime/runner-watchdog.ts";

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
const MILLISECONDS_PER_SECOND = 1000;
const MICROSECONDS_PER_MILLISECOND = 1000;
const JUST_UNDER = TICK_WATCHDOG_MS - 1;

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

  it("allows the work budget's steps at a microsecond each, to the next whole second", () => {
    const allowedMicroseconds = TICK_WATCHDOG_MS * MICROSECONDS_PER_MILLISECOND;
    expect(allowedMicroseconds).toBeGreaterThanOrEqual(MAX_LOOP_PRODUCT);
    expect(allowedMicroseconds - MAX_LOOP_PRODUCT).toBeLessThan(
      MILLISECONDS_PER_SECOND * MICROSECONDS_PER_MILLISECOND,
    );
    expect(TICK_WATCHDOG_MS % MILLISECONDS_PER_SECOND).toBe(0);
  });

  it("says the model did not finish a tick", () => {
    expect(TICK_STALLED_MESSAGE).toContain("did not finish a tick");
  });

  it("stops the runner when a request is not answered in time, once", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(STEP);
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
    watchdog.sent(STEP);
    watchdog.received(frame(false));
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).not.toHaveBeenCalled();
  });

  it("keeps waiting through `ready`, since the ticks to the starting tick come after it", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(INIT);
    watchdog.received({
      agentLayers: [],
      axisSizes: [],
      globe: undefined,
      layers: [],
      modes: [],
      type: "ready",
    });
    vi.advanceTimersByTime(TICK_WATCHDOG_MS);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it("expects the next frame while playing, and stops expecting one after a pause is answered", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(PLAY);
    watchdog.received(frame(true));
    vi.advanceTimersByTime(JUST_UNDER);
    watchdog.received(frame(true));
    vi.advanceTimersByTime(JUST_UNDER);
    expect(stalled).not.toHaveBeenCalled();
    watchdog.sent({ type: "pause" });
    watchdog.received(frame(false));
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).not.toHaveBeenCalled();
  });

  it("still expects a frame after an answer that is not one while playing", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(PLAY);
    watchdog.received(frame(true));
    watchdog.sent({ entry: 0, type: "inspect" });
    watchdog.received({ cell: 0, centre: [], entry: 0, type: "inspection", values: [] });
    vi.advanceTimersByTime(TICK_WATCHDOG_MS);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it("stops expecting frames after an error", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(PLAY);
    watchdog.received(frame(true));
    watchdog.received(ERROR);
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).not.toHaveBeenCalled();
  });

  it("after a stall accepts only a new build, which it then watches", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    expect(watchdog.accepts(STEP)).toBe(true);
    watchdog.sent(STEP);
    vi.advanceTimersByTime(TICK_WATCHDOG_MS);
    expect(watchdog.accepts(STEP)).toBe(false);
    expect(watchdog.accepts(PLAY)).toBe(false);
    expect(watchdog.accepts(INIT)).toBe(true);
    watchdog.sent(INIT);
    expect(watchdog.accepts(STEP)).toBe(true);
    watchdog.received(frame(false));
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it("stops watching when disposed", () => {
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    watchdog.sent(STEP);
    watchdog.dispose();
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).not.toHaveBeenCalled();
  });
});
