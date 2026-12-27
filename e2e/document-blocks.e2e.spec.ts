import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { vanillaExtractPlugin } from "@vanilla-extract/esbuild-plugin";
import { build } from "esbuild";
import { settleColours } from "./support/settle.ts";

const ROOT = join(import.meta.dirname, "..");
const LIFE: unknown = JSON.parse(
  readFileSync(join(ROOT, "src", "models", "documents", "life.json"), "utf8"),
);
/** A model whose hats run down several screens, so the blocks are shown while some are still to be drawn. */
const PLANET: unknown = JSON.parse(
  readFileSync(join(ROOT, "src", "models", "documents", "planet.json"), "utf8"),
);
const SCREENSHOTS = join(import.meta.dirname, "screenshots");
const PAGE_SIZE = { height: 900, width: 1400 };
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** The least height of a block's text on screen, in CSS pixels, at the scale the view opens at: the app's small body text. */
const READABLE_TEXT_PX = 12;
/** How far below the last step of a rule a dropped block's top edge lands, in CSS pixels: well inside Blockly's snapping radius. */
const DROP_BELOW_PX = 6;
/** How far into a block the pointer grabs it, in CSS pixels: on its left edge, clear of its fields. */
const GRAB_PX = 8;
/** The pointer moves a drag in steps, as a hand does, so Blockly sees it start and track. */
const DRAG_STEPS = 12;
/** Tabbing from the top of the page reaches the blocks after the tools and the toolbox; this only guards against a hang. */
const TAB_HANG_GUARD_MS = 20_000;
/** Run in the page: the accessible name, or else the text, of what holds the focus: Blockly marks the block, field or toolbox category it has focused, which the document's own focus may sit around. */
const FOCUSED_LABEL = `(() => {
  const focused = document.querySelector(".blocklyActiveFocus") ?? document.activeElement;
  return focused?.getAttribute("aria-label") ?? focused?.textContent?.trim() ?? "";
})()`;
/** The setup's salt an edit gives a document. */
const NEW_SALT = 4242;
/** How long a press is given to take effect before the next, in milliseconds. */
const PRESS_SETTLE_MS = 250;
/** The most presses a keyboard step may take to reach what it looks for: more than the blocks and places it passes on the way. */
const PRESS_LIMIT = 30;
/** Run in the page: whether the block being placed by keyboard marks a place in the Game of Life's rule, which it does by an insertion marker or a highlighted connection in the rule's blocks. */
const MARKED_IN_RULE = `document.querySelector('[data-id="b/rules/0"] .blocklyInsertionMarker, [data-id="b/rules/0"] .blocklyHighlightedConnectionPathVisible') !== null`;
/** Run in the page: whether a block is being placed by keyboard, drawn on the drag surface. */
const PLACING = 'document.querySelector(".blocklyBlockDragSurface .blocklyActiveFocus") !== null';
/** Run in the page: the left edge and the bottom of the lowest step of the Game of Life's rule; a step's group holds the steps after it, so the first step's box reaches the bottom of the stack. */
const LAST_STEP = `(() => {
  const steps = [...document.querySelectorAll('[data-id^="b/rules/0/body/"]')].filter((element) => /^b\\/rules\\/0\\/body\\/\\d+$/u.test(element.getAttribute("data-id")));
  const boxes = steps.map((element) => element.getBoundingClientRect());
  const lowest = boxes.reduce((low, box) => (box.bottom > low.bottom ? box : low));
  return { bottom: lowest.bottom, left: lowest.left };
})()`;

/** A point on the page, in CSS pixels. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/** Points on the workspace where its empty background may be, right of the hats' column and clear of the right edge by the drag's length, in CSS pixels; the first that is background is dragged. */
const BACKGROUND_CANDIDATES: readonly Point[] = [
  { x: 900, y: 860 },
  { x: 900, y: 700 },
  { x: 900, y: 120 },
  { x: 700, y: 860 },
];
/** How far the workspace is dragged right before a block is dragged from the flyout, in CSS pixels: further than the flyout is wide. */
const SCROLL_RIGHT_PX = 450;

/**
 * Drags with the pointer from one point to another in steps, as a hand does, first moving a little so the drag starts where it was grabbed.
 * @param page - The page.
 * @param from - Where the pointer grabs.
 * @param to - Where it lets go.
 */
async function drag(page: Page, from: Point, to: Point): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + GRAB_PX, from.y + GRAB_PX, { steps: DRAG_STEPS });
  await page.mouse.move(to.x, to.y, { steps: DRAG_STEPS });
  await page.mouse.up();
}

/**
 * The first candidate point where the pointer reaches the workspace's empty background rather than a block.
 * @param page - The page.
 * @returns The point.
 * @throws Error when every candidate is covered.
 */
