import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** The widths of a window, in pixels, from the narrowest one that shows the workbench's panes (a tablet held upright) up to a common laptop: a first visit has the source below the world in the narrower ones and in a pane of its own beside it in the others. */
const WINDOWS = [
  { height: 1024, width: 768 },
  { height: 1024, width: 800 },
  { height: 1024, width: 832 },
  { height: 1024, width: 896 },
  { height: 1024, width: 1024 },
  { height: 800, width: 1280 },
  { height: 900, width: 1440 },
] as const;
const SCHEMES = ["light", "dark"] as const;
/** Opening the model page and drawing its source on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * Run in the page: one line for each word of the Source panel's header that is not drawn whole, or is drawn outside the header. The words of a control are cut when a box that clips its overflow (as a button's label does, with an ellipsis or without) is narrower than the word, so each word is measured against every clipping box around it up to the header, an ellipsis included: a label cut to an ellipsis is as cut as one cut with none. Page script, as text: the checks are compiled without the DOM's types.
 */
const CLIPPED = `(() => {
  const header = document.querySelector('[aria-label="Model editor"]').firstElementChild;
  const room = header.getBoundingClientRect();
  const out = [];
  for (const element of header.querySelectorAll("*")) {
    const own = [...element.childNodes].filter((node) => node.nodeType === 3 && node.textContent.trim() !== "");
    // Text for assistive technology alone is clipped to a pixel on purpose, and hidden text is not drawn.
    if (own.length === 0 || getComputedStyle(element).visibility === "hidden" || element.getBoundingClientRect().width <= 1) continue;
    const range = document.createRange();
    range.selectNodeContents(element);
    const word = range.getBoundingClientRect();
    if (word.width === 0) continue;
    const name = element.textContent.trim().slice(0, 40);
    for (let holder = element; holder !== header; holder = holder.parentElement) {
      if (getComputedStyle(holder).overflowX === "visible") continue;
      const box = holder.getBoundingClientRect();
      const past = Math.max(word.right - box.right, box.left - word.left);
      if (past > 1) {
        out.push(name + " is cut by " + (holder.getAttribute("aria-label") ?? holder.className.toString().split(" ")[0]) + " by " + Math.round(past) + " px");
        break;
      }
    }
    if (word.right > room.right + 1 || word.left < room.left - 1) {
      out.push(name + " is drawn outside the header by " + Math.round(Math.max(word.right - room.right, room.left - word.left)) + " px");
    }
  }
  if (header.scrollWidth > header.clientWidth + 1) {
    out.push("the header scrolls by " + (header.scrollWidth - header.clientWidth) + " px");
  }
  return out;
})()`;

for (const scheme of SCHEMES) {
  for (const size of WINDOWS) {
    test(`no word of the Source panel's header is cut off at ${String(size.width)} wide in the ${scheme} scheme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(size);
      await page.goto("/#/model/life");
      const editor = page.getByRole("region", { name: "Model editor" });
      await expect(editor).toHaveAttribute("data-measured", "true", { timeout: OPEN_MS });
      await expect(
        page
          .getByRole("region", { name: "Model source" })
          .getByRole("button", { exact: true, name: "Run model" }),
      ).toBeVisible();
      const clipped: unknown = await page.evaluate(CLIPPED);
      expect(clipped).toEqual([]);
    });
  }
}
