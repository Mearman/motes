import { createRng } from "@mearman/motes-wasm";
import { describe, expect, it } from "vitest";
import {
  checkDocument,
  parsePython,
  parseTypeScript,
  printPython,
  printTypeScript,
} from "../src/document/index.ts";
import { randomDocument } from "./support/random-documents.ts";
import { printedDocuments } from "./support/parse-documents.ts";
import { budgetFor } from "./support/test-budget.ts";
import type { ParseResult } from "../src/document/index.ts";

const LANGUAGES = [
  { name: "TypeScript", parse: parseTypeScript, print: printTypeScript },
  { name: "Python", parse: parsePython, print: printPython },
] as const;

/** How many seeded documents and how many seeded texts a run draws: bounds on the work, which is one print and one parse for each. */
const DOCUMENTS = 150;
const FUZZED_TEXTS = 600;
const RANDOM_TEXTS = 200;
const MAX_RANDOM_LENGTH = 400;
const MAX_EDIT_LENGTH = 40;
const OPERATIONS = 4;
/** What reading one random or fuzzed text costs on an idle host in milliseconds, taken as the slowest of repeated runs there, drawing it included. */
const MS_PER_TEXT = 8;
const SEEDS = Array.from({ length: DOCUMENTS }, (_value, seed) => seed);

/** Fragments that random text is spliced from: the dialect's keywords and punctuation, which reach the dialect's readers more often than letters do. */
const FRAGMENTS = [
  "import",
  "def",
  "lambda",
  "for",
  "in",
  "if",
  "else",
  "elif",
  "const",
  "let",
  "=>",
  "=",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ":",
  ",",
  ";",
  "\n",
  "\n    ",
  "  ",
  "#",
  "//",
  "/*",
  '"',
  "'",
  "0x",
  "1e9",
  "me",
  "cell",
  "model",
  "@",
  "...",
  "*",
  "**",
  ".",
] as const;

describe.each(LANGUAGES)("a seeded random document in $name", (language) => {
  it.each(SEEDS)("is read back as the document that was printed: seed %i", (seed) => {
    const document = randomDocument(seed);
    const program = language.print(document);
    const result = language.parse(program.text);
    if (!result.ok) {
      throw new Error(
        result.diagnostics
          .map((d) => `${String(d.line)}:${String(d.column)} ${d.reason}`)
          .join("\n"),
      );
    }
    expect(result.document).toEqual(document);
    expect(result.spans).toEqual(program.spans);
  });

  it.each(SEEDS)("prints the text it read back unchanged: seed %i", (seed) => {
    const text = language.print(randomDocument(seed)).text;
    const result = language.parse(text);
    expect(result.ok && language.print(result.document).text).toBe(text);
  });
});

/**
 * Checks what every parser run promises, whatever the text: a document that is valid and a source map inside the text, or diagnostics inside the text with a line and a column that point at their offset.
 * @param text - The text parsed.
 * @param result - What the parser gave.
 */
function expectWellFormed(text: string, result: ParseResult): void {
  if (result.ok) {
    expect(checkDocument(result.document).ok).toBe(true);
    for (const span of result.spans) {
      expect(span.start).toBeGreaterThanOrEqual(0);
      expect(span.end).toBeLessThanOrEqual(text.length);
      expect(span.start).toBeLessThanOrEqual(span.end);
    }

    return;
  }
  expect(result.diagnostics.length).toBeGreaterThan(0);
  for (const diagnostic of result.diagnostics) {
    expect(diagnostic.from).toBeGreaterThanOrEqual(0);
    expect(diagnostic.to).toBeLessThanOrEqual(text.length);
    expect(diagnostic.from).toBeLessThanOrEqual(diagnostic.to);
    const before = text.slice(0, diagnostic.from).split("\n");
    expect(diagnostic.line).toBe(before.length);
    expect(diagnostic.column).toBe((before.at(-1)?.length ?? 0) + 1);
    expect(diagnostic.reason.length).toBeGreaterThan(0);
  }
}

describe.each(LANGUAGES)("text that is not a program in $name", (language) => {
  const rng = createRng(language.name.length);
  const pick = <T>(items: readonly T[]): T => {
    const found = items[rng.nextInt(items.length)];
    if (found === undefined) {
      throw new Error("nothing to pick from");
    }

    return found;
  };
  const sources = printedDocuments().map(([, document]) => language.print(document).text);

  it(
    "never crashes on random text, and always says where and why it is refused",
    { timeout: budgetFor(RANDOM_TEXTS, MS_PER_TEXT) },
    () => {
      for (let count = 0; count < RANDOM_TEXTS; count += 1) {
        const text = Array.from({ length: rng.nextInt(MAX_RANDOM_LENGTH) }, () =>
          pick(FRAGMENTS),
        ).join(rng.nextInt(2) === 0 ? "" : " ");
        expectWellFormed(text, language.parse(text));
      }
    },
  );

  it(
    "never crashes on a printed program with pieces taken out, repeated, swapped or spliced in",
    { timeout: budgetFor(FUZZED_TEXTS, MS_PER_TEXT) },
    () => {
      for (let count = 0; count < FUZZED_TEXTS; count += 1) {
        const source = pick(sources);
        const at = rng.nextInt(source.length);
        const length = rng.nextInt(MAX_EDIT_LENGTH);
        const operation = rng.nextInt(OPERATIONS);
        let text: string;
        if (operation === 0) {
          text = source.slice(0, at) + source.slice(at + length);
        } else if (operation === 1) {
          text =
            source.slice(0, at + length) +
            source.slice(at, at + length) +
            source.slice(at + length);
        } else if (operation === 2) {
          text = source.slice(0, at) + pick(FRAGMENTS) + source.slice(at);
        } else {
          text = source.slice(0, at);
        }
        expectWellFormed(text, language.parse(text));
      }
    },
  );
});
