import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import { slot as slotClass } from "./workbench.css.ts";

/** The places in the workbench a page draws into from its own tree: the model's panels in the side and bottom panels, and the docks of its source. */
export const SLOT_NAMES = [
  "parameters",
  "inspector",
  "layers",
  "plots",
  "table",
  "source-main",
  "source-side",
  "source-bottom",
] as const;
/** A place a page draws into. */
export type SlotName = (typeof SLOT_NAMES)[number];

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
 * Records where a slot is drawn, or that it went.
 * @param name - The slot.
 * @param element - Its element, or null when it unmounts.
 */
export function registerSlot(name: SlotName, element: HTMLElement | null): void {
  if (element === null) {
    if (elements.delete(name)) {
      changed();
    }

    return;
  }
  if (elements.get(name) !== element) {
    elements.set(name, element);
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
}

/**
 * A place in the workbench that a page fills from its own tree, as a portal: the page keeps its state while the workbench shows, hides and moves the place.
 * @param props - The slot's name.
 * @returns The empty element the page draws into.
 */
export function Slot(props: SlotProps): ReactElement {
  const { name } = props;
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      registerSlot(name, element);
    },
    [name],
  );

  return <div className={slotClass} data-slot={name} ref={ref} />;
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
