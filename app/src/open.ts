import type { MotesDocument } from "@mearman/motes/document";
import type { ModelDefinition } from "@mearman/motes-wasm";
import {
  decodeState,
  deflateCodec,
  UrlStateError,
  UrlStateTemplateError,
  UrlStateVersionError,
} from "@mearman/motes/web";
import type { ViewerState } from "@mearman/motes/web";
import { findModel as registered } from "./catalogue.ts";
import type { CodeLanguage, TypedCode } from "./document-editor/controller.ts";
import { codeLanguageOf, MODEL_CODE_IMPORTS } from "./runtime/code-language.ts";
import { templates } from "./templates.ts";
import { OLD_LINKS_HELP } from "./repository.ts";
import { modelHash, myModelsHash, parseRoute } from "./route.ts";
import type { Route } from "./route.ts";
import { documentModel, printedModel, shownModel, valuesFor } from "./runtime/printed.ts";
import { BLANK_DOCUMENT } from "./my-models/blank.ts";
import type { MyModels } from "./my-models/store.ts";
import { completeState, defaultState, unviewedState } from "./viewer-state.ts";

/** What a route to a model resolves to: a model of the library, the state to open it at and the edited document the link carries; a document of the user's own, carried whole or read from code of the block dialect; a model written as code outside the dialect, with the link's state; or the reason it cannot be opened. */
export type Opened =
  | {
      readonly kind: "code";
      readonly language: CodeLanguage;
      /** The code as the link holds it. */
      readonly source: string;
      /** The link's state; its values are checked once the code has run and declared its parameters. */
      readonly state: ViewerState;
    }
  | {
      readonly kind: "open";
      readonly model: ModelDefinition;
      readonly state: ViewerState;
      /** The model's template document as the link's author edited it, which the page opens in the editor and runs in place of the model; undefined for the model as the library has it. */
      readonly document?: MotesDocument | undefined;
    }
  | {
      readonly kind: "document";
      /** The document, which is a model by itself whatever its name. */
      readonly document: MotesDocument;
      readonly state: ViewerState;
      /** The code the document was read from, which the page's editor and address keep as written until an edit changes what it means; undefined for a document the link carries itself. */
      readonly typed: TypedCode | undefined;
      /** Its id in My models, which keeps every edit of it; undefined for a model that is not saved. */
      readonly saved: string | undefined;
      /** Whether the state names no view, so the stage shows the one the model's space opens with. */
      readonly unviewed: boolean;
      /** Whether it is the blank model, whose page says how to begin. */
      readonly blank: boolean;
    }
  | {
      readonly kind: "problem";
      readonly title: string;
      readonly message: string;
      /** Where the way back leads, for a problem met on the way from another page than the library. */
      readonly back?: WayBack;
      /** What can be opened in its place. */
      readonly instead?: WayBack;
      /** Where to read what to do about it. */
      readonly help?: WayBack;
    };

/** A way on from a page that cannot be shown. */
export interface WayBack {
  readonly href: string;
  readonly label: string;
}

/** The way back from a saved model that cannot be opened: the page that lists the saved models, where the rest of them are and one that cannot be read is given as a file. */
const TO_MY_MODELS: WayBack = { href: myModelsHash(), label: "Back to My models" };

function problem(title: string, message: string): Extract<Opened, { kind: "problem" }> {
  return { kind: "problem", message, title };
}

/** A problem with a model of My models, which leads back there. */
function mineProblem(title: string, message: string): Extract<Opened, { kind: "problem" }> {
  return { ...problem(title, message), back: TO_MY_MODELS };
}

function findModel(id: string): ModelDefinition | Opened {
  return registered(id) ?? problem("No such model", `The library has no model called ${id}.`);
}

/** What sets a document apart from one a link carries itself, at the link's view. */
type DocumentOrigin = Partial<
  Pick<Extract<Opened, { kind: "document" }>, "blank" | "saved" | "typed" | "unviewed">
>;

/**
 * Opens a document as a model by itself, its values fitted to the parameters it declares.
 * @param document - The document.
 * @param state - The state to open it at.
 * @param origin - Where it came from, if not from the link itself.
 * @returns The opened document.
 */
function openDocument(
  document: MotesDocument,
  state: ViewerState,
  origin: DocumentOrigin = {},
): Opened {
  return {
    blank: false,
    document,
    kind: "document",
    saved: undefined,
    state: { ...state, values: valuesFor(documentModel(document), state.values) },
    typed: undefined,
    unviewed: false,
    ...origin,
  };
}

/**
 * Opens a model written as code: code of the block dialect as the document it reads as, and any other as code alone.
 * @param text - The code.
 * @param state - The state to open it at.
 * @returns The opened model, or why neither engine runs the code.
 */
export async function openCode(text: string, state: ViewerState): Promise<Opened> {
  const language = codeLanguageOf(text);
  if (language === undefined) {
    return problem(
      "This link's code cannot run",
      `The code in this link is not a model’s. ${MODEL_CODE_IMPORTS}`,
    );
  }
  // The dialect's parsers are loaded only for a link that carries code, so the app's first load holds none of them.
  const { readDialect } = await import("./runtime/dialect.ts");
  const read = readDialect(language, text);

  return read.document === undefined
    ? { kind: "code", language, source: text, state }
    : openDocument(read.document, state, { typed: { language, text } });
}

