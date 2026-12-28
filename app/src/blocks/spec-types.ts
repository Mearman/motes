import { PALETTES } from "@mearman/motes/document";

/** What a socket takes, which picks its shadow block and its outline: a number, a condition, a mote or a list. */
export type Socket = "condition" | "list" | "mote" | "number";

/** A dropdown's choices: the value each stands for in the document and the label the block shows. */
export type Options = readonly (readonly [label: string, value: string])[];

/**
 * One member of a document node as a block shows it.
 * - `value`: an expression, in a socket that always holds a block (a shadow until one is dropped in).
 * - `values`: a list of expressions, one socket each, at least `least` of them.
 * - `body`: a list of statements, in a C-shaped slot.
 * - `stack`: a list of declarations of one kind (a kind's fields), in a slot that takes only them.
 * - `setting`: a fixed choice the slot's shadow offers, or an expression dropped over it (a space's edge or neighbourhood chosen by a parameter).
 * - `name`, `text`: a word typed into the block.
 * - `number`: a number typed into the block.
 * - `option`: one of a fixed set of words, from a dropdown.
 * - `flag`: a boolean, from a dropdown of two labels.
 * - `mark`: `true` or absent, from a dropdown of two labels.
 * - `agentColour`: how an agent layer's marks are coloured: by a class or by a field with its palette and range.
 * - `agentHeading`: the fields an agent layer takes its heading from, one dropdown each, none meaning the marks have no heading.
 * - `agentSize`: whether an agent layer sizes its marks by a field, and that field with its range.
 * - `choiceValue`: a value a choice parameter may take, a number or a text, typed with a dropdown of which.
 * - `choiceValues`: a list of them, one row each.
 * - `routineParams`: the parameters of a routine, each its name, its type and, for a mote or a list of motes, its kind.
 * - `routineResult`: what a reporter gives: a type and, for a mote or a list of motes, its kind.
 * - `range`: a palette range, a pair of numbers or `"auto"`.
 * - `clauses`: the condition and body of each branch of an `if`.
 * - `fieldValues`: the field and starting value of each field a spawn sets.
 * - `bodies`: the bodies of a ring system before its ring's, each a name, a kind, a distance, an angle and a speed.
 * - `ledgers`: the ledgers of a coupling, each a field of the parent's kind and one of the child's.
 * - `fieldRef`: a field of a kind, one dropdown each, both empty when the member is absent.
 * - `fieldReporters`: a list of fields of kinds, each with the reporter that gives its value, absent when the list is empty.
 * - `const`: a tag the block's type stands for, shown by nothing.
 *
 * An optional `name` chosen from the declared ones is absent when its dropdown is on nothing, since no name is empty. Any other `optional` member may be absent from the node; the block keeps whether it was present, so a document reads back exactly as it was.
 */
export type Member =
  | { readonly m: "bodies" }
  | { readonly m: "body" }
  | { readonly m: "clauses" }
  | { readonly m: "const"; readonly value: string }
  | { readonly m: "fieldRef" }
  | { readonly m: "fieldReporters" }
  | { readonly m: "fieldValues" }
  | { readonly m: "flag"; readonly labels: readonly [whenFalse: string, whenTrue: string] }
  | { readonly m: "ledgers" }
  | { readonly m: "agentColour" }
  | { readonly m: "agentHeading" }
  | { readonly m: "agentSize" }
  | { readonly m: "choiceValue" }
  | { readonly m: "choiceValues" }
  | { readonly m: "routineParams" }
  | { readonly m: "routineResult" }
  | { readonly m: "mark"; readonly labels: readonly [whenAbsent: string, whenTrue: string] }
  | { readonly m: "name"; readonly of?: NameSource; readonly optional?: true }
  | {
      readonly m: "number";
      readonly optional?: true;
      readonly absent?: number;
      /** The number a new block holds, one where it is not given. */
      readonly fresh?: number;
    }
  | { readonly m: "option"; readonly options: Options; readonly optional?: true }
  | { readonly m: "range" }
  | { readonly m: "setting"; readonly shadow: SettingShadow }
  | { readonly m: "stack"; readonly check: StackCheck }
  | { readonly m: "text"; readonly optional?: true }
  | {
      readonly m: "value";
      readonly socket: Socket;
      readonly optional?: true;
      /** The number a new block holds, where zero is refused. */
      readonly fresh?: number;
    }
  | {
      readonly m: "values";
      readonly socket: Socket;
      readonly least: number;
      readonly start: number;
      /** The number each socket of a new block holds, where zero is refused. */
      readonly fresh?: number;
    };

