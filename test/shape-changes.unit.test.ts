import { describe, expect, it } from "vitest";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import type { ParameterValue, Values } from "@mearman/motes-wasm";
import { readShapeDigests, shapeChanges, shapeRuns } from "./support/shape-changes.ts";
import { budgetFor } from "./support/test-budget.ts";

/** The worlds whose spaces are read once over: each registered model at its defaults and at each bound or choice of each of its parameters. */
const WORLDS = listModels().reduce(
  (sum, { parameters }) =>
    sum +
    1 +
    Object.values(parameters).reduce(
      (count, spec) => count + (spec.kind === "choice" ? spec.choices.length : 2),
      0,
    ),
  0,
);
/** What building one of those worlds and reading its space costs in milliseconds, taken as the slowest of the checks below over the worlds they read on a host under one load per core (7.6 ms): a bound reaches a model's largest space. */
const MS_PER_WORLD = 8;

/**
 * What the engine says of a registered model's space, read field by field.
 * @param model - The model's id.
 * @param values - Values over its defaults.
 * @returns Its kind, coordinates per point, cells along each axis and number of cells, as JSON to compare.
 */
function described(model: string, values: Values): string {
  using world = createModelWorld(model, values, 1);
  const { axisSizes, cellCount, dimensions, spaceKind } = world.space();

  return JSON.stringify([spaceKind.kind, dimensions, axisSizes, cellCount]);
}

describe("the parameters that change a model's space", () => {
  // The engine's description here, then `shapeChanges`, each read every world once.
  it(
    "are every parameter with a bound or choice that gives another kind, dimensions, axes or number of cells",
    {
      timeout: budgetFor(2 * WORLDS, MS_PER_WORLD),
    },
    () => {
      const expected = listModels().flatMap(({ id, parameters }) => {
        const defaults = described(id, {});

        return Object.entries(parameters).flatMap(([parameter, spec]) => {
          const tried: readonly ParameterValue[] =
            spec.kind === "choice" ? spec.choices : [spec.min, spec.max];

          return tried
            .filter((value) => described(id, { [parameter]: value }) !== defaults)
            .map((value) => `${id} ${parameter}=${String(value)}`);
        });
      });
      const found = shapeChanges().flatMap(({ model, parameters }) =>
        parameters.flatMap(({ parameter, values }) =>
          values.map((value) => `${model} ${parameter}=${String(value)}`),
        ),
      );
      expect(found).toEqual(expected);
    },
  );

  it(
    "each have the command line's digests of their rebuilt worlds, and no other run has one",
    {
      timeout: budgetFor(WORLDS, MS_PER_WORLD),
    },
    () => {
      const written = readShapeDigests().map(({ model, seed, ticks, values }) => ({
        model,
        seed,
        ticks,
        values,
      }));
      expect(written).toEqual(shapeRuns(shapeChanges()));
    },
  );
});
