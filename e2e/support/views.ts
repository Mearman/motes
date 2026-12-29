import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { nextFrame } from "./settle.ts";

/** A view of a model's document in the editor. */
export type View = "Blocks" | "Python" | "TypeScript";

/** Every view, in the editor's fixed order. */
export const VIEWS: readonly View[] = ["Blocks", "TypeScript", "Python"];

/** The name of the button that gives a panel too short for the blocks the height they need. */
const ENLARGE = "Enlarge the panel for the blocks";
/** How long one try at picking a view waits for its control and its frame before the control is read again. */
const TRY_MS = 5000;
/** Drawing the blocks, parsing the code or starting the type check's worker on a loaded machine; this only guards against a hang. */
const VIEW_MS = 120_000;
/** How long a page of the code view is given to be drawn before the next is asked for. */
const PAGE_MS = 1000;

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
 * @param timeout - How long each thing it waits for may take, in milliseconds.
 */
export async function showView(page: Page, view: View, timeout = VIEW_MS): Promise<void> {
  const editor = page.getByRole("region", { name: "Model editor" });
  // The editor offers a switcher and one view until it has been measured, then the toggles and as many views as fit.
  await expect(editor).toHaveAttribute("data-measured", "true", { timeout });
  await expect(viewControl(page)).toBeVisible({ timeout });
  const frame = viewFrame(page, view);
  // The editor swaps its toggles for the switcher as its width changes, so the control is read afresh on each try until the view shows.
  await expect(async () => {
    // A panel too short for the blocks shows the code in their place until it is enlarged.
    const enlarge = editor.getByRole("button", { name: ENLARGE });
    if (view === "Blocks" && (await enlarge.isVisible())) {
      await enlarge.click({ timeout: TRY_MS });
      // The view toggles are read once the panel has its height: before, they still show the blocks as held back.
      await expect(enlarge).toBeHidden({ timeout: TRY_MS });
    }
    const toggle = editor.getByRole("group", { name: "Views" }).getByRole("button", { name: view });
    if (await toggle.isVisible()) {
      if ((await toggle.getAttribute("aria-pressed")) !== "true") {
        await toggle.click({ timeout: TRY_MS });
        // A view that does not fit beside those shown, in a place that cannot be widened for it, is shown only as chosen: here in place of the others, as the check asks for this view.
        const choice = page.getByRole("dialog", { name: `Show ${view}` });
        const inPlace = choice.getByRole("button", {
          name: new RegExp(`^Show ${view} in place of `, "u"),
        });
        await expect(inPlace.or(frame)).toBeVisible({ timeout: TRY_MS });
        if (await inPlace.isVisible()) {
          await inPlace.click({ timeout: TRY_MS });
        }
      }
    } else {
      await editor
        .getByRole("radiogroup", { name: "View shown" })
        .getByText(view, { exact: true })
        .click({ timeout: TRY_MS });
    }
    await expect(frame).toBeVisible({ timeout: TRY_MS });
  }).toPass({ timeout });
  // The blocks of the first screen show before those below are drawn, and a check that reads or counts the blocks reads all of them.
  await expect(
    view === "Blocks"
      ? frame.locator('[data-drawing="false"] .blocklyDraggable').first()
      : frame.getByRole("textbox", { name: view }),
  ).toBeVisible({ timeout });
}

/**
 * The first editable field that lies in the workspace's view: the blocks are laid out down the workspace, and the first field in the page's order can lie outside it.
 * @param page - The model's page, with the blocks drawn.
 * @param field - A selector of the kind of field; any kind when left out.
 * @returns The field.
 * @throws Error when no editable field lies in the view.
 */
export async function fieldInView(page: Page, field = ".blocklyEditableField"): Promise<Locator> {
  const fields = `.blocklyWorkspace ${field}`;
  // Page script, as text, since the checks are compiled without the DOM's types.
  const shown: unknown = await page.evaluate(`(() => {
    const view = document.querySelector(".blocklySvg").getBoundingClientRect();
    return [...document.querySelectorAll(${JSON.stringify(fields)})].findIndex((field) => {
      const box = field.getBoundingClientRect();
      return box.width > 0 && box.top >= view.top && box.bottom <= view.bottom && box.left >= view.left && box.right <= view.right;
    });
  })()`);
  if (typeof shown !== "number" || shown < 0) {
    throw new Error("no editable field lies in the workspace's view");
  }

  return page.locator(fields).nth(shown);
}

/**
 * Turns off the views other than one, until none is shown. Each toggle is waited for until it reads as off, since the editor shows again a view it had chosen but left out for want of width as soon as another is turned off, and the next toggle is read only after that render: a toggle read before it would miss the view that came back.
 * @param toggles - The editor's view toggles.
 * @param view - The view kept.
 * @param timeout - How long a toggle may take to read as off, in milliseconds.
 */
