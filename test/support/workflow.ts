import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

/** The directory of `playwright.config.ts` and `package.json`, from which the browser checks are listed. */
export const ROOT = join(import.meta.dirname, "..", "..");

/** The directory of the workflow files. */
export const WORKFLOWS = join(ROOT, ".github", "workflows");

/** The one workflow file: the registries' trusted publishers name it, so every check, deployment, release and publish lives in it. */
export const WORKFLOW_FILE = "ci.yml";

/**
 * Narrows a parsed YAML value to a mapping.
 * @param value - Any parsed value.
 * @returns Whether the value is a mapping with string keys.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads the jobs of the workflow, failing when the file has no `jobs` mapping of mappings.
 * @returns Each job's definition, by its identifier.
 */
export function jobs(): ReadonlyMap<string, Record<string, unknown>> {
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
 * The steps of a job.
 * @param id - The job's identifier.
 * @returns Each step as a mapping.
 */
export function stepsOf(id: string): Record<string, unknown>[] {
  const steps = jobs().get(id)?.steps;
  if (!Array.isArray(steps) || !steps.every(isRecord)) {
    throw new Error(`job ${id} has no steps`);
  }

  return steps;
}

export const SECONDS_PER_MINUTE = 60;

/** The most of a job's timeout a shard may be expected to take, so a runner slower than the measurements has the rest to spare: the same shard's job has taken up to about one and a third times its typical duration on a loaded shared runner, so a job expected at this share of its limit is cancelled only by a runner more than one and two thirds times slower than the measurements. */
export const BUDGET_FRACTION = 0.6;
