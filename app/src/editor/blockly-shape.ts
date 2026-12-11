import { blockTypeOf, commentsOf, firstToken } from "@mearman/motes/blocks";
import type {
  Block,
  Language,
  ListForm,
  Placement,
  Slot,
  TokenDisplay,
  TokenSlot,
} from "@mearman/motes/blocks";

/**
 * How a block connects: the program's root, a statement in a stack, or a value with an output.
 */
export type BlockRole = "root" | "statement" | "value";

/** A token as the block editor keeps it: `leading` is `null` for a token made in the block view. */
export interface TokenShape {
  readonly kind: string;
  readonly text: string;
  readonly leading: string | null;
  readonly display: TokenDisplay;
}

/** A slot as the block editor keeps it, without the blocks it holds, which are the editor's own child blocks. */
export type SlotShape =
  | { readonly type: "list"; readonly form: "inline"; readonly items: readonly TokenShape[] }
  | {
      readonly type: "list";
      readonly form: Exclude<ListForm, "inline">;
      readonly gaps: readonly (readonly TokenShape[])[];
      readonly separator: string | null;
      readonly emptyLeading: string;
      /** How many inputs the list shows for items, one more than it held when drawn. */
      readonly inputs: number;
    }
  | { readonly type: "token"; readonly token: TokenShape }
  | { readonly type: "value" };

/**
 * Everything a block editor's block keeps about the code it stands for besides its fields and child blocks: the block editor stores it as the block's extra state, so it survives undo, copying and the toolbox.
 */
export interface BlockShape {
  readonly kind: string;
  readonly token: boolean;
  readonly role: BlockRole;
  readonly placement: Placement | null;
  readonly trailing: string;
  /** The comment text the block was drawn with, so an edit of the comment can be told from none. */
  readonly comment: string;
  readonly slots: readonly SlotShape[];
}

/**
 * A block in the block editor's JSON form: the type, the extra state, the values of the named fields, the blocks in its inputs and the next block of its stack.
 */
export interface BlockState {
  readonly type: string;
  readonly id: string;
  readonly extraState: BlockShape;
  readonly fields: Readonly<Record<string, string>>;
  readonly inputs: Readonly<Record<string, { readonly block: BlockState }>>;
  readonly next?: { readonly block: BlockState };
  readonly icons?: { readonly comment: { readonly text: string; readonly pinned: boolean } };
  readonly deletable?: boolean;
  readonly x?: number;
  readonly y?: number;
}

/** Where each block of a drawn program starts and ends in the source, by block id. */
export type SpanMap = ReadonlyMap<string, readonly [number, number]>;

function tokenShape(slot: TokenSlot): TokenShape {
  return { display: slot.display, kind: slot.kind, leading: slot.leading ?? null, text: slot.text };
}

/**
 * Turns a kept token back into a token of the block model.
 * @param shape - The kept token.
 * @param text - Its text now, which an edit of its field may have changed.
 * @returns The token slot.
 */
export function tokenSlotOf(shape: TokenShape, text = shape.text): TokenSlot {
  return {
    display: shape.display,
    kind: shape.kind,
    leading: shape.leading ?? undefined,
    text,
    type: "token",
  };
}

/**
 * The name of a field or an input of a block, by slot and item position.
 * @param prefix - `T` token field, `V` value input, `S` statement input, `L` list item input, `D` a row of fields with no input.
 * @param slot - The slot's position.
 * @param item - The item's position in a list, if any.
 * @returns The name.
 */
export function partName(prefix: "D" | "L" | "S" | "T" | "V", slot: number, item?: number): string {
  return item === undefined
    ? `${prefix}${String(slot)}`
    : `${prefix}${String(slot)}_${String(item)}`;
}

/** The comment a block shows: the comments before it and the comment that ends its line. */
function shownComment(block: Block, role: BlockRole): string {
  if (role !== "statement") {
    return "";
  }

  return [commentsOf(firstToken(block)?.leading), commentsOf(block.trailing)]
    .filter((part) => part !== "")
    .join("\n");
}

