import { printPython, printTypeScript } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import { createAnalysis, createSearch, evaluateRun } from "@mearman/motes-wasm";
import type { EvaluationRecord, RunRequest, SearchOptions } from "@mearman/motes-wasm";
import { DEFAULT_BASELINE_TICKS } from "@mearman/motes-wasm/model";
import { decodeState, deflateCodec } from "@mearman/motes/web";
import { describe, expect, it } from "vitest";
import { decodeExperiment, encodeExperiment } from "../src/experiments/codec.ts";
import {
  analysisOptions,
  commandLine,
  defaultExperiment,
  problems,
  searchedSpace,
  searchOptions,
  WHOLE,
} from "../src/experiments/experiment.ts";
import type { Experiment, SearchedModel } from "../src/experiments/experiment.ts";
import { runLinker } from "../src/experiments/log-files.ts";
import { answerProgram, evaluateProgram, openingOf } from "../src/experiments/program-runs.ts";
import { readCode } from "../src/experiments/target.ts";
import type { Target } from "../src/experiments/target.ts";
import {
  defaultWorkerCount,
  MAX_PYTHON_WORKERS,
  MAX_WORKERS,
  workerBound,
} from "../src/experiments/workers.ts";
import { loadPrintedModel, loadProgram } from "../src/runtime/printed-model.ts";
import { documentModel } from "../src/runtime/printed.ts";
import { templates } from "../src/templates.ts";
import { libraryAnalysis, librarySearch } from "./support/library-experiments.ts";
import type { LibraryExperiment } from "./support/library-experiments.ts";
import { diskTemplates } from "../../test/support/documents.ts";
import { msPerTick } from "../../test/support/model-costs.ts";
import { budgetFor } from "../../test/support/test-budget.ts";

const TICKS = 7;
const SEED = 5;
const HELD_SIZE = 12;
const MODEL = "predator-prey";
/** The paths the sensitivity analysis takes through the parameters, each a run at its start and one after each parameter moves. */
const TRAJECTORIES = 2;
/** How many times the answered run is performed: by the program and by the engine's own model. */
const EVALUATIONS = 2;

/** A genetic search, whose candidates follow from every result, with values held away from their defaults, ticks away from the baseline, and the ranges named in another order than the model declares its parameters. */
const LIBRARY: LibraryExperiment = {
  batchSize: 3,
  budget: 12,
  model: MODEL,
  objectives: [{ direction: "maximise", name: "sheep" }],
  ranges: {
    wolf_reproduction: { max: 0.2, min: 0 },
    initial_sheep: { max: 200, min: 10 },
    sheep_gain: { max: 9, min: 1 },
  },
  replicates: 2,
  searcher: { name: "genetic", populationSize: 4 },
  seed: SEED,
  sensitivity: {
    method: { levels: 4, name: "morris", trajectories: TRAJECTORIES },
    metric: "wolves",
  },
  shard: WHOLE,
  ticks: TICKS,
  values: { size: HELD_SIZE },
};

/** The runs of the search and of the analysis above, for one model. */
const RUNS =
  LIBRARY.budget + TRAJECTORIES * (Object.keys(LIBRARY.ranges).length + 1) * LIBRARY.replicates;
/** How many models the log is compared over: the registered one, the document and the document its link gives back. */
const COMPARED = 3;

/** Performs one run of an experiment. */
type Perform = (run: RunRequest) => EvaluationRecord;

async function template(id: string): Promise<MotesDocument> {
  const document = await diskTemplates(id);
  if (document === undefined) {
    throw new Error(`${id} has no template`);
  }

  return document;
}

function searched(document: MotesDocument): SearchedModel {
  const { defaults, parameters } = documentModel(document);

  return {
    baselineTicks: undefined,
    defaults,
    parameters,
    reference: { document, kind: "document" },
  };
}

/** What performs the runs of a document's experiment as a worker does: its printed program, loaded and evaluated. */
async function evaluator(document: MotesDocument, experiment: Experiment): Promise<Perform> {
  const build = await loadPrintedModel(printTypeScript(document).text);

  return (run) =>
    evaluateProgram(build, { ticks: experiment.ticks, values: experiment.values }, run);
}

function logOf(options: SearchOptions, perform: Perform): string {
  using search = createSearch(options);
  while (!search.done) {
    search.tell(search.ask().map(perform));
  }

  return search.logJson();
}

