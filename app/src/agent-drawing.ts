import { categoricalClassCount, paletteColour } from "@mearman/motes/web";
import type { AgentMarks, StrokeMarks } from "@mearman/motes/web";
import type { AgentLayerSpec, PaletteName } from "@mearman/motes-wasm";

/** The radius of a mark in CSS pixels: the smallest a sized mark is drawn, and the one an unsized mark is drawn at a cell's own scale. */
export const MARK_RADIUS_MIN = 2.5;
/** The largest radius in CSS pixels, however large the cells are drawn. */
export const MARK_RADIUS_MAX = 7;
/** The share of a cell's width a mark of the largest size spans, so marks in neighbouring cells do not merge. */
const CELL_SHARE = 0.45;
/** How much longer than its radius an arrow is from its centre to its tip. */
const ARROW_REACH = 1.8;
/** The half-width of an arrow's base, as a share of its radius. */
const ARROW_BASE = 0.9;
/** The width in CSS pixels of the dark outline of every mark, and of the light halo beneath it. */
const OUTLINE_WIDTH = 1;
const HALO_WIDTH = 3;
const HEX = 16;
const HEX_DIGITS = 6;
const HALF = 0.5;

/** The radii marks are drawn at, in canvas pixels. */
export interface MarkRadii {
  /** The radius of a mark of size 0, or of every mark of an unsized layer. */
  readonly small: number;
  /** The radius of a mark of size 1. */
  readonly large: number;
}

/**
 * The radii of marks on a picture: a mark never spans more than {@link CELL_SHARE} of a cell, and never less than {@link MARK_RADIUS_MIN} CSS pixels however small the cells are, so a mark is visible on a large lattice.
 * @param cellPixels - The width of one cell on the canvas, in canvas pixels.
 * @param pixelRatio - Canvas pixels per CSS pixel.
 * @returns The radii in canvas pixels.
 */
export function markRadii(cellPixels: number, pixelRatio: number): MarkRadii {
  const large = Math.max(
    MARK_RADIUS_MIN * pixelRatio,
    Math.min(MARK_RADIUS_MAX * pixelRatio, cellPixels * CELL_SHARE),
  );
  const small = Math.min(large, Math.max(MARK_RADIUS_MIN * pixelRatio, large * HALF));

  return { large, small };
}

/**
 * The radius of one mark.
 * @param marks - The layer's marks.
 * @param index - The mark.
 * @param radii - The radii on this canvas.
 * @returns The radius in canvas pixels: the small radius for an unsized layer, else interpolated by the mark's size.
 */
export function radiusOf(marks: AgentMarks, index: number, radii: Readonly<MarkRadii>): number {
  if (marks.size.length === 0) {
    return radii.small;
  }
  const size = marks.size[index];
  if (size === undefined) {
    throw new RangeError(`no size for mark ${String(index)}`);
  }

  return radii.small + (radii.large - radii.small) * size;
}

/**
 * The marks of a layer grouped by colour, so each colour is filled once.
 * @param marks - The marks.
 * @returns The indices of the marks of each colour, by `0xRRGGBB`, in order of first appearance.
 */
export function marksByColour(marks: AgentMarks): Map<number, number[]> {
  const groups = new Map<number, number[]>();
  for (const [index, colour] of marks.colour.entries()) {
    const group = groups.get(colour);
    if (group === undefined) {
      groups.set(colour, [index]);
    } else {
      group.push(index);
    }
  }

  return groups;
}

/**
 * A packed colour as CSS text.
 * @param colour - `0xRRGGBB`.
 * @returns `#rrggbb`.
 */
export function cssColour(colour: number): string {
  return `#${colour.toString(HEX).padStart(HEX_DIGITS, "0")}`;
}

/** Where a picture's pixel lands on the canvas. */
export interface CanvasScale {
  /** Canvas pixels per picture pixel, horizontally. */
  readonly x: number;
  /** Canvas pixels per picture pixel, vertically. */
  readonly y: number;
  /** Canvas pixels per CSS pixel. */
  readonly ratio: number;
}

