import {
  defaultWorldView,
  describeCamera,
  fitLayer,
  normaliseWorldView,
  project,
  ZOOM_STEP,
} from "@mearman/motes/web";
import type { AgentLayerSpec, SpaceKind } from "@mearman/motes-wasm";
import type {
  AgentMarks,
  DrawnSpace,
  InspectedValue,
  InspectionResponse,
  Matrix4,
  OrbitCamera,
  ReadyResponse,
  SpaceShape,
  Vector3,
  ViewMode,
  ViewOptions,
  WorldView,
} from "@mearman/motes/web";

/** The names of the first lattice axes; later axes are numbered. */
const AXIS_NAMES: readonly string[] = ["x", "y", "z", "w"];

/**
 * The name of a lattice axis.
 * @param index - The axis.
 * @returns Its name, such as `x` or `axis 5`.
 */
export function axisName(index: number): string {
  return AXIS_NAMES[index] ?? `axis ${String(index + 1)}`;
}

/** What the mode switch calls each mode. */
const MODE_LABELS: Readonly<Record<ViewMode, string>> = {
  globe: "Globe",
  orbital: "Orbital",
  slice: "Slice",
  topopolis: "Topopolis",
  volume3d: "3D",
  volume4d: "4D",
};

/**
 * What the mode switch calls a mode.
 * @param mode - The mode.
 * @param sphere - Whether the space is a sphere, whose slice is its map.
 * @returns The label.
 */
export function modeLabel(mode: ViewMode, sphere: boolean): string {
  return mode === "slice" && sphere ? "Map" : MODE_LABELS[mode];
}

/**
 * What the inspector calls a space: its kind, with the sizes that tell two of the kind apart. The segments of a topopolis have a row of their own. A kind added to the engine's union fails to compile until it has a name.
 * @param space - The space.
 * @returns The name.
 * @throws Error for a kind outside the union, which the type check rules out.
 */
export function spaceName(space: SpaceKind): string {
  switch (space.kind) {
    case "continuous":
      return `Continuous space, ${space.axes.map((axis) => axis.extent).join(" × ")}`;
    case "cubic":
      return `Lattice, ${space.axes.map((axis) => axis.size).join(" × ")}`;
    case "geodesic":
      return `Geodesic sphere, frequency ${String(space.frequency)}`;
    case "hex":
      return `Hexagonal lattice, ${String(space.columns)} × ${String(space.rows)}`;
    case "network":
      return `Network, ${space.node_count.toLocaleString("en-GB")} nodes`;
    case "orbitalSystem":
      return "Orbital system";
    case "topopolis":
      return "Topopolis";
    default:
      throw new Error(`Unnamed space ${JSON.stringify(space satisfies never)}`);
  }
}

const SPHERE_DIMENSIONS = 3;

/**
 * The space a layer is drawn on, which decides the modes, axes and coordinates a view of the layer has.
 * @param ready - What the worker said the system offers.
 * @param layer - The layer a view names; one past the last is the first, as `normaliseView` fits it.
 * @returns The space.
 * @throws RangeError when the system lists no such space, which the worker never says.
 */
export function drawnSpace(ready: ReadyResponse, layer: number): DrawnSpace {
  const { layers, spaces } = ready;
  const info = layers[fitLayer(layer, layers.length)];
  const space = info === undefined ? undefined : spaces[info.space];
  if (space === undefined) {
    throw new RangeError(`layer ${String(layer)} is drawn on no space the worker gave`);
  }

  return space;
}

/**
 * Whether two spaces are of one kind with as many lattice axes, so a view of one shows the same things of the other once its coordinates are clamped.
 * @param before - One space.
 * @param after - The other.
 * @returns Whether a view of the one is kept for the other.
 */
export function sharesView(before: DrawnSpace, after: DrawnSpace): boolean {
  return (
    before.space.kind === after.space.kind && before.axisSizes.length === after.axisSizes.length
  );
}

