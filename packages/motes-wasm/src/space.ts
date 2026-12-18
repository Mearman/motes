import { engine } from "./engine.ts";
import type { EngineSpaceHandle } from "./engine.ts";
import { assertCellId } from "./functions.ts";
import { toEngineJson } from "./json.ts";
import type { SpaceKind } from "./models.ts";

/** A cell of a space: a non-negative 53-bit integer in `[0, cellCount)`. */
export type Cell = number;

/** Channel 0: local cylinder/lattice surface adjacency. */
export const CH_SURFACE = 0;
/** Channel 1: four counter-flowing braided river quadrants and connectors. */
export const CH_RIVER = 1;
/** Channel 2: axial stay elevators at segment boundary mountain rings. */
export const CH_STAY = 2;
/** Channel 3: hierarchical vacuum monorail express/local tubes. */
export const CH_MONORAIL = 3;
/** Channel 4: outer-shell Spin Transfer space docks (9 docks, 3 per strand). */
export const CH_SPIN_TRANSFER = 4;
/** Channel 5: light-speed communications to regional ANEC hubs and orbital nodes. */
export const CH_COMMS = 5;

/** Canonical number of outer-shell space docks across the 3 strands. */
export const DOCK_COUNT = 9;
/** Default physical seconds simulated per tick for light-speed delay calculation (10 minutes per tick). */
export const DEFAULT_SECONDS_PER_TICK = 600;

const LINK_STRIDE = 3;
const TOPOPOLIS_COORD_LEN = 4;
const VECTOR_LEN = 3;
const FRAME_LEN = 9;
const DEFAULT_MAX_MATERIALIZE_CELLS = 1_048_576;

/** A directed multi-channel link leaving a cell, with physical propagation delay in ticks. */
export interface Link {
  readonly target: Cell;
  readonly channel: number;
  readonly delay: number;
}

/** An explicit directed link attached to a {@link NetworkSpace}. */
export interface NetworkLink {
  readonly source: Cell;
  readonly target: Cell;
  readonly channel: number;
  readonly delay: number;
}

/**
 * The shape of a space as a set of cells and a neighbour relation, stored as compressed sparse rows: the edges leaving cell `c` are [rowStart[c], rowStart[c + 1]), the targets of a row are distinct and ascending, and `reverseEdge` maps each edge to the edge between the same two cells in the opposite direction.
 */
export interface Topology {
  /** The number of cells. */
  readonly cellCount: number;
  /** The number of directed edges, the length of `targets`. */
  readonly edgeCount: number;
  /** Length cellCount + 1. */
  readonly rowStart: Readonly<Float64Array>;
  /** Length edgeCount. The cell an edge arrives at. */
  readonly targets: Readonly<Float64Array>;
  /** Length edgeCount. The cell an edge leaves from. */
  readonly sources: Readonly<Float64Array>;
  /** Length edgeCount. The edge from `targets[e]` back to `sources[e]`. */
  readonly reverseEdge: Readonly<Float64Array>;
  /**
   * The neighbours of a cell.
   * @param cell - A cell of this topology.
   * @returns A view of the neighbouring cells in ascending order, aliasing `targets`; it must not be modified.
   */
  neighbours: (cell: Cell) => Readonly<Float64Array>;
}

/**
 * A mapping between cells and points of a continuous space of the same dimension.
 */
export interface Embedding {
  /** The number of coordinates of a point. */
  readonly dimensions: number;
  /**
   * The point at the centre of a cell.
   * @param cell - A cell of the space.
   * @returns One coordinate per dimension.
   */
  centreOf: (cell: Cell) => readonly number[];
  /**
   * The cell containing a point.
   * @param point - One coordinate per dimension. Wrapping dimensions fold the point back into range.
   * @returns The cell, or `undefined` when the point lies outside a bounded space.
   */
  cellContaining: (point: readonly number[]) => Cell | undefined;
}

/** A discrete cell space with embedding, lazy neighbour queries, and optional explicit CSR topology. */
export interface Space extends Embedding {
  readonly cellCount: number;
  readonly edgeCount?: number | undefined;
  kind: () => SpaceKind;
  neighbours: (cell: Cell) => Readonly<Float64Array>;
  links: (cell: Cell, channel?: number) => readonly Link[];
  readonly topology?: Topology | undefined;
}

