import type { Page } from "@playwright/test";
import { FIRST_FRAME } from "../../app/src/editor/framing.ts";

/** How far in pixels a block may sit past the edge of the workspace for rounding. */
export const EDGE_PX = 1;

/** How far the measured scale may sit from the one the framing rule gives, for rounding in the measurement. */
const SCALE_TOLERANCE = 0.01;

/** The framing of the program on first show, as measured in the page: the visible block area beside the toolbox, the scale, the left and right edges of the blocks in view, each measured without the blocks inside or below it, and the scale the framing rule gives for the blocks the first screen can show. */
export interface Framing {
  readonly expected: number;
  readonly lefts: readonly number[];
  readonly right: number;
  readonly scale: number;
  readonly visible: readonly [number, number];
}

/**
 * Measures how the block view framed the program on first show, and works out from the drawn blocks the scale the framing rule gives: the width of the blocks the first screen can show at the least scale, fitted to the visible width less a margin each side, between the least and the greatest scales.
 * @param page - A model's page with its source docked beside the stage.
 * @returns The framing.
 */
export async function framing(page: Page): Promise<Framing> {
  const measured: unknown = await page.evaluate(`(() => {
    const svg = document.querySelector(".blocklySvg").getBoundingClientRect();
    const toolbox = document.querySelector(".blocklyToolbox");
    const canvas = document.querySelector(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas");
    const scale = Number(/scale\\(([0-9.]+)\\)/u.exec(canvas.getAttribute("transform"))[1]);
    // A toolbox that is put away has no box, and the blocks have the whole view.
    const left = Math.max(svg.left, toolbox === null ? svg.left : toolbox.getBoundingClientRect().right);
    // A block's own shape: the box an element is drawn in counts its outline as well, which the framing leaves to the margin.
    const all = [...canvas.querySelectorAll(".blocklyBlock")].map((block) => {
      const path = block.querySelector(":scope > .blocklyPath");
      const shape = path.getBBox();
      const place = path.getScreenCTM();
      const left = place.a * shape.x + place.e;
      const top = place.d * shape.y + place.f;
      return { bottom: top + place.d * shape.height, left, right: left + place.a * shape.width, top };
    });
    const top = Math.min(...all.map((rect) => rect.top));
    const start = Math.min(...all.map((rect) => rect.left));
    const firstScreen = all.filter((rect) => (rect.top - top) / scale < svg.height / ${String(FIRST_FRAME.minScale)});
    const need = (Math.max(...firstScreen.map((rect) => rect.right)) - start) / scale;
    const fit = (svg.right - left - 2 * ${String(FIRST_FRAME.margin)}) / need;
    const shown = all.filter((rect) => rect.top < svg.bottom && rect.bottom > svg.top);
    return {
      expected: Math.min(${String(FIRST_FRAME.maxScale)}, Math.max(${String(FIRST_FRAME.minScale)}, fit)),
      lefts: shown.map((rect) => rect.left),
      right: Math.max(...shown.map((rect) => rect.right)),
      scale,
      visible: [left, svg.right],
    };
  })()`);
  if (
    typeof measured !== "object" ||
    measured === null ||
    !("expected" in measured) ||
    !("lefts" in measured) ||
    !("right" in measured) ||
    !("scale" in measured) ||
    !("visible" in measured) ||
    !Array.isArray(measured.lefts) ||
    !Array.isArray(measured.visible) ||
    typeof measured.expected !== "number" ||
    typeof measured.right !== "number" ||
    typeof measured.scale !== "number"
  ) {
    throw new TypeError("the block view did not draw a program to measure");
  }

  return {
    expected: measured.expected,
    lefts: measured.lefts.map(Number),
    right: measured.right,
    scale: measured.scale,
    visible: [Number(measured.visible[0]), Number(measured.visible[1])],
  };
}

/**
 * What is wrong with a program's framing on first show: a block in view that starts left of the workspace, a scale other than the framing rule's, or, where the rule fitted the blocks above the least scale, a block in view that ends past the workspace.
 * @param framed - The measured framing.
 * @returns A description of each problem, none when the framing is right.
 */
export function framingProblems(framed: Framing): readonly string[] {
  const [left, right] = framed.visible;
  const cut = framed.lefts.filter((edge) => edge < left - EDGE_PX).length;

  return [
    ...(cut > 0 ? [`${String(cut)} blocks start left of the workspace`] : []),
    ...(Math.abs(framed.scale - framed.expected) > SCALE_TOLERANCE
      ? [`drawn at ${String(framed.scale)}, not ${String(framed.expected)}`]
      : []),
    ...(framed.scale > FIRST_FRAME.minScale && framed.right > right + EDGE_PX
      ? [
          `fitted at ${String(framed.scale)} yet ends ${String(framed.right - right)} px past the workspace`,
        ]
      : []),
  ];
}
