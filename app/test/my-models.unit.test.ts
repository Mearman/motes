import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkDocument,
  parsePython,
  parseTypeScript,
  printPython,
  printTypeScript,
} from "@mearman/motes/document";
import { findModel, models } from "../src/catalogue.ts";
import { BLANK_DOCUMENT } from "../src/my-models/blank.ts";
import { CODE_EXAMPLES } from "../src/my-models/code-examples.ts";
import { creditedCopy, STARTING_TEMPLATES } from "../src/my-models/copies.ts";
import { importCode } from "../src/my-models/import-code.ts";
import { openRoute } from "../src/open.ts";
import { parseRoute } from "../src/route.ts";
import { headlineOf } from "../src/runtime/printed.ts";
import { templateLoader } from "../src/templates.ts";
import { budgetFor } from "../../test/support/test-budget.ts";

/** What finding whether a model has a template costs on an idle host in milliseconds, rounded up to the least whole one: it reads one key of a table. */
const MS_PER_LOOKUP = 1;

describe("the blank model", () => {
  it("is a valid document that both languages read back whole", () => {
    expect(checkDocument(BLANK_DOCUMENT)).toEqual({ document: BLANK_DOCUMENT, ok: true });
    expect(parseTypeScript(printTypeScript(BLANK_DOCUMENT).text)).toMatchObject({
      document: BLANK_DOCUMENT,
      ok: true,
    });
    expect(parsePython(printPython(BLANK_DOCUMENT).text)).toMatchObject({
      document: BLANK_DOCUMENT,
      ok: true,
    });
  });
});

describe("a copy of a library model", () => {
  it.each(STARTING_TEMPLATES)(
    "of %s credits the library in the one comment both languages keep",
    async (id) => {
      const model = findModel(id);
      const template = await templateLoader(id)?.();
      if (model === undefined || template === undefined) {
        throw new Error(`the library has no template of ${id}`);
      }
      const copy = creditedCopy(template, model);
      expect(copy.title).toBe(
        `${model.title}, copied from the motes library. ${String(template.title)}`,
      );
      expect(headlineOf(copy)).toEqual({
        summary: template.title,
        title: `${model.title}, copied from the motes library`,
      });
      expect(parseTypeScript(printTypeScript(copy).text)).toMatchObject({
        document: copy,
        ok: true,
      });
      expect(parsePython(printPython(copy).text)).toMatchObject({ document: copy, ok: true });
    },
  );

  it(
    "is offered of every model of the library",
    { timeout: budgetFor(models.length, MS_PER_LOOKUP) },
    () => {
      expect(models.filter(({ id }) => templateLoader(id) === undefined)).toEqual([]);
    },
  );
});

describe("a document's headline", () => {
  it.each([
    [
      { name: "wind", title: undefined },
      { summary: "", title: "wind" },
    ],
    [
      { name: "wind", title: "Life in the wind." },
      { summary: "", title: "Life in the wind" },
    ],
    [
      { name: "wind", title: "Is it alive? Yes." },
      { summary: "Yes.", title: "Is it alive?" },
    ],
    [
      { name: "wind", title: "Life at 0.5 density, in the wind" },
      { summary: "", title: "Life at 0.5 density, in the wind" },
    ],
  ])("of %o is its first sentence and the rest", (document, headline) => {
    expect(headlineOf(document)).toEqual(headline);
  });
});

describe("importing code", () => {
  it.each([
    ["TypeScript", printTypeScript],
    ["Python", printPython],
  ] as const)("of the block dialect in %s gives its document", async (_, print) => {
    expect(await importCode(print(BLANK_DOCUMENT).text)).toEqual({
      document: BLANK_DOCUMENT,
      kind: "document",
    });
  });

  it("outside the dialect gives the address that opens it as code", async () => {
    const source = readFileSync(
      join(import.meta.dirname, "..", "..", "examples", "python", "model", "life.py"),
      "utf8",
    );
    const imported = await importCode(source);
    const route = parseRoute(imported.kind === "address" ? imported.hash : "");
    if (route.kind !== "run") {
      throw new Error(`${imported.kind} is no address of a run`);
    }
    expect(await openRoute(route, () => undefined)).toMatchObject({
      kind: "code",
      language: "python",
      source,
    });
  });

  it("that imports neither engine says what a model's code imports", async () => {
    const imported = await importCode("print(1)");
    const said = imported.kind === "problem" ? imported.message : "";
    expect(said).toContain('from "@mearman/motes-wasm/model"');
    expect(said).toContain("from motes.model");
  });
});

describe("the examples written as code", () => {
  it("open as code alone, each in its language", async () => {
    expect(CODE_EXAMPLES.length).toBeGreaterThan(0);
    const imported = await Promise.all(
      CODE_EXAMPLES.map(async ({ load }) => importCode(await load())),
    );
    expect(imported.map(({ kind }) => kind)).toEqual(CODE_EXAMPLES.map(() => "address"));
  });
});
