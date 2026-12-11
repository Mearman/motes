import type { BranchNode, CstNode, TokenNode } from "./cst.ts";
import { commentTrivia, indentAfter, indentUnitOf, shiftIndent } from "./format.ts";
import type { TokenContext } from "./format.ts";
import { layoutIn } from "./language.ts";
import type { Language } from "./language.ts";

/**
 * How a token is shown on its block: an editable field, a fixed label, or not at all because the block's shape already says it (the braces around a statement input, the semicolon that ends a statement). Every token is kept whatever its display, so printing is exact.
 */
export type TokenDisplay = "field" | "hidden" | "label";

/**
 * A token of the source as a part of a block.
 */
export interface TokenSlot {
  readonly type: "token";
  /** The `ts.SyntaxKind` name. */
  readonly kind: string;
  /** The token's text. */
  readonly text: string;
  /** The whitespace and comments before it, verbatim, or `undefined` for a token made in the block view, which the canonical printer spaces. */
  readonly leading: string | undefined;
  readonly display: TokenDisplay;
}

/**
 * A place for one block: an expression, a type or a clause.
 */
export interface ValueSlot {
  readonly type: "value";
  /** The block in the place, `undefined` when the user has taken it out. */
  readonly block: Block | undefined;
}

/**
 * How a list of the syntax tree is drawn: a statement input (statements, class and interface members, switch clauses), a row of value inputs with separators between them (arguments, parameters, elements, union members), or a row of fields (modifiers such as `export async`).
 */
export type ListForm = "inline" | "separated" | "statements";

/**
 * A list of the syntax tree.
 */
export interface ListSlot {
  readonly type: "list";
  readonly form: ListForm;
  /** The items in order. A token item is a block whose `token` flag is set. */
  readonly items: readonly Block[];
  /** The separator tokens around the items: entry `k` comes before item `k`, and the last entry after the last item. One longer than the parsed items, and empty for a list that was empty. */
  readonly gaps: readonly (readonly TokenSlot[])[];
  /** The kind of separator put between items added in the block view, `undefined` when the list has none. */
  readonly separator: string | undefined;
  /** The leading trivia of the zero-width token that stands for the list when it is empty. */
  readonly emptyLeading: string;
}

/**
 * A part of a block.
 */
export type Slot = ListSlot | TokenSlot | ValueSlot;

/**
 * Where a block stood when it was parsed, so printing can tell a moved block from one left alone.
 */
export interface Placement {
  /** Its position in its list. */
  readonly index: number;
  /** The indentation its list gave it: for a statement, the indentation of its depth; for any other item, that of the line the list's owner started on. */
  readonly indent: string;
}

/**
 * A block: one branch of the syntax tree, or one token standing in a place for an expression or in a list.
 */
export interface Block {
  /** The `ts.SyntaxKind` name, which names the block's type. */
  readonly kind: string;
  /** Whether the block is a single token (its only slot is that token) rather than a branch. */
  readonly token: boolean;
  readonly slots: readonly Slot[];
  /** Where the block was parsed, `undefined` for a block made in the block view. */
  readonly placement: Placement | undefined;
  /** Comment text set in the block view, which replaces the comments before the block; `undefined` keeps the trivia as parsed. */
  readonly comment: string | undefined;
  /** For a statement, the comment that ends its last line (` // like this`), which moves with it; `""` when there is none. */
  readonly trailing: string;
}

/**
 * A program as blocks.
 */
export interface BlockModel {
  /** The `SourceFile` block. */
  readonly root: Block;
  /** The indentation of one level, learnt from the source, used to indent new and moved code. */
  readonly indentUnit: string;
}

function isOperandToken(language: Language, kind: string): boolean {
  return (
    language.syntax.operandKinds.has(kind) ||
    language.syntax.editableCategories.has(language.categoryOf(kind))
  );
}

/**
 * Whether a token child of a branch takes the place of an operand, so the block view gives it a value input another expression can replace.
 * @param language - The language of the tree.
 * @param parent - The kind of the branch.
 * @param token - The token.
 * @param previous - The kind of the sibling before it, if any.
 * @returns Whether the token becomes a block in a value input.
 */