/** One mark as drawn: its centre and radius in canvas pixels and its unit heading, (0, 0) for none. */
export interface Mark {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly dx: number;
  readonly dy: number;
}

/**
 * One mark on the canvas.
 * @param marks - The layer's marks.
 * @param index - The mark.
 * @param scale - Where picture pixels land on the canvas.
 * @param radii - The radii on this canvas.
 * @returns The mark.
 * @throws RangeError when the index is past the marks, a broken invariant of the caller.
 */
export function markAt(
  marks: AgentMarks,
  index: number,
  scale: Readonly<CanvasScale>,
  radii: Readonly<MarkRadii>,
): Mark {
  const x = marks.x[index];
  const y = marks.y[index];
  if (x === undefined || y === undefined) {
    throw new RangeError(`no mark ${String(index)}`);
  }
  // A layer without a heading has empty heading arrays, so its marks are dots, drawn as a mote at rest is.
  const dx = marks.dx.length === 0 ? 0 : marks.dx[index];
  const dy = marks.dy.length === 0 ? 0 : marks.dy[index];
  if (dx === undefined || dy === undefined) {
    throw new RangeError(`no heading for mark ${String(index)}`);
  }

  return {
    dx,
    dy,
    radius: radiusOf(marks, index, radii),
    x: x * scale.x,
    y: y * scale.y,
  };
}

/**
 * Adds one mark's outline to a path: a circle, or for a mark with a heading a triangle pointing along it.
 * @param path - The path.
 * @param mark - The mark.
 */
export function traceMark(path: Readonly<Path2D>, mark: Readonly<Mark>): void {
  const { dx, dy, radius, x, y } = mark;
  if (dx === 0 && dy === 0) {
    path.moveTo(x + radius, y);
    path.arc(x, y, radius, 0, 2 * Math.PI);

    return;
  }
  const tip = radius * ARROW_REACH;
  const base = radius * ARROW_BASE;
  path.moveTo(x + dx * tip, y + dy * tip);
  path.lineTo(x - dx * radius - dy * base, y - dy * radius + dx * base);
  path.lineTo(x - dx * radius + dy * base, y - dy * radius - dx * base);
  path.closePath();
}

/** The marks of one colour, ready to be traced and filled together. */
export interface MarkGroup {
  /** The CSS colour. */
  readonly colour: string;
  /** The marks. */
  readonly marks: readonly Mark[];
}

/**
 * Groups every mark of some agent layers by colour, so a renderer fills each colour once and strokes the outline of all of them once.
 * @param layers - The marks of each drawn layer, in drawing order.
 * @param scale - Where picture pixels land on the canvas.
 * @param radii - The radii on this canvas.
 * @returns One group per colour of each layer, in drawing order.
 */
export function markGroups(
  layers: readonly AgentMarks[],
  scale: Readonly<CanvasScale>,
  radii: Readonly<MarkRadii>,
): MarkGroup[] {
  return layers.flatMap((marks) =>
    Array.from(marksByColour(marks), ([colour, indices]) => ({
      colour: cssColour(colour),
      marks: indices.map((index) => markAt(marks, index, scale, radii)),
    })),
  );
}

/** The context's state and calls the overlay's drawing pass uses, so a pass can be counted against a recording context. */
export type MarkContext = Pick<
  CanvasRenderingContext2D,
  | "fill"
  | "fillStyle"
  | "lineJoin"
  | "lineWidth"
  | "restore"
  | "save"
  | "stroke"
  | "strokeStyle"
  | "translate"
>;

/** A canvas that gives out the context a pass draws with. */
export interface MarkCanvas {
  /**
   * The canvas's 2D context.
   * @param contextId - The kind of context, always `"2d"`.
   * @returns The context, or `null` when the canvas has none.
   */
  readonly getContext: (contextId: "2d") => MarkContext | null;
}

