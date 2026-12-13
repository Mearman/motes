import { base64urlDecode, base64urlEncode } from "../web/base64url.ts";
import { utf8Decode, utf8Encode } from "../web/utf8.ts";
import { canonicalJson } from "./canonical.ts";
import { checkDocument } from "./check.ts";
import type { ByteCodec } from "../web/url-state.ts";
import type { CheckResult } from "./check.ts";
import type { MotesDocument } from "./schema.ts";

/**
 * The most characters a link's document segment may have. RFC 9110 section 4.1 recommends that every sender and recipient support URIs of at least 8000 octets, so a link within it survives the servers, proxies and chat clients a shared address passes through.
 */
export const MAX_LINK_PAYLOAD_CHARACTERS = 8000;

/** Bits a base64url character carries, and bits in a byte: four characters hold three bytes. */
const CHARACTER_BITS = 6;
const BYTE_BITS = 8;

/** The most bytes of compressed data a payload of the longest allowed length decodes to. */
export const MAX_COMPRESSED_BYTES = Math.floor(
  (MAX_LINK_PAYLOAD_CHARACTERS * CHARACTER_BITS) / BYTE_BITS,
);

/** The most a deflate stream can expand: zlib's documented limit is 1032 bytes out for each byte in. */
const DEFLATE_MAX_EXPANSION = 1032;

/** The most bytes a link's canonical JSON may inflate to: what the longest allowed payload can hold at deflate's largest ratio, which bounds what a hostile link can make the decoder allocate. */
export const MAX_INFLATED_BYTES = MAX_COMPRESSED_BYTES * DEFLATE_MAX_EXPANSION;

/** The bytes zlib's `deflateBound` adds for any settings: one eighth, one sixty-fourth and a constant of the input. */
const BOUND_EIGHTHS = 8;
const BOUND_SIXTY_FOURTHS = 64;
const BOUND_CONSTANT = 5;

/**
 * The most bytes a raw deflate stream of `bytes` input bytes can have, whatever the level or the implementation: zlib's own bound for any settings (`sourceLen + (sourceLen + 7 >> 3) + (sourceLen + 63 >> 6) + 5`).
 * @param bytes - The length of the input.
 * @returns The bound.
 */
export function deflateBound(bytes: number): number {
  return (
    bytes +
    Math.ceil(bytes / BOUND_EIGHTHS) +
    Math.ceil(bytes / BOUND_SIXTY_FOURTHS) +
    BOUND_CONSTANT
  );
}

/**
 * The most characters the payload of a document of a given canonical size can have, whatever it holds: the deflate bound of its bytes, in base64url.
 * @param canonicalBytes - The UTF-8 length of the document's canonical JSON.
 * @returns The bound.
 */
export function payloadCharactersBound(canonicalBytes: number): number {
  return Math.ceil((deflateBound(canonicalBytes) * BYTE_BITS) / CHARACTER_BITS);
}

/** A payload that cannot be a link's document: too long, not base64url or deflate, or not JSON. */
export class LinkPayloadError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "LinkPayloadError";
  }
}

/**
 * Encodes a document as the segment a link carries: its canonical JSON, block positions included, deflated and written as base64url. Data, never code: the reader validates it and prints the code itself.
 * @param document - A valid document.
 * @param codec - The compression, injected so this module depends on no global.
 * @returns The segment.
 * @throws LinkPayloadError when the segment would exceed `MAX_LINK_PAYLOAD_CHARACTERS`.
 */
export async function encodeDocumentPayload(
  document: MotesDocument,
  codec: Readonly<ByteCodec>,
): Promise<string> {
  const text = base64urlEncode(await codec.compress(utf8Encode(canonicalJson(document))));
  if (text.length > MAX_LINK_PAYLOAD_CHARACTERS) {
    throw new LinkPayloadError(
      `The document needs ${String(text.length)} characters in a link, and a link holds at most ${String(MAX_LINK_PAYLOAD_CHARACTERS)}.`,
    );
  }

  return text;
}

/**
 * Reads the segment of a link back into a document, checking it as `checkDocument` does.
 * @param text - The segment.
 * @param codec - The decompression.
 * @returns The valid document, or the findings.
 * @throws LinkPayloadError when the text is too long, is not canonical base64url, inflates past `MAX_INFLATED_BYTES`, or is not JSON.
 */
export async function decodeDocumentPayload(
  text: string,
  codec: Readonly<ByteCodec>,
): Promise<CheckResult> {
  if (text.length > MAX_LINK_PAYLOAD_CHARACTERS) {
    throw new LinkPayloadError(
      `The payload has ${String(text.length)} characters, and a link holds at most ${String(MAX_LINK_PAYLOAD_CHARACTERS)}.`,
    );
  }
  let inflated: Uint8Array;
  try {
    inflated = await codec.decompress(base64urlDecode(text));
  } catch (error) {
    throw new LinkPayloadError(
      error instanceof Error ? error.message : "The payload is not compressed data.",
    );
  }
  if (inflated.length > MAX_INFLATED_BYTES) {
    throw new LinkPayloadError(
      `The payload inflates to ${String(inflated.length)} bytes, more than the ${String(MAX_INFLATED_BYTES)} a link can hold.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Decode(inflated));
  } catch {
    throw new LinkPayloadError("The payload is not JSON.");
  }

  return checkDocument(parsed);
}
