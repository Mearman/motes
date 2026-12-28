import * as Blockly from "blockly/core";
import { fitToWorkspace } from "./fresh-names.ts";
import type { ToolboxBlock } from "./toolbox.ts";

/** The kind of toolbox item Blockly makes with a block inflater. */
const BLOCK_ITEM = "block";

/**
 * Whether an item of the toolbox is one of its blocks, all of which {@link ToolboxBlock} describes.
 * @param state - The item.
 * @returns True for a block.
 */
function isToolboxBlock(state: object): state is ToolboxBlock {
  return "kind" in state && state.kind === BLOCK_ITEM && "type" in state;
}

/**
 * Makes the blocks of the open category as Blockly does, named to fit the workspace the category is open for, each an option of the category's list, and takes from each the children Blockly says it owns. They are the block's connection points, which are never reached in the toolbox and are not all drawn, so the attribute could name elements the page does not have. The toolbox's blocks carry no icon, the other child Blockly names.
 */
class ToolboxBlockInflater extends Blockly.BlockFlyoutInflater {
  /**
   * Makes a block of the open category.
   * @param state - The block's state.
   * @param flyout - The list the block is made in.
   * @returns The item of the list.
   */
  public override load(state: object, flyout: Blockly.IFlyout): Blockly.FlyoutItem {
    const { targetWorkspace } = flyout;
    const item = super.load(
      targetWorkspace !== null && isToolboxBlock(state)
        ? fitToWorkspace(state, targetWorkspace)
        : state,
      flyout,
    );
    Blockly.utils.aria.clearState(
      item.getElement().getFocusableElement(),
      Blockly.utils.aria.State.OWNS,
    );

    return item;
  }
}

/** Has Blockly make the toolbox's blocks with {@link ToolboxBlockInflater}, in place of its own inflater. Registering again changes nothing. */
export function registerToolboxInflater(): void {
  Blockly.registry.register(
    Blockly.registry.Type.FLYOUT_INFLATER,
    BLOCK_ITEM,
    ToolboxBlockInflater,
    true,
  );
}
