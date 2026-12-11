import type { Language } from "./language.ts";
import { pythonLanguage } from "./python.ts";
import { typescriptLanguage } from "./typescript.ts";

/** Every language the block editor can show. */
export const languages: readonly Language[] = [typescriptLanguage, pythonLanguage];

/**
 * The language of a file, chosen by its extension.
 * @param name - A file name.
 * @returns The language whose extensions include the name's, or `undefined` when none reads it.
 */
export function languageFor(name: string): Language | undefined {
  return languages.find((language) =>
    language.extensions.some((extension) => name.endsWith(extension)),
  );
}
