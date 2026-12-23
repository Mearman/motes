import type { CodeLanguage } from "../document-editor/controller.ts";
import { findModel } from "../catalogue.ts";

/** The examples written as code outside the block dialect, by file name, each loaded when it is opened. */
const SOURCES = import.meta.glob<string>("../../../examples/*/model/*", {
  import: "default",
  query: "?raw",
});

/** A model written as code outside the block dialect, which opens in the code view alone. */
export interface CodeExample {
  /** The library model it writes, by its title. */
  readonly title: string;
  readonly language: CodeLanguage;
  readonly load: () => Promise<string>;
}

/** Where the library's files are, which names an example by its language and the model it writes. */
const EXAMPLE_PATH =
  /\/examples\/(?<language>python|typescript)\/model\/(?<name>[^/]+)\.(?:py|ts)$/u;

/** Every example written as code. */
export const CODE_EXAMPLES: readonly CodeExample[] = Object.entries(SOURCES).map(([path, load]) => {
  const { language, name } = EXAMPLE_PATH.exec(path)?.groups ?? {};
  const model = name === undefined ? undefined : findModel(name.replaceAll("_", "-"));
  if (model === undefined || (language !== "python" && language !== "typescript")) {
    throw new Error(`the example ${path} names no model of the library`);
  }

  return { language, load, title: model.title };
});
