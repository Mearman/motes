import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Linter } from "eslint";
import { describe, expect, it } from "vitest";
import { DETERMINISM_RULES } from "../determinism.config.ts";
import {
  DOCUMENT_VERSION,
  API_SPELLINGS,
  pathAt,
  printPython,
  printTypeScript,
  renameIdentifier,
  spansOf,
} from "../src/document/index.ts";
import { printedPaths } from "./support/document-nodes.ts";
import { documentFixtures, readAt, withValue } from "./support/documents.ts";
import { kindCases, printDocuments, validDocument } from "./support/print-cases.ts";
import { corpusCases, corpusDocument } from "./support/printed-corpus.ts";
import { isRecord } from "./support/records.ts";
import { withoutTypes } from "./support/strip-types.ts";
import { budgetFor } from "./support/test-budget.ts";
import type { MotesDocument, PrintedProgram } from "../src/document/index.ts";

const FIXTURES = join(import.meta.dirname, "fixtures", "document");
const SMALL = printDocuments();

/**
 * A copy of a value with the members of every object in the opposite order. JSON would lose negative zero doing this.
 * @param value - The value.
 * @returns The copy.
 */
function reordered(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(reordered);
  }

  return isRecord(value)
    ? Object.fromEntries(
        Object.entries(value)
          .toReversed()
          .map(([key, member]) => [key, reordered(member)]),
      )
    : value;
}

/** What printing and checking the dearest document costs on an idle host in milliseconds, taken as the slowest of repeated runs there: the corpus's Heaven's River, and a test applies its checks to both languages' printers. */
const MS_PER_DOCUMENT = 2500;
/** What reading the imports of one document in both languages costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_DOCUMENT_IMPORTS = 3;
/** The time a test that runs one document through the printers may take. */
const DOCUMENT_BUDGET_MS = budgetFor(1, MS_PER_DOCUMENT);

/** Every document the printers are tested on: the fixtures, the corpus, one for each kind of block and the small documents. */
const DOCUMENTS: readonly (readonly [string, MotesDocument])[] = [
  ...corpusCases().map((entry): readonly [string, MotesDocument] => [
    `corpus ${entry.id}`,
    corpusDocument(entry),
  ]),
  ...Object.entries(kindCases()).map((entry): readonly [string, MotesDocument] => [
    `kind ${entry[0]}`,
    entry[1].document,
  ]),
  ...Object.entries(SMALL).map((entry): readonly [string, MotesDocument] => [
    `document ${entry[0]}`,
    entry[1],
  ]),
];

const PRINTERS = [
  ["TypeScript", printTypeScript, "ts"],
  ["Python", printPython, "py"],
] as const;

function small(name: string): MotesDocument {
  const found = SMALL[name];
  if (found === undefined) {
    throw new Error(`no document ${name}`);
  }

  return found;
}

describe("the golden programs of the fixtures", () => {
  for (const entry of documentFixtures().filter((found) => found.version === DOCUMENT_VERSION)) {
    for (const [language, print, extension] of PRINTERS) {
      it(`prints ${entry.name} as ${language} as the golden text`, () => {
        expect(print(validDocument(entry.raw)).text).toBe(
          readFileSync(join(FIXTURES, "print", `${entry.name}.${extension}.txt`), "utf8"),
        );
      });
    }
  }
});

describe("the determinism of the printed programs", () => {
  const linter = new Linter({ configType: "flat" });
  const lint = (text: string): string[] =>
    linter
      .verify(
        text,
        [
          {
            languageOptions: { ecmaVersion: "latest", sourceType: "module" },
            rules: DETERMINISM_RULES,
          },
        ],
        { filename: "printed.mjs" },
      )
      .map((message) => message.message);

  it("catches what the lint is there to catch", () => {
    expect(lint("const a = Math.random();")).toHaveLength(1);
    expect(lint("const a = Math.sin(1);")).toHaveLength(1);
    expect(lint("const a = new Date();")).toHaveLength(1);
    expect(lint("const a = 2 ** 2;")).toHaveLength(1);
  });

  it.each(DOCUMENTS)(
    "passes the lint of the examples: %s",
    { timeout: DOCUMENT_BUDGET_MS },
    (_name, document) => {
      expect(lint(withoutTypes(printTypeScript(document).text))).toEqual([]);
    },
  );

  it.each(DOCUMENTS)(
    "calls no platform maths or clock in Python: %s",
    { timeout: DOCUMENT_BUDGET_MS },
    (_name, document) => {
      expect(printPython(document).text).not.toMatch(/\b(?:math|random|time|datetime)\./u);
    },
  );

  it.each(DOCUMENTS)(
    "prints the same bytes whatever the order of the document's keys: %s",
    { timeout: DOCUMENT_BUDGET_MS },
    (_name, document) => {
      const shuffled = validDocument(reordered(document));
      for (const [, print] of PRINTERS) {
        expect(print(shuffled)).toEqual(print(document));
      }
    },
  );
});

