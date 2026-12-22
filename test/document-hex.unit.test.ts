import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  checkDocument,
  decodeDocumentPayload,
  encodeDocumentPayload,
  isHex,
  parsePython,
  parseTypeScript,
  printPython,
  printTypeScript,
} from "../src/document/index.ts";
import type { Diagnostic, MotesDocument } from "../src/document/index.ts";
import { deflateCodec } from "../src/web/deflate-codec.ts";
import { decodeState, ENGINE_MAJOR_VERSION, encodeState } from "../src/web/url-state.ts";
import type { ViewerState } from "../src/web/url-state.ts";
import { diskTemplates, FIXTURES, withValue } from "./support/documents.ts";
import type { Step } from "./support/documents.ts";

/** One edit to the corpus program on a hexagonal lattice. */
interface Edit {
  readonly path: readonly Step[];
  readonly value: unknown;
}

const HONEYCOMB: unknown = JSON.parse(readFileSync(join(FIXTURES, "corpus", "hex.json"), "utf8"));
const COLUMNS = { k: "param", name: "columns" };
const NEGATIVE = -1;
const FRACTIONAL = 2.5;
/** The drift rule's move, whose point has the plane's two coordinates. */
const DRIFT_MOVE = ["rules", 1, "body", 0, "to"] as const;

function edited(edits: readonly Edit[]): unknown {
  return edits.reduce((document, edit) => withValue(document, edit.path, edit.value), HONEYCOMB);
}

function findings(edits: readonly Edit[]): readonly Diagnostic[] {
  const result = checkDocument(edited(edits));

  return result.ok ? [] : result.diagnostics;
}

function valid(edits: readonly Edit[]): MotesDocument {
  const result = checkDocument(edited(edits));
  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.document;
}

describe("a hexagonal lattice as the space", () => {
  it("is the corpus program's valid space, whose counts are integer parameters", () => {
    const document = valid([]);
    expect(isHex(document.space)).toBe(true);
  });

  it.each([
    ["columns", "below 1", 0],
    ["columns", "negative", NEGATIVE],
    ["columns", "fractional", FRACTIONAL],
    ["rows", "below 1", 0],
    ["rows", "fractional", FRACTIONAL],
  ])("refuses %s %s", (member, _name, size) => {
    expect(findings([{ path: ["space", member], value: size }])).toContainEqual(
      expect.objectContaining({ path: ["space", member], rule: "space-size" }),
    );
  });

  it("refuses a count that reads a parameter that is not declared", () => {
    expect(
      findings([{ path: ["space", "rows"], value: { k: "param", name: "ghost" } }]),
    ).toContainEqual(
      expect.objectContaining({ path: ["space", "rows"], rule: "unknown-parameter" }),
    );
  });

  it("places a mote by two coordinates, the point of the plane", () => {
    expect(findings([]).map((found) => found.rule)).not.toContain("position-arity");
    expect(findings([{ path: DRIFT_MOVE, value: { coords: [0, 0, 0], k: "pos" } }])).toContainEqual(
      expect.objectContaining({ rule: "position-arity" }),
    );
  });
});

describe("the printed hexagonal lattice", () => {
  const document = valid([]);

  it("is the model API's hex call in both languages, the edge a function of the choice", () => {
    expect(printTypeScript(document).text).toContain(
      'honeycomb.hex(columns, rows, () => edges.value === "wrapped");',
    );
    expect(printPython(document).text).toContain(
      'honeycomb.hex(columns, rows, wrapped=lambda: edges.value == "wrapped")',
    );
  });

  it("prints a fixed edge as nothing for wrapped axes and false for open ones", () => {
    const wrapped = valid([{ path: ["space", "edge"], value: "torus" }]);
    expect(printTypeScript(wrapped).text).toContain("honeycomb.hex(columns, rows);");
    expect(printPython(wrapped).text).toContain("honeycomb.hex(columns, rows)\n");
    const open = valid([{ path: ["space", "edge"], value: "bounded" }]);
    expect(printTypeScript(open).text).toContain("honeycomb.hex(columns, rows, false);");
    expect(printPython(open).text).toContain("honeycomb.hex(columns, rows, wrapped=False)");
  });

  it("prints a computed count as a function of the parameters", () => {
    const computed = valid([
      { path: ["space", "columns"], value: { a: COLUMNS, b: 1, k: "arith", op: "+" } },
    ]);
    expect(printTypeScript(computed).text).toContain(
      'honeycomb.hex(() => columns.value + 1, rows, () => edges.value === "wrapped");',
    );
    expect(printPython(computed).text).toContain(
      'honeycomb.hex(lambda: columns.value + 1.0, rows, wrapped=lambda: edges.value == "wrapped")',
    );
  });

  it.each([
    ["the corpus program", []],
    ["a wrapped lattice", [{ path: ["space", "edge"], value: "torus" }]],
    ["an open lattice", [{ path: ["space", "edge"], value: "bounded" }]],
    [
      "a computed count",
      [{ path: ["space", "columns"], value: { a: COLUMNS, b: 1, k: "arith", op: "+" } }],
    ],
  ] as const)("is read back as the same document from either language: %s", (_name, edits) => {
    const expected = valid(edits);
    const fromTypeScript = parseTypeScript(printTypeScript(expected).text);
    const fromPython = parsePython(printPython(expected).text);
    expect(fromTypeScript.ok ? fromTypeScript.document : fromTypeScript.diagnostics).toEqual(
      expected,
    );
    expect(fromPython.ok ? fromPython.document : fromPython.diagnostics).toEqual(expected);
  });
});

describe("a link to a program on a hexagonal lattice", () => {
  it("carries the whole document and opens it as the same document", async () => {
    const document = valid([]);
    const opened = await decodeDocumentPayload(
      await encodeDocumentPayload(document, deflateCodec),
      deflateCodec,
    );
    expect(opened.ok ? canonicalJson(opened.document) : opened.diagnostics).toBe(
      canonicalJson(document),
    );
  });

  it("carries the printed program with its view and opens it as the same program", async () => {
    const state: ViewerState = {
      engine: ENGINE_MAJOR_VERSION,
      model: { kind: "source", source: printTypeScript(valid([])).text },
      seed: 1,
      tick: 0,
      values: {},
      view: { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0, world: undefined },
    };
    const opened = await decodeState(
      await encodeState(state, deflateCodec, diskTemplates),
      deflateCodec,
      diskTemplates,
    );
    expect(opened).toStrictEqual(state);
  });
});
