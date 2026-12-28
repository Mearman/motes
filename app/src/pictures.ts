import type {
  LayerSpec,
  ModelWorld,
  SpaceDescription,
  SpaceView,
  TierView,
} from "@mearman/motes-wasm";
import { spaceShape } from "@mearman/motes/web";
import type { LayerInfo, SpaceShape, TopopolisInfo } from "@mearman/motes/web";

// The pictures the runner offers of a world, so that every tier of it is in one.

/** What the picture of a tier with no cell layer is called, which shows its cells and none of their fields. */
const BARE_LABEL = "Cells";

/** A tier that is drawn, with what is read of it once. */
export interface Drawn {
  readonly view: SpaceView;
  /** The ring the tier is or lies around, as `TierView` gives it. */
  readonly ring: SpaceView | undefined;
  /** The agent layers of other tiers, which are not drawn with the layers of this one. The star system in a ring's orbital view counts as the ring's own, so a segment shows none of its motes and the orbital view none of the ring's, instead of leaving them out. */
  readonly absentAgents: readonly number[];
  /** The space, read once: its cells never change. */
  readonly space: SpaceDescription;
  /** The space's lattice axes, coordinates per point and kind, read once: reading them reads the space again, every cell's centre included. */
  readonly shape: SpaceShape;
  /** What the page knows of the ring, for a topopolis. */
  readonly topopolis: TopopolisInfo | undefined;
}

/** A picture of a tier: of a cell layer, or of the tier's bare cells under its agents and strokes where no cell layer is drawn on it. */
export interface Picture {
  /** The cell layer, `undefined` for bare cells. */
  readonly layer: LayerSpec | undefined;
  /** The tier it is drawn on. */
  readonly drawn: Drawn;
}

/** A world with its pictures. */
export interface Pictures {
  readonly world: ModelWorld;
  /** The tiers the pictures are of, each once, in the order of their first pictures. */
  readonly spaces: readonly Drawn[];
  /** What a view's layer chooses between: at least one, whatever the world declares. */
  readonly pictures: readonly Picture[];
}

function topopolisInfoOf(view: SpaceView, space: SpaceDescription): TopopolisInfo | undefined {
  if (space.spaceKind.kind !== "topopolis") {
    return undefined;
  }
  const { segments } = space.spaceKind;
  const orbital = view.orbitalFrame();
  if (orbital === undefined) {
    throw new Error("a tier on a topopolis gives no orbital frame");
  }
  const { dockSegments, focusParameter, focusSegment } = orbital;

  return {
    dockSegments,
    segments,
    ...(focusParameter === undefined ? {} : { focusParameter }),
    ...(focusSegment === undefined ? {} : { focusSegment }),
  };
}

/**
 * The star system in the orbital view of a ring, of those that lie around it.
 * @param world - The model's world.
 * @param ring - The ring.
 * @returns The first declared, whose bodies and motes the engine draws about the ring, or `undefined` for a ring in no star system.
 */
function systemAbout(world: ModelWorld, ring: SpaceView): SpaceView | undefined {
  return world.tierViews().find((view) => view.ring === ring && view !== ring);
}

/**
 * What is read once of a tier that is drawn.
 * @param world - The model's world.
 * @param view - The tier.
 * @param ring - The ring the tier is or lies around, if any.
 * @returns The tier, described.
 */
function drawnTier(world: ModelWorld, view: SpaceView, ring: SpaceView | undefined): Drawn {
  const space = view.space();
  const system = systemAbout(world, view);

  return {
    absentAgents: world.agentLayers.flatMap(({ kind }, index) => {
      const tier = world.tierView(kind);

      return tier === view || tier === system ? [] : [index];
    }),
    ring,
    shape: spaceShape(view),
    space,
    topopolis: topopolisInfoOf(view, space),
    view,
  };
}

/**
 * The pictures a world has: one of each cell layer, then one of the bare cells of every other tier, so its cells and its agents are seen too. A star system belongs to the picture of the ring it lies around, whose orbital view shows its bodies and agents, so it has one of its own only where that picture shows another star system or where the ring has no layer of either sort and the system has agents. The bare ones come last, those under agents before the rest, so a layer keeps the index a link names it by. A world of no kinds is drawn as the bare cells of its primary tier, so every model that builds has a picture.
 * @param world - The model's world.
 * @returns The tiers drawn, each once, and the pictures.
 */
