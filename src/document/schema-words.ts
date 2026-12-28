import type * as z from "zod/mini";
import { suggestName } from "./identifiers.ts";

/** The longest text a finding quotes whole. */
const MAX_QUOTED = 40;
const ELLIPSIS = "...";

/** What each type of the schema is called in a finding. */
const TYPE_WORDS: Readonly<Record<string, string>> = {
  array: "a list",
  boolean: "true or false",
  int: "a whole number",
  number: "a number",
  object: "a set of named values",
  record: "a set of named values",
  string: "a text",
};

/** What the size of each type that has one is counted in. */
const COUNTED: Readonly<Record<string, string>> = { array: "entries", string: "characters" };

function typeWords(expected: string): string {
  return TYPE_WORDS[expected] ?? `a value of the type ${expected}`;
}

/** A value as a finding names it: a text in quotes, a number or a truth value as it is written, and anything larger by what it is. */
function valueWords(value: unknown): string {
  if (typeof value === "string") {
    return JSON.stringify(
      value.length > MAX_QUOTED
        ? `${value.slice(0, MAX_QUOTED - ELLIPSIS.length)}${ELLIPSIS}`
        : value,
    );
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  return Array.isArray(value) ? "a list" : value === null ? "null" : "a set of named values";
}

function sizeWords(
  issue: z.core.$ZodIssueTooBig | z.core.$ZodIssueTooSmall,
  bound: string,
): string {
  const counted = COUNTED[issue.origin];

  return counted === undefined
    ? `${valueWords(issue.input)} is not ${bound}.`
    : `This takes ${bound} ${counted}.`;
}

/**
 * Says in plain words what is wrong with a value the document's schema refuses: what the value is and what may stand there, never a pattern or a term of the schema library, whose own words depend on the locale it was given.
 * @param issue - The issue, which holds the value it is about (`reportInput`).
 * @param key - The name of the member the value belongs to, or `undefined` when it is the whole document or an entry of a list.
 * @returns A sentence.
 */
export function issueWords(issue: z.core.$ZodIssue, key: string | undefined): string {
  switch (issue.code) {
    case "invalid_type":
      return issue.input === undefined
        ? `${key ?? "A value"} is missing; it is ${typeWords(issue.expected)}.`
        : `${valueWords(issue.input)} is not ${typeWords(issue.expected)}.`;
    case "invalid_value": {
      const allowed = issue.values.map((value) =>
        typeof value === "string" ? value : String(value),
      );

      return issue.input === undefined
        ? `${key ?? "A value"} is missing; it is one of ${allowed.join(", ")}.`
        : `${valueWords(issue.input)} is not one of ${allowed.join(", ")}.`;
    }
    case "too_small":
      return sizeWords(
        issue,
        `${issue.inclusive === false ? "more than" : "at least"} ${String(issue.minimum)}`,
      );
    case "too_big":
      return sizeWords(
        issue,
        `${issue.inclusive === false ? "less than" : "at most"} ${String(issue.maximum)}`,
      );
    case "invalid_format": {
      const name = suggestName(String(issue.input), issue.pattern);

      return name === undefined
        ? `${valueWords(issue.input)} holds a line break; it is one line of text.`
        : `${valueWords(issue.input)} is not an allowed name; a name here is ${name.rule}${name.instead === undefined ? "" : `, such as ${name.instead}`}.`;
    }
    case "unrecognized_keys":
      return `${issue.keys.join(", ")} ${issue.keys.length === 1 ? "is not a member" : "are not members"} of this part of a document.`;
    case "custom":
    case "invalid_element":
    case "invalid_key":
    case "invalid_union":
    case "not_multiple_of":
      return `${valueWords(issue.input)} is not a value this part of a document can have.`;
    default:
      throw new Error(`Unknown issue ${JSON.stringify(issue satisfies never)}`);
  }
}
