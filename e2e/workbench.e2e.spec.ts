import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import type { Route } from "../app/src/route.ts";
import { CODE_HEADINGS, codeLink } from "./support/code-links.ts";
import {
  experimentLink,
  finishExperiment,
  finishShortSearch,
} from "./support/experiment-search.ts";
import { settleColours } from "./support/settle.ts";
import { showOnly, showView, VIEWS } from "./support/views.ts";
import type { View } from "./support/views.ts";

/** A page the checks open: what they call it, the fragment that opens it and the heading that shows it has drawn. */
interface RouteCase {
  readonly name: string;
  readonly hash: string;
  readonly heading: string;
  /** What is done on the page once it shows its heading and before the checks of that page alone read it, for a state the page reaches only by use: an experiment's search run to its end. The checks that open every page in turn read each page as it opens. */
  readonly finish?: (page: Page) => Promise<void>;
}

/** The worked example an experiment link holds here: two objectives, so its finished search draws a Pareto front. */
const LINKED_EXAMPLE = "predator-prey-coexistence";
const LINKED_HEADING = "Experiment: Predator and prey";

/** Every kind of route the router reads (`parseRoute` in `app/src/route.ts`), each with the pages of it the checks open. The type requires at least one page of every kind, so a kind the router gains fails the type check until a page of it is checked here. */
const ROUTE_CASES = {
  gallery: [{ hash: "#/", heading: "Models", name: "gallery" }],
  model: [{ hash: "#/model/life", heading: "Game of Life", name: "model" }],
  run: [
    {
      hash: await codeLink("typescript"),
      heading: CODE_HEADINGS.typescript,
      name: "TypeScript code-only model",
    },
    {
      hash: await codeLink("python"),
      heading: CODE_HEADINGS.python,
      name: "Python code-only model",
    },
  ],
  experiments: [{ hash: "#/experiments", heading: "Experiments", name: "experiments" }],
  experiment: [
    {
      hash: await experimentLink(LINKED_EXAMPLE),
      heading: LINKED_HEADING,
      name: "experiment link",
    },
    {
      finish: finishExperiment,
      hash: await experimentLink(LINKED_EXAMPLE),
      heading: LINKED_HEADING,
      name: "experiment link with its search and sensitivity analysis finished",
    },
  ],
  "new-experiment": [
    {
      hash: "#/experiments/model/life",
      heading: "Experiment: Game of Life",
      name: "new experiment",
    },
    {
      // One objective, so the finished search shows its best candidate where two show a front.
      finish: finishShortSearch,
      hash: "#/experiments/model/life",
      heading: "Experiment: Game of Life",
      name: "new experiment with a short search finished",
    },
  ],
  preset: [
    {
      hash: `#/experiments/example/${LINKED_EXAMPLE}`,
      heading: LINKED_HEADING,
      name: "worked example",
    },
  ],
  unknown: [{ hash: "#/nowhere", heading: "Page not found", name: "unknown page" }],
} as const satisfies Record<Route["kind"], readonly [RouteCase, ...RouteCase[]]>;
/** Every page the checks open, in the order of their kinds. */
const ROUTES: readonly RouteCase[] = Object.values(ROUTE_CASES).flat();
/** Every address of those pages once, for the checks that open each in turn and read it as it opens: a page reached by use opens as the page of its address does. */
const ADDRESSES: readonly RouteCase[] = ROUTES.filter(
  (route, index) => ROUTES.findIndex((other) => other.hash === route.hash) === index,
);
const [GALLERY] = ROUTE_CASES.gallery;
const [MODEL] = ROUTE_CASES.model;

const SCHEMES = ["light", "dark"] as const;
/** Where the Source panel's views are photographed for review. */
const SCREENSHOTS = join(import.meta.dirname, "..", "test-results", "source");
const NARROW = { height: 800, width: 375 };
const WIDE = { height: 900, width: 1440 };
/** How long a page may take to show its heading: a lazily loaded page on a loaded machine is slow, so this only guards against a hang. */
const PAGE_OPEN_MS = 30_000;
/** How far on from the page's own time its clock is paused: the page's time keeps running until it is, so this only has to be more than a load can take between reading it and pausing. */
const PAUSE_AHEAD_MS = 10_000;
/** The WCAG levels the accessibility check holds every page to. */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** How much of each offending element's markup a violation shows, enough to tell what it is. */
const HTML_SHOWN = 160;
/** A check that loads the editor waits for Blockly and a language's parser on a loaded machine, so this only guards against a hang. */
const TEST_WITH_EDITOR_MS = 240_000;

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
 * Runs a check on each address in turn, each after the one before it.
 * @param check - The check of one route.
 */
