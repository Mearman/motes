/** A range of the source text, as UTF-16 offsets with the end exclusive. */
export interface Range {
  /** The offset of the first character. */
  readonly from: number;
  /** The offset after the last character. */
  readonly to: number;
}

/** A comment of the source: the text after its marker, with one leading space dropped, which is how a printer writes it. */
export interface SourceComment extends Range {
  /** The comment's text. */
  readonly text: string;
}

/** What a language's syntax tree says about an expression, before the motes dialect gives it a meaning. Parentheses are dropped and recorded in `parenthesised`, and a range never includes them. */
export type Expr = Range & {
  readonly parenthesised: boolean;
  /** The offset after the closing parentheses of a parenthesised expression, which a form that holds it as an operand ends at; absent when the range is already the whole text. */
  readonly reach?: number;
} & ExprShape;

/** One argument of a call: positional, or a keyword argument in Python. */
export interface Argument extends Range {
  /** The offset after the comma that follows the argument, or the argument's own end when none does. */
  readonly after: number;
  /** The keyword, for a keyword argument. */
  readonly name: string | undefined;
  /** The value. */
  readonly value: Expr;
}

/** One entry of an object literal (TypeScript) or a dictionary (Python). */
export interface Entry extends Range {
  /** The offset after the comma that follows the entry, or the entry's own end when none does. */
  readonly after: number;
  /** The key, when it is a name or a string. */
  readonly key: string | undefined;
  /** The value. */
  readonly value: Expr;
}

/** The members of each kind of expression of the syntax trees. */
export type ExprShape =
  | { readonly args: readonly Argument[]; readonly callee: Expr; readonly t: "call" }
  | { readonly entries: readonly Entry[]; readonly t: "object" }
  | { readonly items: readonly Expr[]; readonly t: "list" | "tuple" }
  | { readonly name: string; readonly t: "name" }
  | { readonly object: Expr; readonly property: string; readonly t: "member" }
  | { readonly operand: Expr; readonly operator: string; readonly t: "unary" }
  | { readonly left: Expr; readonly operator: string; readonly right: Expr; readonly t: "binary" }
  | {
      readonly otherwise: Expr;
      readonly t: "conditional";
      readonly then: Expr;
      readonly when: Expr;
    }
  | {
      readonly block: Block | undefined;
      readonly params: readonly string[];
      readonly result: Expr | undefined;
      readonly t: "function";
    }
  | { readonly t: "boolean"; readonly value: boolean }
  | { readonly t: "number"; readonly text: string }
  | { readonly t: "string"; readonly value: string }
  | { readonly construct: string; readonly t: "unsupported" };

/**
 * Where the text of an expression ends, parentheses included.
 * @param node - The expression.
 * @returns The offset after its last character.
 */
export function reachOf(node: Expr): number {
  return node.reach ?? node.to;
}

/** The statements of a block: a brace block in TypeScript, an indented suite in Python. */
export interface Block {
  /** The column (counted from 0) the statements of an indented suite start at, or `undefined` for a block in braces. */
  readonly column: number | undefined;
  /** The offset of the closing brace, or the end of the text for an indented suite. */
  readonly close: number;
  /** The statements, in order. */
  readonly items: readonly Stmt[];
  /** The offset after the opening brace or the colon. */
  readonly open: number;
}

/** One branch of an `if`. */
export interface Clause extends Range {
  /** The statements. */
  readonly body: Block;
  /** The condition. */
  readonly when: Expr;
}

/** A name imported from the model API. */
export interface Imported extends Range {
  /** The name as imported. */
  readonly name: string;
}

/** A decorator of a Python function: the offset of its `@` and the call it applies. */
export interface Decorator {
  /** The offset of the `@`. */
  readonly at: number;
  /** The call. */
  readonly call: Expr;
}

/** What a language's syntax tree says about a statement. */
export type StmtShape =
  | { readonly construct: string; readonly t: "unsupported" }
  | { readonly clauses: readonly Clause[]; readonly otherwise: Block | undefined; readonly t: "if" }
  | {
      readonly decorators: readonly Decorator[];
      readonly name: string;
      readonly params: readonly string[];
      /** The annotation written after each parameter's name, without its colon, or `undefined` for none. */
      readonly types: readonly (string | undefined)[];
      /** The annotation written after the parameters, without its arrow or colon, or `undefined` for none. */
      readonly returns: string | undefined;
      readonly body: Block;
      readonly t: "definition";
    }
  | { readonly t: "return"; readonly value: Expr | undefined }
  | { readonly t: "break" | "continue" }
  | { readonly declaration: Stmt; readonly t: "export" }
  | { readonly expr: Expr; readonly t: "expression" }
  | {
      /** The annotation written after the name, without its colon, or `undefined` for none. */
      readonly annotation: string | undefined;
      readonly keyword: string;
      readonly name: string;
      readonly nameRange: Range;
      readonly t: "declaration";
      readonly value: Expr | undefined;
    }
  | {
      readonly names: readonly Imported[];
      readonly source: string | undefined;
      readonly t: "import";
    }
  | {
      /** The annotation written after the target, without its colon, or `undefined` for none. */
      readonly annotation: string | undefined;
      readonly operator: string;
      readonly t: "assignment";
      readonly target: Expr;
      readonly value: Expr;
    }
  | {
      readonly body: Block;
      readonly iterable: Expr | undefined;
      readonly t: "for";
      readonly variable: string | undefined;
    }
  | { readonly t: "pass" };

/** A statement of a syntax tree. `head` is the offset where its first line's own text ends: after the opening brace or the colon of a compound statement, and the statement's end otherwise. */
export type Stmt = Range & { readonly head: number } & StmtShape;

/** What reading a text with a language's syntax tree gives. */
export interface Syntax {
  /** The comments, in order. */
  readonly comments: readonly SourceComment[];
  /** The places the tree could not read. */
  readonly errors: readonly Range[];
  /** The statements of the program. */
  readonly items: readonly Stmt[];
}

/** Where a text is outside the dialect and why. */
export class Rejection extends Error {
  /** What the text holds that the dialect does not. */
  public readonly construct: string;

  /** Where. */
  public readonly range: Range;

  public constructor(range: Range, construct: string, reason: string) {
    super(reason);
    this.construct = construct;
    this.range = range;
  }
}
