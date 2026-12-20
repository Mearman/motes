import { Box } from "@mantine/core";
import { useRef, useState } from "react";
import type { PointerEvent, ReactElement } from "react";
import { splitter } from "./splitter.css.ts";
import { sizeAfterKey } from "./splitter-keys.ts";

/** A pane's size in pixels and its limits. */
export interface PaneSize {
  readonly value: number;
  readonly min: number;
  readonly max: number;
}

/** The properties of a separator between two panes. */
export interface SplitterProps {
  /** `vertical` for a separator between panes side by side, `horizontal` for panes one above the other. */
  readonly orientation: "vertical" | "horizontal";
  /** What the separator resizes, as its accessible name. */
  readonly label: string;
  /** The id of the pane whose size it sets. */
  readonly controls: string;
  /** The size of that pane. */
  readonly size: PaneSize;
  /** `1` when moving right or down grows the pane (a pane before the separator), `-1` when it shrinks it (a pane after it). */
  readonly direction: 1 | -1;
  /** Called with the new size, already within the limits. */
  readonly onResize: (size: number) => void;
}

/**
 * A separator between two panes that a pointer drags and the keyboard moves. It is one tab stop with the separator role, announced as the pane's size in pixels between its limits: the arrow keys along it move the line by a step, Page Up and Page Down step the pane further, Home and End go to the limits (`sizeAfterKey`). Being a separator it also keeps the viewer from playing or stepping on those keys, as a field does.
 * @param props - The orientation, the pane it controls, its size and the change handler.
 * @returns The separator.
 */
export function Splitter(props: SplitterProps): ReactElement {
  const { controls, direction, label, onResize, orientation, size } = props;
  const start = useRef<{ readonly pointer: number; readonly size: number } | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  const along = (event: PointerEvent): number =>
    orientation === "vertical" ? event.clientX : event.clientY;

  return (
    <Box
      aria-controls={controls}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemax={size.max}
      aria-valuemin={size.min}
      aria-valuenow={Math.round(size.value)}
      aria-valuetext={`${String(Math.round(size.value))} pixels`}
      className={splitter}
      data-dragging={dragging ? "" : undefined}
      data-orientation={orientation}
      onKeyDown={(event) => {
        const next = sizeAfterKey(event.key, size.value, size, { direction, orientation });
        if (next !== undefined) {
          event.preventDefault();
          onResize(next);
        }
      }}
      onLostPointerCapture={() => {
        start.current = undefined;
        setDragging(false);
      }}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { pointer: along(event), size: size.value };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (start.current !== undefined) {
          const next = start.current.size + (along(event) - start.current.pointer) * direction;
          onResize(Math.min(size.max, Math.max(size.min, next)));
        }
      }}
      onPointerUp={(event) => {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      role="separator"
      tabIndex={0}
    />
  );
}
