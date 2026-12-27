import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import { fnv1a64 } from "../src/web/index.ts";
import { baselineSeeds, readBaselines } from "./support/baselines.ts";
import { TEMPLATES } from "./support/documents.ts";
import {
  corpusCases,
  corpusDocument,
  describeNumber,
  describedBits,
  documentComparisons,
  isModelWorld,
  loadTypeScript,
  runTypeScript,
} from "./support/printed-corpus.ts";
import { evaluate } from "./support/reference-evaluator.ts";
import { msPerTick } from "./support/model-costs.ts";
import { budgetFor } from "./support/test-budget.ts";
import type { CorpusCase, Outcome } from "./support/printed-corpus.ts";

/** What one tick of a corpus program that is no registered model's costs on an idle host in milliseconds, taken as the slowest of repeated runs there over those programs, which are small by design: the load of the program dominates their few ticks. */
const FIXTURE_MS_PER_TICK = 44;

/**
 * What one tick of a case's world costs: the registered model's, or a corpus program's at most.
 * @param run - The case.
 * @returns The milliseconds.
 */
function msPerTickOf(run: Readonly<CorpusCase>): number {
  const id = run.registered ?? run.template;

  return id === undefined ? FIXTURE_MS_PER_TICK : msPerTick(id);
}

/**
 * The time the tests of a case may take, derived from the ticks of the worlds they run and what a tick of each costs.
 * @param runs - The cases whose worlds the test runs.
 * @returns The budget in milliseconds.
 */
function budgetOf(...runs: readonly Readonly<CorpusCase>[]): number {
  return budgetFor(
    1,
    runs.reduce((ms, run) => ms + run.ticks * msPerTickOf(run), 0),
  );
}

const directory = mkdtempSync(join(tmpdir(), "motes-corpus-"));
afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

const outcomes = new Map<string, Promise<Outcome>>();
async function outcomeAt(entry: Readonly<CorpusCase>, seed: number): Promise<Outcome> {
  const key = `${entry.id}@${String(seed)}`;
  const known = outcomes.get(key);
  if (known !== undefined) {
    return known;
  }
  const running = runTypeScript(entry, directory, seed);
  outcomes.set(key, running);

  return running;
}
async function outcomeOf(entry: Readonly<CorpusCase>): Promise<Outcome> {
  return outcomeAt(entry, entry.seed);
}

function caseNamed(id: string): CorpusCase {
  const found = corpusCases().find((entry) => entry.id === id);
  if (found === undefined) {
    throw new Error(`the corpus has no case ${id}`);
  }

  return found;
}

