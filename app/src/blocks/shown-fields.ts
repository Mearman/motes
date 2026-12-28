import type * as Blockly from "blockly/core";

/** When each field that is not always wanted is shown: the kind of a routine's result while it is a mote, a button that would take away an item while there is one to take. */
const SHOWN_WHEN = new WeakMap<Blockly.Field, () => boolean>();

/**
 * Has a field shown only while something holds. The field keeps its value while it is hidden, as a block's fields are what it is saved with.
 * @param field - The field.
 * @param shown - Whether it is to be shown now.
 */
export function showWhile(field: Blockly.Field, shown: () => boolean): void {
  SHOWN_WHEN.set(field, shown);
}

/**
 * Shows and hides the fields of an input as their blocks now stand, which a drawing does before it measures them.
 * @param input - The input.
 * @returns The fields that are shown, in order.
 */
export function shownFields(input: Blockly.Input): readonly Blockly.Field[] {
  for (const field of input.fieldRow) {
    const shown = SHOWN_WHEN.get(field);
    if (shown !== undefined) {
      field.setVisible(shown());
    }
  }

  return input.fieldRow.filter((field) => field.isVisible());
}
