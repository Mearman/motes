import { describe, expect, it } from "vitest";
import {
  DOCUMENT_VERSION,
  checkDocument,
  parsePython,
  parseTypeScript,
  printPython,
  printTypeScript,
} from "../src/document/index.ts";
import type { Diagnostic, MotesDocument } from "../src/document/index.ts";
import { fixture, withValue } from "./support/documents.ts";
import type { Step } from "./support/documents.ts";

/** One edit to the Game of Life fixture. */
interface Edit {
  readonly path: readonly Step[];
  readonly value: unknown;
}

const RANGE = ["layers", 0, "range"] as const;
const SIZE = { k: "param", name: "size" };
const DENSITY = { k: "param", name: "density" };
const NEGATED_SIZE = { a: 0, b: SIZE, k: "arith", op: "-" };
const AGENT_KIND = { fields: [{ id: "energy", init: 0, t: "f64" }], id: "ant", patch: false };
const FREE_LAYER = {
  field: "energy",
  kind: "ant",
  label: "Energy",
  palette: "binary",
  range: "auto",
};
const RULE_CHOICE = { choices: ["voter", "majority"], def: "voter", id: "rule", t: "choice" };

/** The Game of Life document after some edits, checked. */
function checked(edits: readonly Edit[]): ReturnType<typeof checkDocument> {
  return checkDocument(
    edits.reduce(
      (document, edit) => withValue(document, edit.path, edit.value),
      fixture("life", DOCUMENT_VERSION),
    ),
  );
}

function findings(edits: readonly Edit[]): readonly Diagnostic[] {
  const result = checked(edits);

  return result.ok ? [] : result.diagnostics;
}

function documentOf(edits: readonly Edit[]): MotesDocument {
  const result = checked(edits);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.document;
}

describe("a layer of a free kind", () => {
  const edits: readonly Edit[] = [
    { path: ["kinds", 1], value: AGENT_KIND },
    { path: ["layers", 1], value: FREE_LAYER },
  ];

  it("draws the field of every living mote of the kind and is accepted", () => {
    expect(findings(edits)).toEqual([]);
  });

  it("still refuses a field the kind lacks", () => {
    expect(
      findings([...edits, { path: ["layers", 1, "field"], value: "ghost" }]).map(
        (found) => found.rule,
      ),
    ).toContain("unknown-field");
  });
});

/** An agent layer whose marks are coloured and sized by a field, each over a range. */
const MARKS: readonly Edit[] = [
  { path: ["kinds", 1], value: AGENT_KIND },
  {
    path: ["agentLayers", 0],
    value: {
      colour: { by: "field", field: "energy", palette: "sequential", range: "auto" },
      kind: "ant",
      label: "Ants",
      size: { field: "energy", range: "auto" },
    },
  },
];

describe.each([
  ["a layer's range", RANGE],
  ["the range of an agent layer's colour", ["agentLayers", 0, "colour", "range"] as const],
  ["the range of an agent layer's size", ["agentLayers", 0, "size", "range"] as const],
])("the ends of %s", (_what, at) => {
  const given = (range: unknown, ...edits: readonly Edit[]): readonly Diagnostic[] =>
    findings([...MARKS, ...edits, { path: at, value: range }]);

  it.each([
    ["a parameter", [0, SIZE]],
    ["arithmetic over the parameters", [NEGATED_SIZE, SIZE]],
    ["a real parameter", [0, DENSITY]],
    ["two numbers", [-1, 1]],
  ])("accepts %s", (_name, range) => {
    expect(given(range)).toEqual([]);
  });

  it("prints and reads back as the same document from either language", () => {
    const document = documentOf([...MARKS, { path: at, value: [NEGATED_SIZE, SIZE] }]);
    for (const read of [
      parseTypeScript(printTypeScript(document).text),
      parsePython(printPython(document).text),
    ]) {
      expect(read.ok ? read.document : read.diagnostics).toEqual(document);
    }
  });

  it("refuses an end that reads a parameter that is not declared", () => {
    expect(given([0, { k: "param", name: "ghost" }])).toContainEqual(
      expect.objectContaining({ path: [...at, 1], rule: "unknown-parameter" }),
    );
  });

  it("refuses an end that reads a choice parameter", () => {
    expect(
      given([{ k: "param", name: "rule" }, 1], { path: ["params", 2], value: RULE_CHOICE }),
    ).toContainEqual(expect.objectContaining({ path: [...at, 0], rule: "layer-range" }));
  });

  it("refuses an end that reads more than numbers, parameters, arithmetic and maths", () => {
    expect(given([0, { k: "random" }])).toContainEqual(
      expect.objectContaining({ path: [...at, 1], rule: "layer-range" }),
    );
  });

  it("refuses two numbers whose low end is not below the high end", () => {
    expect(given([1, 1])).toContainEqual(
      expect.objectContaining({ path: at, rule: "layer-range" }),
    );
  });
});

describe("the printed layer range", () => {
  const computed = documentOf([{ path: RANGE, value: [NEGATED_SIZE, SIZE] }]);

  it("writes each end that is not a number as a function of the parameters in both languages", () => {
    const typescript = printTypeScript(computed).text;
    const python = printPython(computed).text;
    expect(typescript).toContain(
      `life.layer(cell.alive, "Alive", "binary", [() => 0 - size.value, size]);`,
    );
    expect(python).toContain(
      `life.layer(cell.alive, "Alive", "binary", (lambda: 0.0 - size.value, size))`,
    );
  });

  it("is read back as the same document from either language", () => {
    const fromTypeScript = parseTypeScript(printTypeScript(computed).text);
    const fromPython = parsePython(printPython(computed).text);
    expect(fromTypeScript.ok && fromTypeScript.document).toEqual(computed);
    expect(fromPython.ok && fromPython.document).toEqual(computed);
  });
});
