import { describe, expect, it } from "vitest";
import { createRng } from "@mearman/motes-wasm";
import { base64urlDecode, base64urlEncode } from "../src/web/base64url.ts";
import { deflateCodec } from "../src/web/deflate-codec.ts";
import {
  decodeState,
  ENGINE_MAJOR_VERSION,
  encodeState,
  UrlStateError,
  quantiseCamera,
  UrlStateVersionError,
  WORLD_VIEW_VERSION,
} from "../src/web/url-state.ts";
import { utf8Decode, utf8Encode } from "../src/web/utf8.ts";
import cases from "./fixtures/web-url-state-cases.json" with { type: "json" };
import worldCases from "./fixtures/web-world-view-cases.json" with { type: "json" };
import type { WorldView } from "../src/web/volume.ts";
import type { ByteCodec, ViewerState } from "../src/web/url-state.ts";
import type { ParameterValue } from "@mearman/motes-wasm";
import { checkDocument, DOCUMENT_VERSION, documentHash } from "../src/document/index.ts";
import type { MotesDocument } from "../src/document/index.ts";
import { diskTemplates, fixture, withValue } from "./support/documents.ts";
import { budgetFor } from "./support/test-budget.ts";

/** The characters left of the source of a link that lost its end: whole groups of four, so the base64url still reads and the compressed data does not. */
const CUT_SOURCE = 20;

/** A reversible stand-in for compression, so the round trips of the format do not depend on a compressor. */
const REVERSING: ByteCodec = {
  compress: async (bytes) => Promise.resolve(Uint8Array.from(bytes).reverse()),
  decompress: async (bytes) => Promise.resolve(Uint8Array.from(bytes).reverse()),
};