/**
 * Fits a link's three-dimensional view to the space the worker built as the worker fits it (`normaliseWorldView`), or drops it for the slice when the browser cannot draw in three dimensions.
 * @param world - The view from the link or the controls.
 * @param space - The space its layer is drawn on.
 * @param drawable - Whether this browser has WebGL2.
 * @returns The view the worker draws, or `undefined` for the slice.
 */
export function fitWorldView(
  world: WorldView | undefined,
  space: DrawnSpace,
  drawable: boolean,
): WorldView | undefined {
  return drawable ? normaliseWorldView(world, shapeOf(space)) : undefined;
}

/**
 * The shape of a space the worker built, as much of it as the three-dimensional views read.
 * @param drawn - What the worker said of the space.
 * @returns Its axis sizes, coordinates per point, kind, and whether its world draws a topopolis's segments, which it does where it offers their view.
 */
function shapeOf(drawn: DrawnSpace): SpaceShape {
  return {
    axisSizes: drawn.axisSizes,
    dimensions: drawn.modes.includes("globe") ? SPHERE_DIMENSIONS : drawn.axisSizes.length,
    drawsSegments: drawn.modes.includes("topopolis"),
    spaceKind: drawn.space.kind,
  };
}

/**
 * The view a space opens with, for a view held while its layer's space became another (a model's dimensions changed in its parameters, or a layer of another tier chosen): the first two axes, cut through the middle of the others once fitted, and the space's preferred three-dimensional view, as a link made for it opens. What the view shows of the model (its layer, cells and hidden agent layers) is kept.
 * @param view - The view held.
 * @param space - The space its layer is drawn on now.
 * @returns The view, to be fitted like any other.
 */
export function openingView(view: ViewOptions, space: DrawnSpace): ViewOptions {
  return { ...view, axes: [0, 1], fixed: [], world: defaultWorldView(shapeOf(space)) };
}

/**
 * Whether a view cuts a lattice through a plane somebody chose, rather than the one a slice opens with (`defaultSlice`): its first two axes, through the middle of every other.
 * @param view - The view.
 * @param sizes - The cells along each axis of the space it is of.
 * @returns Whether the plane was chosen, which it cannot be in a space without axes.
 */
function choosesPlane(view: ViewOptions, sizes: readonly number[]): boolean {
  const { axes, fixed } = view;

  return (
    fixed.length === sizes.length &&
    (axes[0] !== 0 ||
      axes[1] !== Math.min(1, sizes.length - 1) ||
      sizes.some((size, axis) => !axes.includes(axis) && fixed[axis] !== Math.floor(size / 2)))
  );
}

/**
 * The view a link opens with: the one it names, or, for a link that names no way to draw the system, as one the command line writes, the way the system's space opens with. A link that names a segment of a ring, or a plane of a lattice other than the one a slice opens with, names what it shows, that slice.
 * @param view - The link's view.
 * @param space - The space its layer is drawn on.
 * @returns The view, to be fitted like any other.
 */
export function linkedView(view: ViewOptions, space: DrawnSpace): ViewOptions {
  return view.world === undefined &&
    view.segment === undefined &&
    (space.axisSizes.length === 0 || !choosesPlane(view, space.axisSizes))
    ? { ...view, world: defaultWorldView(shapeOf(space)) }
    : view;
}

/**
 * The view a link of what is shown names: the slice by name where the space opens in three dimensions, so the link does not open as they do.
 * @param view - The view shown, in which the slice is the absence of a three-dimensional view.
 * @param space - The space its layer is drawn on.
 * @returns The view to write.
 */
export function namedView(view: ViewOptions, space: DrawnSpace): ViewOptions {
  const opening = defaultWorldView(shapeOf(space));

  return view.world !== undefined || opening === undefined
    ? view
    : { ...view, world: { ...opening, mode: "slice" } };
}

/**
 * A view with another layer: as it is where the two layers' spaces share a view, else the view the new layer's space opens with.
 * @param view - The view held.
 * @param layer - The layer chosen.
 * @param ready - What the worker said the system offers.
 * @returns The view, to be fitted like any other.
 */
export function withLayer(view: ViewOptions, layer: number, ready: ReadyResponse): ViewOptions {
  const next = { ...view, layer };
  const space = drawnSpace(ready, layer);

  return sharesView(drawnSpace(ready, view.layer), space) ? next : openingView(next, space);
}

