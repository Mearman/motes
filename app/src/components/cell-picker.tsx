import { VisuallyHidden } from "@mantine/core";
import { useId, useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactElement, ReactNode, RefObject } from "react";
import { movedCursor } from "../model/cell-cursor.ts";
import { cellUnder } from "../model/picture-shape.ts";
import type { PictureShape } from "../model/picture-shape.ts";
import { placementOf } from "../model/stage-geometry.ts";
import type { Cell, PictureSize } from "../model/stage-geometry.ts";
import { cellCursor, cellPicker, pictureFrame } from "./stage.css.ts";
import { WorldKeys } from "./world-keys.tsx";

/** The scale of a CSS percentage. */
const PERCENT = 100;
/** Half a cell, from its corner to its centre. */
const HALF = 0.5;
/** How many cells an arrow key moves the cursor with Shift held, so a wide world is crossed in few presses. */
const LONG_STEP = 10;

/** The way each arrow key moves the cursor, in cells. */
const ARROWS: Readonly<Record<string, Cell>> = {
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
};

/** The properties of {@link CellPicker}. */
interface CellPickerProps {
  /** The canvas the cells are drawn on, which the pointer reads the picture's place from. */
  readonly cells: RefObject<HTMLCanvasElement | null>;
  /** The picture. */
  readonly children: ReactNode;
  /**
   * Called with the entry of the frame's picture picked.
   * @param entry - The entry.
   */
  readonly onPick: (entry: number) => void;
  /** How the picture draws its cells. */
  readonly shape: PictureShape;
  /** The slice's size in cells. */
  readonly slice: PictureSize;
}

/**
 * The world's picture as a picker of cells: a click picks the cell under it, and from the keyboard, once the picture has the focus, the arrow keys move a cursor from cell to cell and Enter picks the cell under it. A click leaves the focus where it was, so the arrow keys go on stepping the model.
 * @param props - The picture, its shape and what picking a cell does.
 * @returns The picker.
 */
export function CellPicker(props: CellPickerProps): ReactElement {
  const { cells, children, onPick, shape, slice } = props;
  const [chosen, setChosen] = useState<Cell | undefined>();
  const [focused, setFocused] = useState(false);
  const keysId = useId();
  const cursor = movedCursor(chosen, { x: 0, y: 0 }, slice);
  const centre = shape.place({ x: cursor.x + HALF, y: cursor.y + HALF });
  const pick = (cell: Cell): void => {
    setChosen(cell);
    onPick(cell.y * slice.width + cell.x);
  };
  const pickUnder = (event: PointerEvent<HTMLDivElement>): void => {
    const canvas = cells.current;
    if (canvas === null) {
      return;
    }
    const bounds = canvas.getBoundingClientRect();
    const cell = cellUnder(
      { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
      placementOf(canvas, shape),
      shape,
    );
    if (cell !== undefined) {
      pick(cell);
    }
  };
  const move = (event: KeyboardEvent): void => {
    const step = ARROWS[event.key];
    if (step === undefined || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    // The viewer's own arrow keys step the model, so a key the cursor took must not reach them.
    event.preventDefault();
    event.stopPropagation();
    const by = event.shiftKey ? LONG_STEP : 1;
    setChosen(movedCursor(cursor, { x: step.x * by, y: step.y * by }, slice));
  };

  return (
    // An application, so a screen reader passes the arrow keys on to the picker in it.
    <div
      aria-label="World"
      className={pictureFrame}
      onPointerUp={pickUnder}
      role="application"
      style={{
        aspectRatio: `${String(shape.width)} / ${String(shape.height)}`,
        width: `min(100cqw, calc(100cqh * ${String(shape.width / shape.height)}))`,
      }}
    >
      {children}
      {/* The keyboard's way to the cells. It lets the pointer through to the picture, whose cells the pointer picks by where they lie. */}
      <button
        aria-describedby={keysId}
        aria-label="Pick a cell"
        className={cellPicker}
        onBlur={() => {
          setFocused(false);
        }}
        onClick={() => {
          pick(cursor);
        }}
        onFocus={() => {
          setFocused(true);
        }}
        onKeyDown={move}
        type="button"
      />
      {focused ? (
        <>
          <span
            aria-hidden
            className={cellCursor}
            data-testid="cell-cursor"
            style={{
              height: `${String(PERCENT / shape.height)}%`,
              left: `${String((centre.x / shape.width) * PERCENT)}%`,
              top: `${String((centre.y / shape.height) * PERCENT)}%`,
              width: `${String(PERCENT / shape.width)}%`,
            }}
          />
          <VisuallyHidden role="status">
            {`Cursor at column ${String(cursor.x)}, row ${String(cursor.y)}`}
          </VisuallyHidden>
        </>
      ) : undefined}
      <WorldKeys
        at={centre.y / shape.height}
        besideTools={false}
        focused={focused}
        id={keysId}
        text={`The arrow keys move the cursor from cell to cell, with Shift ${String(LONG_STEP)} at a time, and Enter reads out the cell under it.`}
      />
    </div>
  );
}
