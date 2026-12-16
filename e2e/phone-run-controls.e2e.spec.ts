import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** A phone. */
const PHONE = { height: 812, width: 375 } as const;
/** Opening a model on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The most rows the run controls take on a phone: the transport and the seed, then the tick and the speed. */
const MAX_ROWS = 2;
/** How far apart, in pixels, the middles of two controls on one row may be. */
const ROW_TOLERANCE_PX = 8;
/** The least share of the tick scrubber's width the speed slider has on a phone, so the speed is not a stub beside it. */
const SPEED_SHARE_MIN = 0.75;

test("the run controls take two rows on a phone, show the tick they are at, and give the speed slider a share of the row", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/model/life");
  const controls = page.getByRole("toolbar", { name: "Run controls" });
  await expect(controls.getByRole("button", { name: "Play" })).toBeVisible({ timeout: OPEN_MS });
  // Page script, as text: the checks are compiled without the DOM's types.
  const middles = await page.evaluate<readonly number[]>(`[
    ...document.querySelector('[role=toolbar][aria-label="Run controls"]').querySelectorAll("button, input, [role=slider]"),
  ]
      .map((control) => control.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0)
      .map((box) => box.top + box.height / 2)`);
  const rows = middles
    .toSorted((a, b) => a - b)
    .reduce<number[]>((found, middle) => {
      const last = found.at(-1);

      return last !== undefined && middle - last <= ROW_TOLERANCE_PX ? found : [...found, middle];
    }, []);
  expect(rows.length, `rows at ${rows.map(String).join(", ")}`).toBeLessThanOrEqual(MAX_ROWS);
  // The tick the scrubber is at is the text between its label and its track.
  const tickValue = controls
    .getByText("Tick", { exact: true })
    .locator("xpath=following-sibling::*[1]");
  await expect(tickValue).toBeVisible();
  await expect(tickValue).toHaveText("0");
  const [tick, speed] = await page.evaluate<readonly [number, number]>(
    `["Tick", "Speed"].map((name) => document.querySelector('[role=slider][aria-label="' + name + '"]').closest(".mantine-Slider-root").getBoundingClientRect().width)`,
  );
  expect(
    speed / tick,
    `speed ${String(speed)} px beside tick ${String(tick)} px`,
  ).toBeGreaterThanOrEqual(SPEED_SHARE_MIN);
});

test("the model's summary, cut to a line on a phone, can be opened to read whole", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/model/life");
  const heading = page.getByRole("heading", { level: 1, name: "Game of Life" });
  await expect(heading).toBeVisible({ timeout: OPEN_MS });
  // Page script, as text: the summary is the paragraph after the page's heading, or in the line after it beside its button.
  const cutShort = `(() => { const next = document.querySelector("h1").nextElementSibling; const summary = next.matches("p") ? next : next.querySelector("p"); return summary.scrollHeight > summary.clientHeight; })()`;
  const clipped = await page.evaluate<boolean>(cutShort);
  expect(clipped, "the summary is cut to a line at first").toBe(true);
  await page.getByRole("button", { name: "Show more of the summary" }).click();
  await expect.poll(async () => page.evaluate<boolean>(cutShort)).toBe(false);
  await page.getByRole("button", { name: "Show less of the summary" }).click();
  await expect.poll(async () => page.evaluate<boolean>(cutShort)).toBe(true);
});
