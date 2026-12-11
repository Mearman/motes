import ts from "typescript";
import { nameOfKind } from "./kinds.ts";
import type { SourceDiagnostic } from "./palette.ts";

/**
 * A token of the source: its kind, its text, and the whitespace and comments before it, verbatim.
 */
export interface TokenNode {
  readonly type: "token";
  /** The `ts.SyntaxKind` name. */
  readonly kind: string;
  /** The token's own text, without leading trivia. Empty for the end-of-file token. */
  readonly text: string;
  /** The whitespace and comments between the previous token and this one, verbatim. */
  readonly leading: string;
}

/**
 * A syntax node with children, in source order.
 */
export interface BranchNode {
  readonly type: "branch";
  /** The `ts.SyntaxKind` name. */
  readonly kind: string;
  readonly children: readonly CstNode[];
}

/**
 * A concrete syntax tree: every character of the source belongs to exactly one token's text or leading trivia, so printing the tree gives the source back exactly. Branches are the blocks of the block view and tokens its fields and connectors, which is why every TypeScript construct has a block form by construction.
 */
export type CstNode = BranchNode | TokenNode;

function isJsDoc(node: ts.Node): boolean {
  return node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;
}

function build(node: ts.Node, sourceFile: ts.SourceFile): CstNode {
  // `getChildren` lists a node's JSDoc comments first, but their text is already part of the leading trivia of the first token, so they are skipped to keep every character in one place.
  const children = node.getChildren(sourceFile).filter((child) => !isJsDoc(child));
  const kind = nameOfKind(node.kind);
  if (children.length === 0) {
    const start = node.getStart(sourceFile);

    return {
      kind,
      leading: sourceFile.text.slice(node.getFullStart(), start),
      text: sourceFile.text.slice(start, node.getEnd()),
      type: "token",
    };
  }

  return { children: children.map((child) => build(child, sourceFile)), kind, type: "branch" };
}

/**
 * How a file's text is read, chosen from its extension.
 */
function scriptKindOf(fileName: string): ts.ScriptKind {
  if (fileName.endsWith(".tsx")) {
    return ts.ScriptKind.TSX;
  }
  if (fileName.endsWith(".jsx")) {
    return ts.ScriptKind.JSX;
  }
  if (fileName.endsWith(".js") || fileName.endsWith(".mjs") || fileName.endsWith(".cjs")) {
    return ts.ScriptKind.JS;
  }

  return ts.ScriptKind.TS;
}

/**
 * Prints a tree back to source text.
 * @param node - A tree from {@link parseToCst} or one edited from it.
 * @returns The text: every token's leading trivia and text in order.
 */
export function printCst(node: CstNode): string {
  if (node.type === "token") {
    return node.leading + node.text;
  }

  return node.children.map(printCst).join("");
}

/**
 * Parses TypeScript (or TSX, JavaScript, JSX) into a concrete syntax tree.
 * @param source - The program text.
 * @param fileName - A name whose extension selects the dialect. Defaults to `model.ts`.
 * @returns The tree, whose root is the `SourceFile` branch.
 * @throws Error when printing the tree does not give back `source`, which would mean a character was lost.
 */
export function parseToCst(source: string, fileName = "model.ts"): CstNode {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKindOf(fileName),
  );
  const tree = build(sourceFile, sourceFile);
  if (printCst(tree) !== source) {
    throw new Error(`the syntax tree of ${fileName} does not reproduce its source`);
  }

  return tree;
}

const ERROR: SourceDiagnostic["severity"] = "error";

/**
 * Finds where a program does not parse, without checking types, so the block and code views can mark broken code at once and without loading a library.
 * @param source - The program text.
 * @param fileName - A name whose extension selects the dialect. Defaults to `model.ts`.
 * @returns The syntax errors, each with its span, in source order.
 */
export function syntaxErrorsOf(source: string, fileName = "model.ts"): readonly SourceDiagnostic[] {
  const { diagnostics = [] } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.Latest },
    fileName,
    reportDiagnostics: true,
  });

  return diagnostics
    .filter((diagnostic) => diagnostic.file !== undefined)
    .map((diagnostic) => ({
      length: diagnostic.length ?? 0,
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      severity: ERROR,
      start: diagnostic.start ?? 0,
      syntactic: true,
    }))
    .toSorted((left, right) => left.start - right.start);
}
