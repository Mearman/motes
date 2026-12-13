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

  describe("gives what the manifest states", () => {
    for (const entry of corpusCases().filter((found) => found.expect !== undefined)) {
      it(`${entry.id}: the metrics it names, with the sign of every zero`, async () => {
        const { metrics } = await outcomeOf(entry);
        for (const [name, value] of Object.entries(entry.expect ?? {})) {
          expect(metrics[name], name).toEqual(value);
        }
      });
    }

    for (const entry of corpusCases().filter((found) => found.equalMetrics !== undefined)) {
      it(`${entry.id}: the metrics it says are equal, to the bit`, async () => {
        const { metrics } = await outcomeOf(entry);
        for (const [first, second] of entry.equalMetrics ?? []) {
          expect(metrics[first], `${first} and ${second}`).toEqual(metrics[second]);
        }
      });
    }

    for (const entry of corpusCases().filter((found) => found.equals !== undefined)) {
      it(`${entry.id}: the same metrics and snapshot as ${entry.equals ?? ""}`, async () => {
        const other = caseNamed(entry.equals ?? "");
        const [mine, theirs] = await Promise.all([outcomeOf(entry), outcomeOf(other)]);
        expect(mine.digest).toBe(theirs.digest);
        expect(mine.metrics).toEqual(theirs.metrics);
      });
    }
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
      it(`${id}: the snapshot digest and every metric the registered model reports`, async () => {
        const outcome = await outcomeOf(entry);
        using registered = createModelWorld(id, {}, entry.seed);
        registered.run(entry.ticks);
        expect(outcome.digest).toBe(fnv1a64(registered.serialise()));
        const metrics = registered.metrics();
        expect(Object.keys(outcome.metrics).toSorted()).toEqual(Object.keys(metrics).toSorted());
        for (const [name, value] of Object.entries(metrics)) {
          expect(outcome.metrics[name], name).toBe(describeNumber(value));
        }
      });
    }
  });
});
