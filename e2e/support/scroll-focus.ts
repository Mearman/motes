import type { Page } from "@playwright/test";

/** How much of an element's class names a problem shows. */
const CLASSES_SHOWN = 60;

/**
 * Page script, as text, since the checks are compiled without the DOM's types: one line for each element that is shown, scrolls and has neither focus of its own nor a shown control that takes it. A keyboard cannot scroll such an element (WCAG 2.2 SC 2.1.1). Chromium 130 and later, and Firefox, let the keyboard focus a scroller anyway, so axe's `scrollable-region-focusable` no longer fails there, and a page is held to the rule by what it is, not by the engine it is read in.
 */
const SCRIPT = `(() => {
  const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [contenteditable=""], [contenteditable="true"], [tabindex]';
  const takesFocus = (element) => element.matches(FOCUSABLE) && !element.matches(":disabled") && element.tabIndex >= 0 && element.checkVisibility();
  const scrolls = (overflow, scroll, client) => (overflow === "auto" || overflow === "scroll") && scroll > client;
  return [...document.querySelectorAll("*")].flatMap((element) => {
    const style = getComputedStyle(element);
    const scrollable = scrolls(style.overflowX, element.scrollWidth, element.clientWidth) || scrolls(style.overflowY, element.scrollHeight, element.clientHeight);
    if (!scrollable || !element.checkVisibility() || takesFocus(element) || [...element.querySelectorAll(FOCUSABLE)].some(takesFocus)) return [];
    return [element.tagName.toLowerCase() + "." + String(element.className).slice(0, ${String(CLASSES_SHOWN)}) + " holds nothing the keyboard can focus"];
  });
})()`;

/**
 * The elements of the page as it stands that scroll with nothing in them to take the keyboard's focus.
 * @param page - The page.
 * @returns One line for each: its tag and classes.
 */
export async function unfocusableScrollers(page: Page): Promise<readonly string[]> {
  return page.evaluate<readonly string[]>(SCRIPT);
}
