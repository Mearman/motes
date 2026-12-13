import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import { fnv1a64 } from "../src/web/index.ts";
import {
  corpusCases,
  corpusDocument,
  describeNumber,
  runTypeScript,
} from "./support/printed-corpus.ts";
import { evaluate } from "./support/reference-evaluator.ts";
import type { CorpusCase, Outcome } from "./support/printed-corpus.ts";

/** What the gallery forms among the corpus lack of the registered model they reproduce. The dialect cannot yet express a count over every cell as a metric (`countWhere` is not a metric reporter), which is what two of forest fire's three metrics are; Life's fixture declares one of its two. An extension of the dialect closes each gap and its entry goes then: the test fails when a gap closes or another opens. */
const REGISTERED_METRIC_GAPS: Readonly<Record<string, readonly string[]>> = {
  "forest-fire": ["burning", "treeFraction"],
  life: ["density"],
};

const directory = mkdtempSync(join(tmpdir(), "motes-corpus-"));
afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

const outcomes = new Map<string, Promise<Outcome>>();
async function outcomeOf(entry: Readonly<CorpusCase>): Promise<Outcome> {
  const known = outcomes.get(entry.id);
  if (known !== undefined) {
    return known;
  }
  const running = runTypeScript(entry, directory);
  outcomes.set(entry.id, running);

  return running;
}

function caseNamed(id: string): CorpusCase {
  const found = corpusCases().find((entry) => entry.id === id);
  if (found === undefined) {
    throw new Error(`the corpus has no case ${id}`);
  }

  return found;
}

describe("the printed TypeScript on the engine", () => {
  it.each(corpusCases())(
    "runs $id and reports each metric the document declares",
    async (entry) => {
      const outcome = await outcomeOf(entry);
      expect(Object.keys(outcome.metrics).toSorted()).toEqual(
        corpusDocument(entry)
          .metrics.map((metric) => metric.id)
          .toSorted(),
      );
    },
  );

  it("gives the IEEE result of every operation whose Python builtin differs, as the manifest states", async () => {
    const entry = caseNamed("ieee-edges");
    expect(entry.expect).toBeDefined();
    expect((await outcomeOf(entry)).metrics).toEqual(entry.expect);
  });

  it("gives what the tree gives when evaluated directly, so no parenthesis changed a meaning", async () => {
    const entry = caseNamed("precedence");
    const expected = corpusDocument(entry).metrics.map((metric) => {
      const value = evaluate(metric.e);

      return describeNumber(typeof value === "number" ? value : Number(value));
    });
    expect(Object.values((await outcomeOf(entry)).metrics)).toEqual(expected);
  });

  describe("reproduces the registered model", () => {
    for (const entry of corpusCases().filter((found) => found.registered !== undefined)) {
      const id = entry.registered ?? "";
      it(`${id}: the snapshot digest and every metric the document declares`, async () => {
        const outcome = await outcomeOf(entry);
        using registered = createModelWorld(id, {}, entry.seed);
        registered.run(entry.ticks);
        expect(outcome.digest).toBe(fnv1a64(registered.serialise()));
        const metrics = registered.metrics();
        for (const [name, value] of Object.entries(outcome.metrics)) {
          expect(value, name).toBe(describeNumber(metrics[name] ?? Number.NaN));
        }
      });

      it(`${id}: lacks exactly the metrics the dialect cannot yet express`, () => {
        using registered = createModelWorld(id, {}, entry.seed);
        const declared = corpusDocument(entry).metrics.map((metric) => metric.id);
        const missing = Object.keys(registered.metrics())
          .filter((name) => !declared.includes(name))
          .toSorted();
        expect(missing).toEqual(REGISTERED_METRIC_GAPS[id]);
      });
    }
  });
});