function isOperandPlace(
  language: Language,
  parent: string,
  token: TokenNode,
  previous: string | undefined,
): boolean {
  const { syntax } = language;
  if (!isOperandToken(language, token.kind) || syntax.namingOwners.has(parent)) {
    return false;
  }
  if (previous !== undefined && syntax.memberAccess.has(previous)) {
    return false;
  }
  const category = language.categoryOf(parent);
  if (category === "expression" || category === "statement") {
    return true;
  }

  return (
    category === "declaration" && previous !== undefined && syntax.valueIntroducers.has(previous)
  );
}

/**
 * How a token is shown on its block.
 * @param language - The language of the tree.
 * @param parent - The kind of the branch it belongs to.
 * @param token - The token.
 * @param besideStatements - Whether it opens or closes a statement input.
 * @returns Its display.
 */
function displayOf(
  language: Language,
  parent: string,
  token: TokenNode,
  besideStatements: boolean,
): TokenDisplay {
  const { syntax } = language;
  const hidden = layoutIn(language, parent)?.hide.includes(token.kind) ?? false;
  if (hidden || syntax.invisibleTokens.has(token.kind)) {
    return "hidden";
  }
  if (syntax.statementTerminators.has(token.kind) && language.categoryOf(parent) === "statement") {
    return "hidden";
  }
  if (besideStatements && syntax.statementBrackets.has(token.kind)) {
    return "hidden";
  }
  if (token.text.includes("\n")) {
    return "label";
  }
  const category = language.categoryOf(token.kind);
  const named = syntax.operandKinds.has(token.kind) && category !== "keyword";
  const operator = syntax.operatorOwners.has(parent) && category === "punctuation";

  return named || operator || syntax.editableCategories.has(category) ? "field" : "label";
}

/**
 * Classifies a list child of a branch.
 * @param language - The language of the tree.
 * @param parent - The kind of the branch.
 * @param list - The list, a branch, or a zero-width token when it is empty.
 * @param previous - The kind of the sibling before it, if any.
 * @returns How the list is drawn.
 */
function formOf(
  language: Language,
  parent: string,
  list: CstNode,
  previous: string | undefined,
): ListForm {
  const { syntax } = language;
  const opensStatements =
    syntax.statementOwners.has(parent) &&
    (parent === syntax.fileKind ||
      (previous !== undefined && syntax.statementOpeners.has(previous)));
  const children = list.type === "branch" ? list.children : [];
  if (opensStatements && children.every((child) => child.type === "branch")) {
    return "statements";
  }
  if (previous !== undefined && syntax.listOpeners.has(previous)) {
    return "separated";
  }
  if (
    children.length > 0 &&
    children.every((child) => child.type === "token" && !isSeparator(language, child.kind))
  ) {
    return "inline";
  }

  return "separated";
}

function isSeparator(language: Language, kind: string): boolean {
  return language.categoryOf(kind) === "punctuation";
}

function mostCommon(kinds: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  let best: string | undefined;
  for (const kind of kinds) {
    const count = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, count);
    if (best === undefined || count > (counts.get(best) ?? 0)) {
      best = kind;
    }
  }

  return best;
}

/** Trivia that starts with a blank line. */
const BLANK_LINE = /^[\t ]*\n[\t ]*\n/;

/**
 * Splits the comment that ends a line off the front of the trivia that follows it.
 * @param sameLine - Matches a comment on the same line as the code before it.
 * @param leading - Trivia before a token.
 * @returns The comment on the previous line's end, `""` when there is none, and the rest.
 */
function splitTrailing(
  sameLine: Readonly<RegExp>,
  leading: string | undefined,
): readonly [string, string | undefined] {
  const match = leading === undefined ? null : sameLine.exec(leading);
  if (match === null || leading === undefined) {
    return ["", leading];
  }

  return [match[0], leading.slice(match[0].length)];
}

/**
 * Moves the comment that ends each statement's last line from the trivia of the next statement onto the statement itself, so the comment travels with the code it remarks on.
 * @param sameLine - Matches a comment on the same line as the code before it.
 * @param items - The statements of a list, in order.
 * @returns The statements with their trailing comments.
 */
function withTrailingComments(sameLine: Readonly<RegExp>, items: readonly Block[]): Block[] {
  return items.map((item, index) => {
    const next = items[index + 1];
    const [trailing] = splitTrailing(
      sameLine,
      next === undefined ? undefined : firstToken(next)?.leading,
    );
    const own =
      index === 0 ? item : withLeading(item, splitTrailing(sameLine, firstToken(item)?.leading)[1]);

    return { ...own, trailing };
  });
}

