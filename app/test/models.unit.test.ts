import { describe, expect, it } from "vitest";
import { colourise } from "@mearman/motes/web";
import { layerPixels } from "../src/model/layer-pixels.ts";
import type { FrameResponse, LayerInfo, ReadyResponse, WorkerResponse } from "@mearman/motes/web";
import { findModel, models } from "../src/catalogue.ts";
import { createRunner } from "../src/runner.ts";
import { renderThumbnail } from "../src/thumbnail.ts";
import { defaultState } from "../src/viewer-state.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { msPerTick } from "../../test/support/model-costs.ts";

const TICK = 3;
/** How many times the test builds the picture at the tick: on opening and after seeking away and back. */
const SEEKS = 2;
const WARM_UP_TICKS = 20;
/** How many times the cost of a tick of the model in model-costs.ts a tick costs through the viewer's runner, taken as the slowest of repeated runs on an idle host over every model: the runner builds the world, steps it to the tick asked for and draws the frame. */
const RUNNER_FACTOR = 2;
const PIXEL_BYTES = 4;
/** The least share of a thumbnail that is not its commonest colour: a few cells off a flat field, as a model with a sparse world has, still show it. */
const THUMBNAIL_MIN_VARIATION = 0.02;
const VALUE_VARIATION_DELTA = 1e-6;
const LAKE_MIN_COLOURS = 2;
const LAKE_MIN_VARIATION = 0.05;
const RESERVOIR_DAM_FLOOR = 1;
const RESERVOIR_DAM_LOW = 0;
const RESERVOIR_DAM_DEFAULT = 3;
const RESERVOIR_DAM_HIGH = 8;
const RESERVOIR_STORM_EARLY_TICK = 20;
const RESERVOIR_STORM_PEAK_TICK = 120;
const RESERVOIR_BASELINE_TICK = 400;
const RESERVOIR_DAM_CASES = [RESERVOIR_DAM_LOW, RESERVOIR_DAM_DEFAULT, RESERVOIR_DAM_HIGH] as const;
const RESERVOIR_CHECK_TICKS = [
  RESERVOIR_STORM_EARLY_TICK,
  RESERVOIR_STORM_PEAK_TICK,
  RESERVOIR_BASELINE_TICK,
] as const;

interface PixelSpread {
  readonly colours: number;
  readonly variation: number;
}

function measurePixels(pixels: Uint8Array, cells: number): PixelSpread {
  const counts = new Map<string, number>();
  for (let cell = 0; cell < cells; cell += 1) {
    const colour = pixels.subarray(cell * PIXEL_BYTES, (cell + 1) * PIXEL_BYTES).join();
    counts.set(colour, (counts.get(colour) ?? 0) + 1);
  }
  const dominant = Math.max(...counts.values());

  return {
    colours: counts.size,
    variation: 1 - dominant / cells,
  };
}

function rawValueVariation(values: Float32Array): number {
  if (values.length === 0) {
    return 0;
  }
  const counts = new Map<number, number>();
  for (const value of values) {
    if (Number.isFinite(value)) {
      const normalized = value === 0 ? 0 : value;
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    }
  }
  let mode = 0;
  let modeCount = -1;
  for (const [value, count] of counts) {
    if (count > modeCount) {
      mode = value;
      modeCount = count;
    }
  }
  let varying = 0;
  for (const value of values) {
    if (Number.isFinite(value) && Math.abs(value - mode) > VALUE_VARIATION_DELTA) {
      varying += 1;
    }
  }

  return varying / values.length;
}

function lastReady(received: readonly WorkerResponse[]): ReadyResponse {
  const ready = received.findLast(
    (response): response is ReadyResponse => response.type === "ready",
  );
  if (ready === undefined) {
    throw new Error("worker did not emit a ready response");
  }

  return ready;
}

function lastFrame(received: readonly WorkerResponse[]): FrameResponse {
  const frame = received.findLast(
    (response): response is FrameResponse => response.type === "frame",
  );
  if (frame === undefined) {
    throw new Error("worker did not emit a frame response");
  }

  return frame;
}

