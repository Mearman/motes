import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import type {
  FrameResponse,
  SentRequest,
  Trace,
  ViewSelection,
  WorkerRequest,
  WorkerResponse,
} from "@mearman/motes/web";
import { templateOf } from "../../test/support/documents.ts";
import { msPerTick } from "../../test/support/model-costs.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { TICK_WATCHDOG_MS, createRunnerWatchdog } from "../src/runtime/runner-watchdog.ts";
import type { BuildWorld } from "../src/runtime/printed-model.ts";
import { NOTHING_INSPECTED } from "../src/runtime/trace-step.ts";
import { rulesOf, tracedProgram } from "../src/runtime/traced-program.ts";
import { serveRunner } from "../src/worker/serve-runner.ts";

const VIEW: ViewSelection = { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 };
const TICK = 2;
/** The side of the lattice built, in cells. */
const SIZE = 8;
/** A picture entry other than the first. */
const INSPECTED = 9;
const BUILD: Extract<WorkerRequest, { type: "init" }> = {
  model: "life",
  seed: 1,
  tick: 0,
  type: "init",
  values: { size: SIZE },
  view: VIEW,
};
/** A request of every type. Keyed by the types of `WorkerRequest`, so a type added to it fails to compile until its answer is checked. */
const REQUESTS: {
  readonly [Type in WorkerRequest["type"]]: Extract<WorkerRequest, { type: Type }>;
} = {
  back: { type: "back" },
  digest: { key: 1, tick: TICK, type: "digest" },
  init: BUILD,
  inspect: { entry: 0, type: "inspect" },
  pause: { type: "pause" },
  play: { ticksPerSecond: 1, type: "play" },
  seek: { tick: TICK, type: "seek" },
  step: { type: "step" },
  trace: { key: 1, program: "", type: "trace" },
  view: { type: "view", view: VIEW },
};

const buildLife: BuildWorld = (seed, values) => createModelWorld("life", values ?? {}, seed);

/** A program being loaded, which a test ends when it chooses. */
interface Loading {
  readonly finish: (build: BuildWorld) => void;
  readonly refuse: (error: Error) => void;
}

/**
 * The served runner, whose programs load when the test says.
 * @returns A function that numbers a request, sends it and returns its number, the handler of a raw message, what the runner has said, and the programs it is loading by their source.
 */
function served(): {
  readonly send: (request: WorkerRequest) => number;
  readonly receive: (data: unknown) => void;
  readonly received: WorkerResponse[];
  readonly loading: ReadonlyMap<string, Loading>;
} {
  const received: WorkerResponse[] = [];
  const loading = new Map<string, Loading>();
  const receive = serveRunner(
    (response) => {
      received.push(response);
    },
    {
      load: async (source) =>
        new Promise((resolve, reject) => {
          loading.set(source, { finish: resolve, refuse: reject });
        }),
    },
  );
  let numbered = 0;

  return {
    loading,
    receive,
    received,
    send: (request) => {
      numbered += 1;
      const sent: SentRequest = { ...request, id: numbered };
      receive(sent);

      return numbered;
    },
  };
}

/**
 * What the runner said: the type of each response, or the number of the request an `answered` names.
 * @param received - The responses.
 * @returns One entry a response.
 */
function said(received: readonly WorkerResponse[]): readonly (number | string)[] {
  return received.map((response) => (response.type === "answered" ? response.id : response.type));
}

/** The last frame drawn. */
function frameOf(received: readonly WorkerResponse[]): FrameResponse | undefined {
  return received.findLast((response) => response.type === "frame");
}

