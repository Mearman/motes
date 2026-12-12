import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as Blockly from "blockly/core";
import { hueOf, typescriptLanguage } from "@mearman/motes/blocks";
import type { PaletteEntry } from "@mearman/motes/blocks";
import { describe, expect, it } from "vitest";
import { loadProgram, programOf } from "../src/editor/blockly-blocks.ts";
import { innermostSpan, SourceGate } from "../src/editor/sync.ts";
import { NAMES_SHOWN, toolboxOf } from "../src/editor/toolbox.ts";
import { hueStyle } from "../src/theme/hue-style.ts";

const LIFE = readFileSync(
  join(import.meta.dirname, "..", "..", "examples", "typescript", "life.ts"),
  "utf8",
);
const BROKEN = "const = 1;\nrun(\n";

describe("the source gate", () => {
  it("reports an edit only when the printed text differs from the text shown", () => {
    const gate = new SourceGate(LIFE);
    expect(gate.edited(LIFE)).toBeUndefined();
    expect(gate.edited(`${LIFE}\n`)).toBe(`${LIFE}\n`);
    expect(gate.edited(`${LIFE}\n`)).toBeUndefined();
    expect(gate.needsRedraw(`${LIFE}\n`)).toBe(false);
    expect(gate.needsRedraw(LIFE)).toBe(true);
    gate.drew(LIFE);
    expect(gate.shown).toBe(LIFE);
  });
});

describe("drawing never edits", () => {
  it.each([
    ["life.ts", LIFE],
    ["broken.ts", BROKEN],
  ])("draws %s with nothing to undo and prints it back unchanged", async (fileName, source) => {
    const workspace = new Blockly.Workspace();
    const gate = new SourceGate(source);
    const printed: (string | undefined)[] = [];
    workspace.addChangeListener((event) => {
      if (!event.isUiEvent) {
        printed.push(gate.edited(programOf(workspace)));
      }
    });
    loadProgram(workspace, { fileName, language: typescriptLanguage, source });
    loadProgram(workspace, { fileName, language: typescriptLanguage, source });
    // Blockly fires its events after the current task.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(printed.length).toBeGreaterThan(0);
    expect(printed.filter((text) => text !== undefined)).toEqual([]);
    expect(workspace.getUndoStack()).toEqual([]);
  });

  it("finds the block a syntax error falls in", () => {
    const workspace = new Blockly.Workspace();
    const spans = loadProgram(workspace, {
      fileName: "broken.ts",
      language: typescriptLanguage,
      source: BROKEN,
    });
    const [error] = typescriptLanguage.syntaxErrors(BROKEN, "broken.ts");
    if (error === undefined) {
      throw new Error("the broken program has no syntax error");
    }
    const id = innermostSpan(spans, error.start);
    expect(id === undefined ? undefined : workspace.getBlockById(id)?.type).toBe(
      "ts_VariableDeclarationList",
    );
  });
});

describe("the toolbox", () => {
  const entry = (name: string): PaletteEntry => ({
    blockKind: "Identifier",
    kind: "const",
    name,
    snippet: name,
    sortText: "11",
  });

  it("offers the language's templates by category, coloured by the language", () => {
    const toolbox = toolboxOf(typescriptLanguage, []);
    const names = toolbox.contents.map((item) => ("name" in item ? item.name : ""));
    expect(names).toEqual(["Statements", "Expressions"]);
    const [statements] = toolbox.contents;
    expect(
      statements !== undefined && "contents" in statements ? statements.contents.length : 0,
    ).toBeGreaterThan(1);
    expect(
      statements !== undefined && "categorystyle" in statements ? statements.categorystyle : "",
    ).toBe(hueStyle(hueOf(typescriptLanguage, "VariableStatement")));
  });

  it("adds the palette's names, at most a screenful", () => {
    const entries = Array.from({ length: NAMES_SHOWN + 1 }, (_, index) =>
      entry(`name${String(index)}`),
    );
    const names = toolboxOf(typescriptLanguage, entries).contents.at(-1);
    expect(names !== undefined && "contents" in names ? names.contents.length : 0).toBe(
      NAMES_SHOWN,
    );
  });
});
