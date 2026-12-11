import { describe, expect, it } from "vitest";
import { models } from "@mearman/motes/models";
import type { WorkerResponse } from "@mearman/motes/web";
import { createRunner } from "../src/runner.ts";
import { renderThumbnail } from "../src/thumbnail.ts";
import { defaultState } from "../src/viewer-state.ts";

const TICK = 3;
const PIXEL_BYTES = 4;

describe.each(models.map((model) => [model.id, model] as const))(
  "%s in the viewer",
  (_id, model) => {
    it("draws a thumbnail of its initial state", () => {
      const thumbnail = renderThumbnail(model);
      expect(thumbnail.pixels).toHaveLength(thumbnail.width * thumbnail.height * PIXEL_BYTES);
    });

    it("opens at a tick and shows the same picture after seeking away and back", () => {
      const received: WorkerResponse[] = [];
      const handle = createRunner((response) => {
        received.push(response);
      });
      const state = defaultState(model);
      handle({
        model: model.id,
        seed: state.seed,
        tick: TICK,
        type: "init",
        values: state.values,
        view: state.view,
      });
      const first = received.at(-1);
      handle({ tick: 0, type: "seek" });
      handle({ tick: TICK, type: "seek" });
      const again = received.at(-1);
      expect(received.filter((response) => response.type === "error")).toEqual([]);
      expect(first?.type).toBe("frame");
      expect(again).toEqual(first);
    });
  },
);
