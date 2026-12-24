import { useComputedColorScheme } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import type { AgentMarks, StrokeMarks } from "@mearman/motes/web";
import { drawMarkGroups, drawStrokes, markGroups, markRadii } from "../agent-drawing.ts";
import { placedMarks, placedStrokes } from "../model/picture-shape.ts";
import type { PictureShape } from "../model/picture-shape.ts";
import { placementOf } from "../model/stage-geometry.ts";
import { CANVAS_PROPERTIES } from "../theme/theme.ts";
import { agentCanvas } from "./stage.css.ts";

/** The properties of the canvas that draws agents over the cells. */
interface AgentCanvasProps {
  /** How the cell canvas draws the slice's cells, and so where the marks and strokes of the slice are drawn. */
  readonly shape: PictureShape;
  /** The marks of each drawn agent layer, in drawing order. */
  readonly layers: readonly AgentMarks[];
  /** The world's drawing, drawn under the marks. */
  readonly strokes: StrokeMarks;
  /** What the marks show, for people who cannot see them. */
  readonly label: string;
  /** The cell canvas the marks lie over, whose drawn picture they are placed on. */
  readonly cells: RefObject<HTMLCanvasElement | null>;
}

/**
 * Reads one of the theme's colours for a canvas, which takes colours as values: the custom property as the element inherits it in the colour scheme drawn.
 * @param element - The canvas.
 * @param property - The custom property's name.
 * @returns The colour.
 */
function themeColour(element: Element, property: string): string {
  return getComputedStyle(element).getPropertyValue(property).trim();
}

/**
 * Draws the world's drawing and then the free motes over the cell canvas in the same positioned frame: one canvas at the device's resolution, redrawn in a single pass whenever the strokes, the marks, the frame's size or the colour scheme change, with the halo and outline the theme gives the scheme. It ignores the pointer, so the picture below stays the target.
 * @param props - The picture's shape, the marks, the description and the cell canvas.
 * @returns The canvas.
 */
export function AgentCanvas(props: AgentCanvasProps): ReactElement {
  const { cells, label, layers, shape, strokes } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [resized, setResized] = useState(0);
  const scheme = useComputedColorScheme("light");

  useEffect(() => {
    const frame = canvas.current?.parentElement;
    if (frame === null || frame === undefined) {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      setResized((count) => count + 1);
    });
    observer.observe(frame);

    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const element = canvas.current;
    const picture = cells.current;
    const context = element?.getContext("2d");
    if (element === null || picture === null || context === null || context === undefined) {
      return;
    }
    const ratio = window.devicePixelRatio;
    element.width = Math.max(1, Math.round(element.clientWidth * ratio));
    element.height = Math.max(1, Math.round(element.clientHeight * ratio));
    context.clearRect(0, 0, element.width, element.height);
    const { height, width } = shape;
    const place = placementOf(picture, shape);
    const scale = { ratio, x: (place.width * ratio) / width, y: (place.height * ratio) / height };
    const style = {
      halo: themeColour(element, CANVAS_PROPERTIES.markHalo),
      left: place.left * ratio,
      outline: themeColour(element, CANVAS_PROPERTIES.markOutline),
      ratio,
      top: place.top * ratio,
    };
    drawStrokes(element, placedStrokes(strokes, shape), scale, style);
    drawMarkGroups(
      element,
      markGroups(
        layers.map((marks) => placedMarks(marks, shape)),
        scale,
        markRadii(Math.min(scale.x, scale.y), ratio),
      ),
      style,
    );
  }, [cells, layers, resized, scheme, shape, strokes]);

  const drawn = layers.reduce((sum, marks) => sum + marks.x.length, 0);

  return (
    <canvas
      aria-label={label}
      className={agentCanvas}
      data-scheme={scheme}
      data-agent-count={drawn}
      data-stroke-count={strokes.x0.length}
      data-testid="agent-canvas"
      ref={canvas}
      role="img"
    />
  );
}
