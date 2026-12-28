/** A part of a model that is evaluated as the world is built, steps or is read, by what it was declared as: a function the engine runs, or a constant, a space or a layer worked out from the values of the world. */
export type ModelCallback =
  | { readonly role: "constant"; readonly name: string }
  | { readonly role: "coupling"; readonly name: string }
  | { readonly role: "field"; readonly kind: string; readonly name: string }
  | { readonly role: "layer"; readonly label: string }
  | { readonly role: "metric"; readonly name: string }
  | { readonly role: "rule"; readonly name: string; readonly tier: string | undefined }
  | { readonly role: "setup"; readonly tier: string | undefined }
  | { readonly role: "space"; readonly tier: string | undefined };

/** The callback each error left, held by the error, so a program that catches one gets exactly what the callback threw. */
const failures = new WeakMap<object, ModelCallback>();

/**
 * Runs a callback of a model and records it as the one that failed when it throws; the error goes on unchanged. An error that crosses several callbacks, as a generated field computed for a rule's read does, is the innermost's.
 * @param callback - The callback.
 * @param run - Runs it.
 * @returns What it returns.
 */
export function asCallback<T>(callback: ModelCallback, run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (typeof error === "object" && error !== null && !failures.has(error)) {
      failures.set(error, callback);
    }
    throw error;
  }
}

/**
 * The function of a model that threw an error, for a message that names it: a world throws what its rule or setup threw, unchanged, and this says which it was.
 * @param error - What building, stepping or reading a world threw.
 * @returns The callback, or undefined for an error no callback threw, such as a value a parameter refuses.
 */
export function callbackOf(error: unknown): ModelCallback | undefined {
  return typeof error === "object" && error !== null ? failures.get(error) : undefined;
}
