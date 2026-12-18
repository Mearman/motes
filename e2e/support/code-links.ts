import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateCodec, encodeState, ENGINE_MAJOR_VERSION } from "../../src/web/index.ts";
import type { ViewerState } from "../../src/web/index.ts";

/** The seed a link to a model written as code holds. */
export const CODE_SEED = 7;
/** The tick a link to a model written as code holds: the tick the TypeScript world opens at, and the ticks Python runs. */
export const CODE_TICKS = 25;
/** The fragment prefix of a link that holds a state. */
export const RUN_PREFIX = "#/run/";

/** The Game of Life written as code with the model API outside the block dialect, in each language, as a link made elsewhere would carry it. */
export const CODE_SOURCES = {
  python: readFileSync(
    join(import.meta.dirname, "..", "..", "examples", "python", "model", "life.py"),
    "utf8",
  ),
  typescript: readFileSync(
    join(import.meta.dirname, "..", "..", "examples", "typescript", "model", "life.ts"),
    "utf8",
  ),
} as const;

/** The heading of a page that opens a model written as code before its code has run, by the language. */
export const CODE_HEADINGS = {
  python: "Model written in Python",
  typescript: "Model written in TypeScript",
} as const;

/**
 * The fragment of a link that carries a model's code at the seed and tick above, with the model's own values and the plane's first layer, as a link made elsewhere would hold them.
 * @param language - The language of the Game of Life's code the link carries.
 * @returns The fragment, starting with `#`.
 */
export async function codeLink(language: keyof typeof CODE_SOURCES): Promise<string> {
  const state: ViewerState = {
    engine: ENGINE_MAJOR_VERSION,
    model: { kind: "source", source: CODE_SOURCES[language] },
    seed: CODE_SEED,
    tick: CODE_TICKS,
    values: {},
    view: { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer: 0 },
  };

  return `${RUN_PREFIX}${await encodeState(state, deflateCodec)}`;
}
