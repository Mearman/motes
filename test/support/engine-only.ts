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

/**
 * The TypeScript layer of the WebAssembly package over the engine's bindings, the model API (`model/`) among it. Unlike the engine surface it is not re-exports: the model API runs a model's rules, setups and metrics in the host language, so it holds classes, loops and arithmetic by design, and the engine-only rule above cannot apply. What keeps it bit-equal with the Rust engine is narrower, and `hostLayerViolations` checks it: it imports nothing but its own modules, every random draw, transcendental function and noise value comes from the engine through them, and the only host maths it uses is exactly rounded, so it gives the same bits on every host.
 */
export const HOST_LAYER = join(ROOT, "packages", "motes-wasm", "src");

/** The members of `Math` whose results IEEE 754 fixes exactly, so they give the same bits in every engine: the transcendental functions (`sin`, `exp`, `pow`, `hypot`...) are left to each engine's approximation, and `random` to its own stream. */
export const EXACT_MATHS: ReadonlySet<string> = new Set([
  "abs",
  "ceil",
  "floor",
  "fround",
  "max",
  "min",
  "round",
  "sign",
  "sqrt",
  "trunc",
]);

/** The globals that read a clock or an entropy source, which no part of a model's run may depend on. */
const NONDETERMINISTIC_GLOBALS: ReadonlySet<string> = new Set(["Date", "crypto", "performance"]);

/**
 * Whether an identifier names a member rather than referring to a global: the name after a dot, or the name of a property or method declared on an object, class or type.
 * @param node - An identifier.
 * @returns Whether it is a member's name.
 */
function isMemberName(node: ts.Identifier): boolean {
  const { parent } = node;

  return (
    (ts.isPropertyAccessExpression(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent)) &&
    parent.name === node
  );
}

/**
 * Names every way a source of the host layer could give other bits than the Rust engine: an import from outside the layer, a member of `Math` that is not exactly rounded or `Math` used other than by such a member, exponentiation (`**`, which each engine approximates as it does `Math.pow`), and a clock or entropy source.
 * @param source - The file to read, its path relative to the repository.
 * @returns One finding per offence, each with its line.
 */
export function hostLayerViolations(source: Source): string[] {
  const file = ts.createSourceFile(
    source.path,
    source.text,
    ts.ScriptTarget.ES2023,
    true,
    ts.ScriptKind.TS,
  );
  const directory = join(ROOT, source.path, "..");
  const found: string[] = [];
  const report = (node: ts.Node, what: string): void => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    found.push(`${source.path}:${String(line + 1)}: ${what}`);
  };
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const specifier = node.moduleSpecifier.text;
      const resolved = join(directory, specifier);
      if (!specifier.startsWith(".") || !resolved.startsWith(`${HOST_LAYER}/`)) {
        report(node, `names ${specifier}, outside the package's own layer`);
      }
    }
    if (ts.isIdentifier(node) && node.text === "Math" && !isMemberName(node)) {
      const parent = node.parent;
      const member =
        ts.isPropertyAccessExpression(parent) && parent.expression === node
          ? parent.name.text
          : undefined;
      if (member === undefined) {
        report(node, "uses Math other than by one of its members");
      } else if (!EXACT_MATHS.has(member)) {
        report(node, `uses Math.${member}, which IEEE 754 does not round exactly`);
      }
    }
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskToken ||
        node.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskEqualsToken)
    ) {
      report(node, "raises to a power with the host's approximation");
    }
    if (ts.isIdentifier(node) && NONDETERMINISTIC_GLOBALS.has(node.text) && !isMemberName(node)) {
      report(node, `reads ${node.text}, a clock or entropy source`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  return found;
}

/**
 * Every TypeScript source of the host layer, read from disk.
 * @returns Each source, its path relative to the repository.
 */
export function hostLayerSources(): Source[] {
  return readdirSync(HOST_LAYER, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => {
      const absolute = join(entry.parentPath, entry.name);

      return { path: relative(ROOT, absolute), text: readFileSync(absolute, "utf8") };
    });
}
