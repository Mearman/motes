import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/** A view of a model's document in the editor. */
export type View = "Blocks" | "Python" | "TypeScript";

/** Every view, in the editor's fixed order. */
export const VIEWS: readonly View[] = ["Blocks", "TypeScript", "Python"];

/** Drawing the blocks, parsing the code or starting the type check's worker on a loaded machine; this only guards against a hang. */
const VIEW_MS = 120_000;

/**
 * The control that picks the editor's views: the toggles, or the switcher when only one view fits. This is the one place the checks know how the views are picked, so a different control retargets it here and nowhere else.
 * @param page - The model's page.
 * @returns The toggles and the switcher, whichever is drawn.
 */
export function viewControl(page: Page): Locator {
  const editor = page.getByRole("region", { name: "Model editor" });

  return editor
    .getByRole("group", { name: "Views" })
    .or(editor.getByRole("radiogroup", { name: "View shown" }));
}

/**
 * The frame of one view.
 * @param page - The model's page.
 * @param view - The view.
 * @returns Its frame.
 */
export function viewFrame(page: Page, view: View): Locator {
  return page
    .getByRole("region", { name: "Model editor" })
    .locator(`section[aria-label="${view}"]`);
}

/**
 * Shows a view, turning it on with its toggle or picking it in the switcher, and waits until it is drawn: the blocks on the workspace, or the code's text.
 * @param page - The model's page.
 * @param view - The view.
 */
export async function showView(page: Page, view: View): Promise<void> {
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(viewControl(page)).toBeVisible({ timeout: VIEW_MS });
  const toggle = editor.getByRole("group", { name: "Views" }).getByRole("button", { name: view });
  if (await toggle.isVisible()) {
    if ((await toggle.getAttribute("aria-pressed")) !== "true") {
      await toggle.click();
    }
  } else {
    await editor
      .getByRole("radiogroup", { name: "View shown" })
      .getByText(view, { exact: true })
      .click();
  }
  const frame = viewFrame(page, view);
  await expect(frame).toBeVisible({ timeout: VIEW_MS });
  await expect(
    view === "Blocks"
      ? frame.locator(".blocklyDraggable").first()
      : frame.getByRole("textbox", { name: view }),
  ).toBeVisible({ timeout: VIEW_MS });
}

/**
 * Shows one view alone: turns it on, then every other off.
 * @param page - The model's page.
 * @param view - The view.
 */
export async function showOnly(page: Page, view: View): Promise<void> {
  await showView(page, view);
  const toggles = page
    .getByRole("region", { name: "Model editor" })
    .getByRole("group", { name: "Views" });
  if (await toggles.isVisible()) {
    await VIEWS.filter((other) => other !== view).reduce(async (previous, other) => {
      await previous;
      const toggle = toggles.getByRole("button", { name: other });
      if ((await toggle.getAttribute("aria-pressed")) === "true") {
        await toggle.click();
      }
    }, Promise.resolve());
  }
  await expect(page.getByRole("region", { name: "Model editor" }).locator("section")).toHaveCount(
    1,
  );
}

/**
 * Waits for the TypeScript view's type check, run by the language service in the palette's worker, to end, and gives how many problems of types it found.
 * @param page - The model's page, with the TypeScript view shown.
 * @returns The count of problems.
 */
export async function typeProblems(page: Page): Promise<number> {
  const checked = viewFrame(page, "TypeScript").locator('[data-type-checked="true"]');
  await expect(checked).toBeVisible({ timeout: VIEW_MS });

  return Number(await checked.getAttribute("data-type-problems"));
}