/** Lets every program that has loaded be built, and its build be answered. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the served runner", () => {
  for (const [type, request] of Object.entries(REQUESTS)) {
    it(`answers a ${type} request by its number, once and after what it has to say to it`, async () => {
      const { received, send } = served();
      send(BUILD);
      received.length = 0;
      const id = send(request);
      await settle();
      const heard = said(received);
      expect(heard.filter((entry) => typeof entry === "number")).toEqual([id]);
      expect(heard.indexOf(id)).toBeGreaterThan(0);
      // A run that has begun goes on to draw as time passes.
      expect(heard.slice(heard.indexOf(id) + 1)).toEqual(type === "play" ? ["frame"] : []);
    });

    it(`answers a ${type} request sent before any system is built`, async () => {
      const { received, send } = served();
      const id = send(request);
      await settle();
      expect(said(received).at(-1)).toBe(id);
      expect(said(received).filter((entry) => typeof entry === "number")).toEqual([id]);
    });
  }

  it("answers a request it refuses, after the error, and refuses a message with no number", () => {
    const { receive, received } = served();
    receive({ id: TICK, type: "nope" });
    expect(said(received)).toEqual(["error", TICK]);
    for (const data of [null, {}, { type: "step" }, { id: "1", type: "step" }]) {
      expect(() => {
        receive(data);
      }).toThrow(TypeError);
    }
  });

  it("answers a build only once its program has loaded and its system is drawn, and the requests that overtake it before", async () => {
    const { loading, received, send } = served();
    const build = send({ ...BUILD, source: "a" });
    await settle();
    const view = send(REQUESTS.view);
    expect(said(received)).toEqual([view]);
    loading.get("a")?.finish(buildLife);
    await settle();
    expect(said(received)).toEqual([view, "ready", "frame", build]);
  });

  it(
    "gives the digest of a tick that is not the stage's, and leaves the stage where it is",
    { timeout: budgetFor(TICK + 1, msPerTick("life")) },
    () => {
      const { received, send } = served();
      send(BUILD);
      const digests = Array.from({ length: TICK + 1 }, (_, tick) => {
        received.length = 0;
        send({ tick, type: "seek" });

        return frameOf(received)?.digest;
      });
      send({ tick: 1, type: "seek" });
      for (const [tick, digest] of digests.entries()) {
        received.length = 0;
        send({ key: tick, tick, type: "digest" });
        expect(received[0]).toEqual({ digest, key: tick, type: "digest" });
      }
      received.length = 0;
      send(REQUESTS.view);
      expect(frameOf(received)).toMatchObject({ digest: digests[1], tick: 1 });
    },
  );

  it("gives no digest without a system, and waits for the build asked for before it", async () => {
    const { loading, received, send } = served();
    const before = send(REQUESTS.digest);
    expect(received).toEqual([
      { digest: undefined, key: REQUESTS.digest.key, type: "digest" },
      { id: before, type: "answered" },
    ]);
    received.length = 0;
    const build = send({ ...BUILD, source: "a" });
    await settle();
    const digest = send(REQUESTS.digest);
    expect(received).toEqual([]);
    loading.get("a")?.finish(buildLife);
    await settle();
    expect(said(received)).toEqual(["ready", "frame", build, "digest", digest]);
  });

  it("goes on playing after a digest", async () => {
    const { received, send } = served();
    send(BUILD);
    send({ ticksPerSecond: 1, type: "play" });
    send(REQUESTS.digest);
    received.length = 0;
    await vi.advanceTimersByTimeAsync(TICK_WATCHDOG_MS);
    expect(frameOf(received)?.playing).toBe(true);
  });

  describe("asked to trace a rule", () => {
    /** The template of the system built, which has a compiled model of its own. */
    const document = templateOf("life");
    const [rule] = rulesOf(document);
    if (rule === undefined) {
      throw new Error("life has a rule");
    }
    const { probes, program } = tracedProgram(document, rule.path);
    const trace = { key: 1, program, type: "trace" } as const;
    const traceIn = (received: readonly WorkerResponse[]): Trace | undefined =>
      received.find((response) => response.type === "trace")?.trace;

    it.each([0, INSPECTED])(
      "tells what it does in the cell of entry %i, inspected, in the tick after the stage's, and leaves the stage where it is",
      { timeout: budgetFor(TICK + 1, msPerTick("life")) },
      async (entry) => {
        const { received, send } = served();
        send(BUILD);
        send(REQUESTS.seek);
        const before = frameOf(received);
        send({ entry, type: "inspect" });
        received.length = 0;
        send(trace);
        await vi.waitUntil(() => traceIn(received) !== undefined);
        const told = traceIn(received);
        if (told?.outcome !== "traced") {
          throw new Error(told?.reason);
        }
        expect(told).toMatchObject({ omitted: 0, tick: TICK, visited: SIZE * SIZE });
        expect(told.visits.map(({ slot }) => slot)).toEqual([entry]);
        const steps = told.visits[0]?.steps ?? [];
        expect(steps.length).toBeGreaterThan(0);
        expect(steps.every(({ probe }) => probes[probe] !== undefined)).toBe(true);
        received.length = 0;
        send(REQUESTS.view);
        expect(frameOf(received)?.digest).toBe(before?.digest);
        expect(frameOf(received)?.tick).toBe(TICK);
      },
    );

    it("refuses it without a cell inspected in the system on the stage, and for a program that does not load", async () => {
      const { received, send } = served();
      const refusals: string[] = [];
      const ask = async (asked: WorkerRequest): Promise<void> => {
        received.length = 0;
        send(asked);
        await vi.waitUntil(() => traceIn(received) !== undefined);
        const told = traceIn(received);
        refusals.push(told?.outcome === "refused" ? told.reason : "traced");
      };
      await ask(trace);
      send(BUILD);
      await ask(trace);
      send(REQUESTS.inspect);
      await ask(REQUESTS.trace);
      send(BUILD);
      await ask(trace);
      expect(refusals).toEqual([
        NOTHING_INSPECTED,
        NOTHING_INSPECTED,
        "the program has no import of the model API",
        NOTHING_INSPECTED,
      ]);
      received.length = 0;
      send(REQUESTS.step);
      expect(frameOf(received)?.tick).toBe(1);
    });
  });

  it("answers a build whose program fails to load, or fails to build", async () => {
    const { loading, received, send } = served();
    const refused = send({ ...BUILD, source: "a" });
    await settle();
    loading.get("a")?.refuse(new Error("no program"));
    await settle();
    expect(said(received)).toEqual(["error", refused]);
    received.length = 0;
    const failed = send({ ...BUILD, source: "b" });
    await settle();
    loading.get("b")?.finish(() => {
      throw new Error("no world");
    });
    await settle();
    expect(said(received)).toEqual(["error", failed]);
  });

  it("answers a build that a later one replaced with nothing drawn, whether its program loads or not", async () => {
    const { loading, received, send } = served();
    const loads = send({ ...BUILD, source: "a" });
    const fails = send({ ...BUILD, source: "b" });
    const last = send({ ...BUILD, source: "c" });
    await settle();
    loading.get("c")?.finish(buildLife);
    await settle();
    expect(said(received)).toEqual(["ready", "frame", last]);
    received.length = 0;
    loading.get("a")?.finish(buildLife);
    loading.get("b")?.refuse(new Error("no program"));
    await settle();
    expect(received).toHaveLength(2);
    expect(new Set(said(received))).toEqual(new Set([loads, fails]));
  });
});

