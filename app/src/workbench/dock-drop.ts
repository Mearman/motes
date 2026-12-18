import type { Dock } from "./dock-layout.ts";

/** A box on the page, in CSS pixels from its top left. */
export interface Bounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** A place a panel dragged there docks in, and the box that shows where while it is carried over it. */
export interface DropTarget {
  readonly dock: Dock;
  readonly box: Bounds;
}

/** What the page offers a dragged panel, measured as it is carried. */
export interface DropGeometry {
  /** The main area: a panel dropped along its left, right or bottom edge docks there, and one dropped in its middle docks beside the world. */
  readonly main: Bounds;
  /** Each dock's row of tabs on screen: a panel dropped on one joins that dock's tabs. */
  readonly strips: readonly DropTarget[];
  /** Each dock on screen: a panel dropped anywhere on one docks there. */
  readonly docks: readonly DropTarget[];
}

/** The share of the main area's width or height the band along each of its edges takes, as an editor's drop zones do. */
export const EDGE_SHARE = 0.2;
/** The widest the band along an edge of the main area is, in pixels, so a wide window keeps most of its middle for the main area. */
export const EDGE_MAX_PX = 120;

/**
 * Whether a point lies in a box, its edges included.
 * @param box - The box.
 * @param x - The point's distance from the page's left.
 * @param y - The point's distance from the page's top.
 * @returns Whether it does.
 */
function contains(box: Bounds, x: number, y: number): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

/**
 * The bands along the main area's left, right and bottom edges, and its middle that is left, each with the dock a panel dropped there goes to. The bands along the left and right run the area's whole height, so a corner belongs to the side.
 * @param main - The main area.
 * @returns The bands and the middle, in the order they are tried.
 */
export function edgeTargets(main: Bounds): readonly DropTarget[] {
  const across = Math.min(EDGE_MAX_PX, (main.right - main.left) * EDGE_SHARE);
  const down = Math.min(EDGE_MAX_PX, (main.bottom - main.top) * EDGE_SHARE);

  return [
    { box: { ...main, right: main.left + across }, dock: "left" },
    { box: { ...main, left: main.right - across }, dock: "right" },
    {
      box: {
        ...main,
        left: main.left + across,
        right: main.right - across,
        top: main.bottom - down,
      },
      dock: "bottom",
    },
  ];
}

/**
 * Where a panel dropped at a point docks. A dock's row of tabs is tried first, then the bands along the main area's edges, then the docks on screen, then the middle of the main area: so a dock that is closed, collapsed or empty is still reached by its edge, and a panel dropped on the world joins the main area beside it.
 * @param geometry - What the page offers, measured.
 * @param x - The point's distance from the page's left, in CSS pixels.
 * @param y - The point's distance from the page's top, in CSS pixels.
 * @returns The target, or undefined where no panel docks (the header, the status bar, the activity bar).
 */
export function dropTarget(geometry: DropGeometry, x: number, y: number): DropTarget | undefined {
  const middle: DropTarget = { box: geometry.main, dock: "main" };
  const targets = [...geometry.strips, ...edgeTargets(geometry.main), ...geometry.docks, middle];

  return targets.find((target) => contains(target.box, x, y));
}
