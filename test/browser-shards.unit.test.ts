import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import playwrightConfig from "../playwright.config.ts";
import { NEXT_BUILD_COMMAND } from "../e2e/support/next-build.ts";
import { listTests, type ReportedTest } from "../e2e/support/playwright-report.ts";
import {
  BALANCE_SHARDS_ENV,
  ENGINES as BROWSER_ENGINES,
  ENGINE_SHARD_GREP_INVERT,
  costOf,
  isEngine,
  planShards,
  readCostTable,
  type Engine,
  type Shard,
} from "../e2e/support/shard-plan.ts";
import {
  BUDGET_FRACTION,
  ROOT,
  SECONDS_PER_MINUTE,
  isRecord,
  jobs,
  stepsOf,
} from "./support/workflow.ts";
import { budgetFor } from "./support/test-budget.ts";

describe("the browser engine jobs", () => {
  const JOB = "engine";
  /** How many times shorter than its job's timeout a single test's limit must be, so one hung test fails that test, with its trace, long before the job is cancelled. */
  const TEST_LIMITS_PER_JOB = 5;
  /** The milliseconds in a minute, the unit of a job's timeout. */
  const MS_PER_MINUTE = 60_000;
  /** What a shard does besides its tests: starting the container, checking out, downloading the artifacts, installing, restoring the build and building the app twice, read from the runners' logs at under two minutes and, on the slowest, under three, so stated with a margin over the first. */
  const SHARD_OVERHEAD_SECONDS = 180;
  /** What one check that opens a link in other engines costs, in seconds, in the job that runs them one after another: measured at up to 20 seconds in Chromium, which makes the link and opens it in the others. */
  const CROSS_ENGINE_TEST_SECONDS = 20;
  /** What listing one shard's tests through the cost reporter costs, in milliseconds: the listing of all twelve shards took 45.8 s on a CI runner, so a little over a twelfth of that. */
  const MS_PER_SHARD_LISTING = 3_900;

  /** One entry of the engine job's matrix: a shard of an engine's suite, and how many shards the engine has. */
  interface MatrixEntry {
    readonly engine: string;
    readonly shard: number;
    readonly shards: number;
  }

  /**
   * Reads the engine job's matrix.
   * @returns Each entry of its `include` list.
   * @throws Error when the matrix is not a list of engine, shard and shard count.
   */
  function matrix(): readonly MatrixEntry[] {
    const strategy = jobs().get(JOB)?.strategy;
    const include = isRecord(strategy) && isRecord(strategy.matrix) ? strategy.matrix.include : [];
    if (!Array.isArray(include)) {
      throw new Error(`job ${JOB} has no include list in its matrix`);
    }

    return include.map((entry: unknown) => {
      if (
        !isRecord(entry) ||
        typeof entry.engine !== "string" ||
        typeof entry.shard !== "number" ||
        typeof entry.shards !== "number"
      ) {
        throw new Error(`a matrix entry of ${JOB} is not an engine, a shard and a shard count`);
      }

      return { engine: entry.engine, shard: entry.shard, shards: entry.shards };
    });
  }

  /**
   * Reads the shard count each engine's entries declare.
   * @returns The count by engine, taken from the first entry of each.
   * @throws Error when an entry names something other than a browser engine.
   */
  function declared(): ReadonlyMap<Engine, number> {
    const counts = new Map<Engine, number>();
    for (const { engine, shards } of matrix()) {
      if (!isEngine(engine)) {
        throw new Error(`the matrix of ${JOB} names "${engine}", which is not a browser engine`);
      }
      if (!counts.has(engine)) {
        counts.set(engine, shards);
      }
    }

    return counts;
  }

  /**
   * The step that runs one engine's shard of the suite.
   * @returns The step's mapping.
   */
  function shardStep(): Record<string, unknown> {
    const step = stepsOf(JOB).find((candidate) => String(candidate.run).includes("pnpm e2e"));
    if (step === undefined) {
      throw new Error(`job ${JOB} has no step that runs the checks`);
    }

    return step;
  }

  /**
   * The workers a shard runs its tests on, as its command states them.
   * @returns The workers.
   */
  function workers(): number {
    const match = /--workers=(\d+)/u.exec(String(shardStep().run));
    if (match === null) {
      throw new Error(`the shard command of ${JOB} does not state its workers`);
    }

    return Number(match[1]);
  }

  /**
   * The job's timeout.
   * @returns The seconds.
   */
  function limitSeconds(): number {
    return Number(jobs().get(JOB)?.["timeout-minutes"]) * SECONDS_PER_MINUTE;
  }

  /** The tests of the engine shards, listed once: listing loads every spec. */
  const listing: { tests?: readonly ReportedTest[] } = {};

  /**
   * The tests the engine shards run, by engine.
   * @param engine - The engine.
   * @returns The keys of the engine's tests.
   */
  function keysOf(engine: Engine): readonly string[] {
    listing.tests ??= listTests(ROOT, ["--grep-invert", ENGINE_SHARD_GREP_INVERT]);

    return listing.tests.filter((test) => test.project === engine).map((test) => test.key);
  }

  /**
   * Divides an engine's tests over a number of shards by their costs, as the reporter does in the job.
   * @param engine - The engine.
   * @param count - The number of shards.
   * @returns The shards.
   */
  function plan(engine: Engine, count: number): readonly Shard[] {
    const costs = readCostTable();

    return planShards(
      keysOf(engine).map((key) => ({ key, seconds: costOf(costs, key, engine) })),
      count,
    );
  }

  /**
   * How long a shard is expected to take: the overhead, its tests' costs shared over the workers, and the tail of the last test to start, which in the worst order starts when the others are nearly done.
   * @param shard - The shard.
   * @returns The seconds.
   */
  function expectedSeconds(shard: Shard): number {
    const parallel = workers();

    return SHARD_OVERHEAD_SECONDS + shard.seconds / parallel + shard.longest * (1 - 1 / parallel);
  }

  /**
   * Whether every shard of an engine's plan is expected to finish inside its share of the job's timeout.
   * @param engine - The engine.
   * @param count - The number of shards.
   * @returns Each shard that is not, as a description with its expected time and the most it may take.
   */
  function overBudget(engine: Engine, count: number): readonly string[] {
    return plan(engine, count).flatMap((shard, index) => {
      const expected = expectedSeconds(shard);
      const allowed = BUDGET_FRACTION * limitSeconds();

      return expected > allowed
        ? [
            `${engine} shard ${String(index + 1)} of ${String(count)} is expected to take ${String(Math.round(expected))} s, over the ${String(allowed)} s that ${String(BUDGET_FRACTION)} of the ${String(limitSeconds())} s limit allows`,
          ]
        : [];
    });
  }

  it("splits each engine's suite into shards that together cover every test once", () => {
    const entries = matrix();
    expect([...declared().keys()]).toEqual(BROWSER_ENGINES);
    for (const [engine, count] of declared()) {
      expect(count, engine).toBeGreaterThan(1);
      expect(
        entries
          .filter((entry) => entry.engine === engine)
          .map((entry) => [entry.shard, entry.shards]),
        engine,
      ).toEqual(Array.from({ length: count }, (_, index) => [index + 1, count]));
    }
    expect(String(shardStep().run)).toContain("--shard=${{ matrix.shard }}/${{ matrix.shards }}");
    expect(String(shardStep().run)).toContain("--project=${{ matrix.engine }}");
  });

  it("divides each engine's tests over its shards by what each costs, which the reporter does only where it is asked to", () => {
    expect(shardStep().env).toEqual({ [BALANCE_SHARDS_ENV]: "1" });
    expect(String(shardStep().run)).toContain(`--grep-invert "${ENGINE_SHARD_GREP_INVERT}"`);
    expect(playwrightConfig.reporter).toContainEqual(["./e2e/support/cost-sharding-reporter.ts"]);
  });

  it("has a cost for every test the engine shards run and for no test that is gone", () => {
    const costs = readCostTable();
    for (const engine of BROWSER_ENGINES) {
      const keys = new Set(keysOf(engine));
      const missing = [...keys].filter((key) => !costs.has(key));
      const gone = [...costs.keys()].filter((key) => !keys.has(key));
      // Each engine lists the same tests, so the table's tests are the listing's.
      expect({ engine, gone, missing }, "run `pnpm shard-costs` with reports of a CI run").toEqual({
        engine,
        gone: [],
        missing: [],
      });
    }
  });

  // Playwright lists the suite once for each shard of each engine.
  it(
    "runs every test of each engine in exactly one of its shards, through the reporter that the job runs",
    {
      timeout: budgetFor(
        [...declared().values()].reduce((sum, count) => sum + count, 0),
        MS_PER_SHARD_LISTING,
      ),
    },
    () => {
      for (const [engine, count] of declared()) {
        const ran = Array.from({ length: count }, (_, index) =>
          listTests(
            ROOT,
            [
              `--project=${engine}`,
              "--grep-invert",
              ENGINE_SHARD_GREP_INVERT,
              `--shard=${String(index + 1)}/${String(count)}`,
            ],
            { [BALANCE_SHARDS_ENV]: "1" },
          ).map((test) => test.key),
        );
        // A test dropped by the reporter appears in no report, so no later check could find it: this is where it is found.
        expect(ran.flat().sort(), engine).toEqual([...keysOf(engine)].sort());
      }
    },
  );

  it("places every test of each engine in exactly one of its shards", () => {
    for (const [engine, count] of declared()) {
      const placed = plan(engine, count)
        .flatMap((shard) => shard.keys)
        .sort();
      expect(placed, engine).toEqual([...keysOf(engine)].sort());
    }
  });

  it("keeps every shard's expected time inside its share of the job's timeout, so a slower runner does not cancel it", () => {
    const over = [...declared()].flatMap(([engine, count]) => overBudget(engine, count));
    expect(over).toEqual([]);
  });

  it("uses no more shards for an engine than its suite needs, since each one installs and builds again", () => {
    for (const [engine, count] of declared()) {
      expect(
        overBudget(engine, count - 1),
        `${engine} fits in ${String(count - 1)} shards`,
      ).not.toEqual([]);
    }
  });

  it("keeps the cross-engine job, which runs its checks one after another, inside its share of the job's timeout", () => {
    const job = jobs().get("cross-engine");
    const checks = listTests(ROOT, ["--grep", "@cross-engine", "--project=chromium"]);
    const expected = SHARD_OVERHEAD_SECONDS + checks.length * CROSS_ENGINE_TEST_SECONDS;
    expect(checks.length).toBeGreaterThan(0);
    expect(expected).toBeLessThanOrEqual(
      BUDGET_FRACTION * Number(job?.["timeout-minutes"]) * SECONDS_PER_MINUTE,
    );
  });

  it("runs tests in parallel, so a shard takes whole tests and one large file cannot fill a job", () => {
    expect(playwrightConfig.fullyParallel).toBe(true);
  });

  it("prints each test as it finishes and keeps a trace of any that fails or times out", () => {
    expect(playwrightConfig.reporter).toContainEqual(["list"]);
    expect(playwrightConfig.use?.trace).toBe("retain-on-failure");
  });

  it("limits one test to a fraction of the job's timeout, so a hang fails its test and not the job", () => {
    expect(playwrightConfig.timeout).toBeLessThanOrEqual(
      (Number(jobs().get(JOB)?.["timeout-minutes"]) * MS_PER_MINUTE) / TEST_LIMITS_PER_JOB,
    );
  });

  it("runs the update checks, which the live site cannot give, in every engine's shards and fails when one is skipped", () => {
    // The update notice appears only when the browser finds a service worker script whose bytes differ from the installed one's; the deployed site serves one version, and no engine lets a test substitute the script the browser fetches for its update check, so the first two of these specs build a second version locally and are where the notice and its Reload are enforced. The third holds a first install open on a local build and is where a page opened while the worker first installs is checked to be offered no new version, which a deployed visit that starts after the install cannot reach.
    const UPDATE_SPECS = [
      "update.e2e.spec.ts",
      "update-pending.e2e.spec.ts",
      "update-first-visit.e2e.spec.ts",
    ];
    expect([...declared().keys()]).toEqual(["chromium", "firefox", "webkit"]);
    const runs = stepsOf(JOB).map((step) => String(step.run));
    const shard = runs.find((command) => command.includes("pnpm e2e"));
    expect(shard).toContain("--project=${{ matrix.engine }}");
    const excluded = /--grep-invert "(?<pattern>[^"]+)"/u.exec(String(shard))?.groups?.pattern;
    expect(excluded).toBeDefined();
    const E2E = join(import.meta.dirname, "..", "e2e");
    for (const name of UPDATE_SPECS) {
      const source = readFileSync(join(E2E, name), "utf8");
      expect(source, name).not.toMatch(new RegExp(String(excluded), "u"));
      expect(source, name).not.toMatch(/\btest\.(?:skip|fixme)\b/u);
    }
    expect(
      runs.indexOf("node scripts/assert-no-skipped-tests.ts test-results/playwright.json"),
    ).toBeGreaterThan(runs.indexOf(String(shard)));
    // The second version is built by the web server the shards start before any spec runs.
    const server = playwrightConfig.webServer;
    expect(server !== undefined && "command" in server ? server.command : "").toContain(
      NEXT_BUILD_COMMAND,
    );
  });

  it("uploads each shard's evidence when its job fails or is cancelled", () => {
    const upload = stepsOf(JOB).find((step) =>
      String(step.uses).startsWith("actions/upload-artifact@"),
    );
    expect(upload?.if).toBe("${{ !success() }}");
    expect(JSON.stringify(upload?.with)).toContain("matrix.shard");
  });

  it("keeps each shard's report of how long its tests took, which refreshes the table of costs", () => {
    const upload = stepsOf(JOB).find(
      (step) => isRecord(step.with) && String(step.with.name).startsWith("shard-timings-"),
    );
    expect(upload?.if).toBe("${{ always() }}");
    expect(upload?.with).toMatchObject({ path: "test-results/playwright.json" });
    expect(JSON.stringify(upload?.with)).toContain("matrix.shard");
  });
});
