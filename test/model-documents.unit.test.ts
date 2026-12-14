import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listModels } from "@mearman/motes-wasm";
import { checkDocument } from "../src/document/index.ts";
import { TEMPLATES } from "./support/documents.ts";
import { isRecord } from "./support/records.ts";

const ROOT = join(import.meta.dirname, "..");
const EXAMPLES = join(ROOT, "examples");
const MANIFEST = join(ROOT, "crates", "motes", "tests", "golden", "v3_manifest.json");

function documentedIds(): readonly string[] {
  return readdirSync(TEMPLATES)
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -".json".length))
    .toSorted();
}

/** The ids of the models that have a program in `examples`, and the module of each one's Python source. */
function programs(): ReadonlyMap<string, string> {
  const manifest: unknown = JSON.parse(readFileSync(MANIFEST, "utf8"));
  if (!isRecord(manifest) || !isRecord(manifest.crossLanguageModels)) {
    throw new TypeError("the manifest has no crossLanguageModels");
  }
  const { models } = manifest.crossLanguageModels;
  if (!isRecord(models)) {
    throw new TypeError("the manifest's crossLanguageModels has no models");
  }

  return new Map(
    Object.entries(models).map(([id, entry]) => {
      if (!isRecord(entry) || typeof entry.module !== "string") {
        throw new TypeError(`the manifest names no module for ${id}`);
      }

      return [id, entry.module];
    }),
  );
}

/** Every registered model has source to show, with no list that excuses an id: a template document, or, where the document dialect cannot express the model yet (it has no tiers), a TypeScript and a Python program that the manifest holds to the model's world. */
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
    const programmed = new Map(programs());
    for (const [id, module] of programmed) {
      expect(existsSync(join(EXAMPLES, "typescript", `${id}.ts`)), `${id} TypeScript`).toBe(true);
      expect(existsSync(join(EXAMPLES, "python", `${module}.py`)), `${id} Python`).toBe(true);
    }
    const sourced = new Set([...documentedIds(), ...programmed.keys()]);
    expect([...sourced].toSorted()).toEqual(allModels.map((model) => model.id).toSorted());
    expect(documentedIds()).toEqual(singleTier);
    for (const id of multiTier) {
      expect(programmed.has(id), `${id} has no program`).toBe(true);
    }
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
