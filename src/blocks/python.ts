import { printCst } from "./cst.ts";
import type { Language } from "./language.ts";
import { parsePython, pythonSyntaxErrors } from "./python-cst.ts";
import { pythonSpaceBetween } from "./python-format.ts";
import {
  PYTHON_END_KIND,
  PYTHON_LIST_KIND,
  pythonCategoryOf,
  pythonKindNames,
  pythonTokenText,
} from "./python-kinds.ts";
import { PYTHON_LAYOUTS } from "./python-layouts.ts";
import { loadPythonPalette } from "./python-palette.ts";
import { loadPythonParser, PYTHON_GRAMMAR, TREE_SITTER_RUNTIME } from "./python-parser.ts";

/** PEP 8's indentation of one level. */
const PEP8_INDENT = "    ";

/**
 * Python 3.12, parsed by tree-sitter's Python grammar (compiled to WebAssembly) into a lossless tree, and checked against the stubs of the API it imports.
 */
export const pythonLanguage: Language = {
  assets: [TREE_SITTER_RUNTIME, PYTHON_GRAMMAR],
  blockLayouts: PYTHON_LAYOUTS,
  canonicalPrinter: {
    comments: {
      line: "#",
      opens: /^#/,
      sameLine: /^[\t ]*#[^\n]*(?=\n)/,
    },
    indentUnit: PEP8_INDENT,
    spaceBetween: pythonSpaceBetween,
  },
  categoryOf: pythonCategoryOf,
  extensions: [".py", ".pyi"],
  id: "py",
  // The kinds are read from the grammar's parse table, which exists once the parser has loaded.
  get kindNames(): readonly string[] {
    return pythonKindNames();
  },
  load: loadPythonParser,
  paletteSource: loadPythonPalette,
  parse: parsePython,
  print: printCst,
  syntax: {
    defaultSeparator: "','",
    editableCategories: new Set(["literal"]),
    fileKind: "module",
    invisibleTokens: new Set([PYTHON_END_KIND]),
    listKind: PYTHON_LIST_KIND,
    listOpeners: new Set(["'('", "'['", "'{'"]),
    memberAccess: new Set(["'.'"]),
    namingOwners: new Set([
      "aliased_import",
      "class_definition",
      "dotted_name",
      "function_definition",
      "global_statement",
      "import_from_statement",
      "import_statement",
      "nonlocal_statement",
    ]),
    operandKinds: new Set(["ellipsis", "false", "identifier", "none", "true"]),
    operatorOwners: new Set([
      "augmented_assignment",
      "binary_operator",
      "boolean_operator",
      "comparison_operator",
      "unary_operator",
    ]),
    separatorText: new Map([
      ["','", ","],
      ["';'", ";"],
    ]),
    statementBrackets: new Set(["':'"]),
    statementOpeners: new Set(["':'"]),
    statementOwners: new Set(["block", "module"]),
    statementTerminators: new Set(["';'"]),
    valueIntroducers: new Set(["'='", "':'", "'->'"]),
  },
  syntaxErrors: pythonSyntaxErrors,
  title: "Python",
  tokenText: pythonTokenText,
};
