import * as Blockly from "blockly/core";
import { checkDocument } from "@mearman/motes/document";
import { describe, expect, it } from "vitest";
import { registerDocumentBlocks } from "../src/blocks/definitions.ts";
import { fitToWorkspace } from "../src/blocks/fresh-names.ts";
import { ListButton } from "../src/blocks/list-button.ts";
import { routineParamNames, routineResultNames } from "../src/blocks/plan.ts";
import { shownFields } from "../src/blocks/shown-fields.ts";
import { toolboxBlocks } from "../src/blocks/toolbox.ts";
import { loadDocument, readWorkspace } from "../src/blocks/workspace.ts";
import { BLANK_DOCUMENT } from "../src/my-models/blank.ts";

registerDocumentBlocks();

/** A workspace with the model a new block model starts from. */
function blank(): Blockly.Workspace {
  const workspace = new Blockly.Workspace();
  loadDocument(workspace, BLANK_DOCUMENT);

  return workspace;
}

function only(workspace: Blockly.Workspace, type: string): Blockly.Block {
  const [block] = workspace.getBlocksByType(type, false);
  if (block === undefined) {
    throw new Error(`the workspace has no ${type}`);
  }

  return block;
}

/** Makes a block as dragging it out of the toolbox does, loose in the workspace. */
function dragged(workspace: Blockly.Workspace, type: string): Blockly.Block {
  const offered = [...toolboxBlocks().values()].flat().find((block) => block.type === type);
  if (offered === undefined) {
    throw new Error(`the toolbox offers no ${type}`);
  }

  return Blockly.serialization.blocks.append(fitToWorkspace(offered, workspace), workspace);
}

/** Puts a declaration at the end of a slot of a hat or a kind. */
function drop(into: Blockly.Block, slot: string, block: Blockly.Block): void {
  let connection = into.getInput(slot)?.connection ?? null;
  for (let last = connection?.targetBlock(); last !== null && last !== undefined;) {
    connection = last.nextConnection;
    last = last.getNextBlock();
  }
  if (connection === null || block.previousConnection === null) {
    throw new Error(`${block.type} does not go in ${slot}`);
  }
  connection.connect(block.previousConnection);
}

function plug(into: Blockly.Block, socket: string, block: Blockly.Block): void {
  const connection = into.getInput(socket)?.connection ?? null;
  if (connection === null || block.outputConnection === null) {
    throw new Error(`${block.type} does not go in ${socket}`);
  }
  connection.connect(block.outputConnection);
}

/** What checking the model the blocks make finds, in words. */
function findings(workspace: Blockly.Workspace): readonly string[] {
  const result = checkDocument(readWorkspace(workspace).draft);

  return result.ok ? [] : result.diagnostics.map(({ message }) => message);
}

/** Every declaration a model of one world takes, by the block and the slot it is dropped in. */
const DECLARATIONS = [
  ["motes_parameter_int", "motes_model", "params"],
  ["motes_parameter_real", "motes_model", "params"],
  ["motes_parameter_choice", "motes_model", "params"],
  ["motes_constant", "motes_model", "constants"],
  ["motes_kind", "motes_model", "kinds"],
  ["motes_field", "motes_kind", "fields"],
  ["motes_field_conserved", "motes_kind", "fields"],
  ["motes_field_generated", "motes_kind", "fields"],
  ["motes_metric", "motes_outputs", "metrics"],
  ["motes_layer", "motes_outputs", "layers"],
] as const;

