import { describe, expect, it } from "vitest";
import {
  DOCUMENT_VERSION,
  LinkPayloadError,
  MAX_COMPRESSED_BYTES,
  MAX_LINK_PAYLOAD_CHARACTERS,
  canonicalJson,
  checkDocument,
  decodeDocumentPayload,
  deflateBound,
  documentHash,
  encodeDocumentPayload,
  payloadCharactersBound,
} from "../src/document/index.ts";
import type { MotesDocument } from "../src/document/index.ts";
import { base64urlEncode } from "../src/web/base64url.ts";
import { deflateCodec } from "../src/web/deflate-codec.ts";
import { utf8Encode } from "../src/web/utf8.ts";
import { documentFixtures, fixture, withValue } from "./support/documents.ts";

/** The most characters one comment of a synthetic document holds. */
const COMMENT_LENGTH = 40;
/** The multiplier and increment of the linear congruential generator that makes the synthetic comments incompressible enough to test the bound; its modulus is 2 to the 32. */
const LCG_MULTIPLIER = 1_664_525;
const LCG_INCREMENT = 1_013_904_223;
const LCG_BITS = 32;
const LCG_MODULUS = 2 ** LCG_BITS;
/** Four base64url characters carry three bytes. */
const GROUP_CHARACTERS = 4;
const GROUP_BYTES = 3;
/** Comments in a synthetic document that still fits a link. */
const NOISY_COMMENTS = 40;
/** Input lengths around the thresholds of the deflate bound. */
const SHORT = 64;
const MEDIUM = 1000;
const LONG = 100_000;
const INPUT_LENGTHS = [0, 1, SHORT, MEDIUM, LONG];
const LETTERS = 26;
const FIRST_LETTER = 97;
/** Comments in the document that is too large for a link. */
const OVERSIZE_COMMENTS = 400;

function documentOf(raw: unknown): MotesDocument {
  const result = checkDocument(raw);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.document;
}

/** A document whose comments are pseudo-random letters, which deflate cannot shrink much. */
function noisy(comments: number): MotesDocument {
  let state = 1;
  const next = (): number => {
    state = (state * LCG_MULTIPLIER + LCG_INCREMENT) % LCG_MODULUS;

    return state;
  };
  const lines = Array.from({ length: comments }, () =>
    Array.from({ length: COMMENT_LENGTH }, () =>
      String.fromCodePoint(FIRST_LETTER + (next() % LETTERS)),
    ).join(""),
  );

  return documentOf(
    withValue(fixture("life", DOCUMENT_VERSION), ["setup", "trivia"], { c: lines }),
  );
}

describe("the limits of a link", () => {
  it("derive from the length an address safely holds", () => {
    expect(MAX_COMPRESSED_BYTES).toBe(
      (MAX_LINK_PAYLOAD_CHARACTERS / GROUP_CHARACTERS) * GROUP_BYTES,
    );
    expect(base64urlEncode(new Uint8Array(MAX_COMPRESSED_BYTES)).length).toBe(
      MAX_LINK_PAYLOAD_CHARACTERS,
    );
  });
});

/**
 * How many characters a document needs in a link: its canonical form compressed and written in base64url, as `encodeDocumentPayload` writes it before checking the length.
 * @param document - The document.
 * @returns The characters.
 */
async function linkCharacters(document: MotesDocument): Promise<number> {
  return base64urlEncode(await deflateCodec.compress(utf8Encode(canonicalJson(document)))).length;
}

describe("the payload of a document", () => {
  for (const { name, raw } of documentFixtures()) {
    // A document that needs more characters than a link holds, as the three tiers of heavens-river do, is refused with the length it needs; every other is linked and read back as it was.
    it(`round trips ${name} to the same document, or refuses it for the length it needs`, async () => {
      const document = documentOf(raw);
      const needed = await linkCharacters(document);
      if (needed > MAX_LINK_PAYLOAD_CHARACTERS) {
        await expect(encodeDocumentPayload(document, deflateCodec)).rejects.toThrow(
          new LinkPayloadError(
            `The document needs ${String(needed)} characters in a link, and a link holds at most ${String(MAX_LINK_PAYLOAD_CHARACTERS)}.`,
          ),
        );

        return;
      }
      const payload = await encodeDocumentPayload(document, deflateCodec);
      const result = await decodeDocumentPayload(payload, deflateCodec);
      expect(result.ok ? documentHash(result.document) : result.diagnostics).toBe(
        documentHash(document),
      );
      expect(result.ok ? canonicalJson(result.document) : "").toBe(canonicalJson(document));
      const canonicalBytes = utf8Encode(canonicalJson(document)).length;
      expect(payload.length).toBeLessThanOrEqual(payloadCharactersBound(canonicalBytes));
    });
  }

  it("stays within the bound however little the text compresses", async () => {
    const document = noisy(NOISY_COMMENTS);
    const payload = await encodeDocumentPayload(document, deflateCodec);
    const canonicalBytes = utf8Encode(canonicalJson(document)).length;
    expect(payload.length).toBeLessThanOrEqual(payloadCharactersBound(canonicalBytes));
  });

  it("bounds the deflate stream above the input for any input length", () => {
    for (const bytes of INPUT_LENGTHS) {
      expect(deflateBound(bytes)).toBeGreaterThanOrEqual(bytes);
    }
  });

  it("refuses to encode a document too large for a link", async () => {
    await expect(encodeDocumentPayload(noisy(OVERSIZE_COMMENTS), deflateCodec)).rejects.toThrow(
      LinkPayloadError,
    );
  });

  it("refuses a payload longer than a link holds, before reading it", async () => {
    await expect(
      decodeDocumentPayload("A".repeat(MAX_LINK_PAYLOAD_CHARACTERS + 1), deflateCodec),
    ).rejects.toThrow(LinkPayloadError);
  });

  it("refuses text that is not base64url or not deflate or not JSON", async () => {
    await expect(decodeDocumentPayload("not base64url!", deflateCodec)).rejects.toThrow(
      LinkPayloadError,
    );
    await expect(decodeDocumentPayload("AAAA", deflateCodec)).rejects.toThrow(LinkPayloadError);
    const notJson = base64urlEncode(await deflateCodec.compress(utf8Encode("{")));
    await expect(decodeDocumentPayload(notJson, deflateCodec)).rejects.toThrow(LinkPayloadError);
  });

  it("returns findings, not an exception, for JSON that is not a valid document", async () => {
    const payload = base64urlEncode(await deflateCodec.compress(utf8Encode('{"v":1}')));
    const result = await decodeDocumentPayload(payload, deflateCodec);
    expect(result.ok).toBe(false);
  });
});
