import * as Blockly from "blockly/core";
import type { NameSource } from "./spec-types.ts";

/** The block types that declare each kind of name, and the field of theirs that holds the name. */
const DECLARERS: Readonly<Record<NameSource, (type: string) => boolean>> = {
  field: (type) => type.startsWith("motes_field"),
  kind: (type) => type === "motes_kind",
  param: (type) => type.startsWith("motes_parameter_"),
  routine: (type) => type.startsWith("motes_routine_"),
};
/** The name of the field that holds a declaration's name. */
const DECLARED_NAME = "id";

/**
 * A dropdown of the names a workspace declares of one kind: its kinds, fields, parameters or routines. It always offers the value it holds, and takes any text as its value, so a name that nothing declares any longer (a renamed kind, a document the validator refuses) is kept and shown as it is rather than dropped.
 */
export class NameField extends Blockly.FieldDropdown {
  private readonly source: NameSource;

  /**
   * Makes a dropdown of one kind of name.
   * @param source - Which declarations' names it offers.
   */
  public constructor(source: NameSource) {
    super([["", ""]]);
    this.source = source;
  }

  /**
   * The declared names, sorted, with the value the field holds among them.
   * @returns The options, each a name shown as itself.
   */
  public override getOptions(): Blockly.MenuOption[] {
    const block = this.getSourceBlock();
    const workspace = block?.workspace;
    // A block in the toolbox's flyout offers the names of the workspace the flyout serves.
    const target =
      workspace instanceof Blockly.WorkspaceSvg
        ? (workspace.targetWorkspace ?? workspace)
        : workspace;
    const test = DECLARERS[this.source];
    const declared = (target?.getAllBlocks(false) ?? []).flatMap((declarer) => {
      const name: unknown = test(declarer.type) ? declarer.getFieldValue(DECLARED_NAME) : undefined;

      return typeof name === "string" ? [name] : [];
    });
    const value: unknown = this.getValue();
    // While the field is being made it holds no value yet, and a dropdown must offer at least one option.
    const current = typeof value === "string" ? value : "";
    const names = [...new Set([...declared, current])].toSorted();

    return names.map((name): Blockly.MenuOption => [name, name]);
  }

  /**
   * Takes any text as the field's value, declared or not.
   * @param value - The new value.
   * @returns The value, or null for one that is not text.
   */
  protected override doClassValidation_(value?: string): string | null {
    return typeof value === "string" ? value : null;
  }
}
