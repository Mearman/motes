import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES, documentFixtures } from "./documents.ts";
import { kindCases, printDocuments, validDocument } from "./print-cases.ts";
import { isRecord } from "./records.ts";
import type { MotesDocument } from "../../src/document/index.ts";

/** The documents of the corpus manifest, which the printers' corpus runs on the engine; read here without the engine, since a parser needs none. */
function corpusDocuments(): readonly (readonly [string, MotesDocument])[] {
  const manifest: unknown = JSON.parse(readFileSync(join(FIXTURES, "corpus.json"), "utf8"));
  if (!isRecord(manifest) || !Array.isArray(manifest.cases)) {
    throw new TypeError("corpus.json is malformed");
  }

  return manifest.cases.filter(isRecord).map((entry): readonly [string, MotesDocument] => {
    const raw: unknown = JSON.parse(readFileSync(join(FIXTURES, String(entry.document)), "utf8"));

    return [`corpus ${String(entry.id)}`, validDocument(raw)];
  });
}

/**
 * Every document the printers' tests print: the fixtures, the corpus, one for each kind of block and the small documents, each with the name it is reported under.
 * @returns The documents.
 */
export function printedDocuments(): readonly (readonly [string, MotesDocument])[] {
  return [
    ...documentFixtures().map((entry): readonly [string, MotesDocument] => [
      `fixture ${entry.name}`,
      validDocument(entry.raw),
    ]),
    ...corpusDocuments(),
    ...Object.entries(kindCases()).map((entry): readonly [string, MotesDocument] => [
      `kind ${entry[0]}`,
      entry[1].document,
    ]),
    ...Object.entries(printDocuments()).map((entry): readonly [string, MotesDocument] => [
      `document ${entry[0]}`,
      entry[1],
    ]),
  ];
}
