// @vitest-environment jsdom
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeExperiment } from "../src/experiments/codec.ts";
import { ExperimentPage } from "../src/experiments/components/experiment-page.tsx";
import { PRESETS } from "../src/experiments/presets.ts";
import type { ProgramRequest } from "../src/experiments/program-runs.ts";
import { expectFailedDownloads, pythonStartFailure } from "../src/runtime/python-start.ts";
import { approveCode } from "../src/runtime/run-approval.ts";
import { control, mount, press } from "./support/mount.ts";
import type { Mounted } from "./support/mount.ts";

/** Code outside the block dialect, which a worker of the page's runs. */
const SOURCE = "from motes.model import model\nimport math\n";
/** How long a turn of waiting lets the page's timers run, in milliseconds; the test's own limit ends a wait for what never comes. */
const TURN_MS = 20;

/** What each worker the page starts answers every request with, in the order they start: an error, or nothing from a worker whose script did not load. */
let answers: (string | undefined)[] = [];

/** Stands in for a worker of programs. */
class ProgramWorker extends EventTarget {
  private readonly answer = answers.shift();

  /**
   * Takes a request and refuses it.
   * @param request - The request.
   */
  postMessage(request: Readonly<Pick<ProgramRequest, "id">>): void {
    const { answer } = this;
    queueMicrotask(() => {
      this.dispatchEvent(
        answer === undefined
          ? new Event("error")
          : new MessageEvent("message", {
              data: { id: request.id, kind: "error", message: answer },
            }),
      );
    });
  }

  /** Stops the worker, which holds nothing. */
  terminate(): void {
    this.dispatchEvent(new Event("terminated"));
  }
}

/** What a browser tells a worker of a rejection nothing handled, which jsdom has no event for. */
class Unhandled extends Event {
  /**
   * Makes the event.
   * @param reason - What the promise was rejected with.
   */
  constructor(readonly reason: unknown) {
    super("unhandledrejection", { cancelable: true });
  }
}

let page: Mounted;

async function shown(title: string): Promise<void> {
  if (page.container.querySelector("h1")?.textContent === title) {
    return;
  }
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, TURN_MS);
    });
  });
  await shown(title);
}

async function openOn(replies: readonly (string | undefined)[]): Promise<void> {
  const [preset] = PRESETS;
  if (preset === undefined) {
    throw new Error("there is no worked example");
  }
  answers = [...replies];
  vi.stubGlobal("Worker", ProgramWorker);
  approveCode(SOURCE);
  const state = await encodeExperiment({
    ...preset.experiment,
    model: { kind: "source", source: SOURCE },
  });
  page = mount(createElement(ExperimentPage, { route: { kind: "experiment", state } }));
}

afterEach(() => {
  page.unmount();
  vi.unstubAllGlobals();
});

describe("an experiment whose model does not open", () => {
  it("says Python could not be downloaded, not that the model is at fault, and tries again with another worker", async () => {
    await openOn([pythonStartFailure(new TypeError("Failed to fetch")), "no such name"]);
    await shown("Python could not be downloaded");
    await press(page.container, "Try again");
    await shown("This model does not run");
    expect(page.container.textContent).toContain("no such name");
    expect(control(page.container, "Try again")).toBeUndefined();
  });

  it("offers another try after a worker whose script did not load, without a message it did not give", async () => {
    await openOn([undefined]);
    await shown("This model could not be loaded");
    expect(control(page.container, "Try again")).toBeDefined();
    expect(page.container.textContent).not.toContain("undefined");
  });
});

describe("a worker that starts Python", () => {
  it("leaves no uncaught error of a download the start already reports, and every other one", () => {
    const worker = new EventTarget();
    expectFailedDownloads(worker);
    const uncaught = (reason: unknown): boolean => worker.dispatchEvent(new Unhandled(reason));
    expect(uncaught(new TypeError("Failed to fetch"))).toBe(false);
    expect(uncaught(new TypeError("x is not a function"))).toBe(true);
  });
});
