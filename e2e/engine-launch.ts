import type { LaunchOptions } from "@playwright/test";

/** The browser engines the checks run in. */
export type EngineName = "chromium" | "firefox" | "webkit";

/** Whether Firefox runs headless: everywhere but on a Linux machine with a display, where it runs headed to draw WebGL2 (see {@link launchOptionsFor}). */
export const FIREFOX_HEADLESS = !(
  process.platform === "linux" && process.env.DISPLAY !== undefined
);

/** Every engine the checks run in. */
export const ENGINE_NAMES: readonly EngineName[] = ["chromium", "firefox", "webkit"];

/**
 * Whether a name is one of the engines.
 * @param name - The name, as `MOTES_BROWSERS` or a project gives it.
 * @returns Whether it names an engine.
 */
export function isEngineName(name: string): name is EngineName {
  return ENGINE_NAMES.some((engine) => engine === name);
}

/**
 * How each engine is launched so that it draws WebGL2 on a machine with no GPU, as a CI runner or a container is, and the 3D views are checked in every engine rather than skipped in one:
 * - Chromium draws with SwiftShader, which it allows only when asked.
 * - Firefox draws WebGL only through a GL driver, which headless Firefox on Linux does not load; on a Linux machine with a display, such as a CI runner under `xvfb-run`, it runs headed and draws with Mesa's software rasteriser. Elsewhere it runs headless.
 * - WebKit draws with its own software path as it is.
 * @param name - The engine.
 * @returns Its launch options.
 */
export function launchOptionsFor(name: EngineName): LaunchOptions {
  // Each engine names its arguments, even none: a browser launched from a check inherits the project's launch options, so another engine's arguments would otherwise reach it.
  const options: Readonly<Record<EngineName, LaunchOptions>> = {
    chromium: { args: ["--enable-unsafe-swiftshader"] },
    firefox: { args: [], headless: FIREFOX_HEADLESS },
    webkit: { args: [] },
  };

  return options[name];
}
