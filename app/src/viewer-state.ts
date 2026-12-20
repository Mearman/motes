import {
  defaultSlice,
  defaultWorldView,
  ENGINE_MAJOR_VERSION,
  spaceShape,
} from "@mearman/motes/web";
import type { ViewerState, ViewOptions } from "@mearman/motes/web";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { withModelWorld } from "./catalogue.ts";

/** The seed a model starts with when a link does not give one. */
export const DEFAULT_SEED = 1;

/**
 * The state of a model at its defaults: tick 0, the first layer, the first two axes cut through the middle of the others (the centre of a model of three or four dimensions), and the space's preferred three-dimensional view (a box of a lattice of three or more axes, a globe of a sphere) where it has one.
 * @param model - The model.
 * @returns The state.
 */
export function defaultState(model: ModelDefinition): ViewerState {
  return withModelWorld(model, { seed: DEFAULT_SEED, values: {} }, (world) => {
    const slice = defaultSlice(world);

    return {
      engine: ENGINE_MAJOR_VERSION,
      model: { id: model.id, kind: "id" },
      seed: DEFAULT_SEED,
      tick: 0,
      values: world.values,
      view: {
        axes: slice.axes,
        cells: true,
        fixed: slice.fixed,
        hiddenAgents: [],
        layer: 0,
        world: defaultWorldView(spaceShape(world)),
      },
    };
  });
}

/**
 * Makes a stored state complete and has the engine check it against the model, so a link made for an older revision of the model still opens.
 * @param model - The model the state names.
 * @param state - The state, whose parameters may be a subset.
 * @returns The state with every parameter present.
 * @throws RangeError when a parameter is unknown or outside its range.
 */
export function completeState(model: ModelDefinition, state: ViewerState): ViewerState {
  return { ...state, values: withModelWorld(model, state, (world) => world.values) };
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
