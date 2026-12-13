import type { SyntaxNode, Tree } from "@lezer/common";
import type { Range, SourceComment } from "./parse-syntax.ts";

const COMMENT_NODES: ReadonlySet<string> = new Set(["BlockComment", "Comment", "LineComment"]);
const CARRIAGE_RETURN = /\r$/u;

/** What the readers need of a syntax node: a Lezer node, or a view of one whose offsets are mapped back to the text the program was written in. */
export interface NodeLike {
  readonly firstChild: NodeLike | null;
  readonly from: number;
  readonly name: string;
  readonly nextSibling: NodeLike | null;
  readonly to: number;
}

/** A syntax node whose offsets are read through a mapping, for a tree built from a text that is not the program's own. */
export class MappedNode implements NodeLike {
  readonly #inner: SyntaxNode;

  readonly #map: (offset: number) => number;

  public constructor(inner: SyntaxNode, map: (offset: number) => number) {
    this.#inner = inner;
    this.#map = map;
  }

  public get firstChild(): NodeLike | null {
    return this.#wrap(this.#inner.firstChild);
  }

  public get from(): number {
    return this.#map(this.#inner.from);
  }

  public get name(): string {
    return this.#inner.name;
  }

  public get nextSibling(): NodeLike | null {
    return this.#wrap(this.#inner.nextSibling);
  }

  public get to(): number {
    return this.#map(this.#inner.to);
  }

  #wrap(node: SyntaxNode | null): NodeLike | null {
    return node === null ? null : new MappedNode(node, this.#map);
  }
}

/**
 * The children of a node besides its comments, which are read apart.
 * @param node - A syntax node.
 * @returns The children in order.
 */
export function childrenOf(node: NodeLike): NodeLike[] {
  const found: NodeLike[] = [];
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (!COMMENT_NODES.has(child.name)) {
      found.push(child);
    }
  }

  return found;
}

/**
 * The text of a comment as a printer writes it: without its marker and one space after it.
 * @param raw - The comment as written.
 * @returns The text.
 */
export function commentText(raw: string): string {
  const inner = raw.startsWith("/*")
    ? raw.slice("/*".length, raw.endsWith("*/") ? -"*/".length : undefined)
    : raw.replace(CARRIAGE_RETURN, "").replace(/^(?:\/\/|#)/u, "");
  const start = inner.startsWith(" ") ? inner.slice(1) : inner;

  return raw.startsWith("/*") && start.endsWith(" ") ? start.slice(0, -1) : start;
}

/**
 * The places of a syntax tree the parser marked as unreadable.
 * @param tree - The tree.
 * @returns The ranges, each at least one character wide.
 */
export function errorsOf(tree: Tree): Range[] {
  const errors: Range[] = [];
  tree.iterate({
    enter: (node) => {
      if (node.type.isError) {
        errors.push({
          from: node.from,
          to: Math.min(Math.max(node.to, node.from + 1), tree.length),
        });
      }
    },
  });

  return errors;
}

/**
 * The comments and the unreadable places of a syntax tree.
 * @param tree - The tree.
 * @param text - The text it was read from.
 * @returns The comments in order, and the ranges the parser marked as errors.
 */
export function commentsAndErrors(
  tree: Tree,
  text: string,
): { comments: SourceComment[]; errors: Range[] } {
  const comments: SourceComment[] = [];
  const errors: Range[] = [];
  tree.iterate({
    enter: (node) => {
      if (COMMENT_NODES.has(node.name)) {
        comments.push({
          from: node.from,
          text: commentText(text.slice(node.from, node.to)),
          to: node.to,
        });

        return false;
      }
      if (node.type.isError) {
        errors.push({
          from: node.from,
          to: Math.min(Math.max(node.to, node.from + 1), tree.length),
        });
      }

      return true;
    },
  });

  return { comments, errors };
}

/**
 * The text of a node.
 * @param text - The source.
 * @param node - A syntax node.
 * @returns Its text.
 */
export function textOf(text: string, node: Range): string {
  return text.slice(node.from, node.to);
}

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "'": "'",
  "/": "/",
  "\\": "\\",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};
const TRIPLE = 3;
const HEX_ESCAPE = /^[0-9a-fA-F]+$/u;
const HEX_DIGITS = 16;
const UNICODE_ESCAPE_LENGTH = 4;
const BYTE_ESCAPE_LENGTH = 2;

/**
 * The value of a string literal: either quote, the escapes JSON writes, and `\x` for a byte.
 * @param literal - The literal as written, with its quotes.
 * @returns The value, or `undefined` when it is not a plain single-line literal in one of those forms (a prefix, a triple quote, a line break or another escape).
 */
export function stringValue(literal: string): string | undefined {
  const quote = literal.charAt(0);
  if ((quote !== '"' && quote !== "'") || literal.length < 2 || !literal.endsWith(quote)) {
    return undefined;
  }
  const inner = literal.slice(1, -1);
  if (literal.startsWith(quote.repeat(TRIPLE)) && literal.length >= TRIPLE * 2) {
    return undefined;
  }
  let value = "";
  for (let index = 0; index < inner.length; index += 1) {
    const character = inner.charAt(index);
    if (character === "\n" || character === "\r" || character === quote) {
      return undefined;
    }
    if (character !== "\\") {
      value += character;
      continue;
    }
    index += 1;
    const next = inner.charAt(index);
    const simple = SIMPLE_ESCAPES[next];
    if (simple !== undefined) {
      value += simple;
      continue;
    }
    const width = next === "u" ? UNICODE_ESCAPE_LENGTH : next === "x" ? BYTE_ESCAPE_LENGTH : 0;
    const digits = inner.slice(index + 1, index + 1 + width);
    if (width === 0 || digits.length !== width || !HEX_ESCAPE.test(digits)) {
      return undefined;
    }
    value += String.fromCodePoint(Number.parseInt(digits, HEX_DIGITS));
    index += width;
  }

  return value;
}
