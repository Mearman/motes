import { describe, expect, it } from "vitest";
import { parsePython, parseTypeScript } from "../src/document/index.ts";
import { applyEdits, manifest, printedBase } from "./support/parse-manifest.ts";

describe("a program outside the dialect", () => {
  for (const rejection of manifest().rejections) {
    it(`is refused where and why the manifest says: ${rejection.id}`, () => {
      const text = applyEdits(
        printedBase(rejection.base, rejection.language),
        rejection.edits,
        false,
      );
      const result = (rejection.language === "python" ? parsePython : parseTypeScript)(text);
      if (result.ok) {
        throw new Error("the program was accepted");
      }
      const [first] = result.diagnostics;
      expect({
        column: first?.column,
        construct: first?.construct,
        line: first?.line,
        origin: first?.origin,
        reason: first?.reason,
      }).toEqual({
        column: rejection.column,
        construct: rejection.construct,
        line: rejection.line,
        origin: rejection.origin,
        reason: rejection.reason,
      });
    });
  }
});
