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

/**
 * Fits a view to the system it is shown on, so a link edited by hand or made for another shape of lattice still draws: axes are clamped to the axes that exist and made different, each fixed coordinate is clamped into its axis and a missing one is the middle, a layer past the last is the first, and a hidden agent layer the model does not have is dropped.
 * @param view - The view, possibly from a link.
 * @param sizes - The number of cells along each lattice axis, or an empty list for a space that is not a lattice.
 * @param layers - How many cell layers the model has.
 * @param agentLayers - How many agent layers the model has.
 * @returns A view that `sliceLayout` accepts.
 */
export function normaliseView(
  view: ViewOptions,
  sizes: readonly number[],
  layers: number,
  agentLayers: number,
): ViewOptions {
  const last = Math.max(0, sizes.length - 1);
  const across = Math.min(view.axes[0], last);
  let down = Math.min(view.axes[1], last);
  if (down === across && last > 0) {
    down = (across + 1) % sizes.length;
  }

  return {
    axes: [across, down],
    cells: view.cells,
    ...(view.cutaway === undefined ? {} : { cutaway: view.cutaway }),
    fixed: sizes.map((size, index) =>
      Math.min(size - 1, Math.max(0, view.fixed[index] ?? Math.floor(size / 2))),
    ),
    hiddenAgents: view.hiddenAgents.filter((index) => index < agentLayers),
    layer: view.layer < layers ? view.layer : 0,
    ...(view.segment === undefined ? {} : { segment: Math.max(0, Math.trunc(view.segment)) }),
  };
}
