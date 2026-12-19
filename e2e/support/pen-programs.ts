import { checkDocument, printTypeScript } from "../../src/document/index.ts";
import type { MotesDocument } from "../../src/document/index.ts";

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

/**
 * A program whose walkers each step one cell across a torus of some axes every tick with their pens down, one walker per row, so they draw a line along every row and cross the seam.
 * @param axes - The number of axes, two or more.
 * @returns The TypeScript program.
 */
export function walkingProgram(axes: number): string {
  const size = { k: "param", name: "size" };
  const start = (row: number): number[] => [0, row, ...Array.from({ length: axes - 2 }, () => ROW)];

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
      params: [{ def: SIDE, id: "size", max: SIDE + 2, min: SIDE, t: "int" }],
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
                  axis === 0 ? { a: coordinate(0), b: 1, k: "arith", op: "+" } : coordinate(axis),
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
          at: { coords: start(row), k: "pos" },
          fields: [],
          k: "spawn",
          kind: "walker",
        })),
        salt: 1,
      },
      space: { edge: "torus", nbr: "moore", sizes: Array.from({ length: axes }, () => size) },
      v: 1,
    }),
  ).text;
}

/**
 * A program whose walkers step to a neighbouring cell of a geodesic sphere every tick with their pens down.
 * @returns The TypeScript program.
 */
export function sphereProgram(): string {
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
      params: [{ def: 2, id: "frequency", max: SIDE, min: 1, t: "int" }],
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
      space: { frequency: { k: "param", name: "frequency" }, shape: "sphere" },
      v: 1,
    }),
  ).text;
}
