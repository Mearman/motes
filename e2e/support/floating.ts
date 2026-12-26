import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { HANG_GUARD_FRAMES } from "./settle.ts";

/** How far a box may pass the window's edge, in pixels, for sub-pixel rounding. */
const ROUNDING_PX = 0.5;
/** How many animation frames in a row the boxes must hold still for before they are read: a floating panel is placed a frame or more after it is drawn. */
const STABLE_FRAMES = 3;
/** The least side of a target, in CSS pixels: WCAG 2.2 SC 2.5.8 Target Size (Minimum). */
const TARGET_MIN_PX = 24;
/** Gives up on tooltips that never open, which is a defect worth failing on; it only guards against a hang. */
const OPEN_HANG_GUARD_MS = 60_000;
/** How much of a control's name a finding shows. */
const NAME_SHOWN = 60;

/** Page script: the names and boxes the checks below share. It is written as text, outside this file's types, since the checks are compiled without the DOM's. */
const HELPERS = `
  const nameOf = (element) => (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().replace(/\\s+/g, " ").slice(0, ${String(NAME_SHOWN)});
  const drawn = (element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width > 1 && box.height > 1 && style.visibility !== "hidden" && style.display !== "none";
  };
  const CONTROLS = "a[href], button, input:not([type=hidden]), select, textarea, summary, label, [role=button], [role=menuitem], [role=slider], [role=tab], [tabindex='0']";
`;

/** What a floating element shows and where it stands past the window, if anywhere. */
interface Floating {
  /** The element's text. */
  readonly text: string;
  /** The accessible name of the control a tooltip describes; empty for anything else. */
  readonly target: string;
  /** How far past the window's edges it runs, in words; empty when it is whole in the window. */
  readonly past: string;
}

/** What is floating over the page, and how much wider than the window it makes the document. */
interface Reading {
  readonly shown: readonly Floating[];
  readonly documentPast: number;
}

/**
 * Reads what a selector's drawn elements show and whether each is whole in the window, once their boxes have held still.
 * @param page - The page.
 * @param selector - The floating elements.
 * @returns What is shown.
 */
async function readFloating(page: Page, selector: string): Promise<Reading> {
  return page.evaluate<Reading>(`(async () => {
    ${HELPERS}
    const found = () => [...document.querySelectorAll(${JSON.stringify(selector)})].filter(drawn);
    const where = () => found().map((element) => { const box = element.getBoundingClientRect(); return [box.x, box.y, box.width, box.height].join(","); }).join(";");
    let last = where();
    for (let stable = 0, frames = 0; stable < ${String(STABLE_FRAMES)}; frames += 1) {
      if (frames === ${String(HANG_GUARD_FRAMES)}) throw new Error("the boxes never held still: " + last);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = where();
      stable = now === last ? stable + 1 : 0;
      last = now;
    }
    const root = document.documentElement;
    return {
      documentPast: root.scrollWidth - root.clientWidth,
      shown: found().map((element) => {
        const box = element.getBoundingClientRect();
        const past = [
          ["left", -box.left],
          ["right", box.right - root.clientWidth],
          ["top", -box.top],
          ["bottom", box.bottom - root.clientHeight],
        ].filter(([, by]) => by > ${String(ROUNDING_PX)}).map(([edge, by]) => by.toFixed(1) + " px past the " + edge);
        const target = element.id === "" ? null : document.querySelector('[aria-describedby~="' + CSS.escape(element.id) + '"]');
        return { past: past.join(", "), target: target === null ? "" : nameOf(target), text: nameOf(element) };
      }),
    };
  })()`);
}

/**
 * What of a reading runs out of the window.
 * @param reading - What is shown.
 * @returns One line for each floating element that is not whole in the window, and one for a document wider than the window.
 */
function problemsOf(reading: Reading): readonly string[] {
  const { documentPast, shown } = reading;

  return [
    ...shown.filter(({ past }) => past !== "").map(({ past, text }) => `"${text}" runs ${past}`),
    ...(documentPast > 0
      ? [`the document is ${String(documentPast)} px wider than the window`]
      : []),
  ];
}

/**
 * Finds what of a popup runs out of the window, or widens the document so that the page scrolls sideways.
 * @param page - The page, with the popup open.
 * @param selector - The popup.
 * @returns One line for each problem.
 */
export async function outsideWindow(page: Page, selector: string): Promise<readonly string[]> {
  const reading = await readFloating(page, selector);
  expect(reading.shown, `nothing drawn matches ${selector}`).not.toEqual([]);

  return problemsOf(reading);
}

