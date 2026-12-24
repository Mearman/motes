import type { SegmentStrokes, Stroke } from "@mearman/motes-wasm";
import { HEX_COLUMN_SPACING, categoricalColour, hexPixel, placePoint } from "./agents.ts";
import type { AgentProjection, PlacedPoint } from "./agents.ts";

/**
 * The strokes of a world's drawing on a slice, as one typed array per quantity aligned by stroke: what a renderer draws in a single pass, in the order the world drew them.
 *
 * Coordinates are those of {@link AgentMarks}: pixels of the slice's layout on a picture, box coordinates in a box and points of the unit sphere on a globe, where `z0` and `z1` hold the depth; on a picture they are empty.
 */
export interface StrokeMarks {
  /** Where each stroke starts, horizontally. */
  readonly x0: Float32Array;
  /** Where each stroke starts, vertically, growing downwards. */
  readonly y0: Float32Array;
  /** Where each stroke starts in depth, in a box or on a globe; empty on a picture. */
  readonly z0: Float32Array;
  /** Where each stroke ends, horizontally. */
  readonly x1: Float32Array;
  /** Where each stroke ends, vertically. */
  readonly y1: Float32Array;
  /** Where each stroke ends in depth; empty on a picture. */
  readonly z1: Float32Array;
  /** The colour of each stroke as `0xRRGGBB`: its pen's class of the categorical palette. */
  readonly colour: Uint32Array;
  /** The width of each stroke in the units of its coordinates. */
  readonly width: Float32Array;
  /** The number of strokes in the drawing, shown or not. */
  readonly total: number;
}

const HALF = 0.5;
const FULL_TURN = 2 * Math.PI;

/** One shown line of a stroke before it is packed. */
interface Line {
  readonly from: PlacedPoint;
  readonly to: PlacedPoint;
  readonly colour: number;
  readonly width: number;
}

function at(values: readonly number[], index: number): number {
  const value = values[index];
  if (value === undefined) {
    throw new RangeError(`no coordinate ${String(index)} in a point of ${String(values.length)}`);
  }

  return value;
}

function midpoint(stroke: Readonly<Stroke>): number[] {
  return stroke.start.map((value, axis) => (value + at(stroke.end, axis)) * HALF);
}

/**
 * The line of a stroke on a lattice's picture or box, or on those of a continuous space's bins: the slice shows a stroke when it shows the cell holding the stroke's midpoint, and each end lies as far from where the midpoint lands as it lies from the midpoint along each drawn axis, counted in cells (a bin's side of the space for a bin), since a lattice's picture and box are its coordinates shifted by half a cell and those of bins are its coordinates in units of a bin. A stroke is split by the engine where it crosses a seam, so each piece lies on one side of it and is drawn there.
 * @param stroke - The stroke.
 * @param frame - The slice.
 * @param axes - The axes drawn across, down and in depth (`undefined` on a picture or a strip, whose second axis is the strip's middle row).
 * @param scale - The cells of the slice one unit of the space spans: one on a lattice, one over the side of a bin on bins.
 * @returns The ends, or `undefined` for a stroke the slice does not show.
 */
function onLattice(
  stroke: Readonly<Stroke>,
  frame: AgentProjection,
  axes: readonly [number, number | undefined, number | undefined],
  scale: number,
): readonly [PlacedPoint, PlacedPoint] | undefined {
  const middle = midpoint(stroke);
  const centre = placePoint(middle, frame);
  if (centre === undefined) {
    return undefined;
  }
  const [across, down, deep] = axes;
  const end = (point: readonly number[]): PlacedPoint => ({
    x: centre.x + (at(point, across) - at(middle, across)) * scale,
    y: down === undefined ? centre.y : centre.y + (at(point, down) - at(middle, down)) * scale,
    z:
      deep === undefined || centre.z === undefined
        ? undefined
        : centre.z + (at(point, deep) - at(middle, deep)) * scale,
  });

  return [end(stroke.start), end(stroke.end)];
}

/**
 * The lines of a stroke, each with its two ends: one for most strokes, none for a stroke the slice does not show, and two for a stroke across the edge of a sphere's map, drawn once from each side of it so the picture's edge cuts it. On a hexagonal lattice's picture each end lands at its own axial coordinates, so the piece of a stroke that ends on a seam ends on the picture's edge.
 * @param stroke - The stroke.
 * @param frame - The slice.
 * @param scale - The units of the slice one unit of the space spans, from {@link unitsPerSpaceUnit}.
 * @returns The lines' ends.
 */
