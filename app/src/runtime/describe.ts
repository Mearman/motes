import type { ModelDefinition } from "@mearman/motes-wasm";
import { definitionOf } from "./definition.ts";
import { loadProgram } from "./printed-model.ts";

/**
 * The definition of a model written as TypeScript with the model API (`definitionOf`).
 * @param source - The program.
 * @returns The definition.
 * @throws Error when the program does not load or its world does not build.
 */
export async function describeProgram(source: string): Promise<ModelDefinition> {
  return definitionOf(await loadProgram(source));
}
