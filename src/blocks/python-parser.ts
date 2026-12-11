import type { Language as Grammar, Parser } from "web-tree-sitter";
import type { LoadAsset } from "./language.ts";

/** The tree-sitter runtime, compiled to WebAssembly, by its path in the `web-tree-sitter` package. */
export const TREE_SITTER_RUNTIME = "web-tree-sitter/web-tree-sitter.wasm";
/** The Python grammar, compiled to WebAssembly, by its path in the `tree-sitter-python` package. */
export const PYTHON_GRAMMAR = "tree-sitter-python/tree-sitter-python.wasm";

/**
 * A kind of node the grammar's parse table can produce, as the grammar names it.
 */
export interface GrammarKind {
  /** The node type: a rule name such as `if_statement` for a named node, the token's text such as `if` for an anonymous one. */
  readonly type: string;
  /** Whether the grammar names the node (a rule or a named token) rather than writing it as literal text. */
  readonly named: boolean;
}

/** The loaded parser and the grammar's table of node kinds. */
export interface PythonParser {
  readonly parser: Parser;
  /** Every visible node kind of the grammar's parse table, each once, in the table's order. */
  readonly kinds: readonly GrammarKind[];
}

let loading: Promise<PythonParser> | undefined;
let loaded: PythonParser | undefined;

/**
 * Reads the visible node kinds from a grammar's parse table: hidden rules (whose names start with `_`), supertypes and the scanner's own tokens such as the indentation tokens are left out, and a kind listed several times (the table lists a kind once per state that produces it) is kept once.
 * @param grammar - The grammar.
 * @returns The kinds in the table's order.
 */
function kindsOf(grammar: Grammar): readonly GrammarKind[] {
  const seen = new Set<string>();
  const kinds: GrammarKind[] = [];
  for (let id = 0; id < grammar.nodeTypeCount; id++) {
    const type = grammar.nodeTypeForId(id);
    const named = grammar.nodeTypeIsNamed(id);
    const key = `${String(named)}:${String(type)}`;
    if (type !== null && grammar.nodeTypeIsVisible(id) && !seen.has(key)) {
      seen.add(key);
      kinds.push({ named, type });
    }
  }

  return kinds;
}

async function instantiate(loadAsset: LoadAsset): Promise<PythonParser> {
  const [treeSitter, runtime, grammarBytes] = await Promise.all([
    import("web-tree-sitter"),
    loadAsset(TREE_SITTER_RUNTIME),
    loadAsset(PYTHON_GRAMMAR),
  ]);
  // The runtime is handed its bytes, so it never fetches or reads a file itself, and a locator that names the file as it is, so it never resolves a URL against its own module's location, which a script bundled into a page does not have.
  await treeSitter.Parser.init({ locateFile: (file: string) => file, wasmBinary: runtime });
  const grammar = await treeSitter.Language.load(grammarBytes);
  const parser = new treeSitter.Parser();
  parser.setLanguage(grammar);

  return { kinds: kindsOf(grammar), parser };
}

/**
 * Loads tree-sitter and its Python grammar, once however often it is called.
 * @param loadAsset - Fetches {@link TREE_SITTER_RUNTIME} and {@link PYTHON_GRAMMAR}.
 * @returns A promise that resolves when {@link pythonParser} is ready, and rejects with the error of a file that did not load.
 */
export async function loadPythonParser(loadAsset: LoadAsset): Promise<void> {
  // A failed load is forgotten, so the next call tries again rather than failing for good.
  loading ??= instantiate(loadAsset).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  loaded = await loading;
}

/**
 * The loaded Python parser.
 * @returns The parser and the grammar's kinds.
 * @throws Error when {@link loadPythonParser} has not resolved yet.
 */
export function pythonParser(): PythonParser {
  if (loaded === undefined) {
    throw new Error("the Python parser is not loaded: await pythonLanguage.load(loadAsset) first");
  }

  return loaded;
}