async function turnOffOthers(
  toggles: Readonly<Locator>,
  view: View,
  timeout: number,
): Promise<void> {
  const shown = toggles.getByRole("button", { pressed: true });
  const names = (await shown.allTextContents()).filter((name) => name !== view);
  const [next] = names;
  if (next === undefined) {
    return;
  }
  const toggle = toggles.getByRole("button", { name: next, exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false", { timeout });
  await turnOffOthers(toggles, view, timeout);
}

/**
 * Shows one view alone: turns it on, then every other off.
 * @param page - The model's page.
 * @param view - The view.
 * @param timeout - How long each thing it waits for may take, in milliseconds.
 */
export async function showOnly(page: Page, view: View, timeout = VIEW_MS): Promise<void> {
  await showView(page, view, timeout);
  const toggles = page
    .getByRole("region", { name: "Model editor" })
    .getByRole("group", { name: "Views" });
  if (await toggles.isVisible()) {
    await turnOffOthers(toggles, view, timeout);
  }
  await expect(page.getByRole("region", { name: "Model editor" }).locator("section")).toHaveCount(
    1,
    { timeout },
  );
}

/**
 * Waits for the TypeScript view's type check, run by the language service in the palette's worker, to end, and gives how many problems of types it found.
 * @param page - The model's page, with the TypeScript view shown.
 * @param timeout - How long the check may take, in milliseconds.
 * @returns The count of problems.
 */
export async function typeProblems(page: Page, timeout = VIEW_MS): Promise<number> {
  const checked = viewFrame(page, "TypeScript").locator('[data-type-checked="true"]');
  await expect(checked).toBeVisible({ timeout });

  return Number(await checked.getAttribute("data-type-problems"));
}

/**
 * Types a line of code into a code view on its own line below the line that holds some text, so an edit of one place in the program does not depend on the caret's position or the view's wrapping.
 * @param page - The model's page, with the code view shown.
 * @param view - The code view.
 * @param after - Text found on exactly one line of the view; the new line goes below it.
 * @param line - The line to add.
 */
export async function addLineAfter(
  page: Page,
  view: Exclude<View, "Blocks">,
  after: string,
  line: string,
): Promise<void> {
  await viewFrame(page, view).locator(".cm-line").filter({ hasText: after }).click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(`\n${line}`);
}

/**
 * Brings a line of a code view into the drawn lines by paging down from the top, since the view draws only the lines near what is shown.
 * @param page - The model's page, with the code view shown.
 * @param view - The code view, TypeScript or Python.
 * @param text - Text found on exactly one line of the view.
 */
export async function pageTo(page: Page, view: View, text: string): Promise<void> {
  const editor = viewFrame(page, view);
  const line = editor.locator(".cm-line").filter({ hasText: text });
  await editor.locator(".cm-line").first().click();
  await expect(async () => {
    await page.keyboard.press("PageDown");
    await expect(line).toHaveCount(1, { timeout: PAGE_MS });
  }).toPass();
}

/** An element that scrolls, as far as the checks read it, declared here because they are compiled without the DOM's types. */
interface Scroller {
  readonly scrollLeft: number;
  readonly scrollTo: (to: Readonly<{ left: number }>) => void;
  readonly scrollWidth: number;
}

/**
 * How far a code view is scrolled sideways: zero while the start of its lines shows.
 * @param page - The model's page, with the view shown.
 * @param view - The view.
 * @returns The distance in pixels.
 */
export async function sidewaysOf(page: Page, view: Exclude<View, "Blocks">): Promise<number> {
  return viewFrame(page, view)
    .locator(".cm-scroller")
    .evaluate((scroller: Readonly<Scroller>) => scroller.scrollLeft);
}

/**
 * Scrolls a code view sideways to a distance from the start of its lines. CodeMirror scrolls to what was typed in the animation frame after it, which on a busy page can still be to come, so that frame is let pass first.
 * @param page - The model's page, with the view shown.
 * @param view - The view, with a line that reaches past its edge by at least that distance.
 * @param left - The distance in pixels.
 */
export async function scrollSideways(
  page: Page,
  view: Exclude<View, "Blocks">,
  left: number,
): Promise<void> {
  await nextFrame(page);
  await viewFrame(page, view)
    .locator(".cm-scroller")
    .evaluate((scroller: Readonly<Scroller>, to: number) => {
      scroller.scrollTo({ left: to });
    }, left);
}

/**
 * Scrolls a code view to the end of its longest line, as reading it does, which takes the start of every line out of sight. As in {@link scrollSideways}, the frame CodeMirror scrolls in is let pass first.
 * @param page - The model's page, with the view shown.
 * @param view - The view, with a line longer than it is wide.
 */
export async function scrollToLineEnds(page: Page, view: Exclude<View, "Blocks">): Promise<void> {
  await nextFrame(page);
  await viewFrame(page, view)
    .locator(".cm-scroller")
    .evaluate((scroller: Readonly<Scroller>) => {
      scroller.scrollTo({ left: scroller.scrollWidth });
    });
  expect(await sidewaysOf(page, view), "every line fits, so none can be hidden").toBeGreaterThan(0);
}
