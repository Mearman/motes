import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { storeLayout } from "./support/dock.ts";
import { CONTRAST_HELPERS } from "./support/page-contrast.ts";
import { settleColours, settleColoursInPlace } from "./support/settle.ts";
import { showOnly } from "./support/views.ts";
import AxeBuilder from "@axe-core/playwright";

const SCHEMES = ["light", "dark"] as const;
/** The window the surfaces are read in: wide enough for the editor and the side panel beside the world. */
const WINDOW = { height: 1080, width: 1920 };
/** The least contrast of text against its background: WCAG 2.2 SC 1.4.3 Contrast (Minimum), level AA. */
const TEXT_MIN = 4.5;
/** The least contrast of a graphical object against what it is drawn on: WCAG 2.2 SC 1.4.11 Non-text Contrast. */
const NON_TEXT_MIN = 3;
/** The WCAG levels the axe sweeps hold each surface to. */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** How much of an offending element's markup a violation shows. */
const HTML_SHOWN = 160;
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** Where along a plot the pointer first rests, in pixels from its left edge. */
const FIRST_X_PX = 10;
/** How long one try at seeing the crosshair after the pointer is put on the plot waits, before the pointer is put there again. */
const HOVER_TRY_MS = 2000;

/**
 * Opens a model's page in a scheme.
 * @param page - The page.
 * @param scheme - The colour scheme.
 * @param model - The model's id.
 */
async function open(page: Page, scheme: (typeof SCHEMES)[number], model: string): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  await page.setViewportSize(WINDOW);
  await page.goto(`/#/model/${model}`);
  await expect(page.getByRole("status", { name: "Snapshot digest" })).toBeVisible({
    timeout: OPEN_MS,
  });
}

/**
 * Run in the page: one line for each element matching a selector that holds text of its own whose colour contrasts with what it is drawn on by less than the least, or one line saying nothing matched.
 * @param selector - Which elements to read.
 * @param least - The least contrast.
 * @returns The page script.
 */
function textContrast(selector: string, least: number): string {
  return `(() => {
    ${CONTRAST_HELPERS}
    const problems = [];
    let count = 0;
    for (const element of document.querySelectorAll(${JSON.stringify(selector)})) {
      const own = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim() !== "");
      // A disabled control is exempt from the contrast rule.
      if (!own || element.closest("[aria-disabled=true], [disabled], .blocklyMenuItemDisabled") !== null) continue;
      const style = getComputedStyle(element);
      const background = behind(element);
      const colour = drawn(rgba(style.color), background);
      count += 1;
      const found = ratio(colour, background);
      if (found < ${String(least)}) problems.push(JSON.stringify(element.textContent.trim().slice(0, 30)) + " is rgb(" + colour.slice(0, 3).map(Math.round) + ") on rgb(" + background.slice(0, 3).map(Math.round) + "): " + found.toFixed(2));
    }
    if (count === 0) problems.push("nothing matched " + ${JSON.stringify(selector)});
    return problems;
  })()`;
}

/** The two toasts the app draws for copying a link: the clipboard accepts it, or refuses it. */
const CLIPBOARD_OUTCOMES = ["accepted", "refused"] as const;

for (const scheme of SCHEMES) {
  for (const outcome of CLIPBOARD_OUTCOMES) {
    test(`the toast for a link the clipboard ${outcome} contrasts with its background in the ${scheme} scheme`, async ({
      page,
    }) => {
      // The page's clipboard is a stub, so the toast for each outcome is drawn the same in every engine.
      await page.addInitScript((accepts: boolean) => {
        Reflect.set(navigator, "clipboard", {
          writeText: async () => (accepts ? Promise.resolve() : Promise.reject(new Error("no"))),
        });
      }, outcome === "accepted");
      await open(page, scheme, "life");
      // A toast closes itself unless the pointer rests on it, and under load a test can be slower than its countdown. So the pointer is put on it by the page itself, in the same task the toast mounts in and before any timer can run, as the browser reports a pointer entering it; a hover from the test would first wait for the toast to stop sliding in.
      const pinned = page.evaluate(`new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          const toast = document.querySelector(".mantine-Notification-root");
          if (toast === null) return;
          toast.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body }));
          observer.disconnect();
          resolve(undefined);
        });
        observer.observe(document.body, { childList: true, subtree: true });
      })`);
      await page.getByRole("button", { name: "Copy link" }).click();
      await pinned;
      // The pointer is still on the button that was clicked, whose tooltip opens after its delay and which the colours would then wait on for good.
      await page.mouse.move(0, 0);
      const toast = page.locator(".mantine-Notification-root").first();
      await expect(toast).toBeVisible();
      await settleColoursInPlace(page);
      const failures: unknown = await page.evaluate(
        textContrast(".mantine-Notification-root, .mantine-Notification-root *", TEXT_MIN),
      );
      expect(failures).toEqual([]);
    });
  }
}

