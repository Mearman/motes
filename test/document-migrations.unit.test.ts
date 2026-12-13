import { describe, expect, it } from "vitest";
import {
  DOCUMENT_VERSION,
  DocumentVersionError,
  MIGRATIONS,
  checkDocument,
  migrateDocument,
} from "../src/document/index.ts";
import { documentFixtures, fixture, withValue, withoutKey } from "./support/documents.ts";

/** A version that is not an integer. */
const FRACTIONAL = 1.5;

describe("the migrations", () => {
  it("has one step between each pair of versions", () => {
    expect(MIGRATIONS).toHaveLength(DOCUMENT_VERSION - 1);
  });

  it("has a fixture of every version, so any older link still opens", () => {
    const versions = new Set(documentFixtures().map((entry) => entry.version));
    for (let version = 1; version <= DOCUMENT_VERSION; version++) {
      expect(versions.has(version)).toBe(true);
    }
  });

  for (const { name, raw, version } of documentFixtures()) {
    it(`opens ${name} of version ${String(version)} as a valid current document`, () => {
      const result = checkDocument(raw);
      expect(result.ok ? [] : result.diagnostics).toEqual([]);
      expect(result.ok ? result.document.v : undefined).toBe(DOCUMENT_VERSION);
    });
  }

  it("leaves a document of the current version as it is", () => {
    const raw = fixture("life", DOCUMENT_VERSION);
    expect(migrateDocument(raw)).toBe(raw);
  });

  it("refuses a document from a newer library", () => {
    expect(() =>
      migrateDocument(withValue(fixture("life", 1), ["v"], DOCUMENT_VERSION + 1)),
    ).toThrow(DocumentVersionError);
  });

  it("refuses a document with no version or a version that is not a positive integer", () => {
    expect(() => migrateDocument(withoutKey(fixture("life", 1), [], "v"))).toThrow(
      DocumentVersionError,
    );
    expect(() => migrateDocument(withValue(fixture("life", 1), ["v"], 0))).toThrow(
      DocumentVersionError,
    );
    expect(() => migrateDocument(withValue(fixture("life", 1), ["v"], FRACTIONAL))).toThrow(
      DocumentVersionError,
    );
    expect(() => migrateDocument("life")).toThrow(DocumentVersionError);
  });
});
