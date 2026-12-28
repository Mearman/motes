import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { listModels } from "@mearman/motes-wasm";
import { parse, parseAllDocuments } from "yaml";
import playwrightConfig from "../playwright.config.ts";
import wasmConfig from "../playwright.wasm.config.ts";
import { commitTypes } from "../release.config.ts";
import { MIN_RELEASE_INTERVAL_HOURS } from "../scripts/release-eligibility.ts";
import {
  BUDGET_FRACTION,
  SECONDS_PER_MINUTE,
  WORKFLOWS,
  DEFAULT_PLAYWRIGHT_CONFIG,
  SKIP_ASSERTION,
  WORKFLOW_FILE,
  isRecord,
  jobs,
  runsPlaywright,
  skipAssertionGaps,
  stepsOf,
} from "./support/workflow.ts";

/**
 * Whether a step uploads a package to a registry: a `cargo publish` or `npm publish` that is not a dry run, or PyPI's publishing action.
 * @param step - One entry of a job's `steps`.
 * @returns Whether the step publishes.
 */
function publishes(step: unknown): boolean {
  if (!isRecord(step)) {
    return false;
  }
  if (typeof step.uses === "string" && step.uses.startsWith("pypa/gh-action-pypi-publish@")) {
    return true;
  }
  if (typeof step.run !== "string") {
    return false;
  }

  return step.run
    .split("\n")
    .some((line) => /\b(?:cargo|npm) publish\b/u.test(line) && !line.includes("--dry-run"));
}

/**
 * Whether a job has a step that publishes a package.
 * @param job - The job's definition.
 * @returns Whether the job publishes.
 */
function isPublishJob(job: Readonly<Record<string, unknown>>): boolean {
  return Array.isArray(job.steps) && job.steps.some(publishes);
}

/**
 * Whether a job names a deployment environment, as a name or a mapping with one.
 * @param job - The job's definition.
 * @returns Whether the job runs in a named environment.
 */
function namesEnvironment(job: Readonly<Record<string, unknown>>): boolean {
  const environment = job.environment;

  return (
    (typeof environment === "string" && environment !== "") ||
    (isRecord(environment) && typeof environment.name === "string" && environment.name !== "")
  );
}

/** The permissions of a stub the script runs: read and execute for everyone, write for the owner. */
const EXECUTABLE = 0o755;

/** A stand-in for the GitHub CLI, which the tag step calls: it succeeds and prints nothing. */
const STUBS = mkdtempSync(join(tmpdir(), "workflow-stubs-"));
writeFileSync(join(STUBS, "gh"), "#!/bin/sh\nexit 0\n");
chmodSync(join(STUBS, "gh"), EXECUTABLE);

afterAll(() => {
  rmSync(STUBS, { recursive: true, force: true });
});

/** The most releases a day the schedule may allow. crates.io refuses a crate's versions past a rolling daily cap (observed as twenty for this crate), so the schedule must leave at least half of it for manual runs and re-runs. */
const MAX_RELEASES_PER_DAY = 10;

const HOURS_PER_DAY = 24;

const MINUTES_PER_HOUR = 60;

/**
 * Reads the `on` mapping of the workflow.
 * @returns The trigger mapping.
 */
function triggers(): Record<string, unknown> {
  const workflow: unknown = parse(readFileSync(join(WORKFLOWS, WORKFLOW_FILE), "utf8"));
  if (!isRecord(workflow) || !isRecord(workflow.on)) {
    throw new Error(`${WORKFLOW_FILE} has no on mapping`);
  }

  return workflow.on;
}

