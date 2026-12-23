import { describe, expect, it } from "vitest";
import { listModels } from "@mearman/motes-wasm";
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
  templateEdit,
  templateVersion,
} from "../src/document/index.ts";
import type { MotesDocument } from "../src/document/index.ts";
import { base64urlDecode, base64urlEncode } from "../src/web/base64url.ts";
import { deflateCodec } from "../src/web/deflate-codec.ts";
import {
  decodeState,
  ENGINE_MAJOR_VERSION,
  encodeState,
  UrlStateError,
  UrlStateTemplateError,
} from "../src/web/url-state.ts";
import type { TemplateSource, ViewerState } from "../src/web/url-state.ts";
import { utf8Decode, utf8Encode } from "../src/web/utf8.ts";
import documentLinks from "./fixtures/document-link-reference.json" with { type: "json" };
import {
  diskTemplates,
  documentFixtures,
  fixture,
  noTemplates,
  withValue,
} from "./support/documents.ts";
import { editedTemplate, TEMPLATE_EDITS } from "./support/template-edits.ts";
import { budgetFor } from "./support/test-budget.ts";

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
 * What a link too long by its length says.
 * @param needed - The characters the link would need.
 * @returns The message.
 */
function refusal(needed: number): string {
  return `The document needs ${String(needed)} characters in a link, and a link holds at most ${String(MAX_LINK_PAYLOAD_CHARACTERS)}.`;
}

/**
 * How many characters a document needs in a link: its canonical form compressed and written in base64url, as `encodeDocumentPayload` writes it before checking the length.
 * @param document - The document.
 * @returns The characters.
 */
async function linkCharacters(document: MotesDocument): Promise<number> {
  return base64urlEncode(await deflateCodec.compress(utf8Encode(canonicalJson(document)))).length;
}

