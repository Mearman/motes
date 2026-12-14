const MILLISECONDS_PER_SECOND = 1000;
/** The slowest connection the app is asked to work on, in bytes a second: one megabit, which is what a request the running service worker answers is assumed to be downloaded at. */
const SLOWEST_BYTES_PER_SECOND = 125_000;

/**
 * How long the notice waits for the browser to activate a new service worker after the user takes the update, before it offers a plain reload.
 * The browser activates the worker once the running one has answered every request it was handed, and the longest such request is a download of the largest file the app serves, so the wait is that file's size at the slowest connection.
 * @param largestFileBytes - The size of the largest file the service worker answers, in bytes.
 * @returns The wait in milliseconds.
 */
export function activationWaitMs(largestFileBytes: number): number {
  return Math.ceil(largestFileBytes / SLOWEST_BYTES_PER_SECOND) * MILLISECONDS_PER_SECOND;
}