describe("the source maps", () => {
  function nested(program: PrintedProgram): boolean {
    return program.spans.every((a) =>
      program.spans.every(
        (b) =>
          a.end <= b.start ||
          b.end <= a.start ||
          (a.start <= b.start && b.end <= a.end) ||
          (b.start <= a.start && a.end <= b.end),
      ),
    );
  }

  describe.each(PRINTERS)("%s", (_language, print) => {
    it.each(DOCUMENTS)(
      "maps every printed range to a node of the document: %s",
      { timeout: DOCUMENT_BUDGET_MS },
      (_name, document) => {
        const program = print(document);
        for (const span of program.spans) {
          expect(span.start).toBeLessThan(span.end);
          expect(span.end).toBeLessThanOrEqual(program.text.length);
          expect(() => readAt(document, span.path), JSON.stringify(span.path)).not.toThrow();
        }
        expect(nested(program)).toBe(true);
      },
    );

    it.each(DOCUMENTS)(
      "covers every character that is not white space: %s",
      { timeout: DOCUMENT_BUDGET_MS },
      (_name, document) => {
        const program = print(document);
        const uncovered = Array.from(program.text, (_character, offset) => offset).filter(
          (offset) =>
            !/\s/u.test(program.text.charAt(offset)) && pathAt(program, offset) === undefined,
        );
        expect(uncovered).toEqual([]);
      },
    );

    it.each(DOCUMENTS)(
      "has a range for every node the program prints a form of: %s",
      { timeout: DOCUMENT_BUDGET_MS },
      (_name, document) => {
        const program = print(document);
        for (const path of printedPaths(document)) {
          expect(spansOf(program, path).length, JSON.stringify(path)).toBeGreaterThan(0);
        }
      },
    );
  });
});

describe("the rename table", () => {
  const table: unknown = JSON.parse(
    readFileSync(join(import.meta.dirname, "fixtures", "model-api-members.json"), "utf8"),
  );
  const rows = (isRecord(table) && Array.isArray(table.members) ? table.members : []).filter(
    isRecord,
  );

  it("renames the names of the API in either language, one to one", () => {
    const names = ["minimum", "minimum_", "minimum__", "upto", "absolute", "power", "size", "x_"];
    expect(names.map(renameIdentifier)).toEqual([
      "minimum_",
      "minimum__",
      "minimum___",
      "upto_",
      "absolute_",
      "power_",
      "size",
      "x_",
    ]);
  });

  it("spells each API member as the model API's own member table does", () => {
    for (const [typescript, python] of Object.entries(API_SPELLINGS)) {
      expect(
        rows.some((row) => row.typescript === typescript && row.python === python),
        typescript,
      ).toBe(true);
    }
  });

  it(
    "imports only what the model API has, in each language's names",
    { timeout: budgetFor(DOCUMENTS.length, MS_PER_DOCUMENT_IMPORTS) },
    () => {
      const module = (key: "python" | "typescript"): string[] =>
        rows.filter((row) => row.scope === "module").map((row) => String(row[key]));
      const imported = (text: string): string[] =>
        text
          .slice(0, text.indexOf("\n\n"))
          .split(/[\s,(){}]+/u)
          .filter(
            (word) => word !== "" && !["from", "import"].includes(word) && !word.includes('"'),
          )
          .filter((word) => !word.includes("."));
      for (const [, document] of DOCUMENTS) {
        expect(
          imported(printTypeScript(document).text).filter(
            (name) => !module("typescript").includes(name),
          ),
        ).toEqual([]);
        expect(
          imported(printPython(document).text).filter((name) => !module("python").includes(name)),
        ).toEqual([]);
      }
    },
  );
});

describe("trivia", () => {
  it("prints comments, blank lines and trailing comments in TypeScript", () => {
    expect(printTypeScript(small("trivia")).text).toContain(
      '// rule note\nprobe.rule("probe", cell, "synchronous", (me) => {\n\n\n  // above\n\n  // first\n  // second\n  me.set(cell.alive, 1); // after\n});',
    );
  });

  it("prints comments, blank lines and trailing comments in Python", () => {
    expect(printPython(small("trivia")).text).toContain(
      '# rule note\n@probe.rule("probe", cell, "synchronous")\ndef probe_rule(me):\n\n\n    # above\n\n    # first\n    # second\n    me.set(cell.alive, 1.0)  # after\n',
    );
  });
});

describe("a body of comments", () => {
  it("ends with pass in Python, which needs a statement, and holds only the comment in TypeScript", () => {
    const onlyComments = validDocument(
      withValue(small("trivia"), ["rules", 0, "body"], [{ k: "comment", text: "nothing yet" }]),
    );
    expect(printPython(onlyComments).text).toContain(
      "def probe_rule(me):\n    # nothing yet\n    pass\n",
    );
    expect(printTypeScript(onlyComments).text).toContain("(me) => {\n  // nothing yet\n});");
  });
});

describe("the order of draws", () => {
  it("keeps the operands of a short circuit in order, so the right draw is skipped as the left decides", () => {
    expect(printTypeScript(small("draws")).text).toContain(
      "if (chance(p.value) || chance(0.25)) {",
    );
    expect(printPython(small("draws")).text).toContain("if chance(p.value) or chance(0.25):");
  });

  it("evaluates a mote that draws once when it is changed by an amount", () => {
    const typescript = printTypeScript(small("changed")).text;
    const python = printPython(small("changed")).text;
    expect(typescript).toContain(
      "const _target1 = pick(me.neighbours());\n  _target1.set(cell.alive, _target1.alive + 1);",
    );
    expect(python).toContain(
      "_target1 = pick(me.neighbours())\n    _target1.set(cell.alive, _target1.alive + 1.0)",
    );
    expect(typescript.match(/pick\(/gu)).toHaveLength(2);
    expect(python.match(/pick\(/gu)).toHaveLength(2);
  });
});

describe("the printed form of a number", () => {
  const negativeZero = validDocument(
    withValue(small("zero"), ["rules", 0, "body", 0, "value", "a"], -0),
  );

  it("keeps the sign of zero in TypeScript", () => {
    expect(printTypeScript(negativeZero).text).toContain("me.set(cell.alive, -0 + 1e+21);");
  });

  it("keeps the sign of zero and prints whole numbers as floats in Python", () => {
    expect(printPython(negativeZero).text).toContain("me.set(cell.alive, -0.0 + 1e+21)");
  });
});
