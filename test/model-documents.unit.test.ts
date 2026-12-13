import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listModels } from "@mearman/motes-wasm";
import { checkDocument } from "../src/document/index.ts";
import { TEMPLATES } from "./support/documents.ts";
import { isRecord } from "./support/records.ts";

const PENDING = join(TEMPLATES, "..", "models-pending.json");

function pendingIds(): readonly string[] {
  const parsed: unknown = JSON.parse(readFileSync(PENDING, "utf8"));
  if (
    !isRecord(parsed) ||
    !Array.isArray(parsed.pending) ||
    !parsed.pending.every((id): id is string => typeof id === "string")
  ) {
    throw new TypeError("models-pending.json is malformed");
  }

  return parsed.pending;
}

function documentedIds(): readonly string[] {
  return readdirSync(TEMPLATES)
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -".json".length))
    .toSorted();
}

/** Until the last model is ported, `models-pending.json` names the ids still to port: the list can only shrink, and the last batch deletes it together with the subtraction here. */
describe("the template documents of the registered models", () => {
  const registered = listModels()
    .map((model) => model.id)
    .toSorted();

  it("cover every registered model, each documented or named as pending, and name no other", () => {
    expect([...documentedIds(), ...pendingIds()].toSorted()).toEqual(registered);
  });

  it("have no document for a pending id, which is listed once", () => {
    const pending = pendingIds();
    expect(new Set(pending).size).toBe(pending.length);
    expect(pending.filter((id) => documentedIds().includes(id))).toEqual([]);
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
