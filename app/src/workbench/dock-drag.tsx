import { Box, Portal } from "@mantine/core";
import { useSyncExternalStore } from "react";
import type { PointerEvent, ReactElement } from "react";
import { DOCKS } from "./dock-layout.ts";
import type { Dock, Panel } from "./dock-layout.ts";
import { dropTarget } from "./dock-drop.ts";
import type { Bounds, DropGeometry, DropTarget } from "./dock-drop.ts";
import { useLayout } from "./layout.tsx";
import { movePanel } from "./panel-focus.ts";
import { dropOverlay } from "./workbench.css.ts";

/** How far a pressed tab must travel, in pixels, before the press is a drag: a shorter movement is a click that shows the tab. */
export const LIFT_PX = 6;

/** The attribute that marks the main area, whose edges and middle take a dragged panel. */
export const DROP_MAIN = "data-drop-main";
/** The attribute that marks a dock's row of tabs, valued with its dock. */
export const DROP_STRIP = "data-drop-strip";
/** The attribute that marks a dock, valued with its dock. */
export const DROP_DOCK = "data-drop-dock";

/** A panel being carried, and where it docks if it is let go now. */
interface Carried {
  readonly panel: Panel;
  readonly target: DropTarget | undefined;
}

let carried: Carried | undefined;
const listeners = new Set<() => void>();

function carry(next: Carried | undefined): void {
  carried = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function boxOf(element: Readonly<Element>): Bounds {
  const { bottom, left, right, top } = element.getBoundingClientRect();

  return { bottom, left, right, top };
}

/**
 * The box an element's content is laid out in, inside its padding: the main area is padded by the header and the status bar drawn over it, which take no panel.
 * @param element - The element.
 * @returns Its content's box.
 */
function contentOf(element: Readonly<Element>): Bounds {
  const box = boxOf(element);
  const style = getComputedStyle(element);

  return {
    bottom: box.bottom - Number.parseFloat(style.paddingBottom),
    left: box.left + Number.parseFloat(style.paddingLeft),
    right: box.right - Number.parseFloat(style.paddingRight),
    top: box.top + Number.parseFloat(style.paddingTop),
  };
}

/**
 * The dock an element's attribute names.
 * @param element - The element.
 * @param attribute - The attribute.
 * @returns The dock.
 * @throws Error when the attribute names none, which is a bug in the element that carries it.
 */
function dockOf(element: Readonly<Element>, attribute: string): Dock {
  const value = element.getAttribute(attribute);
  const dock = DOCKS.find((each) => each === value);
  if (dock === undefined) {
    throw new Error(`${attribute} names no dock: ${String(value)}`);
  }

  return dock;
}

/**
 * Measures what the page offers a dragged panel: the main area, and every dock's row of tabs and every dock that is drawn.
 * @returns The geometry, or undefined while the main area is not drawn.
 */
function measure(): DropGeometry | undefined {
  const main = document.querySelector(`[${DROP_MAIN}]`);
  if (main === null) {
    return undefined;
  }
  const targets = (attribute: string): readonly DropTarget[] =>
    [...document.querySelectorAll(`[${attribute}]`)]
      .map((element) => ({ box: boxOf(element), dock: dockOf(element, attribute) }))
      .filter(({ box }) => box.right > box.left && box.bottom > box.top);

  return { docks: targets(DROP_DOCK), main: contentOf(main), strips: targets(DROP_STRIP) };
}

/**
 * Swallows the click that ends a drag, which lands on the tab the drag started from and would show it where it no longer is. A drag that ends off the tab makes no click, so the listener is dropped once the release has been handled.
 */
function swallowNextClick(): void {
  const swallow = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  window.setTimeout(() => {
    window.removeEventListener("click", swallow, { capture: true });
  });
}

/**
 * The handler that starts dragging a panel from its tab with a mouse or a pen: once the press travels {@link LIFT_PX}, the dock under the pointer is shown as the drop target, and letting go there moves the panel to it, as the move menu and Alt+Shift with an arrow key do. Escape, or letting go where no panel docks, leaves it where it was. A finger's press is left to the tab, which a narrow screen's panels never offer to drag.
 * @param panel - The panel whose tab is pressed.
 * @returns The tab's pointer-down handler.
 */
export function useTabDrag(panel: Panel): (event: PointerEvent<HTMLElement>) => void {
  const layout = useLayout();

  return (event) => {
    if (event.button !== 0 || event.pointerType === "touch") {
      return;
    }
    const start = { x: event.clientX, y: event.clientY };
    let lifted = false;
    // One signal removes every listener the drag adds, however it ends.
    const listening = new AbortController();
    const { signal } = listening;
    const stop = (): void => {
      listening.abort();
      carry(undefined);
    };
    const onMove = (move: globalThis.PointerEvent): void => {
      if (!lifted && Math.hypot(move.clientX - start.x, move.clientY - start.y) < LIFT_PX) {
        return;
      }
      lifted = true;
      const geometry = measure();
      carry({
        panel,
        target:
          geometry === undefined ? undefined : dropTarget(geometry, move.clientX, move.clientY),
      });
    };
    const onUp = (): void => {
      const target = carried?.target;
      stop();
      if (!lifted) {
        return;
      }
      swallowNextClick();
      if (target !== undefined) {
        movePanel(layout.place, panel, target.dock);
      }
    };
    const onCancel = (): void => {
      stop();
    };
    const onKey = (key: KeyboardEvent): void => {
      if (key.key === "Escape") {
        key.preventDefault();
        key.stopPropagation();
        stop();
      }
    };
    window.addEventListener("pointermove", onMove, { signal });
    window.addEventListener("pointerup", onUp, { signal });
    window.addEventListener("pointercancel", onCancel, { signal });
    window.addEventListener("keydown", onKey, { capture: true, signal });
  };
}

/**
 * The drop target of a panel being dragged: the dock it goes to if it is let go now, tinted over the page. It is drawn for the pointer alone, so it is hidden from assistive technology, whose users move a panel with the move menu or Alt+Shift with an arrow key. Nothing while no panel is dragged or the pointer is where no panel docks.
 * @returns The target, or nothing.
 */
export function DropOverlay(): ReactElement | undefined {
  const target = useSyncExternalStore(subscribe, () => carried?.target);
  if (target === undefined) {
    return undefined;
  }

  return (
    <Portal>
      <Box
        aria-hidden
        className={dropOverlay}
        data-drop-target={target.dock}
        h={target.box.bottom - target.box.top}
        left={target.box.left}
        top={target.box.top}
        w={target.box.right - target.box.left}
      />
    </Portal>
  );
}
