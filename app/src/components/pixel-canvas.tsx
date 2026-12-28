import { useEffect } from "react";
import type { ReactElement, RefObject } from "react";
import type { LayerInfo } from "@mearman/motes/web";
import { layerPixels } from "../model/layer-pixels.ts";
import { pixelCanvas } from "./stage.css.ts";

/** The properties of the canvas that draws a field. */
interface PixelCanvasProps {
  /** One value per pixel, row by row from the top. */
  readonly values: ArrayLike<number>;
  /** The values of the layer beneath, laid out as `values`, for a layer drawn over another. */
  readonly ground?: ArrayLike<number> | undefined;
  /** The picture's width in pixels. */
  readonly width: number;
  /** The picture's height in pixels. */
  readonly height: number;
  /** How the values become colour. */
  readonly layer: LayerInfo;
  /** What the picture shows, for people who cannot see it. */
  readonly label: string;
  /** Whether the field is drawn; when not, the canvas keeps its size and shows only the stage's colour behind it. */
  readonly shown: boolean;
  /** The canvas element, which the agent overlay measures to lie over the picture. */
  readonly ref: RefObject<HTMLCanvasElement | null>;
}

/**
 * Draws a field as a picture, one canvas pixel per cell, scaled up by the browser without smoothing.
 * @param props - The values, size, layer, description and the canvas's ref.
 * @returns The canvas.
 */
export function PixelCanvas(props: PixelCanvasProps): ReactElement {
  const { ground, height, label, layer, ref, shown, values, width } = props;

  useEffect(() => {
    const context = ref.current?.getContext("2d");
    if (context === null || context === undefined) {
      return;
    }
    if (!shown) {
      context.clearRect(0, 0, width, height);

      return;
    }
    const pixels = layerPixels({ ground, layer, values });
    const image = new ImageData(width, height);
    image.data.set(pixels);
    context.putImageData(image, 0, 0);
  }, [ground, values, width, height, layer, ref, shown]);

  return (
    <canvas
      aria-label={label}
      className={pixelCanvas}
      height={height}
      ref={ref}
      role="img"
      style={{ aspectRatio: `${String(width)} / ${String(height)}` }}
      width={width}
    />
  );
}