describe("GitHub Actions workflows", () => {
  it(`keeps every workflow in ${WORKFLOW_FILE}`, () => {
    expect(readdirSync(WORKFLOWS)).toEqual([WORKFLOW_FILE]);
  });

  describe("the release trigger", () => {
    const releaseCondition = (): string => {
      const condition = jobs().get("release")?.if;
      if (typeof condition !== "string") {
        throw new Error("the release job has no condition");
      }

      return condition;
    };

    it("lets a push release only through the eligibility job's verdict", () => {
      const condition = releaseCondition();
      expect(condition).toContain("github.event_name == 'push'");
      expect(condition).toContain("needs.eligibility.outputs.eligible == 'true'");
      expect(jobs().get("release")?.needs).toContain("eligibility");
    });

    it("keeps the schedule as a catch-up and the manual run, both of which release", () => {
      const condition = releaseCondition();
      expect(condition).toContain("github.event_name == 'schedule'");
      expect(condition).toContain("github.event_name == 'workflow_dispatch' && inputs.tag == ''");
      expect(Array.isArray(triggers().schedule)).toBe(true);
      expect(isRecord(triggers().workflow_dispatch)).toBe(true);
    });

    it("lets the schedule release only when eligible, since its interval is the registry bound", () => {
      const condition = releaseCondition();
      const scheduled =
        /\(github\.event_name == 'push' \|\| github\.event_name == 'schedule'\)\s*&&\s*needs\.eligibility\.outputs\.eligible == 'true'/u;
      expect(condition).toMatch(scheduled);
    });

    it("never releases from a pull request or a branch other than main", () => {
      expect(releaseCondition()).toContain("github.ref == 'refs/heads/main'");
      expect(releaseCondition()).not.toContain("pull_request");
    });

    it("decides eligibility with the script under scripts/, not inline shell", () => {
      const runs = stepsOf("eligibility").map((step) => String(step.run));
      expect(runs.some((command) => command.includes("scripts/release-eligibility.ts"))).toBe(true);
      expect(jobs().get("eligibility")?.outputs).toHaveProperty("eligible");
    });

    it("lets the eligibility job wait out the whole interval and no more", () => {
      const timeout = jobs().get("eligibility")?.["timeout-minutes"];
      const interval = MIN_RELEASE_INTERVAL_HOURS * MINUTES_PER_HOUR;
      expect(typeof timeout).toBe("number");
      expect(Number(timeout)).toBeGreaterThan(interval);
      expect(Number(timeout)).toBeLessThanOrEqual(interval + MINUTES_PER_HOUR);
    });

    it("rechecks eligibility in the release job, serialised so two releases cannot both pass it", () => {
      const job = jobs().get("release");
      expect(job?.concurrency).toEqual({ group: "release", "cancel-in-progress": false });
      const runs = stepsOf("release").map((step) => String(step.run));
      expect(runs.some((command) => command.includes("scripts/release-eligibility.ts"))).toBe(true);
    });
  });

  describe("the release cut step", () => {
    const cutStep = (): Record<string, unknown> => {
      const step = stepsOf("release").find((candidate) => candidate.id === "release");
      if (step === undefined) {
        throw new Error("the release job has no step with the id release");
      }

      return step;
    };

    it("cuts through the recovery script under scripts/, not semantic-release called inline", () => {
      expect(String(cutStep().run)).toContain("scripts/cut-release.ts");
      expect(String(cutStep().run)).not.toContain("pnpm exec semantic-release");
    });
  });

  describe("the release tag step", () => {
    /**
     * Runs the version job's tag step as the runner would, with `gh` stubbed to succeed.
     * @param env - The step's environment as the workflow sets it for one kind of run.
     * @returns The exit status, the stderr and the lines the step wrote to `GITHUB_OUTPUT`.
     */
    function tagStep(env: Readonly<Record<string, string>>) {
      const script = stepsOf("version")
        .map((step) => step.run)
        .find((run): run is string => typeof run === "string" && run.includes("INPUT_TAG"));
      if (script === undefined) {
        throw new Error("the version job has no tag step");
      }
      const output = join(STUBS, "github-output");
      writeFileSync(output, "");
      const result = spawnSync("bash", ["-e", "-c", script], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${STUBS}:${process.env.PATH ?? ""}`,
          GITHUB_OUTPUT: output,
          INPUT_TAG: "",
          RELEASED_TAG: "",
          RELEASE_RESULT: "skipped",
          REPOSITORY: "owner/repo",
          GH_TOKEN: "",
          ...env,
        },
      });

      return {
        code: result.status,
        stderr: result.stderr,
        outputs: readFileSync(output, "utf8").trim().split("\n"),
      };
    }

    it("resolves a push to no tag and succeeds, so no package is built or published", () => {
      const run = tagStep({ EVENT_NAME: "push" });
      expect(run.code).toBe(0);
      expect(run.outputs).toEqual(["tag="]);
    });

    it("publishes the tag a scheduled run's release cut", () => {
      const run = tagStep({
        EVENT_NAME: "schedule",
        RELEASE_RESULT: "success",
        RELEASED_TAG: "v1.2.3",
      });
      expect(run.code).toBe(0);
      expect(run.outputs).toEqual(["ref=refs/tags/v1.2.3", "tag=v1.2.3"]);
    });

    it("resolves a scheduled run that cut nothing to no tag", () => {
      const run = tagStep({ EVENT_NAME: "schedule", RELEASE_RESULT: "success" });
      expect(run.code).toBe(0);
      expect(run.outputs).toEqual(["tag="]);
    });

    it("publishes the tag a manual run names", () => {
      const run = tagStep({ EVENT_NAME: "workflow_dispatch", INPUT_TAG: "v1.2.3" });
      expect(run.code).toBe(0);
      expect(run.outputs).toEqual(["ref=refs/tags/v1.2.3", "tag=v1.2.3"]);
    });

    it("fails loudly on a manual run with no tag whose release did not run", () => {
      const run = tagStep({ EVENT_NAME: "workflow_dispatch" });
      expect(run.code).toBe(1);
      expect(run.stderr).toContain("a manual run with no tag must run on main");
    });
  });

  it("schedules at most the release rate the registries allow", () => {
    const schedule = triggers().schedule;
    if (!Array.isArray(schedule) || schedule.length !== 1 || !isRecord(schedule[0])) {
      throw new Error("expected exactly one schedule entry");
    }
    const [minute, hour, ...rest] = String(schedule[0].cron).split(" ");
    expect(rest).toEqual(["*", "*", "*"]);
    expect(minute).toMatch(/^\d+$/u);
    const step = /^\*\/(?<step>\d+)$/u.exec(hour ?? "")?.groups?.step;
    const perDay = step === undefined ? HOURS_PER_DAY : Math.ceil(HOURS_PER_DAY / Number(step));
    expect(perDay).toBeLessThanOrEqual(MAX_RELEASES_PER_DAY);
  });

  it("releases no version for test, style, ci, docs, chore, build or refactor commits", () => {
    const releasing = commitTypes.filter((t) => t.release !== false).map((t) => t.type);
    expect(releasing.sort()).toEqual(["feat", "fix", "perf", "revert"]);
  });

  it("bounds every job with timeout-minutes", () => {
    const unbounded = [...jobs()]
      .filter(([, job]) => typeof job["timeout-minutes"] !== "number")
      .map(([id]) => id);
    expect(unbounded).toEqual([]);
  });

  describe("the Rust job", () => {
    /** The operating systems the engine must be formatted, linted and tested on: its golden files and cfg-specific code are only proven where they are built. */
    const OPERATING_SYSTEMS = ["ubuntu-latest", "macos-latest", "windows-latest"];

    it("runs on every operating system through one matrix, not a copy per system", () => {
      const job = jobs().get("rust");
      const matrix = isRecord(job?.strategy) ? job.strategy.matrix : undefined;
      expect(isRecord(matrix) ? matrix.os : undefined).toEqual(OPERATING_SYSTEMS);
      expect(job?.["runs-on"]).toBe("${{ matrix.os }}");
      expect([...jobs().keys()].filter((id) => id.startsWith("rust"))).toEqual(["rust"]);
    });

    it("lets one operating system's failure show beside the others", () => {
      const strategy = jobs().get("rust")?.strategy;
      expect(isRecord(strategy) ? strategy["fail-fast"] : undefined).toBe(false);
    });

    it("checks formatting and denies every clippy warning on each system, with and without default features", () => {
      const commands = stepsOf("rust").map((step) => String(step.run));
      expect(commands).toContain("cargo fmt --all --check");
      expect(commands).toContain(
        "cargo clippy --workspace --all-targets --all-features -- -D warnings",
      );
      expect(commands).toContain(
        "cargo clippy -p motes --lib --no-default-features -- -D warnings",
      );
      expect(commands).toContain("cargo test --workspace --all-features");
      for (const step of stepsOf("rust")) {
        if (
          String(step.run).startsWith("cargo clippy") ||
          String(step.run).startsWith("cargo fmt")
        ) {
          expect(step.if).toBeUndefined();
        }
      }
    });
  });

  describe("the WebAssembly package on other operating systems", () => {
    /** The systems the package built on Linux must also reproduce every golden digest under Node, since a digest that differs on one platform breaks a shared link there. */
    const OTHER_SYSTEMS = ["macos-latest", "windows-latest"];

    it("runs the package's own tests under Node on each other system through one matrix", () => {
      const job = jobs().get("wasm-os");
      const matrix = isRecord(job?.strategy) ? job.strategy.matrix : undefined;
      expect(isRecord(matrix) ? matrix.os : undefined).toEqual(OTHER_SYSTEMS);
      expect(job?.["runs-on"]).toBe("${{ matrix.os }}");
      expect(job?.needs).toContain("wasm");
      expect(stepsOf("wasm-os").map((step) => String(step.run))).toContain("pnpm test:wasm");
    });

    it("tests the package the wasm job built, never a second build", () => {
      const downloads = stepsOf("wasm-os").filter(
        (step) =>
          typeof step.uses === "string" && step.uses.startsWith("actions/download-artifact@"),
      );
      expect(downloads).toHaveLength(1);
      expect(isRecord(downloads[0]?.with) ? downloads[0].with.name : undefined).toBe("motes-wasm");
    });

    it("gates a release on it and lets one system's failure show beside the other", () => {
      expect(jobs().get("release")?.needs).toContain("wasm-os");
      const strategy = jobs().get("wasm-os")?.strategy;
      expect(isRecord(strategy) ? strategy["fail-fast"] : undefined).toBe(false);
    });
  });

  describe("the browser build's digests on other operating systems", () => {
    /** The job that runs the WebAssembly package's browser digest checks on the runners' own operating systems, outside the Playwright image. */
    const JOB = "wasm-browsers";
    const SYSTEMS = ["macos-latest", "windows-latest"];
    const ENGINES = ["chromium", "firefox", "webkit"];
    /** The longest the job may take, so a hang is cancelled well inside the runner's own limit. */
    const MAX_MINUTES = 30;

    const matrixOf = (): Record<string, unknown> => {
      const strategy = jobs().get(JOB)?.strategy;
      const matrix = isRecord(strategy) ? strategy.matrix : undefined;
      if (!isRecord(matrix)) {
        throw new Error(`job ${JOB} has no matrix`);
      }

      return matrix;
    };
    const runs = (): string[] => stepsOf(JOB).map((step) => String(step.run));

    it("runs every engine on every other system through one matrix whose legs fail alone", () => {
      const matrix = matrixOf();
      expect(matrix.os).toEqual(SYSTEMS);
      expect(matrix.engine).toEqual(ENGINES);
      expect(jobs().get(JOB)?.["runs-on"]).toBe("${{ matrix.os }}");
      const strategy = jobs().get(JOB)?.strategy;
      expect(isRecord(strategy) ? strategy["fail-fast"] : undefined).toBe(false);
    });

    it("bounds the job, and retries nothing", () => {
      const minutes = jobs().get(JOB)?.["timeout-minutes"];
      expect(typeof minutes === "number" && minutes > 0 && minutes <= MAX_MINUTES).toBe(true);
      expect(wasmConfig.retries ?? 0).toBe(0);
    });

    it("tests the package the wasm job built, never a second build", () => {
      expect(jobs().get(JOB)?.needs).toContain("wasm");
      const downloads = stepsOf(JOB).filter(
        (step) =>
          typeof step.uses === "string" && step.uses.startsWith("actions/download-artifact@"),
      );
      expect(downloads).toHaveLength(1);
      expect(isRecord(downloads[0]?.with) ? downloads[0].with.name : undefined).toBe("motes-wasm");
      for (const step of stepsOf(JOB)) {
        expect(String(step.uses)).not.toContain("wasm-toolchain");
      }
      for (const command of runs()) {
        expect(command).not.toMatch(/build:wasm|cargo|wasm-pack|wasm-bindgen/u);
      }
    });

    it("installs the matrix's engine through the locked Playwright, with no system packages", () => {
      const installs = runs().filter((command) => command.includes("playwright install"));
      expect(installs).toEqual(["pnpm exec playwright install ${{ matrix.engine }}"]);
      expect(runs().indexOf("pnpm install --frozen-lockfile")).toBeGreaterThanOrEqual(0);
      expect(runs().indexOf("pnpm install --frozen-lockfile")).toBeLessThan(
        runs().indexOf(installs[0] ?? ""),
      );
      for (const command of runs()) {
        expect(command).not.toMatch(/\bapt(?:-get)?\b|--with-deps|\bnpx\b|\bdlx\b/u);
      }
    });

    // That a skipped check fails the job is checked for every browser job together, in "the skip assertion of the browser jobs".
    it("runs the standalone digest specs in the matrix's engine", () => {
      const test = runs().find((command) => command.includes("pnpm e2e"));
      expect(test).toBe(
        "pnpm e2e --config playwright.wasm.config.ts --project=${{ matrix.engine }}",
      );
      expect(wasmConfig.webServer).toBeUndefined();
      expect(wasmConfig.testMatch).toBe("wasm.e2e.spec.ts");
      expect(wasmConfig.projects?.map((project) => project.name)).toEqual(ENGINES);
    });

    it("gates a release on it, and the release's comment says so", () => {
      expect(jobs().get("release")?.needs).toContain(JOB);
      const workflow = readFileSync(join(WORKFLOWS, WORKFLOW_FILE), "utf8");
      const comment = /# Releases only what[^\n]*\n\s+release:/u.exec(workflow)?.[0] ?? "";
      expect(comment).toContain("browser");
    });
  });

  describe("the every-model jobs", () => {
    const JOB = "every-model";
    /** What a shard does besides its models: starting the container, checking out, installing, restoring the build and starting Pyodide once, measured on the runners at several minutes and stated here with a margin. */
    const SHARD_OVERHEAD_SECONDS = 360;
    /** What one model costs in a worker that already holds Pyodide, as the cost of a whole open, three views and, at each baseline seed, the stage and a run of the baseline's ticks in Python: measured on the runners at 45 seconds on average in Firefox, the slowest engine, so the budget takes twice the average. */
    const MODEL_SECONDS = 90;
    /** Models the registry may gain before the shard count must be revisited, so a new model does not by itself fail the budget in the change that adds it. */
    const HEADROOM_MODELS = 1;

    /**
     * The shard count the job's matrix and its Playwright step agree on.
     * @returns The matrix's shard numbers and the count the step names.
     */
    function shards(): {
      readonly count: number;
      readonly numbers: readonly unknown[];
      readonly run: string;
    } {
      const matrix = isRecord(jobs().get(JOB)?.strategy) ? jobs().get(JOB)?.strategy : undefined;
      const declared =
        isRecord(matrix) && isRecord(matrix.matrix) ? matrix.matrix.shard : undefined;
      const run = String(stepsOf(JOB).find((step) => String(step.run).includes("pnpm e2e"))?.run);
      const match = /--shard=\$\{\{ matrix\.shard \}\}\/(\d+)/u.exec(run);

      return { count: Number(match?.[1]), numbers: Array.isArray(declared) ? declared : [], run };
    }

    it("runs only the tagged checks, in one worker so Pyodide starts once per shard, split over the shards that cover them once", () => {
      const { count, numbers, run } = shards();
      expect(run).toContain("--grep @every-model");
      expect(run).toContain("--workers=1");
      expect(numbers).toEqual(Array.from({ length: count }, (_, index) => index + 1));
    });

    it("tags every test of the spec and no test of another", () => {
      const E2E = join(import.meta.dirname, "..", "e2e");
      const tagged = readdirSync(E2E)
        .filter((name) => name.endsWith(".e2e.spec.ts"))
        .filter((name) => readFileSync(join(E2E, name), "utf8").includes("@every-model"));
      expect(tagged).toEqual(["workbench-every-model.e2e.spec.ts"]);
    });

    it("splits the models over enough shards that each stays inside its share of the job's timeout, with room for a model more", () => {
      const { count } = shards();
      const limitSeconds = Number(jobs().get(JOB)?.["timeout-minutes"]) * SECONDS_PER_MINUTE;
      const perShard = Math.ceil((listModels().length + HEADROOM_MODELS) / count);
      expect(SHARD_OVERHEAD_SECONDS + perShard * MODEL_SECONDS).toBeLessThanOrEqual(
        BUDGET_FRACTION * limitSeconds,
      );
    });
  });

  describe("the plot label jobs", () => {
    const JOB = "plot-labels";
    /** What a shard does besides its models: starting the container, checking out, installing and restoring the build, measured on the runners at several minutes and stated here with a margin. */
    const SHARD_OVERHEAD_SECONDS = 360;
    /** What one model costs in a worker, as a run of eighty ticks and the reading of its plots in three places and both schemes: measured at 34 seconds on average and 200 at most (Heaven's River) in WebKit, the slowest engine, so the budget takes twice the average. */
    const MODEL_SECONDS = 68;
    /** Models the registry may gain before the shard count must be revisited, so a new model does not by itself fail the budget in the change that adds it. */
    const HEADROOM_MODELS = 1;

    /**
     * The shard count and workers the job's matrix and its Playwright step agree on.
     * @returns The matrix's shard numbers, the count and workers the step names and the step's command.
     */
    function shards(): {
      readonly count: number;
      readonly numbers: readonly unknown[];
      readonly run: string;
      readonly workers: number;
    } {
      const matrix = isRecord(jobs().get(JOB)?.strategy) ? jobs().get(JOB)?.strategy : undefined;
      const declared =
        isRecord(matrix) && isRecord(matrix.matrix) ? matrix.matrix.shard : undefined;
      const run = String(stepsOf(JOB).find((step) => String(step.run).includes("pnpm e2e"))?.run);
      const count = /--shard=\$\{\{ matrix\.shard \}\}\/(\d+)/u.exec(run);
      const workers = /--workers=(\d+)/u.exec(run);

      return {
        count: Number(count?.[1]),
        numbers: Array.isArray(declared) ? declared : [],
        run,
        workers: Number(workers?.[1]),
      };
    }

    it("runs only the tagged checks, on a stated number of workers, split over the shards that cover them once", () => {
      const { count, numbers, run, workers } = shards();
      expect(run).toContain("--grep @plot-labels");
      expect(workers).toBeGreaterThan(0);
      expect(numbers).toEqual(Array.from({ length: count }, (_, index) => index + 1));
    });

    it("tags every test of the spec and no test of another", () => {
      const E2E = join(import.meta.dirname, "..", "e2e");
      const tagged = readdirSync(E2E)
        .filter((name) => name.endsWith(".e2e.spec.ts"))
        .filter((name) => readFileSync(join(E2E, name), "utf8").includes("@plot-labels"));
      expect(tagged).toEqual(["plot-labels.e2e.spec.ts"]);
    });

    it("splits the models over enough shards that each stays inside its share of the job's timeout, with room for a model more", () => {
      const { count, workers } = shards();
      const limitSeconds = Number(jobs().get(JOB)?.["timeout-minutes"]) * SECONDS_PER_MINUTE;
      const perShard = Math.ceil((listModels().length + HEADROOM_MODELS) / count);
      expect(SHARD_OVERHEAD_SECONDS + (perShard * MODEL_SECONDS) / workers).toBeLessThanOrEqual(
        BUDGET_FRACTION * limitSeconds,
      );
    });
  });

  describe("the skip assertion of the browser jobs", () => {
    /** The configuration file of the WebAssembly package's browser checks. */
    const WASM_CONFIG = "playwright.wasm.config.ts";
    /** Every job that runs Playwright's tests today, so the rule that finds them cannot quietly match none. */
    const PLAYWRIGHT_JOBS = [
      "wasm-browsers",
      "engine",
      "cross-engine",
      "every-model",
      "plot-labels",
      "pages-offline",
    ];

    /**
     * The file a configuration's JSON reporter writes, which the skip assertion reads.
     * @param config - A Playwright configuration.
     * @returns The report's path.
     * @throws Error when the configuration has no JSON reporter with an output file.
     */
    function jsonReportOf(config: Readonly<typeof playwrightConfig>): string {
      const reporters = Array.isArray(config.reporter) ? config.reporter : [];
      for (const [name, options] of reporters) {
        if (name === "json" && isRecord(options) && typeof options.outputFile === "string") {
          return options.outputFile;
        }
      }
      throw new Error("the configuration has no JSON reporter with an output file");
    }

    const REPORTS = {
      [DEFAULT_PLAYWRIGHT_CONFIG]: jsonReportOf(playwrightConfig),
      [WASM_CONFIG]: jsonReportOf(wasmConfig),
    };

    it("follows the Playwright run of every job that runs one, on the report its configuration writes", () => {
      expect(skipAssertionGaps(jobs(), REPORTS)).toEqual([]);
    });

    it("finds every browser job by the steps that run Playwright", () => {
      const found = [...jobs()]
        .filter(([, job]) =>
          (Array.isArray(job.steps) ? job.steps.filter(isRecord) : []).some(
            (step) => typeof step.run === "string" && runsPlaywright(step.run),
          ),
        )
        .map(([id]) => id);
      expect(found.toSorted()).toEqual(PLAYWRIGHT_JOBS.toSorted());
    });

    describe("finds a job that does not fail on a skipped check", () => {
      const REPORT = REPORTS[DEFAULT_PLAYWRIGHT_CONFIG];
      const ASSERT = `${SKIP_ASSERTION} ${REPORT}`;
      const gapsOf = (steps: readonly Record<string, unknown>[]): readonly string[] =>
        skipAssertionGaps(new Map([["browser", { steps }]]), REPORTS);

      it("accepts a run followed by the assertion, and a job that runs no Playwright", () => {
        expect(gapsOf([{ run: "pnpm e2e --project=chromium" }, { run: ASSERT }])).toEqual([]);
        expect(gapsOf([{ run: "pnpm exec playwright install chromium" }])).toEqual([]);
      });

      const CHECKED = "${{ steps.live.outputs.checked == 'true' }}";

      it("accepts an assertion that depends on a check of the deployed site having been made", () => {
        const run = "node scripts/check-live-site.ts site commit pnpm exec playwright test";
        expect(
          gapsOf([
            { id: "live", run },
            { if: CHECKED, run: ASSERT },
          ]),
        ).toEqual([]);
        expect(
          gapsOf([
            { id: "other", run },
            { if: CHECKED, run: ASSERT },
          ]),
        ).toHaveLength(1);
      });

      it.each([
        ["no assertion", [{ run: "pnpm e2e --project=chromium" }]],
        [
          "an assertion that depends on another run than one of the deployed site",
          [
            { id: "live", run: "pnpm e2e" },
            { if: CHECKED, run: ASSERT },
          ],
        ],
        ["the assertion before the run", [{ run: ASSERT }, { run: "pnpm e2e" }]],
        [
          "the assertion before the last of two runs",
          [
            { run: "pnpm e2e" },
            { run: ASSERT },
            { run: "xvfb-run playwright test e2e/a.e2e.spec.ts" },
          ],
        ],
        ["a conditional assertion", [{ run: "pnpm e2e" }, { if: "always()", run: ASSERT }]],
        [
          "an assertion whose failure is ignored",
          [{ run: "pnpm e2e" }, { "continue-on-error": true, run: ASSERT }],
        ],
        [
          "an assertion on another report",
          [{ run: "pnpm e2e" }, { run: `${SKIP_ASSERTION} test-results/other.json` }],
        ],
        [
          "a configuration whose report is unknown",
          [{ run: "pnpm e2e --config other.config.ts" }, { run: ASSERT }],
        ],
      ])("with %s", (_name, steps) => {
        expect(gapsOf(steps)).toHaveLength(1);
      });
    });
  });

  describe("the browser jobs' container", () => {
    /** The job that opens a link made in one engine in the others. */
    const CROSS_ENGINE_JOB = "cross-engine";
    /** The job that opens every registered model in the app. */
    const EVERY_MODEL_JOB = "every-model";
    /** The job that reads every registered model's plot labels. */
    const PLOT_LABELS_JOB = "plot-labels";
    /** Every job that launches a browser: each runs in the Playwright image, whose browsers and system packages are baked in. */
    const BROWSER_JOBS = [
      "engine",
      CROSS_ENGINE_JOB,
      EVERY_MODEL_JOB,
      PLOT_LABELS_JOB,
      "pages-offline",
    ];
    const IMAGE = /^mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)-[a-z]+$/u;

    /**
     * The `@playwright/test` version the lockfile resolves for the workspace root.
     * @returns The locked version.
     */
    function lockedPlaywright(): string {
      // The lockfile opens with a document of its own for the package manager's environment; the workspace's is the one whose root importer lists the dependency.
      const versions = parseAllDocuments(
        readFileSync(join(import.meta.dirname, "..", "pnpm-lock.yaml"), "utf8"),
      ).flatMap((document): string[] => {
        const lock: unknown = document.toJS();
        const root = isRecord(lock) && isRecord(lock.importers) ? lock.importers["."] : undefined;
        const dependencies = isRecord(root) ? root.devDependencies : undefined;
        const entry = isRecord(dependencies) ? dependencies["@playwright/test"] : undefined;

        return isRecord(entry) && typeof entry.version === "string" ? [entry.version] : [];
      });
      const [version] = versions;
      if (versions.length !== 1 || version === undefined) {
        throw new Error("the lockfile does not resolve @playwright/test once for the root");
      }

      return version;
    }

    /**
     * The container a job runs in.
     * @param id - The job's identifier.
     * @returns The container's mapping.
     */
    function containerOf(id: string): Record<string, unknown> {
      const container = jobs().get(id)?.container;
      if (!isRecord(container)) {
        throw new Error(`job ${id} has no container mapping`);
      }

      return container;
    }

    it("runs every job that launches a browser in the Playwright image of the locked version", () => {
      const locked = lockedPlaywright();
      for (const id of BROWSER_JOBS) {
        const image = String(containerOf(id).image);
        expect(image, id).toMatch(IMAGE);
        expect(IMAGE.exec(image)?.[1], `${id}: image version against pnpm-lock.yaml`).toBe(locked);
      }
    });

    it("pins @playwright/test exactly, so the lockfile's version is the one named in package.json", () => {
      const manifest: unknown = JSON.parse(
        readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
      );
      const dependencies =
        isRecord(manifest) && isRecord(manifest.devDependencies) ? manifest.devDependencies : {};
      expect(dependencies["@playwright/test"]).toBe(lockedPlaywright());
    });

    it("gives the container an init process and the host's shared memory, as Chromium needs", () => {
      for (const id of BROWSER_JOBS) {
        const options = String(containerOf(id).options);
        expect(options, id).toMatch(/--init\b/u);
        expect(options, id).toMatch(/--ipc=host\b/u);
      }
    });

    it("runs as the image's own user's home, which Firefox requires to own", () => {
      for (const id of BROWSER_JOBS) {
        const env = jobs().get(id)?.env;
        expect(isRecord(env) ? env.HOME : undefined, id).toBe("/root");
      }
    });

    it("installs no system package and downloads no browser in any job that runs in the image: the image holds them", () => {
      // The one job outside the image installs its engine on the runner's own system, which holds no browser (`the browser build's digests on other operating systems`). A job whose browser crashed fetches a debugger, which the image lacks, once its checks have failed (`scripts/browser-crashes.ts`), so no check waits on a mirror.
      for (const id of jobs().keys()) {
        if (id === "wasm-browsers") {
          continue;
        }
        for (const step of stepsOf(id)) {
          const run = String(step.run);
          expect(run, `${id}: ${String(step.name)}`).not.toMatch(/\bapt(?:-get)?\b/u);
          expect(run, `${id}: ${String(step.name)}`).not.toContain("playwright install");
          expect(JSON.stringify(step.with ?? {}), `${id}: ${String(step.name)}`).not.toContain(
            "ms-playwright",
          );
        }
      }
    });

    it("runs each browser job's tests under a display, which the image provides", () => {
      for (const id of BROWSER_JOBS) {
        const runs = stepsOf(id).filter((step) =>
          /\bplaywright test\b|\bpnpm e2e\b/u.test(String(step.run)),
        );
        expect(runs, id).not.toEqual([]);
        for (const step of runs) {
          expect(String(step.run), id).toContain("xvfb-run --auto-servernum");
        }
      }
    });

    it("keeps the cross-engine checks out of the per-engine shards and in their own job", () => {
      const shard = stepsOf("engine").find((step) => String(step.run).includes("pnpm e2e"));
      expect(String(shard?.run)).toContain(
        '--grep-invert "@cross-engine|@every-model|@plot-labels"',
      );
      const cross = stepsOf(CROSS_ENGINE_JOB).find((step) => String(step.run).includes("pnpm e2e"));
      expect(String(cross?.run)).toMatch(/--grep @cross-engine\b/u);
      expect(jobs().get("engines")?.needs).toEqual([
        "engine",
        CROSS_ENGINE_JOB,
        EVERY_MODEL_JOB,
        PLOT_LABELS_JOB,
      ]);
    });

    it("launches another engine only from the tagged cross-engine checks", () => {
      const E2E = join(import.meta.dirname, "..", "e2e");
      const launchers = readdirSync(E2E, { recursive: true, encoding: "utf8" })
        .filter((name) => name.endsWith(".e2e.spec.ts"))
        .filter((name) =>
          /\b(?:chromium|firefox|webkit)\b\s*[,}]/u.test(readFileSync(join(E2E, name), "utf8")),
        );
      for (const name of launchers) {
        expect(readFileSync(join(E2E, name), "utf8"), name).toContain('tag: "@cross-engine"');
      }
      expect(launchers.sort()).toEqual([
        "address.e2e.spec.ts",
        "edited-share-link.e2e.spec.ts",
        "world-views.e2e.spec.ts",
      ]);
    });
  });

  it("publishes only from jobs that name an environment and request an OIDC token", () => {
    const publishing = [...jobs()].filter(([, job]) => isPublishJob(job));
    expect(publishing).not.toEqual([]);
    const unguarded = publishing
      .filter(
        ([, job]) =>
          !namesEnvironment(job) ||
          !isRecord(job.permissions) ||
          job.permissions["id-token"] !== "write",
      )
      .map(([id]) => id);
    expect(unguarded).toEqual([]);
  });

  it("retries the crates.io token exchange a bounded number of times in every job that uses it", () => {
    const AUTH_ACTION = "rust-lang/crates-io-auth-action@";
    /** Attempts of the token exchange per job: enough to outlast a transient 429, few enough to fail a real outage promptly. */
    const ATTEMPTS = 3;
    const using = [...jobs()].filter(([id]) =>
      stepsOf(id).some((step) => String(step.uses).startsWith(AUTH_ACTION)),
    );
    expect(using.map(([id]) => id).sort()).toEqual(["publish-cli", "publish-crate"]);
    for (const [id] of using) {
      const steps = stepsOf(id);
      const attempts = steps.filter((step) => String(step.uses).startsWith(AUTH_ACTION));
      expect(attempts, id).toHaveLength(ATTEMPTS);
      // Every attempt but the last may fail without failing the job; the last one fails it, so exhausting the attempts is loud.
      expect(
        attempts.map((step) => step["continue-on-error"] === true),
        id,
      ).toEqual([true, true, false]);
      // Each retry runs only after the attempt before it failed, so a success is never repeated.
      attempts.forEach((step, index) => {
        const previous = attempts[index - 1];
        if (previous === undefined) {
          expect(step.if, `${id} first attempt`).toBeUndefined();
        } else {
          expect(String(step.if), `${id} attempt ${String(index + 1)}`).toContain(
            `steps.${String(previous.id)}.outcome == 'failure'`,
          );
        }
      });
      // Spacing: a wait precedes each retry, so a rate limit has time to clear.
      for (const retry of attempts.slice(1)) {
        const at = steps.indexOf(retry);
        expect(String(steps[at - 1]?.run), `${id} wait before ${String(retry.id)}`).toMatch(
          /\bsleep \d+/u,
        );
      }
      // The publish step takes the token of whichever attempt produced one.
      const publish = steps.find(publishes);
      const token = String(isRecord(publish?.env) ? publish.env.CARGO_REGISTRY_TOKEN : "");
      for (const attempt of attempts) {
        expect(token, id).toContain(`steps.${String(attempt.id)}.outputs.token`);
      }
    }
  });

  it("deploys Pages only when no newer build is live, in the serialised group", () => {
    const deploy = jobs().get("pages-deploy");
    expect(isRecord(deploy?.concurrency) ? deploy.concurrency.group : undefined).toBe("pages");
    const steps = stepsOf("pages-deploy");
    const order = steps.findIndex(
      (step) => step.id === "order" && String(step.run).includes("scripts/live-build.sh relation"),
    );
    const deployment = steps.findIndex((step) => step.id === "deployment");
    expect(order).toBeGreaterThanOrEqual(0);
    expect(deployment).toBeGreaterThan(order);
    expect(steps[deployment]?.if).toBe("steps.order.outputs.live != 'newer'");
  });

  it("waits for the live build to be this commit or a descendant before the deployed-site spec, outside the browser container", () => {
    const wait = stepsOf("pages-live").filter((step) =>
      String(step.run).includes("scripts/live-build.sh wait"),
    );
    expect(wait).toHaveLength(1);
    expect(jobs().get("pages-live")?.container).toBeUndefined();
    expect(jobs().get("pages-offline")?.needs).toEqual(["pages-deploy", "pages-live"]);
    const steps = stepsOf("pages-offline");
    const spec = steps.findIndex((step) => String(step.run).includes("e2e/offline.e2e.spec.ts"));
    expect(spec).toBeGreaterThanOrEqual(0);
    expect(steps.filter((step) => String(step.run).includes("live-build.sh"))).toEqual([]);
    expect(steps.filter((step) => String(step.run).includes("version.json"))).toEqual([]);
  });

  it("holds each deployed-site browser job back until the live site serves its own commit steadily, and reads its report only when that build was checked", () => {
    const steps = stepsOf("pages-offline");
    // One step waits for the site and runs the spec, so a deployment that replaces the site under the spec is told from a fault of this commit's.
    const precondition = steps.findIndex((step) =>
      /node scripts\/check-live-site\.ts\s+"\$MOTES_DEPLOYED_URL"\s+"\$GITHUB_SHA"\s+xvfb-run .*e2e\/offline\.e2e\.spec\.ts/u.test(
        String(step.run),
      ),
    );
    expect(precondition).toBeGreaterThanOrEqual(0);
    expect(
      steps.filter((step) => String(step.run).includes("e2e/offline.e2e.spec.ts")),
    ).toHaveLength(1);
    // The wait asks the repository's history whether a build that replaced the expected one is a later one.
    const waitEnv = steps[precondition]?.env;
    expect(isRecord(waitEnv) ? waitEnv.GH_TOKEN : undefined).toBe("${{ github.token }}");
    const download = steps.findIndex(
      (step) => isRecord(step.with) && step.with.name === "motes-pyodide",
    );
    expect(download).toBeGreaterThanOrEqual(0);
    expect(download).toBeLessThan(precondition);
    const id = steps[precondition]?.id;
    expect(id).toBe("offline");
    // A failing run fails the job at its own step, so the report is unread only when a later build was live.
    const skips = steps.filter((step) => String(step.run).includes("assert-no-skipped-tests.ts"));
    expect(skips.map((step) => step.if)).toEqual([
      `\${{ steps.${String(id)}.outputs.checked == 'true' }}`,
    ]);
  });

  it("runs no script that needs the GitHub CLI or jq inside a browser container, whose image lacks both", () => {
    for (const [id, job] of jobs()) {
      if (job.container === undefined) {
        continue;
      }
      for (const step of stepsOf(id)) {
        expect(String(step.run), `${id}: ${String(step.name)}`).not.toMatch(
          /\bgh\b|\bjq\b|live-build\.sh/u,
        );
      }
    }
  });

  it("publishes the facade only after the engine it depends on is listed by the registry, through a bounded wait", () => {
    const facade = jobs().get("publish-facade");
    const steps = stepsOf("publish-facade");
    const wait = steps.findIndex((step) =>
      /scripts\/wait-for-npm-version\.sh\s+"?@mearman\/motes-wasm"?\s+"\$\{TAG#v\}"/u.test(
        String(step.run),
      ),
    );
    const publish = steps.findIndex(publishes);
    expect(wait).toBeGreaterThanOrEqual(0);
    expect(publish).toBeGreaterThan(wait);
    expect(
      steps.findIndex((step) => String(step.uses).startsWith("actions/checkout@")),
    ).toBeLessThan(wait);
    expect(
      steps.filter(
        (step) =>
          /\bnpm view\b/u.test(String(step.run)) && !String(step.run).includes("npm publish"),
      ),
    ).toEqual([]);
    const script = readFileSync(
      join(import.meta.dirname, "..", "scripts", "wait-for-npm-version.sh"),
      "utf8",
    );
    const limit = /MOTES_WAIT_SECONDS:-(\d+)/u.exec(script)?.[1];
    expect(Number(limit)).toBeGreaterThan(0);
    expect(Number(facade?.["timeout-minutes"]) * SECONDS_PER_MINUTE).toBeGreaterThan(Number(limit));
  });
});