/**
 * Gives the last statement of each statement list the comment that ends its line, taken from the trivia of the token that closes the list.
 * @param sameLine - Matches a comment on the same line as the code before it.
 * @param slots - A block's slots.
 * @returns The slots with the closing tokens' trivia split.
 */
function closeStatementLists(sameLine: Readonly<RegExp>, slots: readonly Slot[]): Slot[] {
  const result = [...slots];
  slots.forEach((slot, index) => {
    const next = slots[index + 1];
    const last = slot.type === "list" && slot.form === "statements" ? slot.items.at(-1) : undefined;
    if (slot.type !== "list" || last === undefined || next?.type !== "token") {
      return;
    }
    const [trailing, rest] = splitTrailing(sameLine, next.leading);
    if (trailing !== "") {
      result[index] = { ...slot, items: [...slot.items.slice(0, -1), { ...last, trailing }] };
      result[index + 1] = { ...next, leading: rest };
    }
  });

  return result;
}

/** A walk over a syntax tree that builds its blocks, tracking the indentation of the line being read. */
class Reader {
  private indent = "";

  private readonly language: Language;

  private readonly unit: string;

  /**
   * Starts a walk.
   * @param language - The language of the tree.
   * @param unit - The indentation of one level.
   */
  public constructor(language: Language, unit: string) {
    this.language = language;
    this.unit = unit;
  }

  private read(token: TokenNode): void {
    this.indent = indentAfter(this.indent, token.leading + token.text);
  }

  private tokenSlot(token: TokenNode, display: TokenDisplay): TokenSlot {
    this.read(token);

    return { display, kind: token.kind, leading: token.leading, text: token.text, type: "token" };
  }

  private tokenBlock(token: TokenNode, placement: Placement | undefined): Block {
    return {
      comment: undefined,
      kind: token.kind,
      placement,
      trailing: "",
      slots: [
        this.tokenSlot(
          token,
          displayOf(this.language, this.language.syntax.listKind, token, false),
        ),
      ],
      token: true,
    };
  }

  private listSlot(form: ListForm, list: CstNode, flat: boolean, opener: boolean): ListSlot {
    if (list.type === "token") {
      this.read(list);

      return {
        emptyLeading: list.leading,
        form,
        gaps: [],
        items: [],
        separator:
          opener && form === "separated" ? this.language.syntax.defaultSeparator : undefined,
        type: "list",
      };
    }
    const indent = itemIndentOf(form, flat, this.indent, this.unit);
    const items: Block[] = [];
    const gaps: TokenSlot[][] = [[]];
    const separators: string[] = [];
    for (const child of list.children) {
      const placement = { indent, index: items.length };
      if (child.type === "token" && form !== "inline" && isSeparator(this.language, child.kind)) {
        separators.push(child.kind);
        gaps.at(-1)?.push(this.tokenSlot(child, "label"));
      } else {
        items.push(
          child.type === "token"
            ? this.tokenBlock(child, placement)
            : this.branchBlock(child, placement),
        );
        gaps.push([]);
      }
    }

    const separator =
      mostCommon(separators) ??
      (opener && form === "separated" ? this.language.syntax.defaultSeparator : undefined);

    return {
      emptyLeading: "",
      form,
      gaps,
      items:
        form === "statements"
          ? withTrailingComments(this.language.canonicalPrinter.comments.sameLine, items)
          : items,
      separator,
      type: "list",
    };
  }

  /**
   * Builds the block of a branch and of everything under it.
   * @param node - The branch.
   * @param placement - Where it stands in its list, if it is a list item.
   * @returns The block.
   */
  public branchBlock(node: BranchNode, placement: Placement | undefined): Block {
    const { syntax } = this.language;
    const slots: Slot[] = [];
    let previous: string | undefined;
    const lists = node.children.map((child, index) => {
      const before = index === 0 ? undefined : node.children[index - 1]?.kind;

      return child.kind === syntax.listKind
        ? formOf(this.language, node.kind, child, before)
        : undefined;
    });
    node.children.forEach((child, index) => {
      if (child.kind === syntax.listKind) {
        const opener = previous !== undefined && syntax.listOpeners.has(previous);
        slots.push(
          this.listSlot(lists[index] ?? "separated", child, node.kind === syntax.fileKind, opener),
        );
      } else if (child.type === "branch") {
        slots.push({ block: this.branchBlock(child, undefined), type: "value" });
      } else if (isOperandPlace(this.language, node.kind, child, previous)) {
        slots.push({ block: this.tokenBlock(child, undefined), type: "value" });
      } else {
        const besideStatements =
          lists[index + 1] === "statements" || (index > 0 && lists[index - 1] === "statements");
        slots.push(
          this.tokenSlot(child, displayOf(this.language, node.kind, child, besideStatements)),
        );
      }
      previous = child.kind;
    });

    return {
      comment: undefined,
      kind: node.kind,
      placement,
      slots: closeStatementLists(this.language.canonicalPrinter.comments.sameLine, slots),
      token: false,
      trailing: "",
    };
  }
}

