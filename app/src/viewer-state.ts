import { defaultSlice, ENGINE_MAJOR_VERSION } from "@mearman/motes/web";
import { instantiate, resolveValues } from "@mearman/motes/models";
import type { ModelDefinition } from "@mearman/motes/models";
import type { ViewerState, ViewOptions } from "@mearman/motes/web";

/** The seed a model starts with when a link does not give one. */
export const DEFAULT_SEED = 1;

/**
 * The state of a model at its defaults: tick 0, the first layer, the first two axes cut through the middle.
 * @param model - The model.
 * @returns The state.
 */
export function defaultState(model: ModelDefinition): ViewerState {
  const { space } = instantiate(model, {}, DEFAULT_SEED);
  const slice = defaultSlice(space);

  return {
    engine: ENGINE_MAJOR_VERSION,
    model: { id: model.id, kind: "id" },
    seed: DEFAULT_SEED,
    tick: 0,
    values: resolveValues(model, {}),
    view: { axes: slice.axes, fixed: slice.fixed, layer: 0 },
  };
}

/**
 * Makes a stored state complete and checks it against the model, so a link made for an older revision of the model still opens.
 * @param model - The model the state names.
 * @param state - The state, whose parameters may be a subset.
 * @returns The state with every parameter present.
 * @throws RangeError when a parameter is unknown or outside its range.
 */
export function completeState(model: ModelDefinition, state: ViewerState): ViewerState {
  return { ...state, values: resolveValues(model, state.values) };
}

/**
 * Replaces the view of a state.
 * @param state - The state.
 * @param view - The new view.
 * @returns The state with the view.
 */
export function withView(state: ViewerState, view: ViewOptions): ViewerState {
  return { ...state, view };
}

/**
 * Fits a view to the system it is shown on, so a link edited by hand or made for another shape of lattice still draws: axes are clamped to the axes that exist and made different, each fixed coordinate is clamped into its axis and a missing one is the middle, and a layer past the last is the first.
 * @param view - The view, possibly from a link.
 * @param sizes - The number of cells along each lattice axis, or an empty list for a space that is not a lattice.
 * @param layers - How many layers the model has.
 * @returns A view that `sliceLayout` accepts.
 */
export function normaliseView(
  view: ViewOptions,
  sizes: readonly number[],
  layers: number,
): ViewOptions {
  const last = Math.max(0, sizes.length - 1);
  const across = Math.min(view.axes[0], last);
  let down = Math.min(view.axes[1], last);
  if (down === across && last > 0) {
    down = (across + 1) % sizes.length;
  }

  return {
    axes: [across, down],
    fixed: sizes.map((size, index) =>
      Math.min(size - 1, Math.max(0, view.fixed[index] ?? Math.floor(size / 2))),
    ),
    layer: view.layer < layers ? view.layer : 0,
  };
}
