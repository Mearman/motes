// @vitest-environment jsdom
import * as Blockly from "blockly/core";
import * as English from "blockly/msg/en";
import { describe, expect, it, vi } from "vitest";
import { registerDocumentBlocks } from "../src/blocks/definitions.ts";
import { FIRST_FRAME, frameFirstScreen } from "../src/editor/framing.ts";
import { BLOCKS_THEMES } from "../src/theme/blockly-theme.ts";

// Blockly's core carries no messages; the accessible names of a workspace read them from the locale.
Blockly.setLocale(
  Object.fromEntries(
    Object.entries(English).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, value] as const] : [],
    ),
  ),
);

registerDocumentBlocks();

/** The least scale at which a block's text still reads comfortably. */
const LEAST_READABLE_SCALE = 0.9;
/** The least height of the type in a block, in CSS pixels, at the first frame: below it the type is too small to read comfortably (the earlier least scale of 0.6 drew the blocks' type at 6.6 pixels). */
const LEAST_TEXT_PX = 9.5;
/** The widths of the blocks' view the first frame is tried at, in CSS pixels, from a phone's to a wide monitor's. */
const PHONE_PX = 280;
const LARGE_PHONE_PX = 360;
const SMALL_TABLET_PX = 480;
const TABLET_PX = 640;
const LAPTOP_PX = 800;
const DESKTOP_PX = 1200;
const WIDE_PX = 1920;
const VIEW_WIDTHS_PX = [
  PHONE_PX,
  LARGE_PHONE_PX,
  SMALL_TABLET_PX,
  TABLET_PX,
  LAPTOP_PX,
  DESKTOP_PX,
  WIDE_PX,
] as const;
/** How wide the blocks of the first screen are, in workspace units, in each case: narrower than every view, about as wide as the middle ones and wider than all. */
const NARROW_PROGRAM = 200;
const MIDDLE_PROGRAM = 700;
const WIDE_PROGRAM = 1500;
const WIDEST_PROGRAM = 6000;
const PROGRAM_WIDTHS = [NARROW_PROGRAM, MIDDLE_PROGRAM, WIDE_PROGRAM, WIDEST_PROGRAM] as const;
const VIEW_HEIGHT_PX = 800;
const BLOCK_HEIGHT = 20;
/** Where a block below the first screen starts, in workspace units: a view's height further down than the first screen reaches at the least scale. */
const BELOW_FIRST_SCREEN_TOP = VIEW_HEIGHT_PX / FIRST_FRAME.minScale + VIEW_HEIGHT_PX;

/**
 * The height of the blocks' type in workspace units.
 * @returns The font size of the theme the blocks are drawn in.
 */
function blockTypeSize(): number {
  const size = BLOCKS_THEMES.light.fontStyle.size;
  if (size === undefined) {
    throw new Error("the blocks' theme sets no font size");
  }

  return size;
}

/**
 * A workspace in a page that has no layout, told the size of its view and of the blocks it holds.
 * @param viewWidth - The view's width in pixels.
 * @param programWidth - The width of the blocks of the first screen in workspace units.
 * @param belowWidth - The width of a block that starts below the first screen, in workspace units; none when absent.
 * @returns The workspace.
 */
function workspaceOf(
  viewWidth: number,
  programWidth: number,
  belowWidth?: number,
): Blockly.WorkspaceSvg {
  const host = document.createElement("div");
  document.body.append(host);
  const workspace = Blockly.inject(host, { theme: BLOCKS_THEMES.light });
  const wholeWidth = belowWidth === undefined ? programWidth : Math.max(programWidth, belowWidth);
  vi.spyOn(workspace.getMetricsManager(), "getViewMetrics").mockReturnValue({
    height: VIEW_HEIGHT_PX,
    left: 0,
    top: 0,
    width: viewWidth,
  });
  vi.spyOn(workspace, "getBlocksBoundingBox").mockReturnValue(
    new Blockly.utils.Rect(0, VIEW_HEIGHT_PX, 0, wholeWidth),
  );
  const block = workspace.newBlock("motes_model");
  vi.spyOn(block, "getBoundingRectangleWithoutChildren").mockReturnValue(
    new Blockly.utils.Rect(0, BLOCK_HEIGHT, 0, programWidth),
  );

  if (belowWidth !== undefined) {
    const below = workspace.newBlock("motes_model");
    vi.spyOn(below, "getBoundingRectangleWithoutChildren").mockReturnValue(
      new Blockly.utils.Rect(
        BELOW_FIRST_SCREEN_TOP,
        BELOW_FIRST_SCREEN_TOP + BLOCK_HEIGHT,
        0,
        belowWidth,
      ),
    );
  }

  return workspace;
}

describe("the first frame of the blocks", () => {
  it("does not go below the least readable scale", () => {
    expect(FIRST_FRAME.minScale).toBeGreaterThanOrEqual(LEAST_READABLE_SCALE);
    expect(FIRST_FRAME.maxScale).toBeGreaterThanOrEqual(FIRST_FRAME.minScale);
  });

  it("draws the blocks' type at least the least readable height at the least scale", () => {
    expect(blockTypeSize() * FIRST_FRAME.minScale).toBeGreaterThanOrEqual(LEAST_TEXT_PX);
  });

  describe.each(VIEW_WIDTHS_PX)("in a view %i pixels wide", (viewWidth) => {
    it.each(PROGRAM_WIDTHS)("scales a first screen %i units wide at a readable scale", (width) => {
      const workspace = workspaceOf(viewWidth, width);
      expect(frameFirstScreen(workspace)).toBe(true);
      expect(workspace.getScale()).toBeGreaterThanOrEqual(LEAST_READABLE_SCALE);
      expect(workspace.getScale()).toBeLessThanOrEqual(FIRST_FRAME.maxScale);
      expect(blockTypeSize() * workspace.getScale()).toBeGreaterThanOrEqual(LEAST_TEXT_PX);
    });
  });

  it("fits a first screen narrower than the view at the largest scale, and holds the least scale where it cannot fit", () => {
    const fits = workspaceOf(WIDE_PX, NARROW_PROGRAM);
    frameFirstScreen(fits);
    expect(fits.getScale()).toBe(FIRST_FRAME.maxScale);
    const wide = workspaceOf(PHONE_PX, WIDEST_PROGRAM);
    frameFirstScreen(wide);
    expect(wide.getScale()).toBe(FIRST_FRAME.minScale);
  });

  it("frames the blocks the first screen shows, not a wider block below it", () => {
    // The first screen fits the view at the largest scale, and the block below it is wide enough to bring the whole program down to the least scale.
    const workspace = workspaceOf(DESKTOP_PX, MIDDLE_PROGRAM, WIDEST_PROGRAM);
    frameFirstScreen(workspace);
    const fitted = (DESKTOP_PX - FIRST_FRAME.margin * 2) / MIDDLE_PROGRAM;
    expect(fitted).toBeGreaterThan(FIRST_FRAME.maxScale);
    expect(workspace.getScale()).toBe(FIRST_FRAME.maxScale);
    // Alone, the first screen's blocks are framed at the same scale.
    const alone = workspaceOf(DESKTOP_PX, MIDDLE_PROGRAM);
    frameFirstScreen(alone);
    expect(workspace.getScale()).toBe(alone.getScale());
  });
});