function colouriseLayerSpread(frame: FrameResponse, layer: LayerInfo): PixelSpread {
  const pixels = colourise(frame.values, layer.range, layer.palette);

  return measurePixels(pixels, frame.values.length);
}

describe.each(models.map((model) => [model.id, model] as const))(
  "%s in the viewer",
  (_id, model) => {
    it(
      "draws a thumbnail that is no flat square and no blank strip",
      { timeout: budgetFor(model.baselineTicks, msPerTick(model.id) * RUNNER_FACTOR) },
      () => {
        const thumbnail = renderThumbnail(model);
        expect(thumbnail.pixels).toHaveLength(thumbnail.width * thumbnail.height * PIXEL_BYTES);
        // A strip one cell high is a world of one dimension, which a card shows as a picture of it over time, not a hairline.
        expect(thumbnail.height).toBeGreaterThan(1);
        const cells = thumbnail.width * thumbnail.height;
        const spread = measurePixels(thumbnail.pixels, cells);
        expect(spread.colours, "colours drawn").toBeGreaterThan(1);
        // At least this share of the picture is not its commonest colour, so a lone pixel on a flat field does not pass.
        expect(
          spread.variation,
          "share of the picture off its commonest colour",
        ).toBeGreaterThanOrEqual(THUMBNAIL_MIN_VARIATION);
      },
    );

    it(
      "draws the default stage layer and every active cell layer with visible colour variation",
      { timeout: budgetFor(model.baselineTicks, msPerTick(model.id) * RUNNER_FACTOR) },
      () => {
        const received: WorkerResponse[] = [];
        const handle = createRunner((response) => {
          received.push(response);
        });
        const state = defaultState(model);
        const sliceView = { ...state.view, layer: 0, world: undefined };
        const warmTick = Math.min(WARM_UP_TICKS, model.baselineTicks);
        handle({
          model: model.id,
          seed: state.seed,
          tick: warmTick,
          type: "init",
          values: state.values,
          view: sliceView,
        });
        const ready = lastReady(received);
        const defaultLayer = ready.layers.at(0);
        if (defaultLayer === undefined) {
          throw new Error(`${model.id} has no default layer`);
        }
        const warmFrame = lastFrame(received);
        const defaultSpreads = [colouriseLayerSpread(warmFrame, defaultLayer)];
        const baselineFrame =
          model.baselineTicks === warmTick
            ? warmFrame
            : (() => {
                handle({ tick: model.baselineTicks, type: "seek" });

                return lastFrame(received);
              })();
        if (model.baselineTicks !== warmTick) {
          defaultSpreads.push(colouriseLayerSpread(baselineFrame, defaultLayer));
        }
        const bestDefault = defaultSpreads.reduce((strongest, candidate) =>
          candidate.variation > strongest.variation ? candidate : strongest,
        );
        expect(bestDefault.colours, `${model.id} default layer colours`).toBeGreaterThan(1);
        expect(
          bestDefault.variation,
          `${model.id} default layer (${defaultLayer.label}) variation`,
        ).toBeGreaterThanOrEqual(THUMBNAIL_MIN_VARIATION);

        for (const [layerIndex, layer] of ready.layers.entries()) {
          const frame =
            layerIndex === 0
              ? baselineFrame
              : (() => {
                  handle({ type: "view", view: { ...sliceView, layer: layerIndex } });

                  return lastFrame(received);
                })();
          const rawVariation = rawValueVariation(frame.values);
          if (rawVariation < THUMBNAIL_MIN_VARIATION) {
            continue;
          }
          const spread = colouriseLayerSpread(frame, layer);
          expect(spread.colours, `${model.id}.${layer.label} colours`).toBeGreaterThan(1);
          expect(
            spread.variation,
            `${model.id}.${layer.label} variation (raw ${String(rawVariation)})`,
          ).toBeGreaterThanOrEqual(THUMBNAIL_MIN_VARIATION);
        }
        expect(received.filter((response) => response.type === "error")).toEqual([]);
      },
    );

    it(
      "opens at a tick and shows the same picture after seeking away and back",
      { timeout: budgetFor(TICK * SEEKS, msPerTick(model.id) * RUNNER_FACTOR) },
      () => {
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
      },
    );
  },
);

