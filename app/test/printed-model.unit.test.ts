import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createModelWorld } from "@mearman/motes-wasm";
import { checkDocument, printTypeScript } from "@mearman/motes/document";
import { fnv1a64 } from "@mearman/motes/web";
import { describe, expect, it } from "vitest";
import { withoutTypes as compilerWithoutTypes } from "../../test/support/strip-types.ts";
import { loadPrintedModel, withoutTypes } from "../src/runtime/printed-model.ts";

const SEED = 7;
const TICKS = 25;

function documentOf(id: string): ReturnType<typeof printTypeScript> {
  const result = checkDocument(
    JSON.parse(
      readFileSync(
        join(import.meta.dirname, "..", "..", "src", "models", "documents", `${id}.json`),
        "utf8",
      ),
    ),
  );
  if (!result.ok) {
    throw new Error(`${id} is not a valid document`);
  }

  return printTypeScript(result.document);
}

describe("a model's printed TypeScript", () => {
  it.each(["life", "forest-fire", "flocking"])(
    "loads %s and builds the registered model's world",
    async (id) => {
      const build = await loadPrintedModel(documentOf(id).text);
      using printed = build(SEED);
      printed.run(TICKS);
      using registered = createModelWorld(id, {}, SEED);
      registered.run(TICKS);
      expect(fnv1a64(printed.serialise())).toBe(fnv1a64(registered.serialise()));
    },
  );

  it("takes out exactly the type annotations the TypeScript compiler takes out", () => {
    const printed = documentOf("flocking").text;
    expect(printed).toContain(": number");
    expect(withoutTypes(printed).replaceAll(/\s+/gu, "")).toBe(
      compilerWithoutTypes(printed)
        .replace(/^export \{\};$/mu, "")
        .replaceAll(/\s+/gu, ""),
    );
  });

  it("refuses text with no import of the model API", async () => {
    await expect(loadPrintedModel("export const build = 1;\n")).rejects.toThrow("no import");
  });
});
