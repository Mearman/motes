import { readFileSync } from "node:fs";
import { join } from "node:path";

/** One member of the API in both languages: the table every language's tests are generated from, so a member added to one without the other fails. */
export interface Row {
  readonly scope: string;
  readonly typescript: string;
  readonly python: string;
}

/** A call of a pure function and what it returns. */
export interface PureCase {
  readonly args: readonly unknown[];
  readonly result?: unknown;
  /** Whether the call is refused with a `RangeError` (a `ValueError` in Python). */
  readonly throws?: boolean;
}

/** A member that spends work: called with `size` elements (or passes), it spends `steps` of the tick's budget. `without` is given half as many elements to remove as `size`. */
export interface WorkRow extends Row {
  readonly size: number;
  readonly steps: number;
}

export interface Table {
  readonly constants: Readonly<Record<string, number>>;
  readonly members: readonly Row[];
  readonly work: readonly WorkRow[];
  readonly pure: Readonly<Record<string, readonly PureCase[]>>;
}

/**
 * Whether a value is a non-null object, which `in` and property reads then accept.
 * @param value - Any value.
 * @returns True for an object.
 */
function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/**
 * Reads a property of an object that may lack it.
 * @param value - Any value.
 * @param key - The property.
 * @returns The property, or `undefined` for a value that is not an object or lacks it.
 */
function property(value: unknown, key: string): unknown {
  return isObject(value) && key in value ? Reflect.get(value, key) : undefined;
}

/**
 * The arguments of a pure case.
 * @param value - A case.
 * @returns Its arguments, or none when it has none.
 */
function argumentsOf(value: unknown): readonly unknown[] {
  const args: unknown = property(value, "args");

  return Array.isArray(args) ? args : [];
}

/**
 * Reads the table of members.
 * @returns The table.
 * @throws TypeError when the file is not a table.
 */
export function readTable(): Table {
  const text = readFileSync(
    join(import.meta.dirname, "..", "..", "..", "..", "test", "fixtures", "model-api-members.json"),
    "utf8",
  );
  const parsed: unknown = JSON.parse(text);
  const members: unknown = property(parsed, "members");
  const constants: unknown = property(parsed, "constants");
  const pure: unknown = property(parsed, "pure");
  const work: unknown = property(parsed, "work");
  if (
    !Array.isArray(members) ||
    !isObject(constants) ||
    !isObject(pure) ||
    !Array.isArray(work) ||
    !work.every(
      (row: unknown) =>
        typeof property(row, "typescript") === "string" &&
        typeof property(row, "python") === "string" &&
        typeof property(row, "size") === "number" &&
        typeof property(row, "steps") === "number",
    ) ||
    !members.every(
      (row: unknown) =>
        typeof property(row, "scope") === "string" &&
        typeof property(row, "typescript") === "string" &&
        typeof property(row, "python") === "string",
    )
  ) {
    throw new TypeError("model-api-members.json is malformed");
  }

  return {
    constants: Object.fromEntries(
      Object.entries(constants).filter(
        (entry): entry is [string, number] => typeof entry[1] === "number",
      ),
    ),
    members: members.map((row: Row) => ({
      python: row.python,
      scope: row.scope,
      typescript: row.typescript,
    })),
    work: work.map((row: WorkRow) => ({
      python: row.python,
      scope: "work",
      size: row.size,
      steps: row.steps,
      typescript: row.typescript,
    })),
    pure: Object.fromEntries(
      Object.entries(pure).flatMap(([key, cases]: [string, unknown]) =>
        Array.isArray(cases)
          ? [
              [
                key,
                cases.map((each: unknown) => ({
                  args: argumentsOf(each),
                  result: property(each, "result"),
                  throws: property(each, "throws") === true,
                })),
              ],
            ]
          : [],
      ),
    ),
  };
}

/** The results a JSON table cannot hold as numbers, by the text it writes them as. */
const SPECIAL_RESULTS: Readonly<Record<string, number>> = {
  "-0": -0,
  "-Infinity": Number.NEGATIVE_INFINITY,
  Infinity: Number.POSITIVE_INFINITY,
  NaN: Number.NaN,
};

/**
 * A value of the member table with the numbers it writes as text given as numbers, at any depth.
 * @param value - A JSON value of the table.
 * @returns The value, with `"-0"`, `"Infinity"`, `"-Infinity"` and `"NaN"` as the numbers they name.
 */
export function decoded(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(decoded);
  }

  return typeof value === "string" ? (SPECIAL_RESULTS[value] ?? value) : value;
}
