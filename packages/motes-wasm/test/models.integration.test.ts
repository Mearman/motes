import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import * as motes from "@mearman/motes-wasm";
import type { EvaluationRecord, SearchOptions } from "@mearman/motes-wasm";
import { fnv1a64, goldenModels } from "./golden-models.ts";
import {
  storedBaselineSeeds,
  storedBaselines,
  storedCrossLanguageModels,
  storedManifest,
  storedSearches,
} from "./stored-goldens.ts";
import { budgetFor } from "../../../test/support/test-budget.ts";
import { msPerTick } from "../../../test/support/model-costs.ts";

const SIZE = 8;
/** A cell of a lattice by its coordinates, which differ so a swapped axis shows. */
const COLUMN = 2;
const ROW = 3;
const SEED = 3;
const TICKS = 4;
const HALF_TICKS = 2;
const SHARDS = 3;
/** More shards than a Morris trajectory has points. */
const MANY_SHARDS = 7;
const BUDGET = 24;
const REPLICATES = 2;
const BATCH = 4;
const POPULATION = 4;
const POOL = 3;
/** The coordinates of a point of a plane. */
const PLANE = 2;
/** The categorical class flocking draws its boids in. */
const BOID_CLASS = 2;
/** How many times the cost of a tick of the model in model-costs.ts the recomputation of the goldens costs for each tick of each model it runs, taken as the slowest of repeated runs on an idle host: it steps every registered model to its baseline at every stored seed through a model world, and runs every golden search. */
const GOLDEN_FACTOR = 0.1;
/** What one tick of a model world costs on an idle host in milliseconds, taken as the slowest of repeated runs there over these tests. */
const MS_PER_TICK = 8;
/** What one run of a search costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_RUN = 3;
/** What stepping every registered model to its baseline once costs the engine, in milliseconds. */
const baselineMs = (): number =>
  motes.listModels().reduce((total, model) => total + model.baselineTicks * msPerTick(model.id), 0);
/** The cells of the README's 32 by 32 Game of Life. */
const README_CELLS = 1024;
/** Bytes that are no snapshot. */
const GARBAGE = Uint8Array.from({ length: POOL }, (_, index) => index + 1);

test(
  "the Node build reproduces every model's baseline at every stored seed and every search golden through the step API",
  { timeout: budgetFor(storedBaselineSeeds().length, baselineMs() * GOLDEN_FACTOR) },
  () => {
    const computed = goldenModels(motes, storedBaselineSeeds());
    const stored = storedSearches();
    expect(computed.baselines).toEqual(storedBaselines());
    expect(computed.searches).toEqual(stored.searches);
    expect(computed.numeric).toEqual(stored.numeric);
    expect(computed.logsMatchText).toBe(true);
  },
);

test("the stored baselines hold every registered model at every baseline seed and nothing else", () => {
  const seeds = storedBaselineSeeds().map(String);
  const stored = storedBaselines();
  expect(Object.keys(stored)).toEqual(motes.listModels().map((model) => model.id));
  for (const [id, bySeed] of Object.entries(stored)) {
    expect({ id, seeds: Object.keys(bySeed).toSorted() }).toEqual({ id, seeds: seeds.toSorted() });
  }
});