describe("the payload of a whole document", () => {
  // The templates of the current version are linked relative to themselves (below); a whole document is the link of a document of a model with no template, such as one an earlier version wrote.
  for (const { name, raw, version } of documentFixtures().filter(
    (entry) => entry.version !== DOCUMENT_VERSION,
  )) {
    it(`round trips ${name} of version ${String(version)} to the same document`, async () => {
      const document = documentOf(raw);
      expect(await linkCharacters(document)).toBeLessThanOrEqual(MAX_LINK_PAYLOAD_CHARACTERS);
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

  it("refuses to encode a document too large for a link, with the length it needs", async () => {
    const document = noisy(OVERSIZE_COMMENTS);
    const needed = await linkCharacters(document);
    expect(needed).toBeGreaterThan(MAX_LINK_PAYLOAD_CHARACTERS);
    await expect(encodeDocumentPayload(document, deflateCodec)).rejects.toThrow(
      new LinkPayloadError(refusal(needed)),
    );
  });

  it("refuses the whole of a template too large for a link, as heavens-river is", async () => {
    await expect(
      encodeDocumentPayload(documentOf(fixture("heavens-river", DOCUMENT_VERSION)), deflateCodec),
    ).rejects.toThrow(LinkPayloadError);
  });

  it("refuses a payload longer than a link holds, before reading it", async () => {
    await expect(
      decodeDocumentPayload("A".repeat(MAX_LINK_PAYLOAD_CHARACTERS + 1), deflateCodec),
    ).rejects.toThrow(LinkPayloadError);
  });

  it("refuses text that is not base64url or not deflate or not JSON", async () => {
    // What the decoder itself says of the text names its parts, which mean nothing to the reader of a link.
    const damaged = "The payload is cut short or damaged.";
    await expect(decodeDocumentPayload("not base64url!", deflateCodec)).rejects.toThrow(damaged);
    await expect(decodeDocumentPayload("AAAA", deflateCodec)).rejects.toThrow(damaged);
    const notJson = base64urlEncode(await deflateCodec.compress(utf8Encode("{")));
    await expect(decodeDocumentPayload(notJson, deflateCodec)).rejects.toThrow(LinkPayloadError);
  });

  it("returns findings, not an exception, for JSON that is not a valid document", async () => {
    const payload = base64urlEncode(await deflateCodec.compress(utf8Encode('{"v":1}')));
    const result = await decodeDocumentPayload(payload, deflateCodec);
    expect(result.ok).toBe(false);
  });
});

/** What linking one edited template costs on an idle host in milliseconds (the edit, the encoding, the reading back and the encoding again), taken as the slowest of repeated runs there, which heavens-river's are. */
const MS_PER_LINK = 2300;
/** A link is the engine's major version, the payload and, for anything but a library model alone, a third segment. */
const SEGMENTS_OF_MODEL = 2;
const SEGMENTS_OF_EDIT = 3;
/** The payload's `d` of an edit relative to a template, and of a whole document. */
const EDIT_FORM = 2;
const WHOLE_FORM = 1;
/** The state an edited template is linked at. */
const LINKED_SEED = 7;
const LINKED_TICK = 12;
/** What a changed template's setup salt becomes, so its version differs from the one a link was made from. */
const CHANGED_SALT = 1;

/**
 * The state of a link to a document of a library model.
 * @param id - The model.
 * @param document - The document.
 * @returns The state.
 */
function linkedState(id: string, document: MotesDocument): ViewerState {
  return {
    engine: ENGINE_MAJOR_VERSION,
    model: { document, id, kind: "document" },
    seed: LINKED_SEED,
    tick: LINKED_TICK,
    values: {},
    view: { axes: [0, 1], cells: true, fixed: [0, 0], hiddenAgents: [], layer: 0 },
  };
}

/**
 * The segments of a link and its payload's JSON.
 * @param text - The link's fragment.
 * @returns The segments and the payload.
 */
function partsOf(text: string): {
  readonly payload: unknown;
  readonly segments: readonly string[];
} {
  const segments = text.split(".");
  const payload: unknown = JSON.parse(utf8Decode(base64urlDecode(segments[1] ?? "")));

  return { payload, segments };
}

/**
 * The canonical JSON of the document a link opens, or what else it opens.
 * @param state - The state the link was read into.
 * @returns The text.
 */
function openedText(state: ViewerState): string {
  return state.model.kind === "document"
    ? canonicalJson(state.model.document)
    : `a ${state.model.kind} model`;
}

describe("a link to an edited template", () => {
  const templates = documentFixtures().filter((entry) => entry.version === DOCUMENT_VERSION);

  it("covers every registered model's template", () => {
    expect(templates.map((entry) => entry.name).toSorted()).toEqual(
      listModels()
        .map((model) => model.id)
        .toSorted(),
    );
  });

  for (const { name, raw } of templates) {
    const template = documentOf(raw);

    for (const edit of TEMPLATE_EDITS) {
      it(
        `carries ${edit.name} of ${name} relative to its template, within a link, and reads back the same document`,
        { timeout: budgetFor(1, MS_PER_LINK) },
        async () => {
          const document = editedTemplate(raw, edit);
          expect(canonicalJson(document)).not.toBe(canonicalJson(template));
          const text = await encodeState(linkedState(name, document), deflateCodec, diskTemplates);
          const { payload, segments } = partsOf(text);
          expect(segments).toHaveLength(SEGMENTS_OF_EDIT);
          expect(payload).toMatchObject({ b: templateVersion(template), d: EDIT_FORM, m: name });
          expect(segments[2]?.length).toBeLessThanOrEqual(MAX_LINK_PAYLOAD_CHARACTERS);

          const decoded = await decodeState(text, deflateCodec, diskTemplates);
          expect(openedText(decoded)).toBe(canonicalJson(document));
          // The same document gives the same link, byte for byte, read back or made again.
          expect(await encodeState(decoded, deflateCodec, diskTemplates)).toBe(text);
          expect(
            await encodeState(
              linkedState(name, editedTemplate(raw, edit)),
              deflateCodec,
              diskTemplates,
            ),
          ).toBe(text);
        },
      );
    }

    it(
      `links ${name} unedited as the model alone`,
      { timeout: budgetFor(1, MS_PER_LINK) },
      async () => {
        const text = await encodeState(linkedState(name, template), deflateCodec, diskTemplates);
        expect(text).toBe(
          await encodeState(
            { ...linkedState(name, template), model: { id: name, kind: "id" } },
            deflateCodec,
            diskTemplates,
          ),
        );
        expect(text.split(".")).toHaveLength(SEGMENTS_OF_MODEL);
      },
    );
  }

  const life = documentOf(fixture("life", DOCUMENT_VERSION));
  const edited = editedTemplate(fixture("life", DOCUMENT_VERSION), {
    apply: (raw) => withValue(raw, ["setup", "salt"], CHANGED_SALT),
    name: "a new salt",
  });

  it("refuses an edit of a template this app has at another version, saying so", async () => {
    const text = await encodeState(linkedState("life", edited), deflateCodec, diskTemplates);
    const changed: TemplateSource = async (id) =>
      id === "life"
        ? Promise.resolve(
            documentOf(withValue(fixture("life", DOCUMENT_VERSION), ["title"], "A later title.")),
          )
        : diskTemplates(id);
    await expect(decodeState(text, deflateCodec, changed)).rejects.toThrow(
      new UrlStateTemplateError("life"),
    );
  });

  it("refuses an edit of a model this app has no template for", async () => {
    const text = await encodeState(linkedState("life", edited), deflateCodec, diskTemplates);
    await expect(decodeState(text, deflateCodec, noTemplates)).rejects.toBeInstanceOf(
      UrlStateError,
    );
  });

  it("says in one sentence that a link's document cannot be read", async () => {
    const text = await encodeState(linkedState("life", edited), deflateCodec, diskTemplates);
    const start = text.lastIndexOf(".") + 1;
    await expect(
      decodeState(`${text.slice(0, start)}not base64url!`, deflateCodec, diskTemplates),
    ).rejects.toThrow(/^The link's document cannot be read: The edit is cut short or damaged\.$/u);
  });

  it("opens only the edit the encoder writes, so a document has one link", async () => {
    const text = await encodeState(linkedState("life", edited), deflateCodec, diskTemplates);
    const [engine, payload] = text.split(".");
    // The whole document as one step of text rebuilds the same document, but is not how the encoder spells it.
    const spelled = base64urlEncode(utf8Encode(JSON.stringify([canonicalJson(edited)])));
    await expect(
      decodeState(`${engine ?? ""}.${payload ?? ""}.${spelled}`, deflateCodec, diskTemplates),
    ).rejects.toBeInstanceOf(UrlStateError);
  });

  it("refuses a step that runs past the template", async () => {
    const text = await encodeState(linkedState("life", edited), deflateCodec, diskTemplates);
    const [engine, payload] = text.split(".");
    const past = base64urlEncode(utf8Encode(JSON.stringify([[0, canonicalJson(life).length + 1]])));
    await expect(
      decodeState(`${engine ?? ""}.${payload ?? ""}.${past}`, deflateCodec, diskTemplates),
    ).rejects.toBeInstanceOf(UrlStateError);
  });

  it("refuses an edit too large for a link, with the length it needs, as a whole document is refused", async () => {
    const document = noisy(OVERSIZE_COMMENTS);
    const needed = base64urlEncode(utf8Encode(JSON.stringify(templateEdit(life, document)))).length;
    expect(needed).toBeGreaterThan(MAX_LINK_PAYLOAD_CHARACTERS);
    await expect(
      encodeState(linkedState("life", document), deflateCodec, diskTemplates),
    ).rejects.toThrow(new LinkPayloadError(refusal(needed)));
  });

  it("links a document whole when its model has no template", async () => {
    const text = await encodeState(linkedState("life", edited), deflateCodec, noTemplates);
    expect(partsOf(text).payload).toMatchObject({ d: WHOLE_FORM, m: "life" });
    expect(openedText(await decodeState(text, deflateCodec, noTemplates))).toBe(
      canonicalJson(edited),
    );
  });
});

describe("the links of edited documents the app has written", () => {
  it("hold both forms", () => {
    expect(new Set(documentLinks.map((row) => row.form))).toEqual(new Set(["edit", "whole"]));
  });

  for (const row of documentLinks) {
    it(
      `opens ${row.name} as the document it was made from`,
      { timeout: budgetFor(1, MS_PER_LINK) },
      async () => {
        const decoded = await decodeState(row.fragment, deflateCodec, diskTemplates);
        expect(
          decoded.model.kind === "document"
            ? documentHash(decoded.model.document)
            : decoded.model.kind,
        ).toBe(row.document);
        expect(decoded.model.kind === "document" ? decoded.model.id : undefined).toBe(row.model);
        expect([decoded.seed, decoded.tick]).toEqual([row.seed, row.tick]);
        // An edit is not compressed, so the encoder writes its link again byte for byte in any engine; a whole document's bytes are the compressor's.
        if (row.form === "edit") {
          expect(await encodeState(decoded, deflateCodec, diskTemplates)).toBe(row.fragment);
        }
      },
    );
  }
});
