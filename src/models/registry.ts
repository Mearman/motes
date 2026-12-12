import { listModels } from "@mearman/motes-wasm";
import type { ModelDefinition } from "@mearman/motes-wasm";

/** Every registered model, in the registry's order, read from the engine once. */
export const models: readonly ModelDefinition[] = listModels();

/**
 * A registered model by its id.
 * @param id - The model's id.
 * @returns The model.
 * @throws RangeError when the engine registers no model by that id.
 */
export function modelById(id: string): ModelDefinition {
  const model = models.find((candidate) => candidate.id === id);
  if (model === undefined) {
    throw new RangeError(`no model ${id}`);
  }

  return model;
}