describe.each(models.map((model) => [model.id, model] as const))("%s", (_id, model) => {
  it(
    "opens on a picture that shows something of it before it runs",
    { timeout: budgetFor(1, msPerTick(model.id) * RUNNER_FACTOR) },
    () => {
      const state = defaultState(model);
      const received: WorkerResponse[] = [];
      const handle = createRunner((response) => {
        received.push(response);
      });
      handle({
        model: model.id,
        seed: state.seed,
        tick: 0,
        type: "init",
        values: state.values,
        view: state.view,
      });
      const frame = lastFrame(received);
      const { layers } = lastReady(received);
      const layer = layers[state.view.layer];
      if (layer === undefined) {
        throw new Error(`${model.id} opens on a layer it lacks`);
      }
      const marks = frame.agents.reduce((sum, { marks: { x } }) => sum + x.length, 0);
      const { ground, values } = frame;
      const pixels = layerPixels({ ground, layer, values });
      const drawn = measurePixels(pixels, values.length);
      // One cell alone is where a model of rain keeps its water, on a field that is otherwise blank.
      const shown = Math.round(drawn.variation * values.length) > 1;
      // A model of one layer shows its world as it starts, be that an empty table or one hot cell.
      expect(marks > 0 || shown || frame.mode === "orbital" || layers.length === 1).toBe(true);
    },
  );
});

describe("reservoir-valley water depth rendering", () => {
  it(
    "scales its palette range with damHeight and renders rich blue variation instead of collapsing to auto",
    {
      timeout: budgetFor(
        RESERVOIR_DAM_CASES.length * RESERVOIR_BASELINE_TICK,
        msPerTick("reservoir-valley") * RUNNER_FACTOR,
      ),
    },
    () => {
      const model = findModel("reservoir-valley");
      if (model === undefined) {
        throw new Error("reservoir-valley is missing from model catalogue");
      }
      const baseState = defaultState(model);
      for (const damHeight of RESERVOIR_DAM_CASES) {
        const received: WorkerResponse[] = [];
        const handle = createRunner((response) => {
          received.push(response);
        });
        handle({
          model: model.id,
          seed: baseState.seed,
          tick: RESERVOIR_STORM_EARLY_TICK,
          type: "init",
          values: { ...baseState.values, damHeight },
          view: { ...baseState.view, layer: 0, world: undefined },
        });
        const ready = lastReady(received);
        const waterLayer = ready.layers.at(0);
        if (waterLayer === undefined) {
          throw new Error("reservoir-valley has no Water depth layer");
        }
        expect(waterLayer.label).toBe("Water depth");
        expect(waterLayer.range).toEqual([0, Math.max(damHeight, RESERVOIR_DAM_FLOOR)]);

        for (const tick of RESERVOIR_CHECK_TICKS) {
          if (tick !== RESERVOIR_STORM_EARLY_TICK) {
            handle({ tick, type: "seek" });
          }
          const frame = lastFrame(received);
          const fixedSpread = colouriseLayerSpread(frame, waterLayer);
          if (tick !== RESERVOIR_BASELINE_TICK || damHeight >= RESERVOIR_DAM_DEFAULT) {
            expect(
              fixedSpread.colours,
              `dam=${String(damHeight)} tick=${String(tick)}`,
            ).toBeGreaterThan(LAKE_MIN_COLOURS);
            expect(
              fixedSpread.variation,
              `dam=${String(damHeight)} tick=${String(tick)}`,
            ).toBeGreaterThanOrEqual(LAKE_MIN_VARIATION);
          }
          const autoSpread = colouriseLayerSpread(frame, { ...waterLayer, range: "auto" });
          expect(
            autoSpread.variation,
            `auto range at dam=${String(damHeight)} tick=${String(tick)}`,
          ).toBeLessThan(THUMBNAIL_MIN_VARIATION);
        }
        expect(received.filter((response) => response.type === "error")).toEqual([]);
      }
    },
  );
});