async function emptyBackground(page: Page): Promise<Point> {
  const hits = await Promise.all(
    BACKGROUND_CANDIDATES.map(async ({ x, y }) =>
      page.evaluate(
        `document.elementFromPoint(${String(x)}, ${String(y)})?.classList.contains("blocklyMainBackground") === true`,
      ),
    ),
  );
  const found = BACKGROUND_CANDIDATES.find((_, index) => hits[index] === true);
  if (found === undefined) {
    throw new Error("no candidate point is the workspace's background");
  }

  return found;
}

/** The room the dropped block needs below the rule's last step, in CSS pixels: a let block's height and the drop's offset, with a margin. */
const DROP_ROOM_PX = 120;

/**
 * How far the workspace must be dragged up for the bottom of the rule's last step, and the room a block dropped under it needs, to lie inside the workspace: none when they already do.
 * @param page - The page.
 * @returns The distance in CSS pixels.
 */
async function liftToLastStep(page: Page): Promise<number> {
  const last: unknown = await page.evaluate(LAST_STEP);
  const bottom = memberOf(last, "bottom");
  const viewBottom: unknown = await page.evaluate(
    'document.querySelector(".blocklySvg").getBoundingClientRect().bottom',
  );
  if (typeof bottom !== "number" || typeof viewBottom !== "number") {
    throw new Error("the rule's last step or the workspace has no box");
  }

  return Math.max(0, bottom + DROP_ROOM_PX - viewBottom);
}

function memberOf(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

/**
 * Bundles the block view for a blank page, with the library resolved to its sources and vanilla-extract's styles compiled, as the app's build compiles them.
 * @returns The script and the stylesheet.
 */
async function bundle(): Promise<{ readonly script: string; readonly styles: string }> {
  const result = await build({
    alias: { "@mearman/motes/document": join(ROOT, "src", "document", "index.ts") },
    bundle: true,
    define: {
      "import.meta.env.BASE_URL": JSON.stringify("/"),
      "process.env.NODE_ENV": JSON.stringify("production"),
    },
    entryPoints: [join(ROOT, "app", "e2e", "document-blocks-entry.tsx")],
    format: "iife",
    jsx: "automatic",
    outdir: join(ROOT, "app", "e2e", "bundle"),
    platform: "browser",
    plugins: [vanillaExtractPlugin()],
    target: "es2023",
    write: false,
  });
  const script = result.outputFiles.find((file) => file.path.endsWith(".js"))?.text;
  const styles = result.outputFiles.find((file) => file.path.endsWith(".css"))?.text;
  if (script === undefined || styles === undefined) {
    throw new Error("the bundle produced no script or no stylesheet");
  }

  return { script, styles };
}

const BUNDLE = bundle();

/**
 * Opens the block view of a document on a blank page.
 * @param page - The page.
 * @param scheme - The colour scheme to draw in.
 * @param document - The document, the Game of Life's unless told otherwise.
 * @returns The errors the page raises.
 */
async function open(
  page: Page,
  scheme: "dark" | "light",
  document: unknown = LIFE,
): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(`${error.message} ${error.stack ?? ""}`);
  });
  await page.setViewportSize(PAGE_SIZE);
  await page.goto("about:blank");
  // The page stands in for the app's, which names its language and has a title.
  await page.setContent(
    '<!doctype html><html lang="en"><head><title>Blocks</title></head><body></body></html>',
  );
  await page.evaluate(
    ([drawn, colours]) => {
      Reflect.set(globalThis, "motesDocument", drawn);
      Reflect.set(globalThis, "motesScheme", colours);
    },
    [document, scheme] as const,
  );
  const { script, styles } = await BUNDLE;
  await page.addStyleTag({ content: styles });
  await page.addScriptTag({ content: script });
  await expect(
    page.locator('[role="region"][data-drawing="false"] [data-id="model"]'),
    errors.join("\n"),
  ).toBeVisible();

  return errors;
}

async function probe(page: Page, expression: string): Promise<unknown> {
  return page.evaluate(`JSON.stringify(globalThis.motesBlocks.${expression})`);
}

function shot(name: string, engine: string): string {
  mkdirSync(SCREENSHOTS, { recursive: true });

  return join(SCREENSHOTS, `${engine}-document-blocks-${name}.png`);
}

