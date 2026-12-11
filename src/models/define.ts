import type { Space } from "../core/topology.ts";
import type { World } from "../core/world-types.ts";
import type { ParameterSpace, ParameterValue } from "../search/parameter.ts";

/**
 * How a field is turned into colour. Names only: the renderer owns the actual colours, so a model says what the numbers mean and every renderer (canvas, WebGL, a slice of a higher dimension) draws it consistently.
 */
export type PaletteName =
  "binary" | "categorical" | "diverging" | "sequential" | "terrain" | "water";

/**
 * One drawable layer of a model: a field of a kind, mapped through a palette over a range.
 */
export interface LayerSpec {
  /** The kind whose motes are drawn. */
  readonly kind: string;
  /** The field to draw. */
  readonly field: string;
  /** What the layer is called in the interface. */
  readonly label: string;
  /** How values become colours. */
  readonly palette: PaletteName;
  /** The values mapped to the ends of the palette, or `auto` to fit what is on screen. */
  readonly range: readonly [number, number] | "auto";
}

/**
 * A model brought to life with chosen parameter values and a seed.
 */
export interface ModelInstance {
  /** The world, at tick 0 with the model's initial state in place. */
  readonly world: World;
  /** The space the world lives in. */
  readonly space: Space;
  /** The layers a renderer should offer, first the one shown by default. */
  readonly layers: readonly LayerSpec[];
  /**
   * Named numbers that summarise the current state: what a search optimises, what the interface plots and what the stored baselines pin.
   * @returns The metrics, each a finite number.
   */
  metrics: () => Record<string, number>;
}

/**
 * The family a model belongs to, for browsing.
 */
export type ModelCategory =
  "collective" | "ecology" | "fluids" | "lattice" | "plants" | "showcase" | "social";

/**
 * A model of the library: a named set of parameters and a function that builds a world from chosen values. Parameters are declared once here and drive the sliders of the interface, the share link, the command-line flags and the search space alike.
 */
export interface ModelDefinition {
  /** A stable identifier, lower case with hyphens, used in links. */
  readonly id: string;
  /** The title shown in the interface. */
  readonly title: string;
  /** One or two sentences on what the model shows. */
  readonly summary: string;
  /** The family it belongs to. */
  readonly category: ModelCategory;
  /** The parameters a user or a search may change. */
  readonly parameters: ParameterSpace;
  /** The value of every parameter when none is chosen. */
  readonly defaults: Readonly<Record<string, ParameterValue>>;
  /** How many ticks the stored baseline of this model runs. */
  readonly baselineTicks: number;
  /**
   * Builds the model.
   * @param values - A value for every parameter.
   * @param seed - The seed of the world's generator and of any generated content.
   * @returns The instance at tick 0.
   */
  build: (values: Readonly<Record<string, ParameterValue>>, seed: number) => ModelInstance;
}

/**
 * Checks a model's declaration and returns it.
 * @param model - The model.
 * @returns The same model.
 * @throws RangeError when a default is missing, unknown or outside its parameter's range.
 */
export function defineModel(model: ModelDefinition): ModelDefinition {
  resolveValues(model, {});
  if (!Number.isInteger(model.baselineTicks) || model.baselineTicks < 0) {
    throw new RangeError(`${model.id}: baselineTicks must be a non-negative integer`);
  }

  return model;
}

function check(model: ModelDefinition, name: string, value: ParameterValue): void {
  const spec = model.parameters[name];
  if (spec === undefined) {
    throw new RangeError(`${model.id} has no parameter ${name}`);
  }
  const fail = (reason: string): never => {
    throw new RangeError(`${model.id}.${name}: ${reason}`);
  };
  if (spec.kind === "choice") {
    if (!spec.choices.includes(value)) {
      fail(`${String(value)} is not one of the choices`);
    }

    return;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail("a number is required");

    return;
  }
  if (spec.kind === "integer" && !Number.isInteger(value)) {
    fail("an integer is required");
  }
  if (value < spec.min || value > spec.max) {
    fail(`${String(value)} is outside [${String(spec.min)}, ${String(spec.max)}]`);
  }
}

/**
 * Merges chosen values over a model's defaults and validates every one.
 * @param model - The model.
 * @param chosen - Values for some or all parameters.
 * @returns A value for every parameter.
 * @throws RangeError when a name is unknown or a value is outside its parameter's range.
 */
export function resolveValues(
  model: ModelDefinition,
  chosen: Readonly<Record<string, ParameterValue>>,
): Record<string, ParameterValue> {
  const values: Record<string, ParameterValue> = {};
  for (const name of Object.keys(model.parameters)) {
    const value = chosen[name] ?? model.defaults[name];
    if (value === undefined) {
      throw new RangeError(`${model.id}.${name} has no default and no chosen value`);
    }
    check(model, name, value);
    values[name] = value;
  }
  for (const name of Object.keys(chosen)) {
    if (!(name in model.parameters)) {
      throw new RangeError(`${model.id} has no parameter ${name}`);
    }
  }

  return values;
}

/**
 * Builds a model with chosen values over its defaults.
 * @param model - The model.
 * @param chosen - Values for some or all parameters.
 * @param seed - The seed.
 * @returns The instance at tick 0.
 */
export function instantiate(
  model: ModelDefinition,
  chosen: Readonly<Record<string, ParameterValue>>,
  seed: number,
): ModelInstance {
  return model.build(resolveValues(model, chosen), seed);
}

/**
 * Runs a model for some ticks and reads its metrics: the function a search calls as its evaluation, and the one the baselines pin.
 * @param model - The model.
 * @param chosen - Values for some or all parameters.
 * @param seed - The seed.
 * @param ticks - How many ticks to run.
 * @returns The metrics after the run.
 */
export function evaluateModel(
  model: ModelDefinition,
  chosen: Readonly<Record<string, ParameterValue>>,
  seed: number,
  ticks: number,
): Record<string, number> {
  const instance = instantiate(model, chosen, seed);
  instance.world.run(ticks);

  return instance.metrics();
}
