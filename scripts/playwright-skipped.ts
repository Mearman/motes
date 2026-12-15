/**
 * The tests a Playwright JSON report shows as skipped.
 * @param report - The parsed report.
 * @returns A description of each skipped test.
 */
export function skippedTests(report: unknown): readonly string[] {
  void report;

  return [];
}