for (const scheme of ["light", "dark"] as const) {
  test(`draws the Game of Life as blocks in the ${scheme} scheme, readable and with no accessibility violations`, async ({
    page,
  }, info) => {
    const errors = await open(page, scheme);
    await expect(page.locator('[data-id="b/setup"]')).toBeVisible();
    await expect(page.locator('[data-id="b/rules/0"]')).toBeVisible();
    await expect(page.locator('[data-id="outputs"]')).toBeVisible();
    const textHeight = await page.evaluate(
      "document.querySelector('[data-id=\"b/rules/0\"] .blocklyText').getBoundingClientRect().height",
    );
    expect(typeof textHeight === "number" && textHeight >= READABLE_TEXT_PX).toBe(true);
    await settleColours(page);
    await page.screenshot({ path: shot(scheme, info.project.name) });
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
    // Drawing the document, and laying out its hats, is not an edit.
    expect(await probe(page, "edits")).toBe("0");
    await page.getByRole("treeitem", { name: "Control" }).click();
    await expect(page.locator(".blocklyFlyout").first()).toBeVisible();
    await settleColours(page);
    await page.screenshot({ path: shot(`${scheme}-toolbox`, info.project.name) });
    expect(errors).toEqual([]);
  });
}

test("drops a block from the toolbox into a rule, updating the document, and undoes it", async ({
  page,
}, info) => {
  const errors = await open(page, "light");
  const before = await probe(page, "document.rules[0].body.length");
  // The rule opens at the workspace's left, where the toolbox's flyout opens over it, so the workspace is dragged right first, by its empty background below the rule, and up as far as brings the rule's last step and the room below it into view.
  const background = await emptyBackground(page);
  const lift = await liftToLastStep(page);
  await drag(page, background, { x: background.x + SCROLL_RIGHT_PX, y: background.y - lift });
  await page.getByRole("treeitem", { name: "Control" }).click();
  // The let block is near the top of the Control flyout, in view without scrolling it.
  const letBlock = page
    .locator(".blocklyFlyout .blocklyBlockCanvas > .blocklyDraggable")
    .filter({ has: page.locator(".blocklyText", { hasText: /^let$/u }) })
    .first();
  await expect(letBlock).toBeInViewport();
  const from = await letBlock.boundingBox();
  const last: unknown = await page.evaluate(LAST_STEP);
  const left = memberOf(last, "left");
  const bottom = memberOf(last, "bottom");
  if (from === null || typeof left !== "number" || typeof bottom !== "number") {
    throw new Error("the let block or the rule's last step has no box");
  }
  await page.screenshot({ path: shot("flyout", info.project.name) });
  await drag(
    page,
    { x: from.x + GRAB_PX, y: from.y + GRAB_PX },
    { x: left + GRAB_PX, y: bottom + DROP_BELOW_PX + GRAB_PX },
  );
  await page.screenshot({ path: shot("dropped", info.project.name) });
  await expect
    .poll(async () => probe(page, "document.rules[0].body.length"))
    .toBe(JSON.stringify(Number(before) + 1));
  expect(await probe(page, "document.rules[0].body.at(-1)")).toBe(
    JSON.stringify({ k: "let", name: "name", value: 0 }),
  );
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => probe(page, "document.rules[0].body.length")).toBe(before);
  expect(errors).toEqual([]);
});

test("builds a rule with the keyboard alone: a block from the toolbox put into the rule", async ({
  page,
}) => {
  const errors = await open(page, "light");
  const before = await probe(page, "document.rules[0].body.length");
  const focused = async (): Promise<string> => {
    const label: unknown = await page.evaluate(FOCUSED_LABEL);

    return typeof label === "string" ? label : "";
  };
  // Tab reaches the workspace after the tools; the workspace names how many stacks it holds.
  await expect
    .poll(
      async () => {
        await page.keyboard.press("Tab");

        return focused();
      },
      { timeout: TAB_HANG_GUARD_MS },
    )
    .toContain("stacks of blocks");
  // Each key is pressed only once the one before has taken effect, so the steps hold in an engine that handles a key's focus change after the next key arrives.
  const pressUntil = async (
    key: string,
    goal: string,
    reached: () => Promise<boolean>,
  ): Promise<void> => {
    await expect
      .poll(
        async () => {
          // What a press did is read on the next try, a moment later, once the engine has drawn it.
          if (await reached()) {
            return true;
          }
          await page.keyboard.press(key);

          return false;
        },
        {
          intervals: [PRESS_SETTLE_MS],
          message: `pressing ${key} to reach ${goal}`,
          timeout: PRESS_LIMIT * PRESS_SETTLE_MS,
        },
      )
      .toBe(true);
  };
  const labelled = (pattern: Readonly<RegExp>) => async (): Promise<boolean> =>
    pattern.test(await focused());
  // Down to the first stack's hat; T opens the toolbox; Down to Control and Right into its flyout; Down to let; Enter takes it into the workspace to be placed; Down until it marks a place in the rule, and Enter puts it there.
  await pressUntil("ArrowDown", "the first hat", labelled(/^Begin stack/u));
  await page.keyboard.press("t");
  await pressUntil("ArrowDown", "Control", labelled(/^Control/u));
  await pressUntil("ArrowRight", "the if block", labelled(/^if,/u));
  await pressUntil("ArrowDown", "the let block", labelled(/^let, name, be/u));
  await page.keyboard.press("Enter");
  await expect.poll(async () => page.evaluate(PLACING)).toBe(true);
  await pressUntil(
    "ArrowDown",
    "a place in the rule",
    async () => (await page.evaluate(MARKED_IN_RULE)) === true,
  );
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => probe(page, "document.rules[0].body.length"))
    .toBe(JSON.stringify(Number(before) + 1));
  expect(
    await probe(
      page,
      'document.rules[0].body.some((step) => step.k === "let" && step.name === "name")',
    ),
  ).toBe("true");
  expect(errors).toEqual([]);
});