describe("the watchdog over the served runner", () => {
  it("stops a build that never ends, whose predecessor's frame arrives after it was sent", () => {
    const { received, send } = served();
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    const first = send(BUILD);
    watchdog.sent(first, BUILD);
    // The page sends the second build before it has heard of the first, and the runner never comes back from it.
    watchdog.sent(first + 1, BUILD);
    for (const late of received) {
      watchdog.received(late);
    }
    vi.advanceTimersByTime(TICK_WATCHDOG_MS);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it("leaves alone a runner that has finished every request, those that draw nothing included", async () => {
    const { loading, received, send } = served();
    const stalled = vi.fn<() => void>();
    const watchdog = createRunnerWatchdog(stalled);
    for (const request of [
      REQUESTS.view,
      { ...BUILD, source: "a" },
      { ...BUILD, source: "b" },
      REQUESTS.view,
      REQUESTS.step,
    ]) {
      watchdog.sent(send(request), request);
    }
    await settle();
    loading.get("a")?.finish(buildLife);
    loading.get("b")?.finish(buildLife);
    await settle();
    for (const response of received) {
      watchdog.received(response);
    }
    vi.advanceTimersByTime(TICK_WATCHDOG_MS * 2);
    expect(stalled).not.toHaveBeenCalled();
  });
});