/** The code views, each with a model whose source has strings, numbers, comments and keywords. */
const CODE_VIEWS = ["TypeScript", "Python"] as const;

for (const scheme of SCHEMES) {
  for (const view of CODE_VIEWS) {
    test(`every token colour of the ${view} view contrasts with the editor's background in the ${scheme} scheme`, async ({
      page,
    }) => {
      await open(page, scheme, "life");
      await showOnly(page, view);
      await settleColours(page);
      const failures: unknown = await page.evaluate(
        textContrast(
          ".cm-content .cm-line, .cm-content .cm-line span, .cm-gutterElement",
          TEXT_MIN,
        ),
      );
      expect(failures).toEqual([]);
    });
  }
}

/**
 * Run in the page: one line for each scrolling element that sets a scrollbar colour, or whose scrollbars Blockly draws, whose thumb contrasts with what it sits on by less than the least. An engine without `scrollbar-color` draws every other scrollbar natively, in the page's colour scheme, so there the root's `color-scheme` is read instead: it must be the scheme the page was opened in.
 * @param scheme - The colour scheme the page was opened in.
 * @returns The page script.
 */
function scrollbars(scheme: (typeof SCHEMES)[number]): string {
  return `(() => {
  ${CONTRAST_HELPERS}
  const problems = [];
  let count = 0;
  const themed = CSS.supports("scrollbar-color", "auto");
  let nativeRead = false;
  for (const element of document.querySelectorAll("*")) {
    const style = getComputedStyle(element);
    // The colour is inherited, so only a box that scrolls draws a thumb with it.
    if (!["auto", "scroll"].includes(style.overflowX) && !["auto", "scroll"].includes(style.overflowY)) continue;
    if (!themed) {
      if (nativeRead) continue;
      nativeRead = true;
      count += 1;
      const native = getComputedStyle(document.documentElement).colorScheme;
      if (!native.split(" ").includes(${JSON.stringify(scheme)})) problems.push("native scrollbars are drawn in the colour scheme " + JSON.stringify(native) + ", not " + ${JSON.stringify(scheme)});
      continue;
    }
    if (style.scrollbarColor === "auto") continue;
    // The thumb is the first of the two colours: the second is the track, which the app leaves clear.
    const thumb = rgba(style.scrollbarColor.slice(0, style.scrollbarColor.indexOf(")") + 1));
    const background = behind(element);
    count += 1;
    const found = ratio(drawn(thumb, background), background);
    if (found < ${String(NON_TEXT_MIN)}) problems.push((element.getAttribute("aria-label") ?? element.className) + ": thumb " + found.toFixed(2));
  }
  for (const handle of document.querySelectorAll(".blocklyScrollbarHandle")) {
    const holder = handle.closest(".injectionDiv");
    // The workspace's svg paints its own background, under the scrollbars.
    const background = rgba(getComputedStyle(holder.querySelector("svg.blocklySvg")).backgroundColor);
    const style = getComputedStyle(handle);
    // A thumb shows at its own opacity only while the pointer is over its workspace or it has focus, once its fade has run: read at any other moment it is part or wholly transparent, which says nothing of its colour, so the read is refused and the caller puts the pointer back.
    if (!holder.matches(":hover, :focus-within") || handle.getAnimations().length > 0) throw new Error("a Blockly scrollbar was read before it had faded in");
    const fill = rgba(style.fill);
    fill[3] *= parseFloat(style.fillOpacity) * parseFloat(style.opacity);
    count += 1;
    const found = ratio(drawn(fill, background), background);
    if (found < ${String(NON_TEXT_MIN)}) problems.push("a Blockly scrollbar: thumb " + found.toFixed(2));
  }
  if (count === 0) problems.push("no scrollbar was found to measure");
  return problems;
})()`;
}

