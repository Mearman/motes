import { checkDocument, printTypeScript } from "../../src/document/index.ts";
import type { MotesDocument } from "../../src/document/index.ts";
import { HEX_COLUMN_SPACING } from "../../src/web/agents.ts";

/** The visited mote, and a pen statement on it. */
const ME = { k: "me" } as const;
/** The side of the lattices the programs walk, and the walkers' first coordinate along each other axis. */
const SIDE = 6;
const ROW = 2;
/** The palette classes the walkers' pens cycle through. */
const CLASSES = 4;
/** The width of each pen, in cells. */
const WIDTH = 0.25;

/**
 * A coordinate of the visited mote's position.
 * @param axis - The axis.
 * @returns The expression.
 */
function coordinate(axis: number): unknown {
  return { at: { k: "at", mote: ME }, axis, k: "coordinate" };
}

/**
 * A checked document, which the printers take.
 * @param raw - The document's JSON.
 * @returns The document.
 * @throws Error when it is not valid.
 */
function valid(raw: unknown): MotesDocument {
  const result = checkDocument(raw);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.document;
}

/** The side of a bin of the continuous space the walkers of {@link walkingProgram} walk over, which is not one, so the space's coordinates and its bins are different units. */
const BIN = 2;
/** Where the walkers on a continuous space start along the first axis: half a step in, so a step never ends on a bin's edge. */
const HALF_STEP = 0.5;

/**
 * The space the walkers of {@link walkingProgram} walk: a torus lattice, a wrapped continuous space as long along each axis as the lattice, drawn as its bins, or a wrapped hexagonal lattice of as many columns and rows, drawn as its axial grid.
 */
export type WalkedSpace = "lattice" | "bins" | "hex";

/**
 * The space declaration and the kinds and layer that show it, for walkers on a space.
 * @param space - The space.
 * @param axes - Its number of axes.
 * @returns The parts of the document.
 */
function walkedSpace(space: WalkedSpace, axes: number): Record<string, unknown> {
  if (space === "bins") {
    // A continuous space has no anchored kind, so the layer is of a field of the walkers, which a bin shows the mean of.
    return {
      kinds: [{ fields: [{ id: "steps", init: 0, t: "f64" }], id: "walker", patch: false }],
      layers: [
        { field: "steps", kind: "walker", label: "Steps", palette: "sequential", range: [0, 1] },
      ],
      params: [],
      space: { bin: BIN, dimensions: axes, edge: "torus", extent: SIDE, shape: "continuous" },
    };
  }
  if (space === "hex") {
    return {
      kinds: [
        { fields: [{ id: "level", init: 0, t: "f64" }], id: "cell", patch: true },
        { fields: [{ id: "steps", init: 0, t: "f64" }], id: "walker", patch: false },
      ],
      layers: [
        { field: "level", kind: "cell", label: "Level", palette: "sequential", range: [0, 1] },
      ],
      params: [],
      space: { columns: SIDE, edge: "torus", rows: SIDE, shape: "hex" },
    };
  }
  const size = { k: "param", name: "size" };

  return {
    kinds: [
      { fields: [{ id: "level", init: 0, t: "f64" }], id: "cell", patch: true },
      { fields: [{ id: "steps", init: 0, t: "f64" }], id: "walker", patch: false },
    ],
    layers: [
      { field: "level", kind: "cell", label: "Level", palette: "sequential", range: [0, 1] },
    ],
    params: [{ def: SIDE, id: "size", max: SIDE + 2, min: SIDE, t: "int" }],
    space: { edge: "torus", nbr: "moore", sizes: Array.from({ length: axes }, () => size) },
  };
}

/**
 * Where a walker of {@link walkingProgram} starts: the first cell of its row, half a step into a continuous space, or the centre of the first cell of a hexagonal lattice's row, which each row shifts half a cell along the first axis.
 * @param space - The space walked.
 * @param axes - Its number of axes.
 * @param row - The walker's row.
 * @returns The position.
 */
function startOf(space: WalkedSpace, axes: number, row: number): unknown {
  if (space === "hex") {
    return { cell: row * SIDE, k: "centreOf" };
  }
  const first = space === "bins" ? HALF_STEP : 0;

  return {
    coords: [first, row, ...Array.from({ length: axes - 2 }, () => ROW)].slice(0, axes),
    k: "pos",
  };
}

/**
 * A program whose walkers each step along the first axis every tick with their pens down, one walker per row, so they draw a line along every row and cross the seam once in eight ticks: on a lattice a step is one unit and a cell, on the bins of a continuous space one unit and half a bin, and on a hexagonal lattice the square root of three units and the next cell of the row. With one axis every walker walks the one row.
 * @param axes - The number of axes, one or more, and two for a hexagonal lattice.
 * @param space - The space walked.
 * @returns The TypeScript program.
 */
