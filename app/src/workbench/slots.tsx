import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import type { Panel } from "./dock-layout.ts";
import { slot as slotClass } from "./workbench.css.ts";

/** The slot above the main area that holds the model's run controls, whatever the main area shows below it. */
export const RUN_SLOT = "run";

/** The places in the workbench a page draws into from its own tree: one for each panel of the model, drawn wherever the panel is docked, and the run controls above the main area. */
export type SlotName = Panel | typeof RUN_SLOT;

const elements = new Map<SlotName, HTMLElement>();
const listeners = new Set<() => void>();
/** Counts every change, so a subscriber's snapshot changes whenever any slot comes or goes. */
let version = 0;

function changed(): void {
  version += 1;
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

/**
 * Records where a slot is drawn; a slot drawn again elsewhere replaces its place.
 * @param name - The slot.
 * @param element - Its element.
 */
export function registerSlot(name: SlotName, element: HTMLElement): void {
  if (elements.get(name) !== element) {
    elements.set(name, element);
    changed();
  }
}

/**
 * Records that a slot's element went. A slot already drawn again elsewhere keeps its new place: the old element can unmount after the new one mounts, as when the window crosses the breakpoint between the docks and the phone's tabs.
 * @param name - The slot.
 * @param element - The element that went.
 */
export function unregisterSlot(name: SlotName, element: HTMLElement): void {
  if (elements.get(name) === element) {
    elements.delete(name);
    changed();
  }
}

/**
 * The element of a slot while the workbench shows it, re-rendering the caller when it comes or goes.
 * @param name - The slot.
 * @returns The element, or undefined while the slot is not shown.
 */
export function useSlot(name: SlotName): HTMLElement | undefined {
  useSyncExternalStore(subscribe, () => version);

  return elements.get(name);
}

/** The properties of {@link Slot}. */
interface SlotProps {
  readonly name: SlotName;
  /** The element's class in place of the one that fills a pane, for a slot that sizes itself. */
  readonly className?: string;
}

/**
 * A place in the workbench that a page fills from its own tree, as a portal: the page keeps its state while the workbench shows, hides and moves the place.
 * @param props - The slot's name and, for a slot that sizes itself, its class.
 * @returns The empty element the page draws into.
 */
export function Slot(props: SlotProps): ReactElement {
  const { name } = props;
  const ref = useCallback(
    (element: HTMLDivElement) => {
      registerSlot(name, element);

      return () => {
        unregisterSlot(name, element);
      };
    },
    [name],
  );

  return <div className={props.className ?? slotClass} data-slot={name} ref={ref} />;
}

/** The properties of {@link InSlot}. */
interface InSlotProps {
  readonly name: SlotName;
  readonly children: ReactNode;
}

/**
 * Draws its children into a slot while the workbench shows it, and nothing while it does not.
 * @param props - The slot and the content.
 * @returns The portal, or nothing.
 */
export function InSlot(props: InSlotProps): ReactElement | null {
  const target = useSlot(props.name);

  return target === undefined ? null : createPortal(props.children, target);
}

/**
 * Draws its children into whichever slot is named, keeping them mounted as the slot changes: they live in one element that moves from slot to slot, so an editor moved to another dock keeps its text, its undo history and its scroll. While the named slot is not shown, the element waits outside the document.
 * @param props - The slot and the content.
 * @returns The portal into the moving element.
 */
export function Docked(props: InSlotProps): ReactElement {
  const [host] = useState(() => {
    const element = document.createElement("div");
    element.className = slotClass;

    return element;
  });
  const target = useSlot(props.name);
  useLayoutEffect(() => {
    if (target === undefined) {
      host.remove();
    } else {
      target.append(host);
    }
  }, [host, target]);

  return createPortal(props.children, host);
}