/** Where and in what colours a pass draws. */
export interface MarkStyle {
  /** The halo's colour, from the theme. */
  readonly halo: string;
  /** The outline's colour, from the theme. */
  readonly outline: string;
  /** The picture's left edge on the canvas, in canvas pixels. */
  readonly left: number;
  /** The picture's top edge on the canvas, in canvas pixels. */
  readonly top: number;
  /** Canvas pixels per CSS pixel, which the stroke widths follow. */
  readonly ratio: number;
}

/**
 * Draws grouped marks in one pass: a halo stroke and an outline stroke, each over the path of every mark, and one fill per colour group, so the draw calls are the groups plus two however many marks there are, and each mark costs only the operations that trace it, twice (into its group's path and into the path of every mark).
 * @param canvas - The canvas, which the caller has cleared.
 * @param groups - The marks of each colour.
 * @param style - The picture's position and the theme's colours.
 */
export function drawMarkGroups(
  canvas: MarkCanvas,
  groups: readonly MarkGroup[],
  style: Readonly<MarkStyle>,
): void {
  const context = canvas.getContext("2d");
  if (context === null) {
    return;
  }
  const all = new Path2D();
  const fills = groups.map(({ colour, marks }): readonly [string, Path2D] => {
    const path = new Path2D();
    for (const mark of marks) {
      traceMark(path, mark);
      traceMark(all, mark);
    }

    return [colour, path];
  });
  context.save();
  context.translate(style.left, style.top);
  context.lineJoin = "round";
  context.strokeStyle = style.halo;
  context.lineWidth = HALO_WIDTH * style.ratio;
  context.stroke(all);
  for (const [colour, path] of fills) {
    context.fillStyle = colour;
    context.fill(path);
  }
  context.strokeStyle = style.outline;
  context.lineWidth = OUTLINE_WIDTH * style.ratio;
  context.stroke(all);
  context.restore();
}

/** The context's state and calls the drawing of strokes uses: those of marks, and the cap of a line. */
export type StrokeContext = MarkContext & Pick<CanvasRenderingContext2D, "lineCap">;

/** A canvas that gives out the context strokes are drawn with. */
export interface StrokeCanvas {
  /**
   * The canvas's 2D context.
   * @param contextId - The kind of context, always `"2d"`.
   * @returns The context, or `null` when the canvas has none.
   */
  readonly getContext: (contextId: "2d") => StrokeContext | null;
}

/** The strokes of one colour and width, traced into one path. */
interface StrokeGroup {
  readonly colour: string;
  /** The width in canvas pixels. */
  readonly width: number;
  readonly path: Path2D;
}

/**
 * Groups a drawing's strokes by colour and width on the canvas, so each group is stroked once.
 * @param strokes - The strokes on the picture.
 * @param scale - Where picture pixels land on the canvas.
 * @returns One group per colour and width, in order of first appearance.
 */