export function picturesOf(world: ModelWorld): Omit<Pictures, "world"> {
  const tiers = world.tierViews();
  if (tiers.length === 0) {
    const drawn = drawnTier(world, world, undefined);

    return { pictures: [{ drawn, layer: undefined }], spaces: [drawn] };
  }
  const layered = world.layers.map(({ kind }) => world.tierView(kind));
  const held = [
    ...new Set([...layered, ...world.agentLayers.map(({ kind }) => world.tierView(kind))]),
  ];
  const shownBy = (rings: readonly SpaceView[], view: TierView): boolean =>
    view.ring !== undefined && rings.includes(view.ring) && systemAbout(world, view.ring) === view;
  const bare = [
    ...held.filter((view) => !layered.includes(view) && !shownBy(held, view)),
    ...tiers.filter((view) => !held.includes(view) && !shownBy(tiers, view)),
  ];
  const spaces = [...new Set([...layered, ...bare])].map((view) =>
    drawnTier(world, view, view.ring),
  );
  const pictureOf = (view: SpaceView, layer?: LayerSpec): Picture => {
    const drawn = spaces.find((space) => space.view === view);
    if (drawn === undefined) {
      throw new RangeError(`a tier of ${world.id} is drawn on no space`);
    }

    return { drawn, layer };
  };

  return {
    pictures: [
      ...world.layers.map((layer) => pictureOf(world.tierView(layer.kind), layer)),
      ...bare.map((view) => pictureOf(view)),
    ],
    spaces,
  };
}

/**
 * The picture a view's layer chooses.
 * @param state - The world and its pictures.
 * @param layer - The index a view names.
 * @returns The picture.
 * @throws RangeError when the world has none of the index.
 */
export function pictureAt(state: Readonly<Pictures>, layer: number): Picture {
  const picture = state.pictures[layer];
  if (picture === undefined) {
    throw new RangeError(`there is no layer ${String(layer)}`);
  }

  return picture;
}

/**
 * The layer a layer is drawn over: the terrain beneath water, both of one kind. A film of water alone hides the shape it runs over and, before any falls, is a blank picture.
 * @param world - The model's world.
 * @param layer - The layer drawn.
 * @returns The layer beneath, or undefined for a layer drawn alone.
 */
export function groundOf(
  world: Pick<ModelWorld, "layers">,
  layer: LayerSpec,
): LayerSpec | undefined {
  return layer.palette === "water"
    ? world.layers.find(({ kind, palette }) => palette === "terrain" && kind === layer.kind)
    : undefined;
}

/**
 * What the page is told of a picture. Bare cells hold no values, so their palette and range colour nothing.
 * @param state - The world and its pictures.
 * @param picture - The picture.
 * @returns The layer the page offers for it, bare cells named by the agents that stand on them, or by their tier when others are offered beside them.
 */
export function describedLayer(state: Readonly<Pictures>, picture: Picture): LayerInfo {
  const { drawn, layer } = picture;
  const space = state.spaces.indexOf(drawn);
  if (layer !== undefined) {
    const { label, palette, range } = layer;
    const ground = groundOf(state.world, layer);

    return {
      ...(ground === undefined
        ? {}
        : { ground: { label: ground.label, palette: ground.palette, range: ground.range } }),
      label,
      palette,
      range,
      space,
    };
  }
  const { agentLayers } = state.world;
  const standing = agentLayers.filter(({ kind }) => state.world.tierView(kind) === drawn.view);
  const tier = state.world.tierViews().find((view) => view === drawn.view)?.name;
  const alone = state.pictures.length === 1 || tier === undefined;

  return {
    bare: true,
    label:
      standing.length === 0
        ? alone
          ? BARE_LABEL
          : `${BARE_LABEL} of ${tier}`
        : `${BARE_LABEL} under ${standing.map(({ label }) => label).join(", ")}`,
    palette: "sequential",
    range: [0, 1],
    space,
  };
}
