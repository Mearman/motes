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
  const registered = listModels()
    .map((model) => model.id)
    .toSorted();

  it("cover every registered model and name no other", () => {
    expect(documentedIds()).toEqual(registered);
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
