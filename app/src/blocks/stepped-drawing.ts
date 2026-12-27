import * as Blockly from "blockly/core";
import type { MotesDocument } from "@mearman/motes/document";
import { hatKey } from "./convert.ts";
import type { BlockState } from "./convert.ts";
import { documentToState } from "./document-state.ts";
import { HAT_ORDER, LAYOUT_GAP } from "./hat-order.ts";
import { clearBlocks, drawHat } from "./workspace.ts";

/** Whether the document itself says where a hat sits. */
function isPlaced(document: MotesDocument, hat: BlockState): boolean {
  const key = hatKey(hat.type, hat.fields ?? {}, hat.extraState?.tier);

  return key !== undefined && document.ui?.[key] !== undefined;
}

/**
 * A document drawn in a workspace a hat at a time, each where it stays, so the hats of the first screen can be shown while those below are still to be drawn: first the hats the document places itself, then the others down the one column the view lays them out in, each under the one before it by that one's drawn height.
 */
export class SteppedDrawing {
  /** The hats in the order they are drawn. */
  private readonly hats: readonly BlockState[];

  /** How many of them the document places, which come first. */
  private readonly placed: number;

  /** Where the next hat of the column starts, in workspace units. */
  private top = LAYOUT_GAP;

  private drawn = 0;

  /**
   * @param workspace - The workspace, whose blocks the first step clears.
   * @param document - A document the schema accepts, whether or not the validator does.
   */
  public constructor(
    private readonly workspace: Blockly.Workspace,
    document: MotesDocument,
  ) {
    const hats = documentToState(document).blocks.blocks;
    const placed = hats.filter((hat) => isPlaced(document, hat));
    const column = HAT_ORDER.flatMap((types) =>
      hats.filter((hat) => types.includes(hat.type) && !placed.includes(hat)),
    );
    this.hats = [...placed, ...column];
    this.placed = placed.length;
  }

  /** @returns How many hats the document has. */
  public get total(): number {
    return this.hats.length;
  }

  /** @returns How many of them are drawn. */
  public get done(): number {
    return this.drawn;
  }

  /** @returns Whether every hat is drawn. */
  public get whole(): boolean {
    return this.drawn === this.hats.length;
  }

  /** Draws the next hat; does nothing once all are drawn. */
  public step(): void {
    const hat = this.hats[this.drawn];
    if (hat === undefined) {
      return;
    }
    if (this.drawn === 0) {
      clearBlocks(this.workspace);
    }
    if (this.drawn < this.placed) {
      drawHat(this.workspace, hat);
    } else {
      const block = drawHat(this.workspace, { ...hat, x: LAYOUT_GAP, y: this.top });
      // A workspace with no page draws nothing, so its hats have no height.
      const height = block instanceof Blockly.BlockSvg ? block.getHeightWidth().height : 0;
      // Blockly saves a position in whole units, so the layout keeps to them and a hat left where it was put reads back as not moved.
      this.top += Math.ceil(height) + LAYOUT_GAP;
    }
    this.drawn += 1;
  }

  /**
   * Whether every hat that starts above a height is drawn, and with them the leftmost and the highest of all, so what the first screen shows and how it is framed are settled.
   * @param bottom - The height, in workspace units.
   * @returns False until the first hat of the column is drawn, as it may be the leftmost or the highest.
   */
  public reaches(bottom: number): boolean {
    return this.whole || (this.drawn > this.placed && this.top >= bottom);
  }
}
