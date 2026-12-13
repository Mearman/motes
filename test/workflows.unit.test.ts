import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";

const WORKFLOWS = join(import.meta.dirname, "..", ".github", "workflows");

/** The one workflow file: the registries' trusted publishers name it, so every check, deployment, release and publish lives in it. */
const WORKFLOW_FILE = "ci.yml";

/**
 * Narrows a parsed YAML value to a mapping.
 * @param value - Any parsed value.
 * @returns Whether the value is a mapping with string keys.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads the jobs of the workflow, failing when the file has no `jobs` mapping of mappings.
 * @returns Each job's definition, by its identifier.
 */
function jobs(): ReadonlyMap<string, Record<string, unknown>> {
  const workflow: unknown = parse(readFileSync(join(WORKFLOWS, WORKFLOW_FILE), "utf8"));
  if (!isRecord(workflow) || !isRecord(workflow.jobs)) {
    throw new Error(`${WORKFLOW_FILE} has no jobs mapping`);
  }
  const definitions = new Map<string, Record<string, unknown>>();
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (!isRecord(job)) {
      throw new Error(`job ${id} is not a mapping`);
    }
    definitions.set(id, job);
  }

  return definitions;
}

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

const LIVE_BUILD = join(import.meta.dirname, "..", "scripts", "live-build.sh");

/** The permissions of a stub the script runs: read and execute for everyone, write for the owner. */
const EXECUTABLE = 0o755;

/** Stand-ins for the two network tools `scripts/live-build.sh` calls: `curl` serves `version.json` naming `STUB_SERVED`, and `gh` answers the comparison API with `STUB_STATUS`. */
const STUBS = mkdtempSync(join(tmpdir(), "live-build-stubs-"));
writeFileSync(join(STUBS, "curl"), '#!/bin/sh\nprintf \'{"build":"%s"}\' "$STUB_SERVED"\n');
writeFileSync(join(STUBS, "gh"), "#!/bin/sh\nprintf '%s\\n' \"$STUB_STATUS\"\n");
chmodSync(join(STUBS, "curl"), EXECUTABLE);
chmodSync(join(STUBS, "gh"), EXECUTABLE);

/**
 * Runs the live-build script against a site serving a build whose comparison with the commit is the given status.
 * @param command - The script's subcommand.
 * @param status - What the comparison API reports for the commit relative to the served build.
 * @returns The exit status and both output streams.
 */
function liveBuild(command: "relation" | "wait", status: string) {
  const result = spawnSync(LIVE_BUILD, [command, "https://example.com/site/", "commit-sha"], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${STUBS}:${process.env.PATH ?? ""}`,
      GITHUB_REPOSITORY: "owner/repo",
      GITHUB_STEP_SUMMARY: "",
      MOTES_WAIT_SECONDS: "0",
      MOTES_POLL_SECONDS: "0",
      STUB_SERVED: "served-sha",
      STUB_STATUS: status,
    },
  });

  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/**
 * The steps of a job.
 * @param id - The job's identifier.
 * @returns Each step as a mapping.
 */
function stepsOf(id: string): Record<string, unknown>[] {
  const steps = jobs().get(id)?.steps;
  if (!Array.isArray(steps) || !steps.every(isRecord)) {
    throw new Error(`job ${id} has no steps`);
  }

  return steps;
}

afterAll(() => {
  rmSync(STUBS, { recursive: true, force: true });
});

describe("GitHub Actions workflows", () => {
  it(`keeps every workflow in ${WORKFLOW_FILE}`, () => {
    expect(readdirSync(WORKFLOWS)).toEqual([WORKFLOW_FILE]);
  });

  it("bounds every job with timeout-minutes", () => {
    const unbounded = [...jobs()]
      .filter(([, job]) => typeof job["timeout-minutes"] !== "number")
      .map(([id]) => id);
    expect(unbounded).toEqual([]);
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

  it("waits for the live build to be this commit or a descendant before the deployed-site spec", () => {
    const steps = stepsOf("pages-offline");
    const wait = steps.findIndex((step) => String(step.run).includes("scripts/live-build.sh wait"));
    const spec = steps.findIndex((step) => String(step.run).includes("e2e/offline.e2e.spec.ts"));
    expect(wait).toBeGreaterThanOrEqual(0);
    expect(spec).toBeGreaterThan(wait);
    expect(steps.filter((step) => String(step.run).includes("version.json"))).toEqual([]);
  });

  it("accepts a live build that is the commit or newer and rejects an older one", () => {
    const identical = liveBuild("wait", "identical");
    expect(identical.code).toBe(0);
    expect(identical.stdout).toContain("the commit itself");
    const newer = liveBuild("wait", "behind");
    expect(newer.code).toBe(0);
    expect(newer.stdout).toContain("a descendant of commit-sha");
    const older = liveBuild("wait", "ahead");
    expect(older.code).toBe(1);
    expect(older.stderr).toContain("commit-sha was not live");
    expect(older.stderr).toContain("served-sha");
    expect(liveBuild("wait", "diverged").code).toBe(1);
  });

  it("names the relation of the live build to the commit", () => {
    expect(liveBuild("relation", "behind").stdout).toBe("served=served-sha\nlive=newer\n");
    expect(liveBuild("relation", "ahead").stdout).toBe("served=served-sha\nlive=older\n");
  });
});
