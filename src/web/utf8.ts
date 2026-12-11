import LEADS from "./utf8-leads.json" with { type: "json" };

/** A lead byte of a multi-byte sequence: the bits that identify it (`mask` selects them, `mark` is their value), how many bytes the sequence has, which bits of the lead carry the code point, and the smallest code point that needs this many bytes (anything below is an overlong encoding). */
interface Lead {
  readonly length: number;
  readonly mark: number;
  readonly mask: number;
  readonly min: number;
  readonly payload: number;
}

const ASCII_MAX = 0x7f;
const CONTINUATION_MARK = 0x80;
const CONTINUATION_MASK = 0xc0;
const CONTINUATION_PAYLOAD = 0x3f;
const CONTINUATION_BITS = 6;
const SURROGATE_FIRST = 0xd800;
const SURROGATE_LAST = 0xdfff;
const CODE_POINT_MAX = 0x10ffff;
const BYTE_MASK = 0xff;

function leadFor(codePoint: number): Lead {
  const lead = LEADS.find((candidate, index) => {
    const next = LEADS[index + 1];

    return next === undefined || codePoint < next.min;
  });
  if (lead === undefined) {
    throw new RangeError("no lead byte for the code point");
  }

  return lead;
}

/**
 * Encodes text as UTF-8, with no dependency on `TextEncoder` so it runs wherever the library does.
 * @param text - Text with no unpaired surrogate.
 * @returns The bytes.
 * @throws RangeError when the text holds an unpaired surrogate.
 */
export function utf8Encode(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint >= SURROGATE_FIRST && codePoint <= SURROGATE_LAST) {
      throw new RangeError("the text holds an unpaired surrogate");
    }
    if (codePoint <= ASCII_MAX) {
      bytes.push(codePoint);
      continue;
    }
    const lead = leadFor(codePoint);
    const continuations = lead.length - 1;
    bytes.push(lead.mark | (codePoint >>> (CONTINUATION_BITS * continuations)));
    for (let index = continuations - 1; index >= 0; index--) {
      bytes.push(
        CONTINUATION_MARK | ((codePoint >>> (CONTINUATION_BITS * index)) & CONTINUATION_PAYLOAD),
      );
    }
  }

  return Uint8Array.from(bytes);
}

/**
 * Decodes UTF-8 strictly.
 * @param bytes - The bytes.
 * @returns The text.
 * @throws RangeError on a truncated or overlong sequence, a stray continuation byte, a surrogate or a code point above U+10FFFF.
 */
export function utf8Decode(bytes: Uint8Array): string {
  const parts: string[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const first = (bytes[offset] ?? 0) & BYTE_MASK;
    offset += 1;
    if (first <= ASCII_MAX) {
      parts.push(String.fromCodePoint(first));
      continue;
    }
    const lead = LEADS.find((candidate) => (first & candidate.mask) === candidate.mark);
    if (lead === undefined) {
      throw new RangeError("invalid UTF-8 lead byte");
    }
    let codePoint = first & lead.payload;
    for (let index = 1; index < lead.length; index++) {
      const next = bytes[offset];
      if (next === undefined || (next & CONTINUATION_MASK) !== CONTINUATION_MARK) {
        throw new RangeError("truncated UTF-8 sequence");
      }
      codePoint = (codePoint << CONTINUATION_BITS) | (next & CONTINUATION_PAYLOAD);
      offset += 1;
    }
    if (
      codePoint < lead.min ||
      codePoint > CODE_POINT_MAX ||
      (codePoint >= SURROGATE_FIRST && codePoint <= SURROGATE_LAST)
    ) {
      throw new RangeError("invalid UTF-8 code point");
    }
    parts.push(String.fromCodePoint(codePoint));
  }

  return parts.join("");
}
