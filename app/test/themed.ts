import { MantineProvider } from "@mantine/core";
import { createElement } from "react";
import type { ReactElement } from "react";
import { vi } from "vitest";
import { resolver, theme } from "../src/theme/theme.ts";

/**
 * Gives jsdom the `matchMedia` it lacks, which Mantine reads for the colour scheme and the breakpoints, answering every query with no match: a light, wide screen.
 */
export function stubMatchMedia(): void {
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
  return createElement(MantineProvider, {
    children: element,
    cssVariablesResolver: resolver,
    forceColorScheme: scheme,
    theme,
  });
}
