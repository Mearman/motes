/** How far one arrow key press moves a separator, in pixels. */
export const KEY_STEP = 16;

/** How many arrow key steps one Page Up or Page Down press moves a separator. */
const KEY_STEPS_PER_PAGE = 4;

/** How far one Page Up or Page Down press moves a separator, in pixels. */
export const PAGE_STEP = KEY_STEPS_PER_PAGE * KEY_STEP;

/** The least and greatest size a pane may take, in pixels. */
export interface SizeLimits {
  readonly min: number;
  readonly max: number;
}

/** Where a separator stands to the pane it sizes, which decides what each key does to that pane. */
export interface SeparatorGeometry {
  /** `vertical` for a separator between panes side by side, `horizontal` for panes one above the other. */
  readonly orientation: "vertical" | "horizontal";
  /** `1` when moving right or down grows the pane (a pane before the separator), `-1` when it shrinks it (a pane after it). */
  readonly direction: 1 | -1;
}

/** How far each arrow key that moves a separator along its axis moves it on the screen, as a multiple of a step: left and up are towards the start of the screen, right and down towards its end. */
const SCREEN_STEP: Readonly<
  Record<SeparatorGeometry["orientation"], Readonly<Record<string, number>>>
> = {
  horizontal: { ArrowDown: 1, ArrowUp: -1 },
  vertical: { ArrowLeft: -1, ArrowRight: 1 },
};

/** How far each key that is not an arrow moves a pane, in pixels, whichever side of its separator the pane is on: Page Up grows it and Page Down shrinks it, as Home and End go to its limits. */
const PAGE_KEY_STEP: Readonly<Record<string, number>> = {
  PageDown: -PAGE_STEP,
  PageUp: PAGE_STEP,
};

/**
 * The size a pane takes when a key moves its separator. An arrow key along the separator's axis moves the line on the screen by a step, in the direction of the arrow, so it grows a pane the line moves away from and shrinks one it moves towards; Page Up and Page Down step the pane by a page, growing and shrinking it; Home and End go to its limits.
 * @param key - The `key` of the keyboard event.
 * @param size - The pane's size now, in pixels, as it is drawn and not rounded to any grid.
 * @param limits - The least and greatest size the pane may take, in pixels.
 * @param geometry - The separator's orientation and which side of it the pane is on.
 * @returns The size one press of the key gives, within the limits, or `undefined` when the key does not move a separator of that orientation.
 */
export function sizeAfterKey(
  key: string,
  size: number,
  limits: SizeLimits,
  geometry: SeparatorGeometry,
): number | undefined {
  if (key === "Home") {
    return limits.min;
  }
  if (key === "End") {
    return limits.max;
  }
  const onScreen = SCREEN_STEP[geometry.orientation][key];
  const step =
    onScreen === undefined ? PAGE_KEY_STEP[key] : onScreen * KEY_STEP * geometry.direction;

  return step === undefined ? undefined : Math.min(limits.max, Math.max(limits.min, size + step));
}
