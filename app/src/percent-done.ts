const PERCENT = 100;

/**
 * How much of a piece of work is done, as a progress bar's value. A bar says its value to a screen reader digit for digit, so it is a whole number, rounded down so that it says 100 only once all is done.
 * @param done - How much is done.
 * @param total - How much there is, which is more than 0.
 * @returns The whole percentage.
 */
export function percentDone(done: number, total: number): number {
  return Math.floor((done * PERCENT) / total);
}
