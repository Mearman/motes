import { describe, expect, it } from "vitest";
import { KEY_STEP, PAGE_STEP, sizeAfterKey } from "../src/workbench/splitter-keys.ts";
import type { SeparatorGeometry } from "../src/workbench/splitter-keys.ts";

const LIMITS = { max: 800, min: 200 };
/** A size that is not a whole number of steps from the least size, as a pane a first visit draws or a drag leaves can be. */
const OFF_GRID = 561;

/** Every separator of the app by where its pane stands: before the line (the side panel, a view beside another), or after it (the right panel, the bottom panel). */
const GEOMETRIES: readonly SeparatorGeometry[] = [
  { direction: 1, orientation: "vertical" },
  { direction: -1, orientation: "vertical" },
  { direction: 1, orientation: "horizontal" },
  { direction: -1, orientation: "horizontal" },
];

/**
 * How far an arrow key moves the separator's line on the screen, in pixels: positive is right or down.
 * @param key - The arrow key.
 * @returns The line's movement, which is the same for every separator the key moves.
 */
function lineMovement(key: string): number {
  return key === "ArrowRight" || key === "ArrowDown" ? KEY_STEP : -KEY_STEP;
}

describe("the size a key gives a pane", () => {
  for (const geometry of GEOMETRIES) {
    const arrows =
      geometry.orientation === "vertical" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    const across =
      geometry.orientation === "vertical" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
    const name = `a ${geometry.orientation} separator with its pane ${geometry.direction === 1 ? "before" : "after"} the line`;

    it(`moves the line of ${name} the way the arrow points, from a size off the grid of steps from its least size`, () => {
      expect((OFF_GRID - LIMITS.min) % KEY_STEP).not.toBe(0);

      for (const key of arrows) {
        // The pane grows when the line moves away from it, so a pane before the line grows as the line moves right or down.
        expect(sizeAfterKey(key, OFF_GRID, LIMITS, geometry)).toBe(
          OFF_GRID + lineMovement(key) * geometry.direction,
        );
      }
    });

    it(`leaves ${name} alone on the arrows across it`, () => {
      for (const key of across) {
        expect(sizeAfterKey(key, OFF_GRID, LIMITS, geometry)).toBeUndefined();
      }
    });

    it(`grows the pane of ${name} by a page with Page Up and shrinks it with Page Down`, () => {
      expect(sizeAfterKey("PageUp", OFF_GRID, LIMITS, geometry)).toBe(OFF_GRID + PAGE_STEP);
      expect(sizeAfterKey("PageDown", OFF_GRID, LIMITS, geometry)).toBe(OFF_GRID - PAGE_STEP);
    });

    it(`stops the pane of ${name} at the limits`, () => {
      expect(sizeAfterKey("PageUp", LIMITS.max - 1, LIMITS, geometry)).toBe(LIMITS.max);
      expect(sizeAfterKey("PageDown", LIMITS.min + 1, LIMITS, geometry)).toBe(LIMITS.min);
    });

    it(`takes the pane of ${name} to its least size with Home and to its greatest with End`, () => {
      expect(sizeAfterKey("Home", OFF_GRID, LIMITS, geometry)).toBe(LIMITS.min);
      expect(sizeAfterKey("End", OFF_GRID, LIMITS, geometry)).toBe(LIMITS.max);
    });

    it(`leaves a key that does not move ${name} alone`, () => {
      for (const key of ["a", "Tab", "Enter", " "]) {
        expect(sizeAfterKey(key, OFF_GRID, LIMITS, geometry)).toBeUndefined();
      }
    });
  }
});
