import { describe, expect, it } from "vitest";
import { printPython, printTypeScript } from "../src/document/index.ts";
import { printDocuments } from "./support/print-cases.ts";
import { budgetFor } from "./support/test-budget.ts";
import { MS_PER_CHECK, typeProblems } from "./support/type-check.ts";
import type { MotesDocument } from "../src/document/index.ts";

const SMALL = printDocuments();

function documentNamed(name: string): MotesDocument {
  const found = SMALL[name];
  if (found === undefined) {
    throw new Error(`no small document ${name}`);
  }

  return found;
}

describe("an empty list of numbers", () => {
  const document = documentNamed("emptyList");

  it(
    "is a list of numbers to the TypeScript view",
    { timeout: budgetFor(1, MS_PER_CHECK) },
    async () => {
      expect(await typeProblems(printTypeScript(document).text)).toEqual([]);
    },
  );

  it("prints with its element type in both languages", () => {
    expect(printTypeScript(document).text).toContain("let seen: number[] = [];");
    expect(printPython(document).text).toContain("seen: list[float] = []");
  });
});

describe("the motes a patch gives and the motes a kind holds", () => {
  it("are one type to the TypeScript view", { timeout: budgetFor(1, MS_PER_CHECK) }, async () => {
    expect(await typeProblems(printTypeScript(documentNamed("patchLists")).text)).toEqual([]);
  });
});

describe("the first mote of a kind on a patch", () => {
  const document = documentNamed("firstOccupant");

  it(
    "is a mote to the TypeScript view, which the model has guarded by its count",
    { timeout: budgetFor(1, MS_PER_CHECK) },
    async () => {
      expect(await typeProblems(printTypeScript(document).text)).toEqual([]);
    },
  );
});
