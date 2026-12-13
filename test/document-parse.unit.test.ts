import { describe, expect, it } from "vitest";
import {
  BLOCK_KINDS,
  parsePython,
  parseTypeScript,
  printPython,
  printTypeScript,
} from "../src/document/index.ts";
import { kindCases } from "./support/print-cases.ts";
import {
  applyEdits,
  fixtureDocument,
  fixtureText,
  manifest,
  printedBase,
} from "./support/parse-manifest.ts";
import { printedDocuments } from "./support/parse-documents.ts";
import { commentsOf, withTriviaEverywhere } from "./support/trivia.ts";
import type { MotesDocument, ParseResult, PrintedProgram } from "../src/document/index.ts";

type Printer = (document: MotesDocument) => PrintedProgram;
type Parser = (text: string) => ParseResult;

/** Each language with its printer and parser, in one table so every test runs on both. */
const LANGUAGES = [
  { name: "TypeScript", parse: parseTypeScript, print: printTypeScript },
  { name: "Python", parse: parsePython, print: printPython },
] as const satisfies readonly { name: string; parse: Parser; print: Printer }[];

/**
 * A parsed program, or a failure that shows why it did not parse.
 * @param result - What a parser gave.
 * @returns The document and the source map.
 * @throws Error naming each diagnostic when the text was refused.
 */
function parsed(result: ParseResult): Extract<ParseResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(
      result.diagnostics
        .map((d) => `${String(d.line)}:${String(d.column)} ${d.construct}: ${d.reason}`)
        .join("\n"),
    );
  }

  return result;
}

describe.each(LANGUAGES)("the $name parser reads what the printer prints", (language) => {
  it.each(printedDocuments())("gives back the document and the source map: %s", (_label, doc) => {
    const program = language.print(doc);
    const result = parsed(language.parse(program.text));
    expect(result.document).toEqual(doc);
    expect(result.spans).toEqual(program.spans);
  });

  it.each(printedDocuments())("prints the text it was given back: %s", (_label, doc) => {
    const text = language.print(doc).text;
    expect(language.print(parsed(language.parse(text)).document).text).toBe(text);
  });
});

describe("the six directions", () => {
  const SOURCES = [
    ...printedDocuments(),
    ...manifest().programs.map((program): readonly [string, MotesDocument] => [
      `program ${program.id}`,
      fixtureDocument(program.document),
    ]),
  ];

  it.each(SOURCES)("blocks to TypeScript to blocks: %s", (_label, doc) => {
    expect(parsed(parseTypeScript(printTypeScript(doc).text)).document).toEqual(doc);
  });

  it.each(SOURCES)("blocks to Python to blocks: %s", (_label, doc) => {
    expect(parsed(parsePython(printPython(doc).text)).document).toEqual(doc);
  });

  it.each(SOURCES)("TypeScript to Python and back through the document: %s", (_label, doc) => {
    const typescript = printTypeScript(doc).text;
    const python = printPython(parsed(parseTypeScript(typescript)).document).text;
    expect(printTypeScript(parsed(parsePython(python)).document).text).toBe(typescript);
  });

  it.each(SOURCES)("Python to TypeScript and back through the document: %s", (_label, doc) => {
    const python = printPython(doc).text;
    const typescript = printTypeScript(parsed(parsePython(python)).document).text;
    expect(printPython(parsed(parseTypeScript(typescript)).document).text).toBe(python);
  });
});

describe("a program written by hand", () => {
  for (const program of manifest().programs) {
    const expected = fixtureDocument(program.document);

    it(`${program.id} reads as the same document in either language`, () => {
      expect(parsed(parseTypeScript(fixtureText(program.typescript))).document).toEqual(expected);
      expect(parsed(parsePython(fixtureText(program.python))).document).toEqual(expected);
    });

    it(`${program.id} keeps every comment through a cycle through both languages`, () => {
      const comments = (text: string): string[] =>
        text
          .split("\n")
          .flatMap((line) => /(?:\/\/|#) ?(.*)$/u.exec(line)?.[1] ?? [])
          .toSorted();
      const wanted = commentsOf(expected);
      const through = printPython(
        parsed(parseTypeScript(fixtureText(program.typescript))).document,
      ).text;
      const back = printTypeScript(parsed(parsePython(through)).document).text;
      expect(comments(through)).toEqual(wanted);
      expect(comments(back)).toEqual(wanted);
    });
  }
});

describe("the formatting the dialect accepts", () => {
  for (const variation of manifest().variations) {
    it(`reads ${variation.id} as the document it was changed from`, () => {
      const language = LANGUAGES.find((entry) => entry.name.toLowerCase() === variation.language);
      if (language === undefined) {
        throw new Error(`no language ${variation.language}`);
      }
      const text = applyEdits(
        printedBase(variation.base, variation.language),
        variation.edits,
        variation.all ?? false,
      );
      expect(parsed(language.parse(text)).document).toEqual(
        fixtureDocument(
          variation.base.includes("/") ? `${variation.base}.json` : `v1/${variation.base}.json`,
        ),
      );
    });
  }
});

describe("every kind of block", () => {
  const cases = kindCases();

  it("has a case for each kind the schema lists", () => {
    for (const { kind } of BLOCK_KINDS) {
      expect(cases[kind], `the kind ${kind}`).toBeDefined();
    }
  });

  for (const { form, kind } of BLOCK_KINDS) {
    describe.each(LANGUAGES)(`${kind} (${form}) in $name`, (language) => {
      const entry = cases[kind];
      if (entry === undefined) {
        it("has a case", () => {
          expect(entry).toBeDefined();
        });

        return;
      }
      it("round trips through the language", () => {
        const program = language.print(entry.document);
        const result = parsed(language.parse(program.text));
        expect(result.document).toEqual(entry.document);
        expect(result.spans).toEqual(program.spans);
      });
    });
  }
});

describe("comments and blank lines", () => {
  describe.each(LANGUAGES)("at every position in $name", (language) => {
    it.each(printedDocuments())("survive a cycle through both languages: %s", (_label, doc) => {
      const decorated = withTriviaEverywhere(doc);
      const text = language.print(decorated).text;
      const other = LANGUAGES.find((entry) => entry !== language);
      if (other === undefined) {
        throw new Error("no other language");
      }
      const first = parsed(language.parse(text));
      expect(first.document).toEqual(decorated);
      const across = parsed(other.parse(other.print(first.document).text));
      expect(across.document).toEqual(decorated);
      expect(language.print(across.document).text).toBe(text);
    });
  });
});
