import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { listModels } from "@mearman/motes-wasm";
import { test } from "./support/stall-diagnostics.ts";

const SCHEMES = ["light", "dark"] as const;
/** The desktop window the stage draws its plot under the world in, and the bottom dock the Plots panel opens in. */
const DESKTOP = { height: 900, width: 1440 };
/** A phone, where the Plots panel is a tab under the world and the stage draws no plot. */
const PHONE = { height: 812, width: 375 };
/** How many ticks the model runs before its plots are read: as long as a visitor watching a run reads the plot after, which the reported overlap was seen at. */
const TICKS = 80;
/** Running the heaviest model to {@link TICKS} in an engine drawing without a GPU; this only guards against a hang. */
const RUN_MS = 300_000;
/** Opening a model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The page waits a check makes besides the run: the model's page, then the plots on the stage, in the Plots panel and in the phone's tab, and the palette's commands. */
const WAITS_BESIDES_RUN = 5;
/** What one model's check may take: its run, then each other wait at its own limit; this only guards against a hang, and replaces a multiple of the default limit, which a check may not ask for. */
const CHECK_MS = RUN_MS + WAITS_BESIDES_RUN * OPEN_MS;
/** How far two labels' boxes may share an edge, in pixels, for the rounding of their positions. */
const EDGE_PX = 0.5;
/** The labels each plotted series draws at least: its name and its scale. */
const LABELS_PER_SERIES = 2;

/** The box of one run of text in a plot, in the page's pixels. */
interface Label {
  readonly text: string;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** What one reading of the page's plots found: the box of every run of text drawn in a plot, and how many series were plotted. */
interface Reading {
  readonly labels: readonly Label[];
  readonly series: number;
}

/**
 * Reads every run of text drawn in the page's plots, as the boxes of its glyphs (a `Range`'s client rectangles, so a label in a wider element is measured by the text it draws, not by its element). A run hidden from view, or clipped to nothing for assistive technology alone, draws nothing and is not read. Page script, as text: the checks are compiled without the DOM's types.
 * @returns The page script.
 */
function readLabels(): string {
  return `(() => {
    const labels = [];
    let series = 0;
    for (const figure of document.querySelectorAll("figure")) {
      const rows = figure.querySelectorAll("[data-series]");
      if (rows.length === 0 || figure.getClientRects().length === 0) continue;
      series += rows.length;
      const walker = document.createTreeWalker(figure, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node.data.trim();
        if (text === "") continue;
        // What the text's ancestors leave of it: an ancestor that hides its overflow (as the stage's plot area, or text kept for assistive technology alone in a box of one pixel) draws only what falls inside it. One that scrolls, as a panel does, hides nothing that scrolling cannot bring into view, so neither it nor anything around it clips the text here.
        let clip = { bottom: Infinity, left: -Infinity, right: Infinity, top: -Infinity };
        for (let holder = node.parentElement; holder !== null; holder = holder.parentElement) {
          const style = getComputedStyle(holder);
          if (["auto", "scroll"].includes(style.overflowX) || ["auto", "scroll"].includes(style.overflowY)) break;
          const hides = (overflow) => overflow === "hidden" || overflow === "clip";
          if (!hides(style.overflowX) && !hides(style.overflowY) && style.clipPath === "none" && style.clip === "auto") continue;
          const edge = holder.getBoundingClientRect();
          clip = { bottom: Math.min(clip.bottom, edge.bottom), left: Math.max(clip.left, edge.left), right: Math.min(clip.right, edge.right), top: Math.max(clip.top, edge.top) };
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const box of range.getClientRects()) {
          const drawn = { bottom: Math.min(box.bottom, clip.bottom), left: Math.max(box.left, clip.left), right: Math.min(box.right, clip.right), top: Math.max(box.top, clip.top) };
          if (drawn.right - drawn.left <= 1 || drawn.bottom - drawn.top <= 1) continue;
          labels.push({ ...drawn, text });
        }
      }
    }
    return { labels, series };
  })()`;
}

/**
 * Every pair of labels whose boxes overlap by more than the rounding of their edges.
 * @param labels - The labels.
 * @returns One line for each overlapping pair.
 */
function overlaps(labels: readonly Label[]): readonly string[] {
  const found: string[] = [];
  for (const [index, one] of labels.entries()) {
    for (const other of labels.slice(index + 1)) {
      const across = Math.min(one.right, other.right) - Math.max(one.left, other.left);
      const down = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
      if (across > EDGE_PX && down > EDGE_PX) {
        found.push(
          `${JSON.stringify(one.text)} and ${JSON.stringify(other.text)} overlap by ${across.toFixed(1)}x${down.toFixed(1)}px`,
        );
      }
    }
  }

  return found;
}

/**
 * Reads the plots on the page in each colour scheme and says which labels overlap, after checking that the plots read held a label for every series.
 * @param page - The page, with the plots to read shown.
 * @param where - What the reading is of, for the failure's message.
 * @returns One line for each overlap found, naming the scheme and where.
 */
async function overlapsInEachScheme(page: Page, where: string): Promise<readonly string[]> {
  // The schemes are read one after the other, since each changes the one page.
  return SCHEMES.reduce<Promise<readonly string[]>>(async (previous, scheme) => {
    const found = await previous;
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", scheme);
    const reading = await page.evaluate<Reading>(readLabels());
    expect(reading.series, `${where} in the ${scheme} scheme plots a series`).toBeGreaterThan(0);
    expect(
      reading.labels.length,
      `${where} in the ${scheme} scheme draws the labels of its series`,
    ).toBeGreaterThanOrEqual(reading.series * LABELS_PER_SERIES);

    return [...found, ...overlaps(reading.labels).map((line) => `${where}, ${scheme}: ${line}`)];
  }, Promise.resolve([]));
}

/**
 * Runs a command from the palette, opened from its button.
 * @param page - The page.
 * @param label - The command's label.
 */
async function runCommand(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "Search commands and models" }).click();
  const search = page.getByRole("textbox", { name: "Search commands and models" });
  await search.fill(label);
  await page.keyboard.press("Enter");
  await expect(search).toBeHidden();
}

