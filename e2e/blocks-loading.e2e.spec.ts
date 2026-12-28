import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";

/** The largest model's document, drawn hat by hat over seconds, so the loading state is on screen long enough to read. */
const LARGEST = "#/model/heavens-river";
const WINDOW = { height: 900, width: 1440 } as const;
/** How soon after the blocks view opens its loading state must show, in milliseconds. */
const SHOWN_WITHIN_MS = 1000;
/** A lazily loaded page on a loaded machine is slow to open; this only guards against a hang. */
const PAGE_OPEN_MS = 60_000;
/** How often the page is read while the hats are drawn, in milliseconds: often enough to see the bar move between hats. */
const POLL_MS = 50;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** What the status says for as long as the hats are drawn. */
const WORDS = "Drawing the blocks";
const PERCENT = 100;

/** The blocks' drawing as the page shows it at one moment. */
interface Drawing {
  /** The hats drawn. */
  readonly hats: number;
  /** The share of the hats the bar shows, in percent, or undefined once it has gone. */
  readonly share: number | undefined;
  /** Whether the bar and its words are inside the workspace's frame. */
  readonly within: boolean;
  /** What the status says, or undefined once it has gone. */
  readonly words: string | undefined;
}

/** Run in the page: a {@link Drawing}. Page script, as text. */
const DRAWING = `(() => {
  const host = document.querySelector('div[role="region"][aria-label="Block workspace"]');
  const frame = host.parentElement;
  const bar = frame.querySelector('[role="progressbar"]');
  // The frame holds other statuses, so this is the one beside the bar.
  const words = bar === null ? null : bar.closest(':has(> [role="status"])').querySelector(':scope > [role="status"]');
  const box = frame.getBoundingClientRect();
  const inside = (element) => {
    const { left, right } = element.getBoundingClientRect();
    return left >= box.left && right <= box.right;
  };
  return {
    hats: host.querySelectorAll(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas > .blocklyDraggable").length,
    share: bar === null ? undefined : Number(bar.getAttribute("aria-valuenow")),
    within: bar === null || (inside(bar) && inside(words) && words.scrollWidth <= box.width),
    words: words === null ? undefined : words.textContent,
  };
})()`;

/** The property of the page's window that {@link WATCH_WHOLE} leaves its reading in. */
const AS_WHOLE = "drawingAsWhole";

/** Run in the page: keeps a {@link Drawing} of the moment the blocks are whole, read as the task that draws the last hat ends, which a poll from outside the page meets only by chance. Page script, as text. */
const WATCH_WHOLE = `(() => {
  const host = document.querySelector('div[role="region"][aria-label="Block workspace"]');
  const observer = new MutationObserver(() => {
    if (host.dataset.drawing === "false") {
      observer.disconnect();
      window.${AS_WHOLE} = ${DRAWING};
    }
  });
  observer.observe(host, { attributeFilter: ["data-drawing"] });
})()`;

/**
 * Reads how the drawing of the blocks stands.
 * @param page - The page.
 * @returns The drawing.
 */
async function drawingOf(page: Page): Promise<Drawing> {
  return page.evaluate<Drawing>(DRAWING);
}

/**
 * Opens the largest model and returns the blocks host and the status that names the blocks, as soon as the host is in the page.
 * @param page - The page.
 * @returns The host and the status.
 */
async function openLargest(page: Page): Promise<{ host: Locator; status: Locator }> {
  await page.setViewportSize(WINDOW);
  await page.goto(`/${LARGEST}`);
  const host = page.locator('div[role="region"][aria-label="Block workspace"]');
  await host.waitFor({ state: "attached", timeout: PAGE_OPEN_MS });

  return { host, status: page.getByRole("status").filter({ hasText: "Drawing the blocks" }) };
}

test("a status naming the blocks shows within a second of the blocks view opening, counts the hats and goes when the blocks are whole", async ({
  page,
}) => {
  const { host, status } = await openLargest(page);
  await expect(status).toBeVisible({ timeout: SHOWN_WITHIN_MS });
  await expect(status).toHaveText(WORDS);
  await page.evaluate(WATCH_WHOLE);
  const seen: Drawing[] = [];
  await expect
    .poll(
      async () => {
        const drawing = await drawingOf(page);
        if (drawing.share !== undefined) {
          seen.push(drawing);
        }

        return host.getAttribute("data-drawing");
      },
      { intervals: [POLL_MS], timeout: PAGE_OPEN_MS },
    )
    .toBe("false");
  // Hats are drawn one at a time, so the bar moves: one that stood still would leave a long draw looking stuck.
  expect(new Set(seen.map(({ share }) => share)).size).toBeGreaterThan(1);
  // A status is read out each time its words change, so they do not change at each hat.
  expect([...new Set(seen.map(({ words }) => words))]).toEqual([WORDS]);
  expect(seen.filter(({ within }) => !within)).toEqual([]);
  // The bar shows the hats that are drawn, not those that were before the last step.
  const { hats: total } = await drawingOf(page);
  const asWhole = await page.evaluate<Drawing>(`window.${AS_WHOLE}`);
  expect(asWhole.hats).toBe(total);
  expect(
    [...seen, asWhole].filter(
      ({ hats, share }) => share !== undefined && Math.abs(share - (hats / total) * PERCENT) > 1,
    ),
  ).toEqual([]);
  await expect(status).toHaveCount(0);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the loading status has no accessibility violation, contrast included, in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const { status } = await openLargest(page);
    await expect(status).toBeVisible({ timeout: SHOWN_WITHIN_MS });
    const results = await new AxeBuilder({ page })
      .include('[role="status"]')
      .withTags(WCAG_TAGS)
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

test("the loading status is visible when the browser draws with the user's own colours", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  const { status } = await openLargest(page);
  await expect(status).toBeVisible({ timeout: SHOWN_WITHIN_MS });
  await expect(status).toHaveText(WORDS);
});
