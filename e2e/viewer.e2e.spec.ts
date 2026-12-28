import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { decodeState, deflateCodec } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";

/** The ticks the system must reach before it is paused: enough to show it moved, few enough to be quick under load. */
const MIN_TICKS = 5;
const TICK_PATTERN = /Tick (\d+)/u;
/** How long the address may take to follow the system: it is rewritten after a short pause in changes. */
const ADDRESS_MS = 10_000;
const NARROW = { height: 800, width: 320 };
const WIDE = { height: 900, width: 1280 };
const SCREENSHOTS = join(import.meta.dirname, "screenshots");

async function metricsText(page: Page): Promise<string> {
  return (await page.getByTestId("metrics").textContent()) ?? "";
}

function tickOf(text: string): number {
  return Number(TICK_PATTERN.exec(text)?.[1] ?? Number.NaN);
}

/** Opens Game of Life from the gallery, runs it for a few ticks and pauses it, returning the metrics line of the paused system. */
async function runLife(page: Page): Promise<string> {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Models" })).toBeVisible();
  await page
    .getByRole("main")
    .getByRole("link", { name: /Game of Life/u })
    .click();
  await expect(page.getByRole("heading", { name: "Game of Life" })).toBeVisible();
  await expect(page.getByRole("img", { name: /^Alive at tick/u })).toBeVisible();
  await page
    .getByRole("toolbar", { name: "Run controls" })
    .getByRole("button", { name: "Play" })
    .click();
  await expect.poll(async () => tickOf(await metricsText(page))).toBeGreaterThan(MIN_TICKS);
  await page
    .getByRole("toolbar", { name: "Run controls" })
    .getByRole("button", { name: "Pause" })
    .click();
  await expect(
    page.getByRole("toolbar", { name: "Run controls" }).getByRole("button", { name: "Play" }),
  ).toBeVisible();

  return metricsText(page);
}

/** The tick the address holds, read by decoding the fragment with the library's own decoder. */
async function addressTick(page: Page): Promise<number> {
  const fragment = new URL(page.url()).hash;
  if (!fragment.startsWith("#/run/")) {
    return Number.NaN;
  }
  const state = await decodeState(fragment.slice("#/run/".length), deflateCodec, diskTemplates);

  return state.tick;
}

test("the viewer keeps its state in the address, reopens at the same tick and works offline", async ({
  context,
  page,
}) => {
  const paused = await runLife(page);
  const tick = tickOf(paused);
  expect(tick).toBeGreaterThan(MIN_TICKS);

  await expect.poll(async () => addressTick(page), { timeout: ADDRESS_MS }).toBe(tick);
  const entries = await page.evaluate("history.length");

  await page.reload();
  await expect(page.getByTestId("metrics")).toHaveText(paused);
  expect(await page.evaluate("history.length")).toBe(entries);
  expect(await addressTick(page)).toBe(tick);

  // The service worker takes control on the load after it installs, so wait for it, reload, and only then go offline.
  await page.evaluate("navigator.serviceWorker.ready.then(() => true)");
  await page.reload();
  await expect
    .poll(async () => page.evaluate("navigator.serviceWorker.controller !== null"))
    .toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId("metrics")).toHaveText(paused);
  await context.setOffline(false);
});

test("a link from another engine version or for an unknown model says so", async ({ page }) => {
  await page.goto("/#/run/99.e30");
  await expect(
    page.getByRole("heading", { name: "This link is from another version" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to the models" })).toBeVisible();
  await expect(page.getByRole("link", { name: "How to open it" })).toHaveAttribute(
    "href",
    /upgrading\.md#/u,
  );
  await page.goto("/#/model/no-such-model");
  await expect(page.getByRole("heading", { name: "No such model" })).toBeVisible();
});

test("the keys play, pause and step, and the tick slider seeks backwards to the same state", async ({
  page,
}) => {
  await runLife(page);
  const before = await metricsText(page);
  const tick = tickOf(before);
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => tickOf(await metricsText(page))).toBe(tick + 1);
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("metrics")).toHaveText(before);
  // The scrubber takes the keys itself, so they seek rather than step: Home goes to tick 0, and each right arrow forward a tick.
  const scrubber = page.getByRole("slider", { name: "Tick" });
  await scrubber.focus();
  await page.keyboard.press("Home");
  await expect(page.getByTestId("metrics")).toContainText("Tick 0");
  await Array.from({ length: tick }, (_, index) => index + 1).reduce<Promise<void>>(
    async (previous, next) => {
      await previous;
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(next)}`);
    },
    Promise.resolve(),
  );
  await expect(page.getByTestId("metrics")).toHaveText(before);
});

const LAYOUTS = [
  ["narrow-light", NARROW, "light"],
  ["narrow-dark", NARROW, "dark"],
  ["wide-light", WIDE, "light"],
  ["wide-dark", WIDE, "dark"],
] as const;

for (const [name, size, scheme] of LAYOUTS) {
  test(`the gallery and the viewer fit the screen: ${name}`, async ({ page }) => {
    mkdirSync(SCREENSHOTS, { recursive: true });
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Models" })).toBeVisible();
    await page.screenshot({ fullPage: true, path: join(SCREENSHOTS, `gallery-${name}.png`) });
    await page.goto("/#/model/life");
    await expect(page.getByRole("img", { name: /^Alive at tick/u })).toBeVisible();
    await page
      .getByRole("toolbar", { name: "Run controls" })
      .getByRole("button", { name: "Step" })
      .click();
    expect(
      await page.evaluate(
        "document.documentElement.scrollWidth <= document.documentElement.clientWidth",
      ),
    ).toBe(true);
    await page.screenshot({ fullPage: true, path: join(SCREENSHOTS, `viewer-${name}.png`) });
  });
}