async function eachRoute(check: (route: RouteCase) => Promise<void>): Promise<void> {
  await ADDRESSES.reduce<Promise<void>>(async (previous, route) => {
    await previous;
    await check(route);
  }, Promise.resolve());
}

/**
 * Opens a route and waits for its heading.
 * @param page - The page.
 * @param route - The route.
 */
async function open(page: Page, route: RouteCase): Promise<void> {
  await page.goto(`/${route.hash}`);
  await expect(
    page.getByRole("heading", { exact: true, level: 1, name: route.heading }),
  ).toBeVisible({ timeout: PAGE_OPEN_MS });
}

/**
 * Opens a route, waits for its heading and brings it to the state it is checked in.
 * @param page - The page.
 * @param route - The route.
 */
async function openFinished(page: Page, route: RouteCase): Promise<void> {
  await open(page, route);
  await route.finish?.(page);
}

/**
 * The accessibility violations axe finds on the page at WCAG 2.2 AA, colour contrast among them.
 * @param page - The page.
 * @returns Each violation's id and summary, with the elements it was found on.
 */
async function violations(page: Page): Promise<string[]> {
  await settleColours(page);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

  return results.violations.map(
    (violation) =>
      `${violation.id}: ${violation.help} (${violation.nodes
        .map(
          (node) =>
            `${node.html.slice(0, HTML_SHOWN)}: ${node.failureSummary ?? ""} [${node.any
              .flatMap((check) => check.relatedNodes ?? [])
              .map((related) => related.html.slice(0, HTML_SHOWN))
              .join(" | ")}]`,
        )
        .join(", ")})`,
  );
}

