import type { Page } from "@playwright/test";
import { STORAGE_KEY, serialise } from "../../app/src/workbench/dock-layout.ts";
import type { Dock, Stored } from "../../app/src/workbench/dock-layout.ts";

/** What the layout's local storage entry holds for a returning visitor's choices, as a key and its text, in the form the app validates. */
export function layoutEntry(choices: Omit<Stored, "version">): Readonly<Record<string, string>> {
  return { [STORAGE_KEY]: serialise({ ...choices, version: 1 }) };
}

/** The menu item that moves a panel to each dock. */
const MOVE_ITEMS: Readonly<Record<Dock, string>> = {
  bottom: "Move to the bottom",
  left: "Move to the left",
  main: "Move to the main area",
  right: "Move to the right",
};

/**
 * Moves the source to a dock from the move menu of its dock's header.
 * @param page - The page, with the source shown.
 * @param dock - Where it goes.
 */
export async function moveSource(page: Page, dock: Dock): Promise<void> {
  await page.getByRole("button", { name: "Move Source" }).click();
  await page.getByRole("menuitem", { name: MOVE_ITEMS[dock] }).click();
}

/**
 * Writes a layout to local storage before every load of the page, as a returning visitor's choices are.
 * @param page - The page.
 * @param choices - What the layout holds.
 */
export async function storeLayout(page: Page, choices: Omit<Stored, "version">): Promise<void> {
  await page.addInitScript(
    Object.entries(layoutEntry(choices))
      .map(
        ([key, value]) =>
          `window.localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)});`,
      )
      .join("\n"),
  );
}
