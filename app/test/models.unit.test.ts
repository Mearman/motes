import { describe, expect, it } from "vitest";
import type { WorkerResponse } from "@mearman/motes/web";
import { models } from "../src/catalogue.ts";
import { createRunner } from "../src/runner.ts";
import { renderThumbnail } from "../src/thumbnail.ts";
import { defaultState } from "../src/viewer-state.ts";

const TICK = 3;
const PIXEL_BYTES = 4;
/** The least share of a thumbnail that is not its commonest colour: a few cells off a flat field, as a model with a sparse world has, still show it. */
const THUMBNAIL_MIN_VARIATION = 0.02;

describe.each(models.map((model) => [model.id, model] as const))(
  "%s in the viewer",
  (_id, model) => {
    it("draws a thumbnail that is no flat square and no blank strip", () => {
      const thumbnail = renderThumbnail(model);
      expect(thumbnail.pixels).toHaveLength(thumbnail.width * thumbnail.height * PIXEL_BYTES);
      // A strip one cell high is a world of one dimension, which a card shows as a picture of it over time, not a hairline.
      expect(thumbnail.height).toBeGreaterThan(1);
      const cells = thumbnail.width * thumbnail.height;
      const counts = new Map<string, number>();
      for (let cell = 0; cell < cells; cell += 1) {
        const colour = thumbnail.pixels
          .subarray(cell * PIXEL_BYTES, (cell + 1) * PIXEL_BYTES)
          .join();
        counts.set(colour, (counts.get(colour) ?? 0) + 1);
      }
      const dominant = Math.max(...counts.values());
      expect(counts.size, "colours drawn").toBeGreaterThan(1);
      // At least this share of the picture is not its commonest colour, so a lone pixel on a flat field does not pass.
      expect(
        1 - dominant / cells,
        "share of the picture off its commonest colour",
      ).toBeGreaterThanOrEqual(THUMBNAIL_MIN_VARIATION);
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
