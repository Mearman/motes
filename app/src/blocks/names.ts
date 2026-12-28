import * as Blockly from "blockly/core";
import { NamedDropdown } from "./named-fields.ts";
import type { NameSource } from "./spec-types.ts";

/** The name of the field that holds a declaration's name. */
const DECLARED_NAME = "id";

/** What a name of each kind is called. */
export const SOURCE_WORDS: Readonly<Record<NameSource, string>> = {
  constant: "constant",
  field: "field",
  kind: "kind",
  param: "parameter",
  routine: "routine",
  tier: "tier",
};

/** The value of a dropdown on no name. */
const NOTHING = "";

/** The field of each block type that declares a kind of name, by the kind of name: `id`, or the model hat's `tier` for the first tier's name; `undefined` for a type that declares none. */
const DECLARERS: Readonly<Record<NameSource, (type: string) => string | undefined>> = {
  constant: (type) => (type === "motes_constant" ? DECLARED_NAME : undefined),
  field: (type) => (type.startsWith("motes_field") ? DECLARED_NAME : undefined),
  kind: (type) => (type === "motes_kind" ? DECLARED_NAME : undefined),
  param: (type) => (type.startsWith("motes_parameter_") ? DECLARED_NAME : undefined),
  routine: (type) => (type.startsWith("motes_routine_") ? DECLARED_NAME : undefined),
  tier: (type) =>
    type === "motes_tier" ? DECLARED_NAME : type === "motes_model" ? "tier" : undefined,
};

/** A name a block of the workspace declares. */
export interface DeclaredName {
  readonly name: string;
  /** The type of the block that declares it. */
  readonly type: string;
}

/**
 * The names a workspace declares of one kind, in the order its blocks were made.
 * @param workspace - The workspace.
 * @param source - The kind of name.
 * @returns The names, those that are empty left out.
 */
export function declaredNames(
  workspace: Blockly.Workspace,
  source: NameSource,
): readonly DeclaredName[] {
  const fieldOf = DECLARERS[source];

  return workspace.getAllBlocks(false).flatMap((block) => {
    const field = fieldOf(block.type);
    const name: unknown = field === undefined ? undefined : block.getFieldValue(field);

    return typeof name === "string" && name !== "" ? [{ name, type: block.type }] : [];
  });
}

/**
 * A dropdown of the names a workspace declares of one kind: its kinds, fields, parameters, constants, routines or tiers. It always offers the value it holds, and takes any text as its value, so a name that nothing declares any longer (a renamed kind, a document the validator refuses) is kept and shown as it is rather than dropped.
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
   * @param useCache - Whether Blockly asks only for the option of the value the field was just given, as it does at every new value. That option is known without reading the workspace, whose every block declares or not, so drawing a document costs no walk of the workspace for each name in it.
   * @returns The options, each a name shown as itself.
   */
  public override getOptions(useCache = false): Blockly.MenuOption[] {
    if (useCache) {
      return [this.optionOf(this.current())];
    }
    const block = this.getSourceBlock();
    const workspace = block?.workspace;
    // A block in the toolbox's flyout offers the names of the workspace the flyout serves.
    const target =
      workspace instanceof Blockly.WorkspaceSvg
        ? (workspace.targetWorkspace ?? workspace)
        : workspace;
    const declared =
      target === undefined ? [] : declaredNames(target, this.source).map(({ name }) => name);
    const names = [
      ...new Set([...(this.optional ? [NOTHING] : []), ...declared, this.current()]),
    ].toSorted();

    return names.map((name) => this.optionOf(name));
  }

  /**
   * The name the field holds as it is read out, without the list of the others, which only a field that holds no name is described by.
   * @returns The name's label.
   */
  public override getAriaValue(): string {
    const [label] = this.optionOf(this.current());

    return label === "" ? super.getAriaValue() : label;
  }

  /**
   * The name the field holds.
   * @returns The name, empty while the field is being made and holds no value yet, since a dropdown must offer at least one option.
   */
  private current(): string {
    const value: unknown = this.getValue();

    return typeof value === "string" ? value : "";
  }

  /**
   * The option that stands for a name.
   * @param name - The name.
   * @returns The option, shown as the name itself; for no name, as nothing where the field may name nothing, else as the choice still to be made.
   */
  private optionOf(name: string): [string, string] {
    if (name !== NOTHING) {
      return [name, name];
    }

    return [this.optional ? "nothing" : `choose a ${SOURCE_WORDS[this.source]}`, name];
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
