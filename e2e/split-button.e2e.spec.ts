import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { SIDE_WIDTH } from "../app/src/workbench/sizes.ts";
import { moveSource, storeLayout } from "./support/dock.ts";
import { hoverUntilShown } from "./support/hover.ts";
import { test } from "./support/stall-diagnostics.ts";
import { viewFrame } from "./support/views.ts";
import type { View } from "./support/views.ts";

/** The size of a window, in pixels. */
interface WindowSize {
  readonly height: number;
  readonly width: number;
}
/** The windows a first visit gives the source room for the blocks and a code view in: at once, by widening it into the world, by hiding the side panel, or by moving it to the main area, where the world shows in turn with it. */
const WINDOWS = [
  { height: 1080, width: 1920 },
  { height: 900, width: 1440 },
  { height: 768, width: 1366 },
  { height: 800, width: 1280 },
  { height: 800, width: 1244 },
  { height: 820, width: 1180 },
  { height: 768, width: 1024 },
] as const;
/** A common small laptop, whose source beside the world has no room for two views whatever gives way. */
const LAPTOP = { height: 800, width: 1280 } as const;
/** A window with panes that is narrower than two views however the panes are laid out. */
const NARROW = { height: 1024, width: 820 } as const;
const PHONE = { height: 812, width: 375 } as const;
/** The page's corner, where no control is. */
const AWAY = { x: 0, y: 0 } as const;
/** Opening the model page and drawing its source on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The two code views. */
const CODE_VIEWS: readonly View[] = ["TypeScript", "Python"];

/**
 * Opens a model with its source measured, at a window.
 * @param page - The page.
 * @param window - The window.
 * @returns The button that shows the blocks beside the code.
 */
async function open(page: Page, window: WindowSize): Promise<Locator> {
  await page.setViewportSize(window);
  await page.goto("/#/model/life");
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor).toHaveAttribute("data-measured", "true", { timeout: OPEN_MS });

  return editor.getByRole("button", { exact: true, name: "Split" });
}

/**
 * How many code views are drawn.
 * @param page - The page.
 * @returns The number.
 */
async function codeViews(page: Page): Promise<number> {
  const counts = await Promise.all(CODE_VIEWS.map(async (view) => viewFrame(page, view).count()));

  return counts.reduce((sum, count) => sum + count, 0);
}

for (const window of WINDOWS) {
  test(`Split shows the blocks beside the code, and one view again, at ${String(window.width)} wide`, async ({
    page,
  }) => {
    const split = await open(page, window);
    await expect(split).toBeInViewport({ ratio: 1 });
    // A wide window opens split, so the button is first pressed to leave one view.
    if ((await split.getAttribute("aria-pressed")) === "true") {
      await split.click();
    }
    await expect(split).toHaveAttribute("aria-pressed", "false");
    await split.click();
    await expect(split).toHaveAttribute("aria-pressed", "true");
    await expect(viewFrame(page, "Blocks").locator(".blocklyDraggable").first()).toBeVisible({
      timeout: OPEN_MS,
    });
    expect(await codeViews(page)).toBe(1);
    await split.click();
    await expect(page.getByRole("region", { name: "Model editor" }).locator("section")).toHaveCount(
      1,
    );
  });
}

test("Split says that it moves the source to the main area where it has no room beside the world, and does", async ({
  page,
}) => {
  const split = await open(page, LAPTOP);
  await expect(split).toHaveAttribute("aria-disabled", "false");
  await hoverUntilShown(
    page,
    split,
    page.getByRole("tooltip").filter({ hasText: "in the main area, in place of the world" }),
  );
  await split.click();
  await expect(split).toHaveAttribute("aria-pressed", "true");
  // The button moved with the source from under the pointer, which WebKit does not tell it, so its tooltip is read once the pointer has gone elsewhere.
  await page.mouse.move(AWAY.x, AWAY.y);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  const show = page.getByRole("radiogroup", { exact: true, name: "Show" });
  await expect(show.getByRole("radio", { name: "Source" })).toBeChecked();
  // The side panel had not to give way, so it stays, and the world is one press away.
  await expect(page.getByRole("button", { name: /^Hide the side panel/u })).toBeVisible();
  const world = page.getByRole("img", { name: / at tick \d+$/u });
  await show.getByText("World", { exact: true }).click();
  await expect(world).toBeVisible();
  await show.getByText("Source", { exact: true }).click();
  await expect(split).toHaveAccessibleDescription(/as it was before the split$/u);
  // The next press takes the split back whole: the source is beside the world again.
  await split.click();
  await expect(split).toHaveAttribute("aria-pressed", "false");
  await expect(show).toHaveCount(0);
  await expect(world).toBeVisible();
});

test("Split hides the side panel as well where a wide one leaves the main area too little", async ({
  page,
}) => {
  await storeLayout(page, { sizes: { left: SIDE_WIDTH.max } });
  const split = await open(page, LAPTOP);
  await split.click();
  await expect(split).toHaveAttribute("aria-pressed", "true");
  expect(await codeViews(page)).toBe(1);
  const hideSide = page.getByRole("button", { name: /^Hide the side panel/u });
  await expect(hideSide).toHaveCount(0);
  await split.click();
  await expect(split).toHaveAttribute("aria-pressed", "false");
  await expect(hideSide).toBeVisible();
});

test("a source split in the main area and moved back beside the world shows the one view that fits there", async ({
  page,
}) => {
  const split = await open(page, LAPTOP);
  await split.click();
  await expect(split).toHaveAttribute("aria-pressed", "true");
  await moveSource(page, "right");
  await expect(split).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("region", { name: "Model editor" }).locator("section")).toHaveCount(
    1,
  );
  await split.click();
  await expect(split).toHaveAttribute("aria-pressed", "true");
});

test("Split docked in the side panel moves the source out of it rather than hiding both", async ({
  page,
}) => {
  await storeLayout(page, { placement: { source: "left" } });
  await page.setViewportSize(LAPTOP);
  await page.goto("/#/model/life");
  await page.getByRole("tab", { exact: true, name: "Source" }).click({ timeout: OPEN_MS });
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor).toHaveAttribute("data-measured", "true", { timeout: OPEN_MS });
  const split = editor.getByRole("button", { exact: true, name: "Split" });
  await split.click();
  await expect(split).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Source" }),
  ).toBeChecked();
  await split.click();
  await expect(page.getByRole("tab", { exact: true, name: "Source" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible();
});

test("Split says why it cannot be pressed where the window has no room for two views", async ({
  page,
}) => {
  const split = await open(page, NARROW);
  await expect(split).toHaveAttribute("aria-disabled", "true");
  await expect(split).toHaveAccessibleDescription(/no room/u);
  await hoverUntilShown(
    page,
    split,
    page.getByRole("tooltip").filter({ hasText: /Make the window wider\.$/u }),
  );
});

test("a phone, which shows one view at a time, offers no Split", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/model/life");
  await page
    .getByRole("radiogroup", { name: "Show" })
    .getByText("Source", { exact: true })
    .click({ timeout: OPEN_MS });
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor).toHaveAttribute("data-measured", "true", { timeout: OPEN_MS });
  await expect(editor.getByRole("radiogroup", { name: "View shown" })).toBeVisible();
  await expect(editor.getByRole("button", { exact: true, name: "Split" })).toHaveCount(0);
});
