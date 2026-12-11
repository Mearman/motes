import { createCubicLattice } from "../core/cubic-lattice.ts";
import { createRng } from "../core/rng.ts";
import { createWorld } from "../core/world.ts";
import { defineModel } from "./define.ts";
import type { Space } from "../core/topology.ts";
import type { World, WorldSpec } from "../core/world-types.ts";
import type { ParameterValue } from "../search/parameter.ts";

const SIZE_MIN = 8;
const SIZE_MAX = 256;
const SIZE_DEFAULT = 48;
const OCCUPATION_DEFAULT = 0.6;
const BASELINE_TICKS = 0;
/** Separates the stream that occupies the cells from the world's own stream, which no initial state may consume. */
const INITIAL_STATE_SALT = 0x5c5c;

/** The statistics of the clusters of occupied cells of a lattice. */
export interface ClusterStatistics {
  /** The number of clusters: maximal sets of occupied cells joined by neighbour links. */
  readonly clusters: number;
  /** The size of the largest cluster as a share of all cells. */
  readonly largestFraction: number;
  /** Whether one cluster touches both the first and the last row. */
  readonly spans: boolean;
}

/**
 * Labels the clusters of occupied cells by breadth-first search over the neighbour relation and measures them.
 * @param space - A two-dimensional space of the occupied cells, the second coordinate being the row.
 * @param isOccupied - Whether a cell is occupied.
 * @param rows - The number of rows of the space.
 * @returns The statistics. A cluster spans when it has a cell in row 0 and one in the last row.
 */
export function clusterStatistics(
  space: Space,
  isOccupied: (cell: number) => boolean,
  rows: number,
): ClusterStatistics {
  const seen = new Uint8Array(space.cellCount);
  const lastRow = rows - 1;
  let clusters = 0;
  let largest = 0;
  let spans = false;
  for (let start = 0; start < space.cellCount; start++) {
    if (seen[start] === 1 || !isOccupied(start)) {
      continue;
    }
    clusters += 1;
    seen[start] = 1;
    const queue = [start];
    let touchesTop = false;
    let touchesBottom = false;
    // The array iterator reads the length live, so cells queued during the loop are visited too.
    for (const cell of queue) {
      const row = space.centreOf(cell)[1] ?? 0;
      touchesTop ||= row === 0;
      touchesBottom ||= row === lastRow;
      for (const neighbour of space.neighbours(cell)) {
        if (seen[neighbour] !== 1 && isOccupied(neighbour)) {
          seen[neighbour] = 1;
          queue.push(neighbour);
        }
      }
    }
    largest = Math.max(largest, queue.length);
    spans ||= touchesTop && touchesBottom;
  }

  return { clusters, largestFraction: largest / space.cellCount, spans };
}

/**
 * The specification of a percolation world: one kind of cell on a lattice with open edges and no systems, since the state never changes after it is built.
 * @param values - A value for every parameter of the model.
 * @param seed - The seed of the world's generator.
 * @returns The world specification.
 */
export function percolationSpec(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): WorldSpec {
  const size = Number(values.size);
  const space = createCubicLattice(
    [
      { size, wrap: false },
      { size, wrap: false },
    ],
    "von-neumann",
  );

  return {
    kinds: [{ anchored: true, fields: { occupied: { initial: 0, type: "u8" } }, name: "cell" }],
    seed,
    space,
    systems: [],
  };
}

function statisticsOf(world: Readonly<World>, space: Space, rows: number): ClusterStatistics {
  return clusterStatistics(space, (cell) => world.read("cell", cell, "occupied") === 1, rows);
}

/**
 * Site percolation on a square lattice with open edges: each cell is occupied independently with a probability, and neighbouring occupied cells (sharing an edge) form clusters. Above a critical probability a cluster spans the lattice from top to bottom.
 */
export const percolation = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const spec = percolationSpec(values, seed);
    const world = createWorld(spec);
    const occupation = Number(values.occupation);
    const size = Number(values.size);
    const scatter = createRng(seed ^ INITIAL_STATE_SALT);
    for (let cell = 0; cell < spec.space.cellCount; cell++) {
      world.write("cell", cell, "occupied", scatter.nextFloat() < occupation ? 1 : 0);
    }

    return {
      layers: [
        { field: "occupied", kind: "cell", label: "Occupied", palette: "binary", range: [0, 1] },
      ],
      metrics: () => {
        const { clusters, largestFraction, spans } = statisticsOf(world, spec.space, size);

        return {
          clusters,
          largestFraction,
          occupiedFraction: world.total("cell", "occupied") / spec.space.cellCount,
          spans: spans ? 1 : 0,
        };
      },
      space: spec.space,
      world,
    };
  },
  category: "lattice",
  defaults: { occupation: OCCUPATION_DEFAULT, size: SIZE_DEFAULT },
  id: "percolation",
  parameters: {
    occupation: { kind: "real", max: 1, min: 0 },
    size: { kind: "integer", max: SIZE_MAX, min: SIZE_MIN },
  },
  summary:
    "Site percolation: cells are occupied at random and neighbouring occupied cells form clusters, which span the lattice from top to bottom above a critical occupation probability.",
  title: "Percolation",
});
