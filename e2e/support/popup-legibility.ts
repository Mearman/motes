import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
  bestPracticeViolations,
  bestPracticeViolationsInPlace,
  violations,
  violationsInPlace,
} from "./axe.ts";
import type { ItemsOf, Popup } from "./floating-sites.ts";
import { CONTRAST_HELPERS, textProblems } from "./page-contrast.ts";
import { settleColours, settleColoursInPlace } from "./settle.ts";

/** The least contrast that tells the item the keys are on from the items at rest, and a tick from what it is drawn on: WCAG 2.2 SC 1.4.11 Non-text Contrast. */
const NON_TEXT_MIN = 3;

/** Where the pointer rests between entries: the page's corner, where no control is. */
const AWAY = { x: 0, y: 0 };
/** Gives up on a popup that never marks one item under the pointer, which is a defect worth failing on; it only guards against a hang. */
const MARK_HANG_GUARD_MS = 60_000;

/** What of a popup its legibility is read by. */
export type Legible = Pick<Popup, "items" | "opening" | "selector">;

/** The items of a popup as they stand. */
interface Items {
  /** The places of the items the keys are on, among those drawn. */
  readonly current: readonly number[];
  /** How many items are drawn. */
  readonly drawn: number;
  /** What each drawn item is made of, in order: the elements it holds and their classes, which decide the colours it is drawn in. */
  readonly makes: readonly string[];
  /** One line for each thing about them that cannot be told apart by sight. */
  readonly problems: readonly string[];
}

/**
 * Run in the page: the items of a popup, which of them the keys are on, and what cannot be told apart by sight: an item the keys are on that neither its background nor its outline sets apart from one at rest, and a tick too close to what it is drawn on. A tick is read as the lines that draw it, since a picture's colour is out of a check's reach and follows no scheme. Page script, as text, since the checks are compiled without the DOM's types.
 * @param selector - The popup.
 * @param items - Its items.
 * @returns The page script.
 */
function itemsScript(selector: string, items: ItemsOf): string {
  return `(() => {
    ${CONTRAST_HELPERS}
    const shown = (element) => element.checkVisibility() && element.getBoundingClientRect().height > 1;
    const popup = [...document.querySelectorAll(${JSON.stringify(selector)})].find(shown);
    if (popup === undefined) throw new Error("the popup closed before its items were read");
    const drawnItems = [...popup.querySelectorAll(${JSON.stringify(items.each)})].filter(shown);
    const isCurrent = (item) => item.matches(${JSON.stringify(items.current)});
    const problems = [];
    const current = drawnItems.flatMap((item, place) => (isCurrent(item) ? [place] : []));
    const rest = drawnItems.find((item) => !isCurrent(item) && !item.matches(":hover, [aria-disabled=true], [disabled]"));
    if (current.length > 0 && rest !== undefined) {
      const item = drawnItems[current[0]];
      const style = getComputedStyle(item);
      const outlined = style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0;
      const byFill = ratio(behind(item), behind(rest));
      const byOutline = outlined ? ratio(drawn(rgba(style.outlineColor), behind(rest)), behind(rest)) : 1;
      const best = Math.max(byFill, byOutline);
      if (best < ${String(NON_TEXT_MIN)}) problems.push("the item the keys are on, " + JSON.stringify(item.textContent.trim().slice(0, 30)) + ", stands out from the others by " + best.toFixed(2) + " under ${String(NON_TEXT_MIN)}");
    }
    for (const tick of popup.querySelectorAll(".blocklyMenuItemSelected .blocklyMenuItemCheckbox")) {
      const style = getComputedStyle(tick);
      const found = Number.parseFloat(style.borderBottomWidth) > 0 ? ratio(rgba(style.borderBottomColor), behind(tick.parentElement)) : 1;
      if (found < ${String(NON_TEXT_MIN)}) problems.push("the tick of the chosen item is " + found.toFixed(2) + " under ${String(NON_TEXT_MIN)}");
    }
    const makes = drawnItems.map((item) => [...item.querySelectorAll("*")].map((held) => held.tagName + "." + (held.getAttribute("class") ?? "")).join(" "));
    return { current, drawn: drawnItems.length, makes, problems };
  })()`;
}

/**
 * Moves the arrow keys on through a popup's items until one of each make has been the current one, and reads each new make while the keys are on it, since what an item holds (a description, a shortcut, a match marked in its words) is drawn in other colours when it is the current one. Items of one make are drawn alike, so a long list of them costs no more than a short one. The walk also ends where the keys come back to an item already passed, or stay where they are.
 * @param page - The page, with the popup open and the keys on one item.
 * @param selector - The popup.
 * @param items - Its items.
 * @param first - The items as they stand.
 * @returns One line for each problem.
 */
async function walkedProblems(
  page: Page,
  selector: string,
  items: ItemsOf,
  first: Items,
): Promise<readonly string[]> {
  const read = async (): Promise<Items> => page.evaluate<Items>(itemsScript(selector, items));
  const unread = new Set(first.makes);
  for (const place of first.current) {
    unread.delete(first.makes[place] ?? "");
  }
  const step = async (
    now: Items,
    passed: ReadonlySet<number>,
    problems: readonly string[],
  ): Promise<readonly string[]> => {
    if (unread.size === 0) {
      return problems;
    }
    await page.keyboard.press("ArrowDown");
    const next = await read();
    const [place] = next.current;
    if (place === undefined || passed.has(place) || place === now.current[0]) {
      return problems;
    }
    const through = new Set([...passed, place]);
    if (!unread.delete(next.makes[place] ?? "")) {
      return step(next, through, problems);
    }
    await settleColoursInPlace(page, "allowed");
    const settled = await read();
    const found = [
      ...settled.problems,
      ...(await textProblems(page, `${selector} ${items.current}`)),
    ];

    return step(next, through, [...problems, ...found]);
  };

  return step(first, new Set(first.current), []);
}

