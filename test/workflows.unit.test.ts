import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
});
