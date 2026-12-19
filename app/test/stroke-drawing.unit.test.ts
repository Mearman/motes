import { afterEach, describe, expect, it, vi } from "vitest";
import { categoricalClassCount, paletteColour } from "@mearman/motes/web";
import type { StrokeMarks } from "@mearman/motes/web";
import { drawStrokes, strokeGroups } from "../src/agent-drawing.ts";
import type { MarkStyle, StrokeContext } from "../src/agent-drawing.ts";
import { MARK_COLOURS } from "../src/theme/palette.ts";

/** WCAG 2.2 SC 1.4.11 Non-text Contrast: the least contrast of a graphical object against what borders it. */
const NON_TEXT_MIN = 3;
const UNIT: MarkStyle = { halo: "#fff", left: 0, outline: "#000", ratio: 1, top: 0 };
const RATIO = 2;
const CELL = 10;
const WIDTH = 0.5;
const THIN = 0.01;
const BYTE = 255;
const PERCENT = 100;
const HALF = 0.5;
const LINEAR_KNEE = 0.03928;
const LINEAR_SLOPE = 12.92;
const GAMMA_OFFSET = 0.055;
const GAMMA_SCALE = 1.055;
const GAMMA = 2.4;
const RED_WEIGHT = 0.2126;
const GREEN_WEIGHT = 0.7152;
const BLUE_WEIGHT = 0.0722;
const FLARE = 0.05;
/** The draws of each group: its halo, its outline and its colour. */
const DRAWS_PER_GROUP = 3;

/** Records the width and colour of each stroke made on it. */
class RecordingContext implements StrokeContext {
  readonly drawn: { readonly style: string; readonly width: number }[] = [];

  fillStyle = "";

  lineCap: CanvasLineCap = "butt";

  lineJoin: CanvasLineJoin = "miter";

  lineWidth = 1;

  strokeStyle = "";

  fill(): void {
    throw new Error("strokes are never filled");
  }

  restore(): void {
    // A state change, not a draw call.
  }

  save(): void {
    // A state change, not a draw call.
  }

  stroke(): void {
    this.drawn.push({ style: this.strokeStyle, width: this.lineWidth });
  }

  translate(): void {
    // A state change, not a draw call.
  }
}

/** A path that keeps nothing, for the tests' Node runtime, which has no `Path2D`. */
class QuietPath {
  moveTo(): void {
    // A path's shape is not what these checks read.
  }

  lineTo(): void {
    // A path's shape is not what these checks read.
  }
}

/**
 * Strokes on a picture, each one cell long.
 * @param pens - The colour and width of each.
 * @returns The strokes.
 */
function strokes(pens: readonly (readonly [number, number])[]): StrokeMarks {
  return {
    colour: Uint32Array.from(pens, ([colour]) => colour),
    total: pens.length,
    width: Float32Array.from(pens, ([, width]) => width),
    x0: Float32Array.from(pens, (_, index) => index),
    x1: Float32Array.from(pens, (_, index) => index + 1),
    y0: new Float32Array(pens.length),
    y1: new Float32Array(pens.length),
    z0: new Float32Array(0),
    z1: new Float32Array(0),
  };
}

function linear(channel: number): number {
  const value = channel / BYTE;

  return value <= LINEAR_KNEE
    ? value / LINEAR_SLOPE
    : ((value + GAMMA_OFFSET) / GAMMA_SCALE) ** GAMMA;
}

type Rgb = readonly [number, number, number];

function luminance([red, green, blue]: Rgb): number {
  return RED_WEIGHT * linear(red) + GREEN_WEIGHT * linear(green) + BLUE_WEIGHT * linear(blue);
}

function contrast(a: Rgb, b: Rgb): number {
  const [one, other] = [luminance(a), luminance(b)];

  return (Math.max(one, other) + FLARE) / (Math.min(one, other) + FLARE);
}

/**
 * An `rgb(r g b / a%)` colour of the theme over white: the lightest the outline can be, since the halo beneath it is at most white.
 * @param css - The colour.
 * @returns Its red, green and blue over white.
 */
function overWhite(css: string): Rgb {
  const match = /^rgb\((?<r>\d+) (?<g>\d+) (?<b>\d+) \/ (?<a>\d+)%\)$/u.exec(css);
  if (match?.groups === undefined) {
    throw new Error(`not an rgb colour with alpha: ${css}`);
  }
  const { a = "", b = "", g = "", r = "" } = match.groups;
  const alpha = Number(a) / PERCENT;

  const blend = (channel: string): number => Number(channel) * alpha + BYTE * (1 - alpha);

  return [blend(r), blend(g), blend(b)];
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("drawing a world's strokes", () => {
  it("strokes each colour and width once under a halo and an outline, at least a CSS pixel wide", () => {
    vi.stubGlobal("Path2D", QuietPath);
    const drawing = strokes([
      [1, WIDTH],
      [1, WIDTH],
      [2, THIN],
    ]);
    const scale = { ratio: RATIO, x: CELL, y: CELL };
    expect(strokeGroups(drawing, scale).map((group) => group.width)).toEqual([WIDTH * CELL, RATIO]);
    const context = new RecordingContext();
    drawStrokes({ getContext: () => context }, drawing, scale, { ...UNIT, ratio: RATIO });
    expect(context.drawn).toHaveLength(2 * DRAWS_PER_GROUP);
    expect(context.drawn.slice(0, DRAWS_PER_GROUP).map((draw) => draw.style)).toEqual([
      "#fff",
      "#000",
      "#000001",
    ]);
    const [halo, outline, line] = context.drawn.map((draw) => draw.width);
    expect(line).toBe(WIDTH * CELL);
    expect(outline).toBeGreaterThan(WIDTH * CELL);
    if (halo === undefined || outline === undefined) {
      throw new Error("a group draws a halo and an outline");
    }
    expect(halo).toBeGreaterThan(outline);
    expect(context.lineCap).toBe("round");
  });

  it("contrasts every colour a pen draws in with the outline around it in both colour schemes", () => {
    const classes = categoricalClassCount();
    for (const scheme of ["light", "dark"] as const) {
      const outline = overWhite(MARK_COLOURS[scheme].outline);
      for (let colour = 0; colour < classes; colour++) {
        const rgb = paletteColour("categorical", (colour + HALF) / classes);
        expect(contrast(rgb, outline), `${scheme} class ${String(colour)}`).toBeGreaterThanOrEqual(
          NON_TEXT_MIN,
        );
      }
    }
  });
});
