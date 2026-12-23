import { describe, expect, it } from "vitest";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import type { ModelWorld } from "@mearman/motes-wasm";
import { printTypeScript } from "@mearman/motes/document";
import {
  decodeState,
  defaultCamera,
  deflateCodec,
  encodeState,
  ENGINE_MAJOR_VERSION,
  fnv1a64,
  VIEW_MODES,
} from "@mearman/motes/web";
import type {
  FrameResponse,
  ReadyResponse,
  ViewMode,
  ViewOptions,
  ViewSelection,
  WorkerResponse,
} from "@mearman/motes/web";
import { diskTemplates } from "../../test/support/documents.ts";
import { msPerTick } from "../../test/support/model-costs.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { loadPrintedModel } from "../src/runtime/printed-model.ts";
import { drawnSpace } from "../src/components/world-view/view-model.ts";
import { createRunner } from "../src/runner.ts";

const SEED = 7;
/** The tick every link opens at: one tick run, so the digest checks the world the link's model and seed step to, not only the one they build. */
const TICK = 1;
/** A coordinate, axis or index past the end of any model's space, layers or segments. */
const FAR = 999_999_999;
/** A held coordinate for every axis of the largest lattice a model has, and more. */
const MANY_AXES = 6;
/** A layer index no model has. */
const MISSING_LAYER = 99;

/** A view a link may carry that does not fit the model it opens: each kind a hand edit or a link made for another model or shape gives. */
interface MismatchedView {
  readonly name: string;
  readonly view: ViewOptions;
}

const PLANE: ViewOptions = { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer: 0 };

/** Every kind of view that does not fit some model: a plane slice, held coordinates of the wrong length or out of range, axes and layers the model lacks, a segment past the last, and each three-dimensional mode with its drawn axes and clip plane out of range. */
const MISMATCHED: readonly MismatchedView[] = [
  { name: "a plane slice held at the origin", view: PLANE },
  { name: "no held coordinates", view: { ...PLANE, fixed: [] } },
  {
    name: "more held coordinates than the space has axes, each out of range",
    view: { ...PLANE, fixed: Array.from({ length: MANY_AXES }, () => FAR) },
  },
  { name: "axes past the last", view: { ...PLANE, axes: [FAR, FAR] } },
  { name: "one axis twice", view: { ...PLANE, axes: [1, 1] } },
  {
    name: "a layer and agent layers the model lacks",
    view: { ...PLANE, hiddenAgents: [MISSING_LAYER], layer: MISSING_LAYER },
  },
  { name: "a segment past the last", view: { ...PLANE, cutaway: "interior", segment: FAR } },
  ...VIEW_MODES.map((mode): MismatchedView => ({
    name: `the ${mode} mode over axes past the last, clipped past the end`,
    view: {
      ...PLANE,
      world: {
        axes: [FAR, FAR, FAR],
        camera: defaultCamera(mode),
        clip: { axis: 2, position: FAR },
        mode,
      },
    },
  })),
];

/** What opening one world through the runner costs in milliseconds, before its ticks: building the world and drawing a frame of it, taken as the slowest such open observed (the printed percolation template, 8.8 s over its fifteen worlds on a host at half a load per core). */
const MS_PER_OPEN = 600;
/** The worlds a check builds and runs to the link's tick: the one it opens, and the reference its model and form share, which the first of their checks to run computes. */
const WORLDS_PER_CHECK = 2;

/** The two ways a link names a model: the registered model, and its template document, which the page runs as its printed TypeScript. */
type Form = "registered" | "document";
const FORMS: readonly Form[] = ["registered", "document"];

/**
 * The view a link carrying `view` opens with, read back from the link as the page reads it.
 * @param model - The registered model the link names.
 * @param view - The view.
 * @returns The view the link holds.
 */
async function linked(model: string, view: ViewOptions): Promise<ViewOptions> {
  const text = await encodeState(
    {
      engine: ENGINE_MAJOR_VERSION,
      model: { id: model, kind: "id" },
      seed: SEED,
      tick: TICK,
      values: {},
      view,
    },
    deflateCodec,
    diskTemplates,
  );

  return (await decodeState(text, deflateCodec, diskTemplates)).view;
}

/**
 * The printed TypeScript of a registered model's template document, the program a link to the document runs.
 * @param model - The model.
 * @returns The program.
 */
async function printedTemplate(model: string): Promise<string> {
  const template = await diskTemplates(model);
  if (template === undefined) {
    throw new Error(`${model} has no template document`);
  }

  return printTypeScript(template).text;
}

/**
 * The digest of a world at the tick a link opens at.
 * @param world - The world, freshly built.
 * @returns The digest.
 */
function digestAt(world: ModelWorld): string {
  world.run(TICK);

  return fnv1a64(world.serialise());
}

/**
 * Opens a model in the runner with a view and waits until the world is built, as the page's worker does for a link.
 * @param model - The model.
 * @param source - The printed program to run in place of the registered model, or `undefined` for the registered model.
 * @param view - The view the link carries.
 * @returns The runner and what it said.
 */
async function opened(
  model: string,
  source: string | undefined,
  view: ViewSelection,
): Promise<{
  readonly handle: ReturnType<typeof createRunner>;
  readonly received: WorkerResponse[];
}> {
  const received: WorkerResponse[] = [];
  const handle = createRunner((response) => {
    received.push(response);
  });
  handle({
    model,
    seed: SEED,
    tick: TICK,
    type: "init",
    values: {},
    view,
    ...(source === undefined ? {} : { source }),
  });
  if (source !== undefined) {
    // The runner builds a printed program once it has loaded, in a task after the load settles.
    await loadPrintedModel(source);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }

  return { handle, received };
}

