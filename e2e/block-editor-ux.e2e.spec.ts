import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";
import { violations } from "./support/axe.ts";
import { settleColours } from "./support/settle.ts";
import { FIRST_FRAME } from "../app/src/editor/framing.ts";
import { CATEGORY_LABELS, CATEGORY_ORDER } from "../app/src/theme/block-categories.ts";
import { BLOCK_TEXT_MIN_PX, drawnScale } from "./support/blocks-type.ts";
import { moveSource } from "./support/dock.ts";
import { showOnly, showView, viewFrame } from "./support/views.ts";

/** A window wide enough for the blocks beside the world. */
const WIDE = { height: 1080, width: 1920 };
const SCHEMES = ["light", "dark"] as const;
/** Opening the model page and drawing the blocks on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How far one press of a zoom button may move the text's size, as a ratio: it must change, and not by a jump that loses the reader's place. */
const ZOOM_RATIO_MAX = 1.5;

/** How far inside a toolbox block's corner it is grabbed, and how far from the workspace's right and bottom edges it is dropped, in pixels. */
const GRAB_PX = 8;
const DROP_RIGHT_PX = 120;
const DROP_UP_PX = 80;

/**
 * Opens the Game of Life with the blocks the only view.
 * @param page - The page.
 * @param scheme - The colour scheme to draw in.
 */
async function openBlocks(page: Page, scheme: (typeof SCHEMES)[number]): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/life");
  await showOnly(page, "Blocks");
}

/**
 * The height in pixels of the smallest block text drawn in the window.
 * @param page - The page.
 * @returns The height of the shortest visible text.
 */
async function smallestText(page: Page): Promise<number> {
  return Number(
    await page.evaluate(`(() => {
      const heights = [...document.querySelectorAll('section[aria-label="Blocks"] .blocklyText')]
        .map((text) => text.getBoundingClientRect())
        .filter((box) => box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight)
        .map((box) => box.height);
      return Math.min(...heights);
    })()`),
  );
}

for (const scheme of SCHEMES) {
  test(`the blocks' text is readable at the first frame in the ${scheme} scheme`, async ({
    page,
  }) => {
    await openBlocks(page, scheme);
    await settleColours(page);
    // The first visit's own scale is measured: at this window the first screen is wider than the view, so the least scale holds, and the type drawn at it is as large as the least size a block's text reads at.
    const scale = await drawnScale(page);
    expect(scale).toBeGreaterThanOrEqual(FIRST_FRAME.minScale);
    expect(scale).toBeLessThanOrEqual(FIRST_FRAME.maxScale);
    expect(await smallestText(page)).toBeGreaterThanOrEqual(BLOCK_TEXT_MIN_PX);
  });
}

