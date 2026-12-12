import type { Vector3 } from "@mearman/motes/web";
import { workbench } from "../../theme/theme.ts";

/**
 * The colours of the three-dimensional views that follow the colour scheme, as red, green and blue bytes. The cells keep their palette colours, the same in either scheme, so they match the legend.
 */
export interface SchemeColours {
  /** The background, the stage the simulation is drawn on. */
  readonly stage: Vector3;
  /** The box's edges. */
  readonly frame: Vector3;
  /** The outline of agent marks: body text, which contrasts with the stage. */
  readonly ink: Vector3;
  /** The gizmo's three axes, across, up and in depth. */
  readonly axes: readonly Vector3[];
}

/** The theme variables each colour comes from. */
const SOURCES = {
  axes: [
    "var(--mantine-color-red-6)",
    "var(--mantine-color-green-6)",
    "var(--mantine-color-blue-6)",
  ],
  frame: "var(--mantine-color-dimmed)",
  ink: "var(--mantine-color-text)",
  stage: workbench.stage,
} as const;

const RGB = 3;

/**
 * Resolves the theme's colours where they apply: a probe element takes each as its colour, and a one-pixel canvas reads the colour back as bytes, whatever notation the browser computes it in.
 * @param within - An element under the theme's provider, whose scheme the colours follow.
 * @returns The colours.
 * @throws Error when the browser gives no two-dimensional canvas context.
 */
export function resolveSchemeColours(within: HTMLElement): SchemeColours {
  const probe = document.createElement("span");
  probe.hidden = true;
  within.append(probe);
  const pixel = document.createElement("canvas");
  pixel.width = 1;
  pixel.height = 1;
  const context = pixel.getContext("2d", { willReadFrequently: true });
  if (context === null) {
    probe.remove();
    throw new Error("this browser has no two-dimensional canvas");
  }
  const read = (source: string): Vector3 => {
    probe.style.color = source;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
    const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data.subarray(0, RGB);

    return [red, green, blue];
  };
  try {
    return {
      axes: SOURCES.axes.map(read),
      frame: read(SOURCES.frame),
      ink: read(SOURCES.ink),
      stage: read(SOURCES.stage),
    };
  } finally {
    probe.remove();
  }
}
