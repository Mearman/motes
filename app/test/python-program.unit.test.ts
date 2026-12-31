import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { parseTypeScript, printPython, printTypeScript } from "@mearman/motes/document";
import { defaultCamera } from "@mearman/motes/web";
import type { ViewSelection, WorkerRequest, WorkerResponse } from "@mearman/motes/web";
import { listModels } from "@mearman/motes-wasm";
import type { ModelDefinition, Values } from "@mearman/motes-wasm";
import { loadPyodide } from "pyodide";
import { beforeAll, describe, expect, it } from "vitest";
import { createRunner } from "../src/runner.ts";
import type { LoadBuild } from "../src/runner.ts";
import { describeProgram } from "../src/runtime/describe.ts";
import { runsOnStage } from "../src/runtime/code-language.ts";
import { loadPrintedModel } from "../src/runtime/printed-model.ts";
import { createPythonPrograms } from "../src/runtime/python-program.ts";
import { createPythonRuntime } from "../src/runtime/python.ts";
import type { PythonRuntime } from "../src/runtime/python.ts";
import { defaultState } from "../src/viewer-state.ts";
import { documentedPrograms } from "../../test/support/documented-programs.ts";
import { templateOf } from "../../test/support/documents.ts";
import { msPerTick } from "../../test/support/model-costs.ts";
import { pyodideWheel } from "../../test/support/pyodide-wheel.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { TIERED_LAYERS, TIERED_SOURCE } from "../../test/support/tiered-program.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const SEED = 11;
/** The ticks each world runs: one, then a second reached by going back and playing it again from a snapshot. */
const TICKS = 2;
/** What starting Pyodide and installing the engine costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_TO_START = 5000;
/** What a check costs before its ticks on an idle host in milliseconds, taken as the slowest of repeated runs there over every model: percolation's, whose setup floods the lattice to a standstill in each world of either language. */
const MS_TO_BUILD = 8100;
/** How many times the cost of a tick in model-costs.ts a check of both languages takes: the TypeScript world's, the Python world's, and every reading of both the frames make. */
const BOTH_LANGUAGES = 10;
const CELL = 1;
const SPARSE = 0.1;
const SMALL = 16;

function example(name: string): string {
  return readFileSync(join(ROOT, "examples", "python", "model", name), "utf8");
}

/** What a runner answered to one request after another, each sent once the last was answered with a frame, an inspection or an error. */
async function answers(
  load: LoadBuild,
  requests: readonly WorkerRequest[],
): Promise<readonly WorkerResponse[]> {
  const received: WorkerResponse[] = [];
  let answered: () => void = () => undefined;
  const handle = createRunner(
    (response) => {
      received.push(response);
      if (response.type !== "ready") {
        answered();
      }
    },
    { load },
  );
  await requests.reduce(
    async (earlier, request) =>
      earlier.then(
        async () =>
          new Promise<void>((resolve) => {
            answered = resolve;
            handle(request);
          }),
      ),
    Promise.resolve(),
  );

  return received;
}

function requestsFor(
  model: ModelDefinition,
  source: string,
  values: Values,
): readonly WorkerRequest[] {
  const { view } = defaultState(model);
  // A ring seen from its sun has no cells to ask about, so its test also comes down to a segment.
  const inside: readonly WorkerRequest[] =
    view.world?.mode === "orbital"
      ? [
          {
            type: "view",
            view: { ...view, segment: CELL, world: { ...view.world, mode: "topopolis" } },
          },
        ]
      : [];

  return [
    { model: model.id, seed: SEED, source, tick: 1, type: "init", values, view },
    ...inside,
    { entry: CELL, type: "inspect" },
    { type: "back" },
    { tick: TICKS, type: "seek" },
  ];
}

let load: ReturnType<typeof createPythonPrograms>;
let runtime: PythonRuntime;

beforeAll(
  async () => {
    const indexURL = dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
    const pyodide = await loadPyodide({ indexURL });
    runtime = await createPythonRuntime(pyodide, pyodideWheel());
    load = createPythonPrograms(pyodide);
  },
  budgetFor(1, MS_TO_START),
);

