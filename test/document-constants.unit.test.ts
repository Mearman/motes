import { describe, expect, it } from "vitest";
import {
  DOCUMENT_VERSION,
  checkDocument,
  documentHash,
  parsePython,
  parseTypeScript,
  printPython,
  printTypeScript,
} from "../src/document/index.ts";
import type { Diagnostic, MotesDocument } from "../src/document/index.ts";
import { fixture, withValue } from "./support/documents.ts";
import type { Step } from "./support/documents.ts";

const SIZE = { k: "param", name: "size" };
const constant = (name: string): unknown => ({ k: "const", name });
const plus = (a: unknown, b: unknown): unknown => ({ a, b, k: "arith", op: "+" });
const SHAPE = { choices: ["moore", "von-neumann"], def: "moore", id: "shape", t: "choice" };

const HALF = 0.5;
/** A whole number that serves as a size, and as the low end of a range. */
const FIVE = 5;

/** One edit to the Game of Life fixture. */
type Edit = readonly [path: readonly Step[], value: unknown];

function checked(...edits: readonly Edit[]): ReturnType<typeof checkDocument> {
  return checkDocument(
    edits.reduce(
      (document, [path, value]) => withValue(document, path, value),
      fixture("life", DOCUMENT_VERSION),
    ),
  );
}

function findings(...edits: readonly Edit[]): readonly Pick<Diagnostic, "path" | "rule">[] {
  const result = checked(...edits);

  return result.ok ? [] : result.diagnostics.map(({ path, rule }) => ({ path, rule }));
}

function valid(...edits: readonly Edit[]): MotesDocument {
  const result = checked(...edits);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.document;
}

const RING: Edit = [
  ["constants"],
  [
    { e: 2, id: "border" },
    { e: plus(SIZE, constant("border")), id: "side" },
  ],
];

describe("a constant of a document", () => {
  it("may be the size of an axis, and be read wherever a parameter is", () => {
    expect(
      findings(
        RING,
        [
          ["space", "sizes"],
          [constant("side"), plus(constant("side"), 1)],
        ],
        [
          ["layers", 0, "range"],
          [0, constant("border")],
        ],
        [["metrics", 0, "e"], plus(constant("side"), 1)],
        [
          ["kinds", 0, "fields", 1],
          { chunk: 4, e: constant("border"), id: "level", t: "generated" },
        ],
      ),
    ).toEqual([]);
  });

  it("prints as a declaration after the parameters, and reads back the same from both languages", () => {
    const document = valid(RING, [
      ["space", "sizes"],
      [constant("side"), constant("side")],
    ]);
    const typescript = printTypeScript(document).text;
    const python = printPython(document).text;
    expect(typescript).toContain('const border = life.constant("border", 2);');
    expect(typescript).toContain(
      'const side = life.constant("side", () => size.value + border.value);',
    );
    expect(typescript).toContain('life.torus([side, side], "moore");');
    expect(python).toContain('border = life.constant("border", 2)');
    expect(python).toContain('side = life.constant("side", lambda: size.value + border.value)');
    expect(python).toContain('life.torus([side, side], "moore")');
    for (const read of [parseTypeScript(typescript), parsePython(python)]) {
      if (!read.ok) {
        throw new Error(JSON.stringify(read.diagnostics));
      }
      expect(documentHash(read.document)).toBe(documentHash(document));
    }
  });

  it("leaves a document that has none as it was", () => {
    const read = parseTypeScript(printTypeScript(valid()).text);
    expect(read.ok && "constants" in read.document).toBe(false);
  });

  it("is checked as what it stands for where it is a size or an end of a range", () => {
    const named = (e: unknown, ...edits: readonly Edit[]) =>
      findings(
        [
          ["constants"],
          [
            { e, id: "side" },
            { e: constant("side"), id: "again" },
          ],
        ],
        ...edits,
      );
    const size: Edit = [["space", "sizes", 0], constant("again")];
    const at = ["space", "sizes", 0];
    expect(named(HALF, size)).toEqual([{ path: at, rule: "space-size" }]);
    expect(named(FIVE, size)).toEqual([]);
    expect(named({ k: "param", name: "density" }, size)).toEqual([
      { path: at, rule: "space-size" },
    ]);
    const range: Edit = [
      ["layers", 0, "range"],
      [FIVE, constant("again")],
    ];
    expect(named(FIVE, range)).toEqual([{ path: ["layers", 0, "range"], rule: "layer-range" }]);
    expect(named(FIVE + 1, range)).toEqual([]);
  });

  it("reads only numbers, parameters and the constants above it", () => {
    const one = (e: unknown, ...edits: readonly Edit[]) =>
      findings([["constants"], [{ e, id: "side" }]], ...edits);
    const e = ["constants", 0, "e"];
    expect(one({ k: "random" })).toEqual([{ path: e, rule: "constant-value" }]);
    expect(one(constant("side"))).toEqual([{ path: e, rule: "unknown-constant" }]);
    expect(one({ k: "param", name: "ghost" })).toEqual([{ path: e, rule: "unknown-parameter" }]);
    expect(one({ k: "param", name: "shape" }, [["params", 2], SHAPE])).toEqual([
      { path: e, rule: "type-mismatch" },
    ]);
  });

  it("shares its name with no parameter, kind or local", () => {
    const named = (id: string, ...edits: readonly Edit[]) =>
      findings([["constants"], [{ e: 1, id }]], ...edits).map(({ rule }) => rule);
    expect(named("size")).toEqual(["duplicate-name"]);
    expect(named("cell")).toEqual(["duplicate-name"]);
    expect(named("while")).toEqual(["reserved-identifier"]);
    expect(named("held", [["rules", 0, "body", 2], { k: "let", name: "held", value: 1 }])).toEqual([
      "redeclared-local",
    ]);
  });
});
