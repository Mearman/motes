/** The height of the header and of the status bar, and the width of the activity bar, in pixels: wide enough for the longest activity name at the label size, with room for a wider font. */
export const HEADER_HEIGHT = 44;
export const STATUS_HEIGHT = 28;
export const ACTIVITY_WIDTH = 76;
/** The side panel's width in pixels: where it opens, and how narrow and wide it may be dragged. */
export const SIDE_WIDTH = { initial: 288, max: 560, min: 208 } as const;
/** The bottom panel's height in pixels. */
export const BOTTOM_HEIGHT = { initial: 220, max: 640, min: 96 } as const;
/** The least height of the bottom panel with the source docked in it, in pixels: the editor's bar and a workable view of the program. */
export const BOTTOM_SOURCE_HEIGHT = 360;
/** The least width of the source's blocks area for the first statements of a program to show whole at the blocks' starting scale, in pixels: the gallery's programs need from about 420 to 520. */
export const BLOCKS_MIN_PX = 420;
/** The width of the block view's toolbox of categories, in pixels. */
export const TOOLBOX_PX = 112;
/** The least width of a view of the program as blocks: the toolbox and the least blocks area, in pixels. */
export const BLOCKS_VIEW_MIN_PX = TOOLBOX_PX + BLOCKS_MIN_PX;
/** The least width a code view needs, in CSS pixels: 22rem at the browser's default 16px, room for most lines of a model. */
export const CODE_VIEW_MIN_PX = 352;
/** The source pane's padding either side, in pixels. */
const SOURCE_PADDING_PX = 14;
/** The least width a source pane beside the stage is usable at, in pixels: the toolbox, the least blocks area and the pane's padding. */
export const SOURCE_USABLE_PX = TOOLBOX_PX + BLOCKS_MIN_PX + SOURCE_PADDING_PX * 2;
/** The source pane's width in pixels beside the stage that shows the blocks and one code view side by side. */
export const SOURCE_TWO_VIEWS_PX = BLOCKS_VIEW_MIN_PX + CODE_VIEW_MIN_PX + SOURCE_PADDING_PX * 2;
/** The width in pixels a first visit leaves the world's pane before it gives the source the width for two views: the world is the page's subject, so it keeps more than its least width. */
export const STAGE_COMFORT_PX = 640;
/** The source pane's width in pixels beside the stage. */
export const SOURCE_WIDTH = { initial: SOURCE_USABLE_PX, max: 1400, min: 280 } as const;
/** The least width the world's pane keeps beside the source, in pixels, so its run controls and the world stay usable; the source gives way first, down to its own least width. */
export const STAGE_MIN_PX = 400;
/** The least window width in pixels that holds the activity bar, the side panel as it first opens, the stage at its least width and a usable source pane side by side; a first visit to a narrower window docks the source below the stage instead. */
export const THREE_COLUMNS_PX =
  ACTIVITY_WIDTH + SIDE_WIDTH.initial + STAGE_MIN_PX + SOURCE_USABLE_PX;
/** The least window width in pixels at which a first visit docks the source beside the world wide enough for the blocks and a code view, leaving the world its comfortable width. */
export const TWO_VIEWS_PX =
  ACTIVITY_WIDTH + SIDE_WIDTH.initial + STAGE_COMFORT_PX + SOURCE_TWO_VIEWS_PX;
/** The least width of a window that shows the workbench's panes rather than one at a time, in pixels: Mantine's `sm` breakpoint, as the workbench's. */
export const PANES_PX = 768;
/** The share of the main area's height the bottom panel takes when a first visit opens the source below the stage, so the stage keeps the larger part for the world. */
export const SOURCE_BELOW_SHARE = 0.33;
/** The least share of the stage's height the world's drawn side takes when the source is below the stage: the rest is the model's name, its run controls and the stage's padding. */
export const WORLD_STAGE_SHARE = 0.6;
/** The least height of the blocks' workspace, in pixels, for the blocks to be usable: the toolbox's categories and a few statements show without a scrollbar across them. A shorter workspace shows the code instead, with a way to give the blocks the height. */
export const BLOCKS_WORKSPACE_MIN_PX = 240;
