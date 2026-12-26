import { describe, expect, it } from "vitest";
import { inView, scrollToHold } from "../src/blocks/hold-in-view.ts";
import type { Sides } from "../src/blocks/hold-in-view.ts";

const VIEW: Sides = { bottom: 400, left: 0, right: 300, top: 0 };

/** The size of a block the view has room for, and one it has no room for on either axis. */
const SMALL = { height: 40, width: 100 } as const;
const LARGE = 900;
/** How far inside an edge of the view a block starts, and how far past one it reaches. */
const INSIDE = 20;
const PAST = 60;
/** How much shorter than the view a block is that only just fits it. */
const SLACK = 4;

/** A block of the small size in the view's top left corner, which each case moves or enlarges. */
const WHOLE = { ...SMALL, left: INSIDE, top: INSIDE } as const;

/**
 * The sides of a block by its corner and size, which are those of a block whole in the view unless given.
 * @param place - What differs from {@link WHOLE}.
 * @returns Its sides.
 */
function block(place: Readonly<Partial<Record<keyof typeof WHOLE, number>>>): Sides {
  const { height, left, top, width } = { ...WHOLE, ...place };

  return { bottom: top + height, left, right: left + width, top };
}

/**
 * The view after the scroll that holds a block.
 * @param held - The block.
 * @returns The view's sides.
 */
function scrolled(held: Sides): Sides {
  const { x, y } = scrollToHold(held, VIEW);

  return {
    bottom: VIEW.bottom + y,
    left: VIEW.left + x,
    right: VIEW.right + x,
    top: VIEW.top + y,
  };
}

describe("a block held in view", () => {
  it.each([
    ["whole in the view", block({})],
    ["wider than the view, from its start", block({ width: LARGE })],
    ["taller than the view, from its start", block({ height: LARGE })],
  ])("is in view when it is %s", (_, place) => {
    expect(inView(place, VIEW)).toBe(true);
  });

  it.each([
    ["past the left", block({ left: -PAST })],
    ["past the right", block({ left: VIEW.right + PAST - SMALL.width })],
    ["past the top", block({ top: INSIDE - SMALL.height })],
    ["past the bottom", block({ top: VIEW.bottom - INSIDE })],
    ["wider than the view, with its start past the left", block({ left: -PAST, width: LARGE })],
    [
      "wider than the view and wholly past the right",
      block({ left: VIEW.right + INSIDE, width: LARGE }),
    ],
  ])(
    "is not in view when it is %s, and the scroll brings it in whole or by its start",
    (_, place) => {
      expect(inView(place, VIEW)).toBe(false);
      const after = scrolled(place);
      expect(inView(place, after)).toBe(true);
      expect(place.left).toBeGreaterThanOrEqual(after.left);
      expect(place.top).toBeGreaterThanOrEqual(after.top);
    },
  );

  it.each([
    ["past the top", -PAST],
    ["past the bottom", PAST],
  ])("comes wholly into view from %s when it only just fits", (_, top) => {
    const place = block({ height: VIEW.bottom - SLACK, top });
    const after = scrolled(place);
    expect(place.top).toBeGreaterThanOrEqual(after.top);
    expect(place.bottom).toBeLessThanOrEqual(after.bottom);
  });

  it("moves the view no further than it must, and not at all for a block that is whole in it", () => {
    expect(scrollToHold(block({}), VIEW)).toEqual({ x: 0, y: 0 });
    const { x, y } = scrollToHold(block({ left: VIEW.right + PAST - SMALL.width }), VIEW);
    expect(y).toBe(0);
    expect(x).toBeGreaterThanOrEqual(PAST);
    expect(x).toBeLessThan(SMALL.width);
  });
});
