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
import { codeLanguageOf } from "./runtime/code-language.ts";
import { templates } from "./templates.ts";
import { parseRoute } from "./route.ts";
import type { Route } from "./route.ts";
import { documentModel, printedModel, shownModel, valuesFor } from "./runtime/printed.ts";
import { completeState, defaultState } from "./viewer-state.ts";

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
    }
  | { readonly kind: "problem"; readonly title: string; readonly message: string };

function problem(title: string, message: string): Opened {
  return { kind: "problem", message, title };
}

function findModel(id: string): ModelDefinition | Opened {
  return registered(id) ?? problem("No such model", `The library has no model called ${id}.`);
}

/**
 * Opens a document as a model by itself, its values fitted to the parameters it declares.
 * @param document - The document.
 * @param state - The link's state.
 * @param typed - The code the document was read from, if any.
 * @returns The opened document.
 */
function openDocument(
  document: MotesDocument,
  state: ViewerState,
  typed: TypedCode | undefined,
): Opened {
  return {
    document,
    kind: "document",
    state: { ...state, values: valuesFor(documentModel(document), state.values) },
    typed,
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
      "The code in this link imports neither the TypeScript engine (@mearman/motes-wasm) nor the Python engine (motes), so it is no model this viewer can open.",
    );
  }
  // The dialect's parsers are loaded only for a link that carries code, so the app's first load holds none of them.
  const { readDialect } = await import("./runtime/dialect.ts");
  const read = readDialect(language, text);

  return read.document === undefined
    ? { kind: "code", language, source: text, state }
    : openDocument(read.document, state, { language, text });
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

/**
 * Turns a route that names a model into something the viewer can open, never throwing, so a bad link shows a message and not a blank page.
 * @param route - A `model` or `run` route.
 * @returns The model with its state, or a title and a message.
 */
export async function openRoute(route: Extract<Route, { kind: "model" | "run" }>): Promise<Opened> {
  if (route.kind === "model") {
    const model = findModel(route.id);

    return "kind" in model ? model : { kind: "open", model, state: defaultState(model) };
  }
  let stored: ViewerState;
  try {
    stored = await decodeState(route.state, deflateCodec, templates);
  } catch (error) {
    if (error instanceof UrlStateVersionError || error instanceof UrlStateTemplateError) {
      return problem("This link is from another version", error.message);
    }
    if (error instanceof UrlStateError) {
      return problem("This link cannot be read", error.message);
    }
    throw error;
  }
  const { model } = stored;
  if (model.kind === "source") {
    return openCode(model.source, stored);
  }
  if (model.kind === "id") {
    return openLibrary(model.id, stored);
  }

  return model.id === undefined
    ? openDocument(model.document, stored, undefined)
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