export function walkingProgram(axes: number, space: WalkedSpace): string {
  const step = space === "hex" ? HEX_COLUMN_SPACING : 1;

  return printTypeScript(
    valid({
      agentLayers: [{ colour: { by: "class", class: 1 }, kind: "walker", label: "Walkers" }],
      ...walkedSpace(space, axes),
      metrics: [{ e: { k: "count", kind: "walker" }, id: "walkers" }],
      name: "pens",
      rules: [
        {
          body: [
            { k: "penDown", mote: ME },
            {
              colour: { a: { k: "slot", mote: ME }, b: CLASSES, k: "rem" },
              k: "penColour",
              mote: ME,
            },
            { k: "penWidth", mote: ME, width: WIDTH },
            {
              k: "move",
              to: {
                coords: Array.from({ length: axes }, (_, axis) =>
                  axis === 0
                    ? { a: coordinate(0), b: step, k: "arith", op: "+" }
                    : coordinate(axis),
                ),
                k: "pos",
              },
            },
          ],
          mode: "seq",
          name: "walk",
          on: "walker",
        },
      ],
      setup: {
        body: Array.from({ length: SIDE }, (_, row) => ({
          at: startOf(space, axes, row),
          fields: [],
          k: "spawn",
          kind: "walker",
        })),
        salt: 1,
      },
      v: 1,
    }),
  ).text;
}

/** The segments of the ring {@link ringProgram}'s walkers walk, as many of them in each: the fewest a ring has. */
export const RING_SEGMENTS = 3;
/** The cells around its tube, which the engine takes one or a multiple of four of. */
const RING_AROUND = 8;

/**
 * A program whose walkers step round a ring's tube every tick with their pens down, one walker per row of cells along the ring, so as many of them are in each segment and each crosses the seam around it once in eight ticks.
 * @returns The TypeScript program.
 */
export function ringProgram(): string {
  return printTypeScript(
    valid({
      agentLayers: [{ colour: { by: "class", class: 1 }, kind: "walker", label: "Walkers" }],
      kinds: [
        { fields: [{ id: "level", init: 0, t: "f64" }], id: "cell", patch: true },
        { fields: [{ id: "steps", init: 0, t: "f64" }], id: "walker", patch: false },
      ],
      layers: [
        { field: "level", kind: "cell", label: "Level", palette: "sequential", range: [0, 1] },
      ],
      metrics: [{ e: { k: "count", kind: "walker" }, id: "walkers" }],
      name: "pens",
      params: [],
      rules: [
        {
          body: [
            { k: "penDown", mote: ME },
            {
              k: "move",
              to: {
                coords: [
                  coordinate(0),
                  { a: { a: coordinate(1), b: 1, k: "arith", op: "+" }, b: RING_AROUND, k: "rem" },
                  0,
                ],
                k: "pos",
              },
            },
          ],
          mode: "seq",
          name: "walk",
          on: "walker",
        },
      ],
      setup: {
        body: Array.from({ length: SIDE }, (_, row) => ({
          at: { coords: [row, 0, 0], k: "pos" },
          fields: [],
          k: "spawn",
          kind: "walker",
        })),
        salt: 1,
      },
      space: {
        axial: SIDE / RING_SEGMENTS,
        circ: RING_AROUND,
        segments: RING_SEGMENTS,
        shape: "topopolis",
        shells: 1,
      },
      v: 1,
    }),
  ).text;
}

/** The cells of the network the walkers of {@link neighbourProgram} walk. */
const NODES = SIDE * 2;

/**
 * The space the walkers of {@link neighbourProgram} walk: a geodesic sphere, or a ring network of nodes each linked to its two neighbours, drawn as a strip of its cells.
 */
export type NeighbouredSpace = "sphere" | "network";

/**
 * A program whose walkers step to a neighbouring cell of a space every tick with their pens down.
 * @param space - The space walked.
 * @returns The TypeScript program.
 */
export function neighbourProgram(space: NeighbouredSpace): string {
  return printTypeScript(
    valid({
      agentLayers: [{ colour: { by: "class", class: 1 }, kind: "walker", label: "Walkers" }],
      kinds: [
        { fields: [{ id: "level", init: 0, t: "f64" }], id: "cell", patch: true },
        { fields: [{ id: "steps", init: 0, t: "f64" }], id: "walker", patch: false },
      ],
      layers: [
        { field: "level", kind: "cell", label: "Level", palette: "sequential", range: [0, 1] },
      ],
      metrics: [{ e: { k: "count", kind: "walker" }, id: "walkers" }],
      name: "pens",
      params: space === "sphere" ? [{ def: 2, id: "frequency", max: SIDE, min: 1, t: "int" }] : [],
      rules: [
        {
          body: [
            { k: "penDown", mote: ME },
            {
              k: "move",
              to: { k: "pick", list: { k: "neighbours", of: { k: "cell", mote: ME } } },
            },
          ],
          mode: "seq",
          name: "walk",
          on: "walker",
        },
      ],
      setup: {
        body: Array.from({ length: SIDE }, (_, slot) => ({
          at: { k: "moteAt", kind: "cell", slot },
          fields: [],
          k: "spawn",
          kind: "walker",
        })),
        salt: 1,
      },
      space:
        space === "sphere"
          ? { frequency: { k: "param", name: "frequency" }, shape: "sphere" }
          : { nodes: NODES, reach: 1, rewiring: 0, salt: 1, shape: "smallWorld" },
      v: 1,
    }),
  ).text;
}
