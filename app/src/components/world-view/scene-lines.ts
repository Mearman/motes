import type { StrokeMarks, Vector3 } from "@mearman/motes/web";

/** Lines in one buffer: three floats of position then four colour bytes per vertex, packed as floats and bytes in parallel arrays. */
export interface Lines {
  readonly positions: number[];
  readonly colours: number[];
}

const OPAQUE = 255;
const RED_SHIFT = 16;
const GREEN_SHIFT = 8;

/**
 * A colour's four bytes.
 * @param colour - Its red, green and blue bytes.
 * @param alpha - Its alpha byte.
 * @returns The bytes in order.
 */
export function rgbaBytes(colour: Vector3, alpha: number): number[] {
  return [colour[0], colour[1], colour[2], alpha];
}

/**
 * Adds a line of one colour.
 * @param lines - The lines it joins.
 * @param from - Where it starts in the scene.
 * @param to - Where it ends.
 * @param colour - Its four colour bytes.
 */
export function pushLine(
  lines: Lines,
  from: Vector3,
  to: Vector3,
  colour: readonly number[],
): void {
  lines.positions.push(...from, ...to);
  lines.colours.push(...colour, ...colour);
}

/**
 * Adds a drawing's strokes as opaque lines in their colours.
 * @param lines - The lines they join.
 * @param strokes - The strokes, with a depth for each end.
 * @param sceneAt - Where a point of the frame lands in the scene.
 * @throws RangeError for a stroke without a depth, which a box or a globe always gives.
 */
export function pushStrokeLines(
  lines: Lines,
  strokes: StrokeMarks,
  sceneAt: (x: number, y: number, z: number) => Vector3,
): void {
  const { colour, x0, x1, y0, y1, z0, z1 } = strokes;
  for (const [index, packed] of colour.entries()) {
    const [ax, ay, az, bx, by, bz] = [x0, y0, z0, x1, y1, z1].map((values) => values[index]);
    if (
      ax === undefined ||
      ay === undefined ||
      az === undefined ||
      bx === undefined ||
      by === undefined ||
      bz === undefined
    ) {
      throw new RangeError(`no stroke ${String(index)} in a box or on a globe`);
    }
    const rgb: Vector3 = [
      (packed >> RED_SHIFT) & OPAQUE,
      (packed >> GREEN_SHIFT) & OPAQUE,
      packed & OPAQUE,
    ];
    pushLine(lines, sceneAt(ax, ay, az), sceneAt(bx, by, bz), rgbaBytes(rgb, OPAQUE));
  }
}