/**
 * Turns a concrete syntax tree into blocks: every branch becomes a block, every token a field, a label or a hidden part of its block (or a block of its own where it stands for an expression or a list item), and every list a statement input, a row of inputs, or a row of fields. Whitespace and comments stay with the token they precede.
 * @param language - The language of the tree.
 * @param cst - A tree from the language's parser, rooted at its file branch.
 * @returns The blocks, which {@link fromBlockModel} prints back to the same text.
 * @throws Error when the root is a token rather than a branch.
 */
export function toBlockModel(language: Language, cst: CstNode): BlockModel {
  if (cst.type !== "branch") {
    throw new Error("a block model is built from a branch, the root of a syntax tree");
  }
  const indentUnit = indentUnitOf(printText(cst), language.canonicalPrinter.indentUnit);

  return { indentUnit, root: new Reader(language, indentUnit).branchBlock(cst, undefined) };
}

function printText(node: CstNode): string {
  return node.type === "token" ? node.leading + node.text : node.children.map(printText).join("");
}

/** Where a block is being printed. */
interface PrintPlace {
  /** The kind of the branch the tokens belong to. */
  readonly parent: string;
  /** The columns by which the trivia of a moved block is shifted. */
  readonly shift: number;
  /** The indentation of the statement the tokens belong to, which a token the canonical printer puts on a new line takes. */
  readonly line: string;
}

function fillOf(unit: string): string {
  return unit.startsWith("\t") ? "\t" : " ";
}

/**
 * The first token slot of a block, the one whose trivia holds the comments before the block.
 * @param block - A block.
 * @returns The slot, or `undefined` when the block holds no token.
 */
export function firstToken(block: Block): TokenSlot | undefined {
  for (const slot of block.slots) {
    const found = firstTokenOfSlot(slot);
    if (found !== undefined) {
      return found;
    }
  }

  return undefined;
}

function firstTokenOfSlot(slot: Slot): TokenSlot | undefined {
  if (slot.type === "token") {
    return slot;
  }
  if (slot.type === "value") {
    return slot.block === undefined ? undefined : firstToken(slot.block);
  }
  const gap = slot.gaps[0]?.[0];
  if (gap !== undefined) {
    return gap;
  }
  const item = slot.items[0];

  return item === undefined ? undefined : firstToken(item);
}

/**
 * Replaces the trivia before a block's first token.
 * @param block - A block.
 * @param leading - The new trivia, `undefined` to let the canonical printer space it.
 * @returns The block with its first token's trivia replaced, the same block when it holds no token.
 */
export function withLeading(block: Block, leading: string | undefined): Block {
  let done = false;
  const replace = (slot: Slot): Slot => {
    if (done) {
      return slot;
    }
    if (slot.type === "token") {
      done = true;

      return { ...slot, leading };
    }
    if (slot.type === "value") {
      if (slot.block === undefined || firstToken(slot.block) === undefined) {
        return slot;
      }
      done = true;

      return { ...slot, block: withLeading(slot.block, leading) };
    }
    const gap = slot.gaps[0];
    if (gap !== undefined && gap.length > 0) {
      done = true;

      return {
        ...slot,
        gaps: [
          gap.map((token, index) => (index === 0 ? { ...token, leading } : token)),
          ...slot.gaps.slice(1),
        ],
      };
    }
    const [first, ...rest] = slot.items;
    if (first === undefined || firstToken(first) === undefined) {
      return slot;
    }
    done = true;

    return { ...slot, items: [withLeading(first, leading), ...rest] };
  };

  return { ...block, slots: block.slots.map(replace) };
}

