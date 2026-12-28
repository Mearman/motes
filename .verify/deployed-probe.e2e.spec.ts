import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { failingModel } from "../test/support/failing-models.ts";
import { codeLink } from "./support/code-links.ts";
import { refuseCopies } from "./support/copied-link.ts";
import { storeLayout } from "./support/dock.ts";
import { openModel, openSourceView } from "./support/floating-steps.ts";
import { test } from "./support/stall-diagnostics.ts";

const SHOTS = join(import.meta.dirname, "..", ".cache", "shots");
const LAPTOP = { height: 800, width: 1280 };
const PHONE = { height: 667, width: 375 };
const SLOW = 90_000;

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function contrasts(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
  return violations.flatMap(({ nodes }) =>
    nodes.map((node) => `${node.html.slice(0, 80)} ${node.any[0]?.message ?? ""}`),
  );
}

async function failing(page: Page): Promise<void> {
  await page.goto(`/${await codeLink("typescript", { source: failingModel("rule") })}`);
  await expect(page.getByRole("alert").filter({ hasText: "The model stopped" })).toBeVisible({
    timeout: SLOW,
  });
}

test("PROBE D4 a failed link shows the last whole frame", async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  await failing(page);
  console.log("D4", await page.getByRole("alert").first().innerText());
  console.log("D4 slider", await page.evaluate(`[...document.querySelectorAll('[role=slider]')].map((s) => s.getAttribute("aria-label") + "=" + s.getAttribute("aria-valuenow"))`));
  await shot(page, "d4-failed-link");
});

for (const width of [320, 344, 360, 375, 414, 480, 600, 740]) {
  test(`PROBE BAR at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ height: 667, width });
    await openModel(page, "#/model/life");
    const boxes = `(() => {
      const bar = document.querySelector('[role=toolbar][aria-label="Run controls"]');
      const at = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom].map(Math.round).join(" "); };
      return JSON.stringify({ bar: at(bar), parts: [...bar.children].map((e) => e.textContent.slice(0, 12) + ": " + at(e)), sliders: [...bar.querySelectorAll(".mantine-Slider-root, .mantine-Slider-track, [role=slider]")].map((e) => e.className.split(" ")[0] + ": " + at(e)) });
    })()`;
    console.log("BAR", width, await page.evaluate(boxes));
    await shot(page, `bar-${String(width)}`);
    await page.addStyleTag({ content: '[role=toolbar] .mantine-Slider-root:has([aria-label=Speed]) { margin-inline-start: 12px; } [role=toolbar] > div:has(> .mantine-Slider-root) { flex: 1 1 calc((100% - var(--mantine-spacing-xs)) / 2) !important; }' });
    console.log("BAR FIXED", width, await page.evaluate(boxes));
    await page.getByRole("slider", { name: "Speed" }).press("Home");
    await shot(page, `bar-fixed-${String(width)}`);
  });
}

for (const index of ["0.5", "tick() / 4"]) {
  test(`PROBE M9 an index of ${index} is said not to be a whole number`, async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    const source = failingModel("routine")
      .replace("tick, u8 }", "tick, u8, withAppended }")
      .replace("let seen: number[] = [];", "let seen: number[] = [];\n  seen = withAppended(seen, 1);\n  seen = withAppended(seen, 2);")
      .replace("seen_at(0)", `seen_at(${index})`);
    expect(source).toContain(`seen_at(${index})`);
    await page.goto(`/${await codeLink("typescript", { source })}`);
    const alert = page.getByRole("alert").first();
    await page.waitForTimeout(20_000);
    await shot(page, `m9-${index.replaceAll(/\W+/gu, "-")}`);
    console.log("M9 MAIN", index, JSON.stringify(await page.getByRole("main").innerText()));
    await expect(alert).toBeVisible();
    console.log("M9", index, await alert.innerText());
    await expect(alert).toContainText("0.5 is not a whole number (use 0 to 1)");
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`PROBE D6 D8 D9 failure words and problems panel ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ height: 900, width: 1440 });
    await failing(page);
    await page.getByRole("button", { name: "Show in source" }).first().hover();
    await page.waitForTimeout(600);
    const hovered = await contrasts(page);
    console.log("D6", colorScheme, JSON.stringify(hovered));
    await shot(page, `d6-${colorScheme}`);
    await openSourceView(page, "TypeScript");
    await page.locator('section[aria-label="TypeScript"] .cm-line').first().click();
    await page.keyboard.press("ControlOrMeta+Shift+M");
    await expect(page.locator(".cm-panel-lint")).toBeVisible();
    await page.waitForTimeout(600);
    const rows = await page.locator(".cm-panel-lint li").allInnerTexts();
    console.log("D9", JSON.stringify(rows));
    const listed = await contrasts(page);
    console.log("D8", colorScheme, JSON.stringify(listed));
    await shot(page, `d8-d9-${colorScheme}`);
    expect([...hovered, ...listed]).toEqual([]);
    expect(rows.every((row) => /Line \d+: The (?:part|step) that failed/u.test(row))).toBe(true);
  });
}

