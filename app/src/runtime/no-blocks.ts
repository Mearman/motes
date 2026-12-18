import { parsePython, parseTypeScript } from "@mearman/motes/document";
import type { CodeLanguage } from "../document-editor/controller.ts";

/**
 * Why the code has no blocks: where it leaves the block dialect, read by the dialect's own parser.
 * @param language - The code's language.
 * @param text - The code.
 * @returns One short line.
 */
export function noBlocksReason(language: CodeLanguage, text: string): string {
  const parsed = language === "python" ? parsePython(text) : parseTypeScript(text);
  const first = parsed.ok ? undefined : parsed.diagnostics[0];

  return first === undefined
    ? "No blocks: code a link carries opens as code alone, even when it reads as the block dialect."
    : `No blocks: this code is outside the block dialect at line ${String(first.line)} (${first.construct}).`;
}
