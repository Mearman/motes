import { dirname, normalize } from "node:path/posix";
import ts from "typescript";

/** A vanilla-extract style file: its path relative to the app, and its source. */
export interface StyleFile {
  readonly path: string;
  readonly text: string;
}

/** A global style whose selector is not proven to start from an app class. */
export interface UnrootedGlobalStyle {
  readonly path: string;
  readonly line: number;
  readonly selector: string;
}

/** Stands for an app class in a rendered selector. */
const CLASS = "\u0001";
/** Stands for anything the module's own declarations do not settle in a rendered selector. */
const UNKNOWN = "\u0002";

/** The package whose `style` and `styleVariants` make the app's classes, and whose `globalStyle` this guard watches. */
const VANILLA_EXTRACT = "@vanilla-extract/css";

/** What an identifier stands for in a module. */
type Resolved =
  | { readonly kind: "class" }
  | { readonly kind: "variants" }
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "unknown" };

const UNRESOLVED: Resolved = { kind: "unknown" };

/** The most declarations followed from one selector, so a declaration that refers to itself ends as unknown. */
const MAX_DEPTH = 16;

/**
 * Parses style files and resolves the identifiers a `globalStyle` selector is built from through the modules' own declarations.
 */
class Modules {
  private readonly sources = new Map<string, ts.SourceFile>();

  constructor(files: readonly StyleFile[]) {
    for (const file of files) {
      this.sources.set(
        file.path,
        ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true),
      );
    }
  }

  /** The parsed files. */
  get all(): readonly ts.SourceFile[] {
    return [...this.sources.values()];
  }

  /**
   * The local names a file imports from vanilla-extract, by the name they have there.
   * @param file - The file.
   * @param exported - The imported name, such as `globalStyle`.
   * @returns The local name, or undefined when the file does not import it.
   */
  localName(file: ts.SourceFile, exported: string): string | undefined {
    for (const statement of file.statements) {
      if (
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === VANILLA_EXTRACT &&
        statement.importClause?.namedBindings !== undefined &&
        ts.isNamedImports(statement.importClause.namedBindings)
      ) {
        for (const element of statement.importClause.namedBindings.elements) {
          if ((element.propertyName ?? element.name).text === exported) {
            return element.name.text;
          }
        }
      }
    }

    return undefined;
  }

  /**
   * Resolves an identifier to what the module declares it as, following relative imports into the other style files.
   * @param name - The identifier.
   * @param file - The module the identifier is used in.
   * @param depth - How many declarations have been followed.
   * @returns What the identifier stands for.
   */
  resolve(name: string, file: ts.SourceFile, depth: number): Resolved {
    if (depth > MAX_DEPTH) {
      return UNRESOLVED;
    }
    const declaration = declarationOf(file, name);
    if (declaration !== undefined) {
      return this.resolveDeclaration(declaration, file, depth);
    }
    const imported = this.importedBinding(file, name);
    const target = imported === undefined ? undefined : this.sources.get(imported.path);

    return imported === undefined || target === undefined
      ? UNRESOLVED
      : this.resolve(imported.name, target, depth + 1);
  }

  /**
   * What a top-level `const` stands for.
   * @param declaration - The declaration.
   * @param file - The module it is in.
   * @param depth - How many declarations have been followed.
   * @returns A class or variants when its initialiser is the `style` or `styleVariants` call, else its rendered text.
   */
  private resolveDeclaration(
    declaration: ts.VariableDeclaration,
    file: ts.SourceFile,
    depth: number,
  ): Resolved {
    const init = declaration.initializer;
    if (init === undefined) {
      return UNRESOLVED;
    }
    if (ts.isCallExpression(init) && ts.isIdentifier(init.expression)) {
      if (init.expression.text === this.localName(file, "style")) {
        return { kind: "class" };
      }
      if (init.expression.text === this.localName(file, "styleVariants")) {
        return { kind: "variants" };
      }
    }

    return { kind: "text", value: this.render(init, file, depth + 1) };
  }

  /**
   * The module and name a relative import binds a local name to.
   * @param file - The importing module.
   * @param name - The local name.
   * @returns The imported file's path and the name it exports, or undefined when `name` is not a relative import.
   */
  private importedBinding(
    file: ts.SourceFile,
    name: string,
  ): { readonly path: string; readonly name: string } | undefined {
    for (const statement of file.statements) {
      if (
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text.startsWith(".") &&
        statement.importClause?.namedBindings !== undefined &&
        ts.isNamedImports(statement.importClause.namedBindings)
      ) {
        const element = statement.importClause.namedBindings.elements.find(
          (candidate) => candidate.name.text === name,
        );
        if (element !== undefined) {
          return {
            path: normalize(`${dirname(file.fileName)}/${statement.moduleSpecifier.text}`),
            name: (element.propertyName ?? element.name).text,
          };
        }
      }
    }

    return undefined;
  }

  /**
   * Renders an expression as selector text, with an app class as a marker and anything unsettled as another.
   * @param expression - An expression building a selector.
   * @param file - The module it is in.
   * @param depth - How many declarations have been followed.
   * @returns The rendered text.
   */
  render(expression: ts.Expression, file: ts.SourceFile, depth: number): string {
    if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
      return expression.text;
    }
    if (ts.isTemplateExpression(expression)) {
      return (
        expression.head.text +
        expression.templateSpans
          .map((span) => this.render(span.expression, file, depth) + span.literal.text)
          .join("")
      );
    }
    if (
      ts.isParenthesizedExpression(expression) ||
      ts.isAsExpression(expression) ||
      ts.isSatisfiesExpression(expression)
    ) {
      return this.render(expression.expression, file, depth);
    }
    if (
      ts.isBinaryExpression(expression) &&
      expression.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      return this.render(expression.left, file, depth) + this.render(expression.right, file, depth);
    }
    if (ts.isIdentifier(expression)) {
      const resolved = this.resolve(expression.text, file, depth);

      return resolved.kind === "class"
        ? CLASS
        : resolved.kind === "text"
          ? resolved.value
          : UNKNOWN;
    }
    if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
      return this.resolve(expression.expression.text, file, depth).kind === "variants"
        ? CLASS
        : UNKNOWN;
    }

    return UNKNOWN;
  }
}

