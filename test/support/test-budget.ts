/**
 * The least a derived budget gives, in milliseconds: the limit vitest applies to a test that sets no timeout, so a small count never gives a test less than a test with no count has, and the fixed cost of starting any test is always covered.
 */
export const BUDGET_FLOOR_MS = 5_000;

/**
 * How many times the cost measured on an idle host a budget allows, to cover a host shared with other test runs, a slower runner than the one measured on, and the first call of a code path that runs cold.
 */
export const LOAD_MARGIN = 10;

/**
 * Derives a test's time budget from the work it does.
 * Pass the result as the `timeout` option of the test, as in `it(name, { timeout: budgetFor(count, MS_PER_UNIT) }, run)`, and name the cost per unit beside the count it multiplies.
 * @param units - How many units of work the test does: documents drawn, ticks stepped, models run. Zero or more.
 * @param msPerUnit - What one unit costs on an idle host in milliseconds, taken as the slowest of repeated runs there.
 * @returns The milliseconds the test may take: the measured cost of the whole count times the load margin, and never less than the floor.
 * @throws RangeError when either argument is negative or not finite.
 */
export function budgetFor(units: number, msPerUnit: number): number {
  if (!Number.isFinite(units) || units < 0 || !Number.isFinite(msPerUnit) || msPerUnit < 0) {
    throw new RangeError(
      `a budget needs a finite count and cost of zero or more, got ${String(units)} and ${String(msPerUnit)}`,
    );
  }

  return Math.max(BUDGET_FLOOR_MS, Math.ceil(units * msPerUnit * LOAD_MARGIN));
}