const RANDOM_STATES = 300;
const HEAVENS_RIVER_FOCUS = 900_000;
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
/** What one round of encoding and decoding random bytes and text costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_ROUND = 0.7;
/** What encoding, decoding and re-encoding one random state costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_STATE = 0.7;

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

  it(
    "round trips random bytes and random text",
    { timeout: budgetFor(TEXT_ROUNDS, MS_PER_ROUND) },
    () => {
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
    },
  );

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
      expect(await encodeState(state, REVERSING, diskTemplates)).toBe(item.encoded);
      expect(await decodeState(item.encoded, REVERSING, diskTemplates)).toEqual(state);
    });
  }

  it(
    "round trips random states, with and without a source",
    { timeout: budgetFor(RANDOM_STATES, MS_PER_STATE) },
    async () => {
      const rng = createRng(SEED);
      const states = Array.from({ length: RANDOM_STATES }, () => randomState(rng));
      await Promise.all(
        states.map(async (state) => {
          const text = await encodeState(state, REVERSING, diskTemplates);
          expect(text).toMatch(/^[0-9A-Za-z._-]+$/u);
          expect(await decodeState(`#${text}`, REVERSING, diskTemplates)).toEqual(state);
          expect(
            await encodeState(
              await decodeState(text, REVERSING, diskTemplates),
              REVERSING,
              diskTemplates,
            ),
          ).toBe(text);
        }),
      );
    },
  );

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
    expect(await encodeState({ ...state, values: reversed }, REVERSING, diskTemplates)).toBe(
      first.encoded,
    );
    expect(
      await encodeState({ ...state, tick: state.tick + 1 }, REVERSING, diskTemplates),
    ).not.toBe(first.encoded);
  });

  it("round trips a custom source through the real compression and compresses repetition", async () => {
    const source = `${SOURCE_LINE.repeat(LONG_REPEATS)}// é€\u{1F600}\n`;
    const [first] = cases.golden;
    if (first === undefined) {
      throw new Error("no golden state");
    }
    const state: ViewerState = { ...fromGolden(first), model: { kind: "source", source } };
    const text = await encodeState(state, deflateCodec, diskTemplates);
    expect(text.length).toBeLessThan(source.length);
    expect(await decodeState(text, deflateCodec, diskTemplates)).toEqual(state);
    expect(
      await decodeState(
        await encodeState({ ...state, tick: OTHER_TICK }, deflateCodec, diskTemplates),
        deflateCodec,
        diskTemplates,
      ),
    ).toEqual({
      ...state,
      tick: OTHER_TICK,
    });
  });

  it("rejects a link of another major version with a version error that names it", async () => {
    await Promise.all(
      cases.otherVersions.map(async (item) => {
        const failure = await decodeState(item.text, REVERSING, diskTemplates).catch(
          (error: unknown) => error,
        );
        expect(failure).toBeInstanceOf(UrlStateVersionError);
        expect(failure).toMatchObject({ found: item.version });
        expect(String(failure)).toContain(`version ${String(item.version)}`);
      }),
    );
  });

  it("ignores keys it does not know within the same version", async () => {
    const state = await decodeState(cases.sameVersionWithExtraKeys, REVERSING, diskTemplates);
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
    const plain = await encodeState(shown, REVERSING, diskTemplates);
    expect(Object.keys(viewOf(plain))).toEqual(["a", "f", "l"]);
    const hidden = { ...shown, view: { ...shown.view, cells: false, hiddenAgents: [2, 0, 2] } };
    const text = await encodeState(hidden, REVERSING, diskTemplates);
    expect(viewOf(text)).toMatchObject({ c: 0, h: [0, 2] });
    const back = await decodeState(text, REVERSING, diskTemplates);
    expect(back.view).toEqual({ ...hidden.view, hiddenAgents: [0, 2] });
  });

  it("rejects a cells switch other than 0 or 1", async () => {
    const forged = { m: "life", p: {}, s: 1, t: 0, v: { a: [0, 1], c: 2, f: [], l: 0 } };
    const link = `${String(ENGINE_MAJOR_VERSION)}.${base64urlEncode(utf8Encode(JSON.stringify(forged)))}`;
    await expect(decodeState(link, REVERSING, diskTemplates)).rejects.toBeInstanceOf(UrlStateError);
  });

  for (const item of cases.malformed) {
    it(`rejects a malformed link: ${item.name}`, async () => {
      await expect(decodeState(item.text, REVERSING, diskTemplates)).rejects.toBeInstanceOf(
        UrlStateError,
      );
    });
  }

  it("says a link that cannot be read is cut short or damaged, not what the decoder says", async () => {
    const [first] = cases.golden;
    if (first === undefined) {
      throw new Error("no golden state");
    }
    const source = 'import { model } from "@mearman/motes-wasm/model";';
    const whole = await encodeState(
      { ...fromGolden(first), model: { kind: "source", source } },
      deflateCodec,
      diskTemplates,
    );
    const start = whole.lastIndexOf(".") + 1;
    const version = String(ENGINE_MAJOR_VERSION);
    await Promise.all(
      [whole.slice(0, start + CUT_SOURCE), `${version}.***`, `${version}.bm9wZQ`].map(
        async (text) =>
          expect(decodeState(text, deflateCodec, diskTemplates)).rejects.toThrow(
            /^The link is not valid: it is cut short or damaged\.$/u,
          ),
      ),
    );
  });

  it("refuses to encode what it could not decode", async () => {
    const [first] = cases.golden;
    if (first === undefined) {
      throw new Error("no golden state");
    }
    const state = fromGolden(first);
    await expect(
      encodeState({ ...state, seed: 1.5 }, REVERSING, diskTemplates),
    ).rejects.toBeInstanceOf(UrlStateError);
    await expect(
      encodeState({ ...state, tick: -1 }, REVERSING, diskTemplates),
    ).rejects.toBeInstanceOf(UrlStateError);
    await expect(
      encodeState({ ...state, values: { size: Number.NaN } }, REVERSING, diskTemplates),
    ).rejects.toBeInstanceOf(UrlStateError);
    await expect(
      encodeState({ ...state, model: { id: "Not Valid", kind: "id" } }, REVERSING, diskTemplates),
    ).rejects.toBeInstanceOf(UrlStateError);
  });
});

const LINK = worldCases.link;

/** A three-dimensional view with every field set, the camera already on the link's grid. */
function volumeView(): WorldView {
  const { axes, camera, clip } = LINK.view;
  const [a = 0, b = 0, c = 0] = axes;
  const [x = 0, y = 0, z = 0] = camera.target;

  return { axes: [a, b, c], camera: { ...camera, target: [x, y, z] }, clip, mode: "volume4d" };
}

/**
 * A link whose view is written by hand.
 * @param view - The view object.
 * @returns The fragment text.
 */
function forgedLink(view: Record<string, unknown>): string {
  const payload = { m: "life-hypercubic", p: {}, s: 1, t: 0, v: view };

  return `${String(ENGINE_MAJOR_VERSION)}.${base64urlEncode(utf8Encode(JSON.stringify(payload)))}`;
}