/** One axis of a cubic lattice. */
export interface Axis {
  /** The number of cells along the axis, a positive integer. */
  readonly size: number;
  /** Whether the axis wraps round. */
  readonly wrap: boolean;
}

/** Which cells count as neighbours on a cubic lattice: those sharing any corner, or only those sharing a face. */
export type Neighbourhood = "moore" | "von-neumann";

/** A space whose cells sit on an N-dimensional integer grid. A cell's centre is its integer coordinates, and a point belongs to the cell whose centre is nearest. */
export interface CubicLattice extends Space {
  /** The axes, in coordinate order. */
  readonly axes: readonly Axis[];
  /**
   * The coordinates of a cell.
   * @param cell - A cell of this lattice.
   * @returns One coordinate per axis, each in [0, size).
   */
  coordinatesOf: (cell: Cell) => readonly number[];
  /**
   * The cell at some coordinates.
   * @param coordinates - One integer per axis. A wrapping axis folds an out-of-range value back into range.
   * @returns The cell, or `undefined` when a non-wrapping axis is out of range.
   */
  cellAt: (coordinates: readonly number[]) => Cell | undefined;
}

/** One axis of a continuous space. */
export interface ContinuousAxis {
  /** The length of the axis, finite and positive: coordinates lie in [0, extent). */
  readonly extent: number;
  /** Whether the axis wraps round, so a coordinate past one end re-enters at the other; on an axis that does not, a point outside it is refused. */
  readonly wrap: boolean;
}

/** The shape of a continuous space. */
export interface ContinuousSpaceOptions {
  /** The axes, at least one, in coordinate order. */
  readonly axes: readonly ContinuousAxis[];
  /** The side of the uniform bins the space is cut into along every axis, finite and positive. The bins are its cells, and a radius query visits only the bins a ball can reach. */
  readonly bin: number;
}

/** An N-dimensional continuous space: a point is any finite coordinate per axis in [0, extent), held exactly, folded back into range along a wrapped axis and refused outside a bounded one. Its cells are uniform bins, numbered with the first axis varying fastest; two bins are neighbours when they touch. */
export interface ContinuousSpace extends Space {
  /** The axes, in coordinate order. */
  readonly axes: readonly ContinuousAxis[];
  /** The side of a bin along every axis. */
  readonly bin: number;
  /**
   * The position a free mote asked to be at a point is held at: the point itself when every coordinate is in range, folded along each wrapped axis otherwise.
   * @param point - One coordinate per axis.
   * @returns The folded point.
   * @throws RangeError for a point of the wrong dimension, a coordinate that is not finite or one outside a bounded axis.
   */
  foldPoint: (point: readonly number[]) => number[];
  /**
   * The squared distance between two points, the shorter way round on each wrapped axis, in exact arithmetic with no square root.
   * @param a - A point of the space.
   * @param b - Another point of the space.
   * @returns The squared distance.
   * @throws RangeError for a point the space cannot hold.
   */
  squaredDistance: (a: readonly number[], b: readonly number[]) => number;
}

/** The shape of a hexagonal lattice. */
export interface HexLatticeOptions {
  /** The number of cells along q. */
  readonly columns: number;
  /** The number of cells along r. */
  readonly rows: number;
  /** Whether q wraps round. */
  readonly wrapQ: boolean;
  /** Whether r wraps round. */
  readonly wrapR: boolean;
}

/** A space of pointy-top hexagons in axial coordinates (q, r). */
export interface HexLattice extends Space {
  /**
   * The axial coordinates of a cell.
   * @param cell - A cell of this lattice.
   * @returns The pair [q, r].
   */
  coordinatesOf: (cell: Cell) => readonly [number, number];
  /**
   * The cell at some axial coordinates.
   * @param q - An integer. A wrapping axis folds an out-of-range value back into range.
   * @param r - An integer, folded likewise.
   * @returns The cell, or `undefined` when a non-wrapping axis is out of range.
   */
  cellAt: (q: number, r: number) => Cell | undefined;
}

/** The shape of a geodesic sphere. */
export interface GeodesicOptions {
  /** How many segments each icosahedron edge is divided into, a positive integer. */
  readonly frequency: number;
}

