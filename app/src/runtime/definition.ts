import type { ModelDefinition } from "@mearman/motes-wasm";
import type { LoadedProgram } from "./printed-model.ts";

/** The seed the world is built at when a program declares no definition and its world is read for one: the definition does not depend on it. */
const DESCRIBE_SEED = 0;

/**
 * The definition of a program written with the model API, as the parameter panel, the layers and the stage read a registered model's: the one the program exports, or for a program that exports only `build` the one its world gives at the defaults, which declares no parameter to change.
 * @param program - The loaded program.
 * @returns The definition.
 * @throws Error when the program's world does not build.
 */
export function definitionOf(program: LoadedProgram): ModelDefinition {
  if (program.definition !== undefined) {
    return program.definition();
  }
  using world = program.build(DESCRIBE_SEED);

  return {
    agentLayers: world.agentLayers,
    baselineTicks: 0,
    category: "showcase",
    defaults: world.values,
    id: world.id,
    layers: world.layers,
    parameters: {},
    summary: "",
    title: world.id,
  };
}
