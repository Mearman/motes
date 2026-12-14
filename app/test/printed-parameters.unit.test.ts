import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkDocument } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import { describe, expect, it } from "vitest";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { printedModel, shownModel, valuesFor } from "../src/runtime/printed.ts";

function documentOf(id: string): MotesDocument {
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

  return result.document;
}

/** The registered Forest Fire as the registry describes it, to the extent the panel reads it. */
const REGISTERED: ModelDefinition = {
  agentLayers: [],
  baselineTicks: 0,
  category: "ecology",
  defaults: {
    density: 0.55,
    growth: 0.01,
    lightning: 0.0001,
    neighbourhood: "von-neumann",
    size: 128,
  },
  id: "forest-fire",
  layers: [],
  parameters: {
    density: { kind: "real", max: 1, min: 0 },
    growth: { kind: "real", max: 1, min: 0 },
  },
  summary: "",
  title: "Forest fire",
};

/** The value a new parameter starts at. */
const GUSTS = 3;
/** A value chosen for a parameter both models have. */
const KEPT = 0.5;

describe("the parameters of an edited document", () => {
  const forest = documentOf("forest-fire");
  const added: MotesDocument = {
    ...forest,
    params: [
      ...forest.params.filter((parameter) => parameter.id !== "growth"),
      { def: GUSTS, id: "gusts", max: 9, min: 1, t: "int", trivia: {}, unit: "m/s" },
    ],
  };

  it("lists the parameters the document declares, not the registered model's", () => {
    const shown = shownModel(REGISTERED, printedModel(added));
    expect(Object.keys(shown.parameters)).toContain("gusts");
    expect(Object.keys(shown.parameters)).not.toContain("growth");
    expect(shown.parameters.gusts).toEqual({ kind: "integer", max: 9, min: 1, unit: "m/s" });
    expect(shown.defaults.gusts).toBe(GUSTS);
  });

  it("is the registered model while the document is not edited", () => {
    expect(shownModel(REGISTERED, undefined)).toBe(REGISTERED);
  });

  it("values each declared parameter: a kept value stays, a new one takes its default, a removed one goes", () => {
    const shown = shownModel(REGISTERED, printedModel(added));
    const values = valuesFor(shown, { density: KEPT, growth: 0.2 });
    expect(values.density).toBe(KEPT);
    expect(values.gusts).toBe(GUSTS);
    expect(values).not.toHaveProperty("growth");
  });

  it("drops a value the edited parameter no longer accepts", () => {
    const narrowed: MotesDocument = {
      ...forest,
      params: forest.params.map((parameter) =>
        parameter.id === "density" && parameter.t === "real"
          ? { ...parameter, max: 0.4 }
          : parameter,
      ),
    };
    const shown = shownModel(REGISTERED, printedModel(narrowed));
    expect(valuesFor(shown, { density: 0.9 }).density).toBe(shown.defaults.density);
  });
});