describe("model worlds", () => {
  test("list every registered model with its parameters and layers", () => {
    const models = motes.listModels();
    expect(models.map((model) => model.id)).toEqual(Object.keys(storedBaselines()));
    const life = models.find((model) => model.id === "life");
    expect(life?.parameters.size).toMatchObject({ kind: "integer" });
    expect(typeof life?.layers[0]?.field).toBe("string");
    expect(structuredClone(models)).toEqual(models);
  });

  test(
    "step, save, restore and read out layers",
    { timeout: budgetFor(TICKS, MS_PER_TICK) },
    () => {
      using world = motes.createModelWorld("life", { size: SIZE }, SEED);
      expect(world.values).toMatchObject({ size: SIZE });
      world.step();
      world.step();
      expect(world.tick).toBe(HALF_TICKS);
      const saved = world.serialise();
      world.run(HALF_TICKS);
      const later = world.metrics();
      world.restore(saved);
      expect(world.tick).toBe(HALF_TICKS);
      world.run(HALF_TICKS);
      expect(world.metrics()).toEqual(later);
      expect(later).toEqual(motes.evaluateModel("life", { size: SIZE }, SEED, TICKS));
      const space = world.space();
      expect(space.cellCount).toBe(SIZE * SIZE);
      expect([...space.axisSizes]).toEqual([SIZE, SIZE]);
      expect(space.centres).toBeInstanceOf(Float64Array);
      expect(space.centres.length).toBe(space.cellCount * space.dimensions);
      expect(world.cellContaining([COLUMN, ROW])).toBe(ROW * SIZE + COLUMN);
      expect(world.cellContaining([SIZE, 0])).toBe(0);
      expect(() => world.cellContaining([0])).toThrow(RangeError);
      const [layer] = world.layers;
      if (layer === undefined) {
        throw new Error("life has no layer");
      }
      const data = world.layerData(layer.kind, layer.field);
      expect(data.anchored).toBe(true);
      expect(data.values).toBeInstanceOf(Float64Array);
      expect([...data.slots]).toEqual(Array.from({ length: space.cellCount }, (_, cell) => cell));
      expect(data.positions.length).toBe(0);
      expect([...world.layerBytes(layer.kind, layer.field)]).toEqual([...data.values]);
    },
  );

  test("read out agents as typed arrays aligned by mote", () => {
    using world = motes.createModelWorld("flocking", {}, SEED);
    expect(world.agentLayers).toEqual([
      {
        colour: { by: "class", class: BOID_CLASS },
        heading: ["vx", "vy"],
        kind: "boid",
        label: "Boids",
      },
    ]);
    const data = world.agentData(0);
    const count = data.slots.length;
    expect(count).toBeGreaterThan(0);
    expect(data.positions).toBeInstanceOf(Float64Array);
    expect(data.positions.length).toBe(PLANE * count);
    expect(data.heading.length).toBe(PLANE * count);
    expect(data.colour.length).toBe(0);
    expect(data.size.length).toBe(0);
    expect(() => world.agentData(1)).toThrow(RangeError);
    using life = motes.createModelWorld("life", {}, SEED);
    expect(life.agentLayers).toEqual([]);
    const predators = motes.listModels().find((model) => model.id === "predator-prey");
    expect(predators?.agentLayers.map((layer) => layer.kind)).toEqual(["sheep", "wolf"]);
  });

  test("refuse an unknown model, parameter or value with a RangeError", () => {
    expect(() => motes.createModelWorld("no-such-model", {}, 1)).toThrow(RangeError);
    expect(() => motes.createModelWorld("life", { nothing: 1 }, 1)).toThrow(
      /no parameter nothing/u,
    );
    expect(() => motes.evaluateModel("life", { density: 2 }, 1, 1)).toThrow(RangeError);
    using world = motes.createModelWorld("life", {}, 1);
    expect(() => world.layerData("nothing", "alive")).toThrow(RangeError);
    expect(() => {
      world.restore(GARBAGE);
    }).toThrow(RangeError);
  });
});

/**
 * The golden searches' model.
 * @param values - The point.
 * @param seed - The seed.
 * @returns `near` and `far`.
 */
function nearFar(values: motes.Values, seed: number): motes.Metrics {
  const xs = Object.values(values).map(Number);

  return {
    far: xs.reduce((sum, x) => sum + (x - 2) * (x - 2), 0),
    near: seed + xs.reduce((sum, x) => sum + x * x, 0),
  };
}

/**
 * A three-parameter search over a space the caller evaluates.
 * @param searcher - The searcher.
 * @returns The options.
 */
function spaceSearch(searcher: motes.SearcherSpec): SearchOptions {
  const axis = { kind: "real", max: 3, min: -3 } as const;

  return {
    batchSize: BATCH,
    budget: BUDGET,
    objectives: [{ direction: "minimise", name: "near" }],
    replicates: REPLICATES,
    searcher,
    seed: SEED,
    space: { x0: axis, x1: axis, x2: axis },
  };
}

