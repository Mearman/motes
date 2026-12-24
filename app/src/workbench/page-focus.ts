/** The id of the workbench's main area, which takes focus when a page has no control to give it to. */
export const PAGE_ID = "page";

/**
 * Moves focus to the workbench's main area, so the next Tab goes to the page's first control rather than back through the header and the side panel.
 * @throws Error when the workbench is not on the page.
 */
export function focusPage(): void {
  const page = document.getElementById(PAGE_ID);
  if (page === null) {
    throw new Error("the workbench has no main area to focus");
  }
  page.focus();
}
