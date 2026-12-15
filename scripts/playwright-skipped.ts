import { z } from "zod";

/** The part of a Playwright JSON report that names tests and their outcomes: a suite holds specs and further suites, a spec holds one test per project. */
const SPEC = z.object({
  tests: z.array(z.object({ projectName: z.string().optional(), status: z.string().optional() })),
  title: z.string(),
});

const SUITE = z.object({
  specs: z.array(SPEC).optional(),
  get suites() {
    return z.array(SUITE).optional();
  },
  title: z.string(),
});

type Suite = z.infer<typeof SUITE>;

const REPORT = z.object({
  suites: z.array(SUITE),
  stats: z.object({ skipped: z.number() }),
});

/**
 * Walks a suite for the tests that were skipped.
 * @param suite - A suite of the report.
 * @param trail - The titles of the suites above it, outermost first.
 * @returns A description of each skipped test below the suite.
 */
function skippedBelow(suite: Suite, trail: readonly string[]): readonly string[] {
  const here = [...trail, suite.title];
  const own = (suite.specs ?? []).flatMap((spec) =>
    spec.tests
      .filter((test) => test.status === "skipped")
      .map((test) => `${here.join(" ")} ${spec.title} [${test.projectName ?? "no project"}]`),
  );

  return [...own, ...(suite.suites ?? []).flatMap((child) => skippedBelow(child, here))];
}

/**
 * Names the tests a Playwright JSON report shows as skipped.
 * @param report - The parsed report (`reporter: json`).
 * @returns A description of each skipped test, `file: suite titles, title [project]`.
 * @throws Error when the report is not a Playwright JSON report, or its skipped count differs from the tests it names, so a report this reader cannot interpret is never read as having none.
 */
export function skippedTests(report: unknown): readonly string[] {
  const parsed = REPORT.parse(report);
  const skipped = parsed.suites.flatMap((file) =>
    skippedBelow(file, []).map((line) => line.replace(`${file.title} `, `${file.title}: `)),
  );
  if (skipped.length !== parsed.stats.skipped) {
    throw new Error(
      `the report counts ${String(parsed.stats.skipped)} skipped tests but names ${String(skipped.length)}`,
    );
  }

  return skipped;
}
