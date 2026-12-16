import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { settleColours } from "./support/settle.ts";

const SCHEMES = ["light", "dark"] as const;
/** The phone window, where the depth views' panels are narrowest and shortest. */
const PHONE = { height: 812, width: 375 } as const;
/** The models that open in a depth view. */
const DEPTH_MODELS = ["life-cubic", "life-hypercubic", "planet"] as const;
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * Run in the page: one line for each element of the model pane holding text of its own that is cut off, wholly or in part, by an ancestor that clips its overflow, in either direction.
 * It is page script, so it is written as text, outside this file's types.
 */
const CLIPPED = `(() => {
  const out = [];
  for (const element of document.querySelector('[aria-label="Model pane"]').querySelectorAll("*")) {
    const own = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim() !== "");
    // The block editor's drawn parts are a workspace that scrolls and clips its blocks by design.
    if (!own || element.closest(".injectionDiv")) continue;
    const style = getComputedStyle(element);
    // Text for assistive technology alone is clipped to a pixel on purpose, and hidden text is not drawn.
    if (style.visibility === "hidden" || style.display === "none" || element.getBoundingClientRect().width <= 1) continue;
    const range = document.createRange();
    range.selectNodeContents(element);
    const text = range.getBoundingClientRect();
    if (text.width === 0 || text.height === 0) continue;
    // Text wholly off the window belongs to a panel that is closed, not to one that cuts it.
    if (text.right <= 0 || text.bottom <= 0 || text.left >= innerWidth || text.top >= innerHeight) continue;
    for (let holder = element.parentElement; holder !== null; holder = holder.parentElement) {
      const held = getComputedStyle(holder);
      if (held.overflowX === "visible" && held.overflowY === "visible") continue;
      // A label cut to an ellipsis is cut on purpose, and says so.
      if (held.textOverflow === "ellipsis") break;
      const box = holder.getBoundingClientRect();
      const past = [
        held.overflowX !== "visible" ? Math.max(text.right - box.right, box.left - text.left) : 0,
        held.overflowY !== "visible" ? Math.max(text.bottom - box.bottom, box.top - text.top) : 0,
      ];
      // A scroller shows what is past its edge by scrolling, which is not a cut; only a box that cannot scroll clips for good.
      const scrolls = (axis, value) => value === "auto" || value === "scroll";
      const cut = (past[0] > 1 && !scrolls("x", held.overflowX)) || (past[1] > 1 && !scrolls("y", held.overflowY));
      if (cut) {
        out.push(element.textContent.trim().slice(0, 40) + " is cut off by " + (holder.getAttribute("aria-label") ?? holder.tagName.toLowerCase()) + " by " + Math.round(Math.max(...past)) + " px");
        break;
      }
    }
  }
  return out;
})()`;

for (const scheme of SCHEMES) {
  for (const model of DEPTH_MODELS) {
    test(`no text of the ${model} depth view is cut off at ${String(PHONE.width)} wide in the ${scheme} scheme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(PHONE);
      await page.goto(`/#/model/${model}`);
      await expect(page.getByTestId("world-canvas")).toHaveAttribute("data-frames", /^[1-9]\d*$/u, {
        timeout: OPEN_MS,
      });
      await settleColours(page);
      const clipped: unknown = await page.evaluate(CLIPPED);
      expect(clipped).toEqual([]);
    });
  }
}
