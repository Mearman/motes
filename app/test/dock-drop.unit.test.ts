import { describe, expect, it } from "vitest";
import { EDGE_MAX_PX, EDGE_SHARE, dropTarget, edgeTargets } from "../src/workbench/dock-drop.ts";
import type { DropGeometry } from "../src/workbench/dock-drop.ts";
import { DOCKS, layoutReducer, resolveLayout, EMPTY } from "../src/workbench/dock-layout.ts";
import type { Env } from "../src/workbench/dock-layout.ts";
import { SOURCE_TWO_VIEWS_PX } from "../src/workbench/sizes.ts";

/** A desktop's main area, right of a side panel and between a header and a status bar. */
const MAIN = { bottom: 872, left: 364, right: 1440, top: 44 };
/** The side panel on the left of the main area. */
const SIDE = { bottom: 872, left: 76, right: 364, top: 44 };
/** The right dock, open in the main area, with its row of tabs along its top. */
const RIGHT = { bottom: 872, left: 880, right: 1440, top: 120 };
const RIGHT_TABS = { bottom: 152, left: 880, right: 1300, top: 120 };
/** A point inside a box, away from its edges. */
const INSIDE_PX = 4;

const OPEN_RIGHT: DropGeometry = {
  docks: [
    { box: SIDE, dock: "left" },
    { box: RIGHT, dock: "right" },
  ],
  main: MAIN,
  strips: [{ box: RIGHT_TABS, dock: "right" }],
};
/** Nothing docked but the main area: the side panel collapsed and the right and bottom docks closed. */
const BARE: DropGeometry = { docks: [], main: MAIN, strips: [] };

const WIDE: Env = {
  firstSourceWidth: SOURCE_TWO_VIEWS_PX,
  modelOpen: true,
  narrowSide: false,
  sourceBelow: false,
  windowHeight: 900,
};

describe("where a dragged panel docks", () => {
  it("reaches every dock by an edge of the main area even while none is open, and the main area in its middle", () => {
    const middle = { x: (MAIN.left + MAIN.right) / 2, y: (MAIN.top + MAIN.bottom) / 2 };
    expect(dropTarget(BARE, MAIN.left + INSIDE_PX, middle.y)?.dock).toBe("left");
    expect(dropTarget(BARE, MAIN.right - INSIDE_PX, middle.y)?.dock).toBe("right");
    expect(dropTarget(BARE, middle.x, MAIN.bottom - INSIDE_PX)?.dock).toBe("bottom");
    expect(dropTarget(BARE, middle.x, middle.y)?.dock).toBe("main");
    const reached = new Set(
      [
        [MAIN.left + INSIDE_PX, middle.y],
        [MAIN.right - INSIDE_PX, middle.y],
        [middle.x, MAIN.bottom - INSIDE_PX],
        [middle.x, middle.y],
      ].map(([x = 0, y = 0]) => dropTarget(BARE, x, y)?.dock),
    );
    const byName = (left: string | undefined, right: string | undefined): number =>
      String(left).localeCompare(String(right));
    expect([...reached].toSorted(byName)).toEqual([...DOCKS].toSorted(byName));
  });

  it("takes a dock's row of tabs first, then the edges, then the docks on screen", () => {
    expect(dropTarget(OPEN_RIGHT, RIGHT_TABS.left + INSIDE_PX, RIGHT_TABS.top + INSIDE_PX)).toEqual(
      {
        box: RIGHT_TABS,
        dock: "right",
      },
    );
    // The open right dock, away from the band along the right edge.
    expect(
      dropTarget(OPEN_RIGHT, RIGHT.left + INSIDE_PX, RIGHT.bottom - EDGE_MAX_PX - INSIDE_PX),
    ).toEqual({
      box: RIGHT,
      dock: "right",
    });
    // The side panel, outside the main area, docks on the left.
    expect(dropTarget(OPEN_RIGHT, SIDE.left + INSIDE_PX, SIDE.top + INSIDE_PX)?.dock).toBe("left");
    // The band along the bottom runs under the open right dock too.
    expect(
      dropTarget(OPEN_RIGHT, RIGHT.left + EDGE_MAX_PX + INSIDE_PX, MAIN.bottom - INSIDE_PX)?.dock,
    ).toBe("bottom");
  });

  it("docks nothing outside the main area and the docks", () => {
    expect(dropTarget(OPEN_RIGHT, MAIN.left + INSIDE_PX, MAIN.top - INSIDE_PX)).toBeUndefined();
    expect(dropTarget(BARE, SIDE.left + INSIDE_PX, SIDE.top + INSIDE_PX)).toBeUndefined();
  });

  it("keeps each band along an edge to its share of the area, and no wider than its most", () => {
    const narrow = { bottom: 400, left: 0, right: 300, top: 0 };
    const [left, right, bottom] = edgeTargets(narrow);
    expect(left?.box.right).toBe(narrow.right * EDGE_SHARE);
    expect(right?.box.left).toBe(narrow.right - narrow.right * EDGE_SHARE);
    expect(bottom?.box.top).toBe(narrow.bottom - narrow.bottom * EDGE_SHARE);
    const [wideLeft] = edgeTargets(MAIN);
    expect(wideLeft?.box.right).toBe(MAIN.left + EDGE_MAX_PX);
  });

  it("moves the dragged panel to the dock dropped on and shows it there, as the move menu does", () => {
    const target = dropTarget(BARE, MAIN.right - INSIDE_PX, MAIN.top + EDGE_MAX_PX);
    if (target === undefined) {
      throw new Error("the right edge is a drop target");
    }
    const layout = resolveLayout(
      layoutReducer(EMPTY, { dock: target.dock, panel: "parameters", type: "place" }),
      WIDE,
    );
    expect(layout.placement.parameters).toBe("right");
    expect(layout.active.right).toBe("parameters");
    expect(layout.shown.has("parameters")).toBe(true);
  });
});