for (const scheme of SCHEMES) {
  for (const route of ROUTES) {
    test(`the ${route.name} page renders in the ${scheme} scheme with no console error`, async ({
      page,
    }) => {
      const errors = errorsOf(page);
      await page.emulateMedia({ colorScheme: scheme });
      await openFinished(page, route);
      expect(await drawnScheme(page)).toBe(scheme);
      expect(errors).toEqual([]);
    });

    test(`the ${route.name} page passes axe in the ${scheme} scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openFinished(page, route);
      expect(await violations(page)).toEqual([]);
    });
  }

  test(`the Source panel shows the document as blocks, TypeScript and Python, alone and together, in the ${scheme} scheme with no console error and passes axe`, async ({
    browserName,
    page,
  }) => {
    test.setTimeout(TEST_WITH_EDITOR_MS);
    const errors = errorsOf(page);
    mkdirSync(SCREENSHOTS, { recursive: true });
    await page.setViewportSize(WIDE);
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/#/model/flocking");
    await expect(page.getByRole("region", { name: "Model editor" })).toBeVisible({
      timeout: PAGE_OPEN_MS,
    });
    // Each view alone, then all of them, as far as the editor's width lets them show together.
    const steps: readonly (View | "all")[] = [...VIEWS, "all"];
    await steps.reduce(async (previous, view) => {
      await previous;
      if (view === "all") {
        await VIEWS.reduce(async (shown, each) => {
          await shown;
          await showView(page, each);
        }, Promise.resolve());
      } else {
        await showOnly(page, view);
      }
      await page.screenshot({
        path: join(SCREENSHOTS, `${browserName}-source-${view}-${scheme}.png`),
      });
      expect(await violations(page), view).toEqual([]);
    }, Promise.resolve());
    expect(errors).toEqual([]);
  });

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
  await open(page, GALLERY);
  await page.getByRole("button", { name: "Use the dark colour scheme" }).click();
  expect(await drawnScheme(page)).toBe("dark");
  await eachRoute(async (route) => {
    await open(page, route);
    expect(await drawnScheme(page), route.name).toBe("dark");
    expect(await violations(page), route.name).toEqual([]);
  });
  await page.reload();
  expect(await drawnScheme(page)).toBe("dark");
  expect(errors).toEqual([]);
});

test("the command palette opens with Ctrl+K and runs a command", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, GALLERY);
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

test("the command palette opened again while it is still closing starts with an empty search", async ({
  page,
}) => {
  await page.clock.install();
  await open(page, GALLERY);
  await page.keyboard.press("Control+K");
  const search = page.getByRole("textbox", { name: "Search commands and models" });
  await expect(search).toBeFocused();
  await search.fill("flock");
  // The page's clock stops, so the palette's closing transition has not ended however long the test takes, as for a person who opens the palette again at once.
  const now = await page.evaluate<number>("Date.now()");
  await page.clock.pauseAt(new Date(now + PAUSE_AHEAD_MS));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+K");
  await expect(search).toHaveValue("");
  await page.clock.resume();
  await search.focus();
  await page.keyboard.type("ant");
  await expect(search).toHaveValue("ant");
  await expect(page.getByText("No command or model matches.")).toHaveCount(0);
});

/** The ways a keyboard gives the question mark: the character a layout gives without Shift, and Shift with the key that bears it on a US or UK layout. */
const QUESTION_MARKS = [
  { name: "typed as a character", press: async (page: Page) => page.keyboard.type("?") },
  {
    name: "pressed as Shift and Slash",
    press: async (page: Page) => page.keyboard.press("Shift+Slash"),
  },
] as const;

for (const mark of QUESTION_MARKS) {
  test(`the keyboard shortcuts dialog opens with ? ${mark.name} and lists the palette`, async ({
    page,
  }) => {
    await open(page, GALLERY);
    await mark.press(page);
    const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("cell", { name: "Open the command palette" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
}

test("a ? typed into a field or the code is text, and opens no dialog", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await open(page, GALLERY);
  const filter = page.getByRole("textbox", { name: "Filter the models" });
  await filter.pressSequentially("life?");
  await expect(filter).toHaveValue("life?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
  await open(page, MODEL);
  await showOnly(page, "TypeScript");
  const code = page.getByRole("region", { name: "Model editor" }).getByRole("textbox", {
    name: "TypeScript",
  });
  await code.click();
  await page.keyboard.press("End");
  await page.keyboard.type("?");
  await expect(code).toContainText("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
});

test("the source pane's separator resizes by keyboard without stepping the model, and the size is kept", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await open(page, MODEL);
  const separator = page.getByRole("separator", { name: "Resize the right panel" });
  const before = Number(await separator.getAttribute("aria-valuenow"));
  await separator.focus();
  // The panel is to the right of its line, so the line moves left to grow it.
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(async () => Number(await separator.getAttribute("aria-valuenow")))
    .toBeGreaterThan(before);
  const resized = (await separator.getAttribute("aria-valuenow")) ?? "";
  // The viewer steps on the right arrow anywhere outside a field; the separator keeps the key.
  await expect(page.getByTestId("metrics")).toContainText("Tick 0");
  await page.reload();
  await expect(page.getByRole("separator", { name: "Resize the right panel" })).toHaveAttribute(
    "aria-valuenow",
    resized,
  );
});

test("the side panel's and the bottom panel's separators resize by keyboard, and both sizes are kept", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await open(page, GALLERY);
  const side = page.getByRole("separator", { name: "Resize the side panel" });
  const before = Number(await side.getAttribute("aria-valuenow"));
  await side.focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => Number(await side.getAttribute("aria-valuenow")))
    .toBeGreaterThan(before);

  await page.keyboard.press("Control+J");
  const bottom = page.getByRole("separator", { name: "Resize the bottom panel" });
  const height = Number(await bottom.getAttribute("aria-valuenow"));
  await bottom.focus();
  await page.keyboard.press("ArrowUp");
  await expect
    .poll(async () => Number(await bottom.getAttribute("aria-valuenow")))
    .toBeGreaterThan(height);
  const sideWidth = await side.getAttribute("aria-valuenow");
  const bottomHeight = (await bottom.getAttribute("aria-valuenow")) ?? "";
  await page.reload();
  await expect(page.getByRole("separator", { name: "Resize the side panel" })).toHaveAttribute(
    "aria-valuenow",
    sideWidth ?? "",
  );
  await expect(page.getByRole("separator", { name: "Resize the bottom panel" })).toHaveAttribute(
    "aria-valuenow",
    bottomHeight,
  );
});

test("a narrow screen shows the world with the model's panels under it, or the source", async ({
  page,
}) => {
  await page.setViewportSize(NARROW);
  await open(page, MODEL);
  const show = page.getByRole("radiogroup", { name: "Show" });
  await expect(show.getByRole("radio", { name: "World" })).toBeChecked();
  await expect(page.getByTestId("metrics")).toBeVisible();
  // The model's panels are tabs under the world, on screen with the run controls.
  await expect(page.getByRole("slider", { name: "density" })).toBeVisible();
  await page.getByRole("tab", { name: "Layers" }).click();
  await expect(page.getByRole("group", { name: "Layers" })).toBeVisible();
  await show.getByText("Source", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Model source" })).toBeVisible();
});

test("a parameter slider takes the arrow keys without stepping the model", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await open(page, MODEL);
  const slider = page.getByRole("slider", { name: "density" });
  const before = Number(await slider.getAttribute("aria-valuenow"));
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => Number(await slider.getAttribute("aria-valuenow")))
    .toBeGreaterThan(before);
  await expect(page.getByTestId("metrics")).toContainText("Tick 0");
});
