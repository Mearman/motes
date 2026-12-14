import { printTypeScript } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";

/** A block model's document as the stage runs it: its printed TypeScript, and the names of its parameters, to which the stage's values are fitted. */
export interface PrintedModel {
  readonly source: string;
  readonly parameters: readonly string[];
}

/**
 * The program the stage runs for a document.
 * @param document - The document.
 * @returns Its printed TypeScript and its parameters' names.
 */
export function printedModel(document: MotesDocument): PrintedModel {
  return {
    parameters: document.params.map((parameter) => parameter.id),
    source: printTypeScript(document).text,
  };
}
