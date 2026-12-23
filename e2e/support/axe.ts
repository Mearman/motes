import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

/** The WCAG levels every page is held to. */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** How much of an offending element's markup a violation shows. */
const HTML_SHOWN = 160;

/**
 * The accessibility violations axe finds on the page.
 * @param page - The page.
 * @returns One line for each violating element: the rule and the start of its markup.
 */
export async function violations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

  return results.violations.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id}: ${node.html.slice(0, HTML_SHOWN)}`),
  );
}
