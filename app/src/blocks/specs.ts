import type { BlockKind } from "@mearman/motes/document";
import { DECLARATION_SPECS } from "./specs-declarations.ts";
import { EXPRESSION_SPECS } from "./specs-expressions.ts";
import { STATEMENT_SPECS } from "./specs-statements.ts";
import type { BlockSpec, Options, SettingShadow } from "./spec-types.ts";

/**
 * The block types of every node kind of the document, from the schema's own kinds: the type of the table is a mapped type over them, so a kind the schema gains without a block fails to compile, and the unit test over `BLOCK_KINDS` fails at run time for a list it reads.
 */
export const BLOCK_SPECS: Readonly<Record<BlockKind, readonly BlockSpec[]>> = {
  ...DECLARATION_SPECS,
  ...EXPRESSION_SPECS,
  ...STATEMENT_SPECS,
};

/** The setting each shadow offers in a setting slot. */
export const SETTING_OPTIONS: Readonly<Record<SettingShadow, Options>> = {
  edge: [
    ["wrapped", "torus"],
    ["closed", "bounded"],
  ],
  neighbourhood: [
    ["eight", "moore"],
    ["four", "von-neumann"],
  ],
};

/** Each block type, with the kind it stands for. */
export interface TypedSpec {
  readonly kind: BlockKind;
  readonly spec: BlockSpec;
}

/** Every block type of the language by its Blockly type. */
export const SPECS_BY_TYPE: ReadonlyMap<string, TypedSpec> = new Map(
  Object.entries(BLOCK_SPECS).flatMap(([kind, specs]) =>
    specs.map((spec): [string, TypedSpec] => [spec.type, { kind: blockKind(kind), spec }]),
  ),
);

function isBlockKind(kind: string): kind is BlockKind {
  return Object.hasOwn(BLOCK_SPECS, kind);
}

function blockKind(kind: string): BlockKind {
  if (!isBlockKind(kind)) {
    throw new Error(`${kind} is not a kind of block`);
  }

  return kind;
}

/** A piece of a block's text: words, or the member a placeholder shows. */
export type MessagePart = { readonly text: string } | { readonly member: string };

const PLACEHOLDER = /%(?<member>[a-z]+)/giu;

/**
 * The pieces of a block's text in order.
 * @param message - The text, with `%member` placeholders.
 * @returns The words between the placeholders, trimmed and without empty pieces, and the members.
 */
export function messageParts(message: string): readonly MessagePart[] {
  const parts: MessagePart[] = [];
  let last = 0;
  for (const match of message.matchAll(PLACEHOLDER)) {
    const words = message.slice(last, match.index).trim();
    if (words !== "") {
      parts.push({ text: words });
    }
    const member = match.groups?.member;
    if (member !== undefined) {
      parts.push({ member });
    }
    last = match.index + match[0].length;
  }
  const rest = message.slice(last).trim();
  if (rest !== "") {
    parts.push({ text: rest });
  }

  return parts;
}
