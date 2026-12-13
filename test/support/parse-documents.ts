import { documentFixtures } from "./documents.ts";
import { kindCases, printDocuments, validDocument } from "./print-cases.ts";
import { corpusCases, corpusDocument } from "./printed-corpus.ts";
import type { MotesDocument } from "../../src/document/index.ts";

/** The documents of the corpus manifest, which the printers' corpus runs on the engine; read here without the engine, since a parser needs none. */
function corpusDocuments(): readonly (readonly [string, MotesDocument])[] {
  return corpusCases().map((entry): readonly [string, MotesDocument] => [
    `corpus ${entry.id}`,
    corpusDocument(entry),
  ]);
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
