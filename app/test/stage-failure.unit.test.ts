import * as Blockly from "blockly/core";
import { parseTypeScript, printTypeScript } from "@mearman/motes/document";
import type { DocumentPath, MotesDocument } from "@mearman/motes/document";
import type { ErrorResponse, WorkerResponse } from "@mearman/motes/web";
import { parseResponse } from "@mearman/motes/web";
import { describe, expect, it } from "vitest";
import { FAILING_STEPS, failingModel, FAILS_AFTER } from "../../test/support/failing-models.ts";
import type { FailingPlace } from "../../test/support/failing-models.ts";
import { registerDocumentBlocks } from "../src/blocks/definitions.ts";
import { markedBlock } from "../src/blocks/marks.ts";
import { loadDocument, readWorkspace } from "../src/blocks/workspace.ts";
import { codeProblems } from "../src/document-editor/code-problems.ts";
import { editorState } from "../src/document-editor/controller.ts";
import { marksOf, stageFindings } from "../src/document-editor/stage-findings.ts";
import { createRunner } from "../src/runner.ts";
import { loadPrintedModel, thrownAt } from "../src/runtime/printed-model.ts";

const SEED = 3;
const VIEW = { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer: 0 } as const;

registerDocumentBlocks();

function documentOf(source: string): MotesDocument {
  const read = parseTypeScript(source);
  if (!read.ok) {
    throw new Error(read.diagnostics.map(({ reason }) => reason).join("\n"));
  }

  return read.document;
}

/** A failing model, as the page runs it: the document its code reads as and the program that prints. */
function failing(place: FailingPlace): {
  readonly document: MotesDocument;
  readonly source: string;
} {
  const document = documentOf(failingModel(place));

  return { document, source: printTypeScript(document).text };
}

/**
 * Runs a program on the stage to a tick.
 * @param source - The program.
 * @param tick - The tick.
 * @returns What the stage said, each response as the page reads it.
 */
async function staged(source: string, tick: number): Promise<readonly WorkerResponse[]> {
  const received: WorkerResponse[] = [];
  const handle = createRunner((response) => {
    received.push(parseResponse(structuredClone(response)));
  });
  await new Promise<void>((answered) => {
    handle(
      { model: "grazing", seed: SEED, source, tick, type: "init", values: {}, view: VIEW },
      answered,
    );
  });

  return received;
}

function errorOf(received: readonly WorkerResponse[]): ErrorResponse {
  const errors = received.filter((response) => response.type === "error");
  const [error] = errors;
  if (error === undefined || errors.length > 1) {
    throw new Error(`the stage said ${String(errors.length)} errors`);
  }

  return error;
}

/** The text a path's node prints first in a program. */
function printedAt(document: MotesDocument, path: DocumentPath | undefined): string | undefined {
  if (path === undefined) {
    return undefined;
  }
  const code = editorState(document).code.typescript;
  const [mark] = marksOf(code, [{ message: "", part: "step", path }]);

  return mark === undefined ? undefined : code.text.slice(mark.from, mark.to);
}

const PLACES: readonly {
  readonly hat: DocumentPath;
  readonly place: FailingPlace;
  readonly says: string;
}[] = [
  {
    hat: ["rules", 1],
    place: "rule",
    says: 'The rule "graze" failed: pick needs a non-empty list',
  },
  { hat: ["rules", 1], place: "routine", says: 'The rule "graze" failed: ' },
  { hat: ["setup"], place: "setup", says: "The setup failed: pick needs a non-empty list" },
];

