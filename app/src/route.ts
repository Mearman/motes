/**
 * Where the address bar says the app is. The whole route lives in the fragment, because GitHub Pages has no fallback that would serve the app for a deep path.
 */
export type Route =
  | { readonly kind: "gallery" }
  | { readonly kind: "model"; readonly id: string }
  | { readonly kind: "run"; readonly state: string }
  | { readonly kind: "experiments" }
  | { readonly kind: "experiment"; readonly state: string }
  | { readonly kind: "new-experiment"; readonly model: string }
  | { readonly kind: "preset"; readonly id: string }
  | { readonly kind: "unknown"; readonly hash: string };

const MODEL_PREFIX = "#/model/";
const RUN_PREFIX = "#/run/";
const EXPERIMENTS_HASH = "#/experiments";
const EXPERIMENT_PREFIX = "#/experiment/";
const NEW_EXPERIMENT_PREFIX = "#/experiments/model/";
const PRESET_PREFIX = "#/experiments/example/";
const GALLERY_HASHES: readonly string[] = ["", "#", "#/"];

/**
 * Reads the fragment of the address.
 * @param hash - `location.hash`: empty or starting with `#`.
 * @returns The gallery for an empty fragment; a model opened at its defaults for `#/model/<id>`; a stored state for `#/run/<state>`; the experiments for `#/experiments`, an experiment link for `#/experiment/<state>`, a new experiment on a model for `#/experiments/model/<id>` and a worked example for `#/experiments/example/<id>`; otherwise an unknown route.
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
  if (hash === EXPERIMENTS_HASH) {
    return { kind: "experiments" };
  }
  if (hash.startsWith(EXPERIMENT_PREFIX) && hash.length > EXPERIMENT_PREFIX.length) {
    return { kind: "experiment", state: hash.slice(EXPERIMENT_PREFIX.length) };
  }
  if (hash.startsWith(NEW_EXPERIMENT_PREFIX) && hash.length > NEW_EXPERIMENT_PREFIX.length) {
    return {
      kind: "new-experiment",
      model: decodeURIComponent(hash.slice(NEW_EXPERIMENT_PREFIX.length)),
    };
  }
  if (hash.startsWith(PRESET_PREFIX) && hash.length > PRESET_PREFIX.length) {
    return { id: decodeURIComponent(hash.slice(PRESET_PREFIX.length)), kind: "preset" };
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

/**
 * The fragment of the experiments page.
 * @returns The fragment, with its leading `#`.
 */
export function experimentsHash(): string {
  return EXPERIMENTS_HASH;
}

/**
 * The fragment that holds an experiment.
 * @param state - The text `encodeExperiment` produced.
 * @returns The fragment, with its leading `#`.
 */
export function experimentHash(state: string): string {
  return `${EXPERIMENT_PREFIX}${state}`;
}

/**
 * The fragment that opens a new experiment on a model.
 * @param id - The model's identifier.
 * @returns The fragment, with its leading `#`.
 */
export function newExperimentHash(id: string): string {
  return `${NEW_EXPERIMENT_PREFIX}${encodeURIComponent(id)}`;
}

/**
 * The fragment that opens a worked example.
 * @param id - The example's identifier.
 * @returns The fragment, with its leading `#`.
 */
export function presetHash(id: string): string {
  return `${PRESET_PREFIX}${encodeURIComponent(id)}`;
}
