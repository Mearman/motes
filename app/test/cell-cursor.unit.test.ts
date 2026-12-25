import { describe, expect, it } from "vitest";
import { movedCursor } from "../src/model/cell-cursor.ts";

const SLICE = { height: 4, width: 6 };
const STILL = { x: 0, y: 0 };

describe("the keyboard's cursor over a slice", () => {
  it("starts at the middle cell and moves by cells", () => {
    expect(movedCursor(undefined, STILL, SLICE)).toEqual({ x: 3, y: 2 });
    expect(movedCursor({ x: 3, y: 2 }, { x: -1, y: 1 }, SLICE)).toEqual({ x: 2, y: 3 });
  });

  it("stops at the slice's edges, also when the slice has become smaller", () => {
    expect(movedCursor({ x: 3, y: 2 }, { x: 10, y: -10 }, SLICE)).toEqual({ x: 5, y: 0 });
    expect(movedCursor({ x: 9, y: 9 }, STILL, SLICE)).toEqual({ x: 5, y: 3 });
    expect(movedCursor(undefined, STILL, { height: 1, width: 1 })).toEqual(STILL);
  });
});
