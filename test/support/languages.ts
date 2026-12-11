import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { languages } from "../../src/blocks/index.ts";
import type { LoadAsset } from "../../src/blocks/index.ts";

const resolve = createRequire(import.meta.url).resolve;

/**
 * Reads a language's asset from the installed npm package that ships it, as the tests' edge.
 * @param path - The file's path inside its package, such as `web-tree-sitter/web-tree-sitter.wasm`.
 * @returns The file's bytes.
 */
export const loadAsset: LoadAsset = async (path) => new Uint8Array(await readFile(resolve(path)));

/**
 * Loads every registered language, so their parsers are ready before a test uses them.
 * @returns A promise that resolves when all are loaded.
 */
export async function loadLanguages(): Promise<void> {
  await Promise.all(languages.map(async (language) => language.load(loadAsset)));
}
