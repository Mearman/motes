import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkDocument, printPython, printTypeScript } from "../../src/document/index.ts";
import { FIXTURES } from "./documents.ts";
import { isRecord } from "./records.ts";
import type { MotesDocument } from "../../src/document/index.ts";

/** The two languages a program is written in, with the name each is told by in the tests and the extension of its fixture files. */
export type Language = "python" | "typescript";

/** One replacement of a fixture program's text: the text before, which must occur exactly once unless every occurrence is replaced, and the text after. */
export type Edit = readonly [string, string];

/** A program written by hand with comments, blank lines and odd formatting, in both languages, and the document both mean. */
export interface Program {
  readonly document: string;
  readonly id: string;
  readonly python: string;
  readonly typescript: string;
}

/** A change to the printed program of a base document that the dialect accepts and that leaves its document as it was. */
export interface Variation {
  readonly all?: boolean;
  readonly base: string;
  readonly edits: readonly Edit[];
  readonly id: string;
  readonly language: Language;
}

/** A change to the printed program of a base document that the dialect refuses, and exactly where and why. */
export interface Rejection {
  readonly base: string;
  readonly column: number;
  readonly construct: string;
  readonly edits: readonly Edit[];
  readonly id: string;
  readonly language: Language;
  readonly line: number;
  readonly origin: string;
  readonly reason: string;
}

/** What the parse manifest lists: `test/fixtures/document/parse/manifest.json`, which every parser test reads. */
export interface Manifest {
  readonly programs: readonly Program[];
  readonly rejections: readonly Rejection[];
  readonly variations: readonly Variation[];
}

const PARSE = join(FIXTURES, "parse");
const EDIT_LENGTH = 2;

function readJson(path: string): unknown {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));

  return parsed;
}

function isEdits(value: unknown): value is readonly Edit[] {
  return (
    Array.isArray(value) &&
    value.every(
      (edit) =>
        Array.isArray(edit) &&
        edit.length === EDIT_LENGTH &&
        edit.every((part) => typeof part === "string"),
    )
  );
}

function isManifest(value: unknown): value is Manifest {
  return (
    isRecord(value) &&
    Array.isArray(value.programs) &&
    Array.isArray(value.rejections) &&
    Array.isArray(value.variations) &&
    value.rejections.every((entry: unknown) => isRecord(entry) && isEdits(entry.edits)) &&
    value.variations.every((entry: unknown) => isRecord(entry) && isEdits(entry.edits))
  );
}

/**
 * The manifest of the parser fixtures.
 * @returns The programs, variations and rejections.
 * @throws TypeError when the manifest is malformed.
 */
export function manifest(): Manifest {
  const parsed = readJson(join(PARSE, "manifest.json"));
  if (!isManifest(parsed)) {
    throw new TypeError("manifest.json is malformed");
  }

  return parsed;
}

/**
 * The text of a fixture file.
 * @param path - The path under `test/fixtures/document`.
 * @returns The text.
 */
export function fixtureText(path: string): string {
  return readFileSync(join(FIXTURES, path), "utf8");
}

/**
 * A checked fixture document.
 * @param path - The path under `test/fixtures/document`.
 * @returns The document.
 * @throws Error when it is not valid.
 */
export function fixtureDocument(path: string): MotesDocument {
  const checked = checkDocument(readJson(join(FIXTURES, path)));
  if (!checked.ok) {
    throw new Error(`${path} is not valid: ${JSON.stringify(checked.diagnostics)}`);
  }

  return checked.document;
}

/**
 * The printed program of a base document.
 * @param base - The name of a version 1 fixture, or the path of a document under `test/fixtures/document` without its extension.
 * @param language - The language.
 * @returns The program's text.
 */
export function printedBase(base: string, language: Language): string {
  const document = fixtureDocument(
    base.includes("/") ? `${base}.json` : join("v1", `${base}.json`),
  );

  return (language === "python" ? printPython : printTypeScript)(document).text;
}

/**
 * Applies a change to a text.
 * @param text - The text.
 * @param edits - The edits to make, in order.
 * @param everywhere - Whether each edit replaces every occurrence of its text, rather than the one it must have.
 * @returns The changed text.
 * @throws Error when an edit's text does not occur exactly once (or at all, when it replaces everywhere).
 */
export function applyEdits(text: string, edits: readonly Edit[], everywhere: boolean): string {
  let changed = text;
  for (const [before, after] of edits) {
    const occurrences = changed.split(before).length - 1;
    if (occurrences === 0 || (!everywhere && occurrences > 1)) {
      throw new Error(`the text to change occurs ${String(occurrences)} times: ${before}`);
    }
    changed = changed.replaceAll(before, () => after);
  }

  return changed;
}
