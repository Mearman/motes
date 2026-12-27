import * as Blockly from "blockly/core";

/**
 * Names what a field opens to be edited in as the field itself is read out. Blockly gives a list the role of a listbox and a typed value an input, both of which must have a name, and neither one.
 * @param editor - The list or the input, as it opens.
 * @param field - The field it edits.
 */
export function nameEditor(editor: Element, field: Blockly.Field): void {
  Blockly.utils.aria.setState(editor, Blockly.utils.aria.State.LABEL, field.computeAriaLabel(true));
}

/** A field that chooses from a list, whose open list is named. */
export class NamedDropdown extends Blockly.FieldDropdown {
  /**
   * Updates how the field is read out once it is drawn. Blockly tries before then too, at each value the field is given and each time its block is, and finds out by catching the error its own lookup throws, whose stack trace costs more than the label.
   * @returns Whether the field is read out.
   */
  public override recomputeAriaContext(): boolean {
    return this.getSvgRoot() !== null && super.recomputeAriaContext();
  }

  /**
   * Opens the list and names it.
   * @param event - The press that opened it, or undefined when a key did.
   */
  protected override showEditor_(event?: MouseEvent): void {
    super.showEditor_(event);
    const list = this.menu_?.getElement();
    if (list !== null && list !== undefined) {
      nameEditor(list, this);
    }
  }
}

/** A field that holds a number, whose input is named. */
export class NamedNumber extends Blockly.FieldNumber {
  /** Makes a field that holds zero, and is read out as a number: Blockly leaves a number's field without a word for what it holds. */
  public constructor() {
    super(0);
    this.setAriaTypeName("number");
  }

  /**
   * Updates how the field is read out once it is drawn. Blockly tries before then too, at each value the field is given and each time its block is, and finds out by catching the error its own lookup throws, whose stack trace costs more than the label.
   * @returns Whether the field is read out.
   */
  public override recomputeAriaContext(): boolean {
    return this.getSvgRoot() !== null && super.recomputeAriaContext();
  }

  /**
   * Makes the input the number is typed in.
   * @returns The input, named.
   */
  protected override widgetCreate_(): HTMLInputElement {
    const input = super.widgetCreate_();
    nameEditor(input, this);

    return input;
  }
}
