import * as Blockly from "blockly/core";
import {
  blockDefinitions,
  blockFromSource,
  fromBlockModel,
  toBlockModel,
} from "@mearman/motes/blocks";
import type { BlockDefinition, Language } from "@mearman/motes/blocks";
import { hueStyle } from "../theme/hue-style.ts";
import { blockFromState, partName, readShape, shapeOf, workspaceStateOf } from "./blockly-shape.ts";
import type { BlockShape, SlotShape, SpanMap, TokenShape } from "./blockly-shape.ts";

/** The shape each block of the editor stands for, kept beside the block editor's own block. */
const SHAPES = new WeakMap<Blockly.Block, BlockShape>();

/** The language of each block type registered, which knows the text of its separators. */
const LANGUAGES = new Map<string, Language>();

function separatorText(block: Blockly.Block, kind: string | null): string {
  return kind === null ? "" : (LANGUAGES.get(block.type)?.syntax.separatorText.get(kind) ?? "");
}

/** Collects the fields of a block's next row until an input takes them. */
class RowBuilder {
  private fields: { readonly field: Blockly.Field; readonly name: string | undefined }[] = [];

  private rows = 0;

  private readonly block: Blockly.Block;

  /**
   * Starts building the rows of a block.
   * @param block - The block, whose inputs have all been removed.
   */
  public constructor(block: Blockly.Block) {
    this.block = block;
  }

  /**
   * Adds a token as a field: editable, a label, or nothing when hidden.
   * @param token - The token.
   * @param name - The field's name, used when it is editable.
   */
  public token(token: TokenShape, name: string): void {
    if (token.display === "hidden" || (token.display === "label" && token.text === "")) {
      return;
    }
    if (token.display === "field") {
      this.fields.push({
        field: new Blockly.FieldTextInput(token.text, null, { spellcheck: false }),
        name,
      });
    } else {
      this.fields.push({ field: new Blockly.FieldLabel(token.text), name: undefined });
    }
  }

  /**
   * Adds a fixed label.
   * @param text - The label's text.
   */
  public label(text: string): void {
    this.fields.push({ field: new Blockly.FieldLabel(text), name: undefined });
  }

  /**
   * Ends a row with an input, which takes the fields collected so far.
   * @param input - The input.
   */
  public input(input: Blockly.Input): void {
    for (const { field, name } of this.fields) {
      // A field shows its whole token, as the code does: Blockly cuts a long one short with an ellipsis, and the cut text is then not part of the field's accessible name, which holds the whole token.
      field.maxDisplayLength = Number.MAX_SAFE_INTEGER;
      input.appendField(field, name);
    }
    this.fields = [];
  }

  /** Ends the block, putting any fields left on a row of their own. */
  public finish(): void {
    if (this.fields.length > 0) {
      this.input(this.block.appendDummyInput(partName("D", this.rows)));
      this.rows += 1;
    }
  }
}

function buildSlot(block: Blockly.Block, rows: RowBuilder, slot: SlotShape, index: number): void {
  if (slot.type === "token") {
    rows.token(slot.token, partName("T", index));

    return;
  }
  if (slot.type === "value") {
    rows.input(block.appendValueInput(partName("V", index)));

    return;
  }
  if (slot.form === "inline") {
    slot.items.forEach((token, position) => {
      rows.token({ ...token, display: "field" }, partName("T", index, position));
    });

    return;
  }
  if (slot.form === "statements") {
    rows.input(block.appendStatementInput(partName("S", index)));

    return;
  }
  for (let position = 0; position < slot.inputs; position++) {
    const gap = slot.gaps[position];
    if (gap === undefined || position >= slot.gaps.length - 1) {
      if (position > 0 && slot.separator !== null) {
        rows.label(separatorText(block, slot.separator));
      }
    } else {
      for (const token of gap) {
        rows.token(token, "");
      }
    }
    rows.input(block.appendValueInput(partName("L", index, position)));
  }
  for (const token of slot.gaps.length > 1 ? (slot.gaps.at(-1) ?? []) : []) {
    rows.token(token, "");
  }
}

/**
 * Gives a block the fields, inputs and connections of a shape.
 * @param block - A block with no child blocks attached.
 * @param shape - The shape.
 */
function applyShape(block: Blockly.Block, shape: BlockShape): void {
  for (const input of [...block.inputList]) {
    block.removeInput(input.name);
  }
  block.setOutput(shape.role === "value", null);
  block.setPreviousStatement(shape.role === "statement", null);
  block.setNextStatement(shape.role === "statement", null);
  block.setDeletable(shape.role !== "root");
  const rows = new RowBuilder(block);
  shape.slots.forEach((slot, index) => {
    buildSlot(block, rows, slot, index);
  });
  rows.finish();
  SHAPES.set(block, shape);
}

/**
 * The shape a block stands for.
 * @param block - A block of the editor.
 * @returns Its shape.
 * @throws Error when the block was not made by this editor.
 */
export function shapeOfBlock(block: Blockly.Block): BlockShape {
  const shape = SHAPES.get(block);
  if (shape === undefined) {
    throw new Error(`${block.type} has no shape`);
  }

  return shape;
}

/**
 * Gives a separated list one more empty input when its last input has been filled, so the next item always has a place, and records the change for undo.
 * @param block - A block of the editor.
 */
