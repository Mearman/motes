import { describe, expect, it } from "vitest";
import type { ViewSelection, WorkerRequest, WorkerResponse } from "@mearman/motes/web";
import { createRunner } from "../src/runner.ts";

const SEED = 3;
const TARGET = 6;
/** A clock that moves this far at every reading makes each slice of a move end after one tick. */
const LONGER_THAN_A_SLICE = 1000;
const VIEW: ViewSelection = { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 };

/** A runner of the life model whose moves to a tick yield after `slice` of them, and what it says. */
function runner(slice: "every tick" | "never"): {
  readonly received: WorkerResponse[];
  readonly ask: (request: WorkerRequest) => Promise<void>;
} {
  const received: WorkerResponse[] = [];
  let time = 0;
  const handle = createRunner(
    (response) => {
      received.push(response);
    },
    {
      now: () => {
        time += slice === "never" ? 0 : LONGER_THAN_A_SLICE;

        return time;
      },
    },
  );

  return {
    ask: async (request) =>
      new Promise((resolve) => {
        handle(request, resolve);
      }),
    received,
  };
}

function build(tick: number): WorkerRequest {
  return { model: "life", seed: SEED, tick, type: "init", values: {}, view: VIEW };
}

function frames(received: readonly WorkerResponse[]): Extract<WorkerResponse, { type: "frame" }>[] {
  return received.flatMap((response) => (response.type === "frame" ? [response] : []));
}

function reached(received: readonly WorkerResponse[]): readonly number[] {
  return received.flatMap((response) => (response.type === "seeking" ? [response.tick] : []));
}

describe("a long move to a tick", () => {
  it("says each tick it has reached and arrives at the world a move in one go reaches", async () => {
    const sliced = runner("every tick");
    await sliced.ask(build(TARGET));
    const whole = runner("never");
    await whole.ask(build(TARGET));

    expect(reached(sliced.received)).toEqual(Array.from({ length: TARGET - 1 }, (_, at) => at + 1));
    expect(reached(whole.received)).toEqual([]);
    expect(frames(sliced.received).map((frame) => [frame.tick, frame.digest])).toEqual(
      frames(whole.received).map((frame) => [frame.tick, frame.digest]),
    );
  });

  it("stops at the tick reached on a pause, and answers the build it ended", async () => {
    const { ask, received } = runner("every tick");
    const built = ask(build(TARGET));
    await ask({ type: "pause" });
    await built;

    expect(frames(received).map((frame) => frame.tick)).toEqual([1]);
    expect(reached(received)).toEqual([1]);
  });

  it("gives way to a later move, which starts from the nearest state", async () => {
    const { ask, received } = runner("every tick");
    const built = ask(build(TARGET));
    await ask({ tick: 0, type: "seek" });
    await built;

    expect(frames(received).map((frame) => frame.tick)).toEqual([0]);
  });

  it("answers a digest asked for while it is under way once it has arrived", async () => {
    const { ask, received } = runner("every tick");
    const built = ask(build(TARGET));
    await ask({ key: 1, tick: TARGET, type: "digest" });
    await built;

    const [frame] = frames(received);
    expect(received.flatMap((r) => (r.type === "digest" ? [r.digest] : []))).toEqual([
      frame?.digest,
    ]);
  });
});
