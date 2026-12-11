import ts from "typescript";

/**
 * What a syntax kind is, which decides how it is drawn as a block.
 */
export type KindCategory =
  | "declaration"
  | "expression"
  | "jsdoc"
  | "jsx"
  | "keyword"
  | "list"
  | "literal"
  | "marker"
  | "punctuation"
  | "statement"
  | "template"
  | "token"
  | "trivia"
  | "type";

const NAME_OF_KIND = new Map<number, string>();
const KIND_OF_NAME = new Map<string, ts.SyntaxKind>();
for (const [name, value] of Object.entries(ts.SyntaxKind)) {
  if (typeof value === "number") {
    KIND_OF_NAME.set(name, value);
    const known = NAME_OF_KIND.get(value);
    // A value can have several names: the range markers (`FirstPunctuation`, `LastKeyword`) alias a real kind, so the real kind's name is kept.
    if (known === undefined || /^(?:First|Last)/.test(known)) {
      NAME_OF_KIND.set(value, name);
    }
  }
}

/**
 * The name of every syntax kind the parser can produce, without the `First` and `Last` range markers that alias another kind.
 */
export const SYNTAX_KIND_NAMES: readonly string[] = [...NAME_OF_KIND.values()].filter(
  (name) => !/^(?:First|Last)/.test(name),
);

/**
 * The canonical name of a syntax kind.
 * @param kind - A `ts.SyntaxKind` value.
 * @returns Its name, preferring the real kind over a range marker that shares the value.
 * @throws RangeError when the value is not a syntax kind.
 */
export function nameOfKind(kind: ts.SyntaxKind): string {
  const name = NAME_OF_KIND.get(kind);
  if (name === undefined) {
    throw new RangeError(`unknown syntax kind ${String(kind)}`);
  }

  return name;
}

/** Kinds that exist only inside the compiler: the unknown kind, the count, nodes made while emitting and bundling, and the markers of a transformed program. They are never produced by parsing text. */
const MARKER_NAMES =
  /^(?:Unknown|Count|Bundle|NotEmitted|Synthetic|PartiallyEmitted|MergeDeclarationMarker|EndOfDeclarationMarker|CommaListExpression|JSDocTypeLiteral$)/;
/** Whether a kind value lies in the range between two markers. */
function within(kind: number, first: number, last: number): boolean {
  return kind >= first && kind <= last;
}

const STATEMENT_NAME = /Statement$|^Block$|^MissingDeclaration$/;
const DECLARATION_NAME =
  /Declaration$|^ImportClause$|^ExportAssignment$|^ImportEqualsDeclaration$|^Parameter$|^TypeParameter$|^PropertySignature$|^MethodSignature$|^CallSignature$|^ConstructSignature$|^IndexSignature$|^EnumMember$|^PropertyAssignment$|^ShorthandPropertyAssignment$|^SpreadAssignment$|^HeritageClause$|^Decorator$|^NamedImports$|^NamedExports$|^ImportSpecifier$|^ExportSpecifier$|^NamespaceImport$|^NamespaceExport$|^ModuleBlock$|^CaseBlock$|^CaseClause$|^DefaultClause$|^CatchClause$|^TemplateSpan$|^ImportAttributes?$|^ImportAttribute$|^SemicolonClassElement$|^ClassStaticBlockDeclaration$/;

/**
 * The category of a syntax kind.
 * @param name - A name from {@link SYNTAX_KIND_NAMES}.
 * @returns The category.
 * @throws RangeError when the name is not a syntax kind.
 */
export function categoryOf(name: string): KindCategory {
  const kind = KIND_OF_NAME.get(name);
  if (kind === undefined) {
    throw new RangeError(`${name} is not a syntax kind`);
  }
  if (MARKER_NAMES.test(name)) {
    return "marker";
  }
  if (within(kind, ts.SyntaxKind.FirstTriviaToken, ts.SyntaxKind.LastTriviaToken)) {
    return "trivia";
  }
  if (within(kind, ts.SyntaxKind.FirstJSDocNode, ts.SyntaxKind.LastJSDocNode)) {
    return "jsdoc";
  }
  if (within(kind, ts.SyntaxKind.FirstPunctuation, ts.SyntaxKind.LastPunctuation)) {
    return "punctuation";
  }
  if (within(kind, ts.SyntaxKind.FirstKeyword, ts.SyntaxKind.LastKeyword)) {
    return "keyword";
  }
  if (within(kind, ts.SyntaxKind.FirstLiteralToken, ts.SyntaxKind.LastLiteralToken)) {
    return "literal";
  }
  if (within(kind, ts.SyntaxKind.FirstTemplateToken, ts.SyntaxKind.LastTemplateToken)) {
    return "template";
  }
  if (within(kind, ts.SyntaxKind.FirstTypeNode, ts.SyntaxKind.LastTypeNode)) {
    return "type";
  }
  if (name.startsWith("Jsx")) {
    return "jsx";
  }
  if (name === "SyntaxList") {
    return "list";
  }
  if (STATEMENT_NAME.test(name) && !name.endsWith("Declaration")) {
    return "statement";
  }
  if (DECLARATION_NAME.test(name)) {
    return "declaration";
  }
  if (within(kind, ts.SyntaxKind.FirstToken, ts.SyntaxKind.LastToken)) {
    return "token";
  }

  return "expression";
}

/**
 * The fixed text of a token kind, such as `{` for `OpenBraceToken` or `if` for `IfKeyword`.
 * @param name - A name from {@link SYNTAX_KIND_NAMES}.
 * @returns The text, or `undefined` for a kind whose text varies (names, literals) or that is not a token.
 */
export function textOfKind(name: string): string | undefined {
  const kind = KIND_OF_NAME.get(name);

  return kind === undefined ? undefined : ts.tokenToString(kind);
}
