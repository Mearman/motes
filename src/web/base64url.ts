const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const SEXTET_BITS = 6;
const SEXTET_MASK = 0x3f;
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
/** Bytes per group and characters per group of base64. */
const GROUP_BYTES = 3;
const GROUP_CHARACTERS = 4;

/**
 * Encodes bytes as unpadded base64url (RFC 4648 section 5), with no dependency on `btoa`.
 * @param bytes - The bytes.
 * @returns The text, using only A-Z, a-z, 0-9, - and _.
 */
export function base64urlEncode(bytes: Uint8Array): string {
  let out = "";
  for (let offset = 0; offset < bytes.length; offset += GROUP_BYTES) {
    const available = Math.min(GROUP_BYTES, bytes.length - offset);
    let group = 0;
    for (let index = 0; index < GROUP_BYTES; index++) {
      group = (group << BYTE_BITS) | (index < available ? (bytes[offset + index] ?? 0) : 0);
    }
    for (let index = 0; index <= available; index++) {
      out += ALPHABET.charAt(
        (group >>> (SEXTET_BITS * (GROUP_CHARACTERS - 1 - index))) & SEXTET_MASK,
      );
    }
  }

  return out;
}

/**
 * Decodes unpadded base64url, accepting only the canonical text `base64urlEncode` produces.
 * @param text - The text.
 * @returns The bytes.
 * @throws RangeError on a character outside the alphabet, an impossible length, or non-zero spare bits.
 */
export function base64urlDecode(text: string): Uint8Array {
  if (text.length % GROUP_CHARACTERS === 1) {
    throw new RangeError("a base64url text cannot have this length");
  }
  const bytes: number[] = [];
  for (let offset = 0; offset < text.length; offset += GROUP_CHARACTERS) {
    const characters = Math.min(GROUP_CHARACTERS, text.length - offset);
    let group = 0;
    for (let index = 0; index < GROUP_CHARACTERS; index++) {
      const value = index < characters ? ALPHABET.indexOf(text.charAt(offset + index)) : 0;
      if (value < 0) {
        throw new RangeError("a character is outside the base64url alphabet");
      }
      group = (group << SEXTET_BITS) | value;
    }
    for (let index = 0; index < characters - 1; index++) {
      bytes.push((group >>> (BYTE_BITS * (GROUP_BYTES - 1 - index))) & BYTE_MASK);
    }
  }
  const decoded = Uint8Array.from(bytes);
  if (base64urlEncode(decoded) !== text) {
    throw new RangeError("the base64url text is not canonical");
  }

  return decoded;
}
