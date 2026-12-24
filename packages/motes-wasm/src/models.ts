import { engine } from "./engine.ts";
import type { EngineModelWorldHandle, EngineSpaceDescriptionHandle } from "./engine.ts";
import { assertCellId } from "./functions.ts";
import { toEngineJson } from "./json.ts";
import type { OrbitalBodyKind } from "./space.ts";
import { unpackStrokes } from "./world.ts";
import type { Stroke } from "./world.ts";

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

/** Summary of one cubic axis in a {@link SpaceKind}. */
export interface CubicAxisSummary {
  readonly size: number;
  readonly wrap: boolean;
}

/** Summary of one axis of a continuous space in a {@link SpaceKind}. */
export interface ContinuousAxisSummary {
  /** The length of the axis: coordinates lie in [0, extent). */
  readonly extent: number;
  readonly wrap: boolean;
}

/** Structural description of a space, matching the Rust `SpaceKind` JSON schema. */
export type SpaceKind =
  | { readonly kind: "cubic"; readonly axes: readonly CubicAxisSummary[] }
  | {
      readonly kind: "hex";
      readonly columns: number;
      readonly rows: number;
      readonly wrap_q: boolean;
      readonly wrap_r: boolean;
    }
  | { readonly kind: "geodesic"; readonly frequency: number }
  | { readonly kind: "network"; readonly node_count: number }
  | {
      readonly kind: "topopolis";
      readonly strands: number;
      readonly twists: number;
      readonly segments: number;
      readonly segmentLengthMiles: number;
      readonly tubeRadiusMiles: number;
      readonly orbitRadiusAu: number;
      readonly braidRadiusAu: number;
      readonly axialCells: number;
      readonly circumferentialCells: number;
      readonly radialShells: number;
    }
  | {
      readonly kind: "orbitalSystem";
      readonly starName: string;
      readonly bodyCount: number;
      readonly topopolisSectors: number;
      readonly dockCount: number;
    }
  | {
      readonly kind: "continuous";
      readonly axes: readonly ContinuousAxisSummary[];
      /** The side of a bin along every axis. */
      readonly bin: number;
    };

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

/** The motes of one agent layer inside a JSON-projected {@link SegmentFrame} or {@link OrbitalFrame}. */
export interface SegmentAgentData {
  readonly slots: readonly number[];
  readonly positions: readonly number[];
  readonly colour: readonly number[];
  readonly size: readonly number[];
  readonly heading: readonly number[];
}

/** Snapshot of one orbiting body or macro node in an {@link OrbitalFrame}. A reading the model does not keep is absent. */
export interface OrbitalBodySnapshot {
  readonly id: number;
  readonly name: string;
  readonly kind: OrbitalBodyKind;
  readonly posAu: readonly [number, number, number];
  readonly radiusVis: number;
  readonly tempK?: number;
  readonly alert?: number;
  readonly population?: number;
}

/** One light-speed signal arc between 3D AU endpoints in an {@link OrbitalFrame}. */
export interface OrbitalSignalSnapshot {
  readonly fromAu: readonly [number, number, number];
  readonly toAu: readonly [number, number, number];
  readonly intensity: number;
  readonly channel: number;
}

/** Pure side-effect-free projection of a hierarchical orbital megastructure system at a tick. */
export interface OrbitalFrame {
  readonly tick: number;
  readonly bodies: readonly OrbitalBodySnapshot[];
  readonly knotCenterline: readonly (readonly [number, number, number])[];
  /** The segment simulated in detail, absent when no part of the ring is simulated in more detail than the rest. */
  readonly focusSegment?: number;
  /** The parameter that chooses the focus segment, absent when none does. */
  readonly focusParameter?: string;
  /** The focus segment, when there is one, then the segments awake, ascending. */
  readonly activeSegments: readonly number[];
  readonly dockSegments: readonly number[];
  readonly lightSignals: readonly OrbitalSignalSnapshot[];
  /** The motes of the star system for each of the model's agent layers, at positions in astronomical units: none for a layer whose motes live on another tier. */
  readonly agents: readonly SegmentAgentData[];
}

/** Pure side-effect-free projection of one topopolis segment layer at a tick. A reading the model does not keep is absent. */
export interface SegmentFrame {
  readonly tick: number;
  readonly segment: number;
  readonly strand: number;
  readonly templateId?: number;
  readonly climateZone?: number;
  /** How light it is, from 0 at night to 1 by day. */
  readonly dayPhase?: number;
  readonly axialCells: number;
  readonly circCells: number;
  readonly radialShells: number;
  readonly values: readonly number[];
  readonly min: number;
  readonly max: number;
  /** The motes inside the segment for each of the model's agent layers: those of the tier that simulates the segment in detail, when one does, and those of the ring itself, at positions in the segment's own grid. */
  readonly agents: readonly SegmentAgentData[];
  readonly isFocused: boolean;
}

