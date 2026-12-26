import type { Page } from "@playwright/test";

/**
 * Page script, as text since the checks are compiled without the DOM's types: the colour helpers the contrast checks share, to be placed at the head of a script that runs in the page. Its functions are `rgba` (a CSS colour as four numbers, resolved by a canvas, so any colour syntax the browser reads works), `ratio` (the WCAG contrast of two colours), `behind` (the colour an element is drawn over: its ancestors' backgrounds blended down to the first opaque one, the page's canvas white where none is) and `drawn` (the colour a foreground is seen as on a background, by its alpha).
 */
export const CONTRAST_HELPERS = `
const probe = document.createElement("canvas");
probe.width = 1; probe.height = 1;
const probeContext = probe.getContext("2d", { willReadFrequently: true });
const rgba = (css) => {
  probeContext.clearRect(0, 0, 1, 1);
  probeContext.fillStyle = "#000";
  probeContext.fillStyle = css;
  probeContext.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probeContext.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
};
const channel = (value) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
const behind = (element) => {
  const layers = [];
  for (let holder = element; holder !== null; holder = holder.parentElement) {
    const colour = rgba(getComputedStyle(holder).backgroundColor);
    if (colour[3] > 0) { layers.push(colour); if (colour[3] === 1) break; }
  }
  return layers.reduceRight((under, layer) => [...over(layer, under), 1], [255, 255, 255, 1]);
};
const drawn = (foreground, background) => foreground[3] === 1 ? foreground : [...over(foreground, background), 1];
`;

/** The least contrast of text against its background: WCAG 2.2 SC 1.4.3 Contrast (Minimum), level AA. */
const TEXT_MIN = 4.5;
/** The least contrast of large text, 24px or 18.66px bold and over: the same criterion. */
const LARGE_TEXT_MIN = 3;
/** The least contrast of an icon against what it is drawn on: WCAG 2.2 SC 1.4.11 Non-text Contrast. */
const NON_TEXT_MIN = 3;

/** The fields whose value, or the placeholder that stands in for it, is text drawn in the field's own colours and in no text node of the page. */
const TEXT_FIELDS =
  "textarea, input:not([type]), input[type=text], input[type=search], input[type=number]";

/**
 * Run in the page: one line for each run of text drawn in part of the page whose colour, counting the opacity of the element and everything above it, contrasts with what it is drawn on by less than the least for its size, or one line saying no text was found. The words a field holds are read with the rest, and so are words drawn as SVG, by their fill and that of the shape drawn under them. Text of a disabled control is exempt from the rule, as is pure decoration (hidden from assistive technology, such as the header's crumb separator), and text clipped away for assistive technology alone is not drawn. Page script, as text: the checks are compiled without the DOM's types.
 * @param within - A selector of the parts of the page to read.
 * @returns The page script.
 */
