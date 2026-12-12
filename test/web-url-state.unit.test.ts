import { describe, expect, it } from "vitest";
import { createRng } from "@mearman/motes-wasm";
import { base64urlDecode, base64urlEncode } from "../src/web/base64url.ts";
import { deflateCodec } from "../src/web/deflate-codec.ts";
import {
  decodeState,
  ENGINE_MAJOR_VERSION,
  encodeState,
  UrlStateError,
  UrlStateVersionError,
} from "../src/web/url-state.ts";
import { utf8Decode, utf8Encode } from "../src/web/utf8.ts";
import cases from "./fixtures/web-url-state-cases.json" with { type: "json" };
import type { ByteCodec, ViewerState } from "../src/web/url-state.ts";
import type { ParameterValue } from "@mearman/motes-wasm";

/** A reversible stand-in for compression, so the round trips of the format do not depend on a compressor. */
const REVERSING: ByteCodec = {
  compress: async (bytes) => Promise.resolve(Uint8Array.from(bytes).reverse()),
  decompress: async (bytes) => Promise.resolve(Uint8Array.from(bytes).reverse()),
};

const RANDOM_STATES = 300;
const SEED = 20260101;
const NAME_POOL = ["alpha", "beta", "gamma", "delta", "wind", "size", "rate"];
const CHOICE_POOL = ["north", "é", "\u{1F600}", "a b", '"quoted"', "back\\slash", ""];
const WORD_LENGTH_LIMIT = 4;
const ID_LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";
const LETTER_LIMIT = 6;
const SEED_LIMIT = 4294967296;
const TICK_LIMIT = 1000000;
const COORDINATE_LIMIT = 300;
const AXIS_LIMIT = 4;
const FIXED_LIMIT = 5;
const LAYER_LIMIT = 4;
const PARAMETER_LIMIT = 5;
const SOURCE_CODE_POINTS = 200;
const SOURCE_RANGE = 0x2fff;
const SCALE = 1e6;
const SMALL_TEXT = "x";
const LONG_REPEATS = 400;
const SOURCE_LINE = "const model = { rule: (mote) => mote.set('alive', 1) };\n";
const OTHER_TICK = 8;
const BYTE_LIMIT = 256;
const RANDOM_BYTES = 40;
const TEXT_ROUNDS = 100;

function randomState(rng: Readonly<ReturnType<typeof createRng>>): ViewerState {
  const values: Record<string, ParameterValue> = {};
  const count = rng.nextInt(PARAMETER_LIMIT);
  for (let index = 0; index < count; index++) {
    const name = NAME_POOL[rng.nextInt(NAME_POOL.length)] ?? "alpha";
    const pick = rng.nextInt(WORD_LENGTH_LIMIT);
    if (pick === 0) {
      values[name] = CHOICE_POOL[rng.nextInt(CHOICE_POOL.length)] ?? "";
    } else if (pick === 1) {
      values[name] = rng.nextInt(COORDINATE_LIMIT);
    } else {
      values[name] = (rng.nextFloat() - 1 / 2) * SCALE;
    }
  }
  const word = Array.from({ length: 1 + rng.nextInt(LETTER_LIMIT) }, () =>
    ID_LETTERS.charAt(rng.nextInt(ID_LETTERS.length)),
  ).join("");
  const wantsSource = rng.nextInt(WORD_LENGTH_LIMIT) === 0;
  const source = Array.from({ length: rng.nextInt(SOURCE_CODE_POINTS) }, () =>
    String.fromCodePoint(1 + rng.nextInt(SOURCE_RANGE)),
  )
    .join("")
    .replaceAll(/[\uD800-\uDFFF]/gu, "?");

  return {
    engine: ENGINE_MAJOR_VERSION,
    model: wantsSource ? { kind: "source", source } : { id: word, kind: "id" },
    seed: rng.nextInt(SEED_LIMIT),
    tick: rng.nextInt(TICK_LIMIT),
    values,
    view: {
      axes: [rng.nextInt(AXIS_LIMIT), rng.nextInt(AXIS_LIMIT)],
      cells: rng.nextInt(2) === 1,
      fixed: Array.from({ length: rng.nextInt(FIXED_LIMIT) }, () => rng.nextInt(COORDINATE_LIMIT)),
      hiddenAgents: Array.from({ length: LAYER_LIMIT }, (_, index) => index).filter(
        () => rng.nextInt(2) === 1,
      ),
      layer: rng.nextInt(LAYER_LIMIT),
    },
  };
}

