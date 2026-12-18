import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECK_TIMEOUT_MS, diagnosticsOf } from "./support/type-check.ts";

const ROOT = join(import.meta.dirname, "..");

describe("type checker", () => {
  it(
    "types a model against the motes API",
    async () => {
      const program = readFileSync(join(ROOT, "examples", "typescript", "life.ts"), "utf8");

      expect(await diagnosticsOf(program, "/examples/typescript/life.ts")).toEqual([]);
    },
    CHECK_TIMEOUT_MS,
  );

  it(
    "reports syntax and type errors with their spans",
    async () => {
      expect(await diagnosticsOf('const count: number = "one";\n')).toMatchObject([
        { length: "count".length, severity: "error", start: "const ".length, syntactic: false },
      ]);
      expect((await diagnosticsOf("const = ;\n")).some((diagnostic) => diagnostic.syntactic)).toBe(
        true,
      );
    },
    CHECK_TIMEOUT_MS,
  );
});
