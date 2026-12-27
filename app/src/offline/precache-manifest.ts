/** The query parameter Workbox adds to a precache entry's address to key it by revision. */
export const REVISION_PARAMETER = "__WB_REVISION__";

/** One file the service worker precaches. */
export interface PrecacheEntry {
  /** The address the app requests the file at. */
  readonly url: string;
  /** The address the file is stored under in the precache: the address itself, or with the revision in its query. */
  readonly key: string;
}

/** An entry of the generated service worker's precache manifest, in the form Workbox writes it: `{url:"index.html",revision:null}`. */
const MANIFEST_ENTRY = /\{url:"(?<url>[^"]+)",revision:(?<revision>null|"[^"]*")\}/gu;

/**
 * The files a generated service worker precaches, read from its precache manifest, with the key Workbox stores each under.
 * @param source - The service worker's source.
 * @param script - The address the service worker's script is served at, which the manifest's paths are relative to.
 * @returns The entries, in manifest order.
 */
export function precacheEntries(source: string, script: string): PrecacheEntry[] {
  return [...source.matchAll(MANIFEST_ENTRY)].map((match) => {
    const url = new URL(match.groups?.url ?? "", script);
    const revision = match.groups?.revision ?? "null";
    const key = new URL(url.href);
    if (revision !== "null") {
      key.searchParams.set(REVISION_PARAMETER, revision.slice(1, -1));
    }

    return { key: key.href, url: url.href };
  });
}
