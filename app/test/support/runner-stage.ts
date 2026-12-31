import type { ModelWorld } from "@mearman/motes-wasm";
import { defaultCamera, parseResponse } from "@mearman/motes/web";
import type {
  FrameResponse,
  InspectionResponse,
  ViewMode,
  ViewSelection,
  WorkerRequest,
  WorkerResponse,
} from "@mearman/motes/web";
import { createRunner } from "../../src/runner.ts";

// A runner a test speaks to as the page does.

export const SEED = 5;
export const VIEWED_SEGMENT = 1;

/** A runner and what it said, as the page reads it. */
export interface Stage {
  readonly ask: (request: WorkerRequest) => WorkerResponse;
}

/**
 * The view of a layer in a mode, as a link with no more than that carries it.
 * @param layer - The layer.
 * @param mode - The mode.
 * @returns The view.
 */
export function viewOf(layer: number, mode: ViewMode): ViewSelection {
  return {
    axes: [0, 1],
    cells: true,
    // Of a ring's segment the whole shell, with every mote on it.
    cutaway: "exterior",
    fixed: [],
    hiddenAgents: [],
    layer,
    segment: VIEWED_SEGMENT,
    ...(mode === "slice"
      ? {}
      : { world: { axes: [0, 1, 2], camera: defaultCamera(mode), clip: undefined, mode } }),
  };
}

/**
 * Opens a world in the runner.
 * @param build - Builds the world.
 * @param tick - The tick it opens at.
 * @returns The runner, whose answers to a request are read as the page reads them.
 */
export async function staged(
  build: (seed: number) => ModelWorld,
  tick = 0,
): Promise<Stage & { readonly opened: readonly WorkerResponse[] }> {
  const received: WorkerResponse[] = [];
  let answered: () => void = () => undefined;
  const drawn = new Promise<void>((resolve) => {
    answered = resolve;
  });
  const handle = createRunner(
    (response) => {
      received.push(parseResponse(structuredClone(response)));
      if (response.type !== "ready") {
        answered();
      }
    },
    { load: () => build },
  );
  handle({
    model: "tiers",
    seed: SEED,
    source: "",
    tick,
    type: "init",
    values: {},
    view: viewOf(0, "slice"),
  });
  await drawn;
  const failure = received.find((response) => response.type === "error");
  if (failure !== undefined) {
    throw new Error(JSON.stringify(failure));
  }

  return {
    ask: (request) => {
      received.length = 0;
      handle(request);
      const last = received.at(-1);
      if (last === undefined) {
        throw new Error(`the runner did not answer ${request.type}`);
      }

      return last;
    },
    opened: [...received],
  };
}

export function framed({ ask }: Stage, view: ViewSelection): FrameResponse {
  const answer = ask({ type: "view", view });
  if (answer.type !== "frame") {
    throw new Error(`the runner answered ${JSON.stringify(answer)}`);
  }

  return answer;
}

export function inspected({ ask }: Stage, entry: number): InspectionResponse {
  const answer = ask({ entry, type: "inspect" });
  if (answer.type !== "inspection") {
    throw new Error(`the runner answered ${JSON.stringify(answer)}`);
  }

  return answer;
}

/** What the runner says it offers. */
export type Ready = Extract<WorkerResponse, { type: "ready" }>;

export function readyIn({ opened }: { readonly opened: readonly WorkerResponse[] }): Ready {
  const ready = opened.find((response) => response.type === "ready");
  if (ready === undefined) {
    throw new Error("the runner offered nothing");
  }

  return ready;
}
