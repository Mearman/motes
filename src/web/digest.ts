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