/** A space whose cells are the vertices of a subdivided icosahedron projected onto the unit sphere. */
export interface GeodesicSphere extends Space {
  /** The subdivision frequency. */
  readonly frequency: number;
  /** Total number of directed edges in the graph. */
  readonly edgeCount: number;
  /** Materialised CSR topology. */
  readonly topology: Topology;
}

/** The shape of a small-world network. */
export interface SmallWorldOptions {
  /** The number of nodes on the ring, a positive integer. */
  readonly nodes: number;
  /** How many nodes on each side every node is linked to before rewiring; the ring needs at least `2 * reach + 2` nodes. */
  readonly reach: number;
  /** The chance, from 0 to 1, that each link to a farther node is rewired to a random node. */
  readonly rewiring: number;
  /** The seed of the stream that wires the network, converted to 32 bits as `seed >>> 0`. Two networks of the same options and seed are the same network. */
  readonly seed: number;
}

/** A ring of nodes, each linked to its nearest neighbours and some links rewired at random. A cell is a node and a point is one coordinate, a node's index, so the nearest index is the cell containing it. */
export type SmallWorld = Space;

/** An explicit graph space (ring, small-world, or custom edge list) with optional multi-channel delayed links. */
export interface NetworkSpace extends Space {
  readonly edgeCount: number;
  readonly topology: Topology;
  withLinks: (links: readonly NetworkLink[]) => NetworkSpace;
}

/** Options for {@link createNetworkFromEdges}. */
export interface NetworkFromEdgesOptions {
  readonly nodeCount: number;
  readonly edges: readonly (readonly [number, number])[];
  readonly dimensions?: number;
  readonly centres?: readonly number[];
}

/** Specification of a torus-knot topopolis megastructure. */
export interface TopopolisSpec {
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
  readonly secondsPerTick?: number;
}

/** Integer coordinates of one cell inside a {@link TopopolisSpace}. */
export interface TopopolisCoord {
  readonly segment: number;
  readonly axial: number;
  readonly circ: number;
  readonly shell: number;
}

/** 3D point in astronomical units. */
export type Point3 = readonly [number, number, number];

/** Orthonormal Frenet-like frame `[tangent, normal1, normal2]` along a torus knot. */
export type TorusFrame = readonly [Point3, Point3, Point3];

/** Implicit O(1)-RAM `(p, q)` torus-knot megastructure cylinder with rivers, stays, monorail, docks and comms. */
export interface TopopolisSpace extends Space {
  readonly spec: TopopolisSpec;
  readonly segmentStride: number;
  readonly totalLengthMiles: number;
  readonly totalSurfaceSqMiles: number;
  cellId: (coord: TopopolisCoord) => Cell;
  decode: (cell: Cell) => TopopolisCoord;
  riverQuadrant: (circ: number) => number;
  dockSegment: (dockIndex: number) => number;
  alongTubeMiles: (segA: number, segB: number) => number;
  centerlineAu: (segmentPos: number) => Point3;
  frameAt: (segmentPos: number) => TorusFrame;
  point3dAu: (
    segmentPos: number,
    thetaRad: number,
    radialOffsetMiles: number,
    radiusExaggeration: number,
  ) => Point3;
  lightDelayTicks: (segA: number, segB: number) => number;
}

/** Classification of a discrete node in an {@link OrbitalSystemSpace}. */
export type OrbitalBodyKind =
  "star" | "rockyDead" | "rockyMined" | "rocky" | "gasGiant" | "topopolisSector" | "spaceDock";

/** Specification of one orbital node in an {@link OrbitalSystemSpace}. */
export interface OrbitalBodySpec {
  readonly name: string;
  readonly bodyKind: OrbitalBodyKind;
  readonly semiMajorAu: number;
  readonly initialAngleRad: number;
  readonly angularVelocityRadPerTick: number;
  readonly zAu: number;
}

/** Configuration for {@link createOrbitalSystemSpace}. */
export interface OrbitalSystemOptions {
  readonly starName: string;
  readonly bodies: readonly OrbitalBodySpec[];
  readonly secondsPerTick?: number;
}