describe("the printed TypeScript on the engine", () => {
  for (const entry of corpusCases()) {
    it(
      `runs ${entry.id} and reports each metric the document declares`,
      { timeout: budgetOf(entry) },
      async () => {
        const outcome = await outcomeOf(entry);
        expect(Object.keys(outcome.metrics).toSorted()).toEqual(
          corpusDocument(entry)
            .metrics.map((metric) => metric.id)
            .toSorted(),
        );
      },
    );
  }

  describe("gives what the manifest states", () => {
    for (const entry of corpusCases().filter((found) => found.expect !== undefined)) {
      it(
        `${entry.id}: the metrics it names, with the sign of every zero`,
        { timeout: budgetOf(entry) },
        async () => {
          const { metrics } = await outcomeOf(entry);
          for (const [name, value] of Object.entries(entry.expect ?? {})) {
            expect(metrics[name], name).toEqual(value);
          }
        },
      );
    }

    for (const entry of corpusCases().filter((found) => found.equalMetrics !== undefined)) {
      it(
        `${entry.id}: the metrics it says are equal, to the bit`,
        { timeout: budgetOf(entry) },
        async () => {
          const { metrics } = await outcomeOf(entry);
          for (const [first, second] of entry.equalMetrics ?? []) {
            expect(metrics[first], `${first} and ${second}`).toEqual(metrics[second]);
          }
        },
      );
    }

    for (const entry of corpusCases().filter((found) => found.equals !== undefined)) {
      const other = caseNamed(entry.equals ?? "");
      it(
        `${entry.id}: the same metrics and snapshot as ${entry.equals ?? ""}`,
        { timeout: budgetOf(entry, other) },
        async () => {
          const [mine, theirs] = await Promise.all([outcomeOf(entry), outcomeOf(other)]);
          expect(mine.digest).toBe(theirs.digest);
          expect(mine.metrics).toEqual(theirs.metrics);
        },
      );
    }
  });

  it(
    "gives what the tree gives when evaluated directly, so no parenthesis changed a meaning",
    { timeout: budgetOf(caseNamed("precedence")) },
    async () => {
      const entry = caseNamed("precedence");
      const expected = corpusDocument(entry).metrics.map((metric) => {
        const value = evaluate(metric.e);

        return describeNumber(typeof value === "number" ? value : Number(value));
      });
      expect(Object.values((await outcomeOf(entry)).metrics)).toEqual(expected);
    },
  );

  describe("reproduces the registered model", () => {
    const baselines = readBaselines();
    const registeredCases = corpusCases().filter((found) => found.registered !== undefined);

    for (const entry of registeredCases) {
      const id = entry.registered ?? "";
      it(
        `${entry.id}: the snapshot digest and every metric the registered model reports`,
        { timeout: budgetOf(entry, entry) },
        async () => {
          const outcome = await outcomeOf(entry);
          using registered = createModelWorld(id, entry.values ?? {}, entry.seed);
          registered.run(entry.ticks);
          // Metrics first, as the printed programs are run: reading a generated field realises its chunks, which the snapshot records.
          const metrics = registered.metrics();
          expect(outcome.digest).toBe(fnv1a64(registered.serialise()));
          expect(Object.keys(outcome.metrics).toSorted()).toEqual(Object.keys(metrics).toSorted());
          for (const [name, value] of Object.entries(metrics)) {
            expect(outcome.metrics[name], name).toBe(describeNumber(value));
          }
        },
      );
    }

    // A layer's range may follow a parameter, so the layers of a world built with chosen values are the registered world's.
    for (const entry of registeredCases.filter((found) => found.values !== undefined)) {
      it(`${entry.id}: the layers of the world built with its values are the registered model's`, async () => {
        const { build } = await loadTypeScript(entry, directory);
        const built = build(entry.seed, entry.values);
        if (!isModelWorld(built)) {
          throw new TypeError(`${entry.id}'s build did not give a world`);
        }
        using world = built;
        using registered = createModelWorld(entry.registered ?? "", entry.values ?? {}, entry.seed);
        expect(world.layers).toEqual(registered.layers);
        expect(world.agentLayers).toEqual(registered.agentLayers);
      });
    }

    const LOWER_BOUND = 0;
    const DAM_RANGE_LOW = 0;
    const DAM_RANGE_FLOOR = 1;
    const DAM_RANGE_DEFAULT = 3;
    const DAM_RANGE_HIGH = 6;
    const RESERVOIR_DAM_RANGE_CASES = [
      { damHeight: DAM_RANGE_LOW, upper: DAM_RANGE_FLOOR },
      { damHeight: DAM_RANGE_DEFAULT, upper: DAM_RANGE_DEFAULT },
      { damHeight: DAM_RANGE_HIGH, upper: DAM_RANGE_HIGH },
    ] as const;

    it("reservoir-valley: scales its Water depth layer range with damHeight as the registered model does", async () => {
      const entry = registeredCases.find((found) => found.registered === "reservoir-valley");
      if (entry === undefined) {
        throw new Error("reservoir-valley is missing from registeredCases");
      }
      const { build } = await loadTypeScript(entry, directory);
      for (const { damHeight, upper } of RESERVOIR_DAM_RANGE_CASES) {
        const chosen = { damHeight };
        const built = build(entry.seed, chosen);
        if (!isModelWorld(built)) {
          throw new TypeError("reservoir-valley's build did not give a world");
        }
        using world = built;
        using registered = createModelWorld("reservoir-valley", chosen, entry.seed);
        expect(world.layers).toEqual(registered.layers);
        expect(world.layers.at(LOWER_BOUND)?.range).toEqual([LOWER_BOUND, upper]);
      }
    });

    // The stored baseline is of the registered model's defaults, so a case run with other values has none; the document is compared with it at every seed the baselines are stored at.
    for (const { baseline, entry, seed } of documentComparisons()) {
      const id = entry.registered ?? "";
      it(
        `${id}: the stored baseline at seed ${String(seed)}, the snapshot digest, the bits of every metric and each agent layer's readout`,
        { timeout: budgetOf(entry) },
        async () => {
          expect(baseline.seed).toBe(seed);
          expect(entry.ticks).toBe(baseline.ticks);
          const outcome = await outcomeAt(entry, seed);
          expect(
            Object.fromEntries(
              Object.entries(outcome.metrics).map(([name, value]) => [name, describedBits(value)]),
            ),
          ).toEqual(baseline.metrics);
          expect(outcome.agents).toEqual(baseline.agents);
          expect(outcome.digest).toBe(baseline.digest);
        },
      );
    }

    it("compares every registered model's document with its stored baseline at every seed the baselines are stored at, the lowest being the case's own", () => {
      const seeds = baselineSeeds();
      expect(
        documentComparisons()
          .map(({ entry, seed }) => `${entry.registered ?? ""}@${String(seed)}`)
          .toSorted(),
      ).toEqual(
        listModels()
          .flatMap(({ id }) => seeds.map((seed) => `${id}@${String(seed)}`))
          .toSorted(),
      );
      for (const { entry } of documentComparisons()) {
        expect(entry.seed, entry.id).toBe(baselines[entry.registered ?? ""]?.seed);
      }
    });

    for (const entry of registeredCases.filter((found) => found.values === undefined)) {
      const id = entry.registered ?? "";
      it(
        `${id}: the parameters, defaults, layers and agent layers the registered model declares`,
        { timeout: budgetOf(entry) },
        async () => {
          const registered = listModels().find((model) => model.id === id);
          if (registered === undefined) {
            throw new Error(`no registered model ${id}`);
          }
          const declared = (await loadTypeScript(entry, directory)).definition();
          expect(declared.id).toBe(id);
          expect(entry.ticks).toBe(registered.baselineTicks);
          expect(Object.keys(declared.parameters)).toEqual(Object.keys(registered.parameters));
          expect(declared.parameters).toEqual(registered.parameters);
          expect(declared.defaults).toEqual(registered.defaults);
          expect(declared.layers).toEqual(registered.layers);
          expect(declared.agentLayers).toEqual(registered.agentLayers);
        },
      );
    }
  });

  it("has a case for every template, run as the registered model of its name", () => {
    const templates = readdirSync(TEMPLATES)
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.slice(0, -".json".length))
      .toSorted();
    // A case with values runs a template again somewhere its defaults do not reach, so it is not the template's own case.
    const templated = corpusCases().filter(
      (found) => found.template !== undefined && found.values === undefined,
    );
    expect(
      templated
        .flatMap((found) => (found.template === undefined ? [] : [found.template]))
        .toSorted(),
    ).toEqual(templates);
    for (const entry of templated) {
      expect(entry.id).toBe(entry.template);
      expect(entry.registered).toBe(entry.template);
    }
  });
});