for (const model of listModels()) {
  test(
    `no two labels of ${model.title}'s plots overlap on a desktop and a phone, in either scheme`,
    { tag: "@plot-labels" },
    async ({ page }) => {
      // The heaviest models take most of a second a tick in a browser drawing without a GPU, so the run before the reading takes several times a check's usual length.
      test.setTimeout(CHECK_MS);
      await page.setViewportSize(DESKTOP);
      await page.goto(`/#/model/${model.id}`);
      const play = page.getByRole("button", { exact: true, name: "Play" });
      await expect(play).toBeEnabled({ timeout: OPEN_MS });
      // The model runs long enough for its series to move apart from where they started, so each plot's scale holds a greatest value above a least, as a run left playing does; a model that stops sooner is read where it stopped.
      await play.click();
      const pause = page.getByRole("button", { exact: true, name: "Pause" });
      await expect(pause).toBeVisible();
      const status = page.getByRole("contentinfo", { name: "Status bar" });
      await expect
        .poll(
          async () => {
            const tick = /Tick ([\d,]+)/u.exec(await status.innerText())?.[1]?.replaceAll(",", "");

            return (await play.isVisible()) || Number(tick) >= TICKS;
          },
          { timeout: RUN_MS },
        )
        .toBe(true);
      if (await pause.isVisible()) {
        await pause.click();
      }
      await expect(play).toBeVisible();
      const found: string[] = [];

      // The stage draws its plot under the world only where the whole of it fits, so on a desktop it is read where it is drawn, and the Plots panel, which always draws it, is read in the bottom dock.
      if (await page.locator("figure [data-series]").first().isVisible()) {
        found.push(...(await overlapsInEachScheme(page, "the stage at 1440x900")));
      }
      await runCommand(page, "Show the plots");
      const bottom = page.getByRole("region", { name: "Bottom panel" });
      await expect(bottom.locator("figure [data-series]").first()).toBeVisible();
      found.push(...(await overlapsInEachScheme(page, "the Plots panel at 1440x900")));
      await runCommand(page, "Hide the bottom panel");

      await page.setViewportSize(PHONE);
      await page.getByRole("tab", { name: "Plots", exact: true }).click();
      await expect(page.locator("figure [data-series]").first()).toBeVisible();
      found.push(...(await overlapsInEachScheme(page, "the Plots tab at 375x812")));

      expect(found).toEqual([]);
    },
  );
}
