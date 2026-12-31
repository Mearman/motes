import { MantineProvider } from "@mantine/core";
import { createElement } from "react";
import type { ReactElement } from "react";
import { vi } from "vitest";
import { OVERLAYS_ID, resolver, theme } from "../src/theme/theme.ts";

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
 * Gives jsdom the layout calls it lacks, which Mantine and CodeMirror make: `matchMedia` for the colour scheme and the breakpoints, answering the queries given with a match and every other with none (a light, wide screen when none is given); a `ResizeObserver` that never reports; the document's fonts, which never load; and a range's rectangles, which are empty since nothing is laid out.
 * @param matching - The queries that match.
 */
export function stubMatchMedia(matching: readonly string[] = []): void {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: noRects });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => document.createElement("div").getBoundingClientRect(),
  });
  Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
  Object.defineProperty(window, "ResizeObserver", {
    configurable: true,
    value: StillResizeObserver,
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      matches: matching.includes(query),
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
  // The theme draws what opens over the page into an element of index.html, without which it would be drawn nowhere. A test that renders to a string has no document, and a portal draws nothing there.
  if (typeof document !== "undefined" && document.getElementById(OVERLAYS_ID) === null) {
    const overlays = document.createElement("div");
    overlays.id = OVERLAYS_ID;
    document.body.append(overlays);
  }

  return createElement(
    MantineProvider,
    { cssVariablesResolver: resolver, forceColorScheme: scheme, theme },
    element,
  );
}
