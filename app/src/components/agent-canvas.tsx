import { useComputedColorScheme } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import type { AgentMarks } from "@mearman/motes/web";
import { MARK_OUTLINE, markGroups, markRadii, traceMark } from "../agent-drawing.ts";
import { CANVAS_PROPERTIES } from "../theme/theme.ts";
import { agentCanvas } from "./stage.css.ts";

/** The properties of the canvas that draws agents over the cells. */
interface AgentCanvasProps {
  /** The picture's width in pixels, as the cell canvas draws it. */
  readonly width: number;
  /** The picture's height in pixels. */
  readonly height: number;
  /** The marks of each drawn agent layer, in drawing order. */
  readonly layers: readonly AgentMarks[];
  /** What the marks show, for people who cannot see them. */
  readonly label: string;
  /** The cell canvas the marks lie over, whose drawn picture they are placed on. */
  readonly cells: RefObject<HTMLCanvasElement | null>;
}

/** Where the picture sits in the overlay, in CSS pixels: the cell canvas's content box, fitted as `object-fit: contain` fits it. */
interface Placement {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The content rectangle of the cell canvas within the overlay, which covers the canvas's border box: the picture is fitted inside the content box keeping its aspect ratio and centred.
 * @param canvas - The cell canvas.
 * @param width - The picture's width in pixels.
 * @param height - The picture's height in pixels.
 * @returns The rectangle in CSS pixels from the overlay's top left corner.
 */
function placementOf(canvas: HTMLCanvasElement, width: number, height: number): Placement {
  const boxWidth = canvas.clientWidth;
  const boxHeight = canvas.clientHeight;
  const fit = Math.min(boxWidth / width, boxHeight / height);
  const shownWidth = width * fit;
  const shownHeight = height * fit;

  return {
    height: shownHeight,
    left: canvas.clientLeft + (boxWidth - shownWidth) / 2,
    top: canvas.clientTop + (boxHeight - shownHeight) / 2,
    width: shownWidth,
  };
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
 * Draws the free motes over the cell canvas in the same positioned frame: one canvas at the device's resolution, redrawn in a single pass whenever the marks, the frame's size or the colour scheme change, with the halo and outline the theme gives the scheme. It ignores the pointer, so the picture below stays the target.
 * @param props - The picture size, the marks, the description and the cell canvas.
 * @returns The canvas.
 */
export function AgentCanvas(props: AgentCanvasProps): ReactElement {
  const { cells, height, label, layers, width } = props;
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
    const place = placementOf(picture, width, height);
    const scale = { ratio, x: (place.width * ratio) / width, y: (place.height * ratio) / height };
    const groups = markGroups(layers, scale, markRadii(Math.min(scale.x, scale.y), ratio));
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
    context.translate(place.left * ratio, place.top * ratio);
    context.lineJoin = "round";
    context.strokeStyle = themeColour(element, CANVAS_PROPERTIES.markHalo);
    context.lineWidth = MARK_OUTLINE.haloWidth * ratio;
    context.stroke(all);
    for (const [colour, path] of fills) {
      context.fillStyle = colour;
      context.fill(path);
    }
    context.strokeStyle = themeColour(element, CANVAS_PROPERTIES.markOutline);
    context.lineWidth = MARK_OUTLINE.outlineWidth * ratio;
    context.stroke(all);
    context.restore();
  }, [cells, height, layers, resized, scheme, width]);

  const drawn = layers.reduce((sum, marks) => sum + marks.x.length, 0);

  return (
    <canvas
      aria-label={label}
      className={agentCanvas}
      data-scheme={scheme}
      data-agent-count={drawn}
      data-testid="agent-canvas"
      ref={canvas}
      role="img"
    />
  );
}