function growLists(block: Blockly.Block): void {
  const shape = SHAPES.get(block);
  if (shape === undefined || block.isInFlyout) {
    return;
  }
  const before = JSON.stringify(shape);
  let grown = 0;
  const slots = shape.slots.map((slot, index): SlotShape => {
    if (slot.type !== "list" || slot.form !== "separated" || slot.inputs === 0) {
      return slot;
    }
    const last = partName("L", index, slot.inputs - 1);
    if (block.getInputTargetBlock(last) === null) {
      return slot;
    }
    grown += 1;
    const position = block.inputList.findIndex((input) => input.name === last);
    const following = block.inputList[position + 1]?.name;
    const added = block.appendValueInput(partName("L", index, slot.inputs));
    if (slot.separator !== null) {
      added.appendField(new Blockly.FieldLabel(separatorText(block, slot.separator)));
    }
    if (following !== undefined) {
      block.moveInputBefore(added.name, following);
    }

    return { ...slot, inputs: slot.inputs + 1 };
  });
  if (grown === 0) {
    return;
  }
  const after = { ...shape, slots };
  SHAPES.set(block, after);
  Blockly.Events.fire(
    new (Blockly.Events.get(Blockly.Events.BLOCK_CHANGE))(
      block,
      "mutation",
      null,
      before,
      JSON.stringify(after),
    ),
  );
}

function defaultShape(language: Language, definition: BlockDefinition): BlockShape {
  const role = definition.statement ? "statement" : "value";
  const { template } = definition;

  return template === undefined
    ? {
        comment: "",
        kind: definition.kind,
        placement: null,
        role,
        slots: [],
        token: false,
        trailing: "",
      }
    : shapeOf(blockFromSource(language, template, definition.kind), role);
}

const registered = new WeakSet<Language>();

/**
 * Registers a block type for every syntax kind of a language with the block editor, from the library's block definitions: each block builds its fields and inputs from the shape it is loaded with, keeps that shape as its extra state, and grows its lists as items are dropped in. Registering a language again does nothing.
 * @param language - The language.
 */
export function registerBlockTypes(language: Language): void {
  if (registered.has(language)) {
    return;
  }
  registered.add(language);
  for (const definition of blockDefinitions(language)) {
    LANGUAGES.set(definition.type, language);
    Blockly.Blocks[definition.type] = {
      init(this: Blockly.Block): void {
        this.setStyle(hueStyle(definition.colour));
        this.setTooltip(definition.tooltip);
        this.setInputsInline(definition.inputsInline);
        applyShape(this, defaultShape(language, definition));
      },
      loadExtraState(this: Blockly.Block, state: unknown): void {
        applyShape(this, readShape(state));
      },
      onchange(this: Blockly.Block): void {
        growLists(this);
      },
      saveExtraState(this: Blockly.Block): BlockShape {
        return shapeOfBlock(this);
      },
    };
  }
}

/** What a workspace was loaded with: the id of the program's root block and the source's indentation. */
interface LoadedProgram {
  readonly language: Language;
  readonly rootId: string;
  readonly indentUnit: string;
  readonly spans: SpanMap;
}

/** A program to draw: its text, its language and its file name. */
export interface ProgramText {
  readonly source: string;
  readonly language: Language;
  readonly fileName: string;
}

const PROGRAMS = new WeakMap<Blockly.Workspace, LoadedProgram>();

/**
 * Draws a program in a workspace, replacing what it showed. Nothing drawn is recorded for undo and the history is cleared, so drawing cannot be undone into a half-drawn state; the events it fires print the same program, so a view comparing printed text never mistakes drawing for an edit.
 * @param workspace - The workspace.
 * @param program - The program text, its language, and a file name whose extension may select a dialect.
 * @returns Where each block lies in the source, by block id.
 */
export function loadProgram(workspace: Blockly.Workspace, program: ProgramText): SpanMap {
  const { fileName, language, source } = program;
  registerBlockTypes(language);
  const model = toBlockModel(language, language.parse(source, fileName));
  const { spans, state } = workspaceStateOf(language, model.root);
  // The events still fire, so mirrors such as the minimap follow, but none is recorded for undo.
  const recording = Blockly.Events.getRecordUndo();
  Blockly.Events.setRecordUndo(false);
  try {
    workspace.clear();
    Blockly.serialization.blocks.append(state, workspace);
  } finally {
    Blockly.Events.setRecordUndo(recording);
  }
  workspace.clearUndo();
  PROGRAMS.set(workspace, { indentUnit: model.indentUnit, language, rootId: state.id, spans });

  return spans;
}

/**
 * Prints the program a workspace shows, with every edit made in it. Blocks left loose on the workspace are not part of the program.
 * @param workspace - A workspace drawn by {@link loadProgram}.
 * @returns The program text.
 * @throws Error when the workspace holds no program.
 */
export function programOf(workspace: Blockly.Workspace): string {
  const program = PROGRAMS.get(workspace);
  const root = program === undefined ? null : workspace.getBlockById(program.rootId);
  if (program === undefined || root === null) {
    throw new Error("the workspace holds no program");
  }
  const state: unknown = Blockly.serialization.blocks.save(root);

  const { indentUnit, language } = program;

  return language.print(fromBlockModel(language, { indentUnit, root: blockFromState(state) }));
}
