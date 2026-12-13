import { describe, expect, it } from "vitest";
import { BLOCK_KINDS, checkDocument, printPython, printTypeScript } from "../src/document/index.ts";
import { kindCases } from "./support/print-cases.ts";
import type { KindCase } from "./support/print-cases.ts";

const cases = kindCases();

function kindCase(kind: string): KindCase {
  const found = cases[kind];
  if (found === undefined) {
    throw new Error(`no case for ${kind}`);
  }

  return found;
}

describe("the generator of each kind of block", () => {
  it("has a case for every kind the schema defines and no other", () => {
    expect(Object.keys(cases).toSorted()).toEqual(
      BLOCK_KINDS.map((entry) => entry.kind).toSorted(),
    );
  });

  for (const { form, kind } of BLOCK_KINDS) {
    describe(`${kind} (${form})`, () => {
      const { document, python, typescript } = kindCase(kind);

      it("is in a valid document", () => {
        const result = checkDocument(document);
        expect(result.ok ? [] : result.diagnostics).toEqual([]);
      });

      it("prints as TypeScript", () => {
        const text = printTypeScript(document).text;
        for (const fragment of typescript) {
          expect(text).toContain(fragment);
        }
      });

      it("prints as Python", () => {
        const text = printPython(document).text;
        for (const fragment of python) {
          expect(text).toContain(fragment);
        }
      });
    });
  }
});
