import type { CstNode } from "./cst.ts";
import type { TokenContext } from "./format.ts";
import type { KindCategory } from "./kinds.ts";
import type { Layout } from "./layouts.ts";
import type { ApiTypes, PaletteService, SourceDiagnostic } from "./palette.ts";

/**
 * How a language writes comments, for the comments a block view adds.
 */
export interface CommentStyle {
  /** What starts a line comment, such as `//` or `#`. */
  readonly line: string;
  /** Matches a line that already opens a comment, which is kept as written. */
  readonly opens: RegExp;
  /** Matches trivia that opens with a comment on the same line as the code before it, up to the line break. */
  readonly sameLine: RegExp;
}

/**
 * The small deterministic printer that spaces tokens made in the block view.
 */
export interface CanonicalPrinter {
  /**
   * The canonical gap between two tokens.
   * @param previous - The token before the gap, or `undefined` at the start of the text.
   * @param next - The token after the gap.
   * @returns The whitespace to put between them; a gap that ends with a line break is followed by the indentation of the statement the next token belongs to, which is how a token such as Python's `else` starts its own line.
   */
  readonly spaceBetween: (previous: TokenContext | undefined, next: TokenContext) => string;
  readonly comments: CommentStyle;
  /** The conventional indentation of one level, used when a source has no indented line to learn from. */
  readonly indentUnit: string;
}

/**
 * The syntax kinds a language's tree uses for the roles the block model gives its parts. Each set names kinds of the language's own syntax tree.
 */
export interface BlockSyntax {
  /** The kind of a list branch, drawn as an input rather than a block. */
  readonly listKind: string;
  /** The kind of the root, whose own statements stand at the margin. */
  readonly fileKind: string;
  /** Tokens never shown: the end of the file. */
  readonly invisibleTokens: ReadonlySet<string>;
  /** Tokens hidden at the end of a statement, such as `;`. */
  readonly statementTerminators: ReadonlySet<string>;
  /** Tokens hidden beside a statement input, such as `{` and `}`. */
  readonly statementBrackets: ReadonlySet<string>;
  /** Tokens that stand for an operand in an expression besides literals: names and value keywords. */
  readonly operandKinds: ReadonlySet<string>;
  /** Tokens after which a name is a member name, such as `.`. */
  readonly memberAccess: ReadonlySet<string>;
  /** Tokens after which a declaration holds a value, such as `=` and `:`. */
  readonly valueIntroducers: ReadonlySet<string>;
  /** Branches whose name tokens are labels or names, never operands. */
  readonly namingOwners: ReadonlySet<string>;
  /** Branches whose list after an opener is a list of statements or members. */
  readonly statementOwners: ReadonlySet<string>;
  /** Tokens that open a list of statements, such as `{` or `:`. */
  readonly statementOpeners: ReadonlySet<string>;
  /** Tokens that open a bracketed list of items, such as `(` and `[`. */
  readonly listOpeners: ReadonlySet<string>;
  /** Categories of token whose text an author edits. */
  readonly editableCategories: ReadonlySet<KindCategory>;
  /** Branches whose operator token is a choice of the author. */
  readonly operatorOwners: ReadonlySet<string>;
  /** The separator put between items added to a bracketed list. */
  readonly defaultSeparator: string;
  /** The text of each separator a list can gain. */
  readonly separatorText: ReadonlyMap<string, string>;
}

/**
 * Fetches a binary file a language loads, such as a parser compiled to WebAssembly.
 * @param path - The file's path inside its npm package, such as `web-tree-sitter/web-tree-sitter.wasm`.
 * @returns The file's bytes.
 */
export type LoadAsset = (path: string) => Promise<Uint8Array>;

/**
 * A programming language the block editor can show: how its text becomes a lossless syntax tree and back, how the tree's kinds are classified and drawn, how new code is spaced, and where the palette and diagnostics come from. The block model, the block definitions, the palette and the editor work through this seam only, so a language is added by implementing it, with no editor code.
 */
export interface Language {
  /** A stable identifier, also the prefix of its block types. */
  readonly id: string;
  /** The name shown to people. */
  readonly title: string;
  /** The file extensions it reads, with their dots, such as `.ts`. */
  readonly extensions: readonly string[];
  /** The package paths of the binary files {@link Language.load} reads; empty for a language whose parser is plain JavaScript. */
  readonly assets: readonly string[];
  /**
   * Loads the parser. Every other member except the plain data (`id`, `title`, `extensions`, `assets`) may be used only once this has resolved, because a parser compiled to WebAssembly is instantiated asynchronously; the files come from the caller, so the language never reaches for a file system or a network itself.
   * @param loadAsset - Fetches each file named in {@link Language.assets}.
   * @returns A promise that resolves when the language is ready; loading again resolves at once.
   */
  readonly load: (loadAsset: LoadAsset) => Promise<void>;
  /**
   * Parses a program into a lossless tree.
   * @param source - The program text.
   * @param name - A file name whose extension may select a dialect.
   * @returns The tree, which {@link Language.print} turns back into `source` exactly.
   */
  readonly parse: (source: string, name: string) => CstNode;
  /**
   * Prints a tree.
   * @param cst - A tree.
   * @returns Its text.
   */
  readonly print: (cst: CstNode) => string;
  /** Every syntax kind the language's tree can hold. */
  readonly kindNames: readonly string[];
  /**
   * The category of a syntax kind, which decides how it is drawn and coloured.
   * @param kind - A name from {@link Language.kindNames}.
   * @returns The category.
   */
  readonly categoryOf: (kind: string) => KindCategory;
  /**
   * The fixed text of a token kind.
   * @param kind - A name from {@link Language.kindNames}.
   * @returns The text, or `undefined` when it varies or the kind is not a token.
   */
  readonly tokenText: (kind: string) => string | undefined;
  /** The hand-designed layouts of the common constructs, by kind. */
  readonly blockLayouts: Readonly<Record<string, Layout>>;
  readonly canonicalPrinter: CanonicalPrinter;
  readonly syntax: BlockSyntax;
  /**
   * Finds where a program does not parse, quickly and without the palette.
   * @param source - The program text.
   * @param name - A file name.
   * @returns The syntax errors in source order.
   */
  readonly syntaxErrors: (source: string, name: string) => readonly SourceDiagnostic[];
  /**
   * Loads what offers completions and diagnostics, lazily so a page that never opens the editor never loads it.
   * @param apiTypes - The declarations programs are checked against.
   * @returns The service.
   */
  readonly paletteSource: (apiTypes: ApiTypes) => Promise<PaletteService>;
}

/**
 * The hand-designed layout of a kind in a language.
 * @param language - The language.
 * @param kind - A syntax kind name.
 * @returns The layout, or `undefined` when the kind uses the generic one.
 */
export function layoutIn(language: Language, kind: string): Layout | undefined {
  return Object.hasOwn(language.blockLayouts, kind) ? language.blockLayouts[kind] : undefined;
}