/** A document as a target whose worlds this thread builds, where the page asks a worker. */
async function targetOf(document: MotesDocument): Promise<Target> {
  const { id, title } = documentModel(document);
  const source = printTypeScript(document).text;
  const build = await loadPrintedModel(source);

  return {
    ...searched(document),
    close: () => undefined,
    id,
    metrics: () => openingOf(build, {}, SEED).metrics,
    open: async (values, seed) => Promise.resolve(openingOf(build, values, seed)),
    program: { language: "typescript", source },
    title,
  };
}

describe("an experiment on a model of the user's own", () => {
  it(
    "writes the log of the same search of the registered model, and gives its analysis the same indices, before and after a link",
    { timeout: budgetFor(COMPARED * RUNS * TICKS, msPerTick(MODEL)) },
    async () => {
      const document = await template(MODEL);
      const own: Experiment = { ...LIBRARY, model: { document, kind: "document" } };
      const linked = await decodeExperiment(await encodeExperiment(own));
      expect(linked).toEqual(own);
      const library = librarySearch(LIBRARY);
      const registered: Perform = (run) => evaluateRun(library, run);
      const expected = logOf(library, registered);
      const analysis = createAnalysis(libraryAnalysis(LIBRARY, WHOLE));
      const indices = analysis.finish(analysis.runs.map(registered));
      await Promise.all(
        [own, linked].map(async (experiment) => {
          const perform = await evaluator(document, experiment);
          expect(logOf(searchOptions(experiment, searched(document)), perform)).toBe(expected);
          const mine = createAnalysis(analysisOptions(experiment, searched(document)));
          expect(mine.runs).toEqual(analysis.runs);
          expect(mine.finish(mine.runs.map(perform))).toEqual(indices);
        }),
      );
    },
  );

  it("runs an edited library model as edited, not as the library has it", async () => {
    const original = await template(MODEL);
    const document: MotesDocument = {
      ...original,
      params: original.params.map((parameter) =>
        parameter.id === "initial_wolves" && parameter.t === "int"
          ? { ...parameter, def: 0 }
          : parameter,
      ),
    };
    const experiment: Experiment = { ...LIBRARY, model: { document, id: MODEL, kind: "document" } };
    const linked = await decodeExperiment(await encodeExperiment(experiment));
    expect(linked.model).toEqual({ document, id: MODEL, kind: "document" });
    using search = createSearch(searchOptions(linked, searched(document)));
    const [run] = search.ask(1);
    if (run === undefined) {
      throw new Error("the search asks for no run");
    }
    const perform = await evaluator(document, linked);
    expect(perform(run).metrics.wolves).toBe(0);
    expect(evaluateRun(librarySearch(LIBRARY), run).metrics.wolves).toBeGreaterThan(0);
  });

  it(
    "links each run to the model it ran, at the run's values, seed and tick",
    { timeout: budgetFor(TICKS, msPerTick(MODEL)) },
    async () => {
      const document = { ...(await template(MODEL)), title: "Mine." };
      const target = await targetOf(document);
      const own: Experiment = { ...LIBRARY, model: { document, kind: "document" } };
      const values = { initial_sheep: 20, sheep_gain: 2, wolf_reproduction: 0.1 };
      const linkOf = runLinker(own, target, "");
      const link = await linkOf({
        candidate: { id: 0, values },
        metrics: {},
        replicate: 0,
        seed: SEED,
      });
      const state = await decodeState(link.replace("#/run/", ""), deflateCodec, templates);
      expect(state.model).toEqual(own.model);
      expect(state.values).toEqual({ ...target.defaults, size: HELD_SIZE, ...values });
      expect([state.seed, state.tick]).toEqual([SEED, TICKS]);
    },
  );

  it(
    "starts from the first numeric parameters over the model API's baseline, and has no command line",
    { timeout: budgetFor(DEFAULT_BASELINE_TICKS, msPerTick(MODEL)) },
    async () => {
      const target = await targetOf(await template(MODEL));
      const started = defaultExperiment(target, target.metrics({}));
      expect(Object.keys(started.ranges)).toEqual(["size", "initial_sheep"]);
      expect(started.ticks).toBe(DEFAULT_BASELINE_TICKS);
      expect(problems(started, target.metrics({}))).toEqual([]);
      expect(commandLine(started)).toBeUndefined();
    },
  );

  it("searches the parameters in the order the model declares and refuses what it does not declare", async () => {
    const { parameters } = searched(await template(MODEL));
    expect(Object.keys(searchedSpace(LIBRARY, parameters))).toEqual([
      "initial_sheep",
      "sheep_gain",
      "wolf_reproduction",
    ]);
    const refused = [
      [{ ranges: { cats: { max: 1, min: 0 } }, values: {} }, /no parameter cats/u],
      [{ ranges: {}, values: { cats: 1 } }, /no parameter cats/u],
      [{ ranges: { size: { max: 1000, min: 8 } }, values: {} }, /declares it from 8 to 128/u],
      [{ ranges: { size: { choices: [HELD_SIZE] } }, values: {} }, /not of the kind/u],
    ] as const;
    for (const [experiment, message] of refused) {
      expect(() => searchedSpace(experiment, parameters)).toThrow(message);
    }
    const choice = { rule: { choices: ["a", "b"], kind: "choice" } } as const;
    expect(() =>
      searchedSpace({ ranges: { rule: { choices: ["c"] } }, values: {} }, choice),
    ).toThrow(/no choice c/u);
  });

  it("says a model with no metric has nothing to search for", () => {
    expect(problems(LIBRARY, [])).toEqual([
      "The model reports no metric, so there is nothing to search for: add one to it.",
    ]);
  });

  it("holds code in its link as it was written, and refuses a document that is no model", async () => {
    const source = "import motes\n# caf\u00E9\n";
    const own: Experiment = { ...LIBRARY, model: { kind: "source", source } };
    expect(await decodeExperiment(await encodeExperiment(own))).toEqual(own);
    const document = { ...(await template(MODEL)), name: "" };
    const broken: Experiment = { ...LIBRARY, model: { document, kind: "document" } };
    await expect(decodeExperiment(await encodeExperiment(broken))).rejects.toThrow(
      /document is no model/u,
    );
  });
});

