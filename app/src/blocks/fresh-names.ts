import type * as Blockly from "blockly/core";
import type { BlockKind } from "@mearman/motes/document";
import type { BlockState, InputState } from "./convert.ts";
import { declaredNames, SOURCE_WORDS } from "./names.ts";
import type { DeclaredName } from "./names.ts";
import type { NameSource } from "./spec-types.ts";
import { SPECS_BY_TYPE } from "./specs.ts";

/** What the name of a new block of a type is made from, where its kind's own word would not do: the two forms of a routine, which differ in how they are used. */
const TYPE_WORDS: Readonly<Record<string, string>> = {
  motes_routine_procedure: "procedure",
  motes_routine_reporter: "reporter",
};

/** The type of the block that declares what a call or an invocation names. */
const ROUTINE_TYPES: Partial<Readonly<Record<BlockKind, string>>> = {
  call: "motes_routine_reporter",
  invoke: "motes_routine_procedure",
};

/** The kinds of block that name what they declare, whose names must differ from every other. */
const NAMING: ReadonlySet<BlockKind> = new Set([
  "constant",
  "coupling",
  "field",
  "kind",
  "metric",
  "parameter",
  "routine",
  "rule",
  "tier",
]);

/** The kinds of block whose names are words joined by hyphens, where every other's are joined by underscores. */
const HYPHENATED: ReadonlySet<BlockKind> = new Set(["coupling", "rule"]);

/** What joins the words of the names a kind of block declares. */
function jointOf(kind: BlockKind): string {
  return HYPHENATED.has(kind) ? "-" : "_";
}

/**
 * The first name of a stem that is not taken: the stem, then the stem with a number from 2.
 * @param stem - The stem.
 * @param taken - The names in use.
 * @param joint - What joins the number to the stem.
 * @returns The name.
 */
export function unused(stem: string, taken: ReadonlySet<string>, joint = "_"): string {
  let name = stem;
  for (let number = 2; taken.has(name); number++) {
    name = `${stem}${joint}${String(number)}`;
  }

  return name;
}

/**
 * The name a new block of the toolbox shows for one of its members before the workspace it is for is known: for a block that declares something, a name of that thing; for one that reads something declared, the name the first of them would be given, so the two agree.
 * @param kind - The block's kind.
 * @param type - The block's type.
 * @param of - What the member names, or undefined where it is the block's own name.
 * @returns The name, or undefined for a member that names neither, such as a local variable.
 */
export function starterName(
  kind: BlockKind,
  type: string,
  of: NameSource | undefined,
): string | undefined {
  if (of !== undefined) {
    return `my_${TYPE_WORDS[ROUTINE_TYPES[kind] ?? ""] ?? SOURCE_WORDS[of]}`;
  }

  return NAMING.has(kind) ? `my${jointOf(kind)}${TYPE_WORDS[type] ?? kind}` : undefined;
}

/** The names of a workspace that a new block is named from. */
interface Names {
  readonly declared: (source: NameSource) => readonly DeclaredName[];
  readonly taken: ReadonlySet<string>;
}

/**
 * The names of a workspace: those declared by source, and every name any block gives, so a new one repeats none.
 * @param workspace - The workspace.
 * @returns The names.
 */
function namesOf(workspace: Blockly.Workspace): Names {
  const taken = workspace.getAllBlocks(false).flatMap((block) => {
    const members = Object.entries(SPECS_BY_TYPE.get(block.type)?.spec.members ?? {});

    return members.flatMap(([key, member]) => {
      const name: unknown =
        member.m === "name" && member.of === undefined ? block.getFieldValue(key) : undefined;

      return typeof name === "string" ? [name] : [];
    });
  });

  return { declared: (source) => declaredNames(workspace, source), taken: new Set(taken) };
}

/**
 * The names a toolbox block shows, fitted to a workspace: a name it declares repeats none there, and a name it reads is one declared there where any is.
 * @param block - The block.
 * @param names - The workspace's names.
 * @returns The block's fields.
 */
function fittedFields(block: BlockState, names: Names): Record<string, number | string> {
  const fields = { ...block.fields };
  const typed = SPECS_BY_TYPE.get(block.type);
  for (const [key, member] of Object.entries(typed?.spec.members ?? {})) {
    const held = fields[key];
    if (typed === undefined || member.m !== "name" || typeof held !== "string" || held === "") {
      continue;
    }
    if (member.of === undefined) {
      if (NAMING.has(typed.kind)) {
        fields[key] = unused(held, names.taken, jointOf(typed.kind));
      }
      continue;
    }
    const routine = ROUTINE_TYPES[typed.kind];
    const [first] = names
      .declared(member.of)
      .filter(({ type }) => routine === undefined || type === routine);
    if (first !== undefined) {
      fields[key] = first.name;
    }
  }

  return fields;
}

function fitted(block: BlockState, names: Names): BlockState {
  const inputs = Object.entries(block.inputs ?? {}).map(([name, input]): [string, InputState] => [
    name,
    {
      ...(input.block === undefined ? {} : { block: fitted(input.block, names) }),
      ...(input.shadow === undefined ? {} : { shadow: fitted(input.shadow, names) }),
    },
  ]);

  return {
    ...block,
    ...(block.fields === undefined ? {} : { fields: fittedFields(block, names) }),
    ...(inputs.length === 0 ? {} : { inputs: Object.fromEntries(inputs) }),
  };
}

/**
 * A block of the toolbox as it is offered for a workspace: what it declares has a name of its own there, and what it reads is something declared there, so the block works where it is dropped.
 * @param block - The block as the toolbox holds it.
 * @param workspace - The workspace it is for.
 * @returns The block.
 */
export function fitToWorkspace<Block extends BlockState>(
  block: Block,
  workspace: Blockly.Workspace,
): Block {
  return { ...block, ...fitted(block, namesOf(workspace)) };
}
