import { describe, expect, it } from "vitest";
import type { InspectionResponse, WorkerResponse } from "@mearman/motes/web";
import { models } from "../src/catalogue.ts";
import { cellReadout, readoutText } from "../src/components/world-view/view-model.ts";
import { createRunner } from "../src/runner.ts";
import { defaultState } from "../src/viewer-state.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { msPerTick } from "../../test/support/model-costs.ts";

/** The ticks a model runs before its cells are inspected: far enough that agents have moved off their starting cells. */
const TICKS = 12;
/** How many times the cost of a tick of the model in model-costs.ts the test costs for each tick it runs, taken as the slowest of repeated runs on an idle host over every model: the runner steps the world, draws its picture and inspects it. */
const INSPECT_FACTOR = 6;
/** How many entries of the picture are inspected: spread over the whole picture, so cells with and without agents are both read. */
const SAMPLE = 48;
/** What no inspector may ever display for a value. */
const NOT_A_NUMBER = /NaN|Infinity/u;

describe.each(models.map((model) => [model.id, model] as const))(
  "the inspector of %s",
  (_id, model) => {
    it(
      "displays no value that is not a number, for any inspected cell",
      { timeout: budgetFor(TICKS, msPerTick(model.id) * INSPECT_FACTOR) },
      () => {
        const received: WorkerResponse[] = [];
        const handle = createRunner((response) => {
          received.push(response);
        });
        const state = defaultState(model);
        handle({
          model: model.id,
          seed: state.seed,
          tick: TICKS,
          type: "init",
          values: state.values,
          view: state.view,
        });
        const frame = received.findLast((response) => response.type === "frame");
        expect(frame?.type).toBe("frame");
        // A multi-scale world sends no slice: its entries are the cells of the segment it windows.
        const entries =
          frame?.type !== "frame"
            ? 0
            : frame.values.length > 0
              ? frame.values.length
              : (frame.segmentFrame?.values.length ?? 0);
        const bodies = frame?.type === "frame" ? (frame.orbital?.bodies ?? []) : [];
        // The picture is either cells to inspect or the bodies of an orbital system, never neither.
        expect(entries + bodies.length).toBeGreaterThan(0);
        for (const body of bodies) {
          expect(
            readoutText({
              alert: body.alert,
              bodyKind: body.kind,
              kind: "body",
              name: body.name,
              population: body.population,
              position: body.posAu,
              tempK: body.tempK,
            }),
          ).not.toMatch(NOT_A_NUMBER);
        }
        const step = Math.max(1, Math.floor(entries / SAMPLE));
        const inspections: InspectionResponse[] = [];
        for (let entry = 0; entry < entries; entry += step) {
          handle({ entry, type: "inspect" });
          const answer = received.at(-1);
          if (answer?.type !== "inspection") {
            expect.fail(`entry ${String(entry)} was answered with ${JSON.stringify(answer?.type)}`);
          }
          inspections.push(answer);
        }
        expect(received.filter((response) => response.type === "error")).toEqual([]);
        expect(inspections.length).toBe(entries === 0 ? 0 : Math.ceil(entries / step));
        for (const inspection of inspections) {
          expect(readoutText(cellReadout(inspection))).not.toMatch(NOT_A_NUMBER);
        }
      },
    );
  },
);
