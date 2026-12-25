import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Engine from "@mearman/motes-wasm";
import type { ViewSelection, WorkerResponse } from "@mearman/motes/web";
import { budgetFor } from "../../test/support/test-budget.ts";
import { createRunner } from "../src/runner.ts";

/** The top speed of the stage's slider, at which a frame draws several ticks: the runner draws at most 60 frames a second. */
const TOP_SPEED = 240;
/** The ticks one frame draws at the top speed. */
const TICKS_PER_FRAME = 4;
/** The frames a check of a playing run lets the run draw before it pauses. */
const FRAMES_PLAYED = 3;
/** Far longer than a playing run takes to draw another frame at any speed, so a run that went on after a pause would have drawn several. */
const LONG_AFTER_MS = 60_000;
/** The tick at which a world of the check that fails a tick throws: one inside the second frame's ticks at the top speed, which a timer of the worker computes. */
const FAILING_TICK = TICKS_PER_FRAME + 2;
/** What the failing tick throws, as the engine does for a tick past its work budget. */
const FAILURE = "a tick ran past its work budget";
/** The ticks of a check: the most any check below steps, with the frames it draws. */
const TICKS = FRAMES_PLAYED * TICKS_PER_FRAME + 1;
/** What one tick of a small Game of Life and its frame cost on an idle host, in milliseconds, the slowest of repeated runs. */
const MS_PER_TICK = 5;

/** The tick at which every world built from now on fails, or undefined for worlds that do not fail. */
let failAt: number | undefined;

// The engine's worlds, each of which throws at `failAt` when that is set: a model whose tick fails while it plays, as one past its work budget does.
vi.mock("@mearman/motes-wasm", async (importOriginal) => {
  const engine = await importOriginal<typeof Engine>();

  return {
    ...engine,
    createModelWorld: (...args: Parameters<typeof engine.createModelWorld>) => {
      const world = engine.createModelWorld(...args);
      const step = world.step.bind(world);
      const failing = failAt;
      if (failing !== undefined) {
        vi.spyOn(world, "step").mockImplementation(() => {
          if (world.tick + 1 === failing) {
            throw new Error(FAILURE);
          }
          step();
        });
      }

      return world;
    },
  };
});

const VIEW: ViewSelection = { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 };

/**
 * A runner with a small Game of Life built, and what it has said since.
 * @returns The runner's handler, and its responses in order.
 */
function built(): {
  readonly handle: ReturnType<typeof createRunner>;
  readonly received: WorkerResponse[];
} {
  const received: WorkerResponse[] = [];
  const handle = createRunner((response) => {
    received.push(response);
  });
  handle({ model: "life", seed: 1, tick: 0, type: "init", values: { size: 8 }, view: VIEW });
  received.length = 0;

  return { handle, received };
}

function frames(received: readonly WorkerResponse[]): Extract<WorkerResponse, { type: "frame" }>[] {
  return received.flatMap((response) => (response.type === "frame" ? [response] : []));
}

beforeEach(() => {
  vi.useFakeTimers();
  failAt = undefined;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the runner's play loop", () => {
  it(
    "says the run plays from the frame that answers the play, before its first tick, to the frame that answers the pause",
    { timeout: budgetFor(TICKS, MS_PER_TICK) },
    () => {
      const { handle, received } = built();
      handle({ ticksPerSecond: TOP_SPEED, type: "play" });
      // The play is answered before any tick is computed, so a page whose world takes long over a tick does not show the run paused while it plays.
      expect(frames(received)).toEqual([expect.objectContaining({ playing: true, tick: 0 })]);
      for (let frame = 0; frame < FRAMES_PLAYED * TICKS_PER_FRAME; frame++) {
        vi.advanceTimersToNextTimer();
      }
      const played = frames(received);
      expect(played.at(-1)?.tick).toBe(FRAMES_PLAYED * TICKS_PER_FRAME);
      expect(played.map((shown) => shown.playing)).toEqual(played.map(() => true));
      handle({ type: "pause" });
      expect(frames(received).at(-1)?.playing).toBe(false);
    },
  );

  it(
    "stops at the end of the tick under way when paused, though a frame draws several ticks",
    { timeout: budgetFor(TICKS, MS_PER_TICK) },
    () => {
      const { handle, received } = built();
      handle({ ticksPerSecond: TOP_SPEED, type: "play" });
      // One task of the worker: the pause is posted while it runs, however long its tick takes, and is handled when it ends.
      vi.advanceTimersToNextTimer();
      handle({ type: "pause" });
      const paused = frames(received).at(-1);
      expect(paused).toEqual(expect.objectContaining({ playing: false, tick: 1 }));
      const answered = received.length;
      vi.advanceTimersByTime(LONG_AFTER_MS);
      expect(received).toHaveLength(answered);
    },
  );

  it(
    "answers a tick that fails while the run plays with its error, and stops",
    { timeout: budgetFor(TICKS, MS_PER_TICK) },
    () => {
      failAt = FAILING_TICK;
      const { handle, received } = built();
      handle({ ticksPerSecond: TOP_SPEED, type: "play" });
      // The tick runs in a timer of the worker's, where a throw would escape every request's handler and end the worker's script.
      for (let tick = 0; tick < FAILING_TICK; tick++) {
        vi.advanceTimersToNextTimer();
      }
      expect(received.at(-1)).toEqual({
        message: FAILURE,
        tick: FAILING_TICK - 1,
        type: "error",
      });
      const answered = received.length;
      vi.advanceTimersByTime(LONG_AFTER_MS);
      expect(received).toHaveLength(answered);
    },
  );
});