/** Configuration for {@link createRingSystemSpace}: the star and planets before the ring's bodies, and how the ring's sectors are placed and turn. */
export interface RingSystemOptions {
  readonly starName: string;
  /** The star, then the planets, in cell order; the ring's sectors and docks follow them. */
  readonly planets: readonly OrbitalBodySpec[];
  /** The topopolis whose centreline places the sectors and the docks. */
  readonly ring: TopopolisSpace;
  /** How many sectors, each at the middle of its equal share of the ring's segments. */
  readonly sectors: number;
  /** The angle, in radians, that every sector and dock turns about the star each tick. */
  readonly spin: number;
  readonly secondsPerTick?: number;
}

/** Keplerian orbital star-system space with deterministic positions and light-speed delays. */
export interface OrbitalSystemSpace extends Space {
  readonly bodies: readonly OrbitalBodySpec[];
  readonly sectorStart: number;
  readonly sectorCount: number;
  readonly dockStart: number;
  readonly dockCount: number;
  positionAtTick: (cell: Cell, tick: number) => Point3;
  lightDelayTicks: (cellA: Cell, cellB: Cell, tick: number) => number;
}

/** The engine's space behind each space this module created, so a world can be built in it. */
const handles = new WeakMap<object, EngineSpaceHandle>();

/**
 * The engine's space behind a space.
 * @param space - A space constructed by `@mearman/motes-wasm`.
 * @returns Its handle.
 * @throws TypeError for any other object: the engine cannot call back into a space written in TypeScript.
 */
export function spaceHandle(space: Space): EngineSpaceHandle {
  const handle = handles.get(space);
  if (handle === undefined) {
    throw new TypeError("a space must be created by @mearman/motes-wasm constructors");
  }

  return handle;
}

function buildTopology(
  cellCount: number,
  edgeCount: number,
  joined: Readonly<Float64Array>,
): Topology {
  let cursor = 0;
  const take = (): Float64Array => {
    const length = joined[cursor];
    if (length === undefined) {
      throw new RangeError("the engine returned a truncated topology");
    }
    const part = joined.subarray(cursor + 1, cursor + 1 + length);
    cursor += 1 + length;

    return part;
  };
  const rowStart = take();
  const targets = take();
  const sources = take();
  const reverseEdge = take();

  return {
    cellCount,
    edgeCount,
    neighbours: (cell) => {
      assertCellId(cell, "cell");
      const start = rowStart[cell];
      const end = rowStart[cell + 1];
      if (start === undefined || end === undefined) {
        throw new RangeError(`no cell ${String(cell)}`);
      }

      return targets.subarray(start, end);
    },
    reverseEdge,
    rowStart,
    sources,
    targets,
  };
}

export function unpackLinks(packed: Readonly<Float64Array>): Link[] {
  const links: Link[] = [];
  for (let i = 0; i < packed.length; i += LINK_STRIDE) {
    const target = packed[i];
    const channel = packed[i + 1];
    const delay = packed[i + 2];
    if (target === undefined || channel === undefined || delay === undefined) {
      throw new RangeError("the engine returned a truncated link entry");
    }
    links.push({ channel, delay, target });
  }

  return links;
}

function toPoint3(coords: Readonly<Float64Array>, label: string): Point3 {
  const [x, y, z] = coords;
  if (coords.length !== VECTOR_LEN || x === undefined || y === undefined || z === undefined) {
    throw new RangeError(`${label} expected 3 coordinates, received ${String(coords.length)}`);
  }

  return [x, y, z];
}

function toFrame(coords: Readonly<Float64Array>): TorusFrame {
  if (coords.length !== FRAME_LEN) {
    throw new RangeError(`frameAt expected 9 coordinates, received ${String(coords.length)}`);
  }

  return [
    toPoint3(coords.subarray(0, VECTOR_LEN), "tangent"),
    toPoint3(coords.subarray(VECTOR_LEN, VECTOR_LEN * 2), "normal1"),
    toPoint3(coords.subarray(VECTOR_LEN * 2, FRAME_LEN), "normal2"),
  ];
}

const LAZY_NEIGHBOUR_CACHE_MAX_CELLS = 16_384;

/**
 * The base members every space shares without forcing eager graph materialisation.
 * @param handle - The engine's space.
 * @returns The base space object.
 */
