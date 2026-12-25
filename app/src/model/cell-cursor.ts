import type { Cell, PictureSize } from "./stage-geometry.ts";

/**
 * Where the keyboard's cursor stands on a slice after a move: the middle cell until one was chosen, and never past the slice's edges, also when the slice has become smaller since.
 * @param cursor - The cell it stood on, or undefined before any was chosen.
 * @param move - How far it moves, in cells.
 * @param slice - The slice's size in cells.
 * @returns The cell it stands on.
 */
export function movedCursor(cursor: Cell | undefined, move: Cell, slice: PictureSize): Cell {
  const from = cursor ?? { x: Math.floor(slice.width / 2), y: Math.floor(slice.height / 2) };

  return {
    x: Math.min(slice.width - 1, Math.max(0, from.x + move.x)),
    y: Math.min(slice.height - 1, Math.max(0, from.y + move.y)),
  };
}
