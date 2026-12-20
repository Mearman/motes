import { createModelWorld, listModels } from "@mearman/motes-wasm";
import type { ParameterSpec, ParameterValue, Values } from "@mearman/motes-wasm";
import { axisSizes } from "../../src/web/index.ts";

/** A parameter one of whose values rebuilds a model's world on other lattice axes than its defaults give: another number of axes, or another number of cells along one. */
export interface ShapeParameter {
  readonly parameter: string;
  /** The values that change the axes: of a number, its declared minimum, maximum or both, lowest first; of a choice, every choice that does, in its order. */
  readonly values: readonly ParameterValue[];
}

/** A registered model with parameters that change its lattice. */
export interface ShapeChange {
  readonly model: string;
  readonly title: string;
  /** Its parameters that change the lattice, in declaration order; never empty. */
  readonly parameters: readonly ShapeParameter[];
}

/** The seed the worlds are built with to read their axes; a model's axes follow its parameters, never its seed. */
const SEED = 1;

/**
 * The axes of a registered model's world.
 * @param model - The model's id.
 * @param values - Values over its defaults.
 * @returns The number of cells along each lattice axis, as JSON to compare.
 */
function axesOf(model: string, values: Values): string {
  using world = createModelWorld(model, values, SEED);

  return JSON.stringify(axisSizes(world));
}

/**
 * The values of a parameter tried: a number's bounds, which reach the fewest and the most cells, or every choice.
 * @param spec - The parameter's declaration.
 * @returns The values.
 */
function candidates(spec: ParameterSpec): readonly ParameterValue[] {
  return spec.kind === "choice" ? spec.choices : [spec.min, spec.max];
}

/**
 * Every registered model with a parameter that has a value (a number's declared minimum or maximum, or any choice) giving the world other lattice axes than its defaults do, read from the engine rather than listed, so a model or parameter added later is checked too.
 * @returns The models in the registry's order, each with those parameters.
 */
export function shapeChanges(): ShapeChange[] {
  return listModels().flatMap(({ id, parameters, title }) => {
    const defaults = axesOf(id, {});
    const changing = Object.entries(parameters).flatMap(([parameter, spec]) => {
      const values = candidates(spec).filter(
        (value) => axesOf(id, { [parameter]: value }) !== defaults,
      );

      return values.length === 0 ? [] : [{ parameter, values }];
    });

    return changing.length === 0 ? [] : [{ model: id, parameters: changing, title }];
  });
}