/** The drawing of a tier that a topopolis segment shows, with the cells its strokes are in. */
export interface SegmentStrokes {
  /** The cells of one of the tier's segments along the ring. */
  readonly axialCells: number;
  /** The cells around the ring's tube. */
  readonly circCells: number;
  /** Which of the tier's segments is shown. */
  readonly segment: number;
  /** The segments of the tier's ring. */
  readonly segments: number;
  /** Every stroke the tier holds, in the order drawn, those of its other segments included. A point is its place along the whole ring, around it and its shell, each cell centred on its index, and a stroke over a seam of the ring is one stroke between the cells on either side. */
  readonly strokes: readonly Stroke[];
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
  /** Whether this model uses multiple coupled simulation tiers (e.g. a megastructure atlas). */
  readonly multiTier?: boolean;
}

/** The space of a model's world as a renderer needs it. */
export interface SpaceDescription {
  /** Coordinates per point. */
  readonly dimensions: number;
  /** The number of cells. */
  readonly cellCount: number;
  /** The centre of every cell in cell order, `dimensions` coordinates each, or empty when `cellCount > 65536`. */
  readonly centres: Float64Array;
  /** The cells along each axis of a cubic lattice or topopolis, or empty for spaces without axes. */
  readonly axisSizes: readonly number[];
  /** Structured metadata describing the space topology and parameters. */
  readonly spaceKind: SpaceKind;
}

/** One field of the living motes of a kind. */
export interface LayerData {
  /** Whether the kind is anchored: then `slots` is every cell in order and each mote sits at its cell's centre. */
  readonly anchored: boolean;
  /** The slot of each living mote, ascending (53-bit cell indices for sparse/v3 anchored layers). */
  readonly slots: number[];
  /** The field's value for each, aligned with `slots`. */
  readonly values: Float64Array;
  /** The position of each free mote, `dimensions` coordinates each; empty for an anchored kind. */
  readonly positions: Float64Array;
}

/** A tier of a world as a renderer draws it: its space, where points lie in it, and the views of it as a ring. */
export interface SpaceView {
  /** The layers drawn on it. */
  readonly layers: readonly LayerSpec[];
  /** The space, for a renderer. */
  space: () => SpaceDescription;
  /** Current orbital frame projection of the ring and the star system around it, or `undefined` for a space that is neither. */
  orbitalFrame: () => OrbitalFrame | undefined;
  /**
   * Pure windowed projection of one topopolis segment and layer, or `undefined` when unavailable.
   * @param segment - Segment index.
   * @param layer - Layer field name; when `undefined` the segment's shape and motes alone, with `NaN` for the value of every cell, which is how a model without a layer is drawn.
   * @param kind - The kind whose field it is; the finest kind with such a field when absent.
   */
  segmentFrame: (
    segment: number,
    layer: string | undefined,
    kind?: string,
  ) => SegmentFrame | undefined;
  /**
   * Purely observes one cell inside a topopolis segment layer without altering simulation state.
   * @param segment - Segment index.
   * @param layer - Layer field name.
   * @param cell - Cell index within the segment.
   * @param kind - The kind whose field it is, as for `segmentFrame`.
   */
  inspectSegmentCell: (segment: number, layer: string, cell: number, kind?: string) => number;
  /**
   * The drawings a topopolis segment shows: that of the tier that simulates the segment in detail, when one does, then that of the ring itself. Each tier's strokes are in its own cells.
   * @param segment - Segment index.
   * @returns The drawings, none when the space is no topopolis.
   */
  segmentStrokes: (segment: number) => readonly SegmentStrokes[];
  /**
   * The cell of the space containing a point: the nearest cell on a sphere, and on a cubic lattice the cell at integer coordinates (a cell's centre is its coordinates), folded along wrapping axes.
   * @param point - One coordinate per dimension of the space.
   * @returns The cell, or `undefined` for a point outside a bounded space.
   * @throws RangeError when the point has the wrong number of coordinates.
   */
  cellContaining: (point: readonly number[]) => number | undefined;
  /**
   * The centre of a cell of the space, for a space of any size: a description lists the centres of a small one only.
   * @param cell - The cell.
   * @returns One coordinate per dimension of the space.
   * @throws RangeError for a cell the space does not have.
   */
  centreOf: (cell: number) => readonly number[];
  /**
   * The drawing of the tier: every stroke drawn and not cleared, in the order drawn.
   * @returns The strokes.
   */
  strokes: () => readonly Stroke[];
}

/** The tier the layers of a kind are drawn on. Layers drawn on one tier share one object, so two are drawn on the same space exactly when their views are the same object. */
export interface TierView extends SpaceView {
  /** The tier's name in its model, `undefined` for a model of one world and for a registered model. */
  readonly name: string | undefined;
  /** The tier of the topopolis ring the orbital frame is about: the view itself for a ring, the ring it lies around for a star system, and `undefined` for any other space. */
  readonly ring: TierView | undefined;
}

