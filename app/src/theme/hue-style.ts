/** The number of whole degrees of hue a block definition can name. */
export const HUES = 360;

/**
 * The name of the block style and toolbox category style of a hue, which each of the block editor's themes defines for every hue, so a block names its colour by style and a change of theme recolours it.
 * @param hue - The hue in degrees, as a block definition names it.
 * @returns The style's name.
 */
export function hueStyle(hue: number): string {
  return `motes-hue-${String(Math.round(hue) % HUES)}`;
}

/**
 * The block style of a hat of a hue: the hue's colours with a cap, as Scratch draws the block that starts a script.
 * @param hue - The hue in degrees.
 * @returns The style's name.
 */
export function hatStyle(hue: number): string {
  return `${hueStyle(hue)}-hat`;
}
