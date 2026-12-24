import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { NARROW_QUERY } from "../../src/workbench/layout.tsx";
import { stubMatchMedia, themed } from "../themed.ts";

/** An element drawn into the document, as the app's root draws the app. */
export interface Mounted {
  readonly container: HTMLElement;
  /** Draws another element in its place. */
  readonly draw: (element: ReactElement) => void;
  /** Takes it out of the document. */
  readonly unmount: () => void;
}

/** The window an element is drawn in. */
interface Viewport {
  /** Whether it is as narrow as a phone's. */
  readonly narrow?: boolean;
}

/**
 * Draws an element in the app's theme into the document.
 * @param element - The element.
 * @param viewport - The window, a wide one unless told otherwise.
 * @returns Its container and how to draw again and take it away.
 */
export function mount(element: ReactElement, viewport: Viewport = {}): Mounted {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  stubMatchMedia(viewport.narrow === true ? [NARROW_QUERY] : []);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const draw = (next: ReactElement): void => {
    act(() => {
      root.render(themed(next));
    });
  };
  draw(element);

  return {
    container,
    draw,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

/**
 * The button or link with a given name.
 * @param within - Where to look.
 * @param name - Its label, or its text when it has none.
 * @returns The control, or undefined when there is none of that name.
 */
export function control(within: ParentNode, name: string): HTMLElement | undefined {
  return [...within.querySelectorAll<HTMLElement>("a, button")].find(
    (each) => (each.getAttribute("aria-label") ?? each.textContent) === name,
  );
}

/**
 * Presses a control as a keyboard user does: it has the focus, then it is activated.
 * @param within - Where to look.
 * @param name - The control's name.
 * @throws Error when there is no such control.
 */
export async function press(within: ParentNode, name: string): Promise<void> {
  const found = control(within, name);
  if (found === undefined) {
    throw new Error(`no control named ${name}`);
  }
  // Awaited, so what the press starts and is already settled, such as a stubbed worker's answer, is drawn too.
  await act(async () => {
    found.focus();
    found.click();
    await Promise.resolve();
  });
}