/** A registered model's world, which as a {@link SpaceView} is its primary tier with every layer of the world. It holds memory in the engine until disposed (or garbage-collected). */
export interface ModelWorld extends Disposable, SpaceView {
  readonly id: string;
  readonly seed: number;
  /** The value of every parameter, the defaults included. */
  readonly values: Values;
  /** The layers of free motes a renderer draws over the cell layer. */
  readonly agentLayers: readonly AgentLayerSpec[];
  /** The ticks computed so far. */
  readonly tick: number;
  /** Number of simulation tiers in this model (`1` for single-tier, `> 1` for hierarchical atlases). */
  tierCount: () => number;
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
  /**
   * Snapshot description of tier `tier`'s space. The tier is chosen by its number, from 0 in the order declared, and only its space is described. `tierView` is chosen by a kind's name instead, gives the whole tier as it is drawn (space, cells, layers and strokes), and gives the ring for a kind on the window that simulates some of its segments, where this gives the window's own space.
   * @param tier - The tier index.
   */
  tierSpace: (tier: number) => SpaceDescription;
  /**
   * The tier a layer or agent layer of a kind is drawn on, which is not always the primary one: the tier the kind lives on, or the ring for a kind on the window that simulates some of the ring's segments in detail. `tierSpace` differs: it takes a tier's number, not a kind's name, gives the description of that tier's space alone, and never puts the ring in the window's place.
   * @param kind - The kind of one of the world's layers or agent layers.
   * @returns The tier's view, the same object for every kind drawn on it.
   * @throws RangeError for a kind the world does not have.
   */
  tierView: (kind: string) => TierView;
  /**
   * Every tier that holds a kind, whether or not a layer draws it: the primary one first, then the others in the order declared. The window that simulates some of a ring's segments in detail is drawn as the ring, so the ring stands for it.
   * @returns The tiers' views, the objects `tierView` gives.
   */
  tierViews: () => readonly TierView[];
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

function readSpaceDescription(handle: Readonly<EngineSpaceDescriptionHandle>): SpaceDescription {
  try {
    return {
      axisSizes: Array.from(handle.axisSizes()),
      cellCount: handle.cellCount,
      centres: handle.centres(),
      dimensions: handle.dimensions,
      spaceKind: handle.spaceKind(),
    };
  } finally {
    handle.free();
  }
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
  const space = (): SpaceDescription => ({
    axisSizes: Array.from(handle.axisSizes()),
    cellCount: handle.cellCount(),
    centres: handle.centres(),
    dimensions: handle.dimensions(),
    spaceKind: handle.spaceKind(),
  });
  const layerData = (kind: string, field: string): LayerData => {
    const layer = handle.layer(kind, field);
    try {
      return {
        anchored: layer.anchored,
        positions: layer.positions(),
        slots: Array.from(layer.slots()),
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

  const strokes = (): readonly Stroke[] => unpackStrokes(handle.strokes(), handle.dimensions());
  const primary: SpaceView = {
    cellContaining: (point) => handle.cellContaining(Float64Array.from(point)),
    centreOf: (cell) => [...handle.centreOf(assertCellId(cell, "cell"))],
    inspectSegmentCell: (segment, layer, cell, kind) =>
      handle.inspectSegmentCell(
        assertCellId(segment, "segment"),
        layer,
        assertCellId(cell, "cell"),
        kind,
      ),
    layers,
    orbitalFrame: () => handle.orbitalFrame() ?? undefined,
    segmentFrame: (segment, layer, kind) => {
      const index = assertCellId(segment, "segment");
      if (layer !== undefined) {
        return handle.segmentFrame(index, layer, kind) ?? undefined;
      }
      // The engine draws a segment through a field, so the shape is read with the first layer's.
      const [first] = layers;
      if (first === undefined) {
        throw new RangeError(`${handle.id} has no layer to read the shape of a segment with`);
      }
      const frame = handle.segmentFrame(index, first.field, first.kind) ?? undefined;

      return frame === undefined
        ? undefined
        : { ...frame, max: 1, min: 0, values: frame.values.map(() => Number.NaN) };
    },
    segmentStrokes: (segment) => {
      const kind = handle.spaceKind();

      return kind.kind === "topopolis"
        ? [
            {
              axialCells: kind.axialCells,
              circCells: kind.circumferentialCells,
              segment: assertCellId(segment, "segment"),
              segments: kind.segments,
              strokes: strokes(),
            },
          ]
        : [];
    },
    space,
    strokes,
  };
  const view: TierView = {
    ...primary,
    name: undefined,
    get ring() {
      return handle.spaceKind().kind === "topopolis" ? view : undefined;
    },
  };
  const drawnKinds = new Set([...layers, ...agentLayers].map(({ kind }) => kind));

  return {
    ...primary,
    agentData,
    agentLayers,
    get id() {
      return handle.id;
    },
    layerBytes: (kind, field) => Uint8Array.from(layerData(kind, field).values),
    layerData,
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
    step: (ticks = ONE_TICK) => {
      handle.run(ticks);
    },
    [Symbol.dispose]: () => {
      handle.free();
    },
    get tick() {
      return handle.tick;
    },
    tierCount: () => handle.tierCount,
    tierSpace: (tier) => readSpaceDescription(handle.tierSpace(tier)),
    // Every layer the registry's models list is drawn on the primary tier.
    tierView: (kind) => {
      if (!drawnKinds.has(kind)) {
        throw new RangeError(`no layer of ${handle.id} draws the kind ${kind}`);
      }

      return view;
    },
    tierViews: () => [view],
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
