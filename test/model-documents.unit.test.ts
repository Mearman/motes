import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listModels } from "@mearman/motes-wasm";
import { checkDocument } from "../src/document/index.ts";
import { TEMPLATES } from "./support/documents.ts";

function documentedIds(): readonly string[] {
  return readdirSync(TEMPLATES)
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -".json".length))
    .toSorted();
}

/** Every registered model has a template document and every document is a registered model's, with no list that excuses an id. */
describe("the template documents of the registered models", () => {
  const allModels = listModels();
  const singleTier = allModels
    .filter((model) => model.multiTier !== true)
    .map((model) => model.id)
    .toSorted();
  const multiTier = allModels
    .filter((model) => model.multiTier === true)
    .map((model) => model.id)
    .toSorted();

  it("cover every single-tier registered model and partition multi-tier models", () => {
    expect(documentedIds()).toEqual(singleTier);
    expect(multiTier).toEqual(["heavens-river"]);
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