describe("the three-dimensional view in a link", () => {
  it("round trips mode, drawn axes, clip plane and camera exactly", async () => {
    const shown = firstGolden();
    const state = { ...shown, view: { ...shown.view, fixed: LINK.fixed, world: volumeView() } };
    const text = await encodeState(state, REVERSING, diskTemplates);
    expect(viewOf(text)).toMatchObject({ g: LINK.written });
    const back = await decodeState(text, REVERSING, diskTemplates);
    expect(back.view).toEqual(state.view);
    expect(await encodeState(back, REVERSING, diskTemplates)).toBe(text);
  });

  it("writes the slice only where the view names it, so a link that names nothing is unchanged", async () => {
    const shown = firstGolden();
    const plain = await encodeState(shown, REVERSING, diskTemplates);
    const world: WorldView = { ...volumeView(), mode: "slice" };
    const named = await encodeState(
      { ...shown, view: { ...shown.view, world } },
      REVERSING,
      diskTemplates,
    );
    expect(named).not.toBe(plain);
    expect((await decodeState(named, REVERSING, diskTemplates)).view.world?.mode).toBe("slice");
    expect((await decodeState(plain, REVERSING, diskTemplates)).view.world).toBeUndefined();
  });

  it("opens a link of a later view version as the slice", async () => {
    const view = {
      a: [0, 1],
      f: LINK.laterFixed,
      g: { n: WORLD_VIEW_VERSION + 1, z: "new" },
      l: 0,
    };
    expect(
      (await decodeState(forgedLink(view), REVERSING, diskTemplates)).view.world,
    ).toBeUndefined();
  });

  it("rejects a malformed three-dimensional view of its own version", async () => {
    await Promise.all(
      LINK.malformed.map(async (change) =>
        expect(
          decodeState(
            forgedLink({ a: [0, 1], f: LINK.goodFixed, g: { ...LINK.good, ...change }, l: 0 }),
            REVERSING,
            diskTemplates,
          ),
        ).rejects.toBeInstanceOf(UrlStateError),
      ),
    );
    const read = await decodeState(
      forgedLink({ a: [0, 1], f: LINK.goodFixed, g: LINK.good, l: 0 }),
      REVERSING,
      diskTemplates,
    );
    expect(read.view.world?.camera.distance).toBe(LINK.goodDistance);
  });

  it("quantises a camera to the link's grid, so a quantised camera round trips", async () => {
    const [x = 0, y = 0, z = 0] = LINK.raw.target;
    const quantised = quantiseCamera({ ...LINK.raw, target: [x, y, z] });
    expect(quantised).toEqual(LINK.quantised);
    const shown = firstGolden();
    const world: WorldView = { ...volumeView(), camera: quantised, clip: undefined };
    const back = await decodeState(
      await encodeState({ ...shown, view: { ...shown.view, world } }, REVERSING, diskTemplates),
      REVERSING,
      diskTemplates,
    );
    expect(back.view.world?.camera).toEqual(quantised);
  });

  it("refuses to encode a camera that is not finite or a negative drawn axis", async () => {
    const shown = firstGolden();
    const good = volumeView();
    const broken: WorldView[] = [
      { ...good, camera: { ...good.camera, yaw: Number.NaN } },
      { ...good, axes: [0, -1, 2] },
    ];
    await Promise.all(
      broken.map(async (world) =>
        expect(
          encodeState({ ...shown, view: { ...shown.view, world } }, REVERSING, diskTemplates),
        ).rejects.toBeInstanceOf(UrlStateError),
      ),
    );
  });

  it("round trips topopolis segment, cutaway mode, and orbital/topopolis 3D views", async () => {
    const shown = firstGolden();
    const states = (["orbital", "topopolis"] as const).map((mode): ViewerState => ({
      ...shown,
      model: { id: "heavens-river", kind: "id" },
      view: {
        ...shown.view,
        cutaway: "interior",
        fixed: [HEAVENS_RIVER_FOCUS, 0, 0],
        segment: 1_234_567,
        world: { ...volumeView(), axes: [0, 1, 2], clip: undefined, mode },
      },
    }));
    await Promise.all(
      states.map(async (state) => {
        const text = await encodeState(state, REVERSING, diskTemplates);
        expect(text.startsWith(`${String(ENGINE_MAJOR_VERSION)}.`)).toBe(true);
        expect(viewOf(text)).toMatchObject({ s: 1_234_567, u: "interior" });
        expect(await decodeState(text, REVERSING, diskTemplates)).toEqual(state);
      }),
    );
    const forged = {
      m: "heavens-river",
      p: {},
      s: 1,
      t: 0,
      v: { a: [0, 1], f: [0, 0, 0], l: 0, u: "exploded" },
    };
    await expect(
      decodeState(
        `${String(ENGINE_MAJOR_VERSION)}.${base64urlEncode(utf8Encode(JSON.stringify(forged)))}`,
        REVERSING,
        diskTemplates,
      ),
    ).rejects.toBeInstanceOf(UrlStateError);
  });
});

