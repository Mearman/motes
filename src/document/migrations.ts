import { DOCUMENT_VERSION } from "./schema.ts";

/**
 * A step from one version of the document to the next: it takes the whole document as read from storage or a link and returns it at the next version. It never sees the current type, because the version it reads is gone from the schema.
 */
export type Migration = (document: unknown) => unknown;

/**
 * The migrations in order: entry `i` takes a document at version `i + 1` to version `i + 2`. The format's first version needs none. Every change to the schema adds an entry here and a fixture of the old version under `test/fixtures/document/`.
 */
export const MIGRATIONS: readonly Migration[] = [];

/** A document whose version this library cannot read: it has none, or it is newer than the library. */
export class DocumentVersionError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "DocumentVersionError";
  }
}

function versionOf(input: unknown): number {
  if (typeof input !== "object" || input === null || !("v" in input)) {
    throw new DocumentVersionError("The document has no version.");
  }
  const { v } = input;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) {
    throw new DocumentVersionError("The document's version is not a positive integer.");
  }

  return v;
}

/**
 * Brings a document of any version this library has ever written up to the current one.
 * @param input - The document as read from storage or a link, of unknown shape.
 * @returns The document at the current version; its shape is still unchecked.
 * @throws DocumentVersionError when the document has no usable version, or was made by a newer version of the library.
 */
export function migrateDocument(input: unknown): unknown {
  let version = versionOf(input);
  if (version > DOCUMENT_VERSION) {
    throw new DocumentVersionError(
      `The document is version ${String(version)}, newer than the version ${String(DOCUMENT_VERSION)} this library reads.`,
    );
  }
  let document = input;
  while (version < DOCUMENT_VERSION) {
    const migrate = MIGRATIONS[version - 1];
    if (migrate === undefined) {
      throw new DocumentVersionError(`There is no migration from version ${String(version)}.`);
    }
    document = migrate(document);
    const next = versionOf(document);
    if (next !== version + 1) {
      throw new DocumentVersionError(
        `The migration from version ${String(version)} produced version ${String(next)}.`,
      );
    }
    version = next;
  }

  return document;
}