describe("the step API", () => {
  test(
    "a pool completing runs out of order reproduces the sequential log",
    { timeout: budgetFor(BUDGET * REPLICATES * 2, MS_PER_RUN) },
    () => {
      const options: SearchOptions = {
        batchSize: BATCH,
        budget: BUDGET,
        model: "life",
        objectives: [{ direction: "maximise", name: "density" }],
        ranges: { density: { max: 0.6, min: 0.1 } },
        replicates: REPLICATES,
        searcher: { name: "genetic", populationSize: POPULATION },
        seed: SEED,
        ticks: TICKS,
        values: { size: SIZE },
      };
      const sequential = motes.runSearch(options);
      using search = motes.createSearch(options);
      const pending: motes.RunRequest[] = [];
      while (!search.done) {
        pending.push(...search.ask(POOL - pending.length));
        // The worker holding the newest run finishes first.
        const run = pending.pop();
        if (run !== undefined) {
          const record: EvaluationRecord = motes.evaluateRun(
            structuredClone(options),
            structuredClone(run),
          );
          search.tell([record]);
        }
      }
      expect(search.outcome()).toEqual(sequential);
      expect(sequential.log).toHaveLength(BUDGET);
    },
  );

  test("takes the command line's names for a searcher and a direction", () => {
    const options = spaceSearch({ name: "latin-hypercube" });
    const named = motes.runSearch(options, { evaluate: nearFar });
    const spelt = motes.runSearch(
      { ...options, objectives: [{ direction: "min", name: "near" }], searcher: { name: "lhs" } },
      { evaluate: nearFar },
    );
    expect(spelt).toEqual(named);
  });

  test.each([["random"], ["genetic"]] as const)(
    "shards of a %s search merge into the unsharded log",
    { timeout: budgetFor(SHARDS + 1, MS_PER_RUN) },
    (name) => {
      const searcher: motes.SearcherSpec =
        name === "genetic" ? { name, populationSize: POPULATION } : { name };
      const whole = motes.runSearch(spaceSearch(searcher), { evaluate: nearFar });
      const shards = Array.from({ length: SHARDS }, (_, index) =>
        motes.runSearch(
          { ...spaceSearch(searcher), shard: { count: SHARDS, index: index + 1 } },
          { evaluate: nearFar },
        ),
      );
      expect(shards.every((shard) => shard.evaluations === undefined)).toBe(true);
      expect(motes.mergeLogs(shards.map((shard) => shard.log))).toEqual(whole.log);
      expect(() => motes.mergeLogs([shards[0]?.log ?? []])).toThrow(RangeError);
    },
  );

  test("a log's summary gives the objectives the search told and ranks the candidates, partial logs included", () => {
    const options = spaceSearch({ name: "random" });
    const outcome = motes.runSearch(options, { evaluate: nearFar });
    const summary = motes.summariseLog(options, outcome.log);
    expect(summary.pending).toBe(0);
    expect(
      summary.candidates.map(({ candidate, objectives }) => ({ candidate, objectives })),
    ).toEqual(outcome.evaluations);
    expect(
      summary.candidates.every((candidate) => candidate.replicates.near?.count === REPLICATES),
    ).toBe(true);
    const best = Math.min(
      ...summary.candidates.map((candidate) => candidate.objectives[0] ?? Number.NaN),
    );
    expect(
      summary.candidates
        .filter((candidate) => candidate.rank === 0)
        .map((candidate) => candidate.objectives[0]),
    ).toEqual([best]);
    const partial = motes.summariseLog(options, outcome.log.slice(0, REPLICATES + 1));
    expect(partial.candidates).toHaveLength(1);
    expect(partial.pending).toBe(1);
    expect(() => motes.summariseLog(options, [...outcome.log, ...outcome.log])).toThrow(RangeError);
  });

  test(
    "an observed run's statistics are the ones a caller gets from the samples it read",
    { timeout: budgetFor(TICKS * REPLICATES * 2, MS_PER_TICK) },
    () => {
      const values = { size: SIZE };
      const observe = { every: HALF_TICKS, from: 0 };
      const options = {
        aggregate: "worst",
        budget: REPLICATES,
        model: "life",
        objectives: [{ bound: 0, direction: "maximise", name: "alive.min" }],
        observe,
        ranges: { density: { max: 1, min: 0 } },
        replicates: REPLICATES,
        searcher: { name: "random" },
        seed: SEED,
        ticks: TICKS,
        values,
      } as const satisfies SearchOptions;
      expect(() => motes.runSearch({ ...options, replicates: 1 })).toThrow(
        "aggregate worst needs replicates of at least 2",
      );
      const { evaluations, log } = motes.runSearch(options);
      const least = log.map(({ candidate, metrics, seed }) => {
        using world = motes.createModelWorld("life", { ...values, ...candidate.values }, seed);
        const samples = [world.metrics()];
        while (world.tick < TICKS) {
          world.run(HALF_TICKS);
          samples.push(world.metrics());
        }
        const expected = motes.observedMetrics(samples, world.metrics());
        expect(metrics).toEqual(expected);
        expect(Object.keys(metrics)).toEqual(motes.observedNames(["alive", "density"]));

        return expected["alive.min"] ?? Number.NaN;
      });
      expect(evaluations?.[0]?.objectives).toEqual([-Math.min(...least)]);
      expect(motes.summariseLog(options, log).candidates[0]?.objectives).toEqual(
        evaluations?.[0]?.objectives,
      );
      expect(() => motes.observedMetrics([], { alive: 1 })).toThrow(RangeError);
      // The first fifth is left out and the rest sampled twenty times.
      const suggestion = { observe: { every: 4, from: 20 }, ticks: 100 };
      expect(motes.suggestedObservation(suggestion.ticks)).toEqual(suggestion.observe);
      expect(() => motes.suggestedObservation(-1)).toThrow(RangeError);
    },
  );

  test("records cross with every bit, negative zero included", () => {
    const seen: (readonly EvaluationRecord[])[] = [];
    const outcome = motes.runSearch(spaceSearch({ name: "random" }), {
      evaluate: () => ({ near: -0 }),
      onBatch: (records) => {
        seen.push(records);
      },
    });
    expect(seen.flat()).toEqual(outcome.log);
    expect(outcome.log.every((record) => Object.is(record.metrics.near, -0))).toBe(true);
  });

  test("give a caller's evaluate each run's own values and seed", () => {
    const log = motes.runSearch(spaceSearch({ name: "random" }), {
      evaluate: (values, seed) => ({ near: seed + Number(values.x0) }),
    }).log;
    expect(
      log.every(
        (record) => record.metrics.near === record.seed + Number(record.candidate.values.x0),
      ),
    ).toBe(true);
  });

  test("refuse a record that was not asked for, with a RangeError", () => {
    using search = motes.createSearch(spaceSearch({ name: "random" }));
    const [run] = search.ask(1);
    if (run === undefined) {
      throw new Error("no run");
    }
    expect(() => {
      search.tell([{ ...run, metrics: { near: 1 }, seed: run.seed + 1 }]);
    }).toThrow(RangeError);
    expect(() => {
      search.tell([{ ...run, metrics: { near: Number.NaN } }]);
    }).toThrow(RangeError);
    expect(() => {
      search.runBatch();
    }).toThrow(/evaluated by the caller/u);
    expect(() => {
      search.outcome();
    }).toThrow(RangeError);
    expect(() => motes.createSearch({ ...spaceSearch({ name: "random" }), budget: 0 })).toThrow(
      RangeError,
    );
  });

  test(
    "a model analysis equals its analysis performed by the caller",
    { timeout: budgetFor(TICKS, MS_PER_TICK) },
    () => {
      const options: motes.AnalysisOptions = {
        method: { levels: 4, name: "morris", trajectories: 3 },
        metric: "density",
        model: "life",
        ranges: { density: { max: 0.6, min: 0.1 } },
        seed: SEED,
        ticks: TICKS,
        values: { size: SIZE },
      };
      const analysis = motes.createAnalysis(options);
      const search: SearchOptions = {
        budget: 1,
        model: "life",
        objectives: [],
        ranges: { density: { max: 0.6, min: 0.1 } },
        searcher: { name: "random" },
        seed: SEED,
        ticks: TICKS,
        values: { size: SIZE },
      };
      const records = analysis.runs.map((run) => motes.evaluateRun(search, run)).reverse();
      expect(analysis.finish(records)).toEqual(motes.analyseSensitivity(options));
    },
  );

  test.each([
    [{ levels: 4, name: "morris", trajectories: 3 }],
    [{ name: "sobol", resamples: 20, samples: 8 }],
  ] as const)(
    "shards of a %j analysis merge into the unsharded analysis",
    { timeout: budgetFor(TICKS * REPLICATES, MS_PER_TICK) },
    (method) => {
      const options: motes.AnalysisOptions = {
        method,
        metric: "density",
        model: "life",
        ranges: { density: { max: 0.6, min: 0.1 } },
        replicates: REPLICATES,
        seed: SEED,
        ticks: TICKS,
        values: { size: SIZE },
      };
      const whole = motes.analyseSensitivity(options);
      for (const count of [2, SHARDS, MANY_SHARDS]) {
        const shards = Array.from({ length: count }, (_, index) =>
          motes.analyseShard({ ...options, shard: { count, index: index + 1 } }),
        );
        expect(shards.every((shard) => shard.length > 0)).toBe(true);
        expect(shards.flat()).toHaveLength(motes.createAnalysis(options).runs.length);
        expect(motes.mergeAnalysisLogs(options, [...shards].reverse())).toEqual(whole);
        expect(() => motes.mergeAnalysisLogs(options, shards.slice(1))).toThrow(RangeError);
        expect(() => motes.mergeAnalysisLogs(options, [...shards, shards[0] ?? []])).toThrow(
          RangeError,
        );
        expect(() => motes.analyseSensitivity({ ...options, shard: { count, index: 1 } })).toThrow(
          RangeError,
        );
      }
    },
  );

  test("a sharded analysis over a space is performed by the caller", () => {
    const options: motes.AnalysisOptions = {
      method: { name: "sobol", samples: 8 },
      metric: "value",
      seed: 1,
      space: { a: { kind: "real", max: 1, min: 0 }, b: { kind: "real", max: 1, min: 0 } },
    };
    const evaluate = (values: motes.Values): motes.Metrics => ({
      value: Number(values.a) + 2 * Number(values.b),
    });
    const shards = [1, 2].map((index) =>
      motes.analyseShard({ ...options, shard: { count: 2, index } }, evaluate),
    );
    expect(motes.mergeAnalysisLogs(options, shards)).toEqual(
      motes.analyseSensitivity(options, evaluate),
    );
  });
});

