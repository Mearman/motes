import * as Blockly from "blockly/core";
import type { MotesDocument } from "@mearman/motes/document";
import { hatKey } from "./convert.ts";
import { documentToState, stateToDocument } from "./document-state.ts";
import type { BlockState, WorkspaceReading, WorkspaceState } from "./convert.ts";
import { blockExtra, registerDocumentBlocks, setPlaced } from "./definitions.ts";
import type { Position } from "./plan.ts";

/**
 * Runs one step of drawing with nothing recorded for undo, measuring text through Blockly's cache, which must not outlive the step.
 * @param workspace - The workspace drawn in.
 * @param draw - What the step draws.
 */
function unrecorded(workspace: Blockly.Workspace, draw: () => void): void {
  const recording = Blockly.Events.getRecordUndo();
  Blockly.Events.setRecordUndo(false);
  const svg = workspace instanceof Blockly.WorkspaceSvg;
  if (svg) {
    Blockly.utils.dom.startTextWidthCache();
  }
  try {
    draw();
  } finally {
    if (svg) {
      Blockly.utils.dom.stopTextWidthCache();
    }
    Blockly.Events.setRecordUndo(recording);
  }
}

/**
 * The steps that draw a document in a workspace, replacing what it showed: the first clears the workspace and each later one draws one hat, so a view can pause between them and a large document does not hold the page for the whole drawing. Nothing a step draws is recorded for undo; the caller clears the history once the last step has run, as {@link loadDocument} does.
 * @param workspace - The workspace.
 * @param document - A document the schema accepts, whether or not the validator does.
 * @returns The steps, in the order they must run.
 */
export function loadSteps(
  workspace: Blockly.Workspace,
  document: MotesDocument,
): readonly (() => void)[] {
  registerDocumentBlocks();

  return [
    () => {
      unrecorded(workspace, () => {
        workspace.clear();
      });
    },
    ...documentToState(document).blocks.blocks.map((hat) => () => {
      unrecorded(workspace, () => {
        Blockly.serialization.blocks.append(hat, workspace, { recordUndo: false });
      });
    }),
  ];
}

/**
 * Draws a document in a workspace at once, replacing what it showed. Nothing drawn is recorded for undo and the history is cleared, so an undo never steps into a half-drawn document.
 * @param workspace - The workspace.
 * @param document - A document the schema accepts, whether or not the validator does.
 */
export function loadDocument(workspace: Blockly.Workspace, document: MotesDocument): void {
  for (const step of loadSteps(workspace, document)) {
    step();
  }
  workspace.clearUndo();
}

/**
 * Reads the document a workspace holds, with every edit made in it.
 * @param workspace - A workspace drawn by {@link loadDocument}.
 * @returns The document, which the schema and validator may still refuse, and the path of each block.
 */
export function readWorkspace(workspace: Blockly.Workspace): WorkspaceReading {
  return stateToDocument(Blockly.serialization.workspaces.save(workspace));
}

/** A hat's JSON without where it sits or the layout the model hat records, so two hats compare by what they show. */
function hatContent(state: BlockState): string {
  const { extraState, fields, icons, inputs, next, type } = state;

  return JSON.stringify({
    counts: extraState?.counts,
    fields,
    icons,
    inputs,
    next,
    order: extraState?.order,
    present: extraState?.present,
    trivia: extraState?.trivia,
    type,
  });
}

/** The hats of a workspace's JSON by their key in the document's `ui`. */
function hatsByKey(state: WorkspaceState): ReadonlyMap<string, BlockState> {
  return new Map(
    state.blocks.blocks.flatMap((hat) => {
      const key = hatKey(hat.type, hat.fields ?? {}, hat.extraState?.tier);

      return key === undefined ? [] : [[key, hat] as const];
    }),
  );
}

/** The hat a key names among a workspace's top blocks. */
function hatOf(workspace: Blockly.Workspace, key: string): Blockly.Block | undefined {
  return workspace.getTopBlocks(false).find((block) => {
    const fields = Object.fromEntries(
      block.inputList.flatMap((input) =>
        input.fieldRow.flatMap((field) =>
          field.name === undefined ? [] : [[field.name, field.getValue()] as const],
        ),
      ),
    );

    return hatKey(block.type, fields, blockExtra(block).tier) === key;
  });
}

/**
 * Shows a document changed from outside the blocks, as an edit in a code view changes it: only the hats whose content changed are drawn again, where they sat, and hats added or removed are added or removed, so the other hats keep their blocks, their selection and the undo history of the edits made in them. Nothing drawn is recorded for undo, and the history forgets the events of the blocks it replaced, which no longer exist.
 * @param workspace - A workspace drawn by {@link loadDocument}, showing `previous`.
 * @param previous - The document the workspace shows.
 * @param next - The new document.
 * @returns The keys of the hats drawn again or added, which a view lays out where the document gives them no place.
 */
export function updateDocument(
  workspace: Blockly.Workspace,
  previous: MotesDocument,
  next: MotesDocument,
): readonly string[] {
  const before = hatsByKey(documentToState(previous));
  const after = hatsByKey(documentToState(next));
  const removed = new Set<string>();
  const drawn: string[] = [];
  const positions = new Map<string, Position>();
  const recording = Blockly.Events.getRecordUndo();
  Blockly.Events.setRecordUndo(false);
  try {
    for (const [key, hat] of before) {
      const replacement = after.get(key);
      if (replacement === undefined || hatContent(replacement) !== hatContent(hat)) {
        const block = hatOf(workspace, key);
        for (const gone of block?.getDescendants(false) ?? []) {
          removed.add(gone.id);
        }
        block?.dispose(false);
      }
    }
    for (const [key, hat] of after) {
      const old = before.get(key);
      if (old === undefined || hatContent(old) !== hatContent(hat)) {
        // A hat drawn again sits where it sat, unless the document now places it.
        const placed =
          old?.x === undefined || old.y === undefined || next.ui?.[key] !== undefined
            ? hat
            : { ...hat, x: old.x, y: old.y };
        Blockly.serialization.blocks.append(placed, workspace);
        positions.set(key, { x: placed.x ?? 0, y: placed.y ?? 0 });
        drawn.push(key);
      }
    }
  } finally {
    Blockly.Events.setRecordUndo(recording);
  }
  // The model hat records where each hat was put, so a hat drawn here reads back as not moved.
  const model = hatOf(workspace, "model");
  if (model !== undefined) {
    setPlaced(model, { ...blockExtra(model).layout?.placed, ...Object.fromEntries(positions) });
  }
  // An event of a block that no longer exists cannot be undone or redone.
  for (const stack of [workspace.getUndoStack(), workspace.getRedoStack()]) {
    const kept = stack.filter(
      (event) =>
        !("blockId" in event && typeof event.blockId === "string" && removed.has(event.blockId)),
    );
    stack.splice(0, stack.length, ...kept);
  }

  return drawn;
}
