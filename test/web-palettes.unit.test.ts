import { describe, expect, it } from "vitest";
import {
  categoricalClassCount,
  colourise,
  colouriseOver,
  extent,
  paletteColour,
} from "../src/web/palettes.ts";
import cases from "./fixtures/web-palette-cases.json" with { type: "json" };
import type { PaletteName } from "@mearman/motes-wasm";
import { budgetFor } from "./support/test-budget.ts";

/** The first and last colour of viridis, the sequential palette, and the other tables, from the fixture. */
const {
  autoValues: AUTO_VALUES,
  extentExpected: EXTENT_EXPECTED,
  viridisEnd: VIRIDIS_END,
  viridisStart: VIRIDIS_START,
} = cases;
const NAMES: readonly PaletteName[] = [
  "binary",
  "categorical",
  "diverging",
  "sequential",
  "terrain",
  "water",
];
const SAMPLES = 50;
/** What sampling a palette at one value costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_SAMPLE = 0.22;
const PIXEL_BYTES = 4;
const COLOUR_BYTES = 3;
const BYTE_MAX = 255;
const JUST_BELOW_HALF = 0.49;
const HALF = 0.5;
const OUT_OF_RANGE_LOW = -5;
const OUT_OF_RANGE_HIGH = 50;
const EXTENT_VALUES = [...cases.extentValues, Number.NaN];

function bytesOf(pixels: Uint8Array, pixel: number, count: number): number[] {
  return Array.from(pixels.subarray(pixel * PIXEL_BYTES, pixel * PIXEL_BYTES + count));
}

describe("a layer drawn over another", () => {
  const water = { palette: "water", range: [0, 1] } as const;
  const terrain = { palette: "terrain", range: "auto" } as const;
  const heights = [0, HALF, 1, 2];

  it("shows the ground where there is none of it, more of itself the more there is, and nothing where it has no value", () => {
    const depths = [0, HALF, 1, Number.NaN];
    const pixels = colouriseOver(depths, water, { ...terrain, values: heights });
    const ground = colourise(heights, terrain.range, terrain.palette);
    const alone = colourise(depths, water.range, water.palette);
    const all = (bytes: Uint8Array, pixel: number): number[] => bytesOf(bytes, pixel, PIXEL_BYTES);
    expect(all(pixels, 0)).toEqual(all(ground, 0));
    expect(all(pixels, 1)).not.toEqual(all(ground, 1));
    expect(all(pixels, 1)).not.toEqual(all(alone, 1));
    expect(all(pixels, 2)).toEqual(all(alone, 2));
    expect(all(pixels, heights.length - 1)).toEqual([0, 0, 0, 0]);
  });
});

describe("palettes", () => {
  it(
    "gives every palette a valid byte triple across [0, 1] and beyond",
    { timeout: budgetFor(NAMES.length * SAMPLES, MS_PER_SAMPLE) },
    () => {
      for (const name of NAMES) {
        for (let step = -1; step <= SAMPLES + 1; step++) {
          const colour = paletteColour(name, step / SAMPLES);
          expect(colour).toHaveLength(COLOUR_BYTES);
          for (const channel of colour) {
            expect(Number.isInteger(channel) && channel >= 0 && channel <= BYTE_MAX).toBe(true);
          }
        }
      }
    },
  );

  it("starts and ends the sequential palette on viridis's ends", () => {
    expect(paletteColour("sequential", 0)).toEqual(VIRIDIS_START);
    expect(paletteColour("sequential", 1)).toEqual(VIRIDIS_END);
  });

  it(
    "makes the sequential palette lighter as the value rises",
    { timeout: budgetFor(SAMPLES, MS_PER_SAMPLE) },
    () => {
      const lightness = (value: number): number =>
        paletteColour("sequential", value).reduce((sum, channel) => sum + channel, 0);
      for (let step = 1; step <= SAMPLES; step++) {
        expect(lightness(step / SAMPLES)).toBeGreaterThan(lightness((step - 1) / SAMPLES) - 1);
      }
    },
  );

  it("splits a binary palette at one half", () => {
    expect(paletteColour("binary", JUST_BELOW_HALF)).not.toEqual(paletteColour("binary", HALF));
    expect(paletteColour("binary", 0)).toEqual(paletteColour("binary", JUST_BELOW_HALF));
  });

  it("gives each categorical class its own colour and cycles after them", () => {
    const classes = categoricalClassCount();
    const classNumbers = Array.from({ length: classes + 1 }, (_, index) => index);
    const pixels = colourise(classNumbers, [0, classes], "categorical");
    const colours = classNumbers.map((index) => bytesOf(pixels, index, COLOUR_BYTES).join(","));
    expect(new Set(colours.slice(0, classes)).size).toBe(classes);
    expect(colours[classes]).toBe(colours[0]);
  });

  it("colourises opaque RGBA pixels and fits an auto range to the extremes", () => {
    const pixels = colourise(AUTO_VALUES, "auto", "sequential");
    expect(pixels).toHaveLength(AUTO_VALUES.length * PIXEL_BYTES);
    expect(bytesOf(pixels, 0, PIXEL_BYTES)).toEqual([...VIRIDIS_START, BYTE_MAX]);
    expect(bytesOf(pixels, AUTO_VALUES.length - 1, PIXEL_BYTES)).toEqual([
      ...VIRIDIS_END,
      BYTE_MAX,
    ]);
    expect(bytesOf(pixels, 1, PIXEL_BYTES).at(-1)).toBe(BYTE_MAX);
  });

  it("clamps values outside a fixed range and survives a constant field", () => {
    const pixels = colourise([OUT_OF_RANGE_LOW, OUT_OF_RANGE_HIGH], [0, 1], "sequential");
    expect(bytesOf(pixels, 0, COLOUR_BYTES)).toEqual(VIRIDIS_START);
    expect(bytesOf(pixels, 1, COLOUR_BYTES)).toEqual(VIRIDIS_END);
    expect(colourise([HALF, HALF], "auto", "water")).toHaveLength(2 * PIXEL_BYTES);
  });

  it("measures the extent of finite values only", () => {
    expect(extent(EXTENT_VALUES)).toEqual(EXTENT_EXPECTED);
    expect(extent([])).toEqual([0, 1]);
  });
});
