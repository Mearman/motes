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
import type { CodeLanguage } from "./document-editor/controller.ts";
import { codeLanguageOf } from "./runtime/code-language.ts";
import { templates } from "./templates.ts";
import type { Route } from "./route.ts";
import { printedModel, shownModel, valuesFor } from "./runtime/printed.ts";
import { completeState, defaultState } from "./viewer-state.ts";

/** What a route to a model resolves to: a model of the library, the state to open it at and the edited document the link carries; a model written as code that the link carries with its state; or the reason it cannot be opened. */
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
  | { readonly kind: "problem"; readonly title: string; readonly message: string };

function problem(title: string, message: string): Opened {
  return { kind: "problem", message, title };
}

function findModel(id: string): ModelDefinition | Opened {
  return registered(id) ?? problem("No such model", `The library has no model called ${id}.`);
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
  if (stored.model.kind === "source") {
    const { source } = stored.model;
    const language = codeLanguageOf(source);

    return language === undefined
      ? problem(
          "This link's code cannot run",
          "The code in this link imports neither the TypeScript engine (@mearman/motes-wasm) nor the Python engine (motes), so it is no model this viewer can open.",
        )
      : { kind: "code", language, source, state: stored };
  }
  const model = findModel(stored.model.id);
  if ("kind" in model) {
    return model;
  }
  if (stored.model.kind === "document") {
    const { document } = stored.model;

    // The edited document declares the parameters, so the values are fitted to its own rather than the library model's.
    return {
      document,
      kind: "open",
      model,
      state: {
        ...stored,
        values: valuesFor(shownModel(model, printedModel(document)), stored.values),
      },
    };
  }
  try {
    return { kind: "open", model, state: completeState(model, stored) };
  } catch (error) {
    return problem(
      "This link does not fit the model",
      error instanceof Error ? error.message : String(error),
    );
  }
}