/** A list being printed: the list, the indentation of the line its owner started on, and whether its statements stand at the margin (the file's own statements). */
interface ListPlace {
  readonly slot: ListSlot;
  readonly owner: string;
  readonly flat: boolean;
}

/** A list as printed. */
interface PrintedList extends ListPlace {
  readonly node: CstNode;
}

function separatorGap(language: Language, kind: string | undefined): readonly TokenSlot[] {
  const text = kind === undefined ? undefined : language.syntax.separatorText.get(kind);
  if (kind === undefined || text === undefined) {
    return [];
  }

  return [{ display: "label", kind, leading: undefined, text, type: "token" }];
}

/**
 * The separators to print before each item and after the last: the parsed ones where they exist, new ones of the list's separator kind between items added in the block view.
 * @param language - The language of the list.
 * @param slot - The list.
 * @returns One entry per item and one after the last.
 */
function gapsFor(language: Language, slot: ListSlot): readonly (readonly TokenSlot[])[] {
  const count = slot.items.length;
  // A list that held no item may still hold separators, as broken code does.
  if (count === 0) {
    return [slot.gaps.flat()];
  }
  const parsed = slot.gaps.length - 1;
  const gaps: (readonly TokenSlot[])[] = [];
  for (let index = 0; index <= count; index++) {
    if (index === 0) {
      gaps.push(slot.gaps[0] ?? []);
    } else if (index === count) {
      gaps.push(parsed > 0 ? (slot.gaps[parsed] ?? []) : []);
    } else if (index < parsed) {
      gaps.push(slot.gaps[index] ?? []);
    } else {
      gaps.push(separatorGap(language, slot.separator));
    }
  }

  return gaps;
}

/** An item ready to print: the block with any trivia it needs where it now stands, and the shift of its lines, `undefined` to keep the enclosing statement's. */
interface PlacedItem {
  readonly block: Block;
  readonly shift: number | undefined;
}

/**
 * The indentation a list gives its items.
 * @param form - How the list is drawn.
 * @param flat - Whether the list is the file's own statements, which stand at the margin.
 * @param owner - The indentation of the line the list's owner started on.
 * @param unit - The indentation of one level.
 * @returns A statement's indentation is one level deeper than its owner's line; any other item keeps its owner's.
 */
function itemIndentOf(form: ListForm, flat: boolean, owner: string, unit: string): string {
  if (form !== "statements") {
    return owner;
  }

  return flat ? "" : owner + unit;
}

function shiftOf(item: Block, indent: string): number {
  return item.placement === undefined ? 0 : indent.length - item.placement.indent.length;
}

/** A walk that rebuilds the syntax tree of a block model, tracking the line being written and the last token, which the canonical printer spaces new tokens from. */
class Printer {
  private indent = "";

  private readonly language: Language;

  /** A statement's trailing comment, written before the next token's trivia. */
  private pending = "";

  private readonly unit: string;

  private previous: TokenContext | undefined;

  /**
   * Starts a walk.
   * @param language - The language of the tree.
   * @param unit - The indentation of one level.
   */
  public constructor(language: Language, unit: string) {
    this.language = language;
    this.unit = unit;
  }

  private emitToken(written: TokenNode, parent: string): TokenNode {
    const token =
      this.pending === "" ? written : { ...written, leading: this.flush(written.leading) };
    this.indent = indentAfter(this.indent, token.leading + token.text);
    if (token.text !== "") {
      this.previous = { kind: token.kind, parent, text: token.text };
    }

    return token;
  }

  /**
   * Puts a pending trailing comment before a token's trivia, breaking the line after a line comment when the trivia does not, so the comment never swallows code.
   * @param leading - The token's trivia.
   * @returns The trivia with the comment before it.
   */
  private flush(leading: string): string {
    const comment = this.pending;
    this.pending = "";
    if (leading.includes("\n") || !comment.includes(this.language.canonicalPrinter.comments.line)) {
      return comment + leading;
    }

    return `${comment}\n${this.indent}${leading.trimStart()}`;
  }

  private printSlotToken(slot: TokenSlot, place: PrintPlace): TokenNode {
    const leading =
      slot.leading === undefined
        ? this.canonicalGap(slot, place)
        : shiftIndent(slot.leading, place.shift, fillOf(this.unit));

    return this.emitToken(
      { kind: slot.kind, leading, text: slot.text, type: "token" },
      place.parent,
    );
  }

