import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listModels } from "@mearman/motes-wasm";
import { checkDocument, printTypeScript } from "../src/document/index.ts";
import { TEMPLATES } from "./support/documents.ts";
import { PROGRAMS } from "./support/program.ts";
import { CHECK_TIMEOUT_MS, typeProblems } from "./support/type-check.ts";

/** A multi-tier model is built in Rust and has no document, so it has no printed program. */
const DOCUMENTED = listModels().filter((model) => model.multiTier !== true);

describe("the TypeScript every documented registered model prints", () => {
  for (const { id } of DOCUMENTED) {
    it(
      `${id}: type checks with no problem, as the app's TypeScript view marks it`,
      async () => {
        const checked = checkDocument(
          JSON.parse(readFileSync(join(TEMPLATES, `${id}.json`), "utf8")),
        );
        if (!checked.ok) {
          throw new Error(`the document of ${id} does not check`);
        }
        expect(await typeProblems(printTypeScript(checked.document).text)).toEqual([]);
      },
      CHECK_TIMEOUT_MS,
    );
  }
});

describe("the TypeScript of every program of a model outside the block dialect", () => {
  const programs = readdirSync(PROGRAMS).filter((file) => file.endsWith(".ts.txt"));
  for (const file of programs) {
    it(
      `${file}: type checks with no problem, as the app's TypeScript view marks it`,
      async () => {
        expect(await typeProblems(readFileSync(join(PROGRAMS, file), "utf8"))).toEqual([]);
      },
      CHECK_TIMEOUT_MS,
    );
  }
});