function fromGolden(item: (typeof cases.golden)[number]): ViewerState {
  return {
    engine: ENGINE_MAJOR_VERSION,
    model: { id: item.model, kind: "id" },
    seed: item.seed,
    tick: item.tick,
    values: item.values,
    view: {
      axes: [item.view.axes[0] ?? 0, item.view.axes[1] ?? 1],
      cells: true,
      fixed: item.view.fixed,
      hiddenAgents: [],
      layer: item.view.layer,
    },
  };
}

/**
 * The first golden state.
 * @returns The state.
 */
function firstGolden(): ViewerState {
  const [item] = cases.golden;
  if (item === undefined) {
    throw new RangeError("no golden link");
  }

  return fromGolden(item);
}

/**
 * The view object of a library model's link.
 * @param text - The link's fragment text.
 * @returns The view as written.
 */
function viewOf(text: string): Record<string, unknown> {
  const [, payload] = text.split(".");
  if (payload === undefined) {
    throw new RangeError("the link has no payload");
  }
  const parsed: unknown = JSON.parse(utf8Decode(base64urlDecode(payload)));
  if (typeof parsed !== "object" || parsed === null || !("v" in parsed)) {
    throw new TypeError("the payload has no view");
  }
  const { v } = parsed;
  if (typeof v !== "object" || v === null) {
    throw new TypeError("the view is not an object");
  }

  return Object.fromEntries(Object.entries(v));
}

describe("base64url and UTF-8", () => {
  it("match the RFC 4648 vectors and Node's own encoders", () => {
    for (const item of cases.b64cases) {
      expect(base64urlEncode(Uint8Array.from(item.bytes))).toBe(item.encoded);
      expect(Array.from(base64urlDecode(item.encoded))).toEqual(item.bytes);
      expect(Array.from(utf8Encode(item.text))).toEqual(item.bytes);
      expect(utf8Decode(Uint8Array.from(item.bytes))).toBe(item.text);
    }
  });

  it("round trips random bytes and random text", () => {
    const rng = createRng(SEED);
    for (let round = 0; round < TEXT_ROUNDS; round++) {
      const bytes = Uint8Array.from({ length: rng.nextInt(RANDOM_BYTES) }, () =>
        rng.nextInt(BYTE_LIMIT),
      );
      expect(Array.from(base64urlDecode(base64urlEncode(bytes)))).toEqual(Array.from(bytes));
      const text = randomState(rng);
      const source = text.model.kind === "source" ? text.model.source : SMALL_TEXT;
      expect(utf8Decode(utf8Encode(source))).toBe(source);
      expect(Array.from(utf8Encode(source))).toEqual(Array.from(Buffer.from(source, "utf8")));
    }
  });

  it("rejects non-canonical base64url, overlong UTF-8 and unpaired surrogates", () => {
    expect(() => base64urlDecode("Zh")).toThrow(RangeError);
    expect(() => base64urlDecode("Z")).toThrow(RangeError);
    expect(() => base64urlDecode("Zm+/")).toThrow(RangeError);
    expect(() => utf8Decode(Uint8Array.from(cases.overlong))).toThrow(RangeError);
    expect(() => utf8Encode("\uD800")).toThrow(RangeError);
  });
});

