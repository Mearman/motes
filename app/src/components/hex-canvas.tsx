import { useEffect, useMemo, useState } from "react";
import type { ReactElement, RefObject } from "react";
import type { LayerInfo } from "@mearman/motes/web";
import { layerPixels } from "../model/layer-pixels.ts";
import { cellMap, clipOf } from "../model/picture-shape.ts";
import type { PictureShape } from "../model/picture-shape.ts";
import { hexCanvas } from "./stage.css.ts";

/** The least canvas pixels to a CSS pixel: each pixel is one cell's colour, so on a screen of one device pixel to a CSS pixel the browser's scaling down smooths the slanted edges between cells. */
const MIN_DENSITY = 2;

/** The properties of the canvas that draws a hexagonal lattice's field. */
interface HexCanvasProps {
  /** One value per cell, row by row from the top. */
  readonly values: ArrayLike<number>;
  /** The values of the layer beneath, laid out as `values`, for a layer drawn over another. */
  readonly ground?: ArrayLike<number> | undefined;
  /** The lattice's columns, which are the values of a row. */
  readonly columns: number;
  /** How the picture draws its cells. */
  readonly shape: PictureShape;
  /** How the values become colour. */
  readonly layer: LayerInfo;
  /** What the picture shows, for people who cannot see it. */
  readonly label: string;
  /** Whether the field is drawn; when not, the cells' place shows the stage's colour. */
  readonly shown: boolean;
  /** The canvas element, which the agent overlay measures to lie over the picture. */
  readonly ref: RefObject<HTMLCanvasElement | null>;
}

/**
 * Draws a hexagonal lattice's field as its hexagons, cut to the lattice's outline, at the screen's resolution. Which cell each pixel shows is worked out once for each size of the canvas, so a frame costs a look-up a pixel.
 * @param props - The values, the shape, the layer, the description and the canvas's ref.
 * @returns The canvas.
 */
export function HexCanvas(props: HexCanvasProps): ReactElement {
  const { columns, ground, label, layer, ref, shape, shown, values } = props;
  const [size, setSize] = useState({ height: 0, width: 0 });

  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return undefined;
    }
    const measure = (): void => {
      const density = Math.max(MIN_DENSITY, window.devicePixelRatio);
      const [width, height] = [element.clientWidth, element.clientHeight].map((side) =>
        Math.round(side * density),
      );
      if (width !== undefined && height !== undefined) {
        setSize((before) =>
          before.width === width && before.height === height ? before : { height, width },
        );
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, [ref]);

  const cells = useMemo(() => cellMap(shape, columns, size), [columns, shape, size]);
  useEffect(() => {
    const context = ref.current?.getContext("2d");
    if (context === null || context === undefined || cells.length === 0) {
      return;
    }
    if (!shown) {
      context.clearRect(0, 0, size.width, size.height);

      return;
    }
    const colours = new Uint32Array(layerPixels({ ground, layer, values }).buffer);
    const image = new ImageData(size.width, size.height);
    const pixels = new Uint32Array(image.data.buffer);
    for (const [pixel, cell] of cells.entries()) {
      // A pixel no cell is drawn at has no colour, and stays clear.
      const colour = colours[cell];
      if (colour !== undefined) {
        pixels[pixel] = colour;
      }
    }
    context.putImageData(image, 0, 0);
  }, [cells, ground, layer, ref, shown, size, values]);

  return (
    <canvas
      aria-label={label}
      className={hexCanvas}
      height={size.height}
      ref={ref}
      role="img"
      style={{ clipPath: clipOf(shape) }}
      width={size.width}
    />
  );
}
