import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkDocument } from "../../src/document/index.ts";
import { isRecord } from "./records.ts";
import type { MotesDocument } from "../../src/document/index.ts";

const PRINT = join(import.meta.dirname, "..", "fixtures", "document", "print");

/** A document that has a block of one kind, and the text each printer must give for it. */
export interface KindCase {
  /** The document, which must be valid. */
  readonly document: MotesDocument;
  /** Text the Python program holds. */
  readonly python: readonly string[];
  /** Text the TypeScript program holds. */
  readonly typescript: readonly string[];
}

function readJson(name: string): unknown {
  const parsed: unknown = JSON.parse(readFileSync(join(PRINT, name), "utf8"));

  return parsed;
}

/**
 * A document of the printers' fixtures, checked.
 * @param raw - The parsed JSON.
 * @returns The document.
 * @throws Error when it is not a valid document.
 */
export function validDocument(raw: unknown): MotesDocument {
  const result = checkDocument(raw);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.document;
}

function isTexts(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

/**
 * The case of each kind of block, read from `test/fixtures/document/print/kinds.json`: the document and the text each printer holds for it.
 * @returns The cases by the kind they cover.
 */
export function kindCases(): Readonly<Record<string, KindCase>> {
  const raw = readJson("kinds.json");
  if (!isRecord(raw)) {
    throw new TypeError("kinds.json is malformed");
  }

  return Object.fromEntries(
    Object.entries(raw).map(([kind, entry]) => {
      if (!isRecord(entry) || !isTexts(entry.python) || !isTexts(entry.typescript)) {
        throw new TypeError(`the case of ${kind} is malformed`);
      }

      return [
        kind,
        {
          document: validDocument(entry.document),
          python: entry.python,
          typescript: entry.typescript,
        },
      ];
    }),
  );
}

/**
 * The small documents the printers' tests print, by name.
 * @returns The documents.
 */
export function printDocuments(): Readonly<Record<string, MotesDocument>> {
  const raw = readJson("documents.json");
  if (!isRecord(raw)) {
    throw new TypeError("documents.json is malformed");
  }

  return Object.fromEntries(
    Object.entries(raw).map(([name, entry]) => [name, validDocument(entry)]),
  );
}
