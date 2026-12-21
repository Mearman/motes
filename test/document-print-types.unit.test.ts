import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listModels } from "@mearman/motes-wasm";
import { checkDocument, printTypeScript } from "../src/document/index.ts";
import { TEMPLATES } from "./support/documents.ts";
import { budgetFor } from "./support/test-budget.ts";
import { MS_PER_CHECK, typeProblems } from "./support/type-check.ts";

describe("the TypeScript every registered model's template prints", () => {
  for (const { id } of listModels()) {
    it(
      `${id}: type checks with no problem, as the app's TypeScript view marks it`,
      { timeout: budgetFor(1, MS_PER_CHECK) },
      async () => {
        const checked = checkDocument(
          JSON.parse(readFileSync(join(TEMPLATES, `${id}.json`), "utf8")),
        );
        if (!checked.ok) {
          throw new Error(`the document of ${id} does not check`);
        }
        expect(await typeProblems(printTypeScript(checked.document).text)).toEqual([]);
      },
    );
  }
});