describe("a model that fails on the stage", () => {
  it.each(PLACES)("names its $place in the message", async ({ place, says }) => {
    const { source } = failing(place);
    expect(errorOf(await staged(source, FAILS_AFTER + 1)).message).toContain(says);
  });

  it.each(PLACES)(
    "points at the declaration that failed and at the step, in the $place",
    async ({ hat, place }) => {
      const { document, source } = failing(place);
      const error = errorOf(await staged(source, FAILS_AFTER + 1));
      const findings = stageFindings(document, { ...error, source });
      expect(findings.map(({ message }) => message)).toEqual([error.message, error.message]);
      expect(findings[0]?.path).toEqual(hat);
      expect(printedAt(document, findings[1]?.path)).toBe(FAILING_STEPS[place]);
    },
  );

  it("still names the rule, and marks its hat, where the engine gives no place", async () => {
    const { document, source } = failing("rule");
    const { callback, message } = errorOf(await staged(source, FAILS_AFTER + 1));
    const findings = stageFindings(document, { callback, message, source });
    expect(findings.map(({ path }) => path)).toEqual([["rules", 1]]);
  });

  it("marks both places in either language and on a block of each", async () => {
    const { document, source } = failing("rule");
    const error = errorOf(await staged(source, FAILS_AFTER + 1));
    const findings = stageFindings(document, { ...error, source });
    const { code } = editorState(document);
    const lines = (language: "python" | "typescript"): readonly string[] =>
      marksOf(code[language], findings).map(({ from, to }) => code[language].text.slice(from, to));
    expect(lines("typescript")).toEqual([
      expect.stringContaining('grazing.rule("graze"'),
      FAILING_STEPS.rule,
    ]);
    expect(lines("python")).toEqual([
      expect.stringContaining('@grazing.rule("graze"'),
      expect.stringContaining("found = pick(me.occupants(cow))"),
    ]);
    const workspace = new Blockly.Workspace();
    loadDocument(workspace, document);
    const { paths } = readWorkspace(workspace);
    expect(findings.map(({ path }) => markedBlock(workspace, paths, path)?.type)).toEqual([
      "motes_rule",
      "motes_let",
    ]);
  });

  it.each(["python", "typescript"] as const)(
    "tells the rule that failed from the step in the problems of the %s code",
    async (language) => {
      const { document, source } = failing("rule");
      const error = errorOf(await staged(source, FAILS_AFTER + 1));
      const code = editorState(document).code[language];
      const failures = marksOf(code, stageFindings(document, { ...error, source }));
      const rows = codeProblems(code.text, { diagnostics: [], failures, types: [] });
      expect(rows.map(({ message }) => message.replace(/^Line \d+: /u, ""))).toEqual([
        `The part that failed. ${error.message}`,
        `The step that failed. ${error.message}`,
      ]);
    },
  );

  it("marks nothing on a document other than the one that ran", async () => {
    const { document, source } = failing("rule");
    const error = errorOf(await staged(source, FAILS_AFTER + 1));
    const edited = { ...document, name: "edited" };
    expect(stageFindings(edited, { ...error, source })).toEqual([]);
  });

  it("names no callback and no place for a model of the registry or a build refused before any ran", async () => {
    const { source } = failing("rule");
    const received: WorkerResponse[] = [];
    const handle = createRunner((response) => {
      received.push(response);
    });
    await new Promise<void>((answered) => {
      handle(
        {
          model: "grazing",
          seed: SEED,
          source,
          tick: 0,
          type: "init",
          values: { nothing: 1 },
          view: VIEW,
        },
        answered,
      );
    });
    expect(errorOf(received)).toEqual({
      message: "grazing has no parameter nothing",
      type: "error",
    });
  });
});

describe("a model that does not start for a declaration worked out from another", () => {
  const program = (constant: string, size: string, range: string): string =>
    [
      'import { model, u8 } from "@mearman/motes-wasm/model";',
      "",
      "// Sized by a constant.",
      'const sized = model("sized");',
      'const size = sized.integer("size", { initial: 48, min: 4, max: 96 });',
      `const side = sized.constant("side", () => ${constant});`,
      `sized.torus([${size}, ${size}], "moore");`,
      'const cell = sized.patches("cell", { on: u8(0) });',
      "sized.setup(0, () => {",
      "  for (const each of cell.all()) {",
      "    each.set(cell.on, 1);",
      "  }",
      "});",
      `sized.layer(cell.on, "On", "binary", [0, ${range}]);`,
      "export const build = sized.build;",
      "",
    ].join("\n");

  it.each([
    {
      marked: 'const side = sized.constant("side"',
      path: ["constants", 0],
      says: 'The constant "side" failed: a size of the space is a whole number of at least 1, and the constant side is 9.6',
      source: program("size.value / 5", "side", "1"),
      what: "constant",
    },
    {
      marked: "sized.torus(",
      path: ["space"],
      says: "The space failed: a size of the space is a whole number of at least 1, not 9.6",
      source: program("1", "() => size.value / 5", "1"),
      what: "space",
    },
    {
      marked: 'sized.layer(cell.on, "On"',
      path: ["layers", 0],
      says: 'The layer "On" failed: the range of the On layer has its low end 0 at or above its high end -48',
      source: program("0 - size.value", "size", "side"),
      what: "layer",
    },
  ])("names its $what and marks it", async ({ marked, path, says, source }) => {
    const document = documentOf(source);
    const printed = printTypeScript(document).text;
    const error = errorOf(await staged(printed, 0));
    expect(error.message).toBe(says);
    expect(error.tick).toBeUndefined();
    const [found] = stageFindings(document, { ...error, source: printed });
    expect(found?.path).toEqual(path);
    expect(printedAt(document, found?.path)).toContain(marked);
  });
});

describe("the place in a program an error was thrown at", () => {
  it("is the place in the program as written, before its types were taken out and its import rewritten", async () => {
    const source = [
      "import {",
      "  itemAt,",
      "  type Mote,",
      "  model,",
      '} from "@mearman/motes-wasm/model";',
      "interface Told { readonly a: number }",
      "const told = (each: Mote<never>, x: Told): number => x.a; const reads = (list: number[], at: number): number => itemAt(list, at);",
      "export const build = (): never => { void told; void model; reads([], 0); throw new Error(); };",
      "",
    ].join("\n");
    const build = await loadPrintedModel(source);
    let thrown: unknown;
    try {
      build(SEED);
    } catch (error) {
      thrown = error;
    }
    expect(thrownAt(source, thrown)).toBe(source.indexOf("itemAt(list, at)"));
  });

  it("is none for an error thrown outside it", () => {
    expect(thrownAt(failingModel("rule"), new Error("elsewhere"))).toBeUndefined();
    expect(thrownAt(failingModel("rule"), "not an error")).toBeUndefined();
  });
});
