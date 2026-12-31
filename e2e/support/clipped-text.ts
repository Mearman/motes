import type { Page } from "@playwright/test";

/**
 * Run in the page: each run of text that is cut off sideways, past the edge of the window or of an ancestor that hides what overflows it, or that can only be read by scrolling sideways a box that is no scroller by design (code, a table, a row of tabs or a named scroll region that scrolls). The block workspace is panned, so its words are its own checks'. Text a box ends with an ellipsis is shortened on purpose, and text clipped away for assistive technology alone is not drawn. Page script, as text: the checks are compiled without the DOM's types.
 */
const CLIPPED = `(() => {
  const SCROLLERS = ".cm-scroller, pre, table, [role=tablist], [role=region][aria-label], .mantine-Table-scrollContainer";
  const PANNED = ".injectionDiv, input, textarea, select";
  const EDGE = 1;
  const found = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const element = node.parentElement;
    if (node.data.trim() === "" || element === null || element.closest("script, style, svg, [aria-hidden=true]") !== null) continue;
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    let left = 0;
    let right = document.documentElement.clientWidth;
    let deliberate = false;
    for (let holder = element; holder !== null && holder !== document.documentElement; holder = holder.parentElement) {
      const style = getComputedStyle(holder);
      const box = holder.getBoundingClientRect();
      const scrolls = (style.overflowX === "auto" || style.overflowX === "scroll") && holder.matches(SCROLLERS);
      if (style.textOverflow === "ellipsis" || box.width <= 1 || scrolls || holder.matches(PANNED)) { deliberate = true; break; }
      if (style.overflowX !== "visible") {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
    }
    if (deliberate) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const past = [...range.getClientRects()].some((rect) => rect.width > 0 && (rect.left < left - EDGE || rect.right > right + EDGE));
    // A box wholly outside what shows it, such as a drawer that is closed, is not cut off but put away.
    const away = [...range.getClientRects()].every((rect) => rect.right <= left || rect.left >= right);
    if (past && !away) found.push(JSON.stringify(node.data.trim().slice(0, 40)) + " in " + element.tagName.toLowerCase() + "." + String(element.className).slice(0, 60) + " is cut off outside " + Math.round(left) + " to " + Math.round(right));
  }
  return found;
})()`;

/**
 * The text of a page that is cut off sideways.
 * @param page - The page, settled.
 * @returns One line for each run of text cut off.
 */
export async function clippedText(page: Page): Promise<readonly string[]> {
  return page.evaluate<readonly string[]>(CLIPPED);
}