function linesOf(
  stroke: Readonly<Stroke>,
  frame: AgentProjection,
  scale: number,
): readonly (readonly [PlacedPoint, PlacedPoint])[] {
  const { plane } = frame;
  if (plane.kind === "lattice" || plane.kind === "line" || plane.kind === "volume") {
    const axes: readonly [number, number | undefined, number | undefined] =
      plane.kind === "lattice"
        ? [plane.across, plane.down, undefined]
        : plane.kind === "volume"
          ? plane.axes
          : [0, undefined, undefined];
    const ends = onLattice(stroke, frame, axes, scale);

    return ends === undefined ? [] : [ends];
  }
  if (plane.kind === "hex") {
    // The picture shows every cell, and the engine splits a stroke where it crosses a seam into pieces that lie within the lattice's axial grid, so each end is placed where it is rather than within the cell holding it.
    return [[hexPixel(stroke.start), hexPixel(stroke.end)]];
  }
  const from = placePoint(stroke.start, frame);
  const to = placePoint(stroke.end, frame);
  if (from === undefined || to === undefined) {
    return [];
  }
  const { width } = frame.layout;
  if (plane.kind === "sphere" && Math.abs(to.x - from.x) > width * HALF) {
    const shift = to.x > from.x ? -width : width;

    return [
      [from, { ...to, x: to.x + shift }],
      [{ ...from, x: from.x - shift }, to],
    ];
  }

  return [[from, to]];
}

/**
 * How many of a slice's units one unit of the space spans: a cell's width on a lattice's picture or box, on a strip, on a network's strip and on a globe of the unit sphere, one over the side of a bin on the picture, strip or box of a continuous space's bins, one over the distance between two hexagons side by side on a hexagonal lattice's picture, where they are a pixel apart, and the map's pixels per radian on a sphere's map.
 * @param frame - The slice.
 * @returns The scale.
 */
function unitsPerSpaceUnit(frame: AgentProjection): number {
  const { plane } = frame;
  if (plane.kind === "sphere") {
    return frame.layout.width / FULL_TURN;
  }
  if (plane.kind === "hex") {
    return 1 / HEX_COLUMN_SPACING;
  }
  if (
    (plane.kind === "lattice" || plane.kind === "line" || plane.kind === "volume") &&
    plane.bin !== undefined
  ) {
    return 1 / plane.bin;
  }

  return 1;
}

/**
 * Projects a world's drawing onto a slice, by the rule its motes follow: on a lattice or a continuous space's bins a stroke is shown when the cell holding its midpoint is a cell of the slice, so on three or more axes only strokes within half a cell of the cut appear, and on bins its ends and width are in units of a bin, as a mote's position is; a sphere's map and globe, a strip, a network's strip and a hexagonal lattice's picture show every stroke between cells they show, the last in units of the distance between two hexagons side by side.
 * @param strokes - The drawing, from `ModelWorld.strokes`.
 * @param frame - The slice, from `agentProjection`, `agentVolumeProjection` or `agentGlobeProjection`.
 * @returns The strokes on the slice.
 */
export function projectStrokes(strokes: readonly Stroke[], frame: AgentProjection): StrokeMarks {
  const deep = frame.plane.kind === "volume" || frame.plane.kind === "globe";
  const scale = unitsPerSpaceUnit(frame);
  const lines: Line[] = strokes.flatMap((stroke) =>
    linesOf(stroke, frame, scale).map(([from, to]) => ({
      colour: categoricalColour(stroke.colour),
      from,
      to,
      width: stroke.width * scale,
    })),
  );

  return packed(lines, strokes.length, deep);
}

/**
 * Packs the lines a picture shows.
 * @param lines - The lines, in the order drawn.
 * @param total - The strokes in the drawing, shown or not.
 * @param deep - Whether the picture has a depth, as a box and a globe have.
 * @returns The marks.
 * @throws RangeError when the picture has a depth and a line's end has none.
 */
function packed(lines: readonly Line[], total: number, deep: boolean): StrokeMarks {
  const depth = (point: PlacedPoint): number => {
    if (point.z === undefined) {
      throw new RangeError("a point in a box or on a globe has a depth");
    }

    return point.z;
  };

  return {
    colour: Uint32Array.from(lines, (line) => line.colour),
    total,
    width: Float32Array.from(lines, (line) => line.width),
    x0: Float32Array.from(lines, (line) => line.from.x),
    x1: Float32Array.from(lines, (line) => line.to.x),
    y0: Float32Array.from(lines, (line) => line.from.y),
    y1: Float32Array.from(lines, (line) => line.to.y),
    z0: deep ? Float32Array.from(lines, (line) => depth(line.from)) : new Float32Array(0),
    z1: deep ? Float32Array.from(lines, (line) => depth(line.to)) : new Float32Array(0),
  };
}

