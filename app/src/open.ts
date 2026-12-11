import { modelById } from "@mearman/motes/models";
import type { ModelDefinition } from "@mearman/motes/models";
import { decodeState, deflateCodec, UrlStateError, UrlStateVersionError } from "@mearman/motes/web";
import type { ViewerState } from "@mearman/motes/web";
import type { Route } from "./route.ts";
import { completeState, defaultState } from "./viewer-state.ts";

/** What a route to a model resolves to: the model and the state to open it at, or the reason it cannot be opened. */
export type Opened =
  | { readonly kind: "open"; readonly model: ModelDefinition; readonly state: ViewerState }
  | { readonly kind: "problem"; readonly title: string; readonly message: string };

function problem(title: string, message: string): Opened {
  return { kind: "problem", message, title };
}

function findModel(id: string): ModelDefinition | Opened {
  try {
    return modelById(id);
  } catch {
    return problem("No such model", `The library has no model called ${id}.`);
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
    stored = await decodeState(route.state, deflateCodec);
  } catch (error) {
    if (error instanceof UrlStateVersionError) {
      return problem("This link is from another version", error.message);
    }
    if (error instanceof UrlStateError) {
      return problem("This link cannot be read", error.message);
    }
    throw error;
  }
  if (stored.model.kind === "source") {
    return problem(
      "A custom model",
      "This link holds the source of a model written elsewhere, which this viewer does not run yet.",
    );
  }
  const model = findModel(stored.model.id);
  if ("kind" in model) {
    return model;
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