for (const scheme of SCHEMES) {
  // Whether the pointer leaves the blocks' workspace once, as it does when the panel moves under it, between the scrollbars fading in and being read.
  for (const disturbed of [false, true]) {
    test(`every scrollbar thumb contrasts with what it sits on in the ${scheme} scheme${disturbed ? " when the pointer leaves the blocks once" : ""}`, async ({
      page,
    }) => {
      await open(page, scheme, "life");
      await settleColours(page);
      const workspace = page.locator(".injectionDiv").first();
      // The blocks' scrollbars show while the pointer is over their workspace, after a fade; settling the colours moves the pointer away, so the hover comes after it. The read refuses a thumb not yet faded in or whose workspace the pointer has left, and the pointer is put back until a read is of shown thumbs.
      let attempt = 0;
      let failures: unknown = [];
      await expect(async () => {
        attempt += 1;
        await workspace.hover();
        if (disturbed && attempt === 1) {
          await page.mouse.move(0, 0);
        }
        failures = await page.evaluate(scrollbars(scheme));
      }).toPass({ timeout: OPEN_MS });
      expect(failures).toEqual([]);
    });
  }
}

/**
 * Run in the page: one line for each text drawn by Blockly inside a root, in a block or a flyout, that contrasts with the fill it is drawn on (its field's box, else its block's body, else the flyout's background) by less than the text least, or one line saying no text was found.
 * @param root - A selector for the part of the page to read.
 * @returns The page script.
 */
function blocklyText(root: string): string {
  return `(() => {
    ${CONTRAST_HELPERS}
    const problems = [];
    let count = 0;
    const fillOf = (element, fallback) => {
      const style = getComputedStyle(element);
      const colour = rgba(style.fill);
      colour[3] *= parseFloat(style.fillOpacity);
      return drawn(colour, fallback);
    };
    for (const container of document.querySelectorAll(${JSON.stringify(root)})) {
      const flyout = container.closest(".blocklyFlyout");
      const sheet = flyout === null ? [255, 255, 255, 1] : fillOf(flyout.querySelector(".blocklyFlyoutBackground"), [255, 255, 255, 1]);
      for (const text of container.querySelectorAll("text")) {
        if (text.textContent.trim() === "") continue;
        const block = text.closest(".blocklyDraggable");
        const field = text.parentElement.querySelector(":scope > rect.blocklyFieldRect");
        const body = block === null ? sheet : fillOf(block.querySelector(":scope > path.blocklyPath"), sheet);
        const background = field === null ? body : fillOf(field, body);
        const colour = fillOf(text, background);
        count += 1;
        const found = ratio(colour, background);
        if (found < ${String(TEXT_MIN)}) problems.push(JSON.stringify(text.textContent.trim().slice(0, 24)) + " is rgb(" + colour.slice(0, 3).map(Math.round) + ") on rgb(" + background.slice(0, 3).map(Math.round) + "): " + found.toFixed(2));
      }
    }
    if (count === 0) problems.push("no Blockly text was found in ${root}");
    return problems;
  })()`;
}