describe("a model written in Python on the stage", () => {
  for (const model of listModels()) {
    it(
      `draws ${model.id} as its TypeScript does: layers, agents, drawing, metrics, inspection and digests`,
      {
        timeout: budgetFor(1, MS_TO_BUILD + TICKS * BOTH_LANGUAGES * msPerTick(model.id)),
      },
      async () => {
        const document = templateOf(model.id);
        const typescript = await answers(
          loadPrintedModel,
          requestsFor(model, printTypeScript(document).text, model.defaults),
        );
        const python = await answers(
          (source) => load(source).build,
          requestsFor(model, printPython(document).text, model.defaults),
        );
        expect(typescript.map(({ type }) => type)).not.toContain("error");
        // A registered model draws every tier it shows by a layer, so it offers its layers and no bare cells.
        const [ready] = typescript;
        expect(ready?.type === "ready" ? ready.layers.map(({ label }) => label) : ready).toEqual(
          model.layers.map(({ label }) => label),
        );
        expect(python).toEqual(typescript);
      },
    );
  }

  it(
    "draws each layer of a model of tiers on its own tier's space, as its TypeScript does",
    { timeout: budgetFor(1, MS_TO_BUILD) },
    async () => {
      const parsed = parseTypeScript(TIERED_SOURCE);
      if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.diagnostics));
      }
      const { document } = parsed;
      const view: ViewSelection = {
        axes: [0, 1],
        cells: true,
        fixed: [],
        hiddenAgents: [],
        layer: 0,
        segment: 0,
      };
      // Every layer in every mode its space may have, there and back, each with a cell of it inspected.
      const modes = ["orbital", "topopolis", "slice"] as const;
      const layers = TIERED_LAYERS.map((_, layer) => layer);
      const turns = [...layers, ...layers.toReversed()].flatMap((layer) =>
        modes.flatMap((mode): readonly WorkerRequest[] => [
          {
            type: "view",
            view: {
              ...view,
              layer,
              world: { axes: [0, 1, 2], camera: defaultCamera(mode), clip: undefined, mode },
            },
          },
          { entry: 0, type: "inspect" },
        ]),
      );
      const requests: readonly WorkerRequest[] = [
        { model: "tiers", seed: SEED, source: "", tick: TICKS, type: "init", values: {}, view },
        ...turns,
      ];
      const sourced = (source: string): readonly WorkerRequest[] =>
        requests.map((request) => (request.type === "init" ? { ...request, source } : request));
      const typescript = await answers(loadPrintedModel, sourced(printTypeScript(document).text));
      const python = await answers(
        (source) => load(source).build,
        sourced(printPython(document).text),
      );
      expect(python).toEqual(typescript);
      const slices = typescript.flatMap((answer) =>
        answer.type === "frame" && answer.mode === "slice" ? [answer] : [],
      );
      expect(
        new Set(
          slices.map(
            ({ height, view: { layer }, width }) =>
              `${String(layer)}: ${String(width)} by ${String(height)}`,
          ),
        ),
      ).toEqual(
        new Set(
          TIERED_LAYERS.map(
            ({ height, width }, layer) => `${String(layer)}: ${String(width)} by ${String(height)}`,
          ),
        ),
      );
    },
  );

  for (const { dropped, how } of [
    { dropped: /^m\.layer\(.*$/gmu, how: "no cell layer" },
    { dropped: /^m\.(?:agentLayer|layer)\(.*$/gmu, how: "no layer of any kind" },
  ]) {
    it(
      `draws a model of tiers with ${how} as its TypeScript does`,
      { timeout: budgetFor(1, MS_TO_BUILD) },
      async () => {
        const parsed = parseTypeScript(TIERED_SOURCE.replace(dropped, ""));
        if (!parsed.ok) {
          throw new Error(JSON.stringify(parsed.diagnostics));
        }
        const { document } = parsed;
        const view: ViewSelection = {
          axes: [0, 1],
          cells: true,
          fixed: [],
          hiddenAgents: [],
          layer: 0,
          segment: 0,
        };
        const requests = (source: string): readonly WorkerRequest[] => [
          { model: "tiers", seed: SEED, source, tick: TICKS, type: "init", values: {}, view },
          { entry: 0, type: "inspect" },
          { type: "step" },
        ];
        const typescript = await answers(
          loadPrintedModel,
          requests(printTypeScript(document).text),
        );
        const python = await answers(
          (source) => load(source).build,
          requests(printPython(document).text),
        );
        expect(typescript.map(({ type }) => type)).toEqual([
          "ready",
          "frame",
          "inspection",
          "frame",
        ]);
        expect(python).toEqual(typescript);
      },
    );
  }

  it("builds its world at the values it is given", async () => {
    const life = listModels().find(({ id }) => id === "life");
    if (life === undefined) {
      throw new Error("the engine registers no life model");
    }
    const document = templateOf("life");
    const values = { ...life.defaults, density: SPARSE, size: SMALL };
    const python = await answers(
      (source) => load(source).build,
      requestsFor(life, printPython(document).text, values),
    );
    expect(python).toEqual(
      await answers(loadPrintedModel, requestsFor(life, printTypeScript(document).text, values)),
    );
    expect(python).toContainEqual(
      expect.objectContaining({ height: SMALL, type: "frame", width: SMALL }),
    );
  });

  it("is described by the definition it declares, as its TypeScript is", async () => {
    const typescript = readFileSync(
      join(ROOT, "examples", "typescript", "model", "life.ts"),
      "utf8",
    );
    expect(runtime.describe(example("life.py"))).toEqual({
      definition: await describeProgram(typescript),
      type: "described",
    });
  });

  it("is described by its world and built from the seed alone when it defines only that", () => {
    const source = `${example("life.py").replace("definition = life.definition\nbuild = life.build\n", "")}

def build(seed: int) -> object:
    """Build the world at the defaults."""
    return life.build(seed)
`;
    expect(runtime.describe(source)).toMatchObject({
      definition: { id: "life", parameters: {} },
      type: "described",
    });
    using world = load(source).build(SEED);
    expect(world.metrics()).toHaveProperty("alive");
  });

  it.each(documentedPrograms("python").filter(({ code }) => runsOnStage(code)))(
    "runs as the documentation shows it, once pasted: $at",
    ({ code }) => {
      using world = load(code).build(SEED);
      world.step(1);
      expect(world.tick).toBe(1);
    },
  );

  it("says what it raised and on which line", () => {
    expect(
      runtime.describe("from motes.model import model\nraise ValueError('no model')\n"),
    ).toEqual({ message: "ValueError: no model (line 2)", type: "failed" });
    expect(runtime.describe("from motes.model import model\n")).toEqual({
      message: "the program defines no build",
      type: "failed",
    });
  });
});
