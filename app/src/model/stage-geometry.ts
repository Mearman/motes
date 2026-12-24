/** A box in CSS pixels: where something lies from an origin, and its size. */
export interface Placement {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** The measurements of a canvas element that fix where its picture is drawn: its content box's size and the width of its border on the left and top. */
export interface CanvasBox {
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly clientLeft: number;
  readonly clientTop: number;
}

/** A picture's size in pixels. */
export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Where a picture is drawn inside a canvas that fits it as `object-fit: contain` does: as large as fits the content box keeping its aspect ratio, and centred.
 * @param box - The canvas's measurements.
 * @param picture - The picture's size in pixels.
 * @returns The drawn rectangle in CSS pixels from the canvas's border-box corner.
 */
export function placementOf(box: CanvasBox, picture: PictureSize): Placement {
  const fit = Math.min(box.clientWidth / picture.width, box.clientHeight / picture.height);
  const width = picture.width * fit;
  const height = picture.height * fit;

  return {
    height,
    left: box.clientLeft + (box.clientWidth - width) / 2,
    top: box.clientTop + (box.clientHeight - height) / 2,
    width,
  };
}

/** A cell of the picture, by column and row from the top left. */
export interface Cell {
  readonly x: number;
  readonly y: number;
}