function shapeOfSlot(slot: Slot): SlotShape {
  if (slot.type === "token") {
    return { token: tokenShape(slot), type: "token" };
  }
  if (slot.type === "value") {
    return { type: "value" };
  }
  if (slot.form === "inline") {
    return {
      form: "inline",
      items: slot.items.flatMap((item) =>
        item.slots.flatMap((part) => (part.type === "token" ? [tokenShape(part)] : [])),
      ),
      type: "list",
    };
  }

  return {
    emptyLeading: slot.emptyLeading,
    form: slot.form,
    gaps: slot.gaps.map((gap) => gap.map(tokenShape)),
    inputs: slot.form === "separated" ? slot.items.length + 1 : 0,
    separator: slot.separator ?? null,
    type: "list",
  };
}

/**
 * The shape the block editor keeps for a block.
 * @param block - The block.
 * @param role - How it connects.
 * @returns The shape.
 */
export function shapeOf(block: Block, role: BlockRole): BlockShape {
  return {
    comment: shownComment(block, role),
    kind: block.kind,
    placement: block.placement ?? null,
    role,
    slots: block.slots.map(shapeOfSlot),
    token: block.token,
    trailing: block.trailing,
  };
}

/** A named field value or a child block of a block's JSON. */
type StatePart =
  | { readonly type: "field"; readonly name: string; readonly text: string }
  | { readonly type: "input"; readonly name: string; readonly block: BlockState };

/** Builds the JSON of blocks, numbering them in source order and recording where each starts and ends. */
class StateWriter {
  public readonly spans = new Map<string, readonly [number, number]>();

  private count = 0;

  private offset = 0;

  private readonly language: Language;

  /**
   * Starts writing the blocks of a language.
   * @param language - The language, which names the block types.
   */
  public constructor(language: Language) {
    this.language = language;
  }

  /**
   * Writes a block and the blocks it holds.
   * @param block - The block.
   * @param role - How it connects.
   * @returns Its JSON.
   */
  public write(block: Block, role: BlockRole): BlockState {
    const id = `b${String(this.count)}`;
    this.count += 1;
    const start = this.offset;
    const parts = block.slots.flatMap((slot, index) => this.writeSlot(slot, index));
    this.spans.set(id, [start, this.offset]);
    const shape = shapeOf(block, role);

    return {
      extraState: shape,
      fields: Object.fromEntries(
        parts.flatMap((part) => (part.type === "field" ? [[part.name, part.text]] : [])),
      ),
      id,
      inputs: Object.fromEntries(
        parts.flatMap((part) =>
          part.type === "input" ? [[part.name, { block: part.block }]] : [],
        ),
      ),
      type: blockTypeOf(this.language, block.kind),
      ...(shape.comment === ""
        ? {}
        : { icons: { comment: { pinned: false, text: shape.comment } } }),
    };
  }

  private advance(token: TokenSlot): void {
    this.offset += (token.leading ?? "").length + token.text.length;
  }

  private writeSlot(slot: Slot, index: number): readonly StatePart[] {
    if (slot.type === "token") {
      this.advance(slot);

      return slot.display === "field"
        ? [{ name: partName("T", index), text: slot.text, type: "field" }]
        : [];
    }
    if (slot.type === "value") {
      return slot.block === undefined
        ? []
        : [{ block: this.write(slot.block, "value"), name: partName("V", index), type: "input" }];
    }
    if (slot.form === "inline") {
      return slot.items.flatMap((item, position): readonly StatePart[] => {
        const token = item.slots[0];
        if (token?.type !== "token") {
          return [];
        }
        this.advance(token);

        return [{ name: partName("T", index, position), text: token.text, type: "field" }];
      });
    }
    if (slot.form === "statements") {
      const stack = this.writeStack(slot.items, slot.gaps);

      return stack === undefined
        ? []
        : [{ block: stack, name: partName("S", index), type: "input" }];
    }
    const parts = slot.items.map((item, position): StatePart => {
      for (const token of slot.gaps[position] ?? []) {
        this.advance(token);
      }

      return {
        block: this.write(item, "value"),
        name: partName("L", index, position),
        type: "input",
      };
    });
    for (const token of slot.gaps[slot.items.length] ?? []) {
      this.advance(token);
    }

    return parts;
  }