function spaceOf(handle: Readonly<EngineSpaceHandle>): Space {
  const dense = handle.denseTopologyArrays();
  const topology =
    dense === undefined ? undefined : buildTopology(handle.cellCount, handle.edgeCount ?? 0, dense);
  let cachedTopology: Topology | undefined = topology;
  const neighbours = (cell: Cell): Readonly<Float64Array> => {
    if (cachedTopology !== undefined) {
      return cachedTopology.neighbours(cell);
    }
    if (handle.cellCount <= LAZY_NEIGHBOUR_CACHE_MAX_CELLS) {
      const joined = handle.materializeTopology(LAZY_NEIGHBOUR_CACHE_MAX_CELLS);
      const temp = buildTopology(handle.cellCount, 0, joined);
      cachedTopology = buildTopology(handle.cellCount, temp.targets.length, joined);

      return cachedTopology.neighbours(cell);
    }

    return handle.neighbours(assertCellId(cell, "cell"));
  };
  const base: Space = {
    cellContaining: (point) => handle.cellContaining(Float64Array.from(point)),
    cellCount: handle.cellCount,
    centreOf: (cell) => Array.from(handle.centreOf(assertCellId(cell, "cell"))),
    dimensions: handle.dimensions,
    edgeCount: handle.edgeCount,
    kind: () => handle.kind(),
    links: (cell, channel) =>
      unpackLinks(handle.links(assertCellId(cell, "cell"), channel ?? null)),
    neighbours,
    topology,
  };

  return base;
}

/**
 * Records the handle behind a space and returns it.
 * @param space - The space object.
 * @param handle - The engine's space.
 * @returns The space.
 */
function register<S extends Space>(space: S, handle: Readonly<EngineSpaceHandle>): S {
  handles.set(space, handle);

  return space;
}

/**
 * Checks that every coordinate is a signed 53-bit safe integer.
 * @param coordinates - The coordinates.
 * @returns Them as a Float64Array.
 */
function safeIntegers(coordinates: readonly number[]): Float64Array {
  for (const value of coordinates) {
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(`coordinates must be safe integers, received ${String(value)}`);
    }
  }

  return Float64Array.from(coordinates);
}

/**
 * Creates a cubic lattice in O(1) memory. The first axis varies fastest in the cell numbering.
 * @param axes - The axes, at least one, each with a positive safe-integer size.
 * @param neighbourhood - Which cells count as neighbours.
 * @returns The lattice.
 */
export function createCubicLattice(
  axes: readonly Axis[],
  neighbourhood: Neighbourhood,
): CubicLattice {
  const handle = engine().EngineSpace.cubic(
    Float64Array.from(axes, (axis) => assertCellId(axis.size, "axis size")),
    Uint8Array.from(axes, (axis) => Number(axis.wrap)),
    neighbourhood === "moore",
  );
  const sizes = handle.axisSizes();
  const wraps = handle.axisWraps();
  const lattice: CubicLattice = {
    ...spaceOf(handle),
    axes: Array.from(sizes, (size, index) => ({ size, wrap: wraps[index] === 1 })),
    cellAt: (coordinates) => handle.cellAt(safeIntegers(coordinates)),
    coordinatesOf: (cell) => Array.from(handle.coordinatesOf(assertCellId(cell, "cell"))),
  };

  return register(lattice, handle);
}

/**
 * Creates a continuous space in O(1) memory.
 * @param options - Its axes and the side of its bins.
 * @returns The space.
 * @throws RangeError when there is no axis, an extent or the bin is not finite and positive, or the bins number more than 2^53.
 */
export function createContinuousSpace(options: Readonly<ContinuousSpaceOptions>): ContinuousSpace {
  const handle = engine().EngineSpace.continuousSpace(
    Float64Array.from(options.axes, (axis) => axis.extent),
    Uint8Array.from(options.axes, (axis) => Number(axis.wrap)),
    options.bin,
  );
  // The engine keeps the axes and the bin exactly as given, so copies of them describe the space it built.
  const space: ContinuousSpace = {
    ...spaceOf(handle),
    axes: options.axes.map((axis) => ({ extent: axis.extent, wrap: axis.wrap })),
    bin: options.bin,
    foldPoint: (point) => Array.from(handle.foldPoint(Float64Array.from(point))),
    squaredDistance: (a, b) => handle.squaredDistance(Float64Array.from(a), Float64Array.from(b)),
  };

  return register(space, handle);
}

