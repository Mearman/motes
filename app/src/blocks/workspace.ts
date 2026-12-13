import * as Blockly from "blockly/core";
import type { MotesDocument } from "@mearman/motes/document";
import { documentToState, stateToDocument } from "./convert.ts";
import type { WorkspaceReading } from "./convert.ts";
import { registerDocumentBlocks } from "./definitions.ts";

/**
 * Draws a document in a workspace, replacing what it showed. Nothing drawn is recorded for undo and the history is cleared, so an undo never steps into a half-drawn document.
 * @param workspace - The workspace.
 * @param document - A document the schema accepts, whether or not the validator does.
 */
export function loadDocument(workspace: Blockly.Workspace, document: MotesDocument): void {
  registerDocumentBlocks();
  const recording = Blockly.Events.getRecordUndo();
  Blockly.Events.setRecordUndo(false);
  try {
    Blockly.serialization.workspaces.load(documentToState(document), workspace);
  } finally {
    Blockly.Events.setRecordUndo(recording);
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
