import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createModelWorld } from "@mearman/motes-wasm";
import { checkDocument, printTypeScript } from "@mearman/motes/document";
import { fnv1a64 } from "@mearman/motes/web";
import { describe, expect, it } from "vitest";
import { withoutTypes as compilerWithoutTypes } from "../../test/support/strip-types.ts";
import { loadPrintedModel, withoutTypes } from "../src/runtime/printed-model.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { msPerTick } from "../../test/support/model-costs.ts";

const SEED = 7;
const TICKS = 25;
/** How many worlds a test runs for the ticks: the printed one and the registered model. */
const WORLDS_RUN = 2;
/** How many times the engine's own cost of a tick the test costs for each tick of each world it runs, taken as the slowest of repeated runs on an idle host over every model: the printed program is loaded as a module first. */
const PRINTED_FACTOR = 7.5;
/** The models the test runs. */
const MODELS = ["life", "forest-fire", "flocking"] as const;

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
  it.each(MODELS)(
    "loads %s and builds the registered model's world",
    { timeout: budgetFor(TICKS * WORLDS_RUN, Math.max(...MODELS.map(msPerTick)) * PRINTED_FACTOR) },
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

  it("takes out what is types alone in a model written by hand, as the TypeScript compiler does", () => {
    const written = [
      'import type { ModelWorld } from "@mearman/motes-wasm";',
      'import { model, type ModelMote, u8 } from "@mearman/motes-wasm/model";',
      "interface Settings {",
      "  readonly size?: number;",
      "}",
      "export type Size = number;",
      "type Pair<T> = readonly [T, T];",
      "const settings: Settings = { size: 8 };",
      "const pair = [1, 2] as Pair<number>;",
      "const checked = { size: 4 } satisfies Settings;",
      "function first<T>(values: readonly T[], fallback?: T): T {",
      "  return values[0] ?? fallback!;",
      "}",
      'const life = model("life", {});',
      'const cell = life.patches("cell", { alive: u8(0) });',
      "export const keep = (me: ModelMote): ModelWorld | undefined => undefined;",
      "export const sizes = [settings.size, checked.size, first<number>(pair)];",
      "export const build = life.build;",
      "",
    ].join("\n");
    expect(withoutTypes(written).replaceAll(/\s+/gu, "")).toBe(
      compilerWithoutTypes(written).replaceAll(/\s+/gu, ""),
    );
  });

  it("refuses text with no import of the model API", async () => {
    await expect(loadPrintedModel("export const build = 1;\n")).rejects.toThrow("no import");
  });
});
