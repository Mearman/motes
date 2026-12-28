import * as Blockly from "blockly/core";
import { PURE_WHITE } from "../theme/palette.ts";

/** The side of a button in a block, in workspace units: the WCAG 2.2 least target size, at the size the blocks open at. */
const SIDE = 24;
/** The stroke of a button's ring and sign, in the units of its picture. */
const STROKE = 2;

/**
 * The picture of a button: a ring holding a plus or a minus, in the white of the blocks' words.
 * @param adds - Whether it is the plus.
 * @returns The picture's address.
 */
function pictureOf(adds: boolean): string {
  const sign = `M8 12h8${adds ? "M12 8v8" : ""}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${PURE_WHITE}" stroke-width="${String(STROKE)}" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="${sign}"/></svg>`;

  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** A button in a block that adds an item to one of its lists or takes the last away, reached by the pointer and the keyboard as a field is. */
export class ListButton extends Blockly.FieldImage {
  /** Does what the button does, as pressing it does. */
  public readonly press: () => void;

  /**
   * @param adds - Whether it adds an item, rather than taking one away.
   * @param words - What it does, which it is read out as.
   * @param press - Does it.
   */
  public constructor(adds: boolean, words: string, press: () => void) {
    super(pictureOf(adds), SIDE, SIDE, words, press);
    this.press = press;
    this.setTooltip(words);
  }

  /**
   * Updates how the button is read out once it is drawn, as the other fields do: Blockly tries before then too, and finds out by catching an error.
   * @returns Whether the button is read out.
   */
  public override recomputeAriaContext(): boolean {
    return this.getSvgRoot() !== null && super.recomputeAriaContext();
  }
}
