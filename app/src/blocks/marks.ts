import type * as Blockly from "blockly/core";
import type { DocumentPath } from "@mearman/motes/document";

/**
 * The block whose path holds a finding's path most tightly.
 * @param paths - The path of each block, by id.
 * @param path - The finding's path.
 * @returns The block's id, or undefined when no block's path is a prefix of it.
 */
export function blockAt(
  paths: ReadonlyMap<string, DocumentPath>,
  path: DocumentPath,
): string | undefined {
  let best: string | undefined;
  let depth = -1;
  for (const [id, prefix] of paths) {
    if (
      prefix.length > depth &&
      prefix.length <= path.length &&
      prefix.every((step, index) => path[index] === step)
    ) {
      best = id;
      depth = prefix.length;
    }
  }

  return best;
}

/**
 * The block a finding is marked on: the block its path falls in, or the nearest block holding it when that is a shadow, which shows no warning of its own.
 * @param workspace - The workspace.
 * @param paths - The path of each block, by id.
 * @param path - The finding's path.
 * @returns The block, or undefined when the finding falls in none.
 */
export function markedBlock(
  workspace: Blockly.Workspace,
  paths: ReadonlyMap<string, DocumentPath>,
  path: DocumentPath,
): Blockly.Block | undefined {
  const id = blockAt(paths, path);
  let block = id === undefined ? null : workspace.getBlockById(id);
  while (block?.isShadow() === true) {
    block = block.getParent();
  }

  return block ?? undefined;
}