/**
 * Opens a library model with its template document as the link's author edited it.
 * @param id - The model's id.
 * @param document - The edited document, which declares the parameters, so the values are fitted to its own rather than the library model's.
 * @param state - The link's state.
 * @returns The opened model, or a message when the library has none of that id.
 */
function openEdited(id: string, document: MotesDocument, state: ViewerState): Opened {
  const model = findModel(id);

  return "kind" in model
    ? model
    : {
        document,
        kind: "open",
        model,
        state: {
          ...state,
          values: valuesFor(shownModel(model, printedModel(document)), state.values),
        },
      };
}

/**
 * Opens a library model as the library has it.
 * @param id - The model's id.
 * @param state - The link's state.
 * @returns The opened model, or a message when the library has none of that id or the state does not fit it.
 */
function openLibrary(id: string, state: ViewerState): Opened {
  const model = findModel(id);
  if ("kind" in model) {
    return model;
  }
  try {
    return { kind: "open", model, state: completeState(model, state) };
  } catch (error) {
    return problem(
      "This link does not fit the model",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** A route to a model, which the model page opens. */
export type ModelRoute = Extract<Route, { kind: "model" | "my-model" | "new-model" | "run" }>;

/**
 * Reads a stored state.
 * @param text - The text `encodeState` produced.
 * @returns The state, or the message that says why it cannot be read.
 */
async function readState(
  text: string,
): Promise<
  Extract<Opened, { kind: "problem" }> | { readonly kind: "read"; readonly state: ViewerState }
> {
  try {
    return { kind: "read", state: await decodeState(text, deflateCodec, templates) };
  } catch (error) {
    if (error instanceof UrlStateVersionError || error instanceof UrlStateTemplateError) {
      const current = error instanceof UrlStateTemplateError ? registered(error.id) : undefined;

      return {
        ...problem(
          "This link is from another version",
          `${error.message} The release that made the link can still open it, so keep the link if you want what it holds.`,
        ),
        help: { href: OLD_LINKS_HELP, label: "How to open it" },
        ...(current === undefined
          ? {}
          : {
              instead: { href: modelHash(current.id), label: `Open the current ${current.title}` },
            }),
      };
    }
    if (error instanceof UrlStateError) {
      return problem("This link cannot be read", error.message);
    }
    throw error;
  }
}

/**
 * Opens a model kept in this browser: the document as last saved, at the state the address holds.
 * @param route - The route.
 * @param find - Finds an entry of My models.
 * @returns The opened model, or why it cannot be opened.
 */
async function openMine(
  route: Extract<Route, { kind: "my-model" }>,
  find: MyModels["find"],
): Promise<Opened> {
  const entry = find(route.id);
  if (entry === undefined) {
    return mineProblem(
      "No such model in this browser",
      "My models are kept only in the browser they were saved in, and this one has none at this address: it was deleted, or saved in another browser. A link copied from the model's page opens anywhere.",
    );
  }
  if (entry.kind === "unreadable") {
    return mineProblem(
      "This saved model cannot be read",
      `${entry.reason} My models gives what was saved as a file.`,
    );
  }
  const { document, id } = entry;
  if (route.state === undefined) {
    return openDocument(document, unviewedState({ document, kind: "document" }), {
      saved: id,
      unviewed: true,
    });
  }
  const read = await readState(route.state);

  return read.kind === "problem"
    ? { ...read, back: TO_MY_MODELS }
    : openDocument(document, read.state, { saved: id });
}

/**
 * Turns a route that names a model into something the viewer can open, never throwing, so a bad link shows a message and not a blank page.
 * @param route - The route.
 * @param find - Finds an entry of My models.
 * @returns The model with its state, or a title and a message.
 */
export async function openRoute(route: ModelRoute, find: MyModels["find"]): Promise<Opened> {
  if (route.kind === "model") {
    const model = findModel(route.id);

    return "kind" in model ? model : { kind: "open", model, state: defaultState(model) };
  }
  if (route.kind === "new-model") {
    return openDocument(
      BLANK_DOCUMENT,
      unviewedState({ document: BLANK_DOCUMENT, kind: "document" }),
      { blank: true, unviewed: true },
    );
  }
  if (route.kind === "my-model") {
    return openMine(route, find);
  }
  const read = await readState(route.state);
  if (read.kind === "problem") {
    return read;
  }
  const { state: stored } = read;
  const { model } = stored;
  if (model.kind === "source") {
    return openCode(model.source, stored);
  }
  if (model.kind === "id") {
    return openLibrary(model.id, stored);
  }

  return model.id === undefined
    ? openDocument(model.document, stored)
    : openEdited(model.id, model.document, stored);
}

/**
 * Opens code as typed on a page that shows the model a link carries, at the state the address holds.
 * @param text - The code.
 * @param hash - The address's fragment, which holds a run.
 * @returns The opened model.
 * @throws Error when the fragment holds no run.
 */
export async function openTyped(text: string, hash: string): Promise<Opened> {
  const route = parseRoute(hash);
  if (route.kind !== "run") {
    throw new Error(`the address ${hash} holds no run`);
  }

  return openCode(text, await decodeState(route.state, deflateCodec, templates));
}
