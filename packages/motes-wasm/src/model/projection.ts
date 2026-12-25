import { toEngineJson } from "../json.ts";
import type {
  AgentLayerSpec,
  OrbitalBodySnapshot,
  OrbitalFrame,
  SegmentAgentData,
  SegmentFrame,
  SegmentStrokes,
  SpaceView,
} from "../models.ts";
import { spaceHandle } from "../space.ts";
import type { Space, TopopolisCoord, TopopolisSpace } from "../space.ts";
import type { TierStore } from "./access.ts";
import { current, kindOf } from "./frame.ts";
import type {
  Declaration,
  KindDeclaration,
  ProjectionDeclaration,
  WindowDeclaration,
} from "./frame.ts";
import { placeOfMote } from "./motes.ts";
import { isTopopolis } from "./spaces.ts";
import type { FieldRef } from "./types.ts";
import { indicesBelow } from "./work.ts";

/** The smallest share of a ring a strand holds, in segments. */
const LEAST_STRAND = 1;
const HALF = 2;
/** How far a cell reaches either side of its centre, which is at its index. */
const CELL_REACH = 0.5;

/** What a projection reads of the built world. */
export interface ProjectionSource {
  readonly declaration: Readonly<Declaration>;
  readonly agentLayers: readonly AgentLayerSpec[];
  /** Each tier's space, by index. */
  readonly spaces: readonly Space[];
  /** Each tier's store, by index; throws once the world is disposed. */
  readonly tiers: () => readonly TierStore[];
  readonly tick: () => number;
  /** Runs a reader where reporters read the world as metrics do, with a work budget of its own. */
  readonly reading: <T>(read: () => T) => T;
}

/** A tier's views of its topopolis ring, as a registered model's world gives them. */
export type Projection = Pick<
  SpaceView,
  "inspectSegmentCell" | "orbitalFrame" | "segmentFrame" | "segmentStrokes"
>;

/** A tier whose space is a topopolis. */
interface TopopolisTier {
  readonly index: number;
  readonly space: TopopolisSpace;
}

/**
 * The tier a world's view is of: the ring its projection declares, else the tier of the kind its first layer draws, else the first tier. A star system is drawn about its ring, so its ring stands for it.
 * @param declaration - The declaration.
 * @returns The tier's index.
 */
export function primaryTier(declaration: Readonly<Declaration>): number {
  if (declaration.projection !== undefined) {
    return declaration.projection.ring;
  }
  const [first] = declaration.layers;
  const tier = first === undefined ? 0 : kindOf(declaration, first.kind).tier;

  return ringOf(declaration, tier) ?? tier;
}

/**
 * The tier a layer of a kind is drawn on: the kind's own, except that the window of a ring is drawn as the segments of the ring it simulates.
 * @param declaration - The declaration.
 * @param kind - The kind's name.
 * @returns The tier's index.
 * @throws RangeError when the model has no such kind.
 */
export function drawnTier(declaration: Readonly<Declaration>, kind: string): number {
  const { tier } = kindOf(declaration, kind);
  const { projection } = declaration;

  return projection?.window?.tier === tier ? projection.ring : tier;
}

/**
 * Every tier a world is drawn on: those that hold a kind, the window of a ring counted as the ring.
 * @param declaration - The declaration.
 * @returns The tiers' indices: the primary tier first, then the others in the order declared.
 */
export function drawnTiers(declaration: Readonly<Declaration>): readonly number[] {
  const held = new Set([...declaration.kinds.keys()].map((kind) => drawnTier(declaration, kind)));
  const primary = primaryTier(declaration);
  const tiers = [...held].toSorted((a, b) => a - b);

  return [...tiers.filter((tier) => tier === primary), ...tiers.filter((tier) => tier !== primary)];
}

/**
 * The ring a tier's orbital frame is about: the tier itself when it is a topopolis, and the ring a star system lies around.
 * @param declaration - The declaration.
 * @param tier - The tier's index.
 * @returns The ring's index, `undefined` for a tier of any other space.
 */
