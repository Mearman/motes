import { base64urlDecode, base64urlEncode } from "../web/base64url.ts";
import { fnv1a64 } from "../web/digest.ts";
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

/** The most bytes one byte of deflate data inflates to: zlib's documented limit of 1032 to 1. */
const MAX_DEFLATE_EXPANSION = 1032;

/**
 * The most characters of canonical JSON a link may open as a document: what a whole document's payload of the longest allowed length can inflate to, so a link relative to a template opens no larger a document than a whole one could.
 */
export const MAX_LINK_DOCUMENT_CHARACTERS = MAX_COMPRESSED_BYTES * MAX_DEFLATE_EXPANSION;

/** The bytes zlib's `deflateBound` adds for any settings: one eighth, one sixty-fourth and a constant of the input. */
const BOUND_EIGHTHS = 8;
const BOUND_SIXTY_FOURTHS = 64;
const BOUND_CONSTANT = 5;

/**
 * The most bytes zlib can write for a raw deflate stream of `bytes` input bytes at any level: its own bound for any settings (`sourceLen + (sourceLen + 7 >> 3) + (sourceLen + 63 >> 6) + 5`).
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
 * Reads the segment of a link back into a document, checking it as `checkDocument` does. The length cap bounds the compressed bytes, and deflate cannot expand a byte past `MAX_DEFLATE_EXPANSION` bytes, so what the decoder inflates is bounded without a check of its own.
 * @param text - The segment.
 * @param codec - The decompression.
 * @returns The valid document, or the findings.
 * @throws LinkPayloadError when the text is too long, is not canonical base64url, is not deflate data, or is not JSON.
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
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Decode(inflated));
  } catch {
    throw new LinkPayloadError("The payload is not JSON.");
  }

  return checkDocument(parsed);
}

/**
 * One step of an edit relative to a template: a run of the template's canonical JSON, as its first index and its length in UTF-16 code units, or text the template does not have.
 */
export type TemplateEditStep = string | readonly [start: number, length: number];

/**
 * The most places in the template a run of the edited document is tried against, beyond the place the last copy ends: it bounds the work per copy whatever the template repeats, and keeping the earliest places keeps the choice the same on every run.
 */
const MAX_COPY_CANDIDATES = 64;

/** A copy step's fields: its first index and its length. */
const COPY_FIELDS = 2;

/**
 * The version of a template an edit is relative to: the hash of the template's canonical JSON, block positions included, which is the text the edit's runs are copied from.
 * @param template - A valid template document.
 * @returns The 64-bit FNV-1a hash of `canonicalJson(template)` as 16 lower-case hex digits.
 */
export function templateVersion(template: MotesDocument): string {
  return fnv1a64(utf8Encode(canonicalJson(template)));
}

/**
 * How many characters two texts share from two places on.
 * @param base - The template's text.
 * @param start - Where the run in the template starts.
 * @param target - The edited document's text.
 * @param position - Where the run in the edited document starts.
 * @returns The length of the common run.
 */
function sharedRun(base: string, start: number, target: string, position: number): number {
  let length = 0;
  while (
    start + length < base.length &&
    position + length < target.length &&
    base.charCodeAt(start + length) === target.charCodeAt(position + length)
  ) {
    length += 1;
  }

  return length;
}

/**
 * The edit that turns a template into a document, over their canonical JSON. From each place in the document it copies the longest run of the template that starts there, trying first where the last copy left off (so text that only changes keeps its place) and then the earliest places with the same opening characters (so a moved or renamed part is found again), and writes as text whatever no run covers. A run is copied only when it is longer than the spelling of the longest copy step in this template, so no copy is longer to write than the text it stands for. The steps are a function of the two texts alone, so the same document always gives the same edit.
 * @param template - The template the document was made from.
 * @param document - The edited document.
 * @returns The steps, in order; joining what they stand for gives `canonicalJson(document)`.
 */