/** The declarations whose names a name dropdown offers: the kinds, the fields of every kind, the parameters, the constants, the routines or the tiers. */
export type NameSource = "constant" | "field" | "kind" | "param" | "routine" | "tier";

/** The shadow block of a setting slot, by the setting it offers. */
export type SettingShadow = "edge" | "neighbourhood";

/** What a declaration slot takes, so a slot holds only declarations of its own kind. */
export type StackCheck =
  "AgentLayer" | "Constant" | "Field" | "Kind" | "Layer" | "Metric" | "Parameter" | "Space";

/** How a block connects: a value with an output, a step in a stack, a declaration in a section, or a hat that heads a script. */
export type BlockShape =
  | { readonly as: "declaration"; readonly check: StackCheck; readonly last?: true }
  | { readonly as: "hat" }
  | { readonly as: "statement" }
  | { readonly as: "value"; readonly condition?: true };

/**
 * One block type: the node it stands for, its text and the members its `%name` placeholders show, in the order the text gives. A node kind with several forms (a parameter that is an integer, a real or a choice) has a block type per form, and the first form whose `const` and `option` members match a node draws it.
 */
export interface BlockSpec {
  /** The Blockly type, `motes_` and the kind, and the form for a kind with several. */
  readonly type: string;
  /** The block's text, with `%member` where each shown member goes. */
  readonly message: string;
  /** Every member of the node besides its tag `k` and its trivia. */
  readonly members: Readonly<Record<string, Member>>;
  readonly shape: BlockShape;
  /** What the block does, for its tooltip. */
  readonly tooltip: string;
}

export const NUMBER: Member = { m: "value", socket: "number" };
/**
 * A number a new block starts at, for a member that refuses zero.
 * @param fresh - The number.
 * @returns The member.
 */
export function numberFrom(fresh: number): Member {
  return { fresh, m: "value", socket: "number" };
}
export const CONDITION: Member = { m: "value", socket: "condition" };
export const MOTE: Member = { m: "value", socket: "mote" };
export const LIST: Member = { m: "value", socket: "list" };
export const NAME: Member = { m: "name" };
/** A kind, chosen from the declared kinds. */
export const KIND: Member = { m: "name", of: "kind" };
/** A field, chosen from the declared fields. */
export const FIELD: Member = { m: "name", of: "field" };
/** A parameter, chosen from the declared parameters. */
export const PARAMETER: Member = { m: "name", of: "param" };
/** A constant, chosen from the declared constants. */
export const CONSTANT: Member = { m: "name", of: "constant" };
/** A tier, chosen from the declared tiers. */
export const TIER: Member = { m: "name", of: "tier" };
/** One of the declared names of a source, or nothing. */
export function optionalName(of: NameSource): Member {
  return { m: "name", of, optional: true };
}
/** A routine, chosen from the declared routines. */
export const ROUTINE: Member = { m: "name", of: "routine" };
export const BODY: Member = { m: "body" };
export const VALUE: BlockShape = { as: "value" };
export const TEST: BlockShape = { as: "value", condition: true };
export const STATEMENT: BlockShape = { as: "statement" };

export function options(values: readonly string[]): Options {
  return values.map((value) => [value, value] as const);
}

export const PALETTE: Member = { m: "option", options: options(PALETTES) };

/**
 * One block type of a node kind with a single form.
 * @param kind - The kind.
 * @param spec - The block's text, members, shape and tooltip.
 * @returns The kind's one form.
 */
export function single(kind: string, spec: Omit<BlockSpec, "type">): readonly BlockSpec[] {
  return [{ ...spec, type: `motes_${kind}` }];
}
