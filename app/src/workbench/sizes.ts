/** The height of the header and of the status bar, and the width of the activity bar, in pixels: wide enough for the longest activity name at the label size, with room for a wider font. */
export const HEADER_HEIGHT = 44;
export const STATUS_HEIGHT = 28;
/** The side of an icon in the status bar, in pixels. */
export const STATUS_ICON_PX = 14;
/** The least side of a control a pointer presses, in pixels: WCAG 2.2's least target size (SC 2.5.8). */
export const TARGET_MIN_PX = 24;
/** The least side of a control pressed with a finger, in pixels: WCAG 2.2's enhanced target size (2.5.5) and Apple's guidance. */
export const TOUCH_TARGET_PX = 44;
/** The status bar's height on a phone, in pixels: its buttons are pressed with a finger there, so it holds a touch target. */
export const PHONE_STATUS_HEIGHT = TOUCH_TARGET_PX;
/** The room the focus ring of the link past the header takes on each side of it, in pixels: Mantine's ring and its offset. */
const FOCUS_RING_PX = 4;
/** The height the header grows by while the link past it has the focus, in pixels: a touch target and its focus ring. */
export const SKIP_ROW_HEIGHT = TOUCH_TARGET_PX + FOCUS_RING_PX * 2;
export const ACTIVITY_WIDTH = 76;
/** The side panel's width in pixels: where it opens, and how narrow and wide it may be dragged. */
export const SIDE_WIDTH = { initial: 288, max: 560, min: 208 } as const;
/** The bottom panel's height in pixels. */
export const BOTTOM_HEIGHT = { initial: 220, max: 640, min: 96 } as const;
/** The least height the page keeps above the bottom panel, in pixels: the model's name and run controls and a world high enough to read, so a tall panel on a short window gives way before the world is gone. */
export const PAGE_MIN_HEIGHT_PX = 240;
/** The least width of the source's blocks area for the first statements of a program to show whole at the blocks' starting scale, in pixels: the gallery's programs need from about 420 to 520. */
export const BLOCKS_MIN_PX = 420;
/** The width of the phone window the Source view's blocks must fit, in pixels: the common narrow phone's, at which the view shows one pane at a time and the blocks start without their toolbox. */
export const PHONE_PX = 375;
/** The Source view's frame either side of the blocks' workspace on a phone, in pixels: the pane's padding (Mantine's `xs` spacing) and its border. */
const PHONE_SOURCE_FRAME_PX = 11;
/** The width of the blocks' workspace on a {@link PHONE_PX} phone, in pixels: the narrowest a first frame fits, which the blocks' rows break to fit. */
export const PHONE_BLOCKS_PX = PHONE_PX - PHONE_SOURCE_FRAME_PX * 2;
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
/** The source pane's width in pixels beside the stage that shows the blocks and both code views side by side. */
export const SOURCE_THREE_VIEWS_PX = SOURCE_TWO_VIEWS_PX + CODE_VIEW_MIN_PX;
/** The width in pixels a first visit leaves the world's pane before it gives the source the width for two views: the world is the page's subject, so it keeps more than its least width. */
export const STAGE_COMFORT_PX = 640;
/** The source pane's width in pixels beside the stage. */
export const SOURCE_WIDTH = { initial: SOURCE_USABLE_PX, max: 1400, min: 280 } as const;
/** The least width the world's pane keeps beside the source, in pixels, so its run controls and the world stay usable; the source gives way first, down to its own least width. */
export const STAGE_MIN_PX = 400;
/** The least window width in pixels that holds the activity bar, the side panel as it first opens, the stage at its least width and a usable source pane side by side; a first visit to a narrower window opens the side panel at its least width. */
export const THREE_COLUMNS_PX =
  ACTIVITY_WIDTH + SIDE_WIDTH.initial + STAGE_MIN_PX + SOURCE_USABLE_PX;
/** The least window width in pixels that holds the same three columns with the side panel at its least width; a first visit to a narrower window docks the source below the stage. Beside the stage the source has the window's height, where below it a window of a laptop's height leaves it a few lines, so it goes below only where there is no width for it. */
export const SOURCE_BESIDE_PX = ACTIVITY_WIDTH + SIDE_WIDTH.min + STAGE_MIN_PX + SOURCE_USABLE_PX;
/** The least window width in pixels at which a first visit docks the source beside the world wide enough for the blocks and a code view, leaving the world its comfortable width. */
export const TWO_VIEWS_PX =
  ACTIVITY_WIDTH + SIDE_WIDTH.initial + STAGE_COMFORT_PX + SOURCE_TWO_VIEWS_PX;
/** The least window width in pixels at which a first visit docks the source beside the world wide enough for the blocks and both code views, leaving the world its comfortable width. */
export const THREE_VIEWS_PX =
  ACTIVITY_WIDTH + SIDE_WIDTH.initial + STAGE_COMFORT_PX + SOURCE_THREE_VIEWS_PX;
/** The least width of a window that shows the workbench's panes rather than one at a time, in pixels: Mantine's `sm` breakpoint, as the workbench's. */
export const PANES_PX = 768;
/** The share of the main area's height the bottom panel takes when a first visit opens the source below the stage: as much as leaves the world {@link WORLD_STAGE_SHARE} of the stage on a tablet held sideways, whose code then shows a rule of a program at once. */
export const SOURCE_BELOW_SHARE = 0.4;
/** The least share of the stage's height the world's drawn side takes when the source is below the stage: the rest is the model's name, its run controls and the stage's padding. */
export const WORLD_STAGE_SHARE = 0.6;
/** The least height of the blocks' workspace, in pixels, for the blocks to be usable: the toolbox's categories and a few statements show without a scrollbar across them. A shorter workspace shows the code instead, with a way to give the blocks the height. */
export const BLOCKS_WORKSPACE_MIN_PX = 240;
/** The height the blocks view's tools and the view's frame take above and around the workspace, in pixels: a tool button, its padding and the borders. */
const BLOCKS_CHROME_PX = 36;
/** The least height of the area the editor's views are drawn in for the blocks to have {@link BLOCKS_WORKSPACE_MIN_PX}, in pixels. */
export const BLOCKS_PANE_MIN_PX = BLOCKS_WORKSPACE_MIN_PX + BLOCKS_CHROME_PX;
/** The height the Source view of a phone takes above and below the editor's views, in pixels: the source's header, a touch target high, with the space under it, and the panel's padding, and a margin so that a wider font does not take the blocks below their least height. */
const PHONE_SOURCE_CHROME_PX = 104;
/** The least height of a phone's Source view, in pixels, for its blocks to be usable. */
export const PHONE_BLOCKS_SOURCE_PX = BLOCKS_PANE_MIN_PX + PHONE_SOURCE_CHROME_PX;
/** The height the bottom panel takes above the editor's views with the source docked in it, in pixels: the panel's tabs, the source header and the source panel's padding, and a margin so that a late font or a wrapped header does not take the blocks below their least height. */
const BOTTOM_SOURCE_CHROME_PX = 120;
/** The height the bottom panel is given for the source's blocks, in pixels: when the source is docked there and when the panel is enlarged for them, which a first visit leaves to the user so that the world keeps its share of the stage. */
export const BOTTOM_BLOCKS_HEIGHT = BLOCKS_PANE_MIN_PX + BOTTOM_SOURCE_CHROME_PX;
