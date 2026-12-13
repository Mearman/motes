import { describe, expect, it } from "vitest";
import {
  DOCUMENT_VERSION,
  checkDocument,
  parsePython,
  parseTypeScript,
  printPython,
  printTypeScript,
} from "../src/document/index.ts";
import { fixture, withValue } from "./support/documents.ts";

/** A parameter named as an API function, as the registered flocking model's boid count is. */
const edited = withValue(fixture("life", DOCUMENT_VERSION), ["params", 1, "id"], "count");
const SIZE_USES = [
  ["space", "sizes", 0],
  ["space", "sizes", 1],
] as const;
const renamed = SIZE_USES.reduce(
  (document, path) => withValue(document, path, { k: "param", name: "count" }),
  edited,
);

describe("a parameter named as an API member", () => {
  const checked = checkDocument(renamed);

  it("is a valid document, since the registered model fixes the name", () => {
    expect(checked.ok).toBe(true);
  });

  it("prints as a variable the program can bind and keeps its name in the call, in both languages", () => {
    if (!checked.ok) {
      throw new Error(JSON.stringify(checked.diagnostics));
    }
    expect(printTypeScript(checked.document).text).toContain(`const count_ = life.integer("count"`);
    expect(printPython(checked.document).text).toContain(`count_ = life.integer("count"`);
  });

  it("is read back as the same document from either language", () => {
    if (!checked.ok) {
      throw new Error(JSON.stringify(checked.diagnostics));
    }
    const fromTypeScript = parseTypeScript(printTypeScript(checked.document).text);
    const fromPython = parsePython(printPython(checked.document).text);
    expect(fromTypeScript.ok && fromTypeScript.document).toEqual(checked.document);
    expect(fromPython.ok && fromPython.document).toEqual(checked.document);
  });
});