/**
 * The lattice axes a box does not draw, each held at a coordinate: the fourth axis of a hypercube, and so on.
 * @param axisCount - The lattice's number of axes.
 * @param drawn - The three drawn axes.
 * @returns The held axes, ascending.
 */
export function heldAxes(axisCount: number, drawn: readonly number[]): number[] {
  return Array.from({ length: axisCount }, (_, axis) => axis).filter(
    (axis) => !drawn.includes(axis),
  );
}

/**
 * The zoom steps of a pinch.
 * @param before - The distance between the two touches when the last step was taken, in pixels.
 * @param after - The distance now.
 * @returns The steps: spreading the fingers comes closer.
 */
export function pinchSteps(before: number, after: number): number {
  return before <= 0 || after <= 0 ? 0 : Math.log(after / before) / Math.log(ZOOM_STEP);
}

/** What the inspector shows: a cell and every layer's value there, an orbital body, or an agent mark. */
export type Readout =
  | {
      readonly kind: "cell";
      /** The cell of the space. */
      readonly cell: number;
      /** Its centre: lattice coordinates, or a point of the unit sphere. */
      readonly coordinates: readonly number[];
      /** Each layer's label and value there. */
      readonly values: readonly InspectedValue[];
    }
  | {
      readonly kind: "agent";
      /** The agent layer's label. */
      readonly layer: string;
      /** The mark's index among the layer's shown marks. */
      readonly index: number;
      /** Where it is drawn: box coordinates, or a point of the unit sphere. */
      readonly position: Vector3;
    }
  | {
      readonly kind: "body";
      readonly name: string;
      readonly bodyKind: string;
      /** What the model keeps of the body; a reading it does not keep is absent. */
      readonly tempK: number | undefined;
      readonly population: number | undefined;
      readonly alert: number | undefined;
      readonly position: Vector3;
    };

/**
 * The readout of an inspection.
 * @param inspection - What the worker said is at a cell.
 * @returns The readout.
 */
export function cellReadout(inspection: InspectionResponse): Readout {
  return {
    cell: inspection.cell,
    coordinates: inspection.centre,
    kind: "cell",
    values: inspection.values,
  };
}

const DECIMALS = 3;

/**
 * What a layer's entry of a cell readout says when the cell holds no mote of the layer's kind, which has no value to show.
 * @param kind - The kind the layer reads.
 * @returns The words, as `No boid here`.
 */
export function absentValueText(kind: string): string {
  return `No ${kind} here`;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(DECIMALS);
}

/**
 * A readout as one line of text, for the built-in readout and for screen readers.
 * @param readout - The readout.
 * @returns The text.
 */
export function readoutText(readout: Readout): string {
  if (readout.kind === "agent") {
    return `${readout.layer} ${String(readout.index + 1)} at (${readout.position.map(formatNumber).join(", ")})`;
  }
  if (readout.kind === "body") {
    const { alert, population, tempK } = readout;
    const readings = [
      ...(tempK === undefined ? [] : [`${formatNumber(tempK)} K`]),
      ...(population === undefined ? [] : [`pop ${formatNumber(population)}`]),
      ...(alert === undefined ? [] : [`alert ${formatNumber(alert)}`]),
    ];
    const place = `${readout.name} (${readout.bodyKind}) at (${readout.position.map(formatNumber).join(", ")})`;

    return readings.length === 0 ? place : `${place}: ${readings.join(", ")}`;
  }
  const values = readout.values.map(
    (entry) =>
      `${entry.label} ${entry.value === undefined ? absentValueText(entry.kind) : formatNumber(entry.value)}`,
  );

  const place = `Cell ${String(readout.cell)} at (${readout.coordinates.map(formatNumber).join(", ")})`;

  // Bare cells have no layer to read.
  return values.length === 0 ? place : `${place}: ${values.join(", ")}`;
}

