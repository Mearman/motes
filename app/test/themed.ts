import { MantineProvider } from "@mantine/core";
import { createElement } from "react";
import type { ReactElement } from "react";
import { vi } from "vitest";
import { resolver, theme } from "../src/theme/theme.ts";

/** A `ResizeObserver` that never reports, since jsdom lays nothing out. */
class StillResizeObserver {
  /** Observes nothing: jsdom never resizes. */
  public observe(): void {
    // jsdom lays nothing out, so there is no size to report.
  }

  /** Stops observing nothing. */
  public unobserve(): void {
    // Nothing is observed.
  }

  /** Stops observing nothing. */
  public disconnect(): void {
    // Nothing is observed.
  }
}

/** An empty list of rectangles, as a range lays out to in a document that lays nothing out. */
function noRects(): DOMRectList {
  return document.createElement("div").getClientRects();
}

/**
 * Gives jsdom the layout calls it lacks, which Mantine and CodeMirror make: `matchMedia` for the colour scheme and the breakpoints, answering every query with no match (a light, wide screen); a `ResizeObserver` that never reports; and a range's rectangles, which are empty since nothing is laid out.
 */
export function stubMatchMedia(): void {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: noRects });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => document.createElement("div").getBoundingClientRect(),
  });
  Object.defineProperty(window, "ResizeObserver", {
    configurable: true,
    value: StillResizeObserver,
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      matches: false,
      media: query,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    }),
  });
}

/**
 * Wraps an element in the app's theme, as the app's root does, so Mantine components can draw.
 * @param element - The element.
 * @param scheme - The colour scheme to draw in.
 * @returns The element inside a theme provider.
 */
export function themed(element: ReactElement, scheme: "dark" | "light" = "light"): ReactElement {
  return createElement(
    MantineProvider,
    { cssVariablesResolver: resolver, forceColorScheme: scheme, theme },
    element,
  );
}
