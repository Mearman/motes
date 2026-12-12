import stopTables from "./palette-stops.json" with { type: "json" };
import type { PaletteName } from "@mearman/motes-wasm";

/** The colour channels of a pixel: red, green, blue and alpha, each a byte. */
const CHANNELS = 4;
const OPAQUE = 255;
const ALPHA_OFFSET = CHANNELS - 1;
const MIDDLE = 0.5;

/** One colour stop: red, green and blue bytes. */
type Stop = readonly [number, number, number];

function toStop(rgb: readonly number[]): Stop {
  const [red, green, blue] = rgb;
  if (red === undefined || green === undefined || blue === undefined) {
    throw new RangeError("a palette stop needs three channels");
  }

  return [red, green, blue];
}

/**
 * The stops of each palette, from `palette-stops.json`.
 *
 * Sources: `sequential` is matplotlib's viridis (van der Walt and Smith, perceptually uniform and colour-blind safe); `diverging` is ColorBrewer's PuOr 11-class (Brewer, colorbrewer2.org, colour-blind safe); `categorical` is the Okabe-Ito palette (Okabe and Ito, "Color Universal Design", 2002, designed to be distinguishable under every common colour vision deficiency); `water` is ColorBrewer's Blues 9-class; `binary` is a dark and a light that contrast strongly in either colour scheme; `terrain` is a hand-chosen sea, shore, lowland, forest, rock and snow ramp whose lightness rises monotonically except at the shore.
 */
const STOPS: Readonly<Record<PaletteName, readonly Stop[]>> = {
  binary: stopTables.binary.map(toStop),
  categorical: stopTables.categorical.map(toStop),
  diverging: stopTables.diverging.map(toStop),
  sequential: stopTables.sequential.map(toStop),
  terrain: stopTables.terrain.map(toStop),
  water: stopTables.water.map(toStop),
};

function stopsOf(palette: PaletteName): readonly Stop[] {
  return STOPS[palette];
}

function stopAt(stops: readonly Stop[], index: number): Stop {
  const stop = stops[index];
  if (stop === undefined) {
    throw new RangeError(`no stop ${String(index)}`);
  }

  return stop;
}

/**
 * The number of distinct classes a categorical palette distinguishes before it repeats.
 * @returns The class count.
 */
export function categoricalClassCount(): number {
  return STOPS.categorical.length;
}

/**
 * The colour of a normalised value.
 * @param palette - The palette.
 * @param value - A number in [0, 1]; values outside are clamped. A continuous palette interpolates linearly in sRGB between its stops, `binary` is its first colour below one half and its second from one half up, and `categorical` gives each of its colours an equal slice of [0, 1).
 * @returns The red, green and blue bytes.
 */
export function paletteColour(
  palette: PaletteName,
  value: number,
): readonly [number, number, number] {
  const stops = stopsOf(palette);
  const clamped = Math.min(1, Math.max(0, value));
  if (palette === "binary") {
    return stopAt(stops, clamped < MIDDLE ? 0 : 1);
  }
  if (palette === "categorical") {
    return stopAt(stops, Math.min(stops.length - 1, Math.floor(clamped * stops.length)));
  }
  const scaled = clamped * (stops.length - 1);
  const lower = Math.min(stops.length - 2, Math.floor(scaled));
  const fraction = scaled - lower;
  const from = stopAt(stops, lower);
  const to = stopAt(stops, lower + 1);

  return [
    Math.round(from[0] + (to[0] - from[0]) * fraction),
    Math.round(from[1] + (to[1] - from[1]) * fraction),
    Math.round(from[2] + (to[2] - from[2]) * fraction),
  ];
}

/**
 * The smallest and largest value of an array.
 * @param values - The values; non-finite values are ignored.
 * @returns The extremes, or [0, 1] when no value is finite.
 */
export function extent(values: ArrayLike<number>): readonly [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (const value of Array.from(values)) {
    if (Number.isFinite(value)) {
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  }

  return low > high ? [0, 1] : [low, high];
}

/**
 * Turns field values into pixels.
 * @param values - One value per pixel, row by row.
 * @param range - The values that map to the two ends of the palette, or `auto` to fit the extremes of `values`. A categorical palette reads a value as a class number counted from the low end and cycles through its colours.
 * @param palette - The palette.
 * @returns Four bytes per value: red, green, blue and alpha, which is opaque for a finite value and transparent for a non-finite one (a cell with nothing to show, such as one no mote of a free kind is in).
 */
export function colourise(
  values: ArrayLike<number>,
  range: readonly [number, number] | "auto",
  palette: PaletteName,
): Uint8Array {
  const [low, high] = range === "auto" ? extent(values) : range;
  const span = high - low;
  const classes = categoricalClassCount();
  const pixels = new Uint8Array(values.length * CHANNELS);
  for (let index = 0; index < values.length; index++) {
    const value = values[index] ?? Number.NaN;
    if (!Number.isFinite(value)) {
      continue;
    }
    let normalised = span === 0 ? 0 : (value - low) / span;
    if (palette === "categorical") {
      const cycle = ((Math.round(value - low) % classes) + classes) % classes;
      normalised = (cycle + MIDDLE) / classes;
    }
    const [red, green, blue] = paletteColour(palette, normalised);
    const offset = index * CHANNELS;
    pixels[offset] = red;
    pixels[offset + 1] = green;
    pixels[offset + 2] = blue;
    pixels[offset + ALPHA_OFFSET] = OPAQUE;
  }

  return pixels;
}
