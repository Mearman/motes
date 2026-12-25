import { readFileSync } from "node:fs";
import { join } from "node:path";
import { newOwnExperimentHash } from "../../app/src/route.ts";
import { deflateCodec, encodeState, ENGINE_MAJOR_VERSION } from "../../src/web/index.ts";
import { diskTemplates } from "../../test/support/documents.ts";
import type { ViewerState } from "../../src/web/index.ts";

/** The seed a link to a model written as code holds. */
export const CODE_SEED = 7;
/** The tick a link to a model written as code holds: the tick the world opens at. */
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

/** What a worker's realm offers that reaches past the worker: the site's storage, the network and other workers. The test names them on its own, so a capability the app forgets to take away still fails it. */
const OUTWARD = [
  "BroadcastChannel",
  "EventSource",
  "SharedWorker",
  "WebSocket",
  "WebTransport",
  "Worker",
  "XMLHttpRequest",
  "caches",
  "fetch",
  "indexedDB",
] as const;
/** What the browser's navigator offers that reaches the site's storage or its service worker. */
const OUTWARD_NAVIGATOR = ["serviceWorker", "storage"] as const;

/**
 * The Game of Life's code with lines after its import that stop it building while any outward capability is in reach, naming each: a link's code that runs where it can reach the site's storage or the network never builds a world.
 * @param language - The code's language.
 * @returns The code.
 */
export function probedSource(language: keyof typeof CODE_SOURCES): string {
  const source = CODE_SOURCES[language];
  if (language === "python") {
    const probe = [
      "import js",
      "",
      `_reached = [n for n in ${JSON.stringify(OUTWARD)} if hasattr(js, n)] + [`,
      `    "navigator." + n for n in ${JSON.stringify(OUTWARD_NAVIGATOR)} if hasattr(js.navigator, n)`,
      "]",
      "if _reached:",
      '    raise RuntimeError("the code reaches " + ", ".join(_reached))',
      "",
    ].join("\n");

    return source.replace(/^(from motes\.model import .*)$/mu, `$1\n${probe}`);
  }
  const probe = [
    `const reached = [...${JSON.stringify(OUTWARD)}.filter((name) => name in globalThis), ...${JSON.stringify(OUTWARD_NAVIGATOR)}.filter((name) => name in navigator).map((name) => \`navigator.\${name}\`)];`,
    "if (reached.length > 0) {",
    '  throw new Error(`the code reaches ${reached.join(", ")}`);',
    "}",
  ].join("\n");

  return source.replace(
    /^(import \{[^}]*\} from "@mearman\/motes-wasm\/model";)$/mu,
    `$1\n${probe}`,
  );
}

/** The heading of a page that opens a model written as code before its code has run, by the language. */
export const CODE_HEADINGS = {
  python: "Model written in Python",
  typescript: "Model written in TypeScript",
} as const;

/** What a link to code carries in place of the Game of Life at its own values. */
interface CodeLinkOptions {
  /** The code, the Game of Life's as written unless given. */
  readonly source?: string;
  /** The tick the link holds, {@link CODE_TICKS} unless given. */
  readonly tick?: number;
  /** The parameter values the link holds; those it leaves out are the model's own. */
  readonly values?: ViewerState["values"];
}

/**
 * The fragment of a link that carries a model's code at the seed above, with the plane's first layer and the model's own values unless others are given, as a link made elsewhere would hold them.
 * @param language - The language of the Game of Life's code the link carries.
 * @param options - What the link carries instead of the Game of Life at its own values.
 * @returns The fragment, starting with `#`.
 */
export async function codeLink(
  language: keyof typeof CODE_SOURCES,
  options: CodeLinkOptions = {},
): Promise<string> {
  const { source = CODE_SOURCES[language], tick = CODE_TICKS, values = {} } = options;
  const state: ViewerState = {
    engine: ENGINE_MAJOR_VERSION,
    model: { kind: "source", source },
    seed: CODE_SEED,
    tick,
    values,
    view: { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer: 0 },
  };

  return `${RUN_PREFIX}${await encodeState(state, deflateCodec, diskTemplates)}`;
}

/**
 * The fragment of a link that begins an experiment on the Game of Life's code.
 * @param language - The code's language.
 * @returns The fragment, starting with `#`.
 */
export async function ownExperimentLink(language: keyof typeof CODE_SOURCES): Promise<string> {
  return newOwnExperimentHash((await codeLink(language)).slice(RUN_PREFIX.length));
}
