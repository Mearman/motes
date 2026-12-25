import { describe, expect, it } from "vitest";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import type { ModelDefinition, ModelWorld, Values } from "@mearman/motes-wasm";
import { printTypeScript } from "@mearman/motes/document";
import { CUTAWAY_MODES, defaultCamera, fnv1a64, parseResponse } from "@mearman/motes/web";
import type { ReadyResponse, ViewMode, ViewOptions, WorkerResponse } from "@mearman/motes/web";
import { diskTemplates } from "../../test/support/documents.ts";
import { msPerTick } from "../../test/support/model-costs.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { loadPrintedModel } from "../src/runtime/printed-model.ts";
import { drawnSpace } from "../src/components/world-view/view-model.ts";
import { createRunner } from "../src/runner.ts";

// A registered model and the document it is edited as show the same picture: the page runs an edited document in place of the registered model, so whatever a world of the document does not draw vanishes from the view with the first edit.

const SEED = 7;
/** The tick the later comparison is made at: past the first exchange of every coupling, with cells woken beyond those the setup wakes. */
const LATER = 6;
/** The segments woken far from the simulated ones that the comparison reads. */
const WOKEN_READ = 4;
const BOX_AXES = [0, 1, 2] as const;
const VIEW: ViewOptions = { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 };
/** What building the two worlds of a comparison and reading everything they show costs, in milliseconds, before their ticks. */
const MS_PER_COMPARISON = 1_500;

/** Values a model is compared with: its defaults, and every numeric parameter at its least, which gives the smallest space and, for a model that simulates part of its space, a part that wraps past the end. */
interface Setting {
  readonly name: string;
  readonly values: Values;
}

function settingsOf(model: ModelDefinition): readonly Setting[] {
  const least = Object.entries(model.parameters).flatMap(([name, spec]) =>
    spec.kind === "choice" ? [] : [[name, spec.min] as const],
  );

  return [
    { name: "its defaults", values: {} },
    { name: "every number at its least", values: Object.fromEntries(least) },
  ];
}

/**
 * The printed TypeScript of a registered model's template document.
 * @param model - The model's id.
 * @returns The program.
 * @throws Error when the model has no template.
 */
async function printedTemplate(model: string): Promise<string> {
  const template = await diskTemplates(model);
  if (template === undefined) {
    throw new Error(`${model} has no template document`);
  }

  return printTypeScript(template).text;
}

/**
 * What reading something of a world gives, a refusal included, so a form that refuses what the other gives differs from it.
 * @param read - The read.
 * @returns What was read, or the refusal's message.
 */