function readyOf(received: readonly WorkerResponse[]): ReadyResponse {
  const ready = received.find((response) => response.type === "ready");
  if (ready?.type !== "ready") {
    throw new Error(`the runner said no ready: ${JSON.stringify(received.map((r) => r.type))}`);
  }

  return ready;
}

function lastFrame(received: readonly WorkerResponse[]): FrameResponse | undefined {
  return received.findLast((response) => response.type === "frame");
}

/**
 * The ways a drawn view does not fit the space the runner built: each names a part of the view that the model's own space cannot draw.
 * @param view - The view the frame was drawn with.
 * @param mode - The mode the frame was drawn in.
 * @param ready - What the runner said the space offers.
 * @returns A sentence per misfit; empty when the view fits.
 */
function misfits(view: ViewSelection, mode: ViewMode, ready: ReadyResponse): string[] {
  const { axisSizes: sizes, modes, topopolis } = drawnSpace(ready, view.layer);
  const found: string[] = [];
  if (!modes.includes(mode)) {
    found.push(`the frame is drawn in ${mode}, which the space does not offer`);
  }
  const asked = view.world?.mode ?? "slice";
  if (!modes.includes(asked)) {
    found.push(`the view asks for ${asked}, which the space does not offer`);
  }
  if (view.layer >= ready.layers.length) {
    found.push(`layer ${String(view.layer)} is past the last`);
  }
  if (view.hiddenAgents.some((index) => index >= ready.agentLayers.length)) {
    found.push("an agent layer hidden is past the last");
  }
  if (view.fixed.length !== sizes.length) {
    found.push(`${String(view.fixed.length)} held coordinates for ${String(sizes.length)} axes`);
  }
  if (view.fixed.some((value, axis) => value < 0 || value >= (sizes[axis] ?? 0))) {
    found.push("a held coordinate is outside its axis");
  }
  if (sizes.length > 0 && view.axes.some((axis) => axis >= sizes.length)) {
    found.push("a drawn axis is past the last");
  }
  if (sizes.length > 1 && view.axes[0] === view.axes[1]) {
    found.push("the slice draws one axis twice");
  }
  const segments = topopolis?.segments;
  if (view.segment !== undefined && segments !== undefined && view.segment >= segments) {
    found.push("the segment is past the last");
  }

  return found;
}

/** The digest each model's world reaches at the link's tick in each form, computed once per model and form for every check of it. */
const references = new Map<string, Promise<string>>();

/**
 * The digest a model's world reaches at the link's tick, computed outside the runner: the reference the runner's frame must show.
 * @param model - The model.
 * @param source - The printed program run in place of the registered model, or `undefined` for the registered model.
 * @returns The digest.
 */
async function referenceDigest(model: string, source: string | undefined): Promise<string> {
  const key = JSON.stringify([model, source === undefined]);
  const known = references.get(key);
  if (known !== undefined) {
    return known;
  }
  const computed = (async () =>
    digestAt(
      source === undefined
        ? createModelWorld(model, {}, SEED)
        : (await loadPrintedModel(source))(SEED),
    ))();
  references.set(key, computed);

  return computed;
}

describe("a link whose view does not fit its model", () => {
  for (const { id: model } of listModels()) {
    for (const form of FORMS) {
      const program = async (): Promise<string | undefined> =>
        form === "document" ? printedTemplate(model) : undefined;
      for (const { name, view } of MISMATCHED) {
        it(
          `opens the ${form} ${model} with ${name} on a view of its own space at the link's tick`,
          { timeout: budgetFor(WORLDS_PER_CHECK, MS_PER_OPEN + TICK * msPerTick(model)) },
          async () => {
            const source = await program();
            const { received } = await opened(model, source, await linked(model, view));
            const errors = received.flatMap((response) =>
              response.type === "error" ? [response.message] : [],
            );
            const frame = lastFrame(received);
            if (frame === undefined) {
              throw new Error(
                `no frame, after ${received.map((response) => response.type).join(", ")}: ${errors.join("; ")}`,
              );
            }
            expect({
              digest: frame.digest,
              errors,
              misfits: misfits(frame.view, frame.mode, readyOf(received)),
              tick: frame.tick,
            }).toEqual({
              digest: await referenceDigest(model, source),
              errors: [],
              misfits: [],
              tick: TICK,
            });
          },
        );
      }

      // A mode the runner offers and cannot draw is a view a link opens to and fails.
      it(
        `draws the ${form} ${model} in every mode it offers`,
        { timeout: budgetFor(WORLDS_PER_CHECK, MS_PER_OPEN + TICK * msPerTick(model)) },
        async () => {
          const { handle, received } = await opened(model, await program(), PLANE);
          const { modes } = drawnSpace(readyOf(received), PLANE.layer);
          const drawn: Record<string, string> = {};
          for (const mode of modes) {
            handle({
              type: "view",
              view: {
                ...PLANE,
                ...(mode === "slice"
                  ? {}
                  : {
                      world: {
                        axes: [0, 1, 2],
                        camera: defaultCamera(mode),
                        clip: undefined,
                        mode,
                      },
                    }),
              },
            });
            const last = received.at(-1);
            drawn[mode] =
              last?.type === "frame"
                ? last.mode
                : last?.type === "error"
                  ? last.message
                  : String(last?.type);
          }
          expect(drawn).toEqual(Object.fromEntries(modes.map((mode) => [mode, mode])));
        },
      );
    }
  }
});