describe("the editor's views in a link", () => {
  const [golden] = cases.golden;
  if (golden === undefined) {
    throw new Error("there is a golden state");
  }
  const state = fromGolden(golden);

  it("round trips the views shown and writes none for the window's default", async () => {
    const decoded = await Promise.all(
      ["b", "t", "p", "bt", "bp", "tp", "btp"].map(async (panes) => {
        const text = await encodeState(
          { ...state, view: { ...state.view, panes } },
          REVERSING,
          diskTemplates,
        );

        return (await decodeState(text, REVERSING, diskTemplates)).view.panes;
      }),
    );
    expect(decoded).toEqual(["b", "t", "p", "bt", "bp", "tp", "btp"]);
    expect(await encodeState(state, REVERSING, diskTemplates)).toBe(golden.encoded);
    expect(
      (await decodeState(golden.encoded, REVERSING, diskTemplates)).view.panes,
    ).toBeUndefined();
  });

  it("refuses views out of order, repeated, unknown or none", async () => {
    await Promise.all(
      ["", "tb", "bb", "x", "btpb"].map(async (panes) => {
        await expect(
          encodeState({ ...state, view: { ...state.view, panes } }, REVERSING, diskTemplates),
        ).rejects.toThrow(UrlStateError);
      }),
    );
  });
});

/**
 * A template document of the current format, checked.
 * @param raw - The document's JSON.
 * @returns The valid document.
 */
function validDocument(raw: unknown): MotesDocument {
  const result = checkDocument(raw);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.document;
}

/** The setup salt the edit gives the Game of Life, which seeds its first state differently from its template's. */
const EDITED_SALT = 4242;
/** A parameter only the edited document declares, at a value other than its default. */
const ADDED_PARAMETER = { def: 3, id: "gusts", max: 9, min: 1, t: "int" };
const ADDED_VALUE = 7;
/** The tick and seed of the edited model's link. */
const EDITED_TICK = 25;
const EDITED_SEED = 11;

describe("an edited document in a link", () => {
  const life: unknown = fixture("life", DOCUMENT_VERSION);
  // A path one past the end of the parameters appends the added one.
  const added = validDocument(life).params.length;
  const edited = validDocument(
    withValue(withValue(life, ["setup", "salt"], EDITED_SALT), ["params", added], ADDED_PARAMETER),
  );
  const state: ViewerState = {
    ...firstGolden(),
    model: { document: edited, id: "life", kind: "document" },
    seed: EDITED_SEED,
    tick: EDITED_TICK,
    values: { density: 0.25, gusts: ADDED_VALUE, size: 32 },
  };

  it("round trips the template's id and the edited document", async () => {
    const text = await encodeState(state, deflateCodec, diskTemplates);
    const decoded = await decodeState(text, deflateCodec, diskTemplates);
    if (decoded.model.kind !== "document") {
      throw new Error(`the link opened a ${decoded.model.kind} model`);
    }
    expect(decoded.model.id).toBe("life");
    expect(documentHash(decoded.model.document)).toBe(documentHash(edited));
    expect(decoded.model.document.setup.salt).toBe(EDITED_SALT);
    expect({ ...decoded, model: undefined }).toEqual({ ...state, model: undefined });
  });

  it("round trips a document of the user's own whole, naming no library model even when its name is one's", async () => {
    const own: ViewerState = { ...state, model: { document: edited, kind: "document" } };
    const text = await encodeState(own, deflateCodec, diskTemplates);
    const payload: unknown = JSON.parse(utf8Decode(base64urlDecode(text.split(".")[1] ?? "")));
    expect(payload).toMatchObject({ d: 1 });
    expect(payload).not.toHaveProperty("m");
    expect(await decodeState(text, deflateCodec, diskTemplates)).toEqual(own);
  });

  it("leaves the link of a library model as it was, with no document segment", async () => {
    const text = await encodeState(
      { ...state, model: { id: "life", kind: "id" } },
      deflateCodec,
      diskTemplates,
    );
    expect(text.split(".")).toHaveLength(2);
    expect((await decodeState(text, deflateCodec, diskTemplates)).model).toEqual({
      id: "life",
      kind: "id",
    });
  });

  it("refuses a link whose document segment is not a valid document", async () => {
    const text = await encodeState(state, deflateCodec, diskTemplates);
    const [engine, payload] = text.split(".");
    const notDocument = base64urlEncode(
      await deflateCodec.compress(utf8Encode(JSON.stringify({ v: 1 }))),
    );
    await expect(
      decodeState(`${engine ?? ""}.${payload ?? ""}.${notDocument}`, deflateCodec, diskTemplates),
    ).rejects.toBeInstanceOf(UrlStateError);
  });
});
