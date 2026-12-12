import { engine } from "./engine.ts";
import type { EngineModelWorldHandle } from "./engine.ts";
import { toEngineJson } from "./json.ts";

/** The value of a parameter: a number for real and integer parameters, a number or a text for a choice. */
export type ParameterValue = number | string;

/** Parameter values by name. */
export type Values = Readonly<Record<string, ParameterValue>>;

/** One parameter: a real on `[min, max]` (linear or logarithmic), an integer on `[min, max]`, or one of a list of choices. */
export type ParameterSpec =
  | {
      readonly kind: "real";
      readonly min: number;
      readonly max: number;
      readonly scale?: "linear" | "log";
      readonly unit?: string;
    }
  | { readonly kind: "integer"; readonly min: number; readonly max: number; readonly unit?: string }
  | { readonly kind: "choice"; readonly choices: readonly ParameterValue[] };

/** Parameters by name, in declaration order. */
export type ParameterSpace = Readonly<Record<string, ParameterSpec>>;

/** Named numbers that summarise a world's state. */
export type Metrics = Readonly<Record<string, number>>;

/** How a layer's values become colours; the renderer owns the colours themselves. */
export type PaletteName =
  "binary" | "categorical" | "diverging" | "sequential" | "terrain" | "water";

/** One drawable layer of a model: a field of a kind, through a palette, over a fixed range or one fitted to what is shown. */
export interface LayerSpec {
  readonly kind: string;
  readonly field: string;
  readonly label: string;
  readonly palette: PaletteName;
  readonly range: readonly [number, number] | "auto";
}

/** How the marks of an agent layer are coloured: by a field through a palette over a range, or all in one class of the categorical palette, counted from 0. */
export type AgentColour =
  | {
      readonly by: "field";
      readonly field: string;
      readonly palette: PaletteName;
      readonly range: readonly [number, number] | "auto";
    }
  | { readonly by: "class"; readonly class: number };

/** One drawable layer of free motes: each living mote of a kind drawn as a mark at its position. */
export interface AgentLayerSpec {
  /** The free kind whose motes are drawn. */
  readonly kind: string;
  readonly label: string;
  /** How each mark is coloured. */
  readonly colour: AgentColour;
  /** The field sizing each mark over a range, its low end smallest; absent when every mark is the same size. */
  readonly size?: { readonly field: string; readonly range: readonly [number, number] | "auto" };
  /** The fields holding each mote's heading, one per coordinate of the space; absent for marks without a direction. */
  readonly heading?: readonly string[];
}

/** The living motes of an agent layer, one typed array per quantity, aligned by mote in ascending slot order. */
export interface AgentData {
  /** The slot of each living mote. */
  readonly slots: Uint32Array;
  /** The position of each, `dimensions` coordinates each, in the space's embedding: lattice coordinates in cells (a cell's centre is its integer coordinates), a point of a sphere on the unit sphere. */
  readonly positions: Float64Array;
  /** The colour field of each; empty for a layer drawn in one class. */
  readonly colour: Float64Array;
  /** The size field of each; empty for a layer without one. */
  readonly size: Float64Array;
  /** The heading of each, `dimensions` components each; empty for a layer without one. */
  readonly heading: Float64Array;
}

/** The family a model belongs to. */
export type ModelCategory =
  "collective" | "ecology" | "fluids" | "lattice" | "plants" | "showcase" | "social";

/** A registered model as plain data. */
export interface ModelDefinition {
  /** The stable identifier, used in links. */
  readonly id: string;
  readonly title: string;
  /** What the model shows. */
  readonly summary: string;
  readonly category: ModelCategory;
  /** The parameters in display order. */
  readonly parameters: ParameterSpace;
  /** The value of every parameter when none is chosen. */
  readonly defaults: Values;
  /** The ticks the stored baseline runs. */
  readonly baselineTicks: number;
  /** The layers a renderer offers, first the one shown by default. */
  readonly layers: readonly LayerSpec[];
  /** The layers of free motes a renderer draws over the cell layer, in drawing order; empty for a model without free motes. */
  readonly agentLayers: readonly AgentLayerSpec[];
}

/** The space of a model's world as a renderer needs it. */
export interface SpaceDescription {
  /** Coordinates per point. */
  readonly dimensions: number;
  /** The number of cells. */
  readonly cellCount: number;
  /** The centre of every cell in cell order, `dimensions` coordinates each: the embedding a renderer draws. */
  readonly centres: Float64Array;
  /** The cells along each axis of a cubic lattice, in axis order, so a renderer can lay it out as a grid; empty for a space without axes (a hexagonal lattice, a sphere). */
  readonly axisSizes: Uint32Array;
}

/** One field of the living motes of a kind. */
export interface LayerData {
  /** Whether the kind is anchored: then `slots` is every cell in order and each mote sits at its cell's centre. */
  readonly anchored: boolean;
  /** The slot of each living mote, ascending. */
  readonly slots: Uint32Array;
  /** The field's value for each, aligned with `slots`. */
  readonly values: Float64Array;
  /** The position of each free mote, `dimensions` coordinates each; empty for an anchored kind. */
  readonly positions: Float64Array;
}

