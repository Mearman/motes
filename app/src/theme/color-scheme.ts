/** The key the chosen colour scheme is kept under in local storage. */
export const COLOR_SCHEME_KEY = "motes-color-scheme";

/** The scheme a first visit opens in: the system's. */
export const DEFAULT_COLOR_SCHEME = "auto";

/**
 * The script that sets the colour scheme on the document before the first paint, so a page never flashes the other scheme while React starts. It mirrors Mantine's `ColorSchemeScript`, which only an app rendered on a server can place in the head.
 * @returns The script's source.
 */
export function colorSchemeScript(): string {
  return [
    "try {",
    `  var stored = window.localStorage.getItem(${JSON.stringify(COLOR_SCHEME_KEY)});`,
    `  var scheme = stored === "light" || stored === "dark" || stored === "auto" ? stored : ${JSON.stringify(DEFAULT_COLOR_SCHEME)};`,
    '  var computed = scheme !== "auto" ? scheme : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";',
    '  document.documentElement.setAttribute("data-mantine-color-scheme", computed);',
    "} catch (error) {}",
  ].join("\n");
}
