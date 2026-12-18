import { describe, expect, it } from "vitest";
import { KEY_STEP, PAGE_STEP, sizeAfterKey } from "../src/workbench/splitter-keys.ts";

const LIMITS = { max: 800, min: 200 };
/** A size that is not a whole number of steps from the least size, as a pane a first visit draws or a drag leaves can be. */
const OFF_GRID = 561;

describe("the size a key gives a pane", () => {
  it("moves the pane by one step from a size off the grid of steps from its least size", () => {
    expect((OFF_GRID - LIMITS.min) % KEY_STEP).not.toBe(0);

    expect(sizeAfterKey("ArrowRight", OFF_GRID, LIMITS)).toBe(OFF_GRID + KEY_STEP);
    expect(sizeAfterKey("ArrowUp", OFF_GRID, LIMITS)).toBe(OFF_GRID + KEY_STEP);
    expect(sizeAfterKey("ArrowLeft", OFF_GRID, LIMITS)).toBe(OFF_GRID - KEY_STEP);
    expect(sizeAfterKey("ArrowDown", OFF_GRID, LIMITS)).toBe(OFF_GRID - KEY_STEP);
  });

  it("moves the pane by a page with Page Up and Page Down", () => {
    expect(sizeAfterKey("PageUp", OFF_GRID, LIMITS)).toBe(OFF_GRID + PAGE_STEP);
    expect(sizeAfterKey("PageDown", OFF_GRID, LIMITS)).toBe(OFF_GRID - PAGE_STEP);
  });

  it("stops at the limits", () => {
    expect(sizeAfterKey("ArrowRight", LIMITS.max - 1, LIMITS)).toBe(LIMITS.max);
    expect(sizeAfterKey("PageDown", LIMITS.min + 1, LIMITS)).toBe(LIMITS.min);
  });

  it("takes the pane to its least size with Home and to its greatest with End", () => {
    expect(sizeAfterKey("Home", OFF_GRID, LIMITS)).toBe(LIMITS.min);
    expect(sizeAfterKey("End", OFF_GRID, LIMITS)).toBe(LIMITS.max);
  });

  it("leaves a key that does not move a separator alone", () => {
    for (const key of ["a", "Tab", "Enter", " "]) {
      expect(sizeAfterKey(key, OFF_GRID, LIMITS)).toBeUndefined();
    }
  });
});