/**
 * Finds a top-level `const` by name.
 * @param file - The module.
 * @param name - The declared name.
 * @returns The declaration, or undefined when the module declares no such constant.
 */
function declarationOf(file: ts.SourceFile, name: string): ts.VariableDeclaration | undefined {
  return file.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name);
}

/**
 * Splits a selector list at its top-level commas, so a comma inside a pseudo-class's parentheses stays within its selector.
 * @param list - A selector list.
 * @returns Each selector, trimmed.
 */
function selectorsOf(list: string): readonly string[] {
  const selectors: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < list.length; index += 1) {
    const character = list.charAt(index);
    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
    } else if (character === "," && depth === 0) {
      selectors.push(list.slice(start, index).trim());
      start = index + 1;
    }
  }
  selectors.push(list.slice(start).trim());

  return selectors;
}

/**
 * Finds every `globalStyle` whose selector is not proven to be an app class, or to descend from one.
 * @param files - Every style file of the app, so a class imported from one is resolved in another.
 * @returns Each offending selector with its file, one-based line and the selector as far as it could be rendered, with `<unknown>` for what the declarations did not settle.
 */
export function unrootedGlobalStyles(files: readonly StyleFile[]): readonly UnrootedGlobalStyle[] {
  const modules = new Modules(files);
  const found: UnrootedGlobalStyle[] = [];
  for (const file of modules.all) {
    const callee = modules.localName(file, "globalStyle");
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        callee !== undefined &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === callee
      ) {
        const first = node.arguments[0];
        const rendered = first === undefined ? UNKNOWN : modules.render(first, file, 0);
        for (const selector of selectorsOf(rendered)) {
          if (!selector.startsWith(CLASS) || selector.includes(UNKNOWN)) {
            found.push({
              path: file.fileName,
              line: ts.getLineAndCharacterOfPosition(file, node.getStart()).line + 1,
              selector: selector.replaceAll(CLASS, "<class>").replaceAll(UNKNOWN, "<unknown>"),
            });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }

  return found;
}
