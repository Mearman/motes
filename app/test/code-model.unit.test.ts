import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkDocument, printPython, printTypeScript } from "@mearman/motes/document";
import { fnv1a64 } from "@mearman/motes/web";
import { describe, expect, it } from "vitest";
import { build as buildLife } from "../../examples/typescript/model/life.ts";
import { findModel } from "../src/catalogue.ts";
import { codeLanguageOf, runsOnStage } from "../src/runtime/code-language.ts";
import { contain, OUTWARD_CAPABILITIES, OUTWARD_NAVIGATOR } from "../src/runtime/contain.ts";
import { describeProgram } from "../src/runtime/describe.ts";
import { noBlocksReason } from "../src/runtime/no-blocks.ts";
import { loadProgram } from "../src/runtime/printed-model.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { msPerTick } from "../../test/support/model-costs.ts";

const SEED = 7;
const TICKS = 25;
/** How many worlds the test runs for the ticks: the staged one and the one built in Node. */
const WORLDS_RUN = 2;
/** How many times the engine's own cost of a tick the test costs for each tick it runs: the stage loads the program as a module before it steps the world. */
const STAGE_FACTOR = 11;

function example(...path: readonly string[]): string {
  return readFileSync(join(import.meta.dirname, "..", "..", "examples", ...path), "utf8");
}

const TYPESCRIPT = example("typescript", "model", "life.ts");
const PYTHON = example("python", "model", "life.py");
const LIFE = findModel("life");
if (LIFE === undefined) {
  throw new Error("the engine registers no life model");
}
const lifeDocument = checkDocument(
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, "..", "..", "src", "models", "documents", "life.json"),
      "utf8",
    ),
  ),
);
if (!lifeDocument.ok) {
  throw new Error("the life document is not valid");
}

describe("a model written as code", () => {
  it("is read as TypeScript or Python by the engine it imports, and as neither otherwise", () => {
    expect(codeLanguageOf(TYPESCRIPT)).toBe("typescript");
    expect(codeLanguageOf(PYTHON)).toBe("python");
    expect(codeLanguageOf(example("python", "life.py"))).toBe("python");
    expect(codeLanguageOf(printTypeScript(lifeDocument.document).text)).toBe("typescript");
    expect(codeLanguageOf(printPython(lifeDocument.document).text)).toBe("python");
    expect(codeLanguageOf(example("typescript", "life.ts"))).toBe("typescript");
    expect(codeLanguageOf('import { readFileSync } from "node:fs";\n')).toBeUndefined();
  });

  it("runs on the stage when written with the model API, and not when it builds a World with the engine alone", () => {
    expect(runsOnStage(TYPESCRIPT)).toBe(true);
    expect(runsOnStage(example("typescript", "life.ts"))).toBe(false);
  });

  it("is run where every outward capability is gone from the realm, its prototypes and its navigator", () => {
    const capability = (): undefined => undefined;
    const inherited = Object.fromEntries(OUTWARD_CAPABILITIES.map((name) => [name, capability]));
    const navigator = {};
    Reflect.setPrototypeOf(
      navigator,
      Object.fromEntries(OUTWARD_NAVIGATOR.map((name) => [name, {}])),
    );
    const scope = { fetch: capability, kept: capability, navigator };
    Reflect.setPrototypeOf(scope, inherited);
    contain(scope);
    expect(OUTWARD_CAPABILITIES.filter((name) => name in scope)).toEqual([]);
    expect(OUTWARD_NAVIGATOR.filter((name) => name in scope.navigator)).toEqual([]);
    expect("kept" in scope).toBe(true);
  });

  it.each([
    ["typescript", TYPESCRIPT],
    ["python", PYTHON],
  ] as const)(
    "says where %s outside the block dialect leaves it, in place of the blocks",
    (language, text) => {
      expect(noBlocksReason(language, text)).toMatch(
        /^No blocks: this code is outside the block dialect at line \d+ \(.+\)\.$/u,
      );
    },
  );

  it(
    "runs on the stage to the world its own source builds in Node",
    { timeout: budgetFor(TICKS * WORLDS_RUN, msPerTick("life") * STAGE_FACTOR) },
    async () => {
      const program = await loadProgram(TYPESCRIPT);
      using staged = program.build(SEED);
      staged.run(TICKS);
      using direct = buildLife(SEED);
      direct.run(TICKS);
      expect(fnv1a64(staged.serialise())).toBe(fnv1a64(direct.serialise()));
    },
  );

  it("is described by the definition it exports, as the registered model it remakes", async () => {
    const definition = await describeProgram(TYPESCRIPT);
    expect(definition).toMatchObject({
      defaults: LIFE.defaults,
      id: LIFE.id,
      parameters: LIFE.parameters,
      title: LIFE.title,
    });
  });

  it("is described by its world when it exports only build, with no parameter to change", async () => {
    const definition = await describeProgram(printTypeScript(lifeDocument.document).text);
    expect(definition).toMatchObject({ defaults: LIFE.defaults, id: "life", parameters: {} });
  });

  it("refuses code that exports no build", async () => {
    await expect(
      describeProgram(
        'import { model } from "@mearman/motes-wasm/model";\nexport const x = model;\n',
      ),
    ).rejects.toThrow("exports no build");
  });
});
