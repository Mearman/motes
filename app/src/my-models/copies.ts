import type { MotesDocument } from "@mearman/motes/document";
import type { ModelDefinition } from "@mearman/motes-wasm";

/** The library models offered as the start of a model of the user's own, in the order they are offered: from one rule over patches to agents that move. */
export const STARTING_TEMPLATES = [
  "life",
  "forest-fire",
  "heat-diffusion",
  "voting",
  "predator-prey",
  "ant-foraging",
  "flocking",
] as const;

/**
 * A copy of a library model's document as the user's own. The comment above the model, which is its title, first credits the library's model and then says what it said, so the credit is in the blocks and in both languages.
 * @param document - The template, or the template as the user edited it.
 * @param model - The library model it is of.
 * @returns The copy.
 */
export function creditedCopy(
  document: MotesDocument,
  model: Pick<ModelDefinition, "title">,
): MotesDocument {
  const credit = `${model.title}, copied from the motes library.`;

  return {
    ...document,
    title: document.title === undefined ? credit : `${credit} ${document.title}`,
  };
}
