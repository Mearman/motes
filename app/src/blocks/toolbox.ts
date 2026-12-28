import type * as Blockly from "blockly/core";
import { BLOCK_CATALOGUE, BLOCK_KINDS } from "@mearman/motes/document";
import type { BlockCategory, BlockKind } from "@mearman/motes/document";
import { CATEGORY_LABELS, CATEGORY_ORDER, categoryStyle } from "../theme/block-categories.ts";
import { blockOfNode, SOCKET_DEFAULTS } from "./convert.ts";
import type { BlockState } from "./convert.ts";
import { starterName } from "./fresh-names.ts";
import { BLOCK_SPECS, SETTING_OPTIONS } from "./specs.ts";
import type { BlockSpec, Member } from "./spec-types.ts";

/** The kinds the toolbox does not offer, since the document draws their hats: the model, and the setup of each tier that has one, which a code view adds. */
const SINGLETONS: ReadonlySet<BlockKind> = new Set(["model", "setup"]);

/**
 * The value one member of a new block starts with.
 * @param kind - The block's kind.
 * @param type - The block's type.
 * @param key - The member.
 * @param member - How the block shows it.
 * @returns The value, or undefined for a member the block starts without.
 */
function startOf(kind: BlockKind, type: string, key: string, member: Member): unknown {
  switch (member.m) {
    case "value": {
      return member.optional === true
        ? undefined
        : (member.fresh ?? SOCKET_DEFAULTS[member.socket]);
    }
    case "values": {
      return Array.from(
        { length: member.start },
        () => member.fresh ?? SOCKET_DEFAULTS[member.socket],
      );
    }
    case "body":
    case "stack":
    case "fieldValues":
    case "ledgers": {
      return [];
    }
    case "bodies": {
      return [{ angle: 0, au: 0, kind: "star", name: "Star", speed: 0 }];
    }
    case "clauses": {
      return [{ body: [], when: SOCKET_DEFAULTS.condition }];
    }
    case "setting": {
      return SETTING_OPTIONS[member.shadow][0]?.[1];
    }
    case "name": {
      return member.of !== undefined && member.optional === true
        ? undefined
        : (starterName(kind, type, member.of) ?? key);
    }
    case "text": {
      return member.optional === true ? undefined : key;
    }
    case "number": {
      return member.optional === true ? undefined : (member.fresh ?? 1);
    }
    case "option": {
      return member.optional === true ? undefined : member.options[0]?.[1];
    }
    case "flag": {
      return false;
    }
    case "mark": {
      return undefined;
    }
    case "agentColour": {
      return { by: "class", class: 0 };
    }
    case "agentHeading": {
      return [];
    }
    case "agentSize":
    case "fieldRef":
    case "fieldReporters": {
      return undefined;
    }
    case "choiceValue": {
      return 1;
    }
    case "choiceValues": {
      return [1, 2];
    }
    case "routineParams": {
      return [];
    }
    case "routineResult": {
      return "number";
    }
    case "range": {
      return "auto";
    }
    case "const": {
      return member.value;
    }
  }

  return undefined;
}

/**
 * The node a block of a spec stands for when it is new: every socket its shadow, every name one of its own kind, every list its usual length.
 * @param kind - The node's kind.
 * @param spec - The form of the kind.
 * @returns The node.
 */
export function templateNode(kind: BlockKind, spec: BlockSpec): unknown {
  if (kind === "number") {
    return 0;
  }
  const members = Object.fromEntries(
    Object.entries(spec.members).flatMap(([key, member]) => {
      const value = startOf(kind, spec.type, key, member);

      return value === undefined ? [] : [[key, value]];
    }),
  );

  return BLOCK_KINDS.find((entry) => entry.kind === kind)?.form === "declaration"
    ? members
    : { ...members, k: kind };
}

/** A block offered in the toolbox. */
export type ToolboxBlock = BlockState & { readonly kind: "block" };

/** The kinds offered straight after another that a reader looks for them beside, wherever their own row of the design's block table is: a constant is worked out from the parameters, and is read as one is. */
const OFFERED_AFTER: Partial<Readonly<Record<BlockKind, BlockKind>>> = {
  const: "param",
  constant: "parameter",
};

/**
 * The kinds in the order the toolbox offers them: the declarations in the order of the design's block table, since the schema's declarations are keyed in alphabetical order, which would lead a category with whichever kind sorts first (the coupling of tiers before a single-tier model's field), then the statements and expressions in the schema's own order, with those of {@link OFFERED_AFTER} moved to their place.
 */
const OFFERED_KINDS = [
  ...BLOCK_KINDS.filter(({ form }) => form === "declaration").toSorted(
    (left, right) => BLOCK_CATALOGUE[left.kind].row - BLOCK_CATALOGUE[right.kind].row,
  ),
  ...BLOCK_KINDS.filter(({ form }) => form !== "declaration"),
]
  .map(({ kind }) => kind)
  .filter((kind) => OFFERED_AFTER[kind] === undefined)
  .flatMap((kind) => [
    kind,
    ...BLOCK_KINDS.map((entry) => entry.kind).filter((entry) => OFFERED_AFTER[entry] === kind),
  ]);

/**
 * The blocks of each category, every form of every kind but the model and the setup, whose hats are always there.
 * @returns The blocks by category: in the order of {@link OFFERED_KINDS}.
 */
export function toolboxBlocks(): ReadonlyMap<BlockCategory, readonly ToolboxBlock[]> {
  const byCategory = new Map<BlockCategory, ToolboxBlock[]>();
  for (const kind of OFFERED_KINDS) {
    if (!SINGLETONS.has(kind)) {
      const { category } = BLOCK_CATALOGUE[kind];
      const blocks = byCategory.get(category) ?? [];
      for (const spec of BLOCK_SPECS[kind]) {
        blocks.push({ ...blockOfNode(kind, templateNode(kind, spec)), kind: "block" });
      }
      byCategory.set(category, blocks);
    }
  }

  return byCategory;
}

/**
 * The toolbox of the block language: a category per category of the catalogue, in the design's order, each coloured as its blocks are.
 * @returns The toolbox.
 */
export function documentToolbox(): Blockly.utils.toolbox.ToolboxInfo {
  const blocks = toolboxBlocks();

  return {
    contents: CATEGORY_ORDER.map((category) => ({
      categorystyle: categoryStyle(category),
      colour: undefined,
      contents: [...(blocks.get(category) ?? [])],
      cssconfig: undefined,
      hidden: undefined,
      id: undefined,
      kind: "category",
      name: CATEGORY_LABELS[category],
    })),
    kind: "categoryToolbox",
  };
}