describe("the README", () => {
  test.each([["readme-models-example.ts"], ["readme-search-example.ts"]])(
    "holds %s, whose exports it prints",
    (file) => {
      const example = readFileSync(join(import.meta.dirname, file), "utf8");
      const readme = readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8");
      // The formatter may break a line that `export` lengthens, so the two are compared without their line breaks.
      const joined = (text: string): string => text.replaceAll(/\s+/gu, " ");
      expect(joined(readme)).toContain(
        joined(`\`\`\`ts\n${example.replaceAll("export const", "const")}`),
      );
    },
  );

  test("its model example runs as it says", async () => {
    const { cells, ids, same } = await import("./readme-models-example.ts");
    expect(ids).toEqual(motes.listModels().map((model) => model.id));
    expect(cells).toBe(README_CELLS);
    expect(same).toBe(true);
  });

  test("its search example runs as it says", async () => {
    const { identical, shardsMerge } = await import("./readme-search-example.ts");
    expect(identical).toBe(true);
    expect(shardsMerge).toBe(true);
  });
});

const V3_FORMAT_VERSION = 3;
const EAGER_CENTRES_LIMIT = 65_536;
const INSPECT_INITIAL_RUN = 4;
const INSPECT_FOLLOWUP_RUN = 6;

describe("v3 manifest crossLanguageModels & Heaven's River ModelWorld", () => {
  test(
    "verifies v3_manifest crossLanguageModels digests via ModelWorld",
    {
      timeout: budgetFor(
        storedCrossLanguageModels().ticks,
        Object.keys(storedCrossLanguageModels().models).reduce((ms, id) => ms + msPerTick(id), 0) *
          GOLDEN_FACTOR,
      ),
    },
    () => {
      const manifest = storedManifest();
      expect(manifest.formatVersion).toBe(V3_FORMAT_VERSION);
      const cross = storedCrossLanguageModels();
      for (const [id, entry] of Object.entries(cross.models)) {
        using world = motes.createModelWorld(id, {}, cross.seed);
        world.run(cross.ticks);
        expect(fnv1a64(world.serialise())).toBe(entry.digest);
      }
    },
  );

  test("heavens-river exposes tiered spaces, orbital/segment frames, and pure observation invariance", () => {
    using inspected = motes.createModelWorld("heavens-river", {}, 1);
    using clean = motes.createModelWorld("heavens-river", {}, 1);

    expect(inspected.tierCount()).toBeGreaterThan(1);
    const macroSpace = inspected.space();
    expect(macroSpace.spaceKind.kind).toBe("topopolis");
    expect(macroSpace.cellCount).toBeGreaterThan(EAGER_CENTRES_LIMIT);
    expect(macroSpace.centres.length).toBe(0);

    const tier0 = inspected.tierSpace(0);
    const tier1 = inspected.tierSpace(1);
    expect(tier0.spaceKind.kind).toBe("orbitalSystem");
    expect(tier1.spaceKind.kind).toBe("topopolis");
    expect(tier1.centres.length).toBe(0);
    expect(() => inspected.tierSpace(inspected.tierCount())).toThrow(RangeError);

    inspected.run(INSPECT_INITIAL_RUN);
    clean.run(INSPECT_INITIAL_RUN);

    const orbital = inspected.orbitalFrame();
    expect(orbital).toBeDefined();
    expect(orbital?.tick).toBe(INSPECT_INITIAL_RUN);
    expect(orbital?.bodies.length).toBeGreaterThan(0);
    expect(orbital?.knotCenterline.length).toBeGreaterThan(0);
    expect(orbital?.dockSegments.length).toBe(motes.DOCK_COUNT);

    const primaryLayer = inspected.layers[0];
    expect(primaryLayer).toBeDefined();
    if (primaryLayer !== undefined) {
      const segFrame = inspected.segmentFrame(0, primaryLayer.field);
      expect(inspected.segmentFrame(0, undefined)).toEqual({
        ...segFrame,
        max: 1,
        min: 0,
        values: segFrame?.values.map(() => Number.NaN),
      });
      expect(segFrame).toBeDefined();
      expect(segFrame?.segment).toBe(0);
      expect(segFrame?.values.length).toBeGreaterThan(0);
      const cellVal = inspected.inspectSegmentCell(0, primaryLayer.field, 0);
      expect(Number.isFinite(cellVal)).toBe(true);
      expect(() => inspected.inspectSegmentCell(0, "no-such-layer", 0)).toThrow(RangeError);
    }

    const layerToRead = inspected.layers.find((layer) => layer.kind === "monorail") ?? primaryLayer;
    if (layerToRead !== undefined) {
      const layerReadout = inspected.layerData(layerToRead.kind, layerToRead.field);
      expect(Array.isArray(layerReadout.slots)).toBe(true);
    }

    inspected.run(INSPECT_FOLLOWUP_RUN);
    clean.run(INSPECT_FOLLOWUP_RUN);
    expect(inspected.serialise()).toEqual(clean.serialise());
    expect(inspected.metrics()).toEqual(clean.metrics());
  });
});
