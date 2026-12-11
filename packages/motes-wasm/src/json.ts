/**
 * JSON text for the engine: `JSON.stringify` with `-0` kept as `-0.0`, which `JSON.stringify` writes as `0`. The engine reads every number back to the bits it was written from, so a value or metric of `-0` reaches it unchanged.
 */

/**
 * Writes a plain value as JSON text, keeping `-0`. Properties that are `undefined` are left out and a number that is not finite is written as `null`, as `JSON.stringify` does; the engine refuses both where a number is required.
 * @param value - Plain data: objects, arrays, strings, numbers, booleans and `null`.
 * @returns The JSON text.
 */
export function toEngineJson(value: unknown): string {
  if (typeof value === "number") {
    return Object.is(value, -0) ? "-0.0" : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item: unknown) => toEngineJson(item)).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const members = Object.entries(value)
      .filter(([, member]) => member !== undefined)
      .map(([key, member]) => `${JSON.stringify(key)}:${toEngineJson(member)}`);

    return `{${members.join(",")}}`;
  }

  return JSON.stringify(value);
}
