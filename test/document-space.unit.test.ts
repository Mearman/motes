import { describe, expect, it } from "vitest";
import { printPython, printTypeScript } from "../src/document/index.ts";
import { fixtureDocument } from "./support/parse-manifest.ts";

/** The program of a corpus document in each language. */
function programs(path: string): { readonly python: string; readonly typescript: string } {
  const document = fixtureDocument(path);

  return { python: printPython(document).text, typescript: printTypeScript(document).text };
}

describe("a space whose edge a parameter chooses", () => {
  const { python, typescript } = programs("corpus/wrap-periodic.json");

  it("prints as a function the model API calls when a world is built", () => {
    expect(typescript).toContain(
      'wrap_periodic.space(() => boundary.value === "periodic", [size, size], "von-neumann");',
    );
    expect(python).toContain(
      'wrap_periodic.space(lambda: boundary.value == "periodic", [size, size], "von-neumann")',
    );
  });

  it("is not printed as a fixed edge, which prints as torus or bounded as before", () => {
    const fixed = programs("v1/life.json");
    expect(fixed.typescript).toContain('life.torus([size, size], "moore");');
    expect(fixed.python).toContain('life.torus([size, size], "moore")');
  });
});
