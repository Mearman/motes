import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { headingProblems } from "./headings.ts";

/** The WCAG levels every page is held to. */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** How much of an offending element's markup a violation shows. */
const HTML_SHOWN = 160;

/** What axe finds on a page. */
type Results = Awaited<ReturnType<AxeBuilder["analyze"]>>;

/**
 * The violations of a run of axe.
 * @param results - What it found.
 * @returns One line for each violating element: the rule and the start of its markup.
 */
function linesOf(results: Results): string[] {
  return results.violations.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id}: ${node.html.slice(0, HTML_SHOWN)}`),
  );
}

/**
 * Runs axe on the page.
 * @param page - The page.
 * @param tags - The tags of the rules to run.
 * @param within - A selector of the one part of the page to check; the whole page when left out.
 * @returns One line for each violating element: the rule and the start of its markup.
 */
async function found(page: Page, tags: readonly string[], within?: string): Promise<string[]> {
  const builder = new AxeBuilder({ page }).withTags([...tags]);

  return linesOf(await (within === undefined ? builder : builder.include(within)).analyze());
}

/**
 * The accessibility violations axe finds on the page, and the headings that skip a level, which no WCAG rule of axe's covers.
 * @param page - The page.
 * @param within - A selector of the one part of the page to check; the whole page when left out. The headings' order is the whole page's, so it is not read for a part.
 * @returns One line for each violating element: the rule and the start of its markup, or the heading.
 */
export async function violations(page: Page, within?: string): Promise<string[]> {
  return [
    ...(await found(page, WCAG_TAGS, within)),
    ...(within === undefined ? await headingProblems(page) : []),
  ];
}

/**
 * The accessibility violations axe finds on the page, read without leaving it. Axe puts its findings together on a second page it opens for that, which in Firefox takes the pointer off the first and closes whatever showed because the pointer rested there; run whole inside the page, it opens none. The app draws no frame, whose contents this would leave out where they come from elsewhere. The headings that skip a level are given too, as {@link violations} gives them.
 * @param page - The page.
 * @returns One line for each violating element: the rule and the start of its markup, or the heading.
 */
export async function violationsInPlace(page: Page): Promise<string[]> {
  return [
    ...linesOf(await new AxeBuilder({ page }).withTags(WCAG_TAGS).setLegacyMode().analyze()),
    ...(await headingProblems(page)),
  ];
}

/**
 * What axe's best-practice rules, the landmark rules among them, find on the page. The WCAG tags that {@link violations} runs leave these rules out.
 * @param page - The page.
 * @returns One line for each violating element: the rule and the start of its markup.
 */
export async function bestPracticeViolations(page: Page): Promise<string[]> {
  return found(page, ["best-practice"]);
}

/**
 * What {@link bestPracticeViolations} finds, read without leaving the page, for what shows only while the pointer rests or a control has the focus (see {@link violationsInPlace}).
 * @param page - The page.
 * @returns One line for each violating element: the rule and the start of its markup.
 */
export async function bestPracticeViolationsInPlace(page: Page): Promise<string[]> {
  return linesOf(
    await new AxeBuilder({ page }).withTags(["best-practice"]).setLegacyMode().analyze(),
  );
}

/** How many characters of the reasons axe gives a finding shows. */
const REASON_SHOWN = 240;

/**
 * The targets axe finds too small to press, or too much covered by another (WCAG 2.2 SC 2.5.8 Target Size).
 * @param page - The page.
 * @param within - A selector of the one part of the page to check; the whole page when left out.
 * @returns One line for each such target: the start of its markup and why.
 */
export async function undersizedTargets(page: Page, within?: string): Promise<string[]> {
  const builder = new AxeBuilder({ page }).withRules(["target-size"]);
  const results = await (within === undefined ? builder : builder.include(within)).analyze();

  return results.violations.flatMap((violation) =>
    violation.nodes.map(
      (node) =>
        `${node.html.slice(0, HTML_SHOWN)}: ${(node.failureSummary ?? "").slice(0, REASON_SHOWN)}`,
    ),
  );
}
