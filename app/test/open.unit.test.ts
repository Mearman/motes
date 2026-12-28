import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkDocument, documentHash, printPython, printTypeScript } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import {
  base64urlDecode,
  base64urlEncode,
  deflateCodec,
  encodeState,
  utf8Decode,
  utf8Encode,
} from "@mearman/motes/web";
import type { ViewerState } from "@mearman/motes/web";
import { findModel } from "../src/catalogue.ts";
import { editorState } from "../src/document-editor/controller.ts";
import { openRoute as openRouteWith } from "../src/open.ts";
import type { Opened } from "../src/open.ts";
import { BLANK_DOCUMENT } from "../src/my-models/blank.ts";
import { OLD_LINKS_HELP } from "../src/repository.ts";
import { myModelsHash } from "../src/route.ts";
import { templates } from "../src/templates.ts";
import { defaultState } from "../src/viewer-state.ts";

const life = findModel("life");
if (life === undefined) {
  throw new Error("the engine registers no life model");
}
const FUTURE_ENGINE = 99;
const LATER_TICK = 40;
const BAD_SIZE = -1;
const CODE_SEED = 7;
const CODE_TICK = 25;
/** A template version no release had: sixteen hex digits that are not the hash of the life template. */
const OTHER_TEMPLATE_VERSION = "0000000000000000";

/**
 * A model written as code outside the block dialect, read from the examples.
 * @param path - The example's path under `examples`.
 * @returns Its text.
 */
function example(...path: readonly string[]): string {
  return readFileSync(join(import.meta.dirname, "..", "..", "examples", ...path), "utf8");
}

/** Opens a route in a browser that keeps no model. */
async function openRoute(route: Parameters<typeof openRouteWith>[0]): Promise<Opened> {
  return openRouteWith(route, () => undefined);
}

async function run(
  state: Parameters<typeof encodeState>[0],
): Promise<Parameters<typeof openRoute>[0]> {
  return { kind: "run", state: await encodeState(state, deflateCodec, templates) };
}

describe("opening a route", () => {
  it("opens a model at its defaults", async () => {
    const opened = await openRoute({ id: "life", kind: "model" });
    expect(opened).toEqual({ kind: "open", model: life, state: defaultState(life) });
  });

  it("opens a stored state", async () => {
    const state = { ...defaultState(life), tick: LATER_TICK };
    expect(await openRoute(await run(state))).toMatchObject({ kind: "open", state });
  });

  it.each([
    ["typescript", example("typescript", "model", "life.ts")],
    ["python", example("python", "model", "life.py")],
  ] as const)(
    "opens a link holding a model's %s written outside the dialect as a code-only model, at the link's seed, tick and values",
    async (language, source) => {
      const state = {
        ...defaultState(life),
        model: { kind: "source", source } as const,
        seed: CODE_SEED,
        tick: CODE_TICK,
      };
      expect(await openRoute(await run(state))).toEqual({ kind: "code", language, source, state });
    },
  );

  it("says what is wrong instead of failing", async () => {
    const problems = await Promise.all([
      openRoute({ id: "nope", kind: "model" }),
      openRoute(await run({ ...defaultState(life), model: { id: "nope", kind: "id" } })),
      openRoute(await run({ ...defaultState(life), engine: FUTURE_ENGINE })),
      openRoute({ kind: "run", state: "garbage" }),
      openRoute(await run({ ...defaultState(life), values: { size: BAD_SIZE } })),
      openRoute(await run({ ...defaultState(life), model: { kind: "source", source: "x" } })),
    ]);
    for (const opened of problems) {
      expect(opened.kind).toBe("problem");
    }
    const version = problems[2];
    expect(version.kind === "problem" ? version.message : "").toContain(
      `version ${String(FUTURE_ENGINE)}`,
    );
    // Code that imports neither model API runs on neither the stage nor Python, and the page says what a model's code imports.
    const neither = problems[5];
    expect(neither.kind === "problem" ? neither.message : "").toContain("from motes.model");
  });
});

/** The setup salt the edit gives the Game of Life, which seeds its first state differently from its template's. */
const EDITED_SALT = 4242;
/** A parameter only the edited document declares, at a value other than its default. */
const GUSTS: MotesDocument["params"][number] = { def: 3, id: "gusts", max: 9, min: 1, t: "int" };
const GUSTS_VALUE = 7;

/**
 * The Game of Life's template document with its setup salt changed and a parameter added, as an edit in any of the editor's views makes it.
 * @returns The edited document.
 */