export function ringOf(declaration: Readonly<Declaration>, tier: number): number | undefined {
  const space = declaration.tiers[tier]?.space;
  if (space?.shape === "ringSystem") {
    return space.ring;
  }

  return space?.shape === "topopolis" ? tier : undefined;
}

/**
 * The projection declared for a ring: none for a ring other than the one the model's projection is of, which is drawn as a ring without a projection is.
 * @param declaration - The declaration.
 * @param ring - The ring's index.
 * @returns The projection.
 */
function projectionFor(
  declaration: Readonly<Declaration>,
  ring: number,
): ProjectionDeclaration | undefined {
  return declaration.projection?.ring === ring ? declaration.projection : undefined;
}

/**
 * Something by its index.
 * @param items - The items.
 * @param index - The index.
 * @returns The item.
 * @throws RangeError when there is none.
 */
function itemAt<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new RangeError(`the world has no tier ${String(index)}`);
  }

  return item;
}

/**
 * The ring views of a tier: of a topopolis its segments and its orbital frame, of a star system the orbital frame about its ring, and the refusals of any other space.
 * @param source - What to read.
 * @param tier - The tier's index.
 * @returns The views.
 */
export function projectionOf(source: Readonly<ProjectionSource>, tier: number): Projection {
  const { declaration } = source;
  const index = ringOf(declaration, tier);
  const space = index === undefined ? undefined : source.spaces[index];
  const undrawn: Projection = {
    inspectSegmentCell: () => {
      throw new RangeError("model does not support segment inspection");
    },
    orbitalFrame: () => undefined,
    segmentFrame: () => undefined,
    segmentStrokes: () => [],
  };
  if (index === undefined || !isTopopolis(space)) {
    return undrawn;
  }
  const ring = { index, space };
  const system = index === tier ? systemTier(declaration, index) : tier;

  return {
    ...(index === tier ? segmentViews(source, ring) : undrawn),
    orbitalFrame: () => source.reading(() => orbitalFrame(source, ring, system)),
  };
}

/**
 * The ring's segment that a segment of the window simulates: the same one when the ring is its own window.
 * @param projection - The ring's projection, if it has one.
 * @param local - The window's segment.
 * @returns The ring's segment.
 */
function ringSegment(
  projection: Readonly<ProjectionDeclaration> | undefined,
  local: number,
): number {
  return projection?.window?.segment(local) ?? local;
}

/**
 * The tier whose bodies a ring's orbital frame shows: the star system around the ring.
 * @param declaration - The declaration.
 * @param ring - The ring's tier.
 * @returns Its index, `undefined` when the ring lies in no star system.
 */
function systemTier(declaration: Readonly<Declaration>, ring: number): number | undefined {
  const index = declaration.tiers.findIndex(
    ({ space }) => space?.shape === "ringSystem" && space.ring === ring,
  );

  return index < 0 ? undefined : index;
}

/**
 * The motes of an agent layer as a frame carries them.
 * @param store - The store of the tier they live on.
 * @param layer - The layer.
 * @param motes - The slots of the motes shown.
 * @param grid - What takes a position and a heading into the grid they are drawn in, the tier's own when left out.
 * @returns The motes.
 */
function agentsOf(
  store: Readonly<TierStore>,
  layer: AgentLayerSpec,
  motes: readonly number[],
  grid: Readonly<
    Record<"heading" | "position", (given: readonly number[]) => readonly number[]>
  > = {
    heading: (given) => given,
    position: (given) => given,
  },
): SegmentAgentData {
  const { colour, heading = [], kind, size } = layer;
  const read = (field: string): readonly number[] =>
    motes.map((slot) => store.read(kind, slot, field));

  return {
    colour: colour.by === "field" ? read(colour.field) : [],
    heading: motes.flatMap((slot) =>
      grid.heading(heading.map((field) => store.read(kind, slot, field))),
    ),
    positions: motes.flatMap((slot) => grid.position(store.positionOf(kind, slot))),
    size: size === undefined ? [] : read(size.field),
    slots: motes,
  };
}

/** An agent layer whose motes a frame shows none of. */
const NO_AGENTS: SegmentAgentData = { colour: [], heading: [], positions: [], size: [], slots: [] };