describe("the shareable url state", () => {
  for (const item of cases.golden) {
    it(`encodes ${item.name} to its golden string and back`, async () => {
      const state = fromGolden(item);
      expect(await encodeState(state, REVERSING)).toBe(item.encoded);
      expect(await decodeState(item.encoded, REVERSING)).toEqual(state);
    });
  }

  it("round trips random states, with and without a source", async () => {
    const rng = createRng(SEED);
    const states = Array.from({ length: RANDOM_STATES }, () => randomState(rng));
    await Promise.all(
      states.map(async (state) => {
        const text = await encodeState(state, REVERSING);
        expect(text).toMatch(/^[0-9A-Za-z._-]+$/u);
        expect(await decodeState(`#${text}`, REVERSING)).toEqual(state);
        expect(await encodeState(await decodeState(text, REVERSING), REVERSING)).toBe(text);
      }),
    );
  });

  it("gives equal states equal strings whatever order the parameters were added in", async () => {
    const [first] = cases.golden;
    if (first === undefined) {
      throw new Error("no golden state");
    }
    const state = fromGolden(first);
    const reversed: Record<string, ParameterValue> = {};
    for (const name of Object.keys(state.values).toReversed()) {
      reversed[name] = state.values[name] ?? 0;
    }
    expect(await encodeState({ ...state, values: reversed }, REVERSING)).toBe(first.encoded);
    expect(await encodeState({ ...state, tick: state.tick + 1 }, REVERSING)).not.toBe(
      first.encoded,
    );
  });

  it("round trips a custom source through the real compression and compresses repetition", async () => {
    const source = `${SOURCE_LINE.repeat(LONG_REPEATS)}// é€\u{1F600}\n`;
    const [first] = cases.golden;
    if (first === undefined) {
      throw new Error("no golden state");
    }
    const state: ViewerState = { ...fromGolden(first), model: { kind: "source", source } };
    const text = await encodeState(state, deflateCodec);
    expect(text.length).toBeLessThan(source.length);
    expect(await decodeState(text, deflateCodec)).toEqual(state);
    expect(
      await decodeState(
        await encodeState({ ...state, tick: OTHER_TICK }, deflateCodec),
        deflateCodec,
      ),
    ).toEqual({
      ...state,
      tick: OTHER_TICK,
    });
  });

  it("rejects a link of another major version with a version error that names it", async () => {
    await Promise.all(
      cases.otherVersions.map(async (item) => {
        const failure = await decodeState(item.text, REVERSING).catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(UrlStateVersionError);
        expect(failure).toMatchObject({ found: item.version });
        expect(String(failure)).toContain(`version ${String(item.version)}`);
      }),
    );
  });

  it("ignores keys it does not know within the same version", async () => {
    const state = await decodeState(cases.sameVersionWithExtraKeys, REVERSING);
    expect(state.model).toEqual({ id: "life", kind: "id" });
    expect(state.view).toEqual({
      axes: [0, 1],
      cells: true,
      fixed: [0, 0],
      hiddenAgents: [],
      layer: 0,
    });
  });

  it("writes what is drawn only when something is hidden, and reads it back", async () => {
    const shown = firstGolden();
    const plain = await encodeState(shown, REVERSING);
    expect(Object.keys(viewOf(plain))).toEqual(["a", "f", "l"]);
    const hidden = { ...shown, view: { ...shown.view, cells: false, hiddenAgents: [2, 0, 2] } };
    const text = await encodeState(hidden, REVERSING);
    expect(viewOf(text)).toMatchObject({ c: 0, h: [0, 2] });
    const back = await decodeState(text, REVERSING);
    expect(back.view).toEqual({ ...hidden.view, hiddenAgents: [0, 2] });
  });

  it("rejects a cells switch other than 0 or 1", async () => {
    const forged = { m: "life", p: {}, s: 1, t: 0, v: { a: [0, 1], c: 2, f: [], l: 0 } };
    const link = `${String(ENGINE_MAJOR_VERSION)}.${base64urlEncode(utf8Encode(JSON.stringify(forged)))}`;
    await expect(decodeState(link, REVERSING)).rejects.toBeInstanceOf(UrlStateError);
  });

  for (const item of cases.malformed) {
    it(`rejects a malformed link: ${item.name}`, async () => {
      await expect(decodeState(item.text, REVERSING)).rejects.toBeInstanceOf(UrlStateError);
    });
  }

  it("refuses to encode what it could not decode", async () => {
    const [first] = cases.golden;
    if (first === undefined) {
      throw new Error("no golden state");
    }
    const state = fromGolden(first);
    await expect(encodeState({ ...state, seed: 1.5 }, REVERSING)).rejects.toBeInstanceOf(
      UrlStateError,
    );
    await expect(encodeState({ ...state, tick: -1 }, REVERSING)).rejects.toBeInstanceOf(
      UrlStateError,
    );
    await expect(
      encodeState({ ...state, values: { size: Number.NaN } }, REVERSING),
    ).rejects.toBeInstanceOf(UrlStateError);
    await expect(
      encodeState({ ...state, model: { id: "Not Valid", kind: "id" } }, REVERSING),
    ).rejects.toBeInstanceOf(UrlStateError);
  });
});