test("PROBE first-model hint at 1280 is off the parameters", async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  await page.goto("/#/new");
  const close = page.getByRole("button", { name: "Close the hint" });
  await expect(close).toBeVisible({ timeout: SLOW });
  await page.waitForTimeout(1500);
  await shot(page, "hint-1280");
  const box = await close.boundingBox();
  console.log("CLOSE", JSON.stringify(box));
  const covered = await page.evaluate(`(() => {
    const hint = document.querySelector('[aria-label="Close the hint"]').closest('[class*=dropdown], [class*=Paper]').getBoundingClientRect();
    return [...document.querySelectorAll('[role=slider], input')].filter((e) => e.checkVisibility()).map((e) => ({ n: e.getAttribute("aria-label") ?? e.name, b: e.getBoundingClientRect() })).filter(({ b }) => b.width > 0 && b.left < hint.right && b.right > hint.left && b.top < hint.bottom && b.bottom > hint.top).map(({ n }) => n);
  })()`);
  console.log("HINT COVERS", JSON.stringify(covered));
  expect(covered).toEqual([]);
  expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(24);
});

test("PROBE new block model on a short phone", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/new");
  await expect(page.locator(".blocklySvg .blocklyDraggable").first()).toBeVisible({ timeout: SLOW });
  await page.waitForTimeout(1500);
  await shot(page, "m1-phone");
});

test("PROBE source docked left on a small laptop", async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  await storeLayout(page, { active: { left: "source" }, placement: { source: "left" } });
  await page.goto("/#/model/flocking");
  await expect(page.locator(".blocklySvg .blocklyDraggable").first()).toBeVisible({ timeout: SLOW });
  await page.waitForTimeout(1500);
  await shot(page, "m5-docked-left");
});

test("PROBE picker, keys, views, seed and run buttons", async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  await openModel(page, "#/model/life");
  const picker = page.getByRole("button", { exact: true, name: "Pick a cell" });
  await picker.focus();
  await expect(picker).toHaveAccessibleDescription(/Shift/u);
  console.log("PICKER", await page.evaluate(`document.getElementById(document.activeElement.getAttribute("aria-describedby")).textContent`));
  await shot(page, "m3-keys");
  await openSourceView(page, "Python");
  await expect(page.getByRole("group", { name: "From the first tick" })).toBeVisible();
  console.log("SWITCH", await page.evaluate(`[...document.querySelectorAll('[class*=SegmentedControl-indicator], [aria-label=Views] [aria-pressed=true]')].map((e) => getComputedStyle(e).boxShadow)`));
  await shot(page, "python-form");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toContainText("Shift");
  console.log("KEYS", await page.getByRole("dialog", { name: "Keyboard shortcuts" }).innerText());
  await shot(page, "shortcuts");
});

test("PROBE run buttons and slider label on a phone", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openModel(page, "#/model/life");
  const speed = page.getByRole("slider", { name: /speed/iu }).first();
  await speed.focus();
  await page.keyboard.press("Home");
  await page.waitForTimeout(400);
  console.log("D1", await page.evaluate(`[...document.querySelectorAll(".mantine-Slider-label")].filter((e) => e.checkVisibility()).map((e) => { const b = e.getBoundingClientRect(); return e.textContent + " " + Math.round(b.left) + ".." + Math.round(b.right) + " of " + innerWidth; })`));
  await shot(page, "d1-phone");
  await openSourceView(page, "TypeScript");
  await shot(page, "m6-phone");
});

test("PROBE refused clipboard", async ({ page }) => {
  await refuseCopies(page);
  await page.setViewportSize(PHONE);
  await openModel(page, "#/model/life");
  await page.getByRole("button", { exact: true, name: "Copy link" }).click();
  await expect(page.getByRole("textbox", { name: "Text to copy" })).toBeVisible();
  console.log("CLIP", await page.getByRole("alert").first().innerText());
  await shot(page, "clipboard");
});