export function templateEdit(
  template: MotesDocument,
  document: MotesDocument,
): readonly TemplateEditStep[] {
  const base = canonicalJson(template);
  const target = canonicalJson(document);
  const shortest = `[${String(base.length)},${String(base.length)}],`.length;
  const places = new Map<string, number[]>();
  for (let start = 0; start + shortest <= base.length; start++) {
    const opening = base.slice(start, start + shortest);
    const found = places.get(opening);
    if (found === undefined) {
      places.set(opening, [start]);
    } else if (found.length < MAX_COPY_CANDIDATES) {
      found.push(start);
    }
  }
  const steps: TemplateEditStep[] = [];
  let text = "";
  let position = 0;
  let expected = 0;
  while (position < target.length) {
    let bestStart = 0;
    let bestLength = 0;
    const candidates = places.get(target.slice(position, position + shortest));
    for (const start of [expected, ...(candidates === undefined ? [] : candidates)]) {
      const length = sharedRun(base, start, target, position);
      // Only a longer run replaces the one found, so the place the last copy left off wins a tie, then the earliest place.
      if (length > bestLength) {
        bestStart = start;
        bestLength = length;
      }
    }
    if (bestLength > shortest) {
      if (text.length > 0) {
        steps.push(text);
        text = "";
      }
      steps.push([bestStart, bestLength]);
      position += bestLength;
      expected = bestStart + bestLength;
    } else {
      text += target.charAt(position);
      position += 1;
      // A changed character takes the place of the template's, so the template is expected to go on after it.
      expected += 1;
    }
  }
  if (text.length > 0) {
    steps.push(text);
  }

  return steps;
}

/**
 * Encodes a document as the segment of a link relative to the template it was made from: the steps of `templateEdit` as JSON, in UTF-8, written as base64url. It is not compressed, so the segment is a function of the template and the document alone and is the same in every engine.
 * @param template - The template the document was made from.
 * @param document - The edited document.
 * @returns The segment.
 * @throws LinkPayloadError when the segment would exceed `MAX_LINK_PAYLOAD_CHARACTERS`, with the message `encodeDocumentPayload` gives.
 */
export function encodeTemplateEdit(template: MotesDocument, document: MotesDocument): string {
  const text = base64urlEncode(utf8Encode(JSON.stringify(templateEdit(template, document))));
  if (text.length > MAX_LINK_PAYLOAD_CHARACTERS) {
    throw new LinkPayloadError(
      `The document needs ${String(text.length)} characters in a link, and a link holds at most ${String(MAX_LINK_PAYLOAD_CHARACTERS)}.`,
    );
  }

  return text;
}

function isCopy(step: unknown, base: string): step is readonly [number, number] {
  if (!Array.isArray(step) || step.length !== COPY_FIELDS) {
    return false;
  }
  const [start, length]: unknown[] = step;

  return (
    typeof start === "number" &&
    typeof length === "number" &&
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(length) &&
    start >= 0 &&
    length > 0 &&
    start + length <= base.length
  );
}

/**
 * Reads the segment `encodeTemplateEdit` writes back into a document, checking it as `checkDocument` does. Only the segment the encoder writes for that document opens, so a document has one link relative to its template.
 * @param text - The segment.
 * @param template - The template the link names, at the version the link names; the caller checks the version with `templateVersion`.
 * @returns The valid document, or the findings.
 * @throws LinkPayloadError when the text is too long, is not canonical base64url of UTF-8 JSON, is not a list of steps within the template, would open a document longer than `MAX_LINK_DOCUMENT_CHARACTERS`, does not rebuild JSON, or is not the segment the encoder writes for the document it rebuilds.
 */
export function decodeTemplateEdit(text: string, template: MotesDocument): CheckResult {
  if (text.length > MAX_LINK_PAYLOAD_CHARACTERS) {
    throw new LinkPayloadError(
      `The payload has ${String(text.length)} characters, and a link holds at most ${String(MAX_LINK_PAYLOAD_CHARACTERS)}.`,
    );
  }
  let steps: unknown;
  try {
    steps = JSON.parse(utf8Decode(base64urlDecode(text)));
  } catch (error) {
    throw new LinkPayloadError(
      error instanceof Error ? error.message : "The edit is not base64url of JSON.",
    );
  }
  if (!Array.isArray(steps)) {
    throw new LinkPayloadError("The edit is not a list of steps.");
  }
  const base = canonicalJson(template);
  const parts: string[] = [];
  let length = 0;
  for (const step of steps) {
    let part: string;
    if (typeof step === "string") {
      part = step;
    } else if (isCopy(step, base)) {
      const [start, run] = step;
      part = base.slice(start, start + run);
    } else {
      throw new LinkPayloadError("A step of the edit is neither text nor a run of the template.");
    }
    length += part.length;
    if (length > MAX_LINK_DOCUMENT_CHARACTERS) {
      throw new LinkPayloadError(
        `The edit opens a document of more than ${String(MAX_LINK_DOCUMENT_CHARACTERS)} characters, more than a link may open.`,
      );
    }
    parts.push(part);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(parts.join(""));
  } catch {
    throw new LinkPayloadError("The edit does not rebuild JSON.");
  }
  const checked = checkDocument(parsed);
  if (checked.ok && encodeTemplateEdit(template, checked.document) !== text) {
    throw new LinkPayloadError("The edit is not written as this app writes it for its document.");
  }

  return checked;
}
