import { describe, expect, it } from "vitest";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import type { ParameterValue, Values } from "@mearman/motes-wasm";
import { readShapeDigests, shapeChanges, shapeRuns } from "./support/shape-changes.ts";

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
  it("are every parameter with a bound or choice that gives another kind, dimensions, axes or number of cells", () => {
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
  });

  it("each have the command line's digests of their rebuilt worlds, and no other run has one", () => {
    const written = readShapeDigests().map(({ model, seed, ticks, values }) => ({
      model,
      seed,
      ticks,
      values,
    }));
    expect(written).toEqual(shapeRuns(shapeChanges()));
  });
});
