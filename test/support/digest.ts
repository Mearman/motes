import { fnv1a64 } from "../../src/web/digest.ts";

/**
 * The hash of the exact bit patterns of some doubles.
 * @param values - The numbers.
 * @returns The hash of their IEEE 754 bytes, little-endian.
 */
export function digestDoubles(values: readonly number[]): string {
  const bytes = new Uint8Array(values.length * Float64Array.BYTES_PER_ELEMENT);
  const view = new DataView(bytes.buffer);
  for (const [index, value] of values.entries()) {
    view.setFloat64(index * Float64Array.BYTES_PER_ELEMENT, value, true);
  }

  return fnv1a64(bytes);
}
