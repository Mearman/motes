/**
 * Whether a parsed value is a plain object keyed by strings.
 * @param value - The value.
 * @returns Whether it is an object that is neither `null` nor an array.
 */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
