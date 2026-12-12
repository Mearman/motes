import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/** Every kind of page the address can name, by a route that opens it. */
const ROUTES = [
  { hash: "#/", heading: "Models", name: "gallery" },
  { hash: "#/model/life", heading: "Game of Life", name: "model" },
  { hash: "#/experiments", heading: "Experiments", name: "experiments" },
  {
    hash: "#/experiments/example/predator-prey-coexistence",
    heading: "Experiment: Predator and prey",
    name: "worked example",
  },
  { hash: "#/experiments/model/life", heading: "Experiment: Game of Life", name: "new experiment" },
  { hash: "#/nowhere", heading: "Page not found", name: "unknown page" },
] as const;

const SCHEMES = ["light", "dark"] as const;
const NARROW = { height: 800, width: 375 };
const WIDE = { height: 900, width: 1440 };
/** How long a page may take to show its heading: a lazily loaded page on a loaded machine is slow, so this only guards against a hang. */
const PAGE_OPEN_MS = 30_000;
/** The WCAG levels the accessibility check holds every page to. */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * Collects every console error and uncaught exception of a page from now on.
 * @param page - The page.
 * @returns The messages, filled as they happen.
 */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });

  return errors;
}

/**
 * The colour scheme the document is drawn in.
 * @param page - The page.
 * @returns `light` or `dark`.
 */
async function drawnScheme(page: Page): Promise<string | null> {
  return page.locator("html").getAttribute("data-mantine-color-scheme");
}

/**
 * How far a page reaches past the right edge of the window.
 * @param page - The page.
 * @returns The width that scrolls sideways, in pixels; zero or less when the page fits.
 */
async function sidewaysOverflow(page: Page): Promise<number> {
  return Number(
    await page.evaluate(
      "document.documentElement.scrollWidth - document.documentElement.clientWidth",
    ),
  );
}

/**
 * Runs a check on each route in turn, each after the one before it.
 * @param check - The check of one route.
 */
async function eachRoute(check: (route: (typeof ROUTES)[number]) => Promise<void>): Promise<void> {
  await ROUTES.reduce<Promise<void>>(async (previous, route) => {
    await previous;
    await check(route);
  }, Promise.resolve());
}

/**
 * Opens a route and waits for its heading.
 * @param page - The page.
 * @param route - The route.
 */
async function open(page: Page, route: (typeof ROUTES)[number]): Promise<void> {
  await page.goto(`/${route.hash}`);
  await expect(
    page.getByRole("heading", { exact: true, level: 1, name: route.heading }),
  ).toBeVisible({ timeout: PAGE_OPEN_MS });
}

for (const scheme of SCHEMES) {
  for (const route of ROUTES) {
    test(`the ${route.name} page renders in the ${scheme} scheme with no console error and passes axe`, async ({
      page,
    }) => {
      const errors = errorsOf(page);
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, route);
      expect(await drawnScheme(page)).toBe(scheme);
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual(
        [],
      );
      expect(errors).toEqual([]);
    });
  }

  for (const [width, size] of [
    ["narrow", NARROW],
    ["wide", WIDE],
  ] as const) {
    test(`every page fits a ${width} screen in the ${scheme} scheme without scrolling sideways`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ colorScheme: scheme });
      await eachRoute(async (route) => {
        await open(page, route);
        expect(await sidewaysOverflow(page), route.name).toBeLessThanOrEqual(0);
      });
    });
  }
}

test("the colour scheme toggle switches every page, keeps the choice and passes axe in it", async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, ROUTES[0]);
  await page.getByRole("button", { name: "Use the dark colour scheme" }).click();
  expect(await drawnScheme(page)).toBe("dark");
  await eachRoute(async (route) => {
    await open(page, route);
    expect(await drawnScheme(page), route.name).toBe("dark");
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations.map((violation) => `${route.name}: ${violation.id}`)).toEqual([]);
  });
  await page.reload();
  expect(await drawnScheme(page)).toBe("dark");
  expect(errors).toEqual([]);
});

test("the command palette opens with Ctrl+K and runs a command", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, ROUTES[0]);
  await page.keyboard.press("Control+K");
  const search = page.getByRole("textbox", { name: "Search commands and models" });
  await expect(search).toBeFocused();
  await search.fill("Game of Life");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Game of Life" })).toBeVisible();
  expect(new URL(page.url()).hash).toMatch(/^#\/(?:model\/life|run\/)/u);

  await page.keyboard.press("Control+K");
  await search.fill("dark colour scheme");
  await page.keyboard.press("Enter");
  expect(await drawnScheme(page)).toBe("dark");
});

test("the keyboard shortcuts dialog opens with ? and lists the palette", async ({ page }) => {
  await open(page, ROUTES[0]);
  await page.keyboard.press("Shift+?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("cell", { name: "Open the command palette" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("the source pane's separator resizes by keyboard without stepping the model, and the size is kept", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await open(page, ROUTES[1]);
  const separator = page.getByRole("slider", { name: "Resize the source pane" });
  const before = Number(await separator.inputValue());
  await separator.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => Number(await separator.inputValue())).toBeGreaterThan(before);
  const resized = await separator.inputValue();
  // The viewer steps on the right arrow anywhere outside a field; the separator keeps the key.
  await expect(page.getByTestId("metrics")).toContainText("Tick 0");
  await page.reload();
  await expect(page.getByRole("slider", { name: "Resize the source pane" })).toHaveValue(resized);
});

test("the side panel's separator resizes by keyboard and the output panel's by keyboard too", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await open(page, ROUTES[0]);
  const side = page.getByRole("separator", { name: "Resize the side panel" });
  const before = Number(await side.getAttribute("aria-valuenow"));
  await side.focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => Number(await side.getAttribute("aria-valuenow")))
    .toBeGreaterThan(before);

  await page.keyboard.press("Control+J");
  const bottom = page.getByRole("slider", { name: "Resize the output panel" });
  const height = Number(await bottom.inputValue());
  await bottom.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => Number(await bottom.inputValue())).toBeGreaterThan(height);
});

test("a narrow screen shows the model and its source one at a time", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await open(page, ROUTES[1]);
  const show = page.getByRole("radiogroup", { name: "Show" });
  await expect(page.getByTestId("metrics")).toBeVisible();
  await show.getByText("Source").click();
  await expect(page.getByTestId("metrics")).toBeHidden();
  await expect(page.getByRole("region", { name: "Model source" })).toBeVisible();
});

test("a parameter slider takes the arrow keys without stepping the model", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await open(page, ROUTES[1]);
  const slider = page.getByRole("slider", { name: "density" });
  const before = Number(await slider.getAttribute("aria-valuenow"));
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => Number(await slider.getAttribute("aria-valuenow")))
    .toBeGreaterThan(before);
  await expect(page.getByTestId("metrics")).toContainText("Tick 0");
});
