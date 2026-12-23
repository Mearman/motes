import { parsePython, parseTypeScript } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import type { CodeLanguage } from "../document-editor/controller.ts";

/** What the block dialect makes of code: the document it reads as, or why it has no blocks. */
export type DialectReading =
  | { readonly document: MotesDocument }
  | {
      readonly document: undefined;
      /** One short line naming where the code leaves the dialect. */
      readonly reason: string;
    };

/**
 * Reads code with the block dialect's own parser.
 * @param language - The code's language.
 * @param text - The code.
 * @returns The document, or where the code leaves the dialect.
 */
export function readDialect(language: CodeLanguage, text: string): DialectReading {
  const parsed = language === "python" ? parsePython(text) : parseTypeScript(text);
  if (parsed.ok) {
    return { document: parsed.document };
  }
  const [first] = parsed.diagnostics;
  if (first === undefined) {
    throw new Error("the parser refused the code without a finding");
  }

  return {
    document: undefined,
    reason: `No blocks: this code is outside the block dialect at line ${String(first.line)} (${first.construct}).`,
  };
}
