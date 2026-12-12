import { colourise, defaultSlice, sliceModel } from "@mearman/motes/web";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { withModelWorld } from "./catalogue.ts";

/** The seed every thumbnail is made with, so a gallery looks the same on every visit. */
const THUMBNAIL_SEED = 1;
/** The most pixels along either side of a thumbnail; a larger picture is sampled down to it. */
export const THUMBNAIL_SIDE = 96;

/** A small picture of a model at tick 0: RGBA bytes of `width` by `height` pixels. */
export interface Thumbnail {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

/**
 * Renders a model's initial state through the same slice and palette code the viewer uses.
 * @param model - The model.
 * @returns The picture of its first layer at its defaults and tick 0, sampled down to at most `THUMBNAIL_SIDE` pixels a side.
 */
export function renderThumbnail(model: ModelDefinition): Thumbnail {
  const layer = model.layers[0];
  if (layer === undefined) {
    throw new RangeError(`${model.id} has no layer to draw`);
  }
  const slice = withModelWorld(model, { seed: THUMBNAIL_SEED, values: {} }, (world) =>
    sliceModel(world, layer, defaultSlice(world)),
  );
  const width = Math.min(slice.width, THUMBNAIL_SIDE);
  const height = Math.min(slice.height, THUMBNAIL_SIDE);
  const sampled = Float64Array.from({ length: width * height }, (_, pixel) => {
    const x = Math.floor(((pixel % width) * slice.width) / width);
    const y = Math.floor((Math.floor(pixel / width) * slice.height) / height);

    return slice.values[y * slice.width + x] ?? Number.NaN;
  });

  return { height, pixels: colourise(sampled, layer.range, layer.palette), width };
}
