import { EMPTY_LIST_TYPE } from "./print-context.ts";
import type { Language } from "./print-precedence.ts";
import type { RoutineResult } from "./schema.ts";

/** What a routine's parameter or result is annotated with in each language when it is not a mote or a list of motes. */
export const SCALARS = {
  python: {
    condition: "bool",
    number: "float",
    numbers: EMPTY_LIST_TYPE.python,
    procedure: "None",
  },
  typescript: {
    condition: "boolean",
    number: "number",
    numbers: EMPTY_LIST_TYPE.typescript,
    procedure: "void",
  },
} as const;

/** How each language annotates a mote of a kind and a list of them, by the variable the kind is declared into. */
const OF_A_KIND = {
  python: {
    mote: /^(?<kind>[A-Za-z_][A-Za-z0-9_]*)$/u,
    motes: /^list\[\s*(?<kind>[A-Za-z_][A-Za-z0-9_]*)\s*\]$/u,
  },
  typescript: {
    mote: /^ReturnType<typeof (?<kind>[A-Za-z_][A-Za-z0-9_]*)\.at>$/u,
    motes: /^ReturnType<typeof (?<kind>[A-Za-z_][A-Za-z0-9_]*)\.all>$/u,
  },
} as const;

/** The forms the annotation of a mote or a list of motes takes in each language, for a refusal. */
export const KIND_FORMS = {
  python: "the kind's variable for a mote of a kind, or list[kind] for a list of them",
  typescript:
    "ReturnType<typeof kind.at> for a mote of a kind, or ReturnType<typeof kind.all> for a list of them",
} as const;

/**
 * Reads what a routine's parameter or result is annotated with.
 * @param language - The language.
 * @param annotation - The annotation's text, or `undefined` when there is none.
 * @param kinds - The kinds declared, by the variable that holds each.
 * @returns What it holds, or `undefined` for a procedure's result and for an annotation the dialect does not write.
 */
export function annotated(
  language: Language,
  annotation: string | undefined,
  kinds: ReadonlyMap<string, string>,
): RoutineResult | undefined {
  if (annotation === undefined) {
    return undefined;
  }
  const scalars = SCALARS[language];
  const scalar = (["number", "condition", "numbers"] as const).find(
    (name) => scalars[name] === annotation,
  );
  if (scalar !== undefined) {
    return scalar;
  }
  for (const t of ["mote", "motes"] as const) {
    const kind = kinds.get(OF_A_KIND[language][t].exec(annotation)?.groups?.kind ?? "");
    if (kind !== undefined) {
      return { kind, t };
    }
  }

  return undefined;
}