/**
 * Creates a hexagonal lattice in O(1) memory.
 * @param options - Its columns, rows and which axes wrap.
 * @returns The lattice.
 */
export function createHexLattice(options: Readonly<HexLatticeOptions>): HexLattice {
  const handle = engine().EngineSpace.hex(
    assertCellId(options.columns, "columns"),
    assertCellId(options.rows, "rows"),
    options.wrapQ,
    options.wrapR,
  );
  const lattice: HexLattice = {
    ...spaceOf(handle),
    cellAt: (q, r) => handle.cellAt(safeIntegers([q, r])),
    coordinatesOf: (cell) => {
      const [q, r] = handle.coordinatesOf(assertCellId(cell, "cell"));
      if (q === undefined || r === undefined) {
        throw new RangeError(`no cell ${String(cell)}`);
      }

      return [q, r];
    },
  };

  return register(lattice, handle);
}

/**
 * Creates a geodesic sphere.
 * @param options - Its frequency.
 * @returns The sphere.
 */
export function createGeodesicSphere(options: Readonly<GeodesicOptions>): GeodesicSphere {
  const handle = engine().EngineSpace.geodesic(assertCellId(options.frequency, "frequency"));
  const base = spaceOf(handle);
  const { edgeCount, topology } = base;
  if (edgeCount === undefined || topology === undefined) {
    throw new RangeError("geodesic sphere did not expose dense topology");
  }
  const sphere: GeodesicSphere = {
    ...base,
    edgeCount,
    frequency: options.frequency,
    topology,
  };

  return register(sphere, handle);
}

function wrapNetwork(handle: Readonly<EngineSpaceHandle>): NetworkSpace {
  const base = spaceOf(handle);
  const { edgeCount, topology } = base;
  if (edgeCount === undefined || topology === undefined) {
    throw new RangeError("network space did not expose dense topology");
  }
  const network: NetworkSpace = {
    ...base,
    edgeCount,
    topology,
    withLinks: (links) => {
      const next = handle.withLinks(
        Float64Array.from(links, (link) => assertCellId(link.source, "source")),
        Float64Array.from(links, (link) => assertCellId(link.target, "target")),
        Uint16Array.from(links, (link) => link.channel),
        Uint32Array.from(links, (link) => link.delay),
      );

      return wrapNetwork(next);
    },
  };

  return register(network, handle);
}

/** Creates a regular ring network embedded on the 2D unit circle. */
export function createRingNetwork(nodes: number, reach: number): NetworkSpace {
  const handle = engine().EngineSpace.networkRing(
    assertCellId(nodes, "nodes"),
    assertCellId(reach, "reach"),
  );

  return wrapNetwork(handle);
}

/** Creates a Watts-Strogatz small-world network on the 2D unit circle. */
export function createSmallWorldNetwork(
  nodes: number,
  reach: number,
  rewiring: number,
  seed: number,
): NetworkSpace {
  const handle = engine().EngineSpace.networkSmallWorld(
    assertCellId(nodes, "nodes"),
    assertCellId(reach, "reach"),
    rewiring,
    seed,
  );

  return wrapNetwork(handle);
}

/**
 * Creates a small-world network: a ring of nodes each linked to the `reach` nodes either side, then each link to a farther node rewired with probability `rewiring` to a random node that is neither the node nor already linked to it, from a stream seeded `seed`.
 * @param options - Its nodes, reach, rewiring and the seed of its stream.
 * @returns The network.
 * @throws RangeError when the ring cannot hold the links or the rewiring is not from 0 to 1.
 */
export function createSmallWorld(options: Readonly<SmallWorldOptions>): SmallWorld {
  const handle = engine().EngineSpace.smallWorld(
    options.nodes,
    options.reach,
    options.rewiring,
    options.seed >>> 0,
  );

  return register(spaceOf(handle), handle);
}

/** Creates an explicit undirected graph network from edge pairs and optional node coordinates. */
export function createNetworkFromEdges(options: Readonly<NetworkFromEdgesOptions>): NetworkSpace {
  const edges = Float64Array.from(
    options.edges.flatMap(([u, v]) => [assertCellId(u, "source"), assertCellId(v, "target")]),
  );
  const handle = engine().EngineSpace.networkFromEdges(
    assertCellId(options.nodeCount, "nodeCount"),
    edges,
    options.dimensions ?? 2,
    Float64Array.from(options.centres ?? []),
  );

  return wrapNetwork(handle);
}