  private writeStack(
    items: readonly Block[],
    gaps: readonly (readonly TokenSlot[])[],
  ): BlockState | undefined {
    const states = items.map((item, position) => {
      for (const token of gaps[position] ?? []) {
        this.advance(token);
      }

      return this.write(item, "statement");
    });

    return states.reduceRight<BlockState | undefined>(
      (next, state) => (next === undefined ? state : { ...state, next: { block: next } }),
      undefined,
    );
  }
}

/**
 * The JSON the block editor loads for a program, and where each block lies in the source.
 * @param language - The program's language.
 * @param root - The program's root block.
 * @returns The root block's JSON, fixed in place, and the span of every block.
 */
export function workspaceStateOf(
  language: Language,
  root: Block,
): {
  readonly state: BlockState;
  readonly spans: SpanMap;
} {
  const writer = new StateWriter(language);
  const state = { ...writer.write(root, "root"), deletable: false, x: 0, y: 0 };

  return { spans: writer.spans, state };
}

/**
 * The JSON of a block offered in the toolbox: no id, so each drop makes a new block.
 * @param language - The block's language.
 * @param block - A fresh block.
 * @param role - How it connects.
 * @returns The JSON.
 */
export function toolboxStateOf(
  language: Language,
  block: Block,
  role: BlockRole,
): Omit<BlockState, "id"> {
  const { extraState, fields, icons, inputs, type } = new StateWriter(language).write(block, role);

  return { extraState, fields, inputs, type, ...(icons === undefined ? {} : { icons }) };
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const DISPLAYS = new Set<unknown>(["field", "hidden", "label"]);
const ROLES = new Set<unknown>(["root", "statement", "value"]);

function isDisplay(value: unknown): value is TokenDisplay {
  return DISPLAYS.has(value);
}

function isRole(value: unknown): value is BlockRole {
  return ROLES.has(value);
}

function readToken(value: unknown): TokenShape {
  if (
    !isObject(value) ||
    !isString(value.kind) ||
    !isString(value.text) ||
    !isDisplay(value.display)
  ) {
    throw new TypeError("a kept token needs a kind, a text and a display");
  }
  const { leading } = value;
  if (leading !== null && !isString(leading)) {
    throw new TypeError("a kept token's trivia is text or null");
  }

  return { display: value.display, kind: value.kind, leading, text: value.text };
}

function readTokens(value: unknown): readonly TokenShape[] {
  if (!Array.isArray(value)) {
    throw new TypeError("a kept list of tokens is an array");
  }

  return value.map(readToken);
}

function readSlot(value: unknown): SlotShape {
  if (!isObject(value)) {
    throw new TypeError("a kept slot is an object");
  }
  if (value.type === "value") {
    return { type: "value" };
  }
  if (value.type === "token") {
    return { token: readToken(value.token), type: "token" };
  }
  if (value.type !== "list") {
    throw new TypeError("a kept slot is a token, a value or a list");
  }
  if (value.form === "inline") {
    return { form: "inline", items: readTokens(value.items), type: "list" };
  }
  const { emptyLeading, form, gaps, inputs, separator } = value;
  if (
    (form !== "separated" && form !== "statements") ||
    !isString(emptyLeading) ||
    typeof inputs !== "number" ||
    !Array.isArray(gaps) ||
    (separator !== null && !isString(separator))
  ) {
    throw new TypeError("a kept list needs its form, separators and inputs");
  }

  return { emptyLeading, form, gaps: gaps.map(readTokens), inputs, separator, type: "list" };
}

function readPlacement(value: unknown): Placement | null {
  if (value === null) {
    return null;
  }
  if (!isObject(value) || typeof value.index !== "number" || !isString(value.indent)) {
    throw new TypeError("a kept placement needs an index and an indentation");
  }

  return { indent: value.indent, index: value.index };
}

/**
 * Reads a block's kept shape back from the block editor, which hands extra state over untyped.
 * @param value - The extra state.
 * @returns The shape.
 * @throws TypeError when the value is not a shape this editor wrote.
 */
export function readShape(value: unknown): BlockShape {
  if (
    !isObject(value) ||
    !isString(value.kind) ||
    typeof value.token !== "boolean" ||
    !isRole(value.role) ||
    !isString(value.trailing) ||
    !isString(value.comment) ||
    !Array.isArray(value.slots)
  ) {
    throw new TypeError("not the shape of a motes block");
  }

  return {
    comment: value.comment,
    kind: value.kind,
    placement: readPlacement(value.placement),
    role: value.role,
    slots: value.slots.map(readSlot),
    token: value.token,
    trailing: value.trailing,
  };
}

function fieldText(fields: unknown, name: string, fallback: string): string {
  const value = isObject(fields) ? fields[name] : undefined;

  return isString(value) ? value : fallback;
}

function childState(holder: unknown, name: string): unknown {
  const connection = isObject(holder) ? holder[name] : undefined;

  return isObject(connection) ? connection.block : undefined;
}

function commentText(icons: unknown): string | undefined {
  const comment = isObject(icons) ? icons.comment : undefined;
  const text = isObject(comment) ? comment.text : undefined;

  return isString(text) ? text : undefined;
}

/** The blocks of a statement stack, following each block's next block. */
function stackOf(first: unknown): readonly Block[] {
  const items: Block[] = [];
  let current = first;
  while (current !== undefined) {
    items.push(blockFromState(current));
    current = isObject(current) ? childState(current, "next") : undefined;
  }

  return items;
}

function itemsOf(inputs: unknown, slot: number, count: number): readonly Block[] {
  return Array.from({ length: count }, (_, item) => childState(inputs, partName("L", slot, item)))
    .filter((state) => state !== undefined)
    .map(blockFromState);
}

function slotFromShape(
  shape: SlotShape,
  index: number,
  state: Readonly<Record<string, unknown>>,
): Slot {
  if (shape.type === "token") {
    const text =
      shape.token.display === "field"
        ? fieldText(state.fields, partName("T", index), shape.token.text)
        : shape.token.text;

    return tokenSlotOf(shape.token, text);
  }
  if (shape.type === "value") {
    const child = childState(state.inputs, partName("V", index));

    return { block: child === undefined ? undefined : blockFromState(child), type: "value" };
  }
  if (shape.form === "inline") {
    const items = shape.items.map((token, position) => ({
      comment: undefined,
      kind: token.kind,
      placement: { indent: "", index: position },
      slots: [
        tokenSlotOf(token, fieldText(state.fields, partName("T", index, position), token.text)),
      ],
      token: true,
      trailing: "",
    }));

    return {
      emptyLeading: "",
      form: "inline",
      gaps: [],
      items,
      separator: undefined,
      type: "list",
    };
  }
  const items =
    shape.form === "statements"
      ? stackOf(childState(state.inputs, partName("S", index)))
      : itemsOf(state.inputs, index, shape.inputs);

  return {
    emptyLeading: shape.emptyLeading,
    form: shape.form,
    gaps: shape.gaps.map((gap) => gap.map((token) => tokenSlotOf(token))),
    items,
    separator: shape.separator ?? undefined,
    type: "list",
  };
}

/**
 * Reads a block of the block model back from the block editor's JSON of it, with every edit made in the editor: changed fields, blocks moved between inputs and stacks, new blocks from the toolbox, and changed comments.
 * @param state - The JSON of a block, as the block editor saves it.
 * @returns The block.
 * @throws TypeError when the JSON is not a block this editor drew.
 */
export function blockFromState(state: unknown): Block {
  if (!isObject(state)) {
    throw new TypeError("a block's JSON is an object");
  }
  const shape = readShape(state.extraState);
  const comment = commentText(state.icons) ?? "";

  return {
    comment: comment === shape.comment ? undefined : comment,
    kind: shape.kind,
    placement: shape.placement ?? undefined,
    slots: shape.slots.map((slot, index) => slotFromShape(slot, index, state)),
    token: shape.token,
    trailing: shape.trailing,
  };
}
