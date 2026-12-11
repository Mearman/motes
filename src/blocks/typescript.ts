import { parseToCst, printCst, syntaxErrorsOf } from "./cst.ts";
import { DEFAULT_INDENT_UNIT, spaceBetween } from "./format.ts";
import { categoryOf, SYNTAX_KIND_NAMES, textOfKind } from "./kinds.ts";
import type { Language } from "./language.ts";
import { TYPESCRIPT_LAYOUTS } from "./layouts.ts";
import { loadPaletteService } from "./palette.ts";

/**
 * TypeScript, with TSX, JavaScript and JSX as dialects chosen by file extension: parsed by the TypeScript compiler into a lossless tree, checked by its language service.
 */
export const typescriptLanguage: Language = {
  assets: [],
  blockLayouts: TYPESCRIPT_LAYOUTS,
  canonicalPrinter: {
    comments: {
      line: "//",
      opens: /^(?:\/\/|\/\*|\*)/,
      sameLine: /^[\t ]*(?:\/\/[^\n]*|\/\*(?:(?!\*\/)[^\n])*\*\/[\t ]*)(?=\n)/,
    },
    indentUnit: DEFAULT_INDENT_UNIT,
    spaceBetween,
  },
  categoryOf,
  extensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"],
  id: "ts",
  kindNames: SYNTAX_KIND_NAMES,
  // The TypeScript compiler is plain JavaScript, imported with the module, so there is nothing to load.
  load: async () => {
    // Nothing to load.
  },
  paletteSource: loadPaletteService,
  parse: parseToCst,
  print: printCst,
  syntax: {
    defaultSeparator: "CommaToken",
    editableCategories: new Set(["literal", "template"]),
    fileKind: "SourceFile",
    invisibleTokens: new Set(["EndOfFileToken"]),
    listKind: "SyntaxList",
    listOpeners: new Set(["LessThanToken", "OpenBraceToken", "OpenBracketToken", "OpenParenToken"]),
    memberAccess: new Set(["DotToken", "QuestionDotToken"]),
    namingOwners: new Set([
      "BreakStatement",
      "ClassExpression",
      "ContinueStatement",
      "FunctionExpression",
      "LabeledStatement",
      "MetaProperty",
    ]),
    operandKinds: new Set([
      "FalseKeyword",
      "Identifier",
      "NullKeyword",
      "PrivateIdentifier",
      "SuperKeyword",
      "ThisKeyword",
      "TrueKeyword",
    ]),
    operatorOwners: new Set([
      "BinaryExpression",
      "PostfixUnaryExpression",
      "PrefixUnaryExpression",
    ]),
    separatorText: new Map([
      ["AmpersandToken", "&"],
      ["BarToken", "|"],
      ["CommaToken", ","],
      ["SemicolonToken", ";"],
    ]),
    statementBrackets: new Set(["CloseBraceToken", "OpenBraceToken"]),
    statementOpeners: new Set(["ColonToken", "OpenBraceToken"]),
    statementOwners: new Set([
      "Block",
      "CaseBlock",
      "CaseClause",
      "ClassDeclaration",
      "ClassExpression",
      "DefaultClause",
      "InterfaceDeclaration",
      "ModuleBlock",
      "SourceFile",
      "TypeLiteral",
    ]),
    statementTerminators: new Set(["SemicolonToken"]),
    valueIntroducers: new Set(["ColonToken", "EqualsToken"]),
  },
  syntaxErrors: syntaxErrorsOf,
  title: "TypeScript",
  tokenText: textOfKind,
};