/** The cells of a segment's unwrapped picture. */
interface SegmentPicture {
  /** The rows, along the ring. */
  readonly axialCells: number;
  /** The columns, around the tube. */
  readonly circCells: number;
}

/** A stroke along one wrapped axis: where it starts, and how far it goes the shorter way round. */
interface Run {
  readonly from: number;
  readonly by: number;
}

/**
 * The shorter way from one place to another round a wrapped axis.
 * @param from - The first place.
 * @param to - The second.
 * @param around - How long the axis is.
 * @returns The run, forwards when both ways are as long.
 */
function shorterWay(from: number, to: number, around: number): Run {
  const direct = to - from;

  return { by: direct - around * Math.ceil(direct / around - HALF), from };
}

/**
 * The copies of a run a whole number of turns round its axis apart that reach a stretch of the axis.
 * @param run - The run.
 * @param around - How long the axis is.
 * @param stretch - The stretch's length. It starts half a cell before the axis's first centre, where the first cell does.
 * @returns The copies, each measured from the start of the stretch.
 */
function copiesIn(run: Run, around: number, stretch: number): readonly Run[] {
  const start = run.from + HALF;
  const low = Math.min(start, start + run.by);
  const high = Math.max(start, start + run.by);
  const first = Math.ceil(-high / around);
  const last = Math.floor((stretch - low) / around);

  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => ({
    by: run.by,
    from: start + (first + index) * around,
  }));
}

/**
 * The share of a run that lies in a stretch of its axis.
 * @param run - The run, measured from the start of the stretch.
 * @param stretch - The stretch's length.
 * @returns How far along the run it enters the stretch and leaves it, from 0 to 1. The first is past the second for a run that is not in it, and a run that does not move is in it from its start up to its end.
 */
function shareIn(run: Run, stretch: number): readonly [number, number] {
  const { by, from } = run;
  if (by === 0) {
    return from >= 0 && from < stretch ? [0, 1] : [1, 0];
  }
  const ends = [-from / by, (stretch - from) / by];

  return [Math.max(0, Math.min(...ends)), Math.min(1, Math.max(...ends))];
}

/**
 * Projects the drawings a segment of a topopolis shows onto its unwrapped picture, whose columns go round the tube and whose rows go along the ring. The engine keeps a stroke over a seam of a ring as one stroke between the cells on either side, so each is taken the shorter way round and cut at the edges of the picture: a step across the seam round the tube is a line at each side, and a step into the next segment is a line in each. A move from shell to shell alone is a point, as a stroke along an axis a slice holds is.
 * @param drawings - The drawings, from `SpaceView.segmentStrokes`.
 * @param picture - The cells of the picture, along the ring and around it, which the cells of each drawing are stretched over.
 * @returns The strokes on the picture, with every stroke of the drawings in the total.
 */
export function projectSegmentStrokes(
  drawings: readonly SegmentStrokes[],
  picture: SegmentPicture,
): StrokeMarks {
  const lines = drawings.flatMap(
    ({ axialCells, circCells, segment, segments, strokes }): readonly Line[] => {
      const down = picture.axialCells / axialCells;
      const across = picture.circCells / circCells;
      const length = segments * axialCells;

      return strokes.flatMap((stroke) => {
        const along = shorterWay(
          at(stroke.start, 0) - segment * axialCells,
          at(stroke.end, 0) - segment * axialCells,
          length,
        );
        const around = shorterWay(at(stroke.start, 1), at(stroke.end, 1), circCells);

        return copiesIn(along, length, axialCells).flatMap((row) =>
          copiesIn(around, circCells, circCells).flatMap((column): readonly Line[] => {
            const rows = shareIn(row, axialCells);
            const columns = shareIn(column, circCells);
            const enters = Math.max(rows[0], columns[0]);
            const leaves = Math.min(rows[1], columns[1]);
            if (enters >= leaves) {
              return [];
            }
            const end = (share: number): PlacedPoint => ({
              x: (column.from + column.by * share) * across,
              y: (row.from + row.by * share) * down,
              z: undefined,
            });

            return [
              {
                colour: categoricalColour(stroke.colour),
                from: end(enters),
                to: end(leaves),
                // A cell of a drawing in coarser cells than the picture's is stretched, and a line is as wide as the least stretched way.
                width: stroke.width * Math.min(down, across),
              },
            ];
          }),
        );
      });
    },
  );

  return packed(
    lines,
    drawings.reduce((total, { strokes }) => total + strokes.length, 0),
    false,
  );
}
