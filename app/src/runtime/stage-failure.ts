import { callbackOf } from "@mearman/motes-wasm";
import type { ModelCallback } from "@mearman/motes-wasm";
import type { ErrorResponse } from "@mearman/motes/web";
import { thrownAt } from "./printed-model.ts";

function ofTier(tier: string | undefined): string {
  return tier === undefined ? "" : ` of the tier "${tier}"`;
}

/**
 * A callback of a model as a sentence names it.
 * @param callback - The callback.
 * @returns Its name, starting a sentence.
 */
function nameOf(callback: ModelCallback): string {
  switch (callback.role) {
    case "constant":
      return `The constant "${callback.name}"`;
    case "coupling":
      return `The coupling "${callback.name}"`;
    case "field":
      return `The generated field "${callback.name}" of "${callback.kind}"`;
    case "layer":
      return `The layer "${callback.label}"`;
    case "metric":
      return `The metric "${callback.name}"`;
    case "rule":
      return `The rule "${callback.name}"${ofTier(callback.tier)}`;
    case "setup":
      return `The setup${ofTier(callback.tier)}`;
    case "space":
      return `The space${ofTier(callback.tier)}`;
    default:
      throw new Error(`Unknown callback ${JSON.stringify(callback satisfies never)}`);
  }
}

/**
 * What the stage says of an error that stopped it: which of the model's rules or other callbacks threw it, when one did, and where in the program, when the engine's stack says.
 * @param error - What was thrown.
 * @param source - The program the stage runs, or undefined for a registered model.
 * @returns The response.
 */
export function failureOf(error: unknown, source: string | undefined): ErrorResponse {
  const reason = error instanceof Error ? error.message : String(error);
  const callback = callbackOf(error);
  const offset = source === undefined ? undefined : thrownAt(source, error);

  return {
    message: callback === undefined ? reason : `${nameOf(callback)} failed: ${reason}`,
    type: "error",
    ...(callback === undefined ? {} : { callback }),
    ...(offset === undefined ? {} : { offset }),
  };
}
