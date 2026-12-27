import * as Blockly from "blockly/core";
import type { DocumentPath, MotesDocument } from "@mearman/motes/document";
import { registerDocumentBlocks } from "./definitions.ts";
import { blockAt } from "./marks.ts";
import { loadDocument, readWorkspace } from "./workspace.ts";

/** What stands for a value the block has none of. */
const NOTHING = "?";

function takesValue(input: Blockly.Input): boolean {
  return input.type === Blockly.inputs.inputTypes.VALUE;
}

/**
 * What a block says before the statements it holds: every input it has, for a block that holds none. The words after the first statements belong to another branch, such as an `else`, which the step may not have taken.
 * @param block - The block.
 * @returns The inputs.
 */
function headOf(block: Blockly.Block): readonly Blockly.Input[] {
  const body = block.inputList.findIndex(
    ({ type }) => type === Blockly.inputs.inputTypes.STATEMENT,
  );

  return body === -1 ? block.inputList : block.inputList.slice(0, body);
}

/**
 * What a block reads as, in the words drawn on it before the statements it holds, which are steps of their own: its labels and fields in order, with what each value it takes reads as in place, in brackets where that value takes others.
 * @param block - The block.
 * @returns The words.
 */
function wordsOf(block: Blockly.Block): string {
  return headOf(block)
    .flatMap((input) => {
      const labels = input.fieldRow.map((field) => field.getText());
      if (!takesValue(input)) {
        return labels;
      }
      const value = input.connection?.targetBlock() ?? undefined;
      if (value === undefined) {
        return [...labels, NOTHING];
      }

      return [...labels, value.inputList.some(takesValue) ? `(${wordsOf(value)})` : wordsOf(value)];
    })
    .filter((word) => word !== "")
    .join(" ");
}

/**
 * What the blocks show for nodes of a document: the words of the block each is, or of the nearest block holding it.
 * @param document - The document.
 * @param paths - The nodes' paths.
 * @returns The words of each, undefined for a node in no block.
 */
export function blockWords(
  document: MotesDocument,
  paths: readonly DocumentPath[],
): readonly (string | undefined)[] {
  registerDocumentBlocks();
  // Drawn nowhere: only what the blocks hold is read.
  const workspace = new Blockly.Workspace();
  try {
    loadDocument(workspace, document);
    const { paths: blocks } = readWorkspace(workspace);

    return paths.map((path) => {
      const id = blockAt(blocks, path);
      const block = id === undefined ? null : workspace.getBlockById(id);

      return block === null ? undefined : wordsOf(block);
    });
  } finally {
    workspace.dispose();
  }
}
