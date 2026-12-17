/** How far one arrow key press moves a separator, in pixels. */
export const KEY_STEP = 16;

/** How many arrow key steps one Page Up or Page Down press moves a separator. */
const KEY_STEPS_PER_PAGE = 4;

/** How far one Page Up or Page Down press moves a separator, in pixels. */
export const PAGE_STEP = KEY_STEPS_PER_PAGE * KEY_STEP;

/** How far each key that steps a separator moves its pane, in pixels. Home and End are not here: they go to a limit, which the range input does itself. */
const STEP_OF_KEY: Readonly<Record<string, number>> = {
  ArrowDown: -KEY_STEP,
  ArrowLeft: -KEY_STEP,
  ArrowRight: KEY_STEP,
  ArrowUp: KEY_STEP,
  PageDown: -PAGE_STEP,
  PageUp: PAGE_STEP,
};

/** The least and greatest size a pane may take, in pixels. */
export interface SizeLimits {
  readonly min: number;
  readonly max: number;
}

/**
 * The size a pane takes when a key steps its separator.
 * @param key - The `key` of the keyboard event.
 * @param size - The pane's size now, in pixels, as it is drawn and not rounded to any grid.
 * @param limits - The least and greatest size the pane may take, in pixels.
 * @returns The size one press of the key gives, within the limits, or `undefined` when the key does not step a separator.
 */
export function sizeAfterKey(key: string, size: number, limits: SizeLimits): number | undefined {
  const step = STEP_OF_KEY[key];

  return step === undefined ? undefined : Math.min(limits.max, Math.max(limits.min, size + step));
}
