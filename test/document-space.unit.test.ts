import { describe, expect, it } from "vitest";
import {
  parsePython,
  parseTypeScript,
  printPython,
  printTypeScript,
} from "../src/document/index.ts";
import { fixtureDocument } from "./support/parse-manifest.ts";
import type { MotesDocument } from "../src/document/index.ts";

/** The program of a corpus document in each language. */
function programs(path: string): { readonly python: string; readonly typescript: string } {
  const document = fixtureDocument(path);

  return { python: printPython(document).text, typescript: printTypeScript(document).text };
}

/** A document of the corpus with one rule's period changed. */
function withPeriod(path: string, period: number): MotesDocument {
  const document = fixtureDocument(path);

  return {
    ...document,
    rules: document.rules.map((rule) =>
      rule.name === "steady" ? { ...rule, every: period } : rule,
    ),
  };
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
    const fixed = programs("corpus/period.json");
    expect(fixed.typescript).toContain('period.torus([4, 4], "moore");');
    expect(fixed.python).toContain('period.torus([4, 4], "moore")');
  });
});

describe("the period of a rule", () => {
  const { python, typescript } = programs("corpus/period.json");

  it("prints as the schedule's period in TypeScript and the period keyword in Python", () => {
    expect(typescript).toContain('{ mode: "synchronous", period: 3 }');
    expect(python).toContain('@period.rule("slow", cell, "synchronous", period=3)');
  });

  it("is left out of the text of a rule that has none", () => {
    expect(typescript).toContain('period.rule("steady", cell, "synchronous", (me) => {');
    expect(python).toContain('@period.rule("steady", cell, "synchronous")');
  });

  it("is read back when it is 1, since the document holds what the program says", () => {
    const document = withPeriod("corpus/period.json", 1);
    const typed = parseTypeScript(printTypeScript(document).text);
    const pythonic = parsePython(printPython(document).text);
    expect(typed.ok && typed.document).toEqual(document);
    expect(pythonic.ok && pythonic.document).toEqual(document);
  });
});
