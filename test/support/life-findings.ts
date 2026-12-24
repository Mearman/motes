import { DOCUMENT_VERSION, checkDocument } from "../../src/document/index.ts";
import type { Diagnostic } from "../../src/document/index.ts";
import { fixture, withValue } from "./documents.ts";
import type { Step } from "./documents.ts";

/** One edit to the Game of Life fixture. */
export interface Edit {
  readonly path: readonly Step[];
  readonly value: unknown;
}

/**
 * What the validator finds in the Game of Life document after some edits.
 * @param edits - The edits, made in order.
 * @returns The findings, none for a valid document.
 */
export function findings(edits: readonly Edit[]): readonly Diagnostic[] {
  const edited = edits.reduce(
    (document, edit) => withValue(document, edit.path, edit.value),
    fixture("life", DOCUMENT_VERSION),
  );
  const result = checkDocument(edited);

  return result.ok ? [] : result.diagnostics;
}
