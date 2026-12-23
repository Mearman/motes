import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { z } from "zod";

/** The separator between a test's file, the titles of the suites around it and its own title in a test's key. */
const KEY_SEPARATOR = " › ";

/** The configured reporter that divides a sharded run by cost, which a listing names again because `--reporter` replaces the configured ones. */
const SHARDING_REPORTER = "./e2e/support/cost-sharding-reporter.ts";

/** The bytes in a kibibyte, and so in a mebibyte its square. */
const BYTES_PER_KIB = 1024;
const BYTES_PER_MIB = BYTES_PER_KIB ** 2;

/** The milliseconds in a second, the unit of a result's duration. */
const MS_PER_SECOND = 1000;

/** The largest listing Playwright's JSON reporter writes that this reads, in mebibytes: the listing names every test of the suite with its title. */
const LISTING_LIMIT_MIB = 64;

/** The part of a Playwright JSON report or listing that names tests: a suite holds specs and further suites, a spec holds one test per project, and a test holds one result per attempt (none in a listing). */
const SPEC = z.object({
  tests: z.array(
    z.object({
      projectName: z.string(),
      results: z.array(z.object({ duration: z.number() })).optional(),
    }),
  ),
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

const REPORT = z.object({ suites: z.array(SUITE) });

/** The part of a Playwright JSON report that says what went wrong outside a test, such as a file that did not load. */
const REPORT_ERRORS = z.object({ errors: z.array(z.object({ message: z.string() })) });

/** One test of one project in a report or listing. */
export interface ReportedTest {
  /** The project (the browser engine) the test belongs to. */
  readonly project: string;
  /** The test's key: its file, the titles of the suites around it and its own title, unique within a project. */
  readonly key: string;
  /** How long each attempt took, in seconds; empty for a listing, which runs nothing. */
  readonly seconds: readonly number[];
}

/**
 * Builds a test's key from its position in the suite tree, which is how the table of costs names it.
 * @param titles - The test's file relative to the test directory, then the titles of the suites around it and its own title, outermost first.
 * @returns The key.
 */
export function testKey(titles: readonly string[]): string {
  return titles.join(KEY_SEPARATOR);
}

/**
 * Walks a suite for its tests.
 * @param suite - A suite of the report; the first level is a file, whose title is its path.
 * @param trail - The titles of the suites above it, outermost first.
 * @returns Each test below the suite.
 */
function testsBelow(suite: Suite, trail: readonly string[]): readonly ReportedTest[] {
  const here = [...trail, suite.title];
  const own = (suite.specs ?? []).flatMap((spec) =>
    spec.tests.map((test) => ({
      key: testKey([...here, spec.title]),
      project: test.projectName,
      seconds: (test.results ?? []).map((result) => result.duration / MS_PER_SECOND),
    })),
  );

  return [...own, ...(suite.suites ?? []).flatMap((child) => testsBelow(child, here))];
}

/**
 * Names the tests of a Playwright JSON report or listing.
 * @param report - The parsed report (`reporter: json`) or listing (`--list --reporter=json`).
 * @returns Each test of each project, with how long it took when the report ran it.
 * @throws Error when the value is not a Playwright JSON report.
 */
export function reportedTests(report: unknown): readonly ReportedTest[] {
  return REPORT.parse(report).suites.flatMap((file) => testsBelow(file, []));
}

/**
 * Says why a listing that exited non-zero did so. The JSON reporter writes the errors it collects into its report on stdout, leaving stderr to warnings; when Playwright stops before any reporter runs, stdout holds no report and stderr has the reason.
 * @param stdout - What the listing wrote to stdout.
 * @param stderr - What the listing wrote to stderr.
 * @returns The report's error messages, when there is a report, followed by stderr.
 */
function failureReason(stdout: string, stderr: string): string {
  const reported = stdout.startsWith("{")
    ? REPORT_ERRORS.parse(JSON.parse(stdout)).errors.map((error) => error.message)
    : [];

  return [...reported, stderr].join("\n");
}

/**
 * Lists the tests a run with the given filter would run, without running them.
 * @param root - The directory of `playwright.config.ts`.
 * @param filter - The arguments that select tests, as the run would pass them (`--grep`, `--grep-invert`, `--project`, `--shard`).
 * @param env - Environment variables for the run, such as the one that makes a sharded run divide its tests by cost.
 * @returns Each test of each selected project, as the run would run it: the configured reporter that divides a sharded run takes part, so a listing of a shard is the shard's tests.
 * @throws Error when Playwright fails to list, with the errors Playwright reported.
 */
export function listTests(
  root: string,
  filter: readonly string[],
  env: Readonly<Record<string, string>> = {},
): readonly ReportedTest[] {
  // The locked Playwright's own command line, run by the Node that is running this, so no package manager is needed to find it.
  const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
  const listing = spawnSync(
    process.execPath,
    [cli, "test", "--list", `--reporter=json,${SHARDING_REPORTER}`, ...filter],
    {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, ...env },
      maxBuffer: LISTING_LIMIT_MIB * BYTES_PER_MIB,
    },
  );
  // A process that never ran, or whose output overran the buffer, has no report to read.
  if (listing.error !== undefined) {
    throw new Error(`playwright test --list did not run: ${listing.error.message}`);
  }
  if (listing.status !== 0) {
    throw new Error(
      `playwright test --list failed (${String(listing.status)}): ${failureReason(listing.stdout, listing.stderr)}`,
    );
  }

  return reportedTests(JSON.parse(listing.stdout));
}