test("marks a refused edit on its block, and clears the mark when the edit is undone", async ({
  page,
}) => {
  const errors = await open(page, "light");
  const rule = page.locator('[data-id="b/rules/0"]');
  const input = page.locator(".blocklyHtmlInput");
  // The first press on a block selects it, and a press on a field of the selected block opens the field's editor.
  await expect
    .poll(async () => {
      await rule.locator(".blocklyEditableField").first().click();

      return input.isVisible();
    })
    .toBe(true);
  await input.fill("Not a rule name");
  await input.press("Enter");
  await expect(rule.locator(".blocklyWarningIcon").first()).toBeVisible();
  expect(await probe(page, "diagnostics.length")).not.toBe("0");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => probe(page, "diagnostics.length")).toBe("0");
  await expect(rule.locator(".blocklyWarningIcon")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("opens a category of the toolbox with a tap", async ({ page }) => {
    const errors = await open(page, "light");
    await page.getByRole("treeitem", { name: "Random" }).tap();
    await expect(
      page.locator(".blocklyFlyout .blocklyText", { hasText: /^chance$/u }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test("finds a block by its text", async ({ page }) => {
  const errors = await open(page, "light");
  await page.getByRole("button", { name: "Find a block" }).click();
  const search = page.locator(".blockly-ws-search input");
  await search.fill("neighbours");
  await search.press("Enter");
  await expect(page.locator(".blockly-ws-search-current")).toHaveCount(1);
  expect(errors).toEqual([]);
});

/** Run in the page before the view: does something to the workspace in the task that shows its first hats, and notes how the drawing stood just before and just after. Page script, as text. */
const actWhenShown = (act: string): string => `
new MutationObserver((_, observer) => {
  const host = document.querySelector('[role="region"][aria-label="Block workspace"]');
  if (host?.dataset.drawing === "rest") {
    observer.disconnect();
    const before = host.dataset.drawing;
    const background = host.querySelector(".blocklyMainBackground");
    ${act}
    globalThis.drawingAround = [before, host.dataset.drawing];
  }
}).observe(document, { attributeFilter: ["data-drawing"], attributes: true, childList: true, subtree: true })`;

/** What a reader does to start working on the blocks: a press, a key and the focus arriving. */
const FIRST_ACTS = [
  [
    "a press",
    `background.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, pointerType: "mouse" }));
    background.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, pointerType: "mouse" }));`,
  ],
  [
    "a key",
    `background.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Shift", keyCode: 16 }));`,
  ],
  ["the focus", `background.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));`],
] as const;

for (const [name, act] of FIRST_ACTS) {
  test(`${name} while hats are still to be drawn draws them first, so an edit then changes only what it edits`, async ({
    page,
  }) => {
    await page.goto("about:blank");
    await page.addInitScript(actWhenShown(act));
    const errors = await open(page, "light", PLANET);
    // The workspace was whole before the act reached it: an edit read back from part of it would drop every hat not drawn yet from the document.
    expect(await page.evaluate("globalThis.drawingAround")).toEqual(["rest", "false"]);
    const before = await probe(page, "document");
    const salt = page.locator('[id^="b/setup_field"].blocklyEditableField').first();
    const input = page.locator(".blocklyHtmlInput");
    await expect
      .poll(async () => {
        await salt.click();

        return input.isVisible();
      })
      .toBe(true);
    await input.fill(String(NEW_SALT));
    await input.press("Enter");
    await expect.poll(async () => probe(page, "document.setup.salt")).toBe(String(NEW_SALT));
    const after = await probe(page, "document");
    if (typeof before !== "string" || typeof after !== "string") {
      throw new Error("the page gave no document");
    }
    const salted = memberOf(memberOf(JSON.parse(before), "setup"), "salt");
    expect(after.replace(`"salt":${String(NEW_SALT)}`, `"salt":${String(salted)}`)).toBe(before);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => probe(page, "document")).toBe(before);
    expect(errors).toEqual([]);
  });
}