function wrapTopopolis(handle: Readonly<EngineSpaceHandle>): TopopolisSpace {
  const base = spaceOf(handle);
  const spec = handle.topopolisSpec();
  const topopolis: TopopolisSpace = {
    ...base,
    alongTubeMiles: (segA, segB) =>
      handle.alongTubeMiles(assertCellId(segA, "segA"), assertCellId(segB, "segB")),
    cellId: (coord) =>
      handle.cellId(assertCellId(coord.segment, "segment"), coord.axial, coord.circ, coord.shell),
    centerlineAu: (segmentPos) => toPoint3(handle.centerlineAu(segmentPos), "centerlineAu"),
    decode: (cell) => {
      const decoded = handle.decode(assertCellId(cell, "cell"));
      const [segment, axial, circ, shell] = decoded;
      if (
        decoded.length !== TOPOPOLIS_COORD_LEN ||
        segment === undefined ||
        axial === undefined ||
        circ === undefined ||
        shell === undefined
      ) {
        throw new RangeError("truncated decoded topopolis coordinate");
      }

      return { axial, circ, segment, shell };
    },
    dockSegment: (dockIndex) => handle.dockSegment(dockIndex),
    frameAt: (segmentPos) => toFrame(handle.frameAt(segmentPos)),
    lightDelayTicks: (segA, segB) =>
      handle.topopolisLightDelayTicks(assertCellId(segA, "segA"), assertCellId(segB, "segB")),
    point3dAu: (segmentPos, thetaRad, radialOffsetMiles, radiusExaggeration) =>
      toPoint3(
        handle.point3dAu(segmentPos, thetaRad, radialOffsetMiles, radiusExaggeration),
        "point3dAu",
      ),
    riverQuadrant: (circ) => handle.riverQuadrant(circ),
    segmentStride: handle.segmentStride(),
    spec,
    totalLengthMiles: handle.totalLengthMiles(),
    totalSurfaceSqMiles: handle.totalSurfaceSqMiles(),
  };

  return register(topopolis, handle);
}

/** Creates an implicit O(1)-RAM `(p, q)` torus-knot {@link TopopolisSpace} from a specification. */
export function createTopopolisSpace(spec: Readonly<TopopolisSpec>): TopopolisSpace {
  const payload = {
    axialCells: spec.axialCells,
    braidRadiusAu: spec.braidRadiusAu,
    circumferentialCells: spec.circumferentialCells,
    orbitRadiusAu: spec.orbitRadiusAu,
    radialShells: spec.radialShells,
    ...(spec.secondsPerTick === undefined ? {} : { secondsPerTick: spec.secondsPerTick }),
    segmentLengthMiles: spec.segmentLengthMiles,
    segments: assertCellId(spec.segments, "segments"),
    strands: spec.strands,
    tubeRadiusMiles: spec.tubeRadiusMiles,
    twists: spec.twists,
  };
  const handle = engine().EngineSpace.topopolis(toEngineJson(payload));

  return wrapTopopolis(handle);
}

/** Creates the canonical 1,800,000-segment macro Heaven's River {@link TopopolisSpace}. */
export function createCanonicalMacroTopopolis(secondsPerTick?: number): TopopolisSpace {
  const handle = engine().EngineSpace.canonicalMacroTopopolis(secondsPerTick ?? null);

  return wrapTopopolis(handle);
}

/** Creates a canonical interior Heaven's River {@link TopopolisSpace} across all 1.8M segments. */
export function createCanonicalInteriorTopopolis(
  axialCells: number,
  circumferentialCells: number,
  secondsPerTick?: number,
): TopopolisSpace {
  const handle = engine().EngineSpace.canonicalInteriorTopopolis(
    axialCells,
    circumferentialCells,
    secondsPerTick ?? null,
  );

  return wrapTopopolis(handle);
}

/** Flow direction along the cylinder axis for a river quadrant: `+1` for Arcadia/Paradise, `-1` for Utopia/Nirvana. */
export function riverDirection(quadrant: number): 1 | -1 {
  return quadrant % 2 === 0 ? 1 : -1;
}

