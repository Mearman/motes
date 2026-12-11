import type { Node } from "web-tree-sitter";
import { printCst } from "./cst.ts";
import type { BranchNode, CstNode, TokenNode } from "./cst.ts";
import type { SourceDiagnostic } from "./palette.ts";
import {
  kindNameOf,
  PYTHON_END_KIND,
  PYTHON_ERROR_KIND,
  PYTHON_LIST_KIND,
} from "./python-kinds.ts";
import { pythonParser } from "./python-parser.ts";

/** Whitespace, form feeds, a byte-order mark, line continuations and comments: what may stand between two tokens outside a string. */
const TRIVIA = /^(?:[\t\n\f\r \uFEFF]|\\\r?\n|#[^\n\r]*)*/;
/** Branches whose text between their children is the string's own text, not trivia: a string and the format specifier of an interpolation. An interpolation's expression inside them is code again. */
const TEXT_OWNERS = new Set(["format_specifier", "string"]);
const CODE_INSIDE_TEXT = "interpolation";
/** The node that holds a string's text, kept as one token however many escapes it holds, so the text is one field to edit. */
const STRING_TEXT = "string_content";
/** Branches whose children are a list of statements. */
const BODIES = new Set(["block", "module"]);
/** Branches whose children, or the children between their brackets or after their keyword, are a list of items separated by commas. */
const ITEM_OWNERS = new Set([
  "argument_list",
  "class_pattern",
  "dict_pattern",
  "dictionary",
  "expression_list",
  "global_statement",
  "import_from_statement",
  "import_statement",
  "lambda_parameters",
  "list",
  "list_pattern",
  "nonlocal_statement",
  "parameters",
  "pattern_list",
  "set",
  "subscript",
  "tuple",
  "tuple_pattern",
  "type_parameter",
  "with_clause",
]);
/** Keywords after which a statement's items start. */
const ITEM_KEYWORDS = new Set(["'global'", "'import'", "'nonlocal'"]);
const OPENERS = new Map([
  ["'('", "')'"],
  ["'['", "']'"],
  ["'{'", "'}'"],
]);
/** The colon that opens a body, moved into the body's branch so the body reads like a braced block: an opener, then its statements. */
const BODY_OPENER = "':'";

/** A node of the grammar's tree, reduced to what the builder needs: comments and line continuations (the grammar's extras) are dropped, since they are kept as trivia. */
interface GrammarNode {
  readonly kind: string;
  readonly start: number;
  readonly end: number;
  /** Children in source order, `undefined` for a token. */
  readonly children: readonly GrammarNode[] | undefined;
}

/** A reduced tree with lists added: a list is a branch of {@link PYTHON_LIST_KIND}, empty when it has no items. */
interface ShapedNode {
  readonly kind: string;
  readonly start: number;
  readonly end: number;
  readonly children: readonly ShapedNode[] | undefined;
}

function reduce(node: Node): GrammarNode {
  const kind = node.isError
    ? PYTHON_ERROR_KIND
    : kindNameOf({ named: node.isNamed, type: node.type });
  // A body or a list with nothing in it is still a branch, which the error recovery of broken code makes.
  const branch = node.childCount > 0 || BODIES.has(node.type) || ITEM_OWNERS.has(node.type);
  const children =
    !branch || node.type === STRING_TEXT
      ? undefined
      : node.children.filter((child) => !child.isExtra).map(reduce);

  return { children, end: node.endIndex, kind, start: node.startIndex };
}

function listOf(items: readonly ShapedNode[], at: number): ShapedNode {
  return {
    children: items,
    end: items.at(-1)?.end ?? at,
    kind: PYTHON_LIST_KIND,
    start: items[0]?.start ?? at,
  };
}

/**
 * The span of a branch's children that are its items: between its first opening bracket and the matching closing one when it has both, after its keyword when it is a statement listing names, otherwise all of them.
 * @param children - The branch's children.
 * @returns The first item's index and the index after the last.
 */
function itemSpan(children: readonly ShapedNode[]): readonly [number, number] {
  const open = children.findIndex((child) => OPENERS.has(child.kind));
  const opener = children[open];
  const close = opener === undefined ? undefined : OPENERS.get(opener.kind);
  if (close !== undefined && children.at(-1)?.kind === close) {
    return [open + 1, children.length - 1];
  }
  const keyword = children.findLastIndex((child) => ITEM_KEYWORDS.has(child.kind));

  return [keyword + 1, children.length];
}

/**
 * Gives a branch the lists the block model draws as inputs: a body's statements, after the colon moved into it, and the items of brackets and name lists.
 * @param node - A reduced branch.
 * @param children - Its children, already shaped.
 * @returns The children with the lists added.
 */
function withLists(node: GrammarNode, children: readonly ShapedNode[]): readonly ShapedNode[] {
  if (BODIES.has(node.kind)) {
    const [first, ...rest] = children;
    if (first?.kind === BODY_OPENER) {
      return [first, listOf(rest, first.end)];
    }

    return [listOf(children, node.start)];
  }
  if (!ITEM_OWNERS.has(node.kind)) {
    return children;
  }
  const [from, to] = itemSpan(children);
  const before = children.slice(0, from);

  return [
    ...before,
    listOf(children.slice(from, to), before.at(-1)?.end ?? node.start),
    ...children.slice(to),
  ];
}

/** Moves the colon before each body into the body. */
function withBodyOpeners(children: readonly GrammarNode[]): readonly GrammarNode[] {
  const moved: GrammarNode[] = [];
  for (const child of children) {
    const previous = moved.at(-1);
    if (child.kind === "block" && previous?.kind === BODY_OPENER && child.children !== undefined) {
      moved[moved.length - 1] = {
        children: [previous, ...child.children],
        end: child.end,
        kind: child.kind,
        start: previous.start,
      };
    } else {
      moved.push(child);
    }
  }

  return moved;
}

function shape(node: GrammarNode): ShapedNode {
  if (node.children === undefined) {
    return { children: undefined, end: node.end, kind: node.kind, start: node.start };
  }
  const children = withBodyOpeners(node.children).map(shape);

  return { children: withLists(node, children), end: node.end, kind: node.kind, start: node.start };
}

/** Turns a shaped tree into tokens with trivia, reading the source left to right. */
class TokenReader {
  private position = 0;

  private readonly source: string;

  /**
   * Starts reading.
   * @param source - The program text.
   */
  public constructor(source: string) {
    this.source = source;
  }

  /**
   * The tokens for the text before an offset that no node covers: trivia before the next token outside a string, the string's own text inside one, and an error token for anything else.
   * @param end - The offset the gap ends at.
   * @param text - Whether the gap lies in a string's text.
   * @returns Tokens for the gap's text, if it needs any, and the trivia left for the next token.
   */
  private gap(
    end: number,
    text: boolean,
  ): { readonly tokens: TokenNode[]; readonly leading: string } {
    const gap = this.source.slice(this.position, end);
    this.position = Math.max(this.position, end);
    if (gap === "") {
      return { leading: "", tokens: [] };
    }
    if (text) {
      return {
        leading: "",
        tokens: [{ kind: STRING_TEXT, leading: "", text: gap, type: "token" }],
      };
    }
    const trivia = TRIVIA.exec(gap)?.[0] ?? "";
    if (trivia === gap) {
      return { leading: gap, tokens: [] };
    }

    return {
      leading: "",
      tokens: [
        { kind: PYTHON_ERROR_KIND, leading: trivia, text: gap.slice(trivia.length), type: "token" },
      ],
    };
  }

  private token(node: ShapedNode, text: boolean): readonly CstNode[] {
    const { leading, tokens } = this.gap(node.start, text);
    this.position = node.end;

    return [
      ...tokens,
      {
        kind: node.kind,
        leading,
        text: this.source.slice(node.start, node.end),
        type: "token",
      },
    ];
  }

  /**
   * Reads a node and everything under it.
   * @param node - A shaped node.
   * @param text - Whether the node lies in a string's text.
   * @returns The tree nodes: one, or several when a gap before a token is text of its own.
   */
  public read(node: ShapedNode, text: boolean): readonly CstNode[] {
    if (node.children === undefined) {
      return this.token(node, text);
    }
    if (node.kind === PYTHON_LIST_KIND && node.children.length === 0) {
      return [{ kind: PYTHON_LIST_KIND, leading: "", text: "", type: "token" }];
    }
    const inner = node.kind === CODE_INSIDE_TEXT ? false : text || TEXT_OWNERS.has(node.kind);
    const children = node.children.flatMap((child) => this.read(child, inner));
    // The text after the last child of a string or format specifier, such as the end of a specifier before its closing brace.
    if (inner && node.end > this.position) {
      children.push(...this.gap(node.end, true).tokens);
    }

    return [{ children, kind: node.kind, type: "branch" }];
  }

  /**
   * Ends the tree: an error token for any code after the last node and the end-of-file token, whose trivia is the rest of the text.
   * @returns The closing tokens.
   */
  public finish(): readonly TokenNode[] {
    const { leading, tokens } = this.gap(this.source.length, false);

    return [...tokens, { kind: PYTHON_END_KIND, leading, text: "", type: "token" }];
  }
}

/**
 * Parses a program with the loaded grammar and hands its tree to a reader, freeing the tree afterwards.
 * @param source - The program text.
 * @param use - Reads the tree's root.
 * @returns What `use` returns.
 */
function withTree<Result>(source: string, use: (root: Node) => Result): Result {
  const tree = pythonParser().parser.parse(source);
  if (tree === null) {
    throw new Error("the Python parser gave no tree");
  }
  try {
    return use(tree.rootNode);
  } finally {
    tree.delete();
  }
}

/**
 * Parses Python into a lossless concrete syntax tree: the grammar's nodes, with a list added around each body's statements (after the body's colon) and each bracket's items, every comment, blank line, line continuation and indentation kept as the trivia of the token after it, and the text after the last statement held by an end-of-file token.
 * @param source - The program text.
 * @returns The tree, rooted at the `module` branch.
 * @throws Error when printing the tree does not give back `source`, which would mean a character was lost.
 */
export function parsePython(source: string): CstNode {
  const root = withTree(source, (node) => shape(reduce(node)));
  const reader = new TokenReader(source);
  const [module] = reader.read(root, false);
  if (module?.type !== "branch") {
    throw new Error("a Python tree is rooted at a branch");
  }
  const tree: BranchNode = { ...module, children: [...module.children, ...reader.finish()] };
  if (printCst(tree) !== source) {
    throw new Error("the syntax tree of the Python program does not reproduce its source");
  }

  return tree;
}

const ERROR: SourceDiagnostic["severity"] = "error";
/** Constructs the grammar accepts that Python 3 does not, with the reason. */
const PYTHON_2 = new Map([
  ["'<>'", "Python 3 has no <> operator: use !="],
  ["chevron", "Python 3 has no print >> redirection: pass file= to print()"],
  ["exec_statement", "Python 3 has no exec statement: call exec()"],
  ["print_statement", "Python 3 has no print statement: call print()"],
]);
/** Clauses that continue a compound statement, which start their own line at the statement's indentation. */
const CONTINUATIONS = new Set(["elif_clause", "else_clause", "except_clause", "finally_clause"]);
const LINE_INDENT = /[\t\f ]*$/;

function problem(start: number, length: number, message: string): SourceDiagnostic {
  return { length, message, severity: ERROR, start, syntactic: true };
}

/**
 * The indentation before an offset, when only indentation stands between it and the start of its line.
 * @param source - The program text.
 * @param offset - The offset.
 * @returns The indentation, or `undefined` when code comes before the offset on its line.
 */
function indentBefore(source: string, offset: number): string | undefined {
  const lineStart = source.lastIndexOf("\n", offset - 1) + 1;
  const before = source.slice(lineStart, offset);

  return LINE_INDENT.exec(before)?.[0] === before ? before : undefined;
}

/**
 * The indentation of the line an offset lies on.
 * @param source - The program text.
 * @param offset - The offset.
 * @returns The leading whitespace of its line.
 */
function lineIndent(source: string, offset: number): string {
  const lineStart = source.lastIndexOf("\n", offset - 1) + 1;

  return /^[\t\f ]*/.exec(source.slice(lineStart, offset))?.[0] ?? "";
}

/**
 * Finds the indentation errors the grammar tolerates: a body that is not indented deeper than its statement, statements of one body at different depths, and a clause such as `else` not lined up with its statement.
 * @param source - The program text.
 * @param node - A node of the tree.
 * @param owner - The indentation of the line the node's statement starts on.
 * @returns The problems under the node.
 */
function indentationProblems(source: string, node: Node, owner: string): SourceDiagnostic[] {
  const found: SourceDiagnostic[] = [];
  if (node.type === "block" && node.namedChildren.every((child) => child.isExtra)) {
    // Where the body should have started: the next code after the colon, which is not indented.
    const next = /\S|$/.exec(source.slice(node.startIndex))?.index ?? 0;
    found.push(problem(node.startIndex + next, 0, "expected an indented block"));
  }
  if (node.type === "block" || node.type === "module") {
    // The file's statements stand at the margin; a body's take the depth of its first statement that starts a line.
    let depth = node.type === "module" ? "" : undefined;
    for (const statement of node.namedChildren) {
      const indent = statement.isExtra ? undefined : indentBefore(source, statement.startIndex);
      if (indent !== undefined) {
        depth ??= indent;
        if (node.type === "block" && !(indent.startsWith(owner) && indent.length > owner.length)) {
          found.push(problem(statement.startIndex, 0, "expected an indented block"));
        } else if (indent !== depth) {
          found.push(
            problem(
              statement.startIndex,
              0,
              indent.length > depth.length
                ? "unexpected indent"
                : "unindent does not match any outer indentation level",
            ),
          );
        }
      }
    }
  }
  if (CONTINUATIONS.has(node.type)) {
    const indent = indentBefore(source, node.startIndex);
    if (indent !== undefined && indent !== owner) {
      found.push(problem(node.startIndex, 0, "the clause is not lined up with its statement"));
    }
  }
  for (const child of node.children) {
    const inner =
      CONTINUATIONS.has(child.type) || child.type === "block"
        ? owner
        : lineIndent(source, child.startIndex);
    found.push(...indentationProblems(source, child, inner));
  }

  return found;
}

function treeProblems(node: Node): SourceDiagnostic[] {
  const found: SourceDiagnostic[] = [];
  const kind = node.isNamed ? node.type : `'${node.type}'`;
  if (node.isError) {
    found.push(
      problem(
        node.startIndex,
        node.endIndex - node.startIndex,
        `unexpected ${JSON.stringify(node.text)}`,
      ),
    );
  } else if (node.isMissing) {
    found.push(problem(node.startIndex, 0, `missing ${JSON.stringify(node.type)}`));
  } else {
    const reason = PYTHON_2.get(kind);
    if (reason !== undefined) {
      found.push(problem(node.startIndex, node.endIndex - node.startIndex, reason));
    }
  }
  // The span of an error covers what it holds, so its children are not reported again.
  if (!node.isError) {
    for (const child of node.children) {
      found.push(...treeProblems(child));
    }
  }

  return found;
}

/**
 * Finds where a Python program does not parse: code the grammar could not read, tokens it had to assume, Python 2 constructs the grammar still accepts, and indentation Python rejects.
 * @param source - The program text.
 * @returns The syntax errors, each with its span, in source order.
 */
export function pythonSyntaxErrors(source: string): readonly SourceDiagnostic[] {
  return withTree(source, (root) => [
    ...treeProblems(root),
    ...indentationProblems(source, root, ""),
  ]).toSorted((left, right) => left.start - right.start);
}
