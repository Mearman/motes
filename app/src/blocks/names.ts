import * as Blockly from "blockly/core";
import { NamedDropdown } from "./named-fields.ts";
import type { NameSource } from "./spec-types.ts";

/** The name of the field that holds a declaration's name. */
const DECLARED_NAME = "id";

/** The value of a dropdown on no name. */
const NOTHING = "";

/** The field of each block type that declares a kind of name, by the kind of name: `id`, or the model hat's `tier` for the first tier's name; `undefined` for a type that declares none. */
const DECLARERS: Readonly<Record<NameSource, (type: string) => string | undefined>> = {
  field: (type) => (type.startsWith("motes_field") ? DECLARED_NAME : undefined),
  kind: (type) => (type === "motes_kind" ? DECLARED_NAME : undefined),
  param: (type) => (type.startsWith("motes_parameter_") ? DECLARED_NAME : undefined),
  routine: (type) => (type.startsWith("motes_routine_") ? DECLARED_NAME : undefined),
  tier: (type) =>
    type === "motes_tier" ? DECLARED_NAME : type === "motes_model" ? "tier" : undefined,
};

/**
 * A dropdown of the names a workspace declares of one kind: its kinds, fields, parameters or routines. It always offers the value it holds, and takes any text as its value, so a name that nothing declares any longer (a renamed kind, a document the validator refuses) is kept and shown as it is rather than dropped.
 */
export class NameField extends NamedDropdown {
  private readonly source: NameSource;

  private readonly optional: boolean;

  /**
   * Makes a dropdown of one kind of name.
   * @param source - Which declarations' names it offers.
   * @param optional - Whether it also offers nothing, for a member a node may lack.
   */
  public constructor(source: NameSource, optional = false) {
    super([["", ""]]);
    this.source = source;
    this.optional = optional;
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
    const fieldOf = DECLARERS[this.source];
    const declared = (target?.getAllBlocks(false) ?? []).flatMap((declarer) => {
      const field = fieldOf(declarer.type);
      const name: unknown = field === undefined ? undefined : declarer.getFieldValue(field);

      return typeof name === "string" && name !== "" ? [name] : [];
    });
    const value: unknown = this.getValue();
    // While the field is being made it holds no value yet, and a dropdown must offer at least one option.
    const current = typeof value === "string" ? value : "";
    const names = [
      ...new Set([...(this.optional ? [NOTHING] : []), ...declared, current]),
    ].toSorted();

    return names.map((name): Blockly.MenuOption => [
      this.optional && name === NOTHING ? "nothing" : name,
      name,
    ]);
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