describe("a block dragged from the toolbox into a new model", () => {
  it.each(DECLARATIONS)(
    "%s is accepted where it is dropped, and so is a second",
    (type, hat, slot) => {
      const workspace = blank();
      for (let nth = 1; nth <= 2; nth++) {
        drop(only(workspace, hat), slot, dragged(workspace, type));
        expect(findings(workspace), `after ${String(nth)}`).toEqual([]);
      }
    },
  );

  it.each(["motes_rule", "motes_routine_reporter", "motes_routine_procedure"])(
    "%s is accepted, and so is a second",
    (type) => {
      const workspace = blank();
      for (let nth = 1; nth <= 2; nth++) {
        dragged(workspace, type);
        expect(findings(workspace), `after ${String(nth)}`).toEqual([]);
      }
    },
  );

  it.each([
    "motes_space_grid",
    "motes_space_hex",
    "motes_space_sphere",
    "motes_space_network",
    "motes_space_continuous",
    "motes_space_topopolis",
  ])("%s is a space the model can have as it is", (type) => {
    const workspace = blank();
    only(workspace, "motes_space_grid").dispose(false);
    drop(only(workspace, "motes_model"), "space", dragged(workspace, type));
    expect(findings(workspace)).toEqual([]);
  });

  it("a constant's value reads the constant there is, and is a size as it is", () => {
    const workspace = blank();
    drop(only(workspace, "motes_model"), "constants", dragged(workspace, "motes_constant"));
    const value = dragged(workspace, "motes_const");
    expect(value.getFieldValue("name")).toBe(only(workspace, "motes_constant").getFieldValue("id"));
    plug(only(workspace, "motes_space_grid"), "sizes0", value);
    expect(findings(workspace)).toEqual([]);
  });

  it("a constant's value dragged out before there is one reads the first there is", () => {
    const workspace = blank();
    const value = dragged(workspace, "motes_const");
    drop(only(workspace, "motes_model"), "constants", dragged(workspace, "motes_constant"));
    expect(value.getFieldValue("name")).toBe(only(workspace, "motes_constant").getFieldValue("id"));
  });

  it("a call names a reporter and a do block a procedure", () => {
    const workspace = blank();
    const [reporter, procedure] = ["motes_routine_reporter", "motes_routine_procedure"].map(
      (type): unknown => dragged(workspace, type).getFieldValue("id"),
    );
    expect(dragged(workspace, "motes_invoke").getFieldValue("name")).toBe(procedure);
    expect(dragged(workspace, "motes_call").getFieldValue("name")).toBe(reporter);
  });
});

describe("where the toolbox offers a constant", () => {
  /** The place of a block among those of its category. */
  function placeOf(type: string): { readonly category: string; readonly place: number } {
    for (const [category, blocks] of toolboxBlocks()) {
      const place = blocks.findIndex((block) => block.type === type);
      if (place !== -1) {
        return { category, place };
      }
    }
    throw new Error(`the toolbox offers no ${type}`);
  }

  it.each([
    ["motes_constant", "motes_parameter_choice"],
    ["motes_const", "motes_param"],
  ])("%s comes straight after %s", (constant, parameter) => {
    const { category, place } = placeOf(parameter);
    expect(placeOf(constant)).toEqual({ category, place: place + 1 });
  });
});

/** The words and names a block shows, in order, its buttons left out. */
function shownWords(block: Blockly.Block): readonly string[] {
  return block.inputList
    .flatMap((input) => shownFields(input))
    .filter((field) => !(field instanceof ListButton))
    .map((field) => field.getText());
}

function buttons(block: Blockly.Block): readonly ListButton[] {
  return block.inputList
    .flatMap((input) => shownFields(input))
    .filter((field) => field instanceof ListButton);
}

describe("a reporter block", () => {
  it("speaks of a kind only while what it gives is of one", () => {
    const reporter = dragged(blank(), "motes_routine_reporter");
    expect(shownWords(reporter)).not.toContain("of kind");
    const { kind, type } = routineResultNames("gives");
    reporter.setFieldValue("mote", type);
    expect(shownWords(reporter)).toContain("of kind");
    // No kind is chosen yet, and the block says so rather than showing an empty box.
    expect(reporter.getField(kind)?.getText()).toBe("choose a kind");
    reporter.setFieldValue("condition", type);
    expect(shownWords(reporter)).not.toContain("of kind");
  });

  it("has a button that gives it a parameter with a name of its own, and one that takes the last away while it has one", () => {
    const workspace = blank();
    const reporter = dragged(workspace, "motes_routine_reporter");
    const press = (index: number): void => {
      const button = buttons(reporter)[index];
      if (button === undefined) {
        throw new Error(`the reporter has no button ${String(index)}`);
      }
      button.press();
    };
    expect(buttons(reporter)).toHaveLength(1);
    press(0);
    press(0);
    expect(findings(workspace)).toEqual([]);
    const names = [0, 1].map((index): unknown =>
      reporter.getFieldValue(routineParamNames("params", index).name),
    );
    expect(new Set(names).size).toBe(names.length);
    expect(shownWords(reporter)).not.toContain("of kind");
    press(1);
    press(1);
    expect(buttons(reporter)).toHaveLength(1);
    expect(findings(workspace)).toEqual([]);
  });
});