/**
 * Puts a popup's items through the arrow key and the pointer, and reads each state.
 * @param page - The page, with the popup open and the pointer off it.
 * @param selector - The popup.
 * @param shown - The popup, drawn.
 * @param items - Its items.
 * @returns One line for each problem, starting with the state it was found in.
 */
async function itemProblems(
  page: Page,
  selector: string,
  shown: Readonly<Locator>,
  items: ItemsOf,
): Promise<readonly string[]> {
  const read = async (): Promise<Items> => page.evaluate<Items>(itemsScript(selector, items));
  const rest = await read();
  expect(rest.drawn, `${selector} has fewer than two items to move between`).toBeGreaterThan(1);
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(async () => (await read()).current, `the arrow key moved to no item of ${selector}`)
    .not.toEqual(rest.current);
  await settleColoursInPlace(page, "allowed");
  const keyed = await read();
  expect(keyed.current, `the arrow key is on one item of ${selector}`).toHaveLength(1);
  const keyedText = await textProblems(page, selector);
  // Read without leaving the page, as the popups that close when the pointer leaves are: axe's second page takes Firefox's pointer and focus off the page and has hung with a list open.
  const axeKeyed = (await violationsInPlace(page)).map((violation) => `axe: ${violation}`);
  const walked = await walkedProblems(page, selector, items, keyed);

  const other = keyed.current.includes(0) ? 1 : 0;
  let hovered = keyed;
  // A pointer that arrives while the page is still laying out can be reported to have left the item it came to rest on, so it leaves and enters again, as a person's does, until one item is marked.
  await expect(async () => {
    await page.mouse.move(AWAY.x, AWAY.y);
    await shown.locator(items.each).nth(other).hover();
    await settleColoursInPlace(page, "allowed");
    hovered = await read();
    expect(
      hovered.current,
      `one item of ${selector} is marked with the pointer on another`,
    ).toHaveLength(1);
  }).toPass({ timeout: MARK_HANG_GUARD_MS });
  const hoveredText = await textProblems(page, selector);

  return [
    ...rest.problems.map((problem) => `at rest: ${problem}`),
    ...[...keyed.problems, ...keyedText, ...axeKeyed].map(
      (problem) => `after an arrow key: ${problem}`,
    ),
    ...walked.map((problem) => `on a later item: ${problem}`),
    ...[...hovered.problems, ...hoveredText].map((problem) => `under the pointer: ${problem}`),
  ];
}

/**
 * Reads an open popup as someone would who has to see it and someone who has it read out: axe's WCAG rules over the page with the popup open, and the contrast of its words and icons at rest, with an item reached by the arrow keys, with another under the pointer, and, in one the user opened that is no list, with the control the Tab key reaches focused.
 * @param page - The page, with the popup open.
 * @param popup - The popup.
 * @returns One line for each problem, starting with the state it was found in.
 */
export async function popupProblems(page: Page, popup: Legible): Promise<readonly string[]> {
  const { items, opening, selector } = popup;
  const shown = page.locator(selector).filter({ visible: true }).first();
  await settleColours(page);
  await expect(shown, `${selector} closed before it was read`).toBeVisible();
  const rest = [
    ...(await violations(page)).map((violation) => `axe: ${violation}`),
    ...(await bestPracticeViolations(page)).map((violation) => `axe: ${violation}`),
    ...(await textProblems(page, selector)).map((problem) => `at rest: ${problem}`),
  ];
  if (items !== undefined) {
    return [...rest, ...(await itemProblems(page, selector, shown, items))];
  }
  await expect(
    shown.locator("[role=menuitem], [role=option]"),
    `${selector} holds items this check was not told how to move between`,
  ).toHaveCount(0);
  // One that shows by itself or while something has the focus may close as the focus moves on.
  if (opening !== "asked") {
    return rest;
  }
  await page.keyboard.press("Tab");
  await settleColoursInPlace(page, "allowed");
  await expect(shown, `${selector} closed on the Tab key`).toBeVisible();

  return [
    ...rest,
    ...(await textProblems(page, selector)).map((problem) => `after the Tab key: ${problem}`),
  ];
}

/**
 * Reads what shows only while the pointer rests on something: axe's WCAG rules over the page, and the contrast of its words.
 * @param page - The page, with it shown.
 * @param selector - What is shown.
 * @returns One line for each problem.
 */
export async function restingProblems(page: Page, selector: string): Promise<readonly string[]> {
  await settleColoursInPlace(page, "allowed");
  const problems = [
    ...(await textProblems(page, selector)),
    ...(await violationsInPlace(page)).map((violation) => `axe: ${violation}`),
    ...(await bestPracticeViolationsInPlace(page)).map((violation) => `axe: ${violation}`),
  ];
  // Read again last, and at once, so what was measured is known to have been there throughout.
  expect(
    await page.locator(selector).filter({ visible: true }).first().isVisible(),
    `${selector} closed as it was read`,
  ).toBe(true);

  return problems;
}
