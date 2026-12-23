import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { budgetFor } from "./support/test-budget.ts";
import { diagnosticsOf, MS_PER_CHECK } from "./support/type-check.ts";

const ROOT = join(import.meta.dirname, "..");
/** How many programs the test of errors checks: one that has a type error and one that has a syntax error. */
const CHECKS_OF_ERRORS = 2;

describe("type checker", () => {
  it("types a model against the motes API", { timeout: budgetFor(1, MS_PER_CHECK) }, async () => {
    const program = readFileSync(join(ROOT, "examples", "typescript", "model", "life.ts"), "utf8");

    expect(await diagnosticsOf(program, "/examples/typescript/model/life.ts")).toEqual([]);
  });

  it(
    "reports syntax and type errors with their spans",
    { timeout: budgetFor(CHECKS_OF_ERRORS, MS_PER_CHECK) },
    async () => {
      expect(await diagnosticsOf('const count: number = "one";\n')).toMatchObject([
        { length: "count".length, severity: "error", start: "const ".length, syntactic: false },
      ]);
      expect((await diagnosticsOf("const = ;\n")).some((diagnostic) => diagnostic.syntactic)).toBe(
        true,
      );
    },
  );
});