function editedLife(): MotesDocument {
  const template = checkDocument(
    JSON.parse(
      readFileSync(
        join(import.meta.dirname, "..", "..", "src", "models", "documents", "life.json"),
        "utf8",
      ),
    ),
  );
  if (!template.ok) {
    throw new Error("the life template is not a valid document");
  }
  const edited = checkDocument({
    ...template.document,
    params: [...template.document.params, GUSTS],
    setup: { ...template.document.setup, salt: EDITED_SALT },
  });
  if (!edited.ok) {
    throw new Error(JSON.stringify(edited.diagnostics));
  }

  return edited.document;
}

describe("opening a link to an edited model", () => {
  it("opens the template's model with the edited document, its own parameters and the link's tick", async () => {
    const document = editedLife();
    const state: ViewerState = {
      ...defaultState(life),
      model: { document, id: "life", kind: "document" },
      tick: LATER_TICK,
      values: { ...defaultState(life).values, gusts: GUSTS_VALUE },
    };
    const opened = await openRoute(await run(state));
    if (opened.kind !== "open") {
      throw new Error(`the link did not open: ${JSON.stringify(opened)}`);
    }
    expect(opened.model).toBe(life);
    expect(opened.document === undefined ? undefined : documentHash(opened.document)).toBe(
      documentHash(document),
    );
    expect(opened.state.tick).toBe(LATER_TICK);
    expect(opened.state.values.gusts).toBe(GUSTS_VALUE);
  });

  it("says what is wrong with a link to an edited model the library does not have", async () => {
    const opened = await openRoute(
      await run({
        ...defaultState(life),
        model: { document: editedLife(), id: "nope", kind: "document" },
      }),
    );
    expect(opened.kind).toBe("problem");
  });

  it("opens an edit of heavens-river, whose whole document is longer than a link holds", async () => {
    const template = await templates("heavens-river");
    const model = findModel("heavens-river");
    if (template === undefined || model === undefined) {
      throw new Error("the library has no heavens-river template");
    }
    const document: MotesDocument = {
      ...template,
      setup: { ...template.setup, salt: template.setup.salt + 1 },
    };
    const opened = await openRoute(
      await run({ ...defaultState(model), model: { document, id: model.id, kind: "document" } }),
    );
    expect(opened.kind === "open" ? opened.document : opened).toEqual(document);
  });

  it("says a link made from another release's template is from another version", async () => {
    const link = await encodeState(
      { ...defaultState(life), model: { document: editedLife(), id: "life", kind: "document" } },
      deflateCodec,
      templates,
    );
    const [engine, payload, edit] = link.split(".");
    const parsed: unknown = JSON.parse(utf8Decode(base64urlDecode(payload ?? "")));
    if (typeof parsed !== "object" || parsed === null) {
      throw new Error("the link's payload is not an object");
    }
    // The payload as a link made from another release's life template spells it: the same keys, with that template's version.
    const older = base64urlEncode(
      utf8Encode(JSON.stringify({ ...parsed, b: OTHER_TEMPLATE_VERSION })),
    );
    const opened = await openRoute({
      kind: "run",
      state: [engine, older, edit].join("."),
    });
    if (opened.kind !== "problem") {
      throw new Error(`the link opened as ${opened.kind}`);
    }
    expect(opened).toMatchObject({
      help: { href: OLD_LINKS_HELP },
      instead: { href: "#/model/life", label: `Open the current ${life.title}` },
      title: "This link is from another version",
    });
    expect(opened.message).toMatch(/release that made the link can still open it/u);
    // A word of the source code, which the app's pages never explain to a reader.
    expect(opened.message).not.toContain("template");
  });

  it("points a link of another engine version, which names no model it can read, at the same help", async () => {
    const opened = await openRoute({ kind: "run", state: "99.e30" });
    expect(opened).toMatchObject({
      help: { href: OLD_LINKS_HELP },
      title: "This link is from another version",
    });
    expect(opened).not.toHaveProperty("instead");
  });

  it("leads to a section the upgrade notes have", () => {
    const [, section] = OLD_LINKS_HELP.split("#");
    const notes = readFileSync(
      join(import.meta.dirname, "..", "..", "docs", "upgrading.md"),
      "utf8",
    );
    const headings = [...notes.matchAll(/^#+ (.+)$/gmu)].map(([, heading = ""]) =>
      heading.toLowerCase().replaceAll(" ", "-"),
    );
    expect(headings).toContain(section);
  });
});

/** The id of a model no library model has. */
const OWN_NAME = "windy-life";

/** A document by an id: the library's, or one it does not have. */
const NAMES = [OWN_NAME, "life"] as const;

describe("opening a link to a model of the user's own", () => {
  const cases = NAMES.flatMap((name) =>
    (["typescript", "python"] as const).map((language) => ({ language, name })),
  );

  it.each(cases)(
    "opens $language in the dialect, named $name, as a document whose view keeps the link's exact text, at the link's seed, tick and values",
    async ({ language, name }) => {
      const document: MotesDocument = { ...editedLife(), name };
      const printed = (language === "python" ? printPython : printTypeScript)(document).text;
      // Quotes and spacing the printers never write.
      const source = printed.replaceAll('"', "'").replaceAll(", ", ",  ");
      const state: ViewerState = {
        ...defaultState(life),
        model: { kind: "source", source },
        seed: CODE_SEED,
        tick: CODE_TICK,
        values: { ...defaultState(life).values, gusts: GUSTS_VALUE },
      };
      const opened = await openRoute(await run(state));
      if (opened.kind !== "document") {
        throw new Error(`the link did not open as a document: ${JSON.stringify(opened)}`);
      }
      expect(opened.document.name).toBe(name);
      expect(opened.document.setup.salt).toBe(EDITED_SALT);
      expect(opened.typed).toEqual({ language, text: source });
      expect(opened.state).toEqual(state);
      const editor = editorState(opened.document, opened.typed);
      expect(editor.code[language].text).toBe(source);
      expect(editor.refused).toBeUndefined();
    },
  );

  it("drops a value the document's parameters do not accept, for the document's default", async () => {
    const source = printTypeScript({ ...editedLife(), name: OWN_NAME }).text;
    const opened = await openRoute(
      await run({
        ...defaultState(life),
        model: { kind: "source", source },
        values: { gusts: GUSTS.def + 1 / 2, unknown: 1 },
      }),
    );
    expect(opened.kind === "document" ? opened.state.values : opened).toEqual(
      Object.fromEntries(editedLife().params.map((parameter) => [parameter.id, parameter.def])),
    );
  });

  it("opens the whole document an edited model of the user's own is linked by, block positions included", async () => {
    const document: MotesDocument = {
      ...editedLife(),
      name: "life",
      ui: { setup: { x: 40, y: 80 } },
    };
    const state: ViewerState = {
      ...defaultState(life),
      model: { document, kind: "document" },
      tick: LATER_TICK,
      values: { ...defaultState(life).values, gusts: GUSTS_VALUE },
    };
    const opened = await openRoute(await run(state));
    expect(opened).toEqual({
      blank: false,
      document,
      kind: "document",
      saved: undefined,
      state,
      typed: undefined,
      unviewed: false,
    });
  });
});

describe("opening a model of the user's own", () => {
  const SAVED = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
  const saved = { document: BLANK_DOCUMENT, id: SAVED, kind: "model", saved: 1 } as const;

  it("opens the blank model at a view the page has yet to choose", async () => {
    expect(await openRoute({ kind: "new-model" })).toMatchObject({
      blank: true,
      document: BLANK_DOCUMENT,
      kind: "document",
      saved: undefined,
      unviewed: true,
    });
  });

  it("opens a saved model as last saved, at its defaults or at the address's state", async () => {
    const find = (id: string): typeof saved | undefined => (id === SAVED ? saved : undefined);
    const opened = await openRouteWith({ id: SAVED, kind: "my-model", state: undefined }, find);
    expect(opened).toMatchObject({
      blank: false,
      document: BLANK_DOCUMENT,
      saved: SAVED,
      state: { tick: 0, values: { size: BLANK_DOCUMENT.params[0]?.def } },
      unviewed: true,
    });
    const state = await encodeState(
      { ...defaultState(life), model: { id: SAVED, kind: "id" }, tick: LATER_TICK },
      deflateCodec,
      templates,
    );
    expect(await openRouteWith({ id: SAVED, kind: "my-model", state }, find)).toMatchObject({
      document: BLANK_DOCUMENT,
      saved: SAVED,
      state: { tick: LATER_TICK },
      unviewed: false,
    });
  });

  it("says when this browser keeps no such model, or one it cannot read, and leads back to My models", async () => {
    const back = { href: myModelsHash(), label: "Back to My models" };
    expect(await openRoute({ id: SAVED, kind: "my-model", state: undefined })).toMatchObject({
      back,
      kind: "problem",
      title: "No such model in this browser",
    });
    const unreadable = await openRouteWith(
      { id: SAVED, kind: "my-model", state: undefined },
      (id) => ({ id, kind: "unreadable", reason: "It is not JSON.", text: "{" }),
    );
    expect(unreadable).toMatchObject({ back, kind: "problem" });
    expect(unreadable.kind === "problem" ? unreadable.message : "").toContain("It is not JSON.");
    const find = (id: string): typeof saved | undefined => (id === SAVED ? saved : undefined);
    expect(
      await openRouteWith({ id: SAVED, kind: "my-model", state: "garbage" }, find),
    ).toMatchObject({ back, kind: "problem" });
    // A link's own faults are not a saved model's, so its way back is the page's own.
    expect(await openRoute({ kind: "run", state: "garbage" })).not.toHaveProperty("back");
  });
});
