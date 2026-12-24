import { describe, expect, it, vi } from "vitest";
import { DOCUMENT_VERSION } from "@mearman/motes/document";
import { BLANK_DOCUMENT } from "../src/my-models/blank.ts";
import { createMyModels, KEY_PREFIX } from "../src/my-models/store.ts";
import type { MyModels, MyModelsSource } from "../src/my-models/store.ts";

/** The storage a store keeps its entries in. */
type KeptIn = ReturnType<MyModelsSource["storage"]>;

/** A storage as the browser's, in memory. */
function memory(): KeptIn {
  const items = new Map<string, string>();

  return {
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

/** A store whose ids and times count up from one. */
function counting(storage: Readonly<KeptIn>): MyModels {
  let ids = 0;
  let time = 0;

  return createMyModels({
    newId: () => {
      ids += 1;

      return `model-${String(ids)}`;
    },
    now: () => {
      time += 1;

      return time;
    },
    storage: () => storage,
  });
}

const RENAMED = { ...BLANK_DOCUMENT, name: "renamed" };

describe("My models", () => {
  it("keeps a model as saved, for this page and the next", () => {
    const storage = memory();
    const store = counting(storage);
    expect(store.add(BLANK_DOCUMENT)).toEqual({ id: "model-1", ok: true });
    const kept = { document: BLANK_DOCUMENT, id: "model-1", kind: "model", saved: 1 };
    expect(store.find("model-1")).toEqual(kept);
    expect(counting(storage).list()).toEqual([kept]);
  });

  it("lists the last saved first, and an edit saves a model again", () => {
    const store = counting(memory());
    store.add(BLANK_DOCUMENT);
    store.add(BLANK_DOCUMENT);
    expect(store.list().map(({ id }) => id)).toEqual(["model-2", "model-1"]);
    store.replace("model-1", RENAMED);
    expect(store.list()).toMatchObject([{ document: RENAMED, id: "model-1" }, { id: "model-2" }]);
  });

  it("deletes a model", () => {
    const store = counting(memory());
    store.add(BLANK_DOCUMENT);
    store.remove("model-1");
    expect(store.find("model-1")).toBeUndefined();
    expect(store.list()).toEqual([]);
  });

  it("tells its listeners of each change and gives the same list until one", () => {
    const storage = memory();
    const store = counting(storage);
    const listener = vi.fn<() => void>();
    const stop = store.subscribe(listener);
    store.add(BLANK_DOCUMENT);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.list()).toBe(store.list());
    // Another page of the app writes the storage itself, which this store reads once told.
    counting(storage).remove("model-1");
    store.refresh();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.list()).toEqual([]);
    stop();
    store.add(BLANK_DOCUMENT);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["text that is not JSON", "{", "cut short or damaged"],
    ["an entry of another form", JSON.stringify({ document: BLANK_DOCUMENT }), "form this app"],
    [
      "a document that is not valid",
      JSON.stringify({ document: { ...BLANK_DOCUMENT, name: 3 }, saved: 1, version: 1 }),
      "form this app",
    ],
    [
      "a document of a later version of the app",
      JSON.stringify({
        document: { ...BLANK_DOCUMENT, v: DOCUMENT_VERSION + 1 },
        saved: 1,
        version: 1,
      }),
      "version",
    ],
  ])("keeps %s, saying why it cannot be read, after the models that can", (_, text, reason) => {
    const storage = memory();
    storage.setItem(`${KEY_PREFIX}broken`, text);
    storage.setItem("another-setting", "1");
    const store = counting(storage);
    store.add(BLANK_DOCUMENT);
    const [first, second, ...rest] = store.list();
    expect(rest).toEqual([]);
    expect(first?.kind).toBe("model");
    // The text comes with the entry, so the page can give it to the user, who may lose it otherwise.
    expect(second).toMatchObject({ id: "broken", kind: "unreadable", text });
    const said = second?.kind === "unreadable" ? second.reason : "";
    expect(said).toContain(reason);
    // The reason is read by the model's author, who knows neither JSON nor the schema's paths.
    expect(said).not.toMatch(/JSON|Invalid|✖|→/u);
    expect(storage.getItem(`${KEY_PREFIX}broken`)).toBe(text);
  });

  it("says why the browser refused a model and keeps what it held", () => {
    const storage = memory();
    const store = counting(storage);
    store.add(BLANK_DOCUMENT);
    vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("The quota has been exceeded.");
    });
    expect(store.replace("model-1", RENAMED)).toEqual({
      ok: false,
      reason: "The quota has been exceeded.",
    });
    expect(store.find("model-1")).toMatchObject({ document: BLANK_DOCUMENT });
  });
});
