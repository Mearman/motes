const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;
const HEX_DIGITS = 16;

/**
 * The 64-bit FNV-1a hash of some bytes as 16 hex digits. Plain integer arithmetic on bytes, so it is identical in every engine and needs no platform API.
 * @param bytes - The bytes to hash.
 * @returns The hash.
 */
export function fnv1a64(bytes: Uint8Array): string {
  let hash = FNV_OFFSET;
  for (const byte of bytes) {
    hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & MASK_64;
  }

  return hash.toString(HEX_DIGITS).padStart(HEX_DIGITS, "0");
}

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
