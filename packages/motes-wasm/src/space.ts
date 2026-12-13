import { engine } from "./engine.ts";
import type { EngineSpaceHandle } from "./engine.ts";

/** A cell of a space: an integer in [0, cellCount). */
export type Cell = number;

/**
 * The shape of a space as a set of cells and a neighbour relation, stored as compressed sparse rows: the edges leaving cell `c` are [rowStart[c], rowStart[c + 1]), the targets of a row are distinct and ascending, and `reverseEdge` maps each edge to the edge between the same two cells in the opposite direction.
 */
export interface Topology {
  /** The number of cells. */
  readonly cellCount: number;
  /** The number of directed edges, the length of `targets`. */
  readonly edgeCount: number;
  /** Length cellCount + 1. */
  readonly rowStart: Readonly<Int32Array>;
  /** Length edgeCount. The cell an edge arrives at. */
  readonly targets: Readonly<Int32Array>;
  /** Length edgeCount. The cell an edge leaves from. */
  readonly sources: Readonly<Int32Array>;
  /** Length edgeCount. The edge from `targets[e]` back to `sources[e]`. */
  readonly reverseEdge: Readonly<Int32Array>;
  /**
   * The neighbours of a cell.
   * @param cell - A cell of this topology.
   * @returns A view of the neighbouring cells in ascending order, aliasing `targets`; it must not be modified.
   */
  neighbours: (cell: Cell) => Readonly<Int32Array>;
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

/** A topology with an embedding: everything a model needs to place, move and look up motes. */
export type Space = Embedding & Topology;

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

/** The engine's space behind each space this module created, so a world can be built in it. */
const handles = new WeakMap<object, EngineSpaceHandle>();

/**
 * The engine's space behind a space.
 * @param space - A space made by `createCubicLattice`, `createHexLattice`, `createGeodesicSphere` or `createSmallWorld`.
 * @returns Its handle.
 * @throws TypeError for any other object: the engine cannot call back into a space written in TypeScript.
 */
export function spaceHandle(space: Space): EngineSpaceHandle {
  const handle = handles.get(space);
  if (handle === undefined) {
    throw new TypeError(
      "a space must come from createCubicLattice, createHexLattice, createGeodesicSphere or createSmallWorld",
    );
  }

  return handle;
}

/** The topology arrays a space holds, in the order `topologyArrays` concatenates them, each preceded by its length. */
interface TopologyArrays {
  readonly rowStart: Int32Array;
  readonly targets: Int32Array;
  readonly sources: Int32Array;
  readonly reverseEdge: Int32Array;
}

/**
 * Splits the engine's concatenated topology arrays.
 * @param joined - The arrays, each preceded by its length.
 * @returns The four arrays.
 */
function splitTopology(joined: Int32Array): TopologyArrays {
  let cursor = 0;
  const take = (): Int32Array => {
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

  return { reverseEdge: take(), rowStart, sources, targets };
}

/**
 * The members every space shares, read once from the engine.
 * @param handle - The engine's space.
 * @returns The topology and embedding.
 */
function spaceOf(handle: Readonly<EngineSpaceHandle>): Space {
  const { reverseEdge, rowStart, sources, targets } = splitTopology(handle.topologyArrays());

  return {
    cellContaining: (point) => handle.cellContaining(Float64Array.from(point)),
    cellCount: handle.cellCount,
    centreOf: (cell) => Array.from(handle.centreOf(cell)),
    dimensions: handle.dimensions,
    edgeCount: handle.edgeCount,
    neighbours: (cell) => {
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
 * Checks that every coordinate is an integer, as the engine's 32-bit coordinates require.
 * @param coordinates - The coordinates.
 * @returns Them as 32-bit integers.
 */
function integers(coordinates: readonly number[]): Int32Array {
  for (const value of coordinates) {
    if (!Number.isInteger(value)) {
      throw new RangeError(`coordinates must be integers, received ${String(value)}`);
    }
  }

  return Int32Array.from(coordinates);
}

/**
 * Creates a cubic lattice. The first axis varies fastest in the cell numbering.
 * @param axes - The axes, at least one, each with a positive integer size.
 * @param neighbourhood - Which cells count as neighbours.
 * @returns The lattice.
 */
export function createCubicLattice(
  axes: readonly Axis[],
  neighbourhood: Neighbourhood,
): CubicLattice {
  const handle = engine().EngineSpace.cubic(
    Uint32Array.from(axes, (axis) => axis.size),
    Uint8Array.from(axes, (axis) => Number(axis.wrap)),
    neighbourhood === "moore",
  );
  const sizes = handle.axisSizes();
  const wraps = handle.axisWraps();
  const lattice: CubicLattice = {
    ...spaceOf(handle),
    axes: Array.from(sizes, (size, index) => ({ size, wrap: wraps[index] === 1 })),
    cellAt: (coordinates) => handle.cellAt(integers(coordinates)),
    coordinatesOf: (cell) => Array.from(handle.coordinatesOf(cell)),
  };

  return register(lattice, handle);
}

/**
 * Creates a hexagonal lattice.
 * @param options - Its columns, rows and which axes wrap.
 * @returns The lattice.
 */
export function createHexLattice(options: HexLatticeOptions): HexLattice {
  const handle = engine().EngineSpace.hex(
    options.columns,
    options.rows,
    options.wrapQ,
    options.wrapR,
  );
  const lattice: HexLattice = {
    ...spaceOf(handle),
    cellAt: (q, r) => handle.cellAt(integers([q, r])),
    coordinatesOf: (cell) => {
      const [q, r] = handle.coordinatesOf(cell);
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
export function createGeodesicSphere(options: GeodesicOptions): GeodesicSphere {
  const handle = engine().EngineSpace.geodesic(options.frequency);
  const sphere: GeodesicSphere = { ...spaceOf(handle), frequency: options.frequency };

  return register(sphere, handle);
}

/**
 * Creates a small-world network: a ring of nodes each linked to the `reach` nodes either side, then each link to a farther node rewired with probability `rewiring` to a random node that is neither the node nor already linked to it, from a stream seeded `seed`.
 * @param options - Its nodes, reach, rewiring and the seed of its stream.
 * @returns The network.
 * @throws RangeError when the ring cannot hold the links or the rewiring is not from 0 to 1.
 */
export function createSmallWorld(options: SmallWorldOptions): SmallWorld {
  const handle = engine().EngineSpace.smallWorld(
    options.nodes,
    options.reach,
    options.rewiring,
    options.seed >>> 0,
  );

  return register(spaceOf(handle), handle);
}

/**
 * The cells within some rings of a cell, by breadth-first search over the space's topology.
 * @param space - A space made by this package.
 * @param cell - The centre.
 * @param rings - How many steps out, a non-negative integer.
 * @returns The cells, the centre first.
 */
export function cellsWithin(space: Space, cell: Cell, rings: number): Cell[] {
  return Array.from(spaceHandle(space).cellsWithin(cell, rings));
}
