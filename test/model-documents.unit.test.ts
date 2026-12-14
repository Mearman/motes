import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listModels } from "@mearman/motes-wasm";
import { checkDocument } from "../src/document/index.ts";
import { TEMPLATES } from "./support/documents.ts";

const PROGRAMS = join(import.meta.dirname, "..", "src", "models", "programs");

function documentedIds(): readonly string[] {
  return readdirSync(TEMPLATES)
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -".json".length))
    .toSorted();
}

/** The ids of the models that have a program in `src/models/programs`, which end in `.ts.txt` and each have a Python twin. */
function programIds(): readonly string[] {
  const ids = readdirSync(PROGRAMS)
    .filter((file) => file.endsWith(".ts.txt"))
    .map((file) => file.slice(0, -".ts.txt".length))
    .toSorted();
  for (const id of ids) {
    expect(existsSync(join(PROGRAMS, `${id}.py.txt`)), `${id} has no Python program`).toBe(true);
  }

  return ids;
}

/** Every registered model has source to show, with no list that excuses an id: a template document, or, where the document dialect cannot express the model yet (it has no tiers), a TypeScript and a Python program that the tests of each language hold to the model's world. */
describe("the source of the registered models", () => {
  const allModels = listModels();
  const singleTier = allModels
    .filter((model) => model.multiTier !== true)
    .map((model) => model.id)
    .toSorted();
  const multiTier = allModels
    .filter((model) => model.multiTier === true)
    .map((model) => model.id)
    .toSorted();

  it("is a document or a pair of programs for every model, and only a multi-tier model has programs alone", () => {
    const sourced = new Set([...documentedIds(), ...programIds()]);
    expect([...sourced].toSorted()).toEqual(allModels.map((model) => model.id).toSorted());
    expect(documentedIds()).toEqual(singleTier);
    expect(programIds()).toEqual(multiTier);
  });

  it("are each a valid document whose name is the registered id of its file", () => {
    for (const id of documentedIds()) {
      const raw: unknown = JSON.parse(readFileSync(join(TEMPLATES, `${id}.json`), "utf8"));
      const checked = checkDocument(raw);
      expect(checked.ok ? [] : checked.diagnostics, id).toEqual([]);
      expect(checked.ok ? checked.document.name : undefined, id).toBe(id);
    }
  });
});
