import { colourise, defaultSlice, sliceModel } from "@mearman/motes/web";
import type { Slice } from "@mearman/motes/web";
import type { ModelDefinition, ModelWorld } from "@mearman/motes-wasm";
import { withModelWorld } from "./catalogue.ts";

/** The seed every thumbnail is made with, so a gallery looks the same on every visit. */
const THUMBNAIL_SEED = 1;
/** The most pixels along either side of a thumbnail; a larger picture is sampled down to it. */
export const THUMBNAIL_SIDE = 96;
/** The ticks a world runs before it is photographed: a model's tick 0 is often one flat field (a plain of water, an empty trail) that says nothing about it, and a few ticks in it shows its own colours where a long run can have died out. */
const WARM_UP_TICKS = 20;
/** Bytes in a pixel: red, green, blue and alpha. */
const PIXEL_BYTES = 4;
/** The offset of the alpha byte in a pixel, after red, green and blue. */
const ALPHA = 3;

/** A small picture of a model: RGBA bytes of `width` by `height` pixels. */
export interface Thumbnail {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

/** One layer of a model. */
type Layer = ModelDefinition["layers"][number];

/** A layer with the picture of it now. */
interface Candidate {
  readonly layer: Layer;
  readonly slice: Slice;
  /** How many colours the picture has: the more, the more of the world it shows. */
  readonly colours: number;
}

/**
 * How many distinct colours a field's values are drawn in.
 * @param layer - The layer, which sets the range and the palette.
 * @param values - The field's values.
 * @returns The count of colours; cells with nothing to show count as one.
 */
function coloursOf(layer: Layer, values: Float64Array): number {
  const pixels = colourise(values, layer.range, layer.palette);
  const seen = new Set<string>();
  for (let offset = 0; offset < pixels.length; offset += PIXEL_BYTES) {
    // The alpha tells a cell with nothing to show from a black one.
    seen.add(
      pixels[offset + ALPHA] === 0 ? "clear" : pixels.subarray(offset, offset + ALPHA).join(),
    );
  }

  return seen.size;
}

/**
 * The layer of a world that shows the most of it: the one drawn in the most colours, the first of equals.
 * @param model - The model.
 * @param world - Its world.
 * @returns The layer and its picture.
 * @throws RangeError when the model has no layer.
 */
function richest(model: ModelDefinition, world: ModelWorld): Candidate {
  const [first, ...rest] = model.layers.map((layer): Candidate => {
    const slice = sliceModel(world, layer, defaultSlice(world.tierView(layer.kind)));

    return { colours: coloursOf(layer, slice.values), layer, slice };
  });
  if (first === undefined) {
    throw new RangeError(`${model.id} has no layer to draw`);
  }

  return rest.reduce((best, next) => (next.colours > best.colours ? next : best), first);
}

/**
 * The column of a source row a thumbnail's column samples.
 * @param column - The thumbnail's column.
 * @param across - The thumbnail's width.
 * @param source - The source's width.
 * @returns The source column.
 */
function sourceColumn(column: number, across: number, source: number): number {
  return Math.floor((column * source) / across);
}

/**
 * A picture of a slice, sampled down to at most `THUMBNAIL_SIDE` pixels a side.
 * @param layer - The layer, for its range and palette.
 * @param slice - The slice.
 * @returns The thumbnail.
 */
function pictureOf(layer: Layer, slice: Slice): Thumbnail {
  const width = Math.min(slice.width, THUMBNAIL_SIDE);
  const height = Math.min(slice.height, THUMBNAIL_SIDE);
  const values = Float64Array.from({ length: width * height }, (_, pixel) => {
    const x = sourceColumn(pixel % width, width, slice.width);
    const y = sourceColumn(Math.floor(pixel / width), height, slice.height);

    return slice.values[y * slice.width + x] ?? Number.NaN;
  });

  return { height, pixels: colourise(values, layer.range, layer.palette), width };
}

/**
 * A world of one dimension over time: one row for each tick from the first, as many as it is wide, so a row of cells is a picture and not a hairline.
 * @param model - The model.
 * @param layer - The layer to draw.
 * @returns The thumbnail, the world's rows from tick 0 down.
 */
function historyOf(model: ModelDefinition, layer: Layer): Thumbnail {
  return withModelWorld(model, { seed: THUMBNAIL_SEED, values: {} }, (world) => {
    const choice = defaultSlice(world.tierView(layer.kind));
    const rows = Array.from({ length: THUMBNAIL_SIDE }, () => {
      const { values } = sliceModel(world, layer, choice);
      world.step();

      return values;
    });
    const source = rows[0]?.length ?? 0;
    const width = Math.min(source, THUMBNAIL_SIDE);
    const values = Float64Array.from({ length: width * rows.length }, (_, pixel) => {
      const row = rows[Math.floor(pixel / width)];

      return row?.[sourceColumn(pixel % width, width, source)] ?? Number.NaN;
    });

    return {
      height: rows.length,
      pixels: colourise(values, layer.range, layer.palette),
      width,
    };
  });
}

/** The thumbnails made so far, by model id: a picture is fixed by the model and the seed, so a gallery shown again reuses it. */
const MADE = new Map<string, Thumbnail>();

/**
 * Photographs a model's world a few ticks in, through the same slice and palette code the viewer uses: the layer that shows the most of it, or, for a world of one dimension, that layer over time.
 * @param model - The model.
 * @returns The picture at the model's defaults, sampled down to at most `THUMBNAIL_SIDE` pixels a side.
 * @throws RangeError when the model has no layer to draw.
 */
export function renderThumbnail(model: ModelDefinition): Thumbnail {
  const made = MADE.get(model.id);
  if (made !== undefined) {
    return made;
  }
  const shown = withModelWorld(model, { seed: THUMBNAIL_SEED, values: {} }, (world) => {
    world.step(WARM_UP_TICKS);

    return richest(model, world);
  });

  const thumbnail =
    shown.slice.height > 1 ? pictureOf(shown.layer, shown.slice) : historyOf(model, shown.layer);
  MADE.set(model.id, thumbnail);

  return thumbnail;
}