/** The pointer in normalised device coordinates, with the picture's size in pixels. */
export interface PointerOnPicture {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A mark found under the pointer. */
export interface AgentHit {
  /** Which drawn layer, in the frame's order. */
  readonly layer: number;
  /** The mark's index in that layer. */
  readonly index: number;
  /** Its scene position. */
  readonly position: Vector3;
}

/**
 * The agent mark nearest the pointer within a radius, by projecting every mark.
 * @param marks - Each drawn layer's marks with a function placing a mark in the scene.
 * @param matrix - The view-projection matrix.
 * @param pointer - The pointer.
 * @param radius - How far from the pointer a mark may be, in pixels.
 * @returns The mark, or `undefined` when none is near.
 */
export function agentUnderPointer(
  marks: readonly { readonly marks: AgentMarks; readonly place: (index: number) => Vector3 }[],
  matrix: Readonly<Matrix4>,
  pointer: PointerOnPicture,
  radius: number,
): AgentHit | undefined {
  let best: AgentHit | undefined;
  let bestDistance = radius;
  let nearestDepth = Number.POSITIVE_INFINITY;
  for (const [layer, entry] of marks.entries()) {
    for (let index = 0; index < entry.marks.x.length; index++) {
      const position = entry.place(index);
      const landed = project(matrix, position);
      if (landed !== undefined) {
        const dx = ((landed.x - pointer.x) * pointer.width) / 2;
        const dy = ((landed.y - pointer.y) * pointer.height) / 2;
        const distance = Math.hypot(dx, dy);
        if (distance < bestDistance || (distance === bestDistance && landed.w < nearestDepth)) {
          best = { index, layer, position };
          bestDistance = distance;
          nearestDepth = landed.w;
        }
      }
    }
  }

  return best;
}

/** What the summary of a three-dimensional view describes. */
export interface SummaryInput {
  readonly mode: ViewMode;
  /** A box's cells along its three axes, or the globe's number of cells first. */
  readonly size: readonly number[];
  /** The drawn lattice axes of a box. */
  readonly axes: readonly number[];
  /** The cells drawn. */
  readonly drawn: number;
  /** The layer's label and the range of its values in the frame, or `undefined` for bare cells, which have no values. */
  readonly layer:
    { readonly label: string; readonly low: number; readonly high: number } | undefined;
  /** Each agent layer drawn, with its number of marks shown. */
  readonly agents: readonly { readonly spec: AgentLayerSpec; readonly shown: number }[];
  readonly camera: OrbitCamera;
  /** Active topopolis segment when drawing `topopolis`. */
  readonly segment?: number | undefined;
}

/**
 * A text alternative for a three-dimensional view: what it shows, how many cells and agents, the layer's range and the camera.
 * @param input - The view's facts.
 * @returns Sentences a screen reader reads as the live summary.
 */
export function worldSummary(input: SummaryInput): string {
  const shape =
    input.mode === "globe"
      ? `Globe of ${String(input.size[0] ?? 0)} cells`
      : input.mode === "orbital"
        ? "Orbital view of Eta Leporis"
        : input.mode === "topopolis"
          ? `Topopolis segment ${String(input.segment ?? 0)}`
          : `Box of ${input.size.join(" by ")} cells over axes ${input.axes.map(axisName).join(", ")}`;
  const shapeSentence =
    input.mode === "orbital"
      ? `${shape}, ${String(input.drawn)} bodies.`
      : input.mode === "topopolis"
        ? `${shape}, ${String(input.drawn)} cells drawn.`
        : `${shape}, ${String(input.drawn)} drawn.`;
  const agents = input.agents.map(
    (entry) => `${String(entry.shown)} ${entry.spec.label.toLowerCase()}`,
  );
  const layerSentence =
    input.mode === "orbital"
      ? ""
      : input.layer === undefined
        ? "No layer shows the cells."
        : `${input.layer.label} from ${formatNumber(input.layer.low)} to ${formatNumber(input.layer.high)}.`;
  const parts = [
    shapeSentence,
    layerSentence,
    agents.length === 0 ? "" : `Agents: ${agents.join(", ")}.`,
    `${describeCamera(input.camera)}.`,
  ];

  return parts.filter((part) => part !== "").join(" ");
}
