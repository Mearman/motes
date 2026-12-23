/**
 * Where the address bar says the app is. The whole route lives in the fragment, because GitHub Pages has no fallback that would serve the app for a deep path.
 */
export type Route =
  | { readonly kind: "gallery" }
  | { readonly kind: "model"; readonly id: string }
  | { readonly kind: "run"; readonly state: string }
  | { readonly kind: "my-models" }
  | {
      readonly kind: "my-model";
      readonly id: string;
      /** The stored state to open it at, or undefined to open it at its defaults. */
      readonly state: string | undefined;
    }
  | { readonly kind: "new-model" }
  | { readonly kind: "experiments" }
  | { readonly kind: "experiment"; readonly state: string }
  | { readonly kind: "new-experiment"; readonly model: string }
  | {
      readonly kind: "new-own-experiment";
      /** A stored state that carries the model. */
      readonly state: string;
    }
  | { readonly kind: "preset"; readonly id: string }
  | { readonly kind: "unknown"; readonly hash: string };

const MODEL_PREFIX = "#/model/";
const RUN_PREFIX = "#/run/";
const MY_MODELS_HASH = "#/mine";
const MY_MODEL_PREFIX = "#/mine/";
const NEW_MODEL_HASH = "#/new";
const EXPERIMENTS_HASH = "#/experiments";
const EXPERIMENT_PREFIX = "#/experiment/";
const NEW_EXPERIMENT_PREFIX = "#/experiments/model/";
const NEW_OWN_EXPERIMENT_PREFIX = "#/experiments/run/";
const PRESET_PREFIX = "#/experiments/example/";
const GALLERY_HASHES: readonly string[] = ["", "#", "#/"];

/**
 * Reads the fragment of the address.
 * @param hash - `location.hash`: empty or starting with `#`.
 * @returns The gallery for an empty fragment; a model opened at its defaults for `#/model/<id>`; a stored state for `#/run/<state>`; the models kept in this browser for `#/mine`, one of them for `#/mine/<id>` or at a stored state for `#/mine/<id>/<state>`, and a blank one for `#/new`; the experiments for `#/experiments`, an experiment link for `#/experiment/<state>`, a new experiment on a model for `#/experiments/model/<id>`, or on the model a stored state carries for `#/experiments/run/<state>`, and a worked example for `#/experiments/example/<id>`; otherwise an unknown route.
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
  if (hash === MY_MODELS_HASH) {
    return { kind: "my-models" };
  }
  if (hash.startsWith(MY_MODEL_PREFIX) && hash.length > MY_MODEL_PREFIX.length) {
    const [id = "", ...state] = hash.slice(MY_MODEL_PREFIX.length).split("/");

    return id === ""
      ? { hash, kind: "unknown" }
      : { id, kind: "my-model", state: state.length === 0 ? undefined : state.join("/") };
  }
  if (hash === NEW_MODEL_HASH) {
    return { kind: "new-model" };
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
  if (
    hash.startsWith(NEW_OWN_EXPERIMENT_PREFIX) &&
    hash.length > NEW_OWN_EXPERIMENT_PREFIX.length
  ) {
    return { kind: "new-own-experiment", state: hash.slice(NEW_OWN_EXPERIMENT_PREFIX.length) };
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
 * The fragment of the models kept in this browser.
 * @returns The fragment, with its leading `#`.
 */
export function myModelsHash(): string {
  return MY_MODELS_HASH;
}

/**
 * The fragment that opens a model kept in this browser.
 * @param id - Its id.
 * @param state - The text `encodeState` produced, to open it at that state; its defaults without one.
 * @returns The fragment, with its leading `#`.
 */
export function myModelHash(id: string, state?: string): string {
  return `${MY_MODEL_PREFIX}${id}${state === undefined ? "" : `/${state}`}`;
}

/**
 * The fragment that opens a blank model.
 * @returns The fragment, with its leading `#`.
 */
export function newModelHash(): string {
  return NEW_MODEL_HASH;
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
 * The fragment that opens a new experiment on the model a stored state carries, which is none of the library's.
 * @param state - The text `encodeState` produced.
 * @returns The fragment, with its leading `#`.
 */
export function newOwnExperimentHash(state: string): string {
  return `${NEW_OWN_EXPERIMENT_PREFIX}${state}`;
}

/**
 * The fragment that opens a worked example.
 * @param id - The example's identifier.
 * @returns The fragment, with its leading `#`.
 */
export function presetHash(id: string): string {
  return `${PRESET_PREFIX}${encodeURIComponent(id)}`;
}