export function strokeGroups(strokes: StrokeMarks, scale: Readonly<CanvasScale>): StrokeGroup[] {
  const groups = new Map<string, StrokeGroup>();
  const cell = Math.min(scale.x, scale.y);
  for (const [index, colour] of strokes.colour.entries()) {
    const x0 = strokes.x0[index];
    const y0 = strokes.y0[index];
    const x1 = strokes.x1[index];
    const y1 = strokes.y1[index];
    const width = strokes.width[index];
    if (
      x0 === undefined ||
      y0 === undefined ||
      x1 === undefined ||
      y1 === undefined ||
      width === undefined
    ) {
      throw new RangeError(`no stroke ${String(index)}`);
    }
    // A stroke is at least a CSS pixel wide, so a thin pen on a small picture still shows.
    const drawn = Math.max(scale.ratio, width * cell);
    const key = `${String(colour)} ${String(drawn)}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { colour: cssColour(colour), path: new Path2D(), width: drawn };
      groups.set(key, group);
    }
    group.path.moveTo(x0 * scale.x, y0 * scale.y);
    group.path.lineTo(x1 * scale.x, y1 * scale.y);
  }

  return [...groups.values()];
}

/**
 * Draws a drawing's strokes under the marks: each group of one colour and width gets the halo and the outline marks get, as wider strokes beneath it, so a line in any colour of the palette stands apart from any patch palette in either colour scheme, then its own colour.
 * @param canvas - The canvas, which the caller has cleared.
 * @param strokes - The strokes on the picture.
 * @param scale - Where picture pixels land on the canvas.
 * @param style - The picture's position and the theme's colours.
 */
export function drawStrokes(
  canvas: StrokeCanvas,
  strokes: StrokeMarks,
  scale: Readonly<CanvasScale>,
  style: Readonly<MarkStyle>,
): void {
  const context = canvas.getContext("2d");
  if (context === null) {
    return;
  }
  context.save();
  context.translate(style.left, style.top);
  context.lineJoin = "round";
  context.lineCap = "round";
  for (const { colour, path, width } of strokeGroups(strokes, scale)) {
    context.strokeStyle = style.halo;
    context.lineWidth = width + 2 * HALO_WIDTH * style.ratio;
    context.stroke(path);
    context.strokeStyle = style.outline;
    context.lineWidth = width + 2 * OUTLINE_WIDTH * style.ratio;
    context.stroke(path);
    context.strokeStyle = colour;
    context.lineWidth = width;
    context.stroke(path);
  }
  context.restore();
}

/** The stops a swatch of a continuous palette shows. */
const SWATCH_STOPS = 5;
const BITS_PER_CHANNEL = 8;
const CHANNEL_MASK = 0xff;

function rgbText(rgb: readonly [number, number, number]): string {
  return cssColour((rgb[0] << (BITS_PER_CHANNEL * 2)) | (rgb[1] << BITS_PER_CHANNEL) | rgb[2]);
}

/**
 * The CSS background of a legend swatch for an agent layer: its one colour for a layer of one class, the first two classes side by side for a categorical field, else a gradient across its palette.
 * @param spec - The layer.
 * @returns A CSS `background` value.
 */
export function agentSwatch(spec: AgentLayerSpec): string {
  const classes = categoricalClassCount();
  if (spec.colour.by === "class") {
    return rgbText(paletteColour("categorical", ((spec.colour.class % classes) + HALF) / classes));
  }
  const { palette } = spec.colour;
  if (palette === "categorical") {
    const first = rgbText(paletteColour(palette, HALF / classes));
    const second = rgbText(paletteColour(palette, (1 + HALF) / classes));

    return `linear-gradient(to right, ${first} 50%, ${second} 50%)`;
  }

  return paletteSwatch(palette);
}

/**
 * The CSS background of a legend swatch for a palette: a gradient across it, or its two colours side by side for `binary`.
 * @param palette - The palette.
 * @returns A CSS `background` value.
 */
export function paletteSwatch(palette: PaletteName): string {
  if (palette === "binary") {
    return `linear-gradient(to right, ${rgbText(paletteColour(palette, 0))} 50%, ${rgbText(paletteColour(palette, 1))} 50%)`;
  }
  const stops = Array.from({ length: SWATCH_STOPS }, (_, index) =>
    rgbText(paletteColour(palette, index / (SWATCH_STOPS - 1))),
  );

  return `linear-gradient(to right, ${stops.join(", ")})`;
}

/**
 * The colours a palette gives the least and the greatest values, as CSS colours: the two colours of a layer of two values.
 * @param palette - The palette.
 * @returns The colour of the least value and of the greatest.
 */
export function paletteEnds(palette: PaletteName): readonly [string, string] {
  return [rgbText(paletteColour(palette, 0)), rgbText(paletteColour(palette, 1))];
}

/**
 * The red, green and blue bytes of a packed colour.
 * @param colour - `0xRRGGBB`.
 * @returns The channels.
 */
export function channels(colour: number): readonly [number, number, number] {
  return [
    (colour >> (BITS_PER_CHANNEL * 2)) & CHANNEL_MASK,
    (colour >> BITS_PER_CHANNEL) & CHANNEL_MASK,
    colour & CHANNEL_MASK,
  ];
}
