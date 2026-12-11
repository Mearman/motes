import { computeDigests } from "./digests.ts";

/** The browser bundle's only job: publish the digests so a test can read them out of the page. */
Object.defineProperty(globalThis, "motesDigests", { value: computeDigests() });
