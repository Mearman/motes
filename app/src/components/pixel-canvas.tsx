import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { colourise } from "@mearman/motes/web";
import type { LayerInfo } from "@mearman/motes/web";

/** The properties of the canvas that draws a field. */
interface PixelCanvasProps {
  /** One value per pixel, row by row from the top. */
  readonly values: ArrayLike<number>;
  /** The picture's width in pixels. */
  readonly width: number;
  /** The picture's height in pixels. */
  readonly height: number;
  /** How the values become colour. */
  readonly layer: LayerInfo;
  /** What the picture shows, for people who cannot see it. */
  readonly label: string;
  /** Whether the field is drawn; when not, the canvas keeps its size and shows only its background. */
  readonly shown: boolean;
}

/**
 * Draws a field as a picture, one canvas pixel per cell, scaled up by the browser without smoothing.
 * @param props - The values, size, layer and description.
 * @returns The canvas.
 */
export function PixelCanvas(props: PixelCanvasProps): ReactElement {
  const { height, label, layer, shown, values, width } = props;
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (context === null || context === undefined) {
      return;
    }
    if (!shown) {
      context.clearRect(0, 0, width, height);

      return;
    }
    const pixels = colourise(values, layer.range, layer.palette);
    const image = new ImageData(width, height);
    image.data.set(pixels);
    context.putImageData(image, 0, 0);
  }, [values, width, height, layer, shown]);

  return (
    <canvas
      aria-label={label}
      className="pixel-canvas"
      height={height}
      ref={canvas}
      role="img"
      style={{ aspectRatio: `${String(width)} / ${String(height)}` }}
      width={width}
    />
  );
}
