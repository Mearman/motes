/**
 * Where the address bar says the app is. The whole route lives in the fragment, because GitHub Pages has no fallback that would serve the app for a deep path.
 */
export type Route =
  | { readonly kind: "gallery" }
  | { readonly kind: "model"; readonly id: string }
  | { readonly kind: "run"; readonly state: string }
  | { readonly kind: "unknown"; readonly hash: string };

const MODEL_PREFIX = "#/model/";
const RUN_PREFIX = "#/run/";
const GALLERY_HASHES: readonly string[] = ["", "#", "#/"];

/**
 * Reads the fragment of the address.
 * @param hash - `location.hash`: empty or starting with `#`.
 * @returns The gallery for an empty fragment; a model opened at its defaults for `#/model/<id>`; a stored state for `#/run/<state>`; otherwise an unknown route.
 */
export function parseRoute(hash: string): Route {
  if (GALLERY_HASHES.includes(hash)) {
    return { kind: "gallery" };
  }
  if (hash.startsWith(MODEL_PREFIX) && hash.length > MODEL_PREFIX.length) {
    return { id: decodeURIComponent(hash.slice(MODEL_PREFIX.length)), kind: "model" };
  }
  if (hash.startsWith(RUN_PREFIX) && hash.length > RUN_PREFIX.length) {
    return { kind: "run", state: hash.slice(RUN_PREFIX.length) };
  }

  return { hash, kind: "unknown" };
}

/**
 * The fragment that opens a model at its defaults.
 * @param id - A model's identifier.
 * @returns The fragment, with its leading `#`.
 */
export function modelHash(id: string): string {
  return `${MODEL_PREFIX}${encodeURIComponent(id)}`;
}

/**
 * The fragment that holds a stored state.
 * @param state - The text `encodeState` produced.
 * @returns The fragment, with its leading `#`.
 */
export function runHash(state: string): string {
  return `${RUN_PREFIX}${state}`;
}
