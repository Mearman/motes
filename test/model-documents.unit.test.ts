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

/** Every registered model has source to show, with no list that excuses an id: a template document, whether the model is one world or a multi-tier atlas, since the dialect expresses tiers. */
describe("the source of the registered models", () => {
  it("is a template document for every model, and no model has a program in its place", () => {
    expect(documentedIds()).toEqual(
      listModels()
        .map((model) => model.id)
        .toSorted(),
    );
    expect(
      existsSync(PROGRAMS),
      "src/models/programs holds programs the dialect cannot express",
    ).toBe(false);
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
