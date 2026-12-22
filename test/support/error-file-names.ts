import ts from "typescript";

/** The extensions of the files an error message may name: the repository's sources, data, configuration and documents. */
const NAMED_EXTENSIONS = ["json", "ts", "tsx", "py", "rs", "toml", "yml", "yaml", "md"];

/** Stands for a substitution of a template literal, so a name built around one (`${id}.json`) is not read as a whole file name. */
const SUBSTITUTION = "\u0000";

/**
 * A file name in a message: a run of name characters ending in a named extension, not following a substitution, a dot, a slash, a glob's star or the `<` of a usage placeholder (`<report.json>`), so only a name written out in full is taken.
 */
const FILE_NAME = new RegExp(
  String.raw`(?<![\w.\/*<${SUBSTITUTION}-])[\w-][\w.\/-]*\.(?:${NAMED_EXTENSIONS.join("|")})(?![\w.\/-])`,
  "gu",
);

/** A source file to read: its path relative to the repository and its text. */
export interface Source {
  readonly path: string;
  readonly text: string;
}

/** A file an error message names that the repository does not hold. */
export interface MissingName {
  readonly where: string;
  readonly name: string;
}

/**
 * The text of a string or template literal, with each substitution of a template as one placeholder character.
 * @param node - An expression.
 * @returns The literal's text, or `undefined` when the expression is not a literal.
 */
function literalText(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(
      SUBSTITUTION,
    );
  }

  return undefined;
}

/**
 * The expressions an error message is written in: the arguments of a constructed error (`new RangeError(...)`) and the message argument of `expect(value, message)` or `expect.soft(value, message)`.
 * @param node - A node of the source.
 * @returns The message expressions it holds directly.
 */
function messageArguments(node: ts.Node): readonly ts.Expression[] {
  if (
    ts.isNewExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text.endsWith("Error")
  ) {
    return node.arguments ?? [];
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    const isExpect =
      (ts.isIdentifier(callee) && callee.text === "expect") ||
      (ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "expect" &&
        callee.name.text === "soft");
    const message = node.arguments[1];
    if (isExpect && message !== undefined) {
      return [message];
    }
  }

  return [];
}

/**
 * Every file name written out in full in an error message of a TypeScript source.
 * @param source - The file to read.
 * @returns Each name with the `path:line` of the message that holds it.
 */
export function errorFileNames(source: Source): readonly MissingName[] {
  const file = ts.createSourceFile(
    source.path,
    source.text,
    ts.ScriptTarget.ES2023,
    true,
    source.path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: MissingName[] = [];
  const read = (node: ts.Node): void => {
    const text = literalText(node);
    if (text !== undefined) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
      for (const [name] of text.matchAll(FILE_NAME)) {
        found.push({ name, where: `${source.path}:${String(line + 1)}` });
      }
    }
    ts.forEachChild(node, read);
  };
  const visit = (node: ts.Node): void => {
    for (const message of messageArguments(node)) {
      read(message);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  return found;
}

/**
 * The names of the error messages of some sources that name no file the repository holds: a name answers to a tracked file whose path is the name or ends with a slash and the name, so a bare name or a path relative to a package's directory both resolve.
 * @param sources - The files to read.
 * @param tracked - The repository's files, as paths relative to its root.
 * @returns Each name no tracked file answers to, with where its message is.
 */
export function missingFileNames(
  sources: readonly Source[],
  tracked: readonly string[],
): readonly MissingName[] {
  return sources
    .flatMap((source) => errorFileNames(source))
    .filter(({ name }) => !tracked.some((path) => path === name || path.endsWith(`/${name}`)));
}