/** Creates an {@link OrbitalSystemSpace} with deterministic Keplerian positions and light-speed delays. */
export function createOrbitalSystemSpace(
  options: Readonly<OrbitalSystemOptions>,
): OrbitalSystemSpace {
  const payload = {
    bodies: bodyPayload(options.bodies),
    ...(options.secondsPerTick === undefined ? {} : { secondsPerTick: options.secondsPerTick }),
    starName: options.starName,
  };

  return wrapOrbital(engine().EngineSpace.orbitalSystem(toEngineJson(payload)));
}

/**
 * The bodies of a star system as the engine takes them.
 * @param bodies - The bodies.
 * @returns Their specifications in the engine's field order.
 */
function bodyPayload(bodies: readonly OrbitalBodySpec[]): readonly OrbitalBodySpec[] {
  return bodies.map((body) => ({
    angularVelocityRadPerTick: body.angularVelocityRadPerTick,
    bodyKind: body.bodyKind,
    initialAngleRad: body.initialAngleRad,
    name: body.name,
    semiMajorAu: body.semiMajorAu,
    zAu: body.zAu,
  }));
}

/**
 * Creates the star system of a topopolis ring: the star and planets, then `sectors` sectors along the ring's centreline named `Sector 0` onwards, then a body at each of the ring's docks named `Space Dock 1` onwards, the ring's bodies turning at `spin`.
 * @param options - The star, the planets, the ring and how its sectors are placed.
 * @returns The space.
 * @throws RangeError for no sectors, a non-finite spin or invalid orbital coordinates.
 */
export function createRingSystemSpace(options: Readonly<RingSystemOptions>): OrbitalSystemSpace {
  const payload = {
    planets: bodyPayload(options.planets),
    ...(options.secondsPerTick === undefined ? {} : { secondsPerTick: options.secondsPerTick }),
    sectors: options.sectors,
    spin: options.spin,
    starName: options.starName,
  };

  return wrapOrbital(
    engine().EngineSpace.orbitalAroundRing(toEngineJson(payload), spaceHandle(options.ring)),
  );
}

/**
 * Wraps the engine's star system.
 * @param handle - The engine's space.
 * @returns The space.
 */
function wrapOrbital(handle: Readonly<EngineSpaceHandle>): OrbitalSystemSpace {
  const base = spaceOf(handle);
  const orbital: OrbitalSystemSpace = {
    ...base,
    bodies: handle.orbitalBodies(),
    dockCount: handle.dockCount(),
    dockStart: handle.dockStart(),
    lightDelayTicks: (cellA, cellB, tick) =>
      handle.orbitalLightDelayTicks(
        assertCellId(cellA, "cellA"),
        assertCellId(cellB, "cellB"),
        assertCellId(tick, "tick"),
      ),
    positionAtTick: (cell, tick) =>
      toPoint3(
        handle.positionAtTick(assertCellId(cell, "cell"), assertCellId(tick, "tick")),
        "positionAtTick",
      ),
    sectorCount: handle.sectorCount(),
    sectorStart: handle.sectorStart(),
  };

  return register(orbital, handle);
}

/**
 * Materialises a bounded explicit CSR topology up to `maxCells` cells.
 * @param space - Any space created by this package.
 * @param maxCells - Upper cell limit preventing accidental OOM on implicit megastructure spaces.
 * @returns Compressed sparse row topology.
 */
export function materializeTopology(
  space: Space,
  maxCells: number = DEFAULT_MAX_MATERIALIZE_CELLS,
): Topology {
  const handle = spaceHandle(space);
  const limit = assertCellId(maxCells, "maxCells");
  const joined = handle.materializeTopology(limit);
  const temp = buildTopology(handle.cellCount, 0, joined);

  return buildTopology(handle.cellCount, temp.targets.length, joined);
}

/**
 * The cells within some rings of a cell, by breadth-first search over the space's topology.
 * @param space - A space made by this package.
 * @param cell - The centre.
 * @param rings - How many steps out, a non-negative integer.
 * @returns The cells, the centre first.
 */
export function cellsWithin(space: Space, cell: Cell, rings: number): Cell[] {
  return Array.from(
    spaceHandle(space).cellsWithin(assertCellId(cell, "cell"), assertCellId(rings, "rings")),
  );
}
