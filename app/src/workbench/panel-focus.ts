import type { Dock, Panel } from "./dock-layout.ts";

/** The panel whose tab takes the keyboard's focus once it has moved: the move unmounts the tab it was pressed on, so the same panel's new tab takes it. */
let pendingFocus: Panel | undefined;

/**
 * Whether the keyboard's focus is owed to a panel's tab, clearing the debt.
 * @param panel - The panel.
 * @returns Whether its tab should take the focus now.
 */
export function takesFocus(panel: Panel): boolean {
  if (pendingFocus !== panel) {
    return false;
  }
  pendingFocus = undefined;

  return true;
}

/**
 * Moves a panel and owes its new tab the keyboard's focus, so a move made from the keyboard leaves the keyboard on the panel.
 * @param place - Moves a panel to a dock.
 * @param panel - The panel.
 * @param dock - Where it goes.
 */
export function movePanel(
  place: (panel: Panel, dock: Dock) => void,
  panel: Panel,
  dock: Dock,
): void {
  pendingFocus = panel;
  place(panel, dock);
}
