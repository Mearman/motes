import { describe, expect, it } from "vitest";
import {
  DOCUMENT_VERSION,
  canonicalJson,
  checkDocument,
  documentHash,
  identityJson,
} from "../src/document/index.ts";
import type { MotesDocument } from "../src/document/index.ts";
import { documentFixtures, fixture, withValue } from "./support/documents.ts";

/** Numbers a naive printer gets wrong: past the point where exponent form starts, a sum that is not exact, and the smallest double. */
const LARGE = 1e21;
const TENTH = 0.1;
const FIFTH = 0.2;
const SMALLEST = 5e-324;
/** A default that differs from the fixture's. */
const DENSER = 0.31;
const HASH_DIGITS = /^[0-9a-f]{16}$/u;
/** The hash of the Game of Life fixture, pinned: it must be the same in every engine and on every release, since a stored link and a code view compare by it. */
const LIFE_HASH = "760c14f9bc6abf31";

/** The valid document of a value. */
function documentOf(raw: unknown): MotesDocument {
  const result = checkDocument(raw);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.document;
}

/** The same JSON with every object's members in the opposite order. */
function reversed(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(reversed);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([key, member]) => [key, reversed(member)]),
    );
  }

  return value;
}

/** The same JSON with every object's first member moved last. */
function rotated(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(rotated);
  }
  if (typeof value === "object" && value !== null) {
    const [first, ...rest] = Object.entries(value);

    return Object.fromEntries(
      [...rest, ...(first === undefined ? [] : [first])].map(([key, member]) => [
        key,
        rotated(member),
      ]),
    );
  }

  return value;
}

describe("the canonical form", () => {
  for (const { name, raw } of documentFixtures()) {
    it(`gives ${name} one text whatever order its members were written in`, () => {
      const expected = canonicalJson(documentOf(raw));
      expect(canonicalJson(documentOf(reversed(raw)))).toBe(expected);
      expect(canonicalJson(documentOf(rotated(raw)))).toBe(expected);
    });

    it(`gives ${name} one hash whatever order its members were written in`, () => {
      const hash = documentHash(documentOf(raw));
      expect(hash).toMatch(HASH_DIGITS);
      expect(documentHash(documentOf(reversed(raw)))).toBe(hash);
      expect(documentHash(documentOf(rotated(raw)))).toBe(hash);
    });
  }

  it("sorts members by key and prints no whitespace", () => {
    const text = canonicalJson(documentOf(fixture("life", DOCUMENT_VERSION)));
    expect(text.startsWith('{"agentLayers":[],"kinds":')).toBe(true);
    expect(text).not.toMatch(/\s(?=[:,{}[\]])|[:,]\s/u);
  });

  it("prints numbers as ECMAScript does, the same on every engine", () => {
    const text = canonicalJson(
      documentOf(withValue(fixture("life", DOCUMENT_VERSION), ["layers", 0, "range"], [-0, LARGE])),
    );
    expect(text).toContain('"range":[0,1e+21]');
    expect(
      canonicalJson(
        documentOf(
          withValue(fixture("life", DOCUMENT_VERSION), ["params", 0, "def"], TENTH + FIFTH),
        ),
      ),
    ).toContain('"def":0.30000000000000004');
    expect(
      canonicalJson(
        documentOf(withValue(fixture("life", DOCUMENT_VERSION), ["params", 0, "min"], SMALLEST)),
      ),
    ).toContain('"min":5e-324');
  });

  it("keeps negative zero and zero as one document", () => {
    const zero = documentOf(
      withValue(fixture("life", DOCUMENT_VERSION), ["layers", 0, "range"], [0, 1]),
    );
    const negative = documentOf(
      withValue(fixture("life", DOCUMENT_VERSION), ["layers", 0, "range"], [-0, 1]),
    );
    expect(documentHash(negative)).toBe(documentHash(zero));
  });

  it("escapes text the way JSON does", () => {
    const text = canonicalJson(
      documentOf(
        withValue(fixture("life", DOCUMENT_VERSION), ["title"], 'a "quoted" \t line \ud800'),
      ),
    );
    expect(text).toContain(String.raw`"title":"a \"quoted\" `);
    expect(text).toContain(String.raw`\ud800`);
  });
});

describe("the hash", () => {
  const life = documentOf(fixture("life", DOCUMENT_VERSION));

  it("is pinned for the Game of Life", () => {
    expect(documentHash(life)).toBe(LIFE_HASH);
  });

  it("ignores where a block sits", () => {
    const moved = documentOf(
      withValue(fixture("life", DOCUMENT_VERSION), ["ui"], { setup: { x: 10, y: 20 } }),
    );
    expect(documentHash(moved)).toBe(documentHash(life));
    expect(identityJson(moved)).toBe(identityJson(life));
    expect(canonicalJson(moved)).not.toBe(canonicalJson(life));
  });

  it("changes with a comment or a blank line, which every printer prints", () => {
    const commented = documentOf(
      withValue(fixture("life", DOCUMENT_VERSION), ["setup", "trivia"], {
        c: ["Scatter the cells."],
      }),
    );
    const spaced = documentOf(
      withValue(fixture("life", DOCUMENT_VERSION), ["setup", "trivia", "b"], 2),
    );
    expect(documentHash(commented)).not.toBe(documentHash(life));
    expect(documentHash(spaced)).not.toBe(documentHash(life));
  });

  it("changes with a literal", () => {
    const denser = documentOf(
      withValue(fixture("life", DOCUMENT_VERSION), ["params", 0, "def"], DENSER),
    );
    expect(documentHash(denser)).not.toBe(documentHash(life));
  });

  it("differs between the fixtures", () => {
    const hashes = documentFixtures().map(({ raw }) => documentHash(documentOf(raw)));
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});
