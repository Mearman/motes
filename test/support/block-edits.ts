import type { Block, BlockModel, ListSlot, Slot } from "../../src/blocks/index.ts";
import type { BlockKit } from "./block-checks.ts";

/** An edit of a program's blocks, and the text it must print to. */
export interface EditCase {
  readonly name: string;
  readonly source: string;
  readonly edit: (model: BlockModel, kit: BlockKit) => BlockModel;
  readonly expected: string;
}

/**
 * The first list slot of a block.
 * @param block - A block.
 * @returns The list.
 * @throws Error when the block has no list.
 */
export function listOf(block: Block): ListSlot {
  const list = block.slots.find((slot) => slot.type === "list");
  if (list?.type !== "list") {
    throw new Error(`${block.kind} has no list`);
  }

  return list;
}

/**
 * The block in a block's value slot at a position among its value slots.
 * @param block - A block.
 * @param position - The position among the value slots.
 * @returns The block in it.
 * @throws Error when there is no such value or it is empty.
 */
export function valueOf(block: Block, position: number): Block {
  const value = block.slots.filter((slot) => slot.type === "value")[position];
  if (value?.block === undefined) {
    throw new Error(`${block.kind} has no value ${String(position)}`);
  }

  return value.block;
}

/**
 * A block with one slot replaced.
 * @param block - A block.
 * @param from - The slot to replace.
 * @param to - Its replacement.
 * @returns The new block.
 */
export function replaceSlot(block: Block, from: Slot, to: Slot): Block {
  return { ...block, slots: block.slots.map((slot) => (slot === from ? to : slot)) };
}

/**
 * A block with the items of its first list replaced.
 * @param block - A block.
 * @param items - The new items.
 * @returns The new block.
 */
export function withItems(block: Block, items: readonly Block[]): Block {
  const list = listOf(block);

  return replaceSlot(block, list, { ...list, items });
}

/**
 * The block of the body of a function, a class or a block statement: its first value that holds a list of statements, searched depth first.
 * @param block - A block.
 * @returns The body's block.
 * @throws Error when the block has no body.
 */
export function bodyOf(block: Block): Block {
  for (const slot of block.slots) {
    if (slot.type === "list" && slot.form === "statements") {
      return block;
    }
    if (slot.type === "value" && slot.block !== undefined && !slot.block.token) {
      try {
        return bodyOf(slot.block);
      } catch {
        // This value holds no body; the next one may.
      }
    }
  }
  throw new Error(`${block.kind} has no body`);
}

/**
 * Replaces the body found by {@link bodyOf} inside a block.
 * @param block - A block.
 * @param body - The new body.
 * @returns The new block.
 */
export function withBody(block: Block, body: Block): Block {
  if (block.slots.some((slot) => slot.type === "list" && slot.form === "statements")) {
    return body;
  }

  return {
    ...block,
    slots: block.slots.map((slot) => {
      if (slot.type !== "value" || slot.block === undefined || slot.block.token) {
        return slot;
      }
      try {
        bodyOf(slot.block);
      } catch {
        return slot;
      }

      return { ...slot, block: withBody(slot.block, body) };
    }),
  };
}

/**
 * The file's own statements.
 * @param model - The blocks of a program.
 * @returns The statements.
 */
export function statements(model: BlockModel): readonly Block[] {
  return listOf(model.root).items;
}

/**
 * A program with its file's statements replaced.
 * @param model - The blocks of a program.
 * @param items - The new statements.
 * @returns The new blocks.
 */
export function withStatements(model: BlockModel, items: readonly Block[]): BlockModel {
  return { ...model, root: withItems(model.root, items) };
}

/**
 * An item of a list.
 * @param items - The items.
 * @param index - The position.
 * @returns The item.
 * @throws Error when there is none at the position.
 */
export function itemAt(items: readonly Block[], index: number): Block {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`no item ${String(index)}`);
  }

  return item;
}

/**
 * A token block with its text replaced.
 * @param block - A token block.
 * @param text - The new text.
 * @returns The new block.
 * @throws Error when the block is not a token block.
 */
export function renamed(block: Block, text: string): Block {
  const slot = block.slots[0];
  if (slot?.type !== "token") {
    throw new Error(`${block.kind} is not a token block`);
  }

  return { ...block, slots: [{ ...slot, text }] };
}

/**
 * Replaces the first value of each of a block's statements that is a token block, as an edit of a field does.
 * @param model - The blocks.
 * @param kind - The kind of statement whose value is renamed.
 * @param text - The new text.
 * @returns The new blocks.
 */
export function renameStatementValues(model: BlockModel, kind: string, text: string): BlockModel {
  return withStatements(
    model,
    statements(model).map((item) =>
      item.kind === kind && valueOf(item, 0).token
        ? {
            ...item,
            slots: item.slots.map((slot) =>
              slot.type === "value" && slot.block !== undefined
                ? { ...slot, block: renamed(slot.block, text) }
                : slot,
            ),
          }
        : item,
    ),
  );
}
