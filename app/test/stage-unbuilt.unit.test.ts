// @vitest-environment jsdom
import { createElement, createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FrameResponse } from "@mearman/motes/web";
import { Stage } from "../src/components/stage.tsx";
import type { StageState } from "../src/components/stage.tsx";
import { findModel } from "../src/catalogue.ts";
import { defaultState } from "../src/viewer-state.ts";
import { LayoutProvider } from "../src/workbench/layout.tsx";
import { RUN_SLOT, Slot } from "../src/workbench/slots.tsx";
import { mount } from "./support/mount.ts";
import type { Mounted } from "./support/mount.ts";

const TICK = 3;
const REFUSED = "the constant side is 9.6";
const EARLIER = "from the last version of the model that built";

const frame: FrameResponse = {
  agents: [],
  depth: 1,
  digest: "00ff",
  height: 1,
  metrics: { alive: 1 },
  mode: "slice",
  orbital: undefined,
  playing: false,
  segmentFrame: undefined,
  series: { alive: new Float64Array([1]) },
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
  tick: TICK,
  ticks: new Float64Array([TICK]),
  type: "frame",
  values: new Float32Array([1]),
  view: { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer: 0 },
  width: 1,
};

let page: Mounted;

/** Draws the stage of a model with an error, and gives what it says. */
function drawn(given: Pick<StageState, "frame" | "startFailed" | "stoppedAt">): string {
  const model = findModel("life");
  if (model === undefined) {
    throw new Error("the engine registers no life model");
  }
  const nothing = vi.fn<() => void>();
  page = mount(
    createElement(
      LayoutProvider,
      null,
      createElement(Slot, { name: RUN_SLOT }),
      createElement(Stage, {
        actions: {
          back: nothing,
          clearReadout: nothing,
          copyLink: nothing,
          pickCell: nothing,
          reroll: nothing,
          seek: nothing,
          setSeed: nothing,
          setSpeed: nothing,
          step: nothing,
          stopSeek: nothing,
          togglePlay: nothing,
        },
        cells: createRef<HTMLCanvasElement>(),
        state: {
          agentLayers: [],
          beside: undefined,
          error: REFUSED,
          fallback: undefined,
          hexagonal: false,
          // No layer: the picture is a canvas, which jsdom does not draw.
          layer: undefined,
          model,
          playing: false,
          readout: undefined,
          seed: 1,
          seeking: undefined,
          speed: 1,
          stuck: true,
          view: defaultState(model).view,
          waiting: "Building the model.",
          worldControls: undefined,
          worldView: undefined,
          ...given,
        },
      }),
    ),
  );

  return page.container.textContent;
}

afterEach(() => {
  page.unmount();
});

describe("the stage of a model that failed", () => {
  it("says a model that did not build did not start, as the run controls say, and whose world is still there", () => {
    const text = drawn({ frame, startFailed: true, stoppedAt: undefined });
    expect(page.container.querySelector('[role="alert"]')?.textContent).toMatch(
      /^The model did not start/u,
    );
    expect(text).toContain("unavailable because the model did not start");
    expect(text).toContain(`The world and its readings are ${EARLIER}.`);
    expect(page.container.querySelector("[data-stale]")).not.toBeNull();
  });

  it("speaks of no earlier version where none was drawn", () => {
    const text = drawn({ frame: undefined, startFailed: true, stoppedAt: undefined });
    expect(text).toContain("The model did not start");
    expect(text).not.toContain(EARLIER);
    expect(page.container.querySelector("[data-stale]")).toBeNull();
  });

  it.each([
    [TICK, "The model stopped after tick 3"],
    // A worker ended while it ran.
    [undefined, "The model stopped"],
  ])(
    "says a run that failed at tick %s stopped, and that its world is its own",
    (stoppedAt, says) => {
      const text = drawn({ frame, startFailed: false, stoppedAt });
      expect(text).toContain(says);
      expect(text).not.toContain("did not start");
      expect(text).not.toContain(EARLIER);
    },
  );
});