test("the hats are laid out at whole positions, as the document keeps them, so drawing a model moves none", async ({
  page,
}) => {
  await openBlocks(page, "light");
  await expect(page.locator('[data-document="life"][data-ready="true"]')).toBeAttached({
    timeout: OPEN_MS,
  });
  const hats = await page
    .locator(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas > .blocklyDraggable")
    .all();
  const positions = await Promise.all(hats.map(async (hat) => hat.getAttribute("transform")));
  expect(positions.length).toBeGreaterThan(1);
  const whole = /^translate\(-?\d+, ?-?\d+\)$/u;
  expect(positions.filter((position) => position === null || !whole.test(position))).toEqual([]);
});

/** The pages whose toolbox is checked: a registered model, and a new block model, which starts from no blocks but its own few. */
const TOOLBOX_PAGES = [
  { address: "/#/model/hex-trails", name: "a registered model" },
  { address: "/#/new", name: "a new block model" },
] as const;

for (const scheme of SCHEMES) {
  for (const { address, name } of TOOLBOX_PAGES) {
    test(`every category of the toolbox opens with no accessibility violations on ${name} in the ${scheme} scheme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(WIDE);
      await page.goto(address);
      await showOnly(page, "Blocks");
      await expect(page.locator('[data-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
      const found = await CATEGORY_ORDER.reduce<Promise<readonly string[]>>(
        async (previous, category) => {
          const earlier = await previous;
          const label = CATEGORY_LABELS[category];
          await page.getByRole("treeitem", { exact: true, name: label }).click();
          await expect(
            page.getByRole("listbox", { exact: true, name: `${label} blocks` }),
          ).toBeVisible();
          await settleColours(page);
          const here = await violations(page, 'section[aria-label="Blocks"]');

          return [...earlier, ...here.map((violation) => `${label}: ${violation}`)];
        },
        Promise.resolve([]),
      );
      expect(found).toEqual([]);
    });
  }
}

/** How far from the workspace's right and bottom edges the empty background is looked for, and how far the workspace is dragged right to clear the toolbox's flyout, in pixels. */
const BACKGROUND_INSET_PX = 40;
const SCROLL_RIGHT_PX = 300;
/** How far below the lowest step of a rule a dropped block's top edge lands: well inside Blockly's snapping radius. */
const DROP_BELOW_PX = 6;
/** The room the dropped block needs below the rule's last step, in CSS pixels: a let block's height and the drop's offset, with a margin. */
const DROP_ROOM_PX = 120;
/** How long the drop is left before undo is pressed: several times the view's own settle period (120 ms), in milliseconds. */
const EDIT_SETTLE_WAIT_MS = 600;
/** A point on the page, in pixels. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/** Where a box is in the window, in pixels. */
interface Box extends Point {
  readonly height: number;
  readonly width: number;
}

/**
 * Drags with the pointer from one point to another in steps, as a hand does.
 * @param page - The page.
 * @param from - Where the pointer grabs.
 * @param to - Where it lets go.
 */
async function dragPointer(page: Page, from: Point, to: Point): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + GRAB_PX, from.y + GRAB_PX, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

/** How far apart the points are tried in looking for the workspace's empty background, in pixels. */
const BACKGROUND_STEP_PX = 10;

/**
 * Finds a point of the workspace's empty background in a column, looking up from near its foot, so a drag from it moves the workspace and not a block or the shadow of a socket.
 * @param page - A page with the blocks drawn.
 * @param area - The workspace's box.
 * @param x - The column, in window pixels.
 * @returns The point.
 */
async function emptyBackground(page: Page, area: Box, x: number): Promise<Point> {
  const y: unknown = await page.evaluate(`(() => {
    for (let y = ${String(area.y + area.height - BACKGROUND_INSET_PX)}; y > ${String(area.y)}; y -= ${String(BACKGROUND_STEP_PX)}) {
      const hit = document.elementFromPoint(${String(x)}, y);
      if (hit !== null && hit.classList.contains("blocklyMainBackground")) return y;
    }
    return null;
  })()`);
  if (typeof y !== "number") {
    throw new TypeError("the workspace has no empty background in the column");
  }

  return { x, y };
}

/** How far the middle of the blocks may be from the middle of the workspace's visible area once centred, in pixels, for rounding and the scrollbars' share of the area. */
const CENTRED_WITHIN_PX = 40;

/**
 * How far the middle of the drawn blocks is from the middle of the area they are drawn in beside the toolbox.
 * @param page - A page with the blocks drawn.
 * @returns The distance in pixels.
 */
async function centreOffset(page: Page): Promise<number> {
  return Number(
    await page.evaluate(`(() => {
      const svg = document.querySelector('section[aria-label="Blocks"] .blocklySvg').getBoundingClientRect();
      const toolbox = document.querySelector('section[aria-label="Blocks"] .blocklyToolbox');
      const left = toolbox === null ? svg.left : toolbox.getBoundingClientRect().right;
      const boxes = [...document.querySelectorAll('section[aria-label="Blocks"] .blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas > .blocklyDraggable')].map((block) => block.getBoundingClientRect());
      const blocksX = (Math.min(...boxes.map((box) => box.left)) + Math.max(...boxes.map((box) => box.right))) / 2;
      const blocksY = (Math.min(...boxes.map((box) => box.top)) + Math.max(...boxes.map((box) => box.bottom))) / 2;
      return Math.hypot(blocksX - (left + svg.right) / 2, blocksY - (svg.top + svg.bottom) / 2);
    })()`),
  );
}

/** One turn of the wheel, in pixels. */
const WHEEL_PX = 100;

/**
 * How far down the window the highest of the program's blocks starts.
 * @param page - A page with the blocks drawn.
 * @returns The distance in whole pixels.
 */
async function blocksTop(page: Page): Promise<number> {
  return Number(
    await page.evaluate(`(() => {
      const boxes = [...document.querySelectorAll('section[aria-label="Blocks"] .blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas > .blocklyDraggable')].map((block) => block.getBoundingClientRect().top);
      return Math.round(Math.min(...boxes));
    })()`),
  );
}

/**
 * How many of the program's blocks show in the workspace.
 * @param page - A page with the blocks drawn.
 * @returns The count of blocks at least partly inside the workspace.
 */
async function blocksInView(page: Page): Promise<number> {
  return Number(
    await page.evaluate(`(() => {
      const area = document.querySelector('section[aria-label="Blocks"] .blocklySvg').getBoundingClientRect();
      return [...document.querySelectorAll('section[aria-label="Blocks"] .blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas .blocklyDraggable > .blocklyPath')].filter((block) => {
        const box = block.getBoundingClientRect();
        return box.right > area.left && box.left < area.right && box.bottom > area.top && box.top < area.bottom;
      }).length;
    })()`),
  );
}

test("the zoom buttons scale the blocks both ways and the centre button keeps them in view", async ({
  page,
}) => {
  await openBlocks(page, "light");
  const blocks = viewFrame(page, "Blocks");
  const before = await smallestText(page);
  await blocks.getByRole("button", { name: "Zoom in" }).click();
  const larger = await smallestText(page);
  expect(larger).toBeGreaterThan(before);
  expect(larger / before).toBeLessThanOrEqual(ZOOM_RATIO_MAX);
  await blocks.getByRole("button", { name: "Zoom out" }).click();
  await blocks.getByRole("button", { name: "Zoom out" }).click();
  expect(await smallestText(page)).toBeLessThan(before);
  // The blocks are scrolled away from the middle of the workspace first, so a centre button that does nothing leaves them where they were.
  const area = await blocks
    .getByRole("region", { exact: true, name: "Block workspace" })
    .boundingBox();
  if (area === null) {
    throw new Error("the workspace is not laid out");
  }
  const background = await emptyBackground(page, area, area.x + area.width - BACKGROUND_INSET_PX);
  await dragPointer(page, background, {
    x: background.x - area.width / 2,
    y: background.y - area.height / 2,
  });
  const away = await centreOffset(page);
  expect(away).toBeGreaterThan(CENTRED_WITHIN_PX);
  await blocks.getByRole("button", { name: "Centre the blocks" }).click();
  await expect.poll(async () => centreOffset(page)).toBeLessThanOrEqual(CENTRED_WITHIN_PX);
  // The column of hats is taller than the workspace, so centring it shows those of its middle.
  await expect.poll(async () => blocksInView(page)).toBeGreaterThan(0);
  // The wheel scrolls the blocks at the size they are, as it does any page.
  const [size, top] = [await smallestText(page), await blocksTop(page)];
  await page.mouse.move(background.x, background.y);
  await page.mouse.wheel(0, WHEEL_PX);
  await expect.poll(async () => blocksTop(page)).toBe(top - WHEEL_PX);
  expect(await smallestText(page)).toBe(size);
});

test("a block dragged from the toolbox lands in the workspace and undo takes it away", async ({
  page,
}) => {
  await openBlocks(page, "light");
  const blocks = viewFrame(page, "Blocks");
  // The program's own blocks, not the toolbox's flyout, whose blocks stay in the page while it is open.
  const count = async (): Promise<number> =>
    blocks
      .locator(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas .blocklyDraggable")
      .count();
  const before = await count();
  await blocks.locator(".blocklyToolboxCategory, .blocklyTreeRow").first().click();
  const flyout = page.locator(".blocklyFlyout .blocklyDraggable").first();
  await expect(flyout).toBeVisible({ timeout: OPEN_MS });
  const from = await flyout.boundingBox();
  const area = await blocks
    .getByRole("region", { exact: true, name: "Block workspace" })
    .boundingBox();
  if (from === null || area === null) {
    throw new Error("the toolbox block or the workspace is not laid out");
  }
  await page.mouse.move(from.x + GRAB_PX, from.y + GRAB_PX);
  await page.mouse.down();
  // The flyout closes as the drag leaves it; the drop is in the workspace's empty lower right.
  await page.mouse.move(area.x + area.width - DROP_RIGHT_PX, area.y + area.height - DROP_UP_PX, {
    steps: 12,
  });
  await page.mouse.up();
  await expect.poll(count).toBeGreaterThan(before);
  await blocks.getByRole("button", { name: "Undo" }).click();
  await expect.poll(count).toBe(before);
});

/**
 * The text each block the search marked holds of its own, not counting the blocks inside it.
 * @param page - The page.
 * @returns One text for each marked block.
 */
async function markedTexts(page: Page): Promise<readonly string[]> {
  const texts: unknown = await page.evaluate(`(() => {
    const marked = [...document.querySelectorAll('section[aria-label="Blocks"] path.blockly-ws-search-highlight')];
    return marked.map((path) => {
      const block = path.closest(".blocklyDraggable");
      return [...block.querySelectorAll(".blocklyText")]
        .filter((text) => text.closest(".blocklyDraggable") === block)
        .map((text) => text.textContent)
        .join(" ");
    });
  })()`);

  return Array.isArray(texts) ? texts.map(String) : [];
}

test("find opens a search over the blocks, marks the blocks whose text matches and no others, and closes with Escape", async ({
  page,
}) => {
  await openBlocks(page, "light");
  const blocks = viewFrame(page, "Blocks");
  await blocks.getByRole("button", { name: "Find" }).click();
  const search = page.locator(".blockly-ws-search input").first();
  await expect(search).toBeVisible();
  await search.fill("salt");
  await expect.poll(async () => (await markedTexts(page)).length).toBeGreaterThan(0);
  const matched = await markedTexts(page);
  expect(matched.filter((text) => !/salt/iu.test(text))).toEqual([]);
  await expect(blocks.locator(".blockly-ws-search-current").first()).toBeAttached();
  // A query nothing holds marks nothing, so the marks above come from the query and not from the search being open.
  await search.fill("zzqqxx");
  await expect.poll(async () => (await markedTexts(page)).length).toBe(0);
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
  expect(await markedTexts(page)).toEqual([]);
});

test("Ctrl+F with the focus in the block editor opens the search", async ({ page }) => {
  await openBlocks(page, "light");
  const blocks = viewFrame(page, "Blocks");
  await expect(blocks.locator(".blocklyDraggable").first()).toBeVisible({ timeout: OPEN_MS });
  // The toolbox's first category takes the focus inside the editor without touching a block: a click on a block's field opens that field's menu or editor, which takes the chord, and the workspace's background may be covered by blocks.
  await blocks.locator(".blocklyToolboxCategory, .blocklyTreeRow").first().click();
  await page.keyboard.press("Control+f");
  await expect(page.locator(".blockly-ws-search input").first()).toBeVisible();
});

test("the Find tool is reached with Tab alone and opens the search with Enter", async ({
  page,
}) => {
  await openBlocks(page, "light");
  const blocks = viewFrame(page, "Blocks");
  await expect(blocks.locator(".blocklyDraggable").first()).toBeVisible({ timeout: OPEN_MS });
  const find = blocks.getByRole("button", { name: "Find" });
  // Redo is the tool before Find in the toolbar, so one press of Tab from it lands on Find.
  await blocks.getByRole("button", { name: "Redo" }).focus();
  await page.keyboard.press("Tab");
  await expect(find).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".blockly-ws-search input").first()).toBeVisible();
});

/** Run in the page: the left edge and the bottom of the lowest step of the first rule. */
const LAST_STEP = `(() => {
  const steps = [...document.querySelectorAll('section[aria-label="Blocks"] [data-id^="b/rules/0/body/"]')].filter((element) => /^b\\/rules\\/0\\/body\\/\\d+$/u.test(element.getAttribute("data-id")));
  const boxes = steps.map((element) => element.getBoundingClientRect());
  const lowest = boxes.reduce((low, box) => (box.bottom > low.bottom ? box : low));
  return { bottom: lowest.bottom, left: lowest.left };
})()`;

test("a block dragged from the toolbox into a rule joins the program and undo takes it out", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/life");
  await expect(page.getByRole("button", { name: "Move Source" })).toBeVisible({ timeout: OPEN_MS });
  await moveSource(page, "main");
  await showView(page, "Blocks");
  await showView(page, "TypeScript");
  const blocks = viewFrame(page, "Blocks");
  // The program's own blocks, not the toolbox's flyout, whose blocks stay in the page while it is open, and not the shadows under its sockets, which Blockly draws again as a socket changes.
  const count = async (): Promise<number> =>
    blocks
      .locator(
        ".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas .blocklyDraggable:not(.blocklyShadow)",
      )
      .count();
  const area = await blocks
    .getByRole("region", { exact: true, name: "Block workspace" })
    .boundingBox();
  if (area === null) {
    throw new Error("the workspace is not laid out");
  }
  const lets = (): Locator =>
    blocks
      .locator(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas .blocklyText")
      .filter({ hasText: /^let$/u });
  // The document the blocks edit, as the TypeScript view shows it: a block dropped into the program is reported to the document and printed in the code, and undo takes it out of both.
  const source = page
    .getByRole("region", { name: "Model editor" })
    .getByRole("textbox", { name: "TypeScript" });
  const sourceBefore = await source.innerText();
  const before = await count();
  const letsBefore = await lets().count();
  // The rule opens at the workspace's left, where the flyout opens over it, so the workspace is dragged right first by its empty lower right.
  const background = await emptyBackground(
    page,
    area,
    area.x + area.width - BACKGROUND_INSET_PX - SCROLL_RIGHT_PX,
  );
  // The workspace is also dragged up as far as brings the rule's last step, and the room a block dropped under it needs, into view.
  const lowest: unknown = await page.evaluate(LAST_STEP);
  const lowestBottom =
    typeof lowest === "object" && lowest !== null && "bottom" in lowest
      ? Number(lowest.bottom)
      : NaN;
  if (Number.isNaN(lowestBottom)) {
    throw new Error("the rule's last step has no box");
  }
  const lift = Math.max(0, lowestBottom + DROP_ROOM_PX - (area.y + area.height));
  await dragPointer(page, background, {
    x: background.x + SCROLL_RIGHT_PX,
    y: background.y - lift,
  });
  await blocks.getByRole("treeitem", { name: "Control" }).click();
  const letBlock = page
    .locator(".blocklyFlyout .blocklyBlockCanvas > .blocklyDraggable")
    .filter({ has: page.locator(".blocklyText", { hasText: /^let$/u }) })
    .first();
  await expect(letBlock).toBeInViewport();
  const from = await letBlock.boundingBox();
  const last: unknown = await page.evaluate(LAST_STEP);
  const left =
    typeof last === "object" && last !== null && "left" in last ? Number(last.left) : NaN;
  const bottom =
    typeof last === "object" && last !== null && "bottom" in last ? Number(last.bottom) : NaN;
  if (from === null || Number.isNaN(left) || Number.isNaN(bottom)) {
    throw new Error("the let block or the rule's last step has no box");
  }
  await dragPointer(
    page,
    { x: from.x + GRAB_PX, y: from.y + GRAB_PX },
    { x: left + GRAB_PX, y: bottom + DROP_BELOW_PX + GRAB_PX },
  );
  // The view reads the workspace back once its edits have been still for a moment, so an undo pressed inside that moment is read back with the drop already taken out.
  await page.waitForTimeout(EDIT_SETTLE_WAIT_MS);
  // The dropped let block, with the shadow of its value, joins the program.
  await expect.poll(count).toBeGreaterThan(before);
  await expect(lets()).toHaveCount(letsBefore + 1);
  await expect(source).not.toHaveText(sourceBefore, { useInnerText: true });
  await blocks.getByRole("button", { name: "Undo" }).click();
  await expect.poll(count).toBe(before);
  await expect(lets()).toHaveCount(letsBefore);
  await expect(source).toHaveText(sourceBefore, { useInnerText: true });
});