function orbitalFrame(
  source: Readonly<ProjectionSource>,
  ring: Readonly<TopopolisTier>,
  system: number | undefined,
): OrbitalFrame {
  const { declaration, spaces } = source;
  const projection = projectionFor(declaration, ring.index);
  const tiers = source.tiers();
  const window = projection?.window;
  const windowSpace = window === undefined ? undefined : spaces[window.tier];
  const focusSegment = isTopopolis(windowSpace)
    ? ringSegment(projection, Math.floor(windowSpace.spec.segments / HALF))
    : undefined;
  const drawn = spaceHandle(ring.space).orbitalFrame(
    spaceHandle(itemAt(spaces, system ?? ring.index)),
    toEngineJson({
      focusParameter: projection?.focus,
      focusSegment,
      signals: (system === undefined ? [] : itemAt(tiers, system).signals()).map((signal) => ({
        channel: signal.channel,
        intensity: signal.payload[0],
        source: signal.source,
        target: signal.target,
      })),
      tick: source.tick(),
      woken: itemAt(tiers, ring.index).woken(),
    }),
  );
  const frame: OrbitalFrame = {
    ...drawn,
    agents: source.agentLayers.map((layer) => {
      if (system === undefined || kindOf(declaration, layer.kind).tier !== system) {
        return NO_AGENTS;
      }
      const store = itemAt(tiers, system);

      return agentsOf(store, layer, store.slots(layer.kind));
    }),
  };
  const { alert, population, temperature } = projection?.readings ?? {};
  const readings: readonly (readonly ["tempK" | "alert" | "population", FieldRef])[] = [
    ...(temperature === undefined ? [] : [["tempK", temperature] as const]),
    ...(alert === undefined ? [] : [["alert", alert] as const]),
    ...(population === undefined ? [] : [["population", population] as const]),
  ];
  if (system === undefined || readings.length === 0) {
    return frame;
  }
  const store = itemAt(tiers, system);

  return {
    ...frame,
    bodies: frame.bodies.map((body): OrbitalBodySnapshot => ({
      ...body,
      ...Object.fromEntries(
        readings.map(([name, { field, kind }]) => [name, store.read(kind, body.id, field)]),
      ),
    })),
  };
}

/**
 * The kind whose field a layer of a segment shows: the one named, else the first patch kind with such a field, the window's before the ring's.
 * @param declaration - The declaration.
 * @param tiers - The tiers a segment shows, the finest first.
 * @param layer - The field.
 * @param named - The kind's name, when it is given.
 * @returns The kind.
 * @throws RangeError when no such kind has the field.
 */
function layerKind(
  declaration: Readonly<Declaration>,
  tiers: readonly number[],
  layer: string,
  named: string | undefined,
): KindDeclaration {
  const candidates =
    named === undefined
      ? tiers.flatMap((tier) =>
          [...declaration.kinds.values()].filter((kind) => kind.anchored && kind.tier === tier),
        )
      : [kindOf(declaration, named)];
  const found = candidates.find((kind) => layer in kind.fields);
  if (found === undefined) {
    throw new RangeError(
      `${candidates.map((kind) => kind.name).join(" and ")} has no field ${layer}`,
    );
  }

  return found;
}

/**
 * The cell of a segment another resolution's cell lies in.
 * @param cell - The cell, whose coordinates are of a grid of `fine`.
 * @param fine - The space the cell's coordinates are of.
 * @param coarse - The space the cell is wanted in.
 * @returns The coordinates in the other space's segment.
 */
function rescaled(
  cell: Readonly<TopopolisCoord>,
  fine: Readonly<TopopolisSpace>,
  coarse: Readonly<TopopolisSpace>,
): TopopolisCoord {
  const scale = (value: number, from: number, to: number): number =>
    Math.floor((value * to) / from);

  return {
    axial: scale(cell.axial, fine.spec.axialCells, coarse.spec.axialCells),
    circ: scale(cell.circ, fine.spec.circumferentialCells, coarse.spec.circumferentialCells),
    segment: cell.segment,
    shell: scale(cell.shell, fine.spec.radialShells, coarse.spec.radialShells),
  };
}