/**
 * Counts the floating elements that are part way through opening or closing, by the opacity they fade at.
 * @param page - The page.
 * @param selector - The floating elements.
 * @returns How many are not drawn at full opacity.
 */
export async function fadedCount(page: Page, selector: string): Promise<number> {
  return page.evaluate<number>(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((element) => getComputedStyle(element).opacity !== "1").length`,
  );
}

/** The tooltip a check expects: what it says, and the name of the control it is on where another control's tooltip says the same. */
export interface ExpectedTooltip {
  readonly says: RegExp;
  readonly on?: RegExp;
}

/**
 * Opens the tooltip of every control of the page at once, as a pointer resting on each would, and reads them. A pointer rests on one control at a time, so the event it sends is sent to each: a page of dozens of controls is then read in the time one tooltip takes to open.
 * @param page - The page.
 * @param expected - The tooltips the page must show, by name; the read waits for all of them, and fails naming the ones that never open.
 * @returns One line for each tooltip that is not whole in the window, and one for a document wider than the window.
 */
export async function tooltipsOutsideWindow(
  page: Page,
  expected: Readonly<Record<string, ExpectedTooltip>>,
): Promise<readonly string[]> {
  let reading: Reading = { documentPast: 0, shown: [] };
  await expect(async () => {
    await page.evaluate(
      `for (const element of document.querySelectorAll("body *")) element.dispatchEvent(new MouseEvent("mouseenter"));`,
    );
    reading = await readFloating(page, "[role=tooltip]");
    const missing = Object.entries(expected)
      .filter(
        ([, { on, says }]) =>
          !reading.shown.some(
            ({ target, text }) => says.test(text) && (on === undefined || on.test(target)),
          ),
      )
      .map(([name]) => name);
    expect(missing, `shown: ${reading.shown.map(({ text }) => text).join(" | ")}`).toEqual([]);
  }).toPass({ timeout: OPEN_HANG_GUARD_MS });

  return problemsOf(reading);
}

/**
 * Finds the controls an overlay leaves too little of to press: those it lies over with no part left free that holds a target of the least size.
 * @param page - The page, with the overlay shown.
 * @param selector - The overlay.
 * @returns The name of each such control.
 */
export async function controlsCovered(page: Page, selector: string): Promise<readonly string[]> {
  return page.evaluate<readonly string[]>(`(() => {
    ${HELPERS}
    const overlays = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(drawn);
    if (overlays.length === 0) throw new Error("nothing drawn matches " + ${JSON.stringify(selector)});
    return overlays.flatMap((overlay) => {
      const over = overlay.getBoundingClientRect();
      const under = [...document.querySelectorAll(CONTROLS)].filter((control) => {
        if (!drawn(control) || overlay.contains(control) || control.contains(overlay)) return false;
        const box = control.getBoundingClientRect();
        const left = Math.max(box.left, over.left), right = Math.min(box.right, over.right);
        const top = Math.max(box.top, over.top), bottom = Math.min(box.bottom, over.bottom);
        if (right - left <= 1 || bottom - top <= 1) return false;
        // What is under the overlay is what a press there would reach were the overlay to let it through, so a control behind another pane is not counted.
        const drawnThere = document.elementsFromPoint((left + right) / 2, (top + bottom) / 2).find((element) => !overlay.contains(element));
        if (drawnThere === undefined || !(control.contains(drawnThere) || drawnThere.contains(control))) return false;
        const free = [
          [over.left - box.left, box.height],
          [box.right - over.right, box.height],
          [box.width, over.top - box.top],
          [box.width, box.bottom - over.bottom],
        ];
        return !free.some(([width, height]) => width >= ${String(TARGET_MIN_PX)} && height >= ${String(TARGET_MIN_PX)});
      });
      return under.map(nameOf);
    });
  })()`);
}

/**
 * Gives each control of an overlay the focus in turn and finds those that are then not seen: covered by something else, or outside the window (WCAG 2.2 SC 2.4.11 Focus Not Obscured).
 * @param page - The page, with the overlay shown.
 * @param selector - The overlay.
 * @returns The name of each such control.
 */
export async function focusObscured(page: Page, selector: string): Promise<readonly string[]> {
  return page.evaluate<readonly string[]>(`(() => {
    ${HELPERS}
    const controls = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .flatMap((overlay) => [...(overlay.matches(CONTROLS) ? [overlay] : []), ...overlay.querySelectorAll(CONTROLS)])
      .filter((control) => drawn(control) && control.tabIndex >= 0 && !control.disabled);
    return controls.flatMap((control) => {
      control.focus();
      const box = control.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return top !== null && (control.contains(top) || top.contains(control)) ? [] : [nameOf(control)];
    });
  })()`);
}