for (const scheme of SCHEMES) {
  test(`every block's text contrasts with its block and its fields in the ${scheme} scheme`, async ({
    page,
  }) => {
    await open(page, scheme, "life");
    await showOnly(page, "Blocks");
    await settleColours(page);
    const failures: unknown = await page.evaluate(blocklyText(".blocklyWorkspace"));
    expect(failures).toEqual([]);
  });

  test(`the toolbox, its flyout and the flyout's blocks contrast with their backgrounds in the ${scheme} scheme`, async ({
    page,
  }) => {
    await open(page, scheme, "life");
    await showOnly(page, "Blocks");
    const toolbox = page.locator(".blocklyToolbox");
    await expect(toolbox).toBeVisible();
    await toolbox.locator(".blocklyToolboxCategory").first().click();
    await expect(page.locator(".blocklyFlyout .blocklyDraggable").first()).toBeVisible();
    await settleColours(page);
    const labels: unknown = await page.evaluate(
      textContrast(".blocklyToolbox .blocklyToolboxCategoryLabel", TEXT_MIN),
    );
    expect(labels).toEqual([]);
    const flyout: unknown = await page.evaluate(blocklyText(".blocklyFlyout"));
    expect(flyout).toEqual([]);
  });

  test(`the block editor's context menu contrasts with its background in the ${scheme} scheme`, async ({
    page,
  }) => {
    await open(page, scheme, "life");
    await showOnly(page, "Blocks");
    // Away from the blocks, which cover the middle of the workspace and, in a short pane, its corners: the first point of a grid that is the workspace's own background. A string, as the checks are compiled without the DOM's types.
    const point: unknown = await page.evaluate(`(() => {
      const background = document.querySelector(".blocklyMainBackground");
      const box = background.getBoundingClientRect();
      const steps = 12;
      for (let row = steps - 1; row >= 0; row -= 1) {
        for (let column = steps - 1; column >= 0; column -= 1) {
          const x = box.left + ((column + 0.5) / steps) * box.width;
          const y = box.top + ((row + 0.5) / steps) * box.height;
          if (document.elementFromPoint(x, y) === background) return { x: x - box.left, y: y - box.top };
        }
      }
      return null;
    })()`);
    if (typeof point !== "object" || point === null || !("x" in point) || !("y" in point)) {
      throw new Error("no point of the workspace is free of blocks");
    }
    await page
      .locator(".blocklyMainBackground")
      .first()
      .click({
        button: "right",
        position: { x: Number(point.x), y: Number(point.y) },
      });
    await expect(page.locator(".blocklyContextMenu").first()).toBeVisible();
    await settleColours(page);
    const failures: unknown = await page.evaluate(textContrast(".blocklyContextMenu *", TEXT_MIN));
    expect(failures).toEqual([]);
  });
}

