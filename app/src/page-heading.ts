import { findModel } from "./catalogue.ts";
import { findPreset } from "./experiments/presets.ts";
import { BLANK_DOCUMENT } from "./my-models/blank.ts";
import type { Route } from "./route.ts";
import { headlineOf } from "./runtime/printed.ts";

/** A route whose page waits for something, its code or the model its address holds, before it can draw itself. */
export type AwaitedRoute = Exclude<Route, { readonly kind: "gallery" | "unknown" }>;

/** The heading of a page of each kind while the address alone does not say which model it is about. */
const MODEL = "Model";
const EXPERIMENT = "Experiment";

/**
 * The heading of an experiment on a model of the library.
 * @param id - The model's id.
 * @returns The heading, which names no model where the library has none by that id.
 */
function experimentOn(id: string | undefined): string {
  const model = id === undefined ? undefined : findModel(id);

  return model === undefined ? EXPERIMENT : `${EXPERIMENT}: ${model.title}`;
}

/**
 * The heading of a page as far as its address says it, which the page is headed by while it opens: the heading the open page has wherever the address names the model, and the kind of page where only what the address holds or the browser keeps does.
 * @param route - The page's route.
 * @returns The heading's text.
 */
export function awaitedHeading(route: AwaitedRoute): string {
  switch (route.kind) {
    case "model":
      return findModel(route.id)?.title ?? MODEL;
    case "my-model":
    case "run":
      return MODEL;
    case "new-model":
      return headlineOf(BLANK_DOCUMENT).title;
    case "my-models":
      return "My models";
    case "experiments":
      return "Experiments";
    case "new-experiment":
      return experimentOn(route.model);
    case "preset":
      return experimentOn(findPreset(route.id)?.experiment.model);
    case "experiment":
    case "new-own-experiment":
      return EXPERIMENT;
    default:
      throw new Error(`Unknown route ${JSON.stringify(route satisfies never)}`);
  }
}
