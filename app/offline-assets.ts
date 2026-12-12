import { VERSION_FILE } from "./src/offline/paths.ts";

/** The built files the app never needs from a cache, each with why: the service worker's own scripts, which the browser fetches to check for an update and keeps itself, and the build's id, which must always answer with the live deployment. */
export const NEVER_CACHED: readonly { readonly pattern: RegExp; readonly why: string }[] = [
  { pattern: /^sw\.js$/u, why: "the service worker, which the browser fetches and keeps itself" },
  {
    pattern: /^workbox-[\w-]+\.js$/u,
    why: "the Workbox runtime the service worker imports, which the browser keeps with it",
  },
  {
    pattern: new RegExp(`^${VERSION_FILE.replaceAll(".", "\\.")}$`, "u"),
    why: "the build's id, polled to see which deployment is live",
  },
];

/**
 * The Workbox glob options that precache every built file except the runtime-cached directory and the files the service worker never caches, so a file the build gains is precached without a change here.
 * @param runtimeDirectory - The directory, below the build's root and ending in `/`, whose files are cached at run time instead.
 * @returns The `globPatterns` and `globIgnores` options.
 */
export function precacheGlobs(runtimeDirectory: string): {
  readonly globPatterns: string[];
  readonly globIgnores: string[];
} {
  return {
    // The web app manifest is left out of the glob because the PWA plugin adds it to the precache itself, and listing it twice with two revisions makes Workbox's install fail.
    globIgnores: [
      `${runtimeDirectory}**`,
      "sw.js",
      "workbox-*.js",
      VERSION_FILE,
      "manifest.webmanifest",
    ],
    globPatterns: ["**/*"],
  };
}