function outcome(read: () => unknown): unknown {
  try {
    return read();
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The segments of a world's longest topopolis the comparison reads: its ends, the ones about its middle, its docks and some of the woken ones. A world with none has segment 0 read, which it refuses or lacks.
 * @param world - The registered model's world.
 * @returns The segments, ascending.
 */
function segmentsOf(world: ModelWorld): readonly number[] {
  const segments = Math.max(
    1,
    ...Array.from({ length: world.tierCount() }, (_unused, tier) => {
      const { spaceKind } = world.tierSpace(tier);

      return spaceKind.kind === "topopolis" ? spaceKind.segments : 1;
    }),
  );
  const middle = Math.floor(segments / 2);
  const orbital = world.orbitalFrame();

  return [
    ...new Set([
      0,
      1,
      middle - 1,
      middle,
      middle + 1,
      segments - 1,
      ...(orbital?.dockSegments ?? []).slice(0, 2),
      ...(orbital?.activeSegments ?? []).slice(0, WOKEN_READ),
      ...(orbital?.activeSegments ?? []).slice(-WOKEN_READ),
    ]),
  ]
    .filter((segment) => segment >= 0 && segment < segments)
    .toSorted((left, right) => left - right);
}

/**
 * Everything a world shows at its tick, by name: its spaces, layers, motes, strokes, metrics and projections.
 * @param world - The world.
 * @param segments - The segments to read.
 * @returns Each thing shown.
 */
function shown(world: ModelWorld, segments: readonly number[]): Record<string, unknown> {
  const parts: Record<string, unknown> = {
    agentLayers: world.agentLayers,
    layers: world.layers,
    metrics: world.metrics(),
    firstCentre: outcome(() => world.centreOf(0)),
    lastCentre: outcome(() => world.centreOf(world.space().cellCount - 1)),
    orbital: outcome(() => world.orbitalFrame()),
    space: world.space(),
    strokes: world.strokes(),
    tiers: Array.from({ length: world.tierCount() }, (_unused, tier) => world.tierSpace(tier)),
  };
  world.agentLayers.forEach((layer, index) => {
    parts[`the motes of ${layer.label}`] = world.agentData(index);
  });
  for (const layer of world.layers) {
    parts[`the layer ${layer.label}`] = outcome(() => world.layerData(layer.kind, layer.field));
    for (const segment of segments) {
      const name = `${layer.label} in segment ${String(segment)}`;
      parts[name] = outcome(() => world.segmentFrame(segment, layer.field));
      parts[`${name}, of its kind`] = outcome(() =>
        world.segmentFrame(segment, layer.field, layer.kind),
      );
      parts[`an inspected cell of ${name}`] = outcome(() =>
        world.inspectSegmentCell(segment, layer.field, segment % 2, layer.kind),
      );
    }
  }

  return parts;
}

/**
 * The names of the parts two worlds show differently.
 * @param registered - What the registered model shows.
 * @param edited - What the document shows.
 * @returns The names; empty when they show the same.
 */
function differences(
  registered: Readonly<Record<string, unknown>>,
  edited: Readonly<Record<string, unknown>>,
): readonly string[] {
  const names = new Set([...Object.keys(registered), ...Object.keys(edited)]);

  return [...names].filter((name) => {
    try {
      expect(edited[name]).toStrictEqual(registered[name]);

      return false;
    } catch {
      return true;
    }
  });
}

/**
 * Opens a model in the runner and draws it in every mode it offers, with every layer, every cutaway and an inspected cell.
 * @param model - The model.
 * @param source - The printed program to run in place of the registered model, or `undefined` for the registered model.
 * @returns What the runner said it offers, and each answer by what was asked.
 */
async function drawn(
  model: string,
  source: string | undefined,
): Promise<{ readonly answers: Record<string, unknown>; readonly ready: ReadyResponse }> {
  const received: WorkerResponse[] = [];
  const handle = createRunner((response) => {
    received.push(response);
  });
  handle({
    model,
    seed: SEED,
    tick: 1,
    type: "init",
    values: {},
    view: VIEW,
    ...(source === undefined ? {} : { source }),
  });
  if (source !== undefined) {
    // The runner builds a printed program once it has loaded, in a task after the load settles.
    await loadPrintedModel(source);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
  const ready = received.find((response) => response.type === "ready");
  if (ready?.type !== "ready") {
    throw new Error(`the runner said no ready: ${JSON.stringify(received.map((r) => r.type))}`);
  }
  const answers: Record<string, unknown> = {};
  const world = (mode: ViewMode): ViewOptions["world"] =>
    mode === "slice"
      ? undefined
      : { axes: BOX_AXES, camera: defaultCamera(mode), clip: undefined, mode };
  for (const layer of ready.layers.keys()) {
    const { modes, topopolis } = drawnSpace(ready, layer);
    for (const mode of modes) {
      for (const cutaway of topopolis === undefined ? [undefined] : CUTAWAY_MODES) {
        const name = `${mode}, layer ${String(layer)}, ${cutaway ?? "whole"}`;
        handle({ type: "view", view: { ...VIEW, cutaway, layer, world: world(mode) } });
        answers[name] = received.at(-1);
        if (mode !== "orbital") {
          handle({ entry: 1, type: "inspect" });
          answers[`an inspected cell of ${name}`] = received.at(-1);
        }
      }
    }
  }

  return { answers, ready };
}

describe("a registered model and its document show the same", () => {
  for (const definition of listModels()) {
    const model = definition.id;
    for (const { name, values } of settingsOf(definition)) {
      it(
        `${model}, with ${name}`,
        { timeout: budgetFor(2, MS_PER_COMPARISON + LATER * msPerTick(model)) },
        async () => {
          const build = await loadPrintedModel(await printedTemplate(model));
          using registered = createModelWorld(model, values, SEED);
          using edited = build(SEED, values);
          const found: string[] = [];
          for (const ticks of [0, LATER]) {
            registered.run(ticks);
            edited.run(ticks);
            const before = fnv1a64(edited.serialise());
            const segments = segmentsOf(registered);
            for (const part of differences(shown(registered, segments), shown(edited, segments))) {
              found.push(`${part} at tick ${String(ticks)}`);
            }
            // Drawing computes values of cells nothing has looked at yet, and must leave the world's snapshot as it was.
            expect(fnv1a64(edited.serialise())).toBe(before);
          }
          expect(found).toEqual([]);
        },
      );
    }

    it(
      `${model}, drawn by the runner in every mode, layer and cutaway`,
      { timeout: budgetFor(2, MS_PER_COMPARISON + msPerTick(model)) },
      async () => {
        const registered = await drawn(model, undefined);
        const edited = await drawn(model, await printedTemplate(model));
        // Only a program names the tiers it is drawn on.
        const { spaces, ...rest } = edited.ready;
        expect({
          ...rest,
          spaces: spaces.map((space) => ({ ...space, tier: undefined })),
        }).toStrictEqual(registered.ready);
        expect(differences(registered.answers, edited.answers)).toEqual([]);
      },
    );
  }
});

describe("a document's own names", () => {
  it(
    "reach the viewer: the parameter that chooses the simulated segment is the one the projection names",
    { timeout: budgetFor(1, MS_PER_COMPARISON + msPerTick("heavens-river")) },
    async () => {
      const source = (await printedTemplate("heavens-river")).replaceAll(
        "focusSegment",
        "chosenSegment",
      );
      const { ready } = await drawn("heavens-river", source);
      expect(drawnSpace(ready, 0).topopolis?.focusParameter).toBe("chosenSegment");
    },
  );
});

/** A ring among the bodies of a star system whose only layer is of the bodies, so no layer is drawn on the ring. */
const BODY_LAYER_SOURCE = `import { model, u8 } from "@mearman/motes-wasm/model";
const m = model("system");
const sky = m.tier("sky");
const ring = m.tier("ring");
sky.ringSystem({
  bodies: [{ angle: 0, au: 0, kind: "star", name: "Sun", speed: 0 }],
  ring,
  sectors: 2,
  spin: 0,
  star: "Sun",
});
ring.topopolis(3, 1, 4, 1);
const body = sky.patches("body", { mark: u8(1) });
ring.patches("segment", { mark: u8(2) });
m.layer(body.mark, "Mark", "sequential", [0, 2]);
export const build = m.build;
`;

describe("a ring world whose only layer is of its star system's bodies", () => {
  it("answers every mode it offers", async () => {
    const { answers, ready } = await drawn("heavens-river", BODY_LAYER_SOURCE);
    expect(drawnSpace(ready, 0).modes).toEqual(["orbital", "slice"]);
    for (const [name, answer] of Object.entries(answers)) {
      expect(parseResponse(structuredClone(answer)).type, name).toBe(
        name.startsWith("an inspected cell") ? "inspection" : "frame",
      );
    }
  });
});
