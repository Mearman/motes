import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as Blockly from "blockly/core";
import { blockFromSource, typescriptLanguage } from "@mearman/motes/blocks";
import { describe, expect, it } from "vitest";
import { loadProgram, programOf } from "../src/editor/blockly-blocks.ts";
import { toolboxStateOf } from "../src/editor/blockly-shape.ts";

const LIFE = readFileSync(
  join(import.meta.dirname, "..", "..", "examples", "typescript", "life.ts"),
  "utf8",
);
const FIXTURES = join(import.meta.dirname, "..", "..", "test", "fixtures");

function drawn(source: string, fileName = "model.ts"): Blockly.Workspace {
  const workspace = new Blockly.Workspace();
  loadProgram(workspace, { fileName, language: typescriptLanguage, source });

  return workspace;
}

function plug(into: Blockly.Connection | null | undefined, block: Blockly.Block): void {
  const target = block.outputConnection ?? block.previousConnection;
  if (into === null || into === undefined || target === null) {
    throw new Error(`${block.type} cannot be plugged in there`);
  }
  into.connect(target);
}

function blockOfType(workspace: Blockly.Workspace, type: string, index = 0): Blockly.Block {
  const block = workspace.getBlocksByType(type, true)[index];
  if (block === undefined) {
    throw new Error(`no ${type} block`);
  }

  return block;
}

describe("the block editor's blocks", () => {
  it.each([
    ["life.ts", LIFE],
    ["kitchen-sink.ts", readFileSync(join(FIXTURES, "kitchen-sink.ts.txt"), "utf8")],
    ["kitchen-sink.tsx", readFileSync(join(FIXTURES, "kitchen-sink.tsx.txt"), "utf8")],
    ["broken.ts", readFileSync(join(FIXTURES, "broken.ts.txt"), "utf8")],
  ])("draws %s and prints it back exactly", (fileName, source) => {
    expect(programOf(drawn(source, fileName))).toBe(source);
  });

  it("prints an edited field", () => {
    const workspace = drawn("const count = 1;\n");
    blockOfType(workspace, "ts_VariableDeclaration").setFieldValue("total", "T0");
    expect(programOf(workspace)).toBe("const total = 1;\n");
  });

  it("prints a statement moved into another block", () => {
    const workspace = drawn("if (ready) {\n  start();\n}\nstop();\n");
    const moved = blockOfType(workspace, "ts_ExpressionStatement", 1);
    const target = blockOfType(workspace, "ts_ExpressionStatement", 0);
    moved.unplug(true);
    plug(target.nextConnection, moved);
    expect(programOf(workspace)).toBe("if (ready) {\n  start();\n  stop();\n}\n");
  });

  it("prints a block dropped in from the toolbox", () => {
    const workspace = drawn("function step() {\n  move();\n}\n");
    const added = Blockly.serialization.blocks.append(
      toolboxStateOf(
        typescriptLanguage,
        blockFromSource(typescriptLanguage, "if (alive) {}", "IfStatement"),
        "statement",
      ),
      workspace,
    );
    plug(blockOfType(workspace, "ts_ExpressionStatement").nextConnection, added);
    expect(programOf(workspace)).toBe("function step() {\n  move();\n  if (alive) {}\n}\n");
  });

  it("gives a filled list a new place for the next item", () => {
    const workspace = drawn("f(a);\n");
    const call = blockOfType(workspace, "ts_CallExpression");
    const argument = Blockly.serialization.blocks.append(
      toolboxStateOf(
        typescriptLanguage,
        blockFromSource(typescriptLanguage, "b;", "Identifier"),
        "value",
      ),
      workspace,
    );
    plug(call.getInput("L2_1")?.connection, argument);
    call.onchange?.(new Blockly.Events.BlockChange());
    expect(call.getInput("L2_2")).not.toBeNull();
    expect(programOf(workspace)).toBe("f(a, b);\n");
  });

  it("writes a comment edited on a block", () => {
    const workspace = drawn("// old\nrun();\n");
    blockOfType(workspace, "ts_ExpressionStatement").setCommentText("new note");
    expect(programOf(workspace)).toBe("// new note\nrun();\n");
  });
});