  /**
   * The canonical trivia before a token made in the block view: the language's gap, and when the gap breaks the line, the indentation of the token's statement after it.
   * @param slot - The token.
   * @param place - Where it is printed.
   * @returns The trivia.
   */
  private canonicalGap(slot: TokenSlot, place: PrintPlace): string {
    const gap = this.language.canonicalPrinter.spaceBetween(this.previous, {
      kind: slot.kind,
      parent: place.parent,
      text: slot.text,
    });

    return gap.endsWith("\n") ? gap + place.line : gap;
  }

  public printBlock(block: Block, place: PrintPlace): CstNode {
    const inner: PrintPlace = {
      line: place.line,
      parent: block.token ? place.parent : block.kind,
      shift: place.shift,
    };
    if (block.token) {
      const slot = block.slots[0];
      if (slot?.type !== "token") {
        throw new Error(`the token block ${block.kind} holds no token`);
      }

      return this.printSlotToken(slot, inner);
    }
    const children: CstNode[] = [];
    let previous: PrintedList | undefined;
    for (const slot of block.slots) {
      let printed: PrintedList | undefined;
      if (slot.type === "token") {
        children.push(this.printClosingToken(slot, previous, inner));
      } else if (slot.type === "value") {
        if (slot.block !== undefined) {
          children.push(this.printBlock(slot.block, inner));
        }
      } else {
        printed = this.printList(slot, inner);
        children.push(printed.node);
      }
      previous = printed?.slot.form === "statements" ? printed : undefined;
    }

    return { children, kind: block.kind, type: "branch" };
  }

  /**
   * Prints the token after a statement list, which moves to its own line when the list is new or gains its first statement in the block view.
   * @param slot - The token.
   * @param list - The statement list just before it, if any.
   * @param place - Where it is printed.
   * @returns The printed token.
   */
  private printClosingToken(
    slot: TokenSlot,
    list: PrintedList | undefined,
    place: PrintPlace,
  ): TokenNode {
    if (list === undefined || list.slot.items.length === 0) {
      return this.printSlotToken(slot, place);
    }
    const gained = list.slot.gaps.length === 0 && slot.leading?.includes("\n") === false;
    if (slot.leading === undefined || gained) {
      return this.emitToken(
        { kind: slot.kind, leading: `\n${list.owner}`, text: slot.text, type: "token" },
        place.parent,
      );
    }

    return this.printSlotToken(slot, place);
  }

  /**
   * Prepares a list item for printing where it now stands. A separated item moved along its row is spaced canonically; a statement made or commented in the block view starts on its own line at the indentation of its depth, as does a statement that was first in its list and now follows another; a statement moved to another depth has its lines shifted by the change in indentation.
   * @param item - The item.
   * @param index - Its position now.
   * @param list - The list as printed so far.
   * @returns The item to print and its shift.
   */
  private placeItem(item: Block, index: number, list: ListPlace): PlacedItem {
    const leading = firstToken(item)?.leading;
    const indent = itemIndentOf(list.slot.form, list.flat, list.owner, this.unit);
    const shift = shiftOf(item, indent);
    if (list.slot.form !== "statements") {
      const moved = item.placement !== undefined && item.placement.index !== index;

      // Only a statement moves to another depth; any other item keeps the shift of the statement it is in.
      return moved && leading?.includes("\n") === false
        ? { block: withLeading(item, undefined), shift: undefined }
        : { block: item, shift: undefined };
    }
    // The new trivia is written at the final indentation, and printing shifts every token of a moved block, so it is shifted back first.
    const unshift = (trivia: string): string => shiftIndent(trivia, -shift, fillOf(this.unit));
    if (item.comment !== undefined || leading === undefined) {
      const first = this.previous === undefined;
      // A blank line before the block is kept when its comments are rewritten.
      const blank = leading !== undefined && BLANK_LINE.test(leading) ? "\n" : "";
      const trivia =
        blank +
        commentTrivia(item.comment ?? "", indent, first, this.language.canonicalPrinter.comments);

      return {
        block: {
          ...withLeading(item, unshift(trivia)),
          trailing: item.comment === undefined ? item.trailing : "",
        },
        shift,
      };
    }
    if (list.flat && index === 0 && this.previous === undefined && item.placement?.index !== 0) {
      // The file's new first statement starts at its first line.
      return { block: withLeading(item, leading.trimStart()), shift };
    }
    if (item.placement?.index === 0 && index > 0 && !leading.includes("\n")) {
      return { block: withLeading(item, unshift(`\n${indent}${leading.trimStart()}`)), shift };
    }

    return { block: item, shift };
  }

