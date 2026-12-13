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

const SIZE = { k: "param", name: "size" };
const SPHERE: Edit = { path: ["space"], value: { frequency: SIZE, shape: "sphere" } };
const NEGATIVE = -1;
const FRACTIONAL = 2.5;
const POSITION_RULE = ["rules", 0, "body", 2] as const;

function findings(edits: readonly Edit[]): readonly Diagnostic[] {
  const result = checkDocument(
    edits.reduce(
      (document, edit) => withValue(document, edit.path, edit.value),
      fixture("life", DOCUMENT_VERSION),
    ),
  );

  return result.ok ? [] : result.diagnostics;
}

function sphereDocument(): MotesDocument {
  const result = checkDocument(
    withValue(fixture("life", DOCUMENT_VERSION), SPHERE.path, SPHERE.value),
  );
  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.document;
}

describe("a geodesic sphere as the space", () => {
  it("is a valid space whose frequency is an integer parameter", () => {
    expect(findings([SPHERE])).toEqual([]);
  });

  it.each([
    ["a frequency below 1", 0],
    ["a negative frequency", NEGATIVE],
    ["a fractional frequency", FRACTIONAL],
  ])("refuses %s", (_name, frequency) => {
    expect(findings([{ path: SPHERE.path, value: { frequency, shape: "sphere" } }])).toContainEqual(
      expect.objectContaining({ path: ["space", "frequency"], rule: "space-size" }),
    );
  });

  it("refuses a frequency that reads a parameter that is not declared", () => {
    expect(
      findings([
        { path: SPHERE.path, value: { frequency: { k: "param", name: "ghost" }, shape: "sphere" } },
      ]),
    ).toContainEqual(
      expect.objectContaining({ path: ["space", "frequency"], rule: "unknown-parameter" }),
    );
  });

  it("places a mote by three coordinates, the point of the sphere", () => {
    const at = (coords: readonly number[]): Edit => ({
      path: POSITION_RULE,
      value: { k: "let", name: "where", value: { coords, k: "pos" } },
    });
    expect(findings([SPHERE, at([0, 0, 0])]).map((found) => found.rule)).not.toContain(
      "position-arity",
    );
    expect(findings([SPHERE, at([0, 0])])).toContainEqual(
      expect.objectContaining({ rule: "position-arity" }),
    );
  });
});

describe("the printed sphere", () => {
  const document = sphereDocument();

  it("is the model API's sphere call in both languages", () => {
    expect(printTypeScript(document).text).toContain("life.sphere(size);");
    expect(printPython(document).text).toContain("life.sphere(size)");
  });

  it("is read back as the same document from either language", () => {
    const fromTypeScript = parseTypeScript(printTypeScript(document).text);
    const fromPython = parsePython(printPython(document).text);
    expect(fromTypeScript.ok && fromTypeScript.document).toEqual(document);
    expect(fromPython.ok && fromPython.document).toEqual(document);
  });

  it("prints a computed frequency as a function of the parameters and reads it back", () => {
    const computed = checkDocument(
      withValue(document, ["space", "frequency"], { a: SIZE, b: 1, k: "arith", op: "+" }),
    );
    if (!computed.ok) {
      throw new Error(JSON.stringify(computed.diagnostics));
    }
    expect(printTypeScript(computed.document).text).toContain("life.sphere(() => size.value + 1);");
    expect(printPython(computed.document).text).toContain("life.sphere(lambda: size.value + 1.0)");
    const back = parseTypeScript(printTypeScript(computed.document).text);
    expect(back.ok ? back.document : back.diagnostics).toEqual(computed.document);
  });
});
