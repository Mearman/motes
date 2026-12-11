import { PYTHON_GRAMMAR, TREE_SITTER_RUNTIME } from "@mearman/motes/blocks";
import type { LoadAsset } from "@mearman/motes/blocks";
import pythonGrammarUrl from "tree-sitter-python/tree-sitter-python.wasm?url";
import treeSitterRuntimeUrl from "web-tree-sitter/web-tree-sitter.wasm?url";

/** Where the build serves each file a language loads; Vite copies them into the build, and the service worker precaches them with the shell. */
const URLS = new Map([
  [PYTHON_GRAMMAR, pythonGrammarUrl],
  [TREE_SITTER_RUNTIME, treeSitterRuntimeUrl],
]);

/**
 * Fetches a file a language's parser loads from the app's own assets.
 * @param path - The file's path in its package, from the language's `assets`.
 * @returns The file's bytes.
 * @throws Error when the app does not serve the file or the fetch fails.
 */
export const loadLanguageAsset: LoadAsset = async (path) => {
  const url = URLS.get(path);
  if (url === undefined) {
    throw new Error(`the app does not serve ${path}`);
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`fetching ${path} failed with status ${String(response.status)}`);
  }

  return new Uint8Array(await response.arrayBuffer());
};