/**
 * Where a mote of a ring is drawn in a segment's grid when another tier's resolution draws the segment: at the same share of the way along and around it, on the lowest shell of the drawn grid that its own shell covers.
 * @param position - The mote's position on the ring: along the whole ring, around it and its shell, each cell centred on its index.
 * @param ring - The ring.
 * @param window - The space whose grid the segment is drawn in.
 * @returns The position in the grid, along the segment from its own start.
 */
function regridded(
  position: readonly number[],
  ring: Readonly<TopopolisSpace>,
  window: Readonly<TopopolisSpace>,
): readonly number[] {
  const [along = 0, around = 0, up = 0] = position;
  const scaled = (value: number, from: number, to: number): number => {
    const place = (((value + CELL_REACH) % from) + from) % from;

    return (place * to) / from - CELL_REACH;
  };

  return [
    scaled(along, ring.spec.axialCells, window.spec.axialCells),
    scaled(around, ring.spec.circumferentialCells, window.spec.circumferentialCells),
    Math.floor((Math.floor(up + CELL_REACH) * window.spec.radialShells) / ring.spec.radialShells),
  ];
}

/**
 * The heading of a mote of a ring in a segment's grid that another tier's resolution draws, stretched along each axis as the cells are.
 * @param heading - The heading in cells of the ring, one component a coordinate.
 * @param ring - The ring.
 * @param window - The space whose grid the segment is drawn in.
 * @returns The heading in cells of the grid.
 */
function stretched(
  heading: readonly number[],
  ring: Readonly<TopopolisSpace>,
  window: Readonly<TopopolisSpace>,
): readonly number[] {
  const ratios = [
    window.spec.axialCells / ring.spec.axialCells,
    window.spec.circumferentialCells / ring.spec.circumferentialCells,
    window.spec.radialShells / ring.spec.radialShells,
  ];

  return heading.map((component, axis) => component * itemAt(ratios, axis));
}

/**
 * Whether a cell of a segment's grid and one of another resolution's have any of the segment in common.
 * @param cell - The cell of the one.
 * @param grid - The space it is a cell of.
 * @param other - The cell of the other.
 * @param otherGrid - The space the other is a cell of.
 * @returns Whether they overlap along every axis.
 */
function overlaps(
  cell: Readonly<TopopolisCoord>,
  grid: Readonly<TopopolisSpace>,
  other: Readonly<TopopolisCoord>,
  otherGrid: Readonly<TopopolisSpace>,
): boolean {
  const meets = (a: number, cells: number, b: number, others: number): boolean =>
    a * others < (b + 1) * cells && b * cells < (a + 1) * others;

  return (
    meets(cell.axial, grid.spec.axialCells, other.axial, otherGrid.spec.axialCells) &&
    meets(
      cell.circ,
      grid.spec.circumferentialCells,
      other.circ,
      otherGrid.spec.circumferentialCells,
    ) &&
    meets(cell.shell, grid.spec.radialShells, other.shell, otherGrid.spec.radialShells)
  );
}

/**
 * The segment of the window that simulates a segment of the ring.
 * @param declared - The window, or undefined for a ring that is its own.
 * @param window - The window's space.
 * @param segment - The ring's segment.
 * @returns The window's segment, or undefined for a segment outside the window.
 */
function windowSegment(
  declared: WindowDeclaration | undefined,
  window: Readonly<TopopolisSpace>,
  segment: number,
): number | undefined {
  return declared === undefined
    ? segment
    : indicesBelow(window.spec.segments).find((local) => declared.segment(local) === segment);
}

/** A cell of a world as a view of it shows the cell. */
export interface ShownCell {
  /** The index, in `ModelWorld.tierViews`, of the view. */
  readonly tier: number;
  /** The segment shown, for a view of a topopolis ring; absent for any other. */
  readonly segment?: number | undefined;
  /** The cell of the view's space, or of the segment as `inspectSegmentCell` takes it. */
  readonly cell: number;
}

/**
 * Whether a mote is in a cell that a view shows, asked by a callback that may read the mote's position. A ring whose window has a finer grid shows a cell of the ring as several cells of the segment, and its motes are in each of them.
 * @param mote - A mote of the running world.
 * @param shown - The cell.
 * @returns Whether it is there; false for a mote of a tier the view is not of.
 * @throws Error for something that is not a mote of a world, and outside a callback.
 */