describe("the code an experiment is on", () => {
  it("is run as the document it reads as in either language, or as it was written outside the block dialect", async () => {
    const document = await template(MODEL);
    for (const { text } of [printTypeScript(document), printPython(document)]) {
      expect(readCode(text)).toEqual({ document, kind: "document" });
    }
    expect(readCode(`${printTypeScript(document).text}while (false) {}\n`)).toEqual({
      kind: "code",
      language: "typescript",
    });
    expect(() => readCode("print(1)")).toThrow(/from motes\.model/u);
  });
});

describe("a worker that runs programs", () => {
  it(
    "answers a run, an opening and a description with the program, and a failure with its message",
    { timeout: budgetFor(TICKS * EVALUATIONS, msPerTick(MODEL)) },
    async () => {
      const source = printTypeScript(await template(MODEL)).text;
      const run: RunRequest = { candidate: { id: 0, values: {} }, replicate: 0, seed: SEED };
      const settings = { ticks: TICKS, values: { size: HELD_SIZE } };
      expect(
        await answerProgram(loadProgram, { id: 1, kind: "run", run, settings, source }),
      ).toEqual({ id: 1, kind: "record", record: evaluateRun(librarySearch(LIBRARY), run) });
      expect(
        await answerProgram(loadProgram, {
          id: 2,
          kind: "open",
          seed: SEED,
          source,
          values: { size: HELD_SIZE },
        }),
      ).toMatchObject({
        kind: "opening",
        opening: { axisSizes: [HELD_SIZE, HELD_SIZE], metrics: ["sheep", "wolves", "grass"] },
      });
      expect(await answerProgram(loadProgram, { id: 3, kind: "describe", source })).toMatchObject({
        definition: { id: MODEL },
        kind: "definition",
      });
      expect(
        await answerProgram(loadProgram, { id: 4, kind: "describe", source: "nothing" }),
      ).toEqual({ id: 4, kind: "error", message: "the program has no import of the model API" });
    },
  );

  it("starts a worker per processor up to the bound of the language that runs the model", () => {
    const processors = MAX_WORKERS + 1;
    expect(defaultWorkerCount(processors, workerBound(undefined))).toBe(MAX_WORKERS);
    expect(defaultWorkerCount(processors, workerBound("typescript"))).toBe(MAX_WORKERS);
    expect(defaultWorkerCount(processors, workerBound("python"))).toBe(MAX_PYTHON_WORKERS);
    expect(defaultWorkerCount(0, workerBound("python"))).toBe(1);
  });
});
