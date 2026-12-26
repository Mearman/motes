import type { Page } from "@playwright/test";

/** The list a watch of the headings keeps, a property of the page's window. */
const KEPT = "motesHeadingProblems";
/** How much of a heading's text a problem shows. */
const TEXT_SHOWN = 60;

/**
 * Page script, as text, since the checks are compiled without the DOM's types: a function that gives each heading, of those shown and exposed to assistive technology, that is more than one level below the heading before it. The first is read as following a page's level one heading, so a panel that comes before the page's heading starts at level two at most; axe's `heading-order` passes a first heading of any level.
 */
const PROBLEMS = `() => {
  const shown = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading]")].filter(
    (heading) =>
      heading.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true }) &&
      heading.closest("[aria-hidden=true], [inert]") === null,
  );
  let before = 1;
  return shown.flatMap((heading) => {
    const level = Number(heading.getAttribute("aria-level") ?? heading.tagName.slice(1));
    const skipped = level > before + 1;
    const said = "heading order: level " + level + " after level " + before + ": " + heading.textContent.trim().slice(0, ${String(TEXT_SHOWN)});
    before = level;
    return skipped ? [said] : [];
  });
}`;

/** Run in the page before the app: reads the headings after every change to the page and keeps each problem once, so a state the page passes through is held to the order as one it stays in is. */
const WATCH = `(() => {
  const kept = (window.${KEPT} = []);
  const problems = ${PROBLEMS};
  new MutationObserver(() => {
    for (const problem of problems()) if (!kept.includes(problem)) kept.push(problem);
  }).observe(document, { attributeFilter: ["aria-hidden", "class", "hidden", "inert"], attributes: true, childList: true, subtree: true });
})()`;

/**
 * The headings of the page as it stands that skip a level.
 * @param page - The page.
 * @returns One line for each: its level, the level before it and its text.
 */
export async function headingProblems(page: Page): Promise<readonly string[]> {
  return page.evaluate<readonly string[]>(`(${PROBLEMS})()`);
}

/**
 * Watches the headings of every page opened from now on, for {@link watchedHeadingProblems} to give.
 * @param page - The page, before it is opened.
 */
export async function watchHeadings(page: Page): Promise<void> {
  await page.addInitScript(WATCH);
}

/**
 * The headings that skipped a level in any state the page has been in since it was loaded.
 * @param page - A page watched by {@link watchHeadings}.
 * @returns One line for each.
 */
export async function watchedHeadingProblems(page: Page): Promise<readonly string[]> {
  return page.evaluate<readonly string[]>(`window.${KEPT}`);
}