function pageText(within: string): string {
  return `(() => {
    ${CONTRAST_HELPERS}
    const opacityOf = (element) => { let product = 1; for (let holder = element; holder !== null; holder = holder.parentElement) product *= Number(getComputedStyle(holder).opacity); return product; };
    const filled = (element) => {
      const style = getComputedStyle(element);
      if (!style.fill.startsWith("rgb")) return [0, 0, 0, 0];
      const colour = rgba(style.fill);
      return [colour[0], colour[1], colour[2], colour[3] * Number(style.fillOpacity)];
    };
    // What a run of SVG text is drawn on: the nearest opaque shape drawn before it that holds its centre, and where there is none what the whole drawing stands on.
    const underSvg = (element) => {
      const text = element.getBoundingClientRect();
      const x = text.x + text.width / 2;
      const y = text.y + text.height / 2;
      for (let node = element; node.ownerSVGElement !== null && node.ownerSVGElement !== undefined; node = node.parentElement) {
        for (let before = node.previousElementSibling; before !== null; before = before.previousElementSibling) {
          const shapes = [before, ...before.querySelectorAll("*")].filter((shape) => shape.matches("circle, ellipse, path, polygon, rect")).reverse();
          for (const shape of shapes) {
            const box = shape.getBoundingClientRect();
            const holds = box.left <= x && x <= box.right && box.top <= y && y <= box.bottom;
            const fill = filled(shape);
            if (holds && fill[3] === 1) return fill;
          }
        }
      }
      let drawing = element;
      while (drawing.ownerSVGElement !== null && drawing.ownerSVGElement !== undefined) drawing = drawing.ownerSVGElement;
      return behind(drawing);
    };
    const problems = [];
    let count = 0;
    const measure = (words, element, colour, faded) => {
      if (element.closest("script, style, canvas, [aria-disabled=true], [disabled], [aria-hidden=true]") !== null) return;
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (box.width <= 1 || box.height <= 1 || style.visibility === "hidden") return;
      const background = element instanceof SVGElement ? underSvg(element) : behind(element);
      const seen = drawn([colour[0], colour[1], colour[2], colour[3] * faded * opacityOf(element)], background);
      const size = Number.parseFloat(style.fontSize);
      const bold = Number.parseInt(style.fontWeight, 10) >= 700;
      const least = size >= 24 || (bold && size >= 18.66) ? ${String(LARGE_TEXT_MIN)} : ${String(TEXT_MIN)};
      count += 1;
      const found = ratio(seen, background);
      if (found < least) problems.push(JSON.stringify(words.trim().slice(0, 30)) + " in " + element.tagName.toLowerCase() + (element.getAttribute("aria-label") ? "[" + element.getAttribute("aria-label") + "]" : "") + " is rgb(" + seen.slice(0, 3).map(Math.round) + ") on rgb(" + background.slice(0, 3).map(Math.round) + "): " + found.toFixed(2) + " under " + least);
    };
    for (const root of document.querySelectorAll(${JSON.stringify(within)})) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const element = node.parentElement;
        if (node.data.trim() === "" || element === null) continue;
        measure(node.data, element, element instanceof SVGElement ? filled(element) : rgba(getComputedStyle(element).color), 1);
      }
      for (const field of [root, ...root.querySelectorAll("*")].filter((element) => element.matches(${JSON.stringify(TEXT_FIELDS)}))) {
        if (field.value !== "") {
          measure(field.value, field, rgba(getComputedStyle(field).color), 1);
        } else if (field.placeholder !== "") {
          const placeholder = getComputedStyle(field, "::placeholder");
          measure(field.placeholder, field, rgba(placeholder.color), Number(placeholder.opacity));
        }
      }
      // An icon is a graphical object drawn in the colour of its control's text, held to the non-text least (WCAG 2.2 SC 1.4.11).
      for (const icon of root.querySelectorAll("button svg, [role=button] svg")) {
        if (icon.closest("[aria-disabled=true], [disabled]") !== null) continue;
        const box = icon.getBoundingClientRect();
        if (box.width <= 1 || box.height <= 1) continue;
        const background = behind(icon.parentElement);
        const foreground = rgba(getComputedStyle(icon).color);
        const seen = drawn([foreground[0], foreground[1], foreground[2], foreground[3] * opacityOf(icon)], background);
        count += 1;
        const found = ratio(seen, background);
        if (found < ${String(NON_TEXT_MIN)}) problems.push("an icon in " + (icon.closest("button, [role=button]").getAttribute("aria-label") ?? "a control") + " is rgb(" + seen.slice(0, 3).map(Math.round) + ") on rgb(" + background.slice(0, 3).map(Math.round) + "): " + found.toFixed(2) + " under ${String(NON_TEXT_MIN)}");
      }
    }
    if (count === 0) problems.push("no text was found to measure");
    return problems;
  })()`;
}

/**
 * Measures every run of text and every icon of a control drawn on the page, or in part of it, against what it is drawn on.
 * @param page - The page, its colours settled.
 * @param within - A selector of the parts of the page to read; the whole page when left out.
 * @returns One line for each that contrasts by less than its least, or one line saying nothing was found to measure.
 */
export async function textProblems(page: Page, within = "body"): Promise<readonly string[]> {
  return await page.evaluate<readonly string[]>(pageText(within));
}