  private printList(slot: ListSlot, place: PrintPlace): PrintedList {
    const list: ListPlace = {
      flat: place.parent === this.language.syntax.fileKind,
      owner: this.indent,
      slot,
    };
    const gaps = gapsFor(this.language, slot);
    const children: CstNode[] = [];
    slot.items.forEach((item, index) => {
      for (const token of gaps[index] ?? []) {
        children.push(this.printSlotToken(token, place));
      }
      const placed = this.placeItem(item, index, list);
      children.push(
        this.printBlock(placed.block, {
          line:
            slot.form === "statements"
              ? itemIndentOf(slot.form, list.flat, list.owner, this.unit)
              : place.line,
          parent: place.parent,
          shift: placed.shift ?? place.shift,
        }),
      );
      this.pending += placed.block.trailing;
    });
    for (const token of gaps[slot.items.length] ?? []) {
      children.push(this.printSlotToken(token, place));
    }
    const node: CstNode =
      children.length === 0
        ? this.emitToken(
            {
              kind: this.language.syntax.listKind,
              leading: slot.emptyLeading,
              text: "",
              type: "token",
            },
            place.parent,
          )
        : { children, kind: this.language.syntax.listKind, type: "branch" };

    return { ...list, node };
  }
}

/**
 * Rebuilds the syntax tree a block model stands for. Parsed tokens keep their trivia, so an unedited model gives back the parsed tree exactly; tokens made in the block view are spaced by the canonical printer, new statements go on their own lines indented by nesting, and a moved statement's lines are re-indented to its new depth.
 * @param language - The language of the blocks.
 * @param model - Blocks from {@link toBlockModel}, possibly edited.
 * @returns The tree, which `printCst` turns into source text.
 */
export function fromBlockModel(language: Language, model: BlockModel): CstNode {
  return new Printer(language, model.indentUnit).printBlock(model.root, {
    line: "",
    parent: model.root.kind,
    shift: 0,
  });
}

function freshSlot(slot: Slot): Slot {
  if (slot.type === "token") {
    return { ...slot, leading: undefined };
  }
  if (slot.type === "value") {
    return slot.block === undefined ? slot : { ...slot, block: freshBlock(slot.block) };
  }

  return {
    ...slot,
    emptyLeading: "",
    gaps: slot.gaps.map((gap) => gap.map((token) => ({ ...token, leading: undefined }))),
    items: slot.items.map(freshBlock),
  };
}

/**
 * A copy of a block as if it had been made in the block view: no trivia and no placement, so the canonical printer spaces and indents it wherever it is put.
 * @param block - A block.
 * @returns The fresh copy.
 */
export function freshBlock(block: Block): Block {
  return {
    ...block,
    comment: undefined,
    placement: undefined,
    slots: block.slots.map(freshSlot),
    trailing: "",
  };
}

function* blocksIn(block: Block): Generator<Block> {
  yield block;
  for (const slot of block.slots) {
    if (slot.type === "value" && slot.block !== undefined) {
      yield* blocksIn(slot.block);
    } else if (slot.type === "list") {
      for (const item of slot.items) {
        yield* blocksIn(item);
      }
    }
  }
}

/**
 * Every block of a tree, parents before their children, in source order.
 * @param block - The root.
 * @returns The blocks.
 */
export function allBlocks(block: Block): readonly Block[] {
  return [...blocksIn(block)];
}

/**
 * Makes a new block of a kind from a small program that contains one, as the palette does.
 * @param language - The language of the program.
 * @param source - The program, for example `if (condition) {}`.
 * @param kind - The syntax kind of the block wanted.
 * @returns The first block of that kind in the program, fresh.
 * @throws Error when the program holds no block of the kind.
 */
export function blockFromSource(language: Language, source: string, kind: string): Block {
  const name = `template${language.extensions[0] ?? ""}`;
  const found = allBlocks(toBlockModel(language, language.parse(source, name)).root).find(
    (block) => block.kind === kind,
  );
  if (found === undefined) {
    throw new Error(`${JSON.stringify(source)} holds no ${kind} block`);
  }

  return freshBlock(found);
}
