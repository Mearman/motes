import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const ROOT = join(import.meta.dirname, "..", "..");

/** The directories that make up the package's engine surface: the Rust library compiled to WebAssembly is the only engine, so these hold re-exports and nothing that computes. */
export const ENGINE_SURFACE: readonly string[] = ["src/core", "src/models", "src/search"].map(
  (directory) => join(ROOT, directory),
);

/** The package whose exports the surface re-exports: the WebAssembly build of the Rust library. */
export const ENGINE_PACKAGE = "@mearman/motes-wasm";

/** The kind of data file the surface may hold beside its TypeScript: the model documents. */
const DATA_EXTENSION = ".json";

/** The operators that compute numbers or bits. A random stream, a noise function or a space's geometry cannot be written without one, and a registry lookup needs none. */
const COMPUTING_OPERATORS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.MinusToken,
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.AsteriskAsteriskToken,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken,
  ts.SyntaxKind.AmpersandToken,
  ts.SyntaxKind.BarToken,
  ts.SyntaxKind.CaretToken,
  ts.SyntaxKind.LessThanLessThanToken,
  ts.SyntaxKind.GreaterThanGreaterThanToken,
  ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  ts.SyntaxKind.PlusEqualsToken,
  ts.SyntaxKind.MinusEqualsToken,
  ts.SyntaxKind.AsteriskEqualsToken,
  ts.SyntaxKind.SlashEqualsToken,
  ts.SyntaxKind.PercentEqualsToken,
  ts.SyntaxKind.AmpersandEqualsToken,
  ts.SyntaxKind.BarEqualsToken,
  ts.SyntaxKind.CaretEqualsToken,
  ts.SyntaxKind.LessThanLessThanEqualsToken,
  ts.SyntaxKind.GreaterThanGreaterThanEqualsToken,
  ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
]);

/** The unary operators that compute: bitwise not, increment and decrement. */
const COMPUTING_PREFIX_OPERATORS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.TildeToken,
  ts.SyntaxKind.PlusPlusToken,
  ts.SyntaxKind.MinusMinusToken,
]);

/** A source file to analyse: its path relative to the repository and its text. */
export interface Source {
  readonly path: string;
  readonly text: string;
}

/**
 * Whether a module specifier stays inside the engine package or the surface itself: a relative specifier that does not climb out of the file's own directory.
 * @param specifier - The text of an import or export's module specifier.
 * @returns Whether the surface may name it.
 */
function isAllowedSpecifier(specifier: string): boolean {
  if (specifier === ENGINE_PACKAGE) {
    return true;
  }

  return specifier.startsWith("./") && !specifier.includes("..");
}

/**
 * Names every way a source file holds an engine of its own instead of re-exporting the WebAssembly one.
 * @param source - The file to read.
 * @returns One finding per offence, each with its line: an import or re-export from anywhere but the engine package or a sibling, a class, a loop, a generator, arithmetic or bit operators, a construction other than an error, or a default export.
 */
export function engineViolations(source: Source): string[] {
  const file = ts.createSourceFile(
    source.path,
    source.text,
    ts.ScriptTarget.ES2023,
    true,
    ts.ScriptKind.TS,
  );
  const found: string[] = [];
  const report = (node: ts.Node, what: string): void => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    found.push(`${source.path}:${String(line + 1)}: ${what}`);
  };
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      !isAllowedSpecifier(node.moduleSpecifier.text)
    ) {
      report(node, `names ${node.moduleSpecifier.text}, not ${ENGINE_PACKAGE} or a sibling`);
    }
    if (ts.isClassLike(node)) {
      report(node, "defines a class");
    } else if (ts.isIterationStatement(node, false)) {
      report(node, "loops");
    } else if (ts.isFunctionLike(node) && "asteriskToken" in node && node.asteriskToken) {
      report(node, "is a generator");
    } else if (ts.isBinaryExpression(node) && COMPUTING_OPERATORS.has(node.operatorToken.kind)) {
      report(node, "computes with an arithmetic or bit operator");
    } else if (ts.isPrefixUnaryExpression(node) && COMPUTING_PREFIX_OPERATORS.has(node.operator)) {
      report(node, "computes with a unary arithmetic or bit operator");
    } else if (ts.isPostfixUnaryExpression(node)) {
      report(node, "counts with an increment or decrement");
    } else if (
      ts.isNewExpression(node) &&
      !(ts.isIdentifier(node.expression) && node.expression.text.endsWith("Error"))
    ) {
      report(node, "constructs something other than an error");
    } else if (ts.isExportAssignment(node)) {
      report(node, "has a default export");
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  return found;
}

/**
 * Every file of the engine surface, read from disk.
 * @returns Each TypeScript source, and the path of each file that is neither TypeScript nor a model document.
 */
export function surfaceFiles(): { readonly sources: Source[]; readonly foreign: string[] } {
  const sources: Source[] = [];
  const foreign: string[] = [];
  for (const directory of ENGINE_SURFACE) {
    for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) {
        continue;
      }
      const absolute = join(entry.parentPath, entry.name);
      const path = relative(ROOT, absolute);
      if (entry.name.endsWith(".ts")) {
        sources.push({ path, text: readFileSync(absolute, "utf8") });
      } else if (!entry.name.endsWith(DATA_EXTENSION)) {
        foreign.push(path);
      }
    }
  }

  return { sources, foreign };
}
