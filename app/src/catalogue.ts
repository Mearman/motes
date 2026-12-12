import { createModelWorld, listModels } from "@mearman/motes-wasm";
import type { ModelDefinition, ModelWorld, Values } from "@mearman/motes-wasm";

/** Every model the engine registers, in its order, read once. */
export const models: readonly ModelDefinition[] = listModels();

/**
 * A registered model by its id.
 * @param id - The model's id.
 * @returns The model, or `undefined` when the engine has none by that id.
 */
export function findModel(id: string): ModelDefinition | undefined {
  return models.find((model) => model.id === id);
}

/** Which world of a model to build: values over the model's defaults, and the seed. */
export interface WorldChoice {
  readonly values: Values;
  readonly seed: number;
}

/**
 * Builds a model's world, hands it to a function and frees it, so a world used only to read something from leaves nothing behind in the engine.
 * @param model - The model.
 * @param world - Its values and seed.
 * @param use - What to do with the world at tick 0.
 * @returns What `use` returns.
 * @throws RangeError when the engine refuses a value.
 */
export function withModelWorld<T>(
  model: ModelDefinition,
  world: WorldChoice,
  use: (built: ModelWorld) => T,
): T {
  const built = createModelWorld(model.id, world.values, world.seed);
  try {
    return use(built);
  } finally {
    built[Symbol.dispose]();
  }
}