export function isShownAt(mote: unknown, shown: Readonly<ShownCell>): boolean {
  const { declaration, tierSpaces } = current();
  const { cell, kind } = placeOfMote(mote);
  const drawn = drawnTier(declaration, kind.name);
  if (drawnTiers(declaration)[shown.tier] !== drawn) {
    return false;
  }
  const { segment } = shown;
  if (segment === undefined) {
    return cell === shown.cell;
  }
  const declared = projectionFor(declaration, drawn)?.window;
  const windowTier = declared?.tier ?? drawn;
  const window = tierSpaces[windowTier];
  const ring = tierSpaces[drawn];
  if (!isTopopolis(window) || !isTopopolis(ring)) {
    throw new RangeError(`the view ${String(shown.tier)} has no segments`);
  }
  if (kind.tier === windowTier) {
    const local = windowSegment(declared, window, segment);

    return local !== undefined && cell === local * window.segmentStride + shown.cell;
  }

  return cell === ring.cellId({ ...rescaled(window.decode(shown.cell), window, ring), segment });
}

function segmentViews(
  source: Readonly<ProjectionSource>,
  ring: Readonly<TopopolisTier>,
): Pick<Projection, "inspectSegmentCell" | "segmentFrame" | "segmentStrokes"> {
  const { declaration, spaces } = source;
  const projection = projectionFor(declaration, ring.index);
  const declared = projection?.window;
  const windowIndex = declared?.tier ?? ring.index;
  const window = spaces[windowIndex];
  if (!isTopopolis(window)) {
    throw new RangeError(`the window of ${declaration.id} is not a topopolis`);
  }
  const { segments, strands } = ring.space.spec;
  const checked = (segment: number): number => {
    if (!Number.isSafeInteger(segment) || segment < 0 || segment >= segments) {
      throw new RangeError(`segment ${String(segment)} out of range 0..${String(segments)}`);
    }

    return segment;
  };
  const localOf = (segment: number): number | undefined => windowSegment(declared, window, segment);
  // The motes of a kind in one segment of its own tier.
  const within = (
    kind: string,
    { index, space }: Readonly<TopopolisTier>,
    segment: number,
  ): readonly number[] => {
    const store = itemAt(source.tiers(), index);

    return store.slots(kind).filter((slot) => {
      const cell = space.cellContaining(store.positionOf(kind, slot));

      return cell !== undefined && Math.floor(cell / space.segmentStride) === segment;
    });
  };
  // Reads a field of a free kind at a cell of the segment: the mean over the motes whose own cells the cell shows, and nothing where there are none, as on any other space.
  const meanOver = (
    kind: string,
    tier: Readonly<TopopolisTier>,
    segment: number,
    field: string,
  ): ((cell: number) => number) => {
    const store = itemAt(source.tiers(), tier.index);
    const standing = within(kind, tier, segment).flatMap((slot) => {
      const cell = tier.space.cellContaining(store.positionOf(kind, slot));

      return cell === undefined
        ? []
        : [{ at: tier.space.decode(cell), value: store.read(kind, slot, field) }];
    });

    return (cell) => {
      const shown = window.decode(cell);
      const values = standing.flatMap(({ at, value }) =>
        overlaps(shown, window, at, tier.space) ? [value] : [],
      );

      return values.reduce((sum, value) => sum + value, 0) / values.length;
    };
  };
  // Reads a field at a cell of the segment; with no layer no cell has a value. A layer of a kind neither the window nor the ring holds has no value there, nor has a window field that says nothing of a segment outside the window.
  const reader = (
    segment: number,
    local: number | undefined,
    layer: string | undefined,
    named: string | undefined,
  ): ((cell: number) => number) => {
    if (layer === undefined) {
      return () => Number.NaN;
    }
    const kind = layerKind(declaration, [windowIndex, ring.index], layer, named);
    const at = (cell: number): TopopolisCoord => window.decode(cell);
    if (!kind.anchored) {
      if (kind.tier === windowIndex && local !== undefined) {
        return meanOver(kind.name, { index: windowIndex, space: window }, local, layer);
      }
      if (kind.tier === ring.index && ring.index !== windowIndex) {
        return meanOver(kind.name, ring, segment, layer);
      }
    } else if (kind.tier === windowIndex) {
      if (local !== undefined) {
        const store = itemAt(source.tiers(), windowIndex);

        return (cell) => store.read(kind.name, local * window.segmentStride + cell, layer);
      }
      const elsewhere = declared?.elsewhere.find(
        ([field]) => field.kind === kind.name && field.field === layer,
      );
      if (elsewhere !== undefined) {
        const [, report] = elsewhere;

        return (cell) => {
          const { axial, circ, shell } = at(cell);

          return report(segment, axial, circ, shell);
        };
      }
    } else if (kind.tier === ring.index) {
      const store = itemAt(source.tiers(), ring.index);

      return (cell) =>
        store.read(
          kind.name,
          ring.space.cellId({ ...rescaled(at(cell), window, ring.space), segment }),
          layer,
        );
    }

    return () => Number.NaN;
  };
  const drawingOf = (
    { index, space }: Readonly<TopopolisTier>,
    segment: number,
  ): SegmentStrokes => ({
    axialCells: space.spec.axialCells,
    circCells: space.spec.circumferentialCells,
    segment,
    segments: space.spec.segments,
    strokes: itemAt(source.tiers(), index).strokes(),
  });
  const agentsIn = (segment: number, local: number | undefined): readonly SegmentAgentData[] =>
    source.agentLayers.map((layer) => {
      const { tier } = kindOf(declaration, layer.kind);
      if (tier === windowIndex) {
        return local === undefined
          ? NO_AGENTS
          : agentsOf(
              itemAt(source.tiers(), tier),
              layer,
              within(layer.kind, { index: tier, space: window }, local),
            );
      }

      return tier === ring.index
        ? agentsOf(itemAt(source.tiers(), tier), layer, within(layer.kind, ring, segment), {
            heading: (heading) => stretched(heading, ring.space, window),
            position: (position) => regridded(position, ring.space, window),
          })
        : NO_AGENTS;
    });

  return {
    inspectSegmentCell: (segment, layer, cell, named) =>
      source.reading(() => {
        const local = localOf(checked(segment));
        if (!Number.isSafeInteger(cell) || cell < 0 || cell >= window.segmentStride) {
          throw new RangeError(`local interior cell ${String(cell)} out of range`);
        }

        return reader(segment, local, layer, named)(cell);
      }),
    segmentFrame: (segment, layer, named) =>
      source.reading((): SegmentFrame => {
        const local = localOf(checked(segment));
        const values = indicesBelow(window.segmentStride).map(reader(segment, local, layer, named));
        const shown = values.filter((value) => !Number.isNaN(value));
        const low = shown.reduce((least, value) => Math.min(least, value), Infinity);
        const high = shown.reduce((most, value) => Math.max(most, value), -Infinity);
        const finite = Number.isFinite(low) && Number.isFinite(high);
        const strandSegments = Math.max(LEAST_STRAND, Math.floor(segments / strands));
        const { climate, day, template } = projection ?? {};

        return {
          agents: agentsIn(segment, local),
          axialCells: window.spec.axialCells,
          circCells: window.spec.circumferentialCells,
          ...(climate === undefined ? {} : { climateZone: climate(segment) }),
          ...(day === undefined ? {} : { dayPhase: day(segment) }),
          isFocused: local !== undefined,
          max: finite ? high : 1,
          min: finite ? low : 0,
          radialShells: window.spec.radialShells,
          segment,
          strand: Math.min(strands - 1, Math.floor(segment / strandSegments)),
          ...(template === undefined ? {} : { templateId: template(segment) }),
          tick: source.tick(),
          values,
        };
      }),
    segmentStrokes: (segment) =>
      source.reading(() => {
        const local = localOf(checked(segment));

        return [
          ...(local === undefined || windowIndex === ring.index
            ? []
            : [drawingOf({ index: windowIndex, space: window }, local)]),
          drawingOf(ring, segment),
        ];
      }),
  };
}
