import { checkDocument } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import { z } from "zod";

/** What the key of each saved model starts with in local storage, before the model's id: one entry a model, so an entry that cannot be read costs no other. */
export const KEY_PREFIX = "motes-my-model:";
/** The version of a saved entry's form, apart from the document's own, which the document carries and migrates by itself. */
const ENTRY_VERSION = 1;
/** Why an entry whose text reads but holds no model in the form of {@link entrySchema} and the document's own schema cannot be opened. */
const UNKNOWN_FORM = "What was saved is not in the form this app keeps a model in.";

/** A saved entry: the document as saved and when. The document is checked by its own validator, which migrates an older one. */
const entrySchema = z.strictObject({
  document: z.unknown(),
  saved: z.number(),
  version: z.literal(ENTRY_VERSION),
});

/** An entry of My models: a model with its document, or an entry whose text is no model this app can read, which is kept until the user deletes it. */
export type MyModel =
  | {
      readonly kind: "model";
      readonly id: string;
      readonly document: MotesDocument;
      /** When it was last saved, in milliseconds since the epoch. */
      readonly saved: number;
    }
  | {
      readonly kind: "unreadable";
      readonly id: string;
      readonly reason: string;
      /** What was saved, as it stands in the storage. */
      readonly text: string;
    };

/** Whether a model was saved: its id, or why the browser refused it. */
export type SaveResult =
  { readonly ok: true; readonly id: string } | { readonly ok: false; readonly reason: string };

/** The models the user keeps on this device. */
export interface MyModels {
  /** Every entry, the last saved first and those that cannot be read after them; the same array until an entry changes. */
  readonly list: () => readonly MyModel[];
  /** The entry of an id, or undefined when there is none. */
  readonly find: (id: string) => MyModel | undefined;
  /** Saves a document as a new model. */
  readonly add: (document: MotesDocument) => SaveResult;
  /** Saves a document as the model of an id, in place of what it held. */
  readonly replace: (id: string, document: MotesDocument) => SaveResult;
  /** Deletes a model. */
  readonly remove: (id: string) => void;
  /** Calls back after every change this page makes and after {@link MyModels.refresh}; returns what stops it. */
  readonly subscribe: (listener: () => void) => () => void;
  /** Reads the entries afresh, after another page of the app changed them. */
  readonly refresh: () => void;
}

/** What the store needs of the browser. */
export interface MyModelsSource {
  /** Gives the storage the entries are in, asked for at each use, so the store can be made where there is no browser. */
  readonly storage: () => Pick<Storage, "getItem" | "key" | "length" | "removeItem" | "setItem">;
  /** Gives a new id: lower-case letters, digits and single hyphens, as an address holds it. */
  readonly newId: () => string;
  /** The time, in milliseconds since the epoch. */
  readonly now: () => number;
}

/**
 * Reads one saved entry.
 * @param id - Its id.
 * @param text - Its text.
 * @returns The model, or why it cannot be read.
 */
function readEntry(id: string, text: string): MyModel {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { id, kind: "unreadable", reason: "What was saved is cut short or damaged.", text };
  }
  const entry = entrySchema.safeParse(json);
  if (!entry.success) {
    return { id, kind: "unreadable", reason: UNKNOWN_FORM, text };
  }
  let checked;
  try {
    checked = checkDocument(entry.data.document);
  } catch (error) {
    // A document of a newer version of the app is refused by an exception that says so.
    return {
      id,
      kind: "unreadable",
      reason: error instanceof Error ? error.message : String(error),
      text,
    };
  }

  return checked.ok
    ? { document: checked.document, id, kind: "model", saved: entry.data.saved }
    : {
        id,
        kind: "unreadable",
        // What the schema says of a shape names its types, which mean nothing to the model's author.
        reason: checked.diagnostics.some((diagnostic) => diagnostic.rule === "schema")
          ? UNKNOWN_FORM
          : checked.diagnostics.map((diagnostic) => diagnostic.message).join(" "),
        text,
      };
}

/**
 * Orders the entries: the last saved first, those that cannot be read last.
 * @param a - An entry.
 * @param b - Another.
 * @returns A negative number when `a` comes first.
 */
function newestFirst(a: MyModel, b: MyModel): number {
  const time = (entry: MyModel): number =>
    entry.kind === "model" ? entry.saved : Number.NEGATIVE_INFINITY;
  const [first, second] = [time(a), time(b)];

  return first === second ? a.id.localeCompare(b.id) : second - first;
}

/**
 * The models kept in a storage.
 * @param source - The storage, the ids and the clock.
 * @returns The store.
 */
export function createMyModels(source: MyModelsSource): MyModels {
  const { newId, now, storage } = source;
  const listeners = new Set<() => void>();
  let listed: readonly MyModel[] | undefined;
  const changed = (): void => {
    listed = undefined;
    for (const listener of listeners) {
      listener();
    }
  };
  const find = (id: string): MyModel | undefined => {
    const text = storage().getItem(`${KEY_PREFIX}${id}`);

    return text === null ? undefined : readEntry(id, text);
  };
  const replace = (id: string, document: MotesDocument): SaveResult => {
    try {
      storage().setItem(
        `${KEY_PREFIX}${id}`,
        JSON.stringify({ document, saved: now(), version: ENTRY_VERSION }),
      );
    } catch (error) {
      // The browser refuses an entry past the site's quota, or any entry where the user blocks storage.
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
    changed();

    return { id, ok: true };
  };

  return {
    add: (document) => replace(newId(), document),
    find,
    list: () => {
      listed ??= Array.from({ length: storage().length }, (_, index) => storage().key(index))
        .flatMap((key) =>
          key?.startsWith(KEY_PREFIX) === true ? [key.slice(KEY_PREFIX.length)] : [],
        )
        .flatMap((id) => find(id) ?? [])
        .toSorted(newestFirst);

      return listed;
    },
    refresh: changed,
    remove: (id) => {
      storage().removeItem(`${KEY_PREFIX}${id}`);
      changed();
    },
    replace,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
}
