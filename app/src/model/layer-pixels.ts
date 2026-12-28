import { colourise, colouriseOver } from "@mearman/motes/web";
import type { LayerInfo } from "@mearman/motes/web";

/** A layer's values and how they are coloured. */
interface LayerPicture {
  readonly layer: Pick<LayerInfo, "ground" | "palette" | "range">;
  readonly values: ArrayLike<number>;
  /** The values of the layer beneath, laid out as `values`. */
  readonly ground?: ArrayLike<number> | undefined;
}

/**
 * The colours a layer is drawn in, over the layer beneath it where it has one.
 * @param picture - The values and the layer.
 * @returns Four bytes per value.
 */
export function layerPixels(picture: LayerPicture): Uint8Array {
  const { ground, layer, values } = picture;

  return ground === undefined || layer.ground === undefined
    ? colourise(values, layer.range, layer.palette)
    : colouriseOver(values, layer, { ...layer.ground, values: ground });
}