/** A registered model's world. It holds memory in the engine until disposed (or garbage-collected). */
export interface ModelWorld extends Disposable {
  readonly id: string;
  readonly seed: number;
  /** The value of every parameter, the defaults included. */
  readonly values: Values;
  /** The layers a renderer offers. */
  readonly layers: readonly LayerSpec[];
  /** The layers of free motes a renderer draws over the cell layer. */
  readonly agentLayers: readonly AgentLayerSpec[];
  /** The ticks computed so far. */
  readonly tick: number;
  /**
   * Computes ticks.
   * @param ticks - How many; one when absent.
   */
  step: (ticks?: number) => void;
  /**
   * Computes ticks.
   * @param ticks - How many.
   */
  run: (ticks: number) => void;
  /** The model's metrics now. */
  metrics: () => Metrics;
  /** The state as bytes. */
  serialise: () => Uint8Array;
  /**
   * Replaces the state with bytes `serialise` gave for a world of the same model, values and seed.
   * @param bytes - The snapshot.
   */
  restore: (bytes: Uint8Array) => void;
  /** The space, for a renderer. */
  space: () => SpaceDescription;
  /**
   * The cell of the space containing a point: the nearest cell on a sphere, and on a cubic lattice the cell at integer coordinates (a cell's centre is its coordinates), folded along wrapping axes.
   * @param point - One coordinate per dimension of the space.
   * @returns The cell, or `undefined` for a point outside a bounded space.
   * @throws RangeError when the point has the wrong number of coordinates.
   */
  cellContaining: (point: readonly number[]) => number | undefined;
  /**
   * One field of the living motes of a kind.
   * @param kind - The kind.
   * @param field - The field.
   */
  layerData: (kind: string, field: string) => LayerData;
  /**
   * One field as bytes, each value stored as a `Uint8Array` stores a number, for a field the model keeps as `u8`.
   * @param kind - The kind.
   * @param field - The field.
   */
  layerBytes: (kind: string, field: string) => Uint8Array;
  /**
   * The living motes of an agent layer.
   * @param index - The layer's index in `agentLayers`.
   * @throws RangeError for an index past the last agent layer.
   */
  agentData: (index: number) => AgentData;
}

/** The default number of ticks of `step`. */
const ONE_TICK = 1;

/**
 * Every registered model, in the registry's order.
 * @returns The models as plain data.
 */
export function listModels(): readonly ModelDefinition[] {
  return engine().listModels();
}

/**
 * Wraps the engine's handle of a model's world.
 * @param handle - The handle.
 * @returns The world.
 */
function modelWorld(handle: Readonly<EngineModelWorldHandle>): ModelWorld {
  const values = handle.values();
  const layers = handle.layers();
  const agentLayers = handle.agentLayers();
  const space = (): SpaceDescription => {
    const centres = handle.centres();
    const dimensions = handle.dimensions();

    return {
      axisSizes: handle.axisSizes(),
      cellCount: centres.length / dimensions,
      centres,
      dimensions,
    };
  };
  const layerData = (kind: string, field: string): LayerData => {
    const layer = handle.layer(kind, field);
    try {
      return {
        anchored: layer.anchored,
        positions: layer.positions(),
        slots: layer.slots(),
        values: layer.values(),
      };
    } finally {
      layer.free();
    }
  };

  const agentData = (index: number): AgentData => {
    const agents = handle.agents(index);
    try {
      return {
        colour: agents.colour(),
        heading: agents.heading(),
        positions: agents.positions(),
        size: agents.size(),
        slots: agents.slots(),
      };
    } finally {
      agents.free();
    }
  };

  return {
    agentData,
    agentLayers,
    cellContaining: (point) => handle.cellContaining(Float64Array.from(point)),
    get id() {
      return handle.id;
    },
    layerBytes: (kind, field) => Uint8Array.from(layerData(kind, field).values),
    layerData,
    layers,
    metrics: () => handle.metrics(),
    restore: (bytes) => {
      handle.restore(bytes);
    },
    run: (ticks) => {
      handle.run(ticks);
    },
    get seed() {
      return handle.seed;
    },
    serialise: () => handle.serialise(),
    space,
    step: (ticks = ONE_TICK) => {
      handle.run(ticks);
    },
    [Symbol.dispose]: () => {
      handle.free();
    },
    get tick() {
      return handle.tick;
    },
    values,
  };
}

/**
 * Builds a registered model's world at tick 0.
 * @param id - The model's id.
 * @param values - Values over the model's defaults.
 * @param seed - The seed, converted to 32 bits as `seed >>> 0`.
 * @returns The world.
 * @throws RangeError for an unknown model or a value it refuses.
 */
export function createModelWorld(id: string, values: Values, seed: number): ModelWorld {
  return modelWorld(engine().EngineModelWorld.create(id, toEngineJson(values), seed));
}

/**
 * Runs a registered model and reads its metrics: what a search evaluates and what the stored baselines pin.
 * @param id - The model's id.
 * @param values - Values over the model's defaults.
 * @param seed - The seed.
 * @param ticks - The ticks to run.
 * @returns The metrics after `ticks` ticks.
 * @throws RangeError for an unknown model, a value it refuses or a count that is not a whole number.
 */
export function evaluateModel(id: string, values: Values, seed: number, ticks: number): Metrics {
  return engine().evaluateModel(id, toEngineJson(values), seed, ticks);
}