for (const scheme of SCHEMES) {
  test(`a block field's editor and a dropdown's menu contrast with their backgrounds in the ${scheme} scheme`, async ({
    page,
  }) => {
    await open(page, scheme, "life");
    await showOnly(page, "Blocks");
    const fields = page.locator(".blocklyWorkspace .blocklyEditableField");
    // The first field in the workspace's view: the blocks are laid out down the workspace, and the first in the page's order can lie below it.
    const shown: unknown = await page.evaluate(`(() => {
      const view = document.querySelector(".blocklySvg").getBoundingClientRect();
      return [...document.querySelectorAll(".blocklyWorkspace .blocklyEditableField")].findIndex((field) => {
        const box = field.getBoundingClientRect();
        return box.width > 0 && box.top >= view.top && box.bottom <= view.bottom && box.left >= view.left && box.right <= view.right;
      });
    })()`);
    if (typeof shown !== "number" || shown < 0) {
      throw new Error("no editable field lies in the workspace's view");
    }
    await fields.nth(shown).click();
    const input = page.locator("input.blocklyHtmlInput");
    const dropdown = page.locator(".blocklyDropDownDiv");
    // The first editable field is a typed one or a dropdown, whichever the model's first block holds; one of the two editors opens.
    await expect(input.or(dropdown.locator(".blocklyMenuItem").first())).toBeVisible();
    await settleColours(page);
    const failures: unknown = await page.evaluate(`(() => {
      ${CONTRAST_HELPERS}
      const problems = [];
      let count = 0;
      for (const input of document.querySelectorAll("input.blocklyHtmlInput")) {
        const style = getComputedStyle(input);
        const background = behind(input);
        count += 1;
        const found = ratio(drawn(rgba(style.color), background), background);
        if (found < ${String(TEXT_MIN)}) problems.push("a field editor's text rgb(" + rgba(style.color).slice(0, 3) + ") on rgb(" + background.slice(0, 3) + "): " + found.toFixed(2));
      }
      for (const item of document.querySelectorAll(".blocklyDropDownDiv .blocklyMenuItem, .blocklyDropDownDiv .blocklyMenuItemContent")) {
        if (item.closest(".blocklyMenuItemDisabled") !== null) continue;
        const background = behind(item);
        count += 1;
        const found = ratio(drawn(rgba(getComputedStyle(item).color), background), background);
        if (found < ${String(TEXT_MIN)}) problems.push("a dropdown item " + JSON.stringify(item.textContent.trim().slice(0, 20)) + ": " + found.toFixed(2));
      }
      if (count === 0) problems.push("no open field editor was found to measure");
      return problems;
    })()`);
    expect(failures).toEqual([]);
  });

  // Whether the pointer leaves the plot once, as it does when the panel moves under it, between the crosshair being drawn and being read.
  for (const disturbed of [false, true]) {
    test(`the plot's hover crosshair contrasts with the plot in the ${scheme} scheme${disturbed ? " when the pointer leaves it once" : ""}`, async ({
      page,
    }) => {
      // The plots are in the Plots panel, which is open: the stage draws its own only where the panel is not.
      await storeLayout(page, { active: { bottom: "plots" }, bottomOpen: true });
      await open(page, scheme, "predator-prey");
      const step = page.getByRole("button", { name: "Step" });
      await step.click();
      await step.click();
      const plot = page.getByRole("img", { name: / over time, from /u }).first();
      await expect(plot).toBeVisible();
      // The crosshair is drawn only while the pointer is on the plot, and the pointer can leave it between the drawing and the reading (the panel moving under it, a re-layout), so the reading is of the crosshair itself, found by what the app marks it with, and the pointer is put back until it is there. The settle helper moves the pointer away, so it is not used here.
      let attempt = 0;
      let failures: unknown = [];
      await expect(async () => {
        attempt += 1;
        await plot.hover({ position: { x: FIRST_X_PX + attempt, y: 5 } });
        await expect(plot.locator("line[data-crosshair]")).toBeAttached({ timeout: HOVER_TRY_MS });
        if (disturbed && attempt === 1) {
          await page.mouse.move(0, 0);
        }
        failures = await page.evaluate(`(() => {
          ${CONTRAST_HELPERS}
          const svg = document.querySelector('svg[aria-label*=" over time, from "]');
          const frame = rgba(getComputedStyle(svg.querySelector("rect")).fill);
          const crosshair = svg.querySelector("line[data-crosshair]");
          if (crosshair === null) throw new Error("the pointer left the plot before the crosshair was read");
          const found = ratio(rgba(getComputedStyle(crosshair).stroke), frame);
          return found < ${String(NON_TEXT_MIN)} ? ["the crosshair is " + found.toFixed(2)] : [];
        })()`);
      }).toPass({ timeout: OPEN_MS });
      expect(failures).toEqual([]);
    });
  }

  test(`every panel tab passes axe in the ${scheme} scheme`, async ({ page }) => {
    await open(page, scheme, "predator-prey");
    const step = page.getByRole("button", { name: "Step" });
    await step.click();
    await step.click();
    const tabs = page.getByRole("tab");
    await expect(tabs.first()).toBeVisible();
    const names = await tabs.allTextContents();
    expect(names.length).toBeGreaterThan(1);
    const seen = await names.reduce<Promise<string[]>>(async (previous, name) => {
      const found = await previous;
      await page.getByRole("tab", { exact: true, name }).first().click();
      await settleColours(page);
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

      return [
        ...found,
        ...results.violations.flatMap((violation) =>
          violation.nodes.map(
            (node) => `${name}: ${violation.id}: ${node.html.slice(0, HTML_SHOWN)}`,
          ),
        ),
      ];
    }, Promise.resolve([]));
    expect(seen).toEqual([]);
  });

  test(`the 3D view's axis labels and camera tools pass in the ${scheme} scheme`, async ({
    page,
  }) => {
    await open(page, scheme, "life-cubic");
    await expect(page.getByTestId("world-canvas")).toHaveAttribute("data-frames", /^[1-9]\d*$/u, {
      timeout: OPEN_MS,
    });
    await settleColours(page);
    const labels: unknown = await page.evaluate(textContrast("[aria-label^=Box] > span", TEXT_MIN));
    expect(labels).toEqual([]);
    const results = await new AxeBuilder({ page })
      .include('[aria-label^="Box of"]')
      .withTags(WCAG_TAGS)
      .analyze();
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });
}
